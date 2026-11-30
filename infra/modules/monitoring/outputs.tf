output "topic_arn" {
  description = "ARN of the alerts SNS topic."
  value       = aws_sns_topic.alerts.arn
}

output "alarm_names" {
  description = "Names of the 4 CloudWatch alarms."
  value = [
    aws_cloudwatch_metric_alarm.lambda_errors.alarm_name,
    aws_cloudwatch_metric_alarm.lambda_throttles.alarm_name,
    aws_cloudwatch_metric_alarm.lambda_duration_p95.alarm_name,
    aws_cloudwatch_metric_alarm.api_5xx.alarm_name,
  ]
}
