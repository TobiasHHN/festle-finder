# Cognito: User Pool (viewer + creator) and Admin Pool (feature 002, ADR-005).

resource "aws_cognito_user_pool" "users" {
  name                     = "${var.name_prefix}-users"
  user_pool_tier           = "LITE"
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
  deletion_protection      = var.deletion_protection ? "ACTIVE" : "INACTIVE"

  email_configuration {
    email_sending_account = "COGNITO_DEFAULT"
  }

  admin_create_user_config {
    allow_admin_create_user_only = false
  }

  password_policy {
    minimum_length    = 8
    require_uppercase = true
    require_lowercase = true
    require_numbers   = true
    require_symbols   = false
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }
}

resource "aws_cognito_user_group" "creator" {
  name         = "creator"
  user_pool_id = aws_cognito_user_pool.users.id
  description  = "Approved organizers, added by admin approval (ADR-005)"
}

resource "aws_cognito_user_pool" "admins" {
  name                     = "${var.name_prefix}-admins"
  user_pool_tier           = "LITE"
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
  mfa_configuration        = "ON"
  deletion_protection      = var.deletion_protection ? "ACTIVE" : "INACTIVE"

  email_configuration {
    email_sending_account = "COGNITO_DEFAULT"
  }

  admin_create_user_config {
    allow_admin_create_user_only = true
  }

  software_token_mfa_configuration {
    enabled = true
  }

  password_policy {
    minimum_length    = 12
    require_uppercase = true
    require_lowercase = true
    require_numbers   = true
    require_symbols   = false
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }
}

# ---------------------------------------------------------------- App clients
locals {
  localhost_origin = "http://localhost:8081"

  users_callback_urls = concat(
    ["https://${var.site_domain}/auth/callback"],
    var.allow_localhost ? ["${local.localhost_origin}/auth/callback"] : [],
  )
  users_logout_urls = concat(
    ["https://${var.site_domain}/"],
    var.allow_localhost ? ["${local.localhost_origin}/"] : [],
  )
  admins_callback_urls = concat(
    ["https://${var.site_domain}/admin/auth/callback"],
    var.allow_localhost ? ["${local.localhost_origin}/admin/auth/callback"] : [],
  )
  admins_logout_urls = concat(
    ["https://${var.site_domain}/admin/login"],
    var.allow_localhost ? ["${local.localhost_origin}/admin/login"] : [],
  )
}

resource "aws_cognito_user_pool_client" "users" {
  name         = "${var.name_prefix}-users-web"
  user_pool_id = aws_cognito_user_pool.users.id

  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  supported_identity_providers         = ["COGNITO"]
  explicit_auth_flows                  = ["ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors        = "ENABLED"
  enable_token_revocation              = true

  callback_urls = local.users_callback_urls
  logout_urls   = local.users_logout_urls

  id_token_validity      = 60
  access_token_validity  = 60
  refresh_token_validity = 1
  token_validity_units {
    id_token      = "minutes"
    access_token  = "minutes"
    refresh_token = "days"
  }
}

resource "aws_cognito_user_pool_client" "admins" {
  name         = "${var.name_prefix}-admins-web"
  user_pool_id = aws_cognito_user_pool.admins.id

  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  supported_identity_providers         = ["COGNITO"]
  explicit_auth_flows                  = ["ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors        = "ENABLED"
  enable_token_revocation              = true

  callback_urls = local.admins_callback_urls
  logout_urls   = local.admins_logout_urls

  id_token_validity      = 60
  access_token_validity  = 60
  refresh_token_validity = 8
  token_validity_units {
    id_token      = "minutes"
    access_token  = "minutes"
    refresh_token = "hours"
  }
}

# ---------------------------------------------------------------- Hosted UI domains
# Prefix domains (no certificate); classic Hosted UI (v1) keeps the Lite tier.
resource "aws_cognito_user_pool_domain" "users" {
  domain                = "${var.name_prefix}-users"
  user_pool_id          = aws_cognito_user_pool.users.id
  managed_login_version = 1
}

resource "aws_cognito_user_pool_domain" "admins" {
  domain                = "${var.name_prefix}-admins"
  user_pool_id          = aws_cognito_user_pool.admins.id
  managed_login_version = 1
}
