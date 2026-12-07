# Spec 011 section 10: TurboBid's own instance (AC-18), its role (AC-19), and a newer Ubuntu
# image that must not replace it (AC-20). The AWS provider is mocked, so this runs without an
# account and makes no AWS call.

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

  # Fixed network ids: a mocked value is otherwise new on every read, and a new subnet would
  # replace the instance in the second plan for a reason other than the image.
  mock_data "aws_vpc" {
    defaults = { id = "vpc-under-test" }
  }
  mock_data "aws_subnet" {
    defaults = { id = "subnet-under-test" }
  }

  # The image Canonical's public parameter names when the instance is first created.
  mock_data "aws_ssm_parameter" {
    defaults = { insecure_value = "ami-first-image" }
  }
}

variables {
  ssh_key_name      = "key-under-test"
  ssh_allowed_cidrs = ["0.0.0.0/0"]
  product_model_id  = "us.anthropic.claude-sonnet-5-5"

  # Every value an assertion below depends on is set here, so a local terraform.tfvars cannot
  # change the result.
  owner             = ""
  name_prefix       = "turbobid"
  instance_type     = "t3.xlarge"
  root_volume_gb    = 50
  availability_zone = "us-east-1a"
}

run "the_instance" {
  command = apply

  assert {
    condition     = aws_instance.site.instance_type == "t3.xlarge"
    error_message = "The instance must be a t3.xlarge by default."
  }

  assert {
    condition = (
      aws_instance.site.root_block_device[0].volume_type == "gp3"
      && aws_instance.site.root_block_device[0].volume_size == 50
      && aws_instance.site.root_block_device[0].encrypted
    )
    error_message = "The root volume must be an encrypted 50 GB gp3 volume."
  }

  assert {
    condition     = aws_instance.site.metadata_options[0].http_tokens == "required"
    error_message = "Instance metadata must require a session token (IMDSv2 only)."
  }

  assert {
    condition     = aws_instance.site.vpc_security_group_ids == toset([aws_security_group.site.id])
    error_message = "The TurboBid security group must be the instance's only group."
  }

  assert {
    condition = (
      aws_instance.site.iam_instance_profile == aws_iam_instance_profile.instance.name
      && aws_iam_instance_profile.instance.role == aws_iam_role.instance.name
    )
    error_message = "The instance must use the instance profile of the role Terraform creates."
  }

  assert {
    condition     = aws_instance.site.tags["Name"] == "turbobid" && !contains(keys(aws_instance.site.tags), "Owner")
    error_message = "The instance is named after name_prefix and has no Owner tag while owner is empty."
  }
}

run "the_instance_role" {
  command = plan

  assert {
    condition = [for statement in jsondecode(aws_iam_role.instance.assume_role_policy).Statement : statement.Principal] == [
      { Service = "ec2.amazonaws.com" },
    ]
    error_message = "Only EC2 may assume the instance role."
  }

  assert {
    condition = (
      aws_iam_role_policy_attachment.instance.role == aws_iam_role.instance.name
      && aws_iam_role_policy_attachment.instance.policy_arn == aws_iam_policy.instance.arn
    )
    error_message = "The TurboBid policy must be attached to the instance role."
  }
}

run "a_newer_image_keeps_the_instance" {
  command = plan

  override_data {
    target = data.aws_ssm_parameter.ubuntu_image
    values = { insecure_value = "ami-newer-image" }
  }

  assert {
    condition     = aws_instance.site.ami == "ami-first-image" && aws_instance.site.id == run.the_instance.instance_id
    error_message = "A newer Ubuntu image must leave the instance as it is, not replace it (N-5)."
  }
}
