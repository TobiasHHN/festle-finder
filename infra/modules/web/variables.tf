variable "name_prefix" {
  type        = string
  description = "Resource name prefix, e.g. partyfinder-dev-anna."
}

variable "image_bucket_id" {
  type        = string
  description = "ID (name) of the private images bucket (from module.data)."
}

variable "image_bucket_arn" {
  type        = string
  description = "ARN of the private images bucket (from module.data)."
}

variable "image_bucket_regional_domain_name" {
  type        = string
  description = "Regional domain name of the images bucket, used as CloudFront origin."
}

variable "force_destroy" {
  type        = bool
  description = "Allow destroying the site bucket while it still contains objects."
  default     = false
}
