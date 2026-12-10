# AC-17 and U-2: the instance policy with and without a judge model, and the translation
# model (spec 040 TR-4). The AWS provider is
# mocked, so this runs without an account and makes no AWS call.

mock_provider "aws" {
  # The provider still validates arguments that take an ARN, so those mocked values need
  # the shape of an ARN.
  mock_resource "aws_iam_policy" {
    defaults = { arn = "arn:aws:iam::aws:policy/mocked" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::aws:role/mocked" }
  }
  mock_resource "aws_sqs_queue" {
    defaults = { arn = "arn:aws:sqs:us-east-1::mocked" }
  }
}

variables {
  ssh_key_name      = "key-under-test"
  ssh_allowed_cidrs = ["0.0.0.0/0"]
  product_model_id  = "us.anthropic.claude-sonnet-5-5"

  # Every value an assertion below depends on is set here, so a local terraform.tfvars cannot
  # change the result. The judge and translation models are set per run.
  region               = "us-east-1"
  name_prefix          = "turbobid"
  judge_model_id       = ""
  translation_model_id = ""
}

run "without_a_judge_model" {
  command = apply

  variables {
    judge_model_id = ""
  }

  assert {
    condition = [for statement in jsondecode(aws_iam_policy.instance.policy).Statement : statement.Sid if startswith(statement.Sid, "Invoke")] == [
      "InvokeEmbeddingModel", "InvokeProductModel",
    ]
    error_message = "An empty judge_model_id must add no Bedrock statement."
  }
}

run "with_a_judge_model" {
  command = apply

  variables {
    judge_model_id = "amazon.nova-pro-v1:0"
  }

  assert {
    condition = one([for statement in jsondecode(aws_iam_policy.instance.policy).Statement : statement.Resource if statement.Sid == "InvokeJudgeModel"]) == [
      "arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-pro-v1:0",
    ]
    error_message = "A plain judge model id must allow that foundation model in this region only."
  }
}

run "inference_profile_allows_the_profile_and_its_models" {
  command = apply

  assert {
    condition = alltrue([
      for resource in one([for statement in jsondecode(aws_iam_policy.instance.policy).Statement : statement.Resource if statement.Sid == "InvokeProductModel"]) :
      endswith(resource, ":inference-profile/us.anthropic.claude-sonnet-5-5") || resource == "arn:aws:bedrock:us-*::foundation-model/anthropic.claude-sonnet-5-5"
    ])
    error_message = "A us. model id must allow its inference profile and the model in the profile's regions only."
  }

  assert {
    condition     = aws_sqs_queue.events.visibility_timeout_seconds == 120 && jsondecode(aws_sqs_queue.events.redrive_policy).maxReceiveCount == 3
    error_message = "The events queue needs a 120 s visibility timeout and a dead-letter queue after 3 receives."
  }

  assert {
    condition     = toset(keys(aws_scheduler_schedule.nightly)) == toset(["registry.sync", "badges.reevaluate"])
    error_message = "Both nightly events must be scheduled (U-3)."
  }
}

run "judge_is_the_product_model_with_two_backups" {
  command = apply

  variables {
    judge_model_id         = "us.anthropic.claude-sonnet-5-5"
    judge_backup_model_ids = ["us.amazon.nova-pro-v1:0", "us.amazon.nova-2-lite-v1:0"]
  }

  assert {
    condition = toset(flatten([for statement in jsondecode(aws_iam_policy.instance.policy).Statement : statement.Resource if startswith(statement.Sid, "Invoke")])) == toset([
      "arn:aws:bedrock:us-east-1::foundation-model/amazon.titan-embed-text-v2:0",
      "arn:aws:bedrock:us-east-1:${data.aws_caller_identity.current.account_id}:inference-profile/us.anthropic.claude-sonnet-5-5",
      "arn:aws:bedrock:us-*::foundation-model/anthropic.claude-sonnet-5-5",
      "arn:aws:bedrock:us-east-1:${data.aws_caller_identity.current.account_id}:inference-profile/us.amazon.nova-pro-v1:0",
      "arn:aws:bedrock:us-*::foundation-model/amazon.nova-pro-v1:0",
      "arn:aws:bedrock:us-east-1:${data.aws_caller_identity.current.account_id}:inference-profile/us.amazon.nova-2-lite-v1:0",
      "arn:aws:bedrock:us-*::foundation-model/amazon.nova-2-lite-v1:0",
    ])
    error_message = "The policy must allow exactly the embedding model, the product model and the two backups."
  }

  assert {
    condition = [for statement in jsondecode(aws_iam_policy.instance.policy).Statement : statement.Sid if startswith(statement.Sid, "Invoke")] == [
      "InvokeEmbeddingModel", "InvokeJudgeBackupModel1", "InvokeJudgeBackupModel2", "InvokeProductModel",
    ]
    error_message = "A judge equal to the product model must not repeat the product model's statement."
  }

  assert {
    condition     = one(aws_ssm_parameter.judge_backup_models).value == "us.amazon.nova-pro-v1:0,us.amazon.nova-2-lite-v1:0"
    error_message = "JUDGE_BACKUP_MODEL_IDS must list the backups in order, comma-separated."
  }
}

run "translation_model_is_claude_haiku" {
  command = apply

  variables {
    translation_model_id = "us.anthropic.claude-haiku-5-5"
  }

  assert {
    condition = one([for statement in jsondecode(aws_iam_policy.instance.policy).Statement : statement.Resource if statement.Sid == "InvokeTranslationModel"]) == [
      "arn:aws:bedrock:us-east-1:${data.aws_caller_identity.current.account_id}:inference-profile/us.anthropic.claude-haiku-5-5",
      "arn:aws:bedrock:us-*::foundation-model/anthropic.claude-haiku-5-5",
    ]
    error_message = "The translation model must allow the Haiku inference profile and the Haiku model in the profile's regions."
  }

  assert {
    condition     = aws_ssm_parameter.account_setting["TRANSLATION_MODEL_ID"].value == "us.anthropic.claude-haiku-5-5"
    error_message = "TRANSLATION_MODEL_ID must be the translation model."
  }
}

run "translation_model_empty_or_already_allowed_adds_no_statement" {
  command = apply

  variables {
    translation_model_id = ""
  }

  assert {
    condition = [for statement in jsondecode(aws_iam_policy.instance.policy).Statement : statement.Sid if startswith(statement.Sid, "Invoke")] == [
      "InvokeEmbeddingModel", "InvokeProductModel",
    ]
    error_message = "An empty translation_model_id must add no Bedrock statement."
  }

  assert {
    condition     = aws_ssm_parameter.account_setting["TRANSLATION_MODEL_ID"].value == "us.anthropic.claude-sonnet-5-5"
    error_message = "An empty translation_model_id must be written as the product model, since SSM refuses an empty value."
  }
}

run "translation_model_equal_to_the_product_model_adds_no_statement" {
  command = apply

  variables {
    translation_model_id = "us.anthropic.claude-sonnet-5-5"
  }

  assert {
    condition = [for statement in jsondecode(aws_iam_policy.instance.policy).Statement : statement.Sid if startswith(statement.Sid, "Invoke")] == [
      "InvokeEmbeddingModel", "InvokeProductModel",
    ]
    error_message = "A translation model already allowed must not repeat its statement."
  }
}
