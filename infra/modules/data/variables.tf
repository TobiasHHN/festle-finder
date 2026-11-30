variable "name_prefix" {
  type        = string
  description = "Resource name prefix, e.g. partyfinder-dev-anna."
}

variable "protect" {
  type        = bool
  description = "Enable point-in-time recovery and deletion protection (true only on prod)."
  default     = false
}

variable "cors_origins" {
  type        = list(string)
  description = "Browser origins allowed to POST to the image bucket (presigned upload). Never contains a wildcard."

  validation {
    condition     = length(var.cors_origins) > 0 && !contains(var.cors_origins, "*")
    error_message = "cors_origins must be non-empty and must not contain \"*\"."
  }
}
