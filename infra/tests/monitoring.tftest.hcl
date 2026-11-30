# Offline tests for the monitoring module (feature 010, AC-7, AC-8). Mocked provider.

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
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }
  mock_resource "aws_sns_topic" {
    defaults = {
      arn = "arn:aws:sns:eu-central-1:123456789012:partyfinder-dev-x-alerts"
    }
  }
}

variables {
  name_prefix   = "partyfinder-dev-x"
  function_name = "partyfinder-dev-x-api"
  api_id        = "abc123"
  region        = "eu-central-1"
  account_id    = "123456789012"
}

run "monitoring_alarms" {
  command = apply
  module {
    source = "./modules/monitoring"
  }

  assert {
    condition     = length(output.alarm_names) == 4
    error_message = "expected 4 alarm names"
  }
  assert {
    condition     = output.topic_arn == "arn:aws:sns:eu-central-1:123456789012:partyfinder-dev-x-alerts"
    error_message = "topic_arn output wrong"
  }

  # lambda_errors
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.lambda_errors.alarm_name == "partyfinder-dev-x-lambda-errors" &&
      aws_cloudwatch_metric_alarm.lambda_errors.namespace == "AWS/Lambda" &&
      aws_cloudwatch_metric_alarm.lambda_errors.metric_name == "Errors" &&
      aws_cloudwatch_metric_alarm.lambda_errors.dimensions == tomap({ FunctionName = "partyfinder-dev-x-api" }) &&
      aws_cloudwatch_metric_alarm.lambda_errors.statistic == "Sum" &&
      aws_cloudwatch_metric_alarm.lambda_errors.threshold == 1 &&
      aws_cloudwatch_metric_alarm.lambda_errors.period == 300 &&
      aws_cloudwatch_metric_alarm.lambda_errors.evaluation_periods == 1 &&
      aws_cloudwatch_metric_alarm.lambda_errors.datapoints_to_alarm == 1
    )
    error_message = "lambda_errors alarm wrong"
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.lambda_errors.comparison_operator == "GreaterThanOrEqualToThreshold" &&
      aws_cloudwatch_metric_alarm.lambda_errors.treat_missing_data == "notBreaching" &&
      aws_cloudwatch_metric_alarm.lambda_errors.alarm_actions == toset([aws_sns_topic.alerts.arn]) &&
      aws_cloudwatch_metric_alarm.lambda_errors.ok_actions == toset([aws_sns_topic.alerts.arn]) &&
      strcontains(aws_cloudwatch_metric_alarm.lambda_errors.alarm_description, "/aws/lambda/partyfinder-dev-x-api")
    )
    error_message = "lambda_errors common attributes wrong"
  }

  # lambda_throttles
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.lambda_throttles.alarm_name == "partyfinder-dev-x-lambda-throttles" &&
      aws_cloudwatch_metric_alarm.lambda_throttles.namespace == "AWS/Lambda" &&
      aws_cloudwatch_metric_alarm.lambda_throttles.metric_name == "Throttles" &&
      aws_cloudwatch_metric_alarm.lambda_throttles.dimensions == tomap({ FunctionName = "partyfinder-dev-x-api" }) &&
      aws_cloudwatch_metric_alarm.lambda_throttles.statistic == "Sum" &&
      aws_cloudwatch_metric_alarm.lambda_throttles.threshold == 1 &&
      aws_cloudwatch_metric_alarm.lambda_throttles.period == 300 &&
      aws_cloudwatch_metric_alarm.lambda_throttles.evaluation_periods == 1 &&
      aws_cloudwatch_metric_alarm.lambda_throttles.datapoints_to_alarm == 1
    )
    error_message = "lambda_throttles alarm wrong"
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.lambda_throttles.comparison_operator == "GreaterThanOrEqualToThreshold" &&
      aws_cloudwatch_metric_alarm.lambda_throttles.treat_missing_data == "notBreaching" &&
      aws_cloudwatch_metric_alarm.lambda_throttles.alarm_actions == toset([aws_sns_topic.alerts.arn]) &&
      aws_cloudwatch_metric_alarm.lambda_throttles.ok_actions == toset([aws_sns_topic.alerts.arn]) &&
      strcontains(aws_cloudwatch_metric_alarm.lambda_throttles.alarm_description, "/aws/lambda/partyfinder-dev-x-api")
    )
    error_message = "lambda_throttles common attributes wrong"
  }

  # lambda_duration_p95
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.lambda_duration_p95.alarm_name == "partyfinder-dev-x-lambda-duration-p95" &&
      aws_cloudwatch_metric_alarm.lambda_duration_p95.namespace == "AWS/Lambda" &&
      aws_cloudwatch_metric_alarm.lambda_duration_p95.metric_name == "Duration" &&
      aws_cloudwatch_metric_alarm.lambda_duration_p95.dimensions == tomap({ FunctionName = "partyfinder-dev-x-api" }) &&
      aws_cloudwatch_metric_alarm.lambda_duration_p95.extended_statistic == "p95" &&
      aws_cloudwatch_metric_alarm.lambda_duration_p95.statistic == null &&
      aws_cloudwatch_metric_alarm.lambda_duration_p95.threshold == 3000 &&
      aws_cloudwatch_metric_alarm.lambda_duration_p95.period == 300 &&
      aws_cloudwatch_metric_alarm.lambda_duration_p95.evaluation_periods == 3 &&
      aws_cloudwatch_metric_alarm.lambda_duration_p95.datapoints_to_alarm == 3
    )
    error_message = "lambda_duration_p95 alarm wrong"
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.lambda_duration_p95.comparison_operator == "GreaterThanOrEqualToThreshold" &&
      aws_cloudwatch_metric_alarm.lambda_duration_p95.treat_missing_data == "notBreaching" &&
      aws_cloudwatch_metric_alarm.lambda_duration_p95.alarm_actions == toset([aws_sns_topic.alerts.arn]) &&
      aws_cloudwatch_metric_alarm.lambda_duration_p95.ok_actions == toset([aws_sns_topic.alerts.arn]) &&
      strcontains(aws_cloudwatch_metric_alarm.lambda_duration_p95.alarm_description, "/aws/lambda/partyfinder-dev-x-api")
    )
    error_message = "lambda_duration_p95 common attributes wrong"
  }

  # api_5xx
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.api_5xx.alarm_name == "partyfinder-dev-x-api-5xx" &&
      aws_cloudwatch_metric_alarm.api_5xx.namespace == "AWS/ApiGateway" &&
      aws_cloudwatch_metric_alarm.api_5xx.metric_name == "5xx" &&
      aws_cloudwatch_metric_alarm.api_5xx.dimensions == tomap({ ApiId = "abc123", Stage = "$default" }) &&
      aws_cloudwatch_metric_alarm.api_5xx.statistic == "Sum" &&
      aws_cloudwatch_metric_alarm.api_5xx.threshold == 1 &&
      aws_cloudwatch_metric_alarm.api_5xx.period == 300 &&
      aws_cloudwatch_metric_alarm.api_5xx.evaluation_periods == 1 &&
      aws_cloudwatch_metric_alarm.api_5xx.datapoints_to_alarm == 1
    )
    error_message = "api_5xx alarm wrong"
  }
  assert {
    condition = (
      aws_cloudwatch_metric_alarm.api_5xx.comparison_operator == "GreaterThanOrEqualToThreshold" &&
      aws_cloudwatch_metric_alarm.api_5xx.treat_missing_data == "notBreaching" &&
      aws_cloudwatch_metric_alarm.api_5xx.alarm_actions == toset([aws_sns_topic.alerts.arn]) &&
      aws_cloudwatch_metric_alarm.api_5xx.ok_actions == toset([aws_sns_topic.alerts.arn]) &&
      strcontains(aws_cloudwatch_metric_alarm.api_5xx.alarm_description, "/aws/apigateway/partyfinder-dev-x-api")
    )
    error_message = "api_5xx common attributes wrong"
  }
}

run "monitoring_with_email" {
  command = apply
  module {
    source = "./modules/monitoring"
  }
  variables {
    alert_email = "alerts@example.com"
  }

  assert {
    condition     = aws_sns_topic.alerts.name == "partyfinder-dev-x-alerts"
    error_message = "topic name wrong"
  }
  assert {
    condition     = length(aws_sns_topic_subscription.email) == 1
    error_message = "expected 1 subscription"
  }
  assert {
    condition     = aws_sns_topic_subscription.email[0].protocol == "email"
    error_message = "subscription protocol must be email"
  }
  assert {
    condition     = nonsensitive(aws_sns_topic_subscription.email[0].endpoint) == "alerts@example.com"
    error_message = "subscription endpoint wrong"
  }
}

run "monitoring_without_email" {
  command = apply
  module {
    source = "./modules/monitoring"
  }

  assert {
    condition     = length(aws_sns_topic_subscription.email) == 0
    error_message = "expected no subscription without alert_email"
  }
  assert {
    condition     = length(output.alarm_names) == 4
    error_message = "alarms must exist without e-mail"
  }
}

run "monitoring_topic_policy" {
  command = apply
  module {
    source = "./modules/monitoring"
  }

  assert {
    condition = alltrue([
      for s in jsondecode(aws_sns_topic_policy.alerts.policy).Statement :
      can(keys(s.Principal)) && alltrue([for v in values(s.Principal) : !contains(flatten([v]), "*")])
    ])
    error_message = "topic policy must not use a wildcard principal (string or object)"
  }
  assert {
    condition = length([
      for s in jsondecode(aws_sns_topic_policy.alerts.policy).Statement : s
      if try(s.Principal.Service, "") == "cloudwatch.amazonaws.com"
      && s.Condition.StringEquals["aws:SourceAccount"] == "123456789012"
      && s.Condition.ArnLike["aws:SourceArn"] == "arn:aws:cloudwatch:eu-central-1:123456789012:alarm:partyfinder-dev-x-*"
    ]) == 1
    error_message = "CloudWatch statement must be restricted by aws:SourceAccount and aws:SourceArn"
  }
}

# Root wiring (feature 010, AC-1, AC-5, AC-6, AC-9)

run "root_prod_default" {
  command = apply
  module {
    source = "./"
  }
  variables {
    stage        = "prod"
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
    condition     = length(module.monitoring) == 1
    error_message = "prod with digest must create monitoring"
  }

  assert {
    condition     = output.alerts_topic_arn != null
    error_message = "alerts_topic_arn expected"
  }

  assert {
    condition     = output.api_access_log_group == "/aws/apigateway/partyfinder-prod-api"
    error_message = "access log group name wrong"
  }

  assert {
    condition     = module.api[0].log_group_name == "/aws/lambda/partyfinder-prod-api"
    error_message = "lambda log group name wrong"
  }
}

run "root_dev_default" {
  command = apply
  module {
    source = "./"
  }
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
    condition     = length(module.monitoring) == 0
    error_message = "dev default must not create monitoring"
  }
}

run "root_dev_enabled" {
  command = apply
  module {
    source = "./"
  }
  variables {
    stage         = "dev-anna"
    owner         = "anna"
    image_digest  = "sha256:0000000000000000000000000000000000000000000000000000000000000000"
    enable_alarms = true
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
    condition     = length(module.monitoring) == 1
    error_message = "enable_alarms=true must create monitoring in dev"
  }
}

run "root_prod_disabled" {
  command = apply
  module {
    source = "./"
  }
  variables {
    stage         = "prod"
    owner         = "anna"
    image_digest  = "sha256:0000000000000000000000000000000000000000000000000000000000000000"
    enable_alarms = false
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
    condition     = length(module.monitoring) == 0
    error_message = "enable_alarms=false must disable monitoring in prod"
  }
}

run "root_prod_without_digest" {
  command = apply
  module {
    source = "./"
  }
  variables {
    stage = "prod"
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
    condition     = length(module.monitoring) == 0 && output.alerts_topic_arn == null
    error_message = "no monitoring without digest"
  }
}

run "root_dev_enabled_without_digest" {
  command = apply
  module {
    source = "./"
  }
  variables {
    stage         = "dev-anna"
    owner         = "anna"
    enable_alarms = true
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
    condition     = length(module.monitoring) == 0 && output.alerts_topic_arn == null
    error_message = "no monitoring without digest"
  }
}

run "root_invalid_alert_email" {
  command = plan
  module {
    source = "./"
  }
  variables {
    stage       = "dev-anna"
    owner       = "anna"
    alert_email = "not-an-email"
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
  expect_failures = [var.alert_email]
}
