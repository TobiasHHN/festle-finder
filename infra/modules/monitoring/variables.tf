variable "name_prefix" {
  type        = string
  description = "Resource name prefix, e.g. partyfinder-dev-anna."
}

variable "function_name" {
  type        = string
  description = "Name of the API Lambda function to alarm on."
}

variable "api_id" {
  type        = string
  description = "ID of the API Gateway HTTP API to alarm on."
}

variable "alert_email" {
  type        = string
  description = "E-mail address subscribed to the alerts topic. Null means no subscription."
  default     = null
  sensitive   = true
}

variable "region" {
  type        = string
  description = "AWS region (used in the topic policy source ARN)."
}

variable "account_id" {
  type        = string
  description = "AWS account ID (used in the topic policy)."
}
