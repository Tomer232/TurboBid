output "site_address" {
  description = "The Elastic IP: the EC2_HOST GitHub secret, and the site's address until a domain is set."
  value       = aws_eip.site.public_ip
}

output "instance_id" {
  description = "TurboBid's instance: to stop it when not in use, and start it again."
  value       = aws_instance.site.id
}

output "files_bucket" {
  description = "The private bucket: photos and documents, models, nightly backups."
  value       = aws_s3_bucket.files.bucket
}

output "events_queue_url" {
  value = aws_sqs_queue.events.url
}

output "events_dead_letter_queue_url" {
  value = aws_sqs_queue.events_dead_letter.url
}

output "notifications_topic_arn" {
  value = aws_sns_topic.notifications.arn
}
