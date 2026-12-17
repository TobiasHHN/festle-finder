output "gateway_endpoint" {
  description = "Loopback endpoint of the emulated HTTP API (https://127.0.0.1:<port>)."
  value       = data.aws_apigatewayv2_api.api.api_endpoint
}

output "api_id" {
  description = "HTTP API ID."
  value       = module.api.api_id
}

output "function_name" {
  description = "Name of the emulated Lambda function."
  value       = module.api.function_name
}
