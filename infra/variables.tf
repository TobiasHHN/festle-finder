variable "stage" {
  type        = string
  description = "Deployment stage: dev-<name> (lowercase letters) or prod."

  validation {
    condition     = can(regex("^(dev-[a-z]+|prod)$", var.stage))
    error_message = "stage must be 'prod' or 'dev-<name>' with a lowercase letters-only name (e.g. dev-anna)."
  }
}

variable "owner" {
  type        = string
  description = "Name of the engineer owning this stage (used for the owner tag)."

  validation {
    condition     = length(trimspace(var.owner)) > 0
    error_message = "owner must not be empty."
  }
}

variable "region" {
  type        = string
  description = "AWS region."
  default     = "eu-central-1"
}

variable "image_digest" {
  type        = string
  description = "Digest of the API container image in ECR (sha256:...). null = API not deployed yet."
  default     = null

  validation {
    condition     = var.image_digest == null || can(regex("^sha256:[0-9a-f]{64}$", var.image_digest))
    error_message = "image_digest must be null or sha256:<64 hex chars>."
  }
}

variable "enable_alarms" {
  type        = bool
  description = "Create the monitoring module (alarms + SNS topic). null = on for prod, off for dev-<name>."
  default     = null
}

variable "alert_email" {
  type        = string
  description = "E-mail address subscribed to the alerts topic. null = no subscription."
  default     = null
  sensitive   = true

  validation {
    condition     = var.alert_email == null || can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.alert_email))
    error_message = "alert_email must be null or a valid e-mail address."
  }
}
