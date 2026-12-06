# The events queue, its dead-letter queue and the notifications topic (I-1).

resource "aws_sqs_queue" "events_dead_letter" {
  name = "${var.name_prefix}-events-dead-letter"
  # Fourteen days, the longest SQS allows, to look at a failed message.
  message_retention_seconds = 1209600
}

resource "aws_sqs_queue" "events" {
  name                       = "${var.name_prefix}-events"
  visibility_timeout_seconds = 120

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.events_dead_letter.arn
    maxReceiveCount     = 3
  })
}

resource "aws_sqs_queue_redrive_allow_policy" "events_dead_letter" {
  queue_url = aws_sqs_queue.events_dead_letter.id

  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.events.arn]
  })
}

resource "aws_sns_topic" "notifications" {
  name = "${var.name_prefix}-notifications"
}
