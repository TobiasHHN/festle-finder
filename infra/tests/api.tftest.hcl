# Offline tests for the api module and root wiring (feature 002 T-21). Mocked provider.

mock_provider "aws" {
  mock_resource "aws_cognito_user_pool" {
    defaults = {
      id = "eu-central-1_Abc123XyZ"
    }
  }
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
  mock_resource "aws_cloudwatch_log_group" {
    defaults = {
      arn = "arn:aws:logs:eu-central-1:123456789012:log-group:mock"
    }
  }
  mock_resource "aws_apigatewayv2_api" {
    defaults = {
      execution_arn = "arn:aws:execute-api:eu-central-1:123456789012:mockapi"
    }
  }
}

run "api_dev" {
  command = apply
  module {
    source = "./modules/api"
  }
  variables {
    name_prefix     = "partyfinder-dev-x"
    image_uri       = "123456789012.dkr.ecr.eu-central-1.amazonaws.com/partyfinder-dev-x-api@sha256:0000000000000000000000000000000000000000000000000000000000000000"
    table_name      = "partyfinder-dev-x-table"
    table_arn       = "arn:aws:dynamodb:eu-central-1:123456789012:table/partyfinder-dev-x-table"
    site_domain     = "d111.cloudfront.net"
    allow_localhost = true

    image_bucket_name = "partyfinder-dev-x-images"
    image_bucket_arn  = "arn:aws:s3:::partyfinder-dev-x-images"

    user_pool_id         = "eu-central-1_UserPool1"
    user_pool_arn        = "arn:aws:cognito-idp:eu-central-1:123456789012:userpool/eu-central-1_UserPool1"
    user_pool_issuer     = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_UserPool1"
    user_pool_client_id  = "userclient123"
    admin_pool_id        = "eu-central-1_AdminPool1"
    admin_pool_issuer    = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_AdminPool1"
    admin_pool_client_id = "adminclient456"
  }

  assert {
    condition     = aws_lambda_function.api.function_name == "partyfinder-dev-x-api" && aws_lambda_function.api.package_type == "Image" && aws_lambda_function.api.architectures[0] == "arm64" && length(aws_lambda_function.api.architectures) == 1
    error_message = "Lambda name/package type/arch."
  }
  assert {
    condition     = aws_lambda_function.api.memory_size == 512 && aws_lambda_function.api.timeout == 29
    error_message = "Lambda memory/timeout."
  }
  assert {
    condition     = endswith(aws_lambda_function.api.image_uri, "@sha256:0000000000000000000000000000000000000000000000000000000000000000")
    error_message = "Image must be pinned by digest."
  }
  assert {
    condition     = aws_lambda_function.api.environment[0].variables.TABLE_NAME == "partyfinder-dev-x-table"
    error_message = "TABLE_NAME env var."
  }
  assert {
    condition     = length(aws_lambda_function.api.vpc_config) == 0
    error_message = "No VPC."
  }
  assert {
    condition     = jsondecode(aws_iam_role.api.assume_role_policy).Statement[0].Principal.Service == "lambda.amazonaws.com"
    error_message = "Role must be assumable by lambda."
  }
  assert {
    condition     = aws_iam_role_policy_attachment.basic_execution.policy_arn == "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
    error_message = "Basic execution role attached."
  }
  assert {
    condition = (
      length(jsondecode(aws_iam_role_policy.dynamodb.policy).Statement) == 1 &&
      length(jsondecode(aws_iam_role_policy.dynamodb.policy).Statement[0].Action) == 5 &&
      toset(jsondecode(aws_iam_role_policy.dynamodb.policy).Statement[0].Action) == toset(["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query"])
    )
    error_message = "IAM actions must be exactly the 5 DynamoDB actions."
  }
  assert {
    condition = (
      toset(jsondecode(aws_iam_role_policy.dynamodb.policy).Statement[0].Resource) == toset([var.table_arn, "${var.table_arn}/index/*"]) &&
      length(jsondecode(aws_iam_role_policy.dynamodb.policy).Statement[0].Resource) == 2 &&
      !contains(jsondecode(aws_iam_role_policy.dynamodb.policy).Statement[0].Resource, "*") &&
      alltrue([for a in jsondecode(aws_iam_role_policy.dynamodb.policy).Statement[0].Action : !strcontains(a, "*")])
    )
    error_message = "IAM resources must be table + index only, no wildcard actions."
  }
  assert {
    condition = (
      aws_iam_role_policy.cognito.name == "cognito-creator-group" &&
      length(jsondecode(aws_iam_role_policy.cognito.policy).Statement) == 1 &&
      jsondecode(aws_iam_role_policy.cognito.policy).Statement[0].Effect == "Allow" &&
      jsondecode(aws_iam_role_policy.cognito.policy).Statement[0].Action == ["cognito-idp:AdminAddUserToGroup"] &&
      jsondecode(aws_iam_role_policy.cognito.policy).Statement[0].Resource == [var.user_pool_arn]
    )
    error_message = "Cognito policy: exactly AdminAddUserToGroup on the User Pool ARN."
  }
  assert {
    condition = (
      !strcontains(aws_iam_role_policy.cognito.policy, "*") &&
      !strcontains(aws_iam_role_policy.cognito.policy, "AdminPool1") &&
      !strcontains(aws_iam_role_policy.cognito.policy, "userpool/eu-central-1_AdminPool1")
    )
    error_message = "Cognito policy must have no wildcard and not reference the Admin Pool."
  }
  # feature 007 AC-23: image bucket env var and scoped S3 policy
  assert {
    condition     = aws_lambda_function.api.environment[0].variables.IMAGE_BUCKET == var.image_bucket_name
    error_message = "IMAGE_BUCKET env var must equal the image bucket name."
  }
  assert {
    condition = (
      aws_iam_role_policy.s3_images.name == "s3-images" &&
      length(jsondecode(aws_iam_role_policy.s3_images.policy).Statement) == 1 &&
      jsondecode(aws_iam_role_policy.s3_images.policy).Statement[0].Effect == "Allow" &&
      length(jsondecode(aws_iam_role_policy.s3_images.policy).Statement[0].Action) == 2 &&
      toset(jsondecode(aws_iam_role_policy.s3_images.policy).Statement[0].Action) == toset(["s3:PutObject", "s3:DeleteObject"]) &&
      jsondecode(aws_iam_role_policy.s3_images.policy).Statement[0].Resource == ["arn:aws:s3:::partyfinder-dev-x-images/images/*"]
    )
    error_message = "s3-images policy: exactly PutObject+DeleteObject on <bucket>/images/*."
  }
  # AC-24: no wildcard actions and no bare bucket ARN in any role policy
  assert {
    condition = alltrue(flatten([
      for p in [aws_iam_role_policy.dynamodb.policy, aws_iam_role_policy.cognito.policy, aws_iam_role_policy.s3_images.policy] : [
        for s in jsondecode(p).Statement : concat(
          [for a in tolist(s.Action) : a != "*" && a != "s3:*"],
          [for r in tolist(s.Resource) : r != var.image_bucket_arn && r != "*"],
        )
      ]
    ]))
    error_message = "No role policy may use '*'/'s3:*' actions or the bare bucket ARN as resource."
  }
  assert {
    condition     = aws_cloudwatch_log_group.api.name == "/aws/lambda/partyfinder-dev-x-api" && aws_cloudwatch_log_group.api.retention_in_days == 14
    error_message = "Log group name/retention."
  }
  assert {
    condition     = aws_apigatewayv2_api.api.protocol_type == "HTTP" && aws_apigatewayv2_api.api.name == "partyfinder-dev-x-api"
    error_message = "HTTP API."
  }
  assert {
    condition = (
      aws_apigatewayv2_api.api.cors_configuration[0].allow_origins == toset(["https://d111.cloudfront.net", "http://localhost:8081"]) &&
      aws_apigatewayv2_api.api.cors_configuration[0].allow_methods == toset(["GET", "POST", "PUT", "DELETE", "OPTIONS"]) &&
      aws_apigatewayv2_api.api.cors_configuration[0].allow_headers == toset(["Authorization", "Content-Type"]) &&
      aws_apigatewayv2_api.api.cors_configuration[0].max_age == 3600
    )
    error_message = "CORS (dev includes localhost)."
  }
  assert {
    condition     = aws_apigatewayv2_integration.lambda.integration_type == "AWS_PROXY" && aws_apigatewayv2_integration.lambda.payload_format_version == "2.0"
    error_message = "Integration AWS_PROXY, payload 2.0."
  }
  assert {
    condition     = aws_lambda_function.api.environment[0].variables.USER_POOL_ID == "eu-central-1_UserPool1" && aws_lambda_function.api.environment[0].variables.ADMIN_POOL_ID == "eu-central-1_AdminPool1"
    error_message = "USER_POOL_ID / ADMIN_POOL_ID env vars."
  }
  assert {
    condition = (
      aws_apigatewayv2_authorizer.users.authorizer_type == "JWT" &&
      aws_apigatewayv2_authorizer.users.name == "users" &&
      aws_apigatewayv2_authorizer.users.identity_sources == toset(["$request.header.Authorization"]) &&
      aws_apigatewayv2_authorizer.users.jwt_configuration[0].issuer == "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_UserPool1" &&
      aws_apigatewayv2_authorizer.users.jwt_configuration[0].audience == toset(["userclient123"])
    )
    error_message = "users authorizer: JWT, header, User Pool issuer, user client audience."
  }
  assert {
    condition = (
      aws_apigatewayv2_authorizer.admins.authorizer_type == "JWT" &&
      aws_apigatewayv2_authorizer.admins.name == "admins" &&
      aws_apigatewayv2_authorizer.admins.identity_sources == toset(["$request.header.Authorization"]) &&
      aws_apigatewayv2_authorizer.admins.jwt_configuration[0].issuer == "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_AdminPool1" &&
      aws_apigatewayv2_authorizer.admins.jwt_configuration[0].audience == toset(["adminclient456"])
    )
    error_message = "admins authorizer: JWT, header, Admin Pool issuer, admin client audience."
  }
  assert {
    condition = alltrue([
      for r in [aws_apigatewayv2_route.health, aws_apigatewayv2_route.events_list, aws_apigatewayv2_route.events_get] :
      r.authorization_type == "NONE" && (r.authorizer_id == null || r.authorizer_id == "")
    ])
    error_message = "Public routes must have no authorizer."
  }
  assert {
    condition = (
      aws_apigatewayv2_route.health.route_key == "GET /health" &&
      aws_apigatewayv2_route.events_list.route_key == "GET /events" &&
      aws_apigatewayv2_route.events_get.route_key == "GET /events/{id}"
    )
    error_message = "Public route keys."
  }
  assert {
    condition = (
      aws_apigatewayv2_route.me.route_key == "GET /me" &&
      aws_apigatewayv2_route.me.authorization_type == "JWT" &&
      aws_apigatewayv2_route.me.authorizer_id == aws_apigatewayv2_authorizer.users.id &&
      aws_apigatewayv2_route.proxy.route_key == "ANY /{proxy+}" &&
      aws_apigatewayv2_route.proxy.authorization_type == "JWT" &&
      aws_apigatewayv2_route.proxy.authorizer_id == aws_apigatewayv2_authorizer.users.id
    )
    error_message = "GET /me and catch-all must use the users authorizer."
  }
  assert {
    condition = (
      aws_apigatewayv2_route.options.route_key == "OPTIONS /{proxy+}" &&
      aws_apigatewayv2_route.options.authorization_type == "NONE" &&
      aws_apigatewayv2_route.options.authorizer_id == null
    )
    error_message = "OPTIONS preflight route must be unauthenticated (no authorizer)."
  }
  assert {
    condition = (
      aws_apigatewayv2_route.admin_options.route_key == "OPTIONS /admin/{proxy+}" &&
      aws_apigatewayv2_route.admin_options.authorization_type == "NONE" &&
      aws_apigatewayv2_route.admin_options.authorizer_id == null
    )
    error_message = "Admin OPTIONS preflight route must be unauthenticated (no authorizer)."
  }
  assert {
    condition = (
      aws_apigatewayv2_route.admin_me.route_key == "GET /admin/me" &&
      aws_apigatewayv2_route.admin_me.authorization_type == "JWT" &&
      aws_apigatewayv2_route.admin_me.authorizer_id == aws_apigatewayv2_authorizer.admins.id &&
      aws_apigatewayv2_route.admin_proxy.route_key == "ANY /admin/{proxy+}" &&
      aws_apigatewayv2_route.admin_proxy.authorization_type == "JWT" &&
      aws_apigatewayv2_route.admin_proxy.authorizer_id == aws_apigatewayv2_authorizer.admins.id
    )
    error_message = "Admin routes must use the admins authorizer."
  }
  assert {
    condition     = aws_apigatewayv2_stage.default.name == "$default" && aws_apigatewayv2_stage.default.auto_deploy == true
    error_message = "Default stage with auto deploy."
  }
  assert {
    condition     = aws_lambda_permission.apigw.principal == "apigateway.amazonaws.com" && endswith(aws_lambda_permission.apigw.source_arn, "/*/*") && startswith(aws_lambda_permission.apigw.source_arn, aws_apigatewayv2_api.api.execution_arn)
    error_message = "Permission scoped to this API's execution ARN."
  }
  # feature 010 AC-1..AC-3, AC-13: retention + access logs
  assert {
    condition     = aws_cloudwatch_log_group.api.retention_in_days == 14
    error_message = "Lambda log group retention 14."
  }
  assert {
    condition     = aws_cloudwatch_log_group.access.name == "/aws/apigateway/partyfinder-dev-x-api" && aws_cloudwatch_log_group.access.retention_in_days == 14
    error_message = "Access log group name/retention."
  }
  assert {
    condition     = aws_apigatewayv2_stage.default.access_log_settings[0].destination_arn == aws_cloudwatch_log_group.access.arn
    error_message = "Access logs go to the access log group."
  }
  assert {
    condition = (
      toset(keys(jsondecode(aws_apigatewayv2_stage.default.access_log_settings[0].format))) == toset(["requestId", "requestTime", "routeKey", "status", "responseLatency", "integrationLatency", "integrationError", "authorizerError", "responseLength"]) &&
      length(keys(jsondecode(aws_apigatewayv2_stage.default.access_log_settings[0].format))) == 9
    )
    error_message = "Access log format must have exactly the 9 allowed keys."
  }
  assert {
    condition = alltrue([
      for s in ["sourceip", "useragent", "claims", "authorization"] :
      !strcontains(lower(aws_apigatewayv2_stage.default.access_log_settings[0].format), s)
    ])
    error_message = "Access log format must not contain PII/token fields."
  }
}

run "api_prod" {
  command = apply
  module {
    source = "./modules/api"
  }
  variables {
    name_prefix     = "partyfinder-prod"
    image_uri       = "123456789012.dkr.ecr.eu-central-1.amazonaws.com/partyfinder-prod-api@sha256:0000000000000000000000000000000000000000000000000000000000000000"
    table_name      = "partyfinder-prod-table"
    table_arn       = "arn:aws:dynamodb:eu-central-1:123456789012:table/partyfinder-prod-table"
    site_domain     = "d222.cloudfront.net"
    allow_localhost = false

    image_bucket_name = "partyfinder-prod-images"
    image_bucket_arn  = "arn:aws:s3:::partyfinder-prod-images"

    user_pool_id         = "eu-central-1_UserPool1"
    user_pool_arn        = "arn:aws:cognito-idp:eu-central-1:123456789012:userpool/eu-central-1_UserPool1"
    user_pool_issuer     = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_UserPool1"
    user_pool_client_id  = "userclient123"
    admin_pool_id        = "eu-central-1_AdminPool1"
    admin_pool_issuer    = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_AdminPool1"
    admin_pool_client_id = "adminclient456"
  }

  assert {
    condition     = aws_apigatewayv2_api.api.cors_configuration[0].allow_origins == toset(["https://d222.cloudfront.net"])
    error_message = "Prod CORS must not include localhost."
  }
  assert {
    condition     = aws_cloudwatch_log_group.api.retention_in_days == 14 && aws_cloudwatch_log_group.access.retention_in_days == 14
    error_message = "Prod retention 14."
  }
  assert {
    condition     = aws_cloudwatch_log_group.access.name == "/aws/apigateway/partyfinder-prod-api"
    error_message = "Prod access log group name."
  }
  assert {
    condition     = aws_apigatewayv2_stage.default.access_log_settings[0].destination_arn == aws_cloudwatch_log_group.access.arn
    error_message = "Access logs go to the access log group."
  }
  assert {
    condition = (
      toset(keys(jsondecode(aws_apigatewayv2_stage.default.access_log_settings[0].format))) == toset(["requestId", "requestTime", "routeKey", "status", "responseLatency", "integrationLatency", "integrationError", "authorizerError", "responseLength"]) &&
      length(keys(jsondecode(aws_apigatewayv2_stage.default.access_log_settings[0].format))) == 9
    )
    error_message = "Access log format must have exactly the 9 allowed keys."
  }
  assert {
    condition = alltrue([
      for s in ["sourceip", "useragent", "claims", "authorization"] :
      !strcontains(lower(aws_apigatewayv2_stage.default.access_log_settings[0].format), s)
    ])
    error_message = "Access log format must not contain PII/token fields."
  }
}

run "api_retention_variable" {
  command = apply
  module {
    source = "./modules/api"
  }
  variables {
    name_prefix        = "partyfinder-dev-x"
    log_retention_days = 30
    image_uri          = "123456789012.dkr.ecr.eu-central-1.amazonaws.com/partyfinder-dev-x-api@sha256:0000000000000000000000000000000000000000000000000000000000000000"
    table_name         = "partyfinder-dev-x-table"
    table_arn          = "arn:aws:dynamodb:eu-central-1:123456789012:table/partyfinder-dev-x-table"
    site_domain        = "d111.cloudfront.net"
    allow_localhost    = true

    image_bucket_name = "partyfinder-dev-x-images"
    image_bucket_arn  = "arn:aws:s3:::partyfinder-dev-x-images"

    user_pool_id         = "eu-central-1_UserPool1"
    user_pool_arn        = "arn:aws:cognito-idp:eu-central-1:123456789012:userpool/eu-central-1_UserPool1"
    user_pool_issuer     = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_UserPool1"
    user_pool_client_id  = "userclient123"
    admin_pool_id        = "eu-central-1_AdminPool1"
    admin_pool_issuer    = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_AdminPool1"
    admin_pool_client_id = "adminclient456"
  }

  assert {
    condition     = aws_cloudwatch_log_group.api.retention_in_days == 30 && aws_cloudwatch_log_group.access.retention_in_days == 30
    error_message = "Both log groups must use log_retention_days."
  }
}

run "api_retention_invalid" {
  command = plan
  module {
    source = "./modules/api"
  }
  variables {
    name_prefix        = "partyfinder-dev-x"
    log_retention_days = 13
    image_uri          = "123456789012.dkr.ecr.eu-central-1.amazonaws.com/partyfinder-dev-x-api@sha256:0000000000000000000000000000000000000000000000000000000000000000"
    table_name         = "partyfinder-dev-x-table"
    table_arn          = "arn:aws:dynamodb:eu-central-1:123456789012:table/partyfinder-dev-x-table"
    site_domain        = "d111.cloudfront.net"
    allow_localhost    = true

    image_bucket_name = "partyfinder-dev-x-images"
    image_bucket_arn  = "arn:aws:s3:::partyfinder-dev-x-images"

    user_pool_id         = "eu-central-1_UserPool1"
    user_pool_arn        = "arn:aws:cognito-idp:eu-central-1:123456789012:userpool/eu-central-1_UserPool1"
    user_pool_issuer     = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_UserPool1"
    user_pool_client_id  = "userclient123"
    admin_pool_id        = "eu-central-1_AdminPool1"
    admin_pool_issuer    = "https://cognito-idp.eu-central-1.amazonaws.com/eu-central-1_AdminPool1"
    admin_pool_client_id = "adminclient456"
  }

  expect_failures = [var.log_retention_days]
}

run "root_without_digest" {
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
    condition     = length(module.api) == 0 && output.api_url == null
    error_message = "No api resources and null api_url without image_digest."
  }

  assert {
    condition     = output.image_digest == null
    error_message = "image_digest output must be null without image_digest."
  }
}

run "root_with_digest" {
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
    condition     = length(module.api) == 1 && output.api_url != null
    error_message = "api module and api_url expected with image_digest."
  }

  assert {
    condition     = output.image_digest == "sha256:0000000000000000000000000000000000000000000000000000000000000000"
    error_message = "image_digest output must equal the input digest."
  }
}

run "invalid_digest" {
  command = plan
  variables {
    stage        = "dev-anna"
    owner        = "anna"
    image_digest = "latest"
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

  expect_failures = [var.image_digest]
}
