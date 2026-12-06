# The public address and the firewall (I-1). Only the reverse proxy is reachable: 80 and 443
# from anywhere, 22 from the allowed addresses, no database or service port (NF-23.a).

resource "aws_eip" "site" {
  domain = "vpc"

  tags = {
    Name = "${var.name_prefix}-site"
  }
}

resource "aws_eip_association" "site" {
  instance_id   = var.instance_id
  allocation_id = aws_eip.site.id
}

resource "aws_security_group" "site" {
  name        = "${var.name_prefix}-site"
  description = "TurboBid: HTTP and HTTPS from anywhere, SSH from the allowed addresses"
  vpc_id      = data.aws_subnet.target.vpc_id
}

resource "aws_vpc_security_group_ingress_rule" "http" {
  security_group_id = aws_security_group.site.id
  description       = "Reverse proxy, plain HTTP"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 80
  to_port           = 80
}

resource "aws_vpc_security_group_ingress_rule" "https" {
  security_group_id = aws_security_group.site.id
  description       = "Reverse proxy, HTTPS"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_ingress_rule" "ssh" {
  for_each = toset(var.ssh_allowed_cidrs)

  security_group_id = aws_security_group.site.id
  description       = "SSH for the deploy and for maintenance"
  cidr_ipv4         = each.value
  ip_protocol       = "tcp"
  from_port         = 22
  to_port           = 22
}

resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.site.id
  description       = "AWS APIs, data.gov.il, package mirrors"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}

# Adds the group to the instance's network interface; the groups already there stay as they are.
resource "aws_network_interface_sg_attachment" "site" {
  security_group_id    = aws_security_group.site.id
  network_interface_id = data.aws_instance.target.network_interface_id
}
