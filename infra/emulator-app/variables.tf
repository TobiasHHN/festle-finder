variable "emulator_port" {
  type        = number
  description = "Main port of the local AWS emulator on 127.0.0.1 (EMULATOR_PORT of the scripts)."
  default     = 9297

  validation {
    condition     = var.emulator_port == floor(var.emulator_port) && var.emulator_port >= 1024 && var.emulator_port <= 65535
    error_message = "emulator_port must be an integer between 1024 and 65535."
  }
}

variable "table_name" {
  type        = string
  description = "DynamoDB table name created by infra/emulator (TABLE_NAME in .emulator/env)."
}

variable "image_bucket_name" {
  type        = string
  description = "Image bucket name created by scripts/emulator/up.sh (IMAGE_BUCKET in .emulator/env)."
}

variable "user_pool_id" {
  type        = string
  description = "User Pool ID (USER_POOL_ID in .emulator/env)."
}

variable "admin_pool_id" {
  type        = string
  description = "Admin Pool ID (ADMIN_POOL_ID in .emulator/env)."
}

variable "user_pool_client_id" {
  type        = string
  description = "User Pool app client ID (USER_POOL_CLIENT_ID in .emulator/env)."
}

variable "admin_pool_client_id" {
  type        = string
  description = "Admin Pool app client ID (ADMIN_POOL_CLIENT_ID in .emulator/env)."
}
