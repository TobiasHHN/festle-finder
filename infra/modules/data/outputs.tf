output "table_name" {
  description = "DynamoDB table name. Lambda env var TABLE_NAME."
  value       = aws_dynamodb_table.main.name
}

output "table_arn" {
  description = "DynamoDB table ARN."
  value       = aws_dynamodb_table.main.arn
}

output "image_bucket_name" {
  description = "Private image bucket name. Lambda env var IMAGE_BUCKET."
  value       = aws_s3_bucket.images.bucket
}

output "image_bucket_policy_target" {
  description = "Image bucket name, resolved only after the public access block exists. Use it for the bucket policy so PAB and policy are not written concurrently (OperationAborted)."
  value       = aws_s3_bucket_public_access_block.images.bucket
}

output "image_bucket_arn" {
  description = "Image bucket ARN."
  value       = aws_s3_bucket.images.arn
}

output "image_bucket_regional_domain_name" {
  description = "Image bucket regional domain name (CloudFront origin)."
  value       = aws_s3_bucket.images.bucket_regional_domain_name
}

output "image_bucket_cors_origins" {
  description = "Origins allowed by the image bucket CORS rule."
  value       = one(aws_s3_bucket_cors_configuration.images.cors_rule).allowed_origins
}
