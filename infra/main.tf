# TurboBid's AWS resources (spec 011, I-1). The EC2 instance belongs to the course: this
# configuration attaches to it (Elastic IP, a security group, a policy on its role) and never
# creates, replaces or modifies it. Other projects in the account are never referenced.

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project   = "turbobid"
      ManagedBy = "terraform"
    }
  }
}

data "aws_caller_identity" "current" {}

data "aws_instance" "target" {
  instance_id = var.instance_id
}

data "aws_subnet" "target" {
  id = data.aws_instance.target.subnet_id
}

locals {
  account_id = data.aws_caller_identity.current.account_id
}
