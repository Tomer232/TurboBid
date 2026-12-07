# TurboBid's own instance (spec 011, N-1). Postgres keeps its data on the root volume (H-5),
# so the instance is only ever replaced on purpose (N-5).

# The current Ubuntu Server 24.04 LTS image for x86-64, published by Canonical.
data "aws_ssm_parameter" "ubuntu_image" {
  name = "/aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id"
}

resource "aws_instance" "site" {
  ami                    = data.aws_ssm_parameter.ubuntu_image.insecure_value
  instance_type          = var.instance_type
  subnet_id              = data.aws_subnet.instance.id
  vpc_security_group_ids = [aws_security_group.site.id]
  iam_instance_profile   = aws_iam_instance_profile.instance.name
  key_name               = var.ssh_key_name

  root_block_device {
    volume_type = "gp3"
    volume_size = var.root_volume_gb
    encrypted   = true
  }

  # IMDSv2 only: reading the role's credentials needs a session token.
  metadata_options {
    http_endpoint = "enabled"
    http_tokens   = "required"
  }

  tags = merge(
    { Name = var.name_prefix },
    var.owner == "" ? {} : { Owner = var.owner },
  )

  lifecycle {
    # A newer image from Canonical must not replace the machine and its database (N-5).
    ignore_changes = [ami]
  }
}
