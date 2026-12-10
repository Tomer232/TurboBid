# SSM parameters under /turbobid/ (I-1, H-4). Each deploy reads every parameter under the
# prefix into the services' environment file (deploy/write_environment.py), next to the
# non-secret settings in deploy/settings.env. deploy/tests check that together they cover every
# setting the services read (U-9).

locals {
  ssm_prefix = "/turbobid/"

  # Settings only the account knows, written here so the services and this configuration
  # always agree. SITE_BASE_URL is where links in emails point (spec 009 I-9.d): HTTPS once a
  # domain name is set (U-10). SSM refuses an empty value, so an empty translation model is
  # written as the product model, which is what agent-service falls back to anyway.
  account_settings = {
    AWS_REGION              = var.region
    FILES_BUCKET            = aws_s3_bucket.files.bucket
    EVENTS_QUEUE_URL        = aws_sqs_queue.events.url
    SCHEDULER_GROUP_NAME    = aws_scheduler_schedule_group.turbobid.name
    SCHEDULER_ROLE_ARN      = aws_iam_role.scheduler.arn
    EMBEDDING_MODEL_ID      = var.embedding_model_id
    DOCUMENT_MODEL_ID       = var.product_model_id
    TRANSLATION_MODEL_ID    = var.translation_model_id == "" ? var.product_model_id : var.translation_model_id
    SITE_ADDRESS            = var.domain_name == "" ? ":80" : var.domain_name
    SITE_BASE_URL           = var.domain_name == "" ? "http://${aws_eip.site.public_ip}" : "https://${var.domain_name}"
    NOTIFICATIONS_TOPIC_ARN = aws_sns_topic.notifications.arn
  }

  # Secrets: Terraform creates each one with a placeholder and never changes it again. The
  # values are set by hand (infra/README.md), so they are never in a Terraform file.
  secret_settings = [
    "SESSION_SECRET",
    "ADDRESS_HASH_SALT",
    "LISTING_DATABASE_PASSWORD",
    "AGENT_DATABASE_PASSWORD",
    "LANGFUSE_PUBLIC_KEY",
    "LANGFUSE_SECRET_KEY",
    # The evaluation runner's user (spec 013); left at the placeholder, it is written empty.
    "EVAL_USER_PASSWORD",
  ]
  secret_placeholder = "set-by-hand"
}

resource "aws_ssm_parameter" "account_setting" {
  for_each = local.account_settings

  name  = "${local.ssm_prefix}${each.key}"
  type  = "String"
  value = each.value
}

# The evaluation judge's model (spec 013, EV-11), only when set: SSM refuses an empty value, and
# without the parameter the runner reports the judge as not run.
resource "aws_ssm_parameter" "judge_model" {
  count = var.judge_model_id == "" ? 0 : 1

  name  = "${local.ssm_prefix}JUDGE_MODEL_ID"
  type  = "String"
  value = var.judge_model_id
}

# The judge's backups in the order they are tried (D-9), comma-separated as the runner reads
# them; only when there are some, for the same reason.
resource "aws_ssm_parameter" "judge_backup_models" {
  count = length(var.judge_backup_model_ids) == 0 ? 0 : 1

  name  = "${local.ssm_prefix}JUDGE_BACKUP_MODEL_IDS"
  type  = "String"
  value = join(",", var.judge_backup_model_ids)
}

resource "aws_ssm_parameter" "secret" {
  for_each = toset(local.secret_settings)

  name  = "${local.ssm_prefix}${each.key}"
  type  = "SecureString"
  value = local.secret_placeholder

  lifecycle {
    ignore_changes = [value]
  }
}
