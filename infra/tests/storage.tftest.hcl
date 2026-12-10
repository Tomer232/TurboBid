# Spec 043 RT-3: backups expire after 14 days and nothing else in the bucket does. The AWS
# provider is mocked, so this runs without an account and makes no AWS call.

mock_provider "aws" {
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
  region            = "us-east-1"
  name_prefix       = "turbobid"
  judge_model_id    = ""
}

run "backups_expire_after_fourteen_days" {
  command = apply

  assert {
    condition     = length(aws_s3_bucket_lifecycle_configuration.files.rule) == 1
    error_message = "The private bucket has one lifecycle rule."
  }

  assert {
    condition     = one(aws_s3_bucket_lifecycle_configuration.files.rule[0].filter).prefix == "backups/"
    error_message = "Only the backups/ prefix expires."
  }

  assert {
    condition     = one(aws_s3_bucket_lifecycle_configuration.files.rule[0].expiration).days == 14
    error_message = "Backups expire after 14 days."
  }
}
