# EventBridge Scheduler (I-1, U-3): the group the worker creates auction-close schedules in,
# the role the scheduler assumes (it may only send to the events queue), and two nightly
# events in the worker's message envelope {event_type, payload}.

resource "aws_scheduler_schedule_group" "turbobid" {
  name = var.name_prefix
}

resource "aws_iam_role" "scheduler" {
  name = "${var.name_prefix}-scheduler"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "scheduler.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = { StringEquals = { "aws:SourceAccount" = local.account_id } }
    }]
  })
}

resource "aws_iam_role_policy" "scheduler_sends_events" {
  name = "send-to-events-queue"
  role = aws_iam_role.scheduler.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "sqs:SendMessage"
      Resource = aws_sqs_queue.events.arn
    }]
  })
}

locals {
  nightly_events = {
    # Spec 014 G-11.b: refresh the registry copy from data.gov.il.
    "registry.sync" = "cron(0 2 * * ? *)"
    # Spec 006c O-15: after the load, so expired documents lose their green.
    "badges.reevaluate" = "cron(0 4 * * ? *)"
  }
}

resource "aws_scheduler_schedule" "nightly" {
  for_each = local.nightly_events

  name                         = replace(each.key, ".", "-")
  group_name                   = aws_scheduler_schedule_group.turbobid.name
  schedule_expression          = each.value
  schedule_expression_timezone = "Asia/Jerusalem"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_sqs_queue.events.arn
    role_arn = aws_iam_role.scheduler.arn
    input    = jsonencode({ event_type = each.key, payload = {} })
  }
}
