output "state_bucket_name" {
  description = "S3 bucket for Terraform state of all stages"
  value       = aws_s3_bucket.state.bucket
}

output "budget_name" {
  description = "Name of the monthly AWS cost budget"
  value       = aws_budgets_budget.monthly.name
}
