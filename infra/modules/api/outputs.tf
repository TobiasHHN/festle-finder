output "api_url" {
  description = "API invoke URL (default stage)."
  value       = aws_apigatewayv2_stage.default.invoke_url
}

output "api_id" {
  description = "HTTP API ID."
  value       = aws_apigatewayv2_api.api.id
}

output "execution_arn" {
  description = "HTTP API execution ARN."
  value       = aws_apigatewayv2_api.api.execution_arn
}

output "function_name" {
  description = "Lambda function name."
  value       = aws_lambda_function.api.function_name
}

output "function_arn" {
  description = "Lambda function ARN."
  value       = aws_lambda_function.api.arn
}

output "log_group_name" {
  description = "Lambda CloudWatch log group name."
  value       = aws_cloudwatch_log_group.api.name
}

output "access_log_group_name" {
  description = "API Gateway access log group name."
  value       = aws_cloudwatch_log_group.access.name
}

output "role_name" {
  description = "Lambda execution role name."
  value       = aws_iam_role.api.name
}
