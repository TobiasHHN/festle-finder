variable "name_prefix" {
  description = "Prefix for resource names, e.g. partyfinder-dev-anna."
  type        = string
}

variable "log_retention_days" {
  description = "CloudWatch retention in days for the Lambda and API access log groups (feature 010)."
  type        = number
  default     = 14

  validation {
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365], var.log_retention_days)
    error_message = "log_retention_days must be a CloudWatch-supported retention value (1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365)."
  }
}

variable "image_uri" {
  description = "Container image URI pinned by digest (<repo-url>@sha256:...)."
  type        = string
}

variable "table_name" {
  description = "DynamoDB table name (env var TABLE_NAME)."
  type        = string
}

variable "table_arn" {
  description = "DynamoDB table ARN (IAM scope)."
  type        = string
}

variable "image_bucket_name" {
  description = "Private image S3 bucket name (env var IMAGE_BUCKET, feature 007)."
  type        = string
}

variable "image_bucket_arn" {
  description = "Image bucket ARN; scope of s3:PutObject/DeleteObject on images/* (feature 007, ADR-008)."
  type        = string
}

variable "site_domain" {
  description = "CloudFront domain of the web site without scheme (CORS origin)."
  type        = string
}

variable "allow_localhost" {
  description = "Allow http://localhost:8081 as CORS origin (non-prod stages)."
  type        = bool
}

variable "user_pool_id" {
  description = "User Pool ID (env var USER_POOL_ID)."
  type        = string
}

variable "user_pool_arn" {
  description = "User Pool ARN; scope of cognito-idp:AdminAddUserToGroup (feature 008, ADR-005)."
  type        = string
}

variable "user_pool_issuer" {
  description = "JWT issuer URL of the User Pool (authorizer users)."
  type        = string
}

variable "user_pool_client_id" {
  description = "User Pool app client ID (audience of authorizer users)."
  type        = string
}

variable "admin_pool_id" {
  description = "Admin Pool ID (env var ADMIN_POOL_ID)."
  type        = string
}

variable "admin_pool_issuer" {
  description = "JWT issuer URL of the Admin Pool (authorizer admins)."
  type        = string
}

variable "admin_pool_client_id" {
  description = "Admin Pool app client ID (audience of authorizer admins)."
  type        = string
}
