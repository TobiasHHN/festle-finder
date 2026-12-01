output "cloudfront_domain_name" {
  value = module.web.distribution_domain_name
}

output "cloudfront_distribution_id" {
  value = module.web.distribution_id
}

output "site_bucket_name" {
  value = module.web.bucket_name
}

output "default_tags" {
  description = "Tags applied to all resources via the provider."
  value       = local.tags
}

output "cognito_user_pool_id" {
  description = "User pool ID (viewer, creator). Lambda env var USER_POOL_ID."
  value       = module.auth.user_pool_id
}

output "cognito_user_pool_arn" {
  description = "User pool ARN."
  value       = module.auth.user_pool_arn
}

output "cognito_user_pool_client_id" {
  description = "User pool web client ID. Frontend EXPO_PUBLIC_COGNITO_USER_CLIENT_ID."
  value       = module.auth.user_pool_client_id
}

output "cognito_user_pool_domain" {
  description = "User pool Hosted UI URL. Frontend EXPO_PUBLIC_COGNITO_USER_DOMAIN."
  value       = module.auth.user_pool_domain
}

output "cognito_user_pool_issuer" {
  description = "User pool JWT issuer URL (API Gateway JWT authorizer)."
  value       = module.auth.user_pool_issuer
}

output "cognito_admin_pool_id" {
  description = "Admin pool ID. Lambda env var ADMIN_POOL_ID."
  value       = module.auth.admin_pool_id
}

output "cognito_admin_pool_arn" {
  description = "Admin pool ARN."
  value       = module.auth.admin_pool_arn
}

output "cognito_admin_pool_client_id" {
  description = "Admin pool web client ID. Frontend EXPO_PUBLIC_COGNITO_ADMIN_CLIENT_ID."
  value       = module.auth.admin_pool_client_id
}

output "cognito_admin_pool_domain" {
  description = "Admin pool Hosted UI URL. Frontend EXPO_PUBLIC_COGNITO_ADMIN_DOMAIN."
  value       = module.auth.admin_pool_domain
}

output "cognito_admin_pool_issuer" {
  description = "Admin pool JWT issuer URL (API Gateway JWT authorizer)."
  value       = module.auth.admin_pool_issuer
}

output "ecr_repository_url" {
  description = "ECR repository URL for the API container image."
  value       = module.ecr.repository_url
}

output "table_name" {
  description = "DynamoDB table name. Lambda env var TABLE_NAME."
  value       = module.data.table_name
}

output "api_url" {
  description = "API Gateway invoke URL. Frontend EXPO_PUBLIC_API_URL. null until image_digest is set."
  value       = one(module.api[*].api_url)
}

output "image_bucket_name" {
  description = "Private image bucket name (presigned POST uploads). Used by deploy scripts and the smoke test."
  value       = module.data.image_bucket_name
}

output "alerts_topic_arn" {
  description = "SNS alerts topic ARN. null when alarms are off."
  value       = one(module.monitoring[*].topic_arn)
}

output "api_access_log_group" {
  description = "API Gateway access log group name. null until image_digest is set."
  value       = one(module.api[*].access_log_group_name)
}

output "image_digest" {
  description = "Digest of the deployed API image. null until the API is deployed. Read by the deploy scripts (011)."
  value       = var.image_digest
}
