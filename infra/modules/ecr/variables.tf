variable "name_prefix" {
  type        = string
  description = "Resource name prefix, e.g. partyfinder-dev-anna."
}

variable "force_delete" {
  type        = bool
  description = "Allow deleting the repository while it still contains images (true on dev stages)."
  default     = false
}
