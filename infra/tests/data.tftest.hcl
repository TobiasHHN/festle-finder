# Offline plan-time tests for the data and ecr modules and root outputs (feature 002 T-20).
# No AWS calls: the provider is mocked. Run: terraform init -backend=false && terraform test

mock_provider "aws" {
  mock_resource "aws_cognito_user_pool" {
    defaults = {
      id = "eu-central-1_Abc123XyZ"
    }
  }
  # Needed by root runs that set image_digest (api module).
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::123456789012:role/mock-role"
    }
  }
  mock_resource "aws_lambda_function" {
    defaults = {
      arn        = "arn:aws:lambda:eu-central-1:123456789012:function:mock"
      invoke_arn = "arn:aws:apigateway:eu-central-1:lambda:path/2015-03-31/functions/arn:aws:lambda:eu-central-1:123456789012:function:mock/invocations"
    }
  }
  # Needed by root runs that set image_digest (api access logs, monitoring).
  mock_resource "aws_cloudwatch_log_group" {
    defaults = {
      arn = "arn:aws:logs:eu-central-1:123456789012:log-group:mock"
    }
  }
  mock_resource "aws_sns_topic" {
    defaults = {
      arn = "arn:aws:sns:eu-central-1:123456789012:mock-alerts"
    }
  }
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }
  mock_resource "aws_apigatewayv2_api" {
    defaults = {
      execution_arn = "arn:aws:execute-api:eu-central-1:123456789012:mockapi"
    }
  }
}

run "data_dev" {
  command = apply
  module {
    source = "./modules/data"
  }
  variables {
    name_prefix  = "partyfinder-dev-anna"
    protect      = false
    cors_origins = ["https://d111.cloudfront.net", "http://localhost:8081"]
  }

  assert {
    condition     = aws_dynamodb_table.main.name == "partyfinder-dev-anna-table"
    error_message = "Table name must be <name_prefix>-table."
  }
  assert {
    condition     = aws_dynamodb_table.main.billing_mode == "PAY_PER_REQUEST"
    error_message = "Table must be on-demand."
  }
  assert {
    condition     = aws_dynamodb_table.main.hash_key == "PK" && aws_dynamodb_table.main.range_key == "SK"
    error_message = "Keys must be PK/SK."
  }
  assert {
    condition     = length(aws_dynamodb_table.main.global_secondary_index) == 2
    error_message = "Exactly two GSIs expected."
  }
  assert {
    condition = alltrue([
      for g in aws_dynamodb_table.main.global_secondary_index :
      g.projection_type == "ALL" && ((g.name == "GSI1" && g.hash_key == "GSI1PK" && g.range_key == "GSI1SK") || (g.name == "GSI2" && g.hash_key == "GSI2PK" && g.range_key == "GSI2SK"))
    ])
    error_message = "GSI1/GSI2 keys and ALL projection."
  }
  assert {
    condition     = aws_dynamodb_table.main.server_side_encryption[0].enabled == true
    error_message = "SSE must be enabled."
  }
  assert {
    condition     = aws_dynamodb_table.main.point_in_time_recovery[0].enabled == false && aws_dynamodb_table.main.deletion_protection_enabled == false
    error_message = "Dev: no PITR, no deletion protection."
  }
  assert {
    condition     = aws_s3_bucket.images.bucket == "partyfinder-dev-anna-images" && aws_s3_bucket.images.force_destroy == true
    error_message = "Image bucket must be <name_prefix>-images and destroyable on dev."
  }
  assert {
    condition = (aws_s3_bucket_public_access_block.images.block_public_acls && aws_s3_bucket_public_access_block.images.block_public_policy
    && aws_s3_bucket_public_access_block.images.ignore_public_acls && aws_s3_bucket_public_access_block.images.restrict_public_buckets)
    error_message = "All four public access blocks must be true."
  }
  assert {
    condition     = one(aws_s3_bucket_ownership_controls.images.rule).object_ownership == "BucketOwnerEnforced"
    error_message = "BucketOwnerEnforced required."
  }
  assert {
    condition     = one(aws_s3_bucket_server_side_encryption_configuration.images.rule).apply_server_side_encryption_by_default[0].sse_algorithm == "AES256"
    error_message = "SSE AES256 required."
  }
  assert {
    condition = (length(aws_s3_bucket_cors_configuration.images.cors_rule) == 1
      && one(aws_s3_bucket_cors_configuration.images.cors_rule).allowed_methods == toset(["POST"])
      && one(aws_s3_bucket_cors_configuration.images.cors_rule).allowed_origins == toset(["https://d111.cloudfront.net", "http://localhost:8081"])
      && try(length(one(aws_s3_bucket_cors_configuration.images.cors_rule).allowed_headers), 0) == 0
    && one(aws_s3_bucket_cors_configuration.images.cors_rule).max_age_seconds == 3600)
    error_message = "CORS: exactly one POST rule, given origins, no allowed headers, max age 3600."
  }
}

run "data_prod" {
  command = apply
  module {
    source = "./modules/data"
  }
  variables {
    name_prefix  = "partyfinder-prod"
    protect      = true
    cors_origins = ["https://d111.cloudfront.net"]
  }

  assert {
    condition     = aws_dynamodb_table.main.point_in_time_recovery[0].enabled == true && aws_dynamodb_table.main.deletion_protection_enabled == true
    error_message = "Prod: PITR and deletion protection on."
  }
  assert {
    condition     = aws_s3_bucket.images.force_destroy == false
    error_message = "Prod: image bucket force_destroy false."
  }
}

run "data_cors_wildcard_rejected" {
  command = plan
  module {
    source = "./modules/data"
  }
  variables {
    name_prefix  = "partyfinder-dev-anna"
    cors_origins = ["*"]
  }
  expect_failures = [var.cors_origins]
}

run "data_cors_empty_rejected" {
  command = plan
  module {
    source = "./modules/data"
  }
  variables {
    name_prefix  = "partyfinder-dev-anna"
    cors_origins = []
  }
  expect_failures = [var.cors_origins]
}

run "ecr_dev" {
  command = apply
  module {
    source = "./modules/ecr"
  }
  variables {
    name_prefix  = "partyfinder-dev-anna"
    force_delete = true
  }

  assert {
    condition     = aws_ecr_repository.api.name == "partyfinder-dev-anna-api"
    error_message = "Repository name must be <name_prefix>-api."
  }
  assert {
    condition     = aws_ecr_repository.api.image_tag_mutability == "IMMUTABLE"
    error_message = "Tags must be immutable."
  }
  assert {
    condition     = aws_ecr_repository.api.image_scanning_configuration[0].scan_on_push == true
    error_message = "Scan on push required."
  }
  assert {
    condition     = jsondecode(aws_ecr_lifecycle_policy.api.policy).rules[0].selection.countNumber == 10
    error_message = "Lifecycle must keep the last 10 images."
  }
  assert {
    condition     = aws_ecr_repository.api.force_delete == true
    error_message = "Dev: force_delete true."
  }
}

run "ecr_prod" {
  command = apply
  module {
    source = "./modules/ecr"
  }
  variables {
    name_prefix  = "partyfinder-prod"
    force_delete = false
  }

  assert {
    condition     = aws_ecr_repository.api.force_delete == false
    error_message = "Prod: force_delete false."
  }
}

run "root_dev" {
  command = apply
  variables {
    stage = "dev-anna"
    owner = "anna"
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.site
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.images
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  assert {
    condition     = output.ecr_repository_url != null && output.table_name != null
    error_message = "Root outputs ecr_repository_url and table_name must be set."
  }
  assert {
    condition     = module.ecr.repository_name == "partyfinder-dev-anna-api" && module.data.table_name == "partyfinder-dev-anna-table"
    error_message = "Root wiring must use name_prefix."
  }
  assert {
    condition     = output.image_bucket_name == "partyfinder-dev-anna-images"
    error_message = "Output image_bucket_name must be partyfinder-<stage>-images."
  }
}

run "root_prod_cors_no_localhost" {
  command = apply
  variables {
    stage = "prod"
    owner = "team"
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.site
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.images
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  assert {
    condition     = length(module.data.image_bucket_cors_origins) == 1 && alltrue([for o in module.data.image_bucket_cors_origins : !strcontains(o, "localhost")])
    error_message = "Prod CORS origins must only contain the CloudFront origin."
  }
  assert {
    condition     = output.image_bucket_name == "partyfinder-prod-images"
    error_message = "Output image_bucket_name must be partyfinder-<stage>-images."
  }
}

run "root_dev_cors_has_localhost" {
  command = apply
  variables {
    stage = "dev-anna"
    owner = "anna"
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.site
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.images
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  assert {
    condition     = contains(module.data.image_bucket_cors_origins, "http://localhost:8081") && length(module.data.image_bucket_cors_origins) == 2
    error_message = "Dev CORS origins must include localhost:8081 plus CloudFront."
  }
}

run "root_dev_with_digest_image_bucket" {
  command = apply
  variables {
    stage        = "dev-anna"
    owner        = "anna"
    image_digest = "sha256:0000000000000000000000000000000000000000000000000000000000000000"
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.site
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.images
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  assert {
    condition     = output.image_bucket_name == "partyfinder-dev-anna-images"
    error_message = "Output image_bucket_name must be partyfinder-<stage>-images."
  }
}

run "root_prod_with_digest_image_bucket" {
  command = apply
  variables {
    stage        = "prod"
    owner        = "team"
    image_digest = "sha256:0000000000000000000000000000000000000000000000000000000000000000"
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.site
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.images
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  assert {
    condition     = output.image_bucket_name == "partyfinder-prod-images"
    error_message = "Output image_bucket_name must be partyfinder-<stage>-images."
  }
}
