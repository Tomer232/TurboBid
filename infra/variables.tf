# Account-specific values (key pair, addresses, email) are set in terraform.tfvars, which is
# not committed: this repository is public. See terraform.tfvars.example.

variable "region" {
  description = "AWS region of every resource (U-1)."
  type        = string
  default     = "us-east-1"
}

variable "name_prefix" {
  description = "Prefix of every resource name."
  type        = string
  default     = "turbobid"
}

variable "instance_type" {
  description = "EC2 instance type of TurboBid's instance (N-1)."
  type        = string
  default     = "t3.xlarge"
}

variable "root_volume_gb" {
  description = "Size of the instance's encrypted gp3 root volume, in GB. The bootstrap needs 40 GB free (H-5)."
  type        = number
  default     = 50
}

variable "availability_zone" {
  description = "Availability zone of the default VPC's subnet the instance runs in."
  type        = string
  default     = "us-east-1a"
}

variable "ssh_key_name" {
  description = "Name of a key pair that already exists in the account. Terraform never creates a key or holds a private key."
  type        = string
}

variable "owner" {
  description = "Owner tag on the instance, as the class tags its instances. Empty: no Owner tag."
  type        = string
  default     = ""
}

variable "ssh_allowed_cidrs" {
  description = "Addresses allowed to reach port 22, in CIDR form."
  type        = list(string)

  validation {
    condition     = length(var.ssh_allowed_cidrs) > 0 && alltrue([for cidr in var.ssh_allowed_cidrs : can(cidrhost(cidr, 0))])
    error_message = "ssh_allowed_cidrs needs at least one address in CIDR form, such as a.b.c.d/32."
  }
}

variable "domain_name" {
  description = "Domain name of the site. Empty: plain HTTP on the Elastic IP. Set: HTTPS with an automatically renewed certificate (U-10)."
  type        = string
  default     = ""
}

variable "embedding_model_id" {
  description = "Bedrock model that embeds text (agent-service EMBEDDING_MODEL_ID)."
  type        = string
  default     = "amazon.titan-embed-text-v2:0"
}

variable "product_model_id" {
  description = "Bedrock model, Claude Sonnet 5.5, that reads documents and answers questions (agent-service DOCUMENT_MODEL_ID). A geography prefix such as us. means a cross-region inference profile."
  type        = string
}

variable "translation_model_id" {
  description = "Bedrock model, Claude Haiku 5.5, that translates a buyer's question or a seller's reply (spec 040 TR-4, agent-service TRANSLATION_MODEL_ID). A geography prefix such as us. means a cross-region inference profile. Empty: the product model translates and no permission is added."
  type        = string
  default     = "us.anthropic.claude-haiku-5-5"
}

variable "judge_model_id" {
  description = "Bedrock model of the evaluation judge (spec 013, ADR 005), Claude Sonnet 5.5. It may equal product_model_id. Empty: the judge does not run and no permission is added."
  type        = string
  default     = ""
}

variable "judge_backup_model_ids" {
  description = "Bedrock models the evaluation judge falls back to, in order (spec 013 D-9), Amazon Nova. Empty: no backup and no permission added."
  type        = list(string)
  default     = []

  validation {
    condition     = length(distinct(var.judge_backup_model_ids)) == length(var.judge_backup_model_ids) && alltrue([for model_id in var.judge_backup_model_ids : model_id != ""])
    error_message = "judge_backup_model_ids needs distinct, non-empty model ids."
  }
}

variable "budget_alert_email" {
  description = "Email for the monthly budget alert (NF-21). Empty: no budget is created."
  type        = string
  default     = ""
}

variable "monthly_budget_usd" {
  description = "Monthly budget in US dollars; the alert fires at 80 percent of it."
  type        = number
  default     = 25
}
