# Feature 018: the production API module (routes, authorizers, CORS) in the local AWS emulator.
# NEVER deployed. scripts/local/app-infra.sh copies infra/modules/api to ./api in an assembled folder
# under .emulator/ together with this root and override/lambda_override.tf, so this folder alone
# is not a valid root (it has no ./api). Local state, no backend block.
#
# Safety: every service endpoint is a loopback address set in code and only the fake account
# 000000000000 is accepted, as in infra/emulator. Credentials and the CA certificate come from the
# environment (AWS_SHARED_CREDENTIALS_FILE, AWS_CA_BUNDLE) set by our scripts.

locals {
  stage       = "dev-emulator"
  name_prefix = "partyfinder-${local.stage}"
  endpoint    = "https://127.0.0.1:${var.emulator_port}"
  region      = "eu-central-1"
  account_id  = "000000000000"
  tags = {
    project = "partyfinder"
    stage   = local.stage
    owner   = "emulator"
  }
}

provider "aws" {
  region              = local.region
  allowed_account_ids = [local.account_id]
  s3_use_path_style   = true

  endpoints {
    apigatewayv2   = local.endpoint
    cloudwatchlogs = local.endpoint
    iam            = local.endpoint
    lambda         = local.endpoint
    sts            = local.endpoint
  }

  default_tags {
    tags = local.tags
  }
}

# Lambda code of the emulated function: returns the request context (scripts/local/context).
data "archive_file" "context" {
  type        = "zip"
  source_dir  = "${path.module}/context"
  output_path = "${path.module}/context.zip"
}

module "api" {
  source = "./api"

  name_prefix        = local.name_prefix
  log_retention_days = 1
  # The override replaces the package; the image does not exist locally.
  image_uri         = "unused.invalid/none:none"
  table_name        = var.table_name
  table_arn         = "arn:aws:dynamodb:${local.region}:${local.account_id}:table/${var.table_name}"
  image_bucket_name = var.image_bucket_name
  image_bucket_arn  = "arn:aws:s3:::${var.image_bucket_name}"
  site_domain       = "example.invalid"
  allow_localhost   = true

  user_pool_id         = var.user_pool_id
  user_pool_arn        = "arn:aws:cognito-idp:${local.region}:${local.account_id}:userpool/${var.user_pool_id}"
  user_pool_issuer     = "${local.endpoint}/${var.user_pool_id}"
  user_pool_client_id  = var.user_pool_client_id
  admin_pool_id        = var.admin_pool_id
  admin_pool_issuer    = "${local.endpoint}/${var.admin_pool_id}"
  admin_pool_client_id = var.admin_pool_client_id

  # the zip must exist before the function is created
  depends_on = [data.archive_file.context]
}

# The module's api_url output may use another host name; the loopback address comes from the API itself.
data "aws_apigatewayv2_api" "api" {
  api_id = module.api.api_id
}
