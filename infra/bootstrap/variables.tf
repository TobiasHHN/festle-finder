variable "budget_email" {
  description = "E-mail address that receives the monthly cost budget alerts"
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.budget_email))
    error_message = "budget_email must be a valid e-mail address."
  }
}
