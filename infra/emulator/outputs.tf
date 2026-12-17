output "table_name" {
  description = "DynamoDB table name (TABLE_NAME of the API)."
  value       = module.data.table_name
}

output "image_bucket_name" {
  description = "Image bucket name (IMAGE_BUCKET). Derived from the module's name rule, so it exists although the bucket is created by CLI and not targeted."
  value       = "${local.name_prefix}-images"
}

output "user_pool_id" {
  description = "ID of the user pool (viewer, creator)."
  value       = module.auth.user_pool_id
}

output "admin_pool_id" {
  description = "ID of the admin pool."
  value       = module.auth.admin_pool_id
}

output "user_pool_client_id" {
  description = "App client ID of the user pool web client."
  value       = module.auth.user_pool_client_id
}

output "admin_pool_client_id" {
  description = "App client ID of the admin pool web client (feature 018)."
  value       = module.auth.admin_pool_client_id
}
