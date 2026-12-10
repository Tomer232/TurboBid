# What the services on the instance may do (I-1, least privilege). TurboBid's own instance role
# (N-2): trusted by EC2 only, with the one TurboBid policy and nothing else attached. Every
# statement names its resources: no statement needs a "*" resource.

locals {
  # One statement per distinct model: the judge is usually the product model (ADR 005), and a
  # model already allowed is not allowed again.
  bedrock_models = merge(
    { EmbeddingModel = var.embedding_model_id, ProductModel = var.product_model_id },
    contains(["", var.product_model_id], var.judge_model_id) ? {} : { JudgeModel = var.judge_model_id },
    {
      for index, model_id in var.judge_backup_model_ids : "JudgeBackupModel${index + 1}" => model_id
      if !contains([var.embedding_model_id, var.product_model_id, var.judge_model_id], model_id)
    },
    (
      contains(concat(["", var.embedding_model_id, var.product_model_id, var.judge_model_id], var.judge_backup_model_ids), var.translation_model_id)
      ? {}
      : { TranslationModel = var.translation_model_id }
    ),
  )

  # A model id with a geography prefix (us.anthropic...) names a cross-region inference
  # profile (U-2). Calling it needs the profile in this region and the foundation model in
  # every region the profile routes to: these are those regions, as an ARN region pattern.
  inference_profile_regions = {
    us     = "us-*"
    eu     = "eu-*"
    apac   = "ap-*"
    global = "*"
  }

  # The first part of each id: a geography for an inference profile, the vendor otherwise.
  bedrock_model_prefixes = { for role, model_id in local.bedrock_models : role => split(".", model_id)[0] }

  bedrock_statements = [
    for role, model_id in local.bedrock_models : {
      Sid    = "Invoke${role}"
      Effect = "Allow"
      Action = ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"]
      Resource = (
        contains(keys(local.inference_profile_regions), local.bedrock_model_prefixes[role])
        ? [
          # The inference profile itself, in this region.
          "arn:aws:bedrock:${var.region}:${local.account_id}:inference-profile/${model_id}",
          # The foundation model it routes to, in the profile's regions.
          format(
            "arn:aws:bedrock:%s::foundation-model/%s",
            lookup(local.inference_profile_regions, local.bedrock_model_prefixes[role], ""),
            trimprefix(model_id, "${local.bedrock_model_prefixes[role]}."),
          ),
        ]
        # A plain model id: the foundation model in this region only.
        : ["arn:aws:bedrock:${var.region}::foundation-model/${model_id}"]
      )
    }
  ]

  service_statements = [
    {
      Sid      = "ListFilesBucket"
      Effect   = "Allow"
      Action   = "s3:ListBucket"
      Resource = aws_s3_bucket.files.arn
    },
    {
      Sid      = "ReadWriteFiles"
      Effect   = "Allow"
      Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
      Resource = "${aws_s3_bucket.files.arn}/*"
    },
    {
      # The worker extends and hands back messages (spec 005, W-5 and W-7).
      Sid      = "UseEventsQueue"
      Effect   = "Allow"
      Action   = ["sqs:SendMessage", "sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility"]
      Resource = aws_sqs_queue.events.arn
    },
    {
      Sid      = "UseNotificationsTopic"
      Effect   = "Allow"
      Action   = ["sns:Subscribe", "sns:Publish"]
      Resource = aws_sns_topic.notifications.arn
    },
    {
      # Auction-close schedules, created and deleted by the worker in TurboBid's group only.
      Sid      = "ManageSchedules"
      Effect   = "Allow"
      Action   = ["scheduler:CreateSchedule", "scheduler:DeleteSchedule"]
      Resource = "arn:aws:scheduler:${var.region}:${local.account_id}:schedule/${aws_scheduler_schedule_group.turbobid.name}/*"
    },
    {
      Sid       = "PassSchedulerRole"
      Effect    = "Allow"
      Action    = "iam:PassRole"
      Resource  = aws_iam_role.scheduler.arn
      Condition = { StringEquals = { "iam:PassedToService" = "scheduler.amazonaws.com" } }
    },
    {
      # Settings and secrets, read at deploy time (H-4). SecureString values use the AWS
      # managed key, whose key policy already lets SSM decrypt for this account.
      Sid    = "ReadSettings"
      Effect = "Allow"
      Action = ["ssm:GetParametersByPath", "ssm:GetParameters", "ssm:GetParameter"]
      Resource = [
        "arn:aws:ssm:${var.region}:${local.account_id}:parameter${trimsuffix(local.ssm_prefix, "/")}",
        "arn:aws:ssm:${var.region}:${local.account_id}:parameter${local.ssm_prefix}*",
      ]
    },
  ]
}

resource "aws_iam_policy" "instance" {
  name        = "${var.name_prefix}-instance"
  description = "TurboBid services on their instance: Bedrock, S3, SQS, SNS, Scheduler, SSM"

  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = concat(local.bedrock_statements, local.service_statements)
  })
}

resource "aws_iam_role" "instance" {
  name = "${var.name_prefix}-instance"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "instance" {
  role       = aws_iam_role.instance.name
  policy_arn = aws_iam_policy.instance.arn
}

resource "aws_iam_instance_profile" "instance" {
  name = "${var.name_prefix}-instance"
  role = aws_iam_role.instance.name
}
