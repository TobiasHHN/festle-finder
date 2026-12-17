# Test root for feature 017: creates the real auth and data modules in the local
# AWS emulator. Local state, no backend block. Applied by scripts/emulator/up.sh with
#   -target=module.auth -target=module.data.aws_dynamodb_table.main
# because bucket creation through Terraform fails on the emulator (the S3 Control
# hostname does not resolve). The bucket is created with the AWS CLI instead.
#
# Safety (AC-5): a plain "terraform apply" here cannot reach a real AWS account.
# Every service endpoint is a loopback address set in code, and only the fake
# account 000000000000 is accepted. Credentials and the CA certificate come from
# the environment (AWS_SHARED_CREDENTIALS_FILE, AWS_CA_BUNDLE) set by our scripts.

locals {
  stage       = "dev-emulator"
  name_prefix = "partyfinder-${local.stage}"
  endpoint    = "https://127.0.0.1:${var.emulator_port}"
  tags = {
    project = "partyfinder"
    stage   = local.stage
    owner   = "emulator"
  }
}

provider "aws" {
  region              = "eu-central-1"
  allowed_account_ids = ["000000000000"]
  s3_use_path_style   = true

  endpoints {
    dynamodb   = local.endpoint
    cognitoidp = local.endpoint
    s3         = local.endpoint
    s3control  = local.endpoint
    sts        = local.endpoint
    iam        = local.endpoint
  }

  default_tags {
    tags = local.tags
  }
}

module "auth" {
  source = "../modules/auth"

  name_prefix         = local.name_prefix
  site_domain         = "example.invalid"
  allow_localhost     = true
  deletion_protection = false
}

module "data" {
  source = "../modules/data"

  name_prefix  = local.name_prefix
  protect      = false
  cors_origins = ["http://localhost"]
}
