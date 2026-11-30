variable "name_prefix" {
  description = "Prefix for resource names, e.g. partyfinder-dev-anna."
  type        = string
}

variable "site_domain" {
  description = "CloudFront domain of the web site without scheme (used for OAuth callback/logout URLs)."
  type        = string
}

variable "allow_localhost" {
  description = "Allow http://localhost callback/logout URLs on the app clients (non-prod stages)."
  type        = bool
}

variable "deletion_protection" {
  description = "Enable deletion protection on the user pools (prod only)."
  type        = bool
}
