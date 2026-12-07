# TurboBid's AWS resources (spec 011, I-1 and section 10): its own instance, role and security
# group, and everything the services use. Other projects in the account are never referenced,
# not even as data sources (N-6).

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

# The account's default VPC and its default subnet in the chosen zone: no new network (N-1).
data "aws_vpc" "default" {
  default = true
}

data "aws_subnet" "instance" {
  vpc_id            = data.aws_vpc.default.id
  availability_zone = var.availability_zone
  default_for_az    = true
}

locals {
  account_id = data.aws_caller_identity.current.account_id
}
