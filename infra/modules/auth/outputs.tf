data "aws_region" "current" {}

locals {
  hosted_ui_suffix = "auth.${data.aws_region.current.region}.amazoncognito.com"
  issuer_base      = "https://cognito-idp.${data.aws_region.current.region}.amazonaws.com"
}

output "user_pool_id" {
  description = "ID of the user pool (viewer, creator)."
  value       = aws_cognito_user_pool.users.id
}

output "user_pool_arn" {
  description = "ARN of the user pool."
  value       = aws_cognito_user_pool.users.arn
}

output "user_pool_client_id" {
  description = "App client ID of the user pool web client."
  value       = aws_cognito_user_pool_client.users.id
}

output "user_pool_domain" {
  description = "Hosted UI base URL of the user pool."
  value       = "https://${aws_cognito_user_pool_domain.users.domain}.${local.hosted_ui_suffix}"
}

output "user_pool_issuer" {
  description = "JWT issuer URL of the user pool."
  value       = "${local.issuer_base}/${aws_cognito_user_pool.users.id}"
}

output "admin_pool_id" {
  description = "ID of the admin pool."
  value       = aws_cognito_user_pool.admins.id
}

output "admin_pool_arn" {
  description = "ARN of the admin pool."
  value       = aws_cognito_user_pool.admins.arn
}

output "admin_pool_client_id" {
  description = "App client ID of the admin pool web client."
  value       = aws_cognito_user_pool_client.admins.id
}

output "admin_pool_domain" {
  description = "Hosted UI base URL of the admin pool."
  value       = "https://${aws_cognito_user_pool_domain.admins.domain}.${local.hosted_ui_suffix}"
}

output "admin_pool_issuer" {
  description = "JWT issuer URL of the admin pool."
  value       = "${local.issuer_base}/${aws_cognito_user_pool.admins.id}"
}
