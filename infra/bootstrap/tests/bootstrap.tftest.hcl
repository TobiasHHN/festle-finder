mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }
}

run "state_bucket" {
  command = plan

  variables {
    budget_email = "alerts@example.com"
  }

  assert {
    condition     = aws_s3_bucket.state.bucket == "partyfinder-tfstate-123456789012"
    error_message = "Bucket must be partyfinder-tfstate-<account-id>"
  }

  assert {
    condition     = aws_s3_bucket_versioning.state.versioning_configuration[0].status == "Enabled"
    error_message = "Versioning must be Enabled"
  }

  assert {
    condition     = one(one(aws_s3_bucket_server_side_encryption_configuration.state.rule).apply_server_side_encryption_by_default).sse_algorithm == "AES256"
    error_message = "SSE must be AES256"
  }

  assert {
    condition = alltrue([
      aws_s3_bucket_public_access_block.state.block_public_acls,
      aws_s3_bucket_public_access_block.state.block_public_policy,
      aws_s3_bucket_public_access_block.state.ignore_public_acls,
      aws_s3_bucket_public_access_block.state.restrict_public_buckets,
    ])
    error_message = "All four Block Public Access flags must be true"
  }
}

run "budget" {
  command = plan

  variables {
    budget_email = "alerts@example.com"
  }

  assert {
    condition     = aws_budgets_budget.monthly.name == "partyfinder-monthly"
    error_message = "Budget name must be partyfinder-monthly"
  }

  assert {
    condition     = aws_budgets_budget.monthly.budget_type == "COST"
    error_message = "Budget type must be COST"
  }

  assert {
    condition     = aws_budgets_budget.monthly.time_unit == "MONTHLY"
    error_message = "Budget time unit must be MONTHLY"
  }

  assert {
    condition     = tonumber(aws_budgets_budget.monthly.limit_amount) == 5
    error_message = "Budget limit must be 5"
  }

  assert {
    condition     = aws_budgets_budget.monthly.limit_unit == "USD"
    error_message = "Budget limit unit must be USD"
  }

  assert {
    condition     = length(aws_budgets_budget.monthly.notification) == 2
    error_message = "Budget must have exactly 2 notifications"
  }

  assert {
    condition = length([for n in aws_budgets_budget.monthly.notification : n
      if n.notification_type == "ACTUAL" && n.threshold == 80
    && n.comparison_operator == "GREATER_THAN" && n.threshold_type == "PERCENTAGE"]) == 1
    error_message = "Missing ACTUAL 80% GREATER_THAN PERCENTAGE notification"
  }

  assert {
    condition = length([for n in aws_budgets_budget.monthly.notification : n
      if n.notification_type == "FORECASTED" && n.threshold == 100
    && n.comparison_operator == "GREATER_THAN" && n.threshold_type == "PERCENTAGE"]) == 1
    error_message = "Missing FORECASTED 100% GREATER_THAN PERCENTAGE notification"
  }

  assert {
    condition = alltrue([for n in nonsensitive(aws_budgets_budget.monthly.notification) :
    n.subscriber_email_addresses == toset(["alerts@example.com"])])
    error_message = "Both notifications must subscribe budget_email"
  }
}

run "budget_email_invalid" {
  command = plan

  variables {
    budget_email = "not-an-email"
  }

  expect_failures = [var.budget_email]
}
