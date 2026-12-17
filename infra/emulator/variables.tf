variable "emulator_port" {
  type        = number
  description = "Main port of the local AWS emulator on 127.0.0.1 (EMULATOR_PORT of the scripts)."
  default     = 9297

  validation {
    condition     = var.emulator_port == floor(var.emulator_port) && var.emulator_port >= 1024 && var.emulator_port <= 65535
    error_message = "emulator_port must be an integer between 1024 and 65535."
  }
}
