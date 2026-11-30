output "repository_url" {
  description = "ECR repository URL (docker push target)."
  value       = aws_ecr_repository.api.repository_url
}

output "repository_arn" {
  description = "ECR repository ARN."
  value       = aws_ecr_repository.api.arn
}

output "repository_name" {
  description = "ECR repository name."
  value       = aws_ecr_repository.api.name
}
