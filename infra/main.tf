locals {
  # Browser origins allowed to upload images (S3 CORS); localhost only off prod.
  web_origins = concat(["https://${module.web.distribution_domain_name}"], var.stage != "prod" ? ["http://localhost:8081"] : [])

  log_retention_days = 14
  # null = on for prod, off for dev-<name>
  alarms_enabled = coalesce(var.enable_alarms, var.stage == "prod")
}

data "aws_caller_identity" "current" {}

module "web" {
  source = "./modules/web"

  name_prefix   = local.name_prefix
  force_destroy = var.stage != "prod" # dev stages must be destroyable

  image_bucket_id                   = module.data.image_bucket_policy_target # depends on the PAB
  image_bucket_arn                  = module.data.image_bucket_arn
  image_bucket_regional_domain_name = module.data.image_bucket_regional_domain_name
}

module "auth" {
  source = "./modules/auth"

  name_prefix         = local.name_prefix
  site_domain         = module.web.distribution_domain_name
  allow_localhost     = var.stage != "prod"
  deletion_protection = var.stage == "prod"
}

module "ecr" {
  source = "./modules/ecr"

  name_prefix  = local.name_prefix
  force_delete = var.stage != "prod" # dev stages must be destroyable
}

module "data" {
  source = "./modules/data"

  name_prefix  = local.name_prefix
  protect      = var.stage == "prod"
  cors_origins = local.web_origins
}

module "api" {
  source = "./modules/api"
  count  = var.image_digest == null ? 0 : 1

  name_prefix        = local.name_prefix
  log_retention_days = local.log_retention_days
  image_uri          = "${module.ecr.repository_url}@${var.image_digest}"
  table_name         = module.data.table_name
  table_arn          = module.data.table_arn
  site_domain        = module.web.distribution_domain_name

  image_bucket_name = module.data.image_bucket_name
  image_bucket_arn  = module.data.image_bucket_arn
  allow_localhost   = var.stage != "prod"

  user_pool_id         = module.auth.user_pool_id
  user_pool_arn        = module.auth.user_pool_arn
  user_pool_issuer     = module.auth.user_pool_issuer
  user_pool_client_id  = module.auth.user_pool_client_id
  admin_pool_id        = module.auth.admin_pool_id
  admin_pool_issuer    = module.auth.admin_pool_issuer
  admin_pool_client_id = module.auth.admin_pool_client_id
}

module "monitoring" {
  source = "./modules/monitoring"
  count  = local.alarms_enabled && var.image_digest != null ? 1 : 0

  name_prefix   = local.name_prefix
  function_name = module.api[0].function_name
  api_id        = module.api[0].api_id
  alert_email   = var.alert_email
  region        = var.region
  account_id    = data.aws_caller_identity.current.account_id
}
