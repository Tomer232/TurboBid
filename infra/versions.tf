terraform {
  # 1.7 brought mock providers, which the tests in tests/ use.
  required_version = ">= 1.7, < 2.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # State stays on the machine that runs Terraform and is never committed (I-2).
}
