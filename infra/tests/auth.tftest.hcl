# Offline plan-time tests for the auth module (feature 002, AC-1, AC-2, AC-7).
# No AWS calls: the provider is mocked. Run: terraform init -backend=false && terraform test

mock_provider "aws" {
  mock_resource "aws_cognito_user_pool" {
    defaults = {
      id = "eu-central-1_Abc123XyZ"
    }
  }
}

variables {
  name_prefix         = "partyfinder-dev-anna"
  site_domain         = "d111111abcdef8.cloudfront.net"
  allow_localhost     = true
  deletion_protection = false
}

# ---------------------------------------------------------------- AC-1
run "ac1_creator_group_in_user_pool" {
  command = apply
  module {
    source = "./modules/auth"
  }

  assert {
    condition     = aws_cognito_user_group.creator.user_pool_id == aws_cognito_user_pool.users.id
    error_message = "Group creator must belong to the user pool."
  }
}

run "ac1_user_pool" {
  command = plan
  module {
    source = "./modules/auth"
  }

  assert {
    condition     = aws_cognito_user_pool.users.name == "partyfinder-dev-anna-users"
    error_message = "User pool name must be <name_prefix>-users."
  }
  assert {
    condition     = aws_cognito_user_pool.users.user_pool_tier == "LITE"
    error_message = "User pool must use the LITE tier."
  }
  assert {
    condition     = aws_cognito_user_pool.users.admin_create_user_config[0].allow_admin_create_user_only == false
    error_message = "Self sign-up must be allowed on the user pool."
  }
  assert {
    condition     = toset(aws_cognito_user_pool.users.username_attributes) == toset(["email"])
    error_message = "Users sign in with email."
  }
  assert {
    condition     = toset(aws_cognito_user_pool.users.auto_verified_attributes) == toset(["email"])
    error_message = "Email must be auto-verified."
  }
  assert {
    condition     = aws_cognito_user_pool.users.email_configuration[0].email_sending_account == "COGNITO_DEFAULT"
    error_message = "Email must be sent via COGNITO_DEFAULT."
  }
  assert {
    condition = (
      aws_cognito_user_pool.users.password_policy[0].minimum_length == 8 &&
      aws_cognito_user_pool.users.password_policy[0].require_uppercase &&
      aws_cognito_user_pool.users.password_policy[0].require_lowercase &&
      aws_cognito_user_pool.users.password_policy[0].require_numbers &&
      !aws_cognito_user_pool.users.password_policy[0].require_symbols
    )
    error_message = "User password policy: min 8, upper/lower/numbers, no symbols."
  }
  assert {
    condition     = aws_cognito_user_group.creator.name == "creator"
    error_message = "Group creator must exist."
  }
}

# ---------------------------------------------------------------- AC-2
run "ac2_admin_pool" {
  command = plan
  module {
    source = "./modules/auth"
  }

  assert {
    condition     = aws_cognito_user_pool.admins.name == "partyfinder-dev-anna-admins"
    error_message = "Admin pool name must be <name_prefix>-admins."
  }
  assert {
    condition     = aws_cognito_user_pool.admins.user_pool_tier == "LITE"
    error_message = "Admin pool must use the LITE tier."
  }
  assert {
    condition     = aws_cognito_user_pool.admins.admin_create_user_config[0].allow_admin_create_user_only == true
    error_message = "Admin pool must not allow self sign-up."
  }
  assert {
    condition     = aws_cognito_user_pool.admins.mfa_configuration == "ON"
    error_message = "MFA must be mandatory on the admin pool."
  }
  assert {
    condition     = aws_cognito_user_pool.admins.software_token_mfa_configuration[0].enabled == true
    error_message = "TOTP must be enabled on the admin pool."
  }
  assert {
    condition     = aws_cognito_user_pool.admins.password_policy[0].minimum_length == 12
    error_message = "Admin password minimum length must be 12."
  }
  assert {
    condition     = length(aws_cognito_user_pool.admins.sms_configuration) == 0
    error_message = "No SMS configuration (no SMS cost)."
  }
}

# ---------------------------------------------------------------- AC-7
run "ac7_deletion_protection_off_in_dev" {
  command = plan
  module {
    source = "./modules/auth"
  }

  assert {
    condition     = aws_cognito_user_pool.users.deletion_protection == "INACTIVE" && aws_cognito_user_pool.admins.deletion_protection == "INACTIVE"
    error_message = "Deletion protection must be INACTIVE when disabled."
  }
}

run "ac7_deletion_protection_on_in_prod" {
  command = plan
  module {
    source = "./modules/auth"
  }
  variables {
    deletion_protection = true
  }

  assert {
    condition     = aws_cognito_user_pool.users.deletion_protection == "ACTIVE" && aws_cognito_user_pool.admins.deletion_protection == "ACTIVE"
    error_message = "Deletion protection must be ACTIVE when enabled."
  }
}

# ---------------------------------------------------------------- AC-3 / AC-4 / AC-6 (clients, domains)
run "clients_security_settings" {
  command = plan
  module {
    source = "./modules/auth"
  }

  assert {
    condition     = aws_cognito_user_pool_client.users.name == "partyfinder-dev-anna-users-web" && aws_cognito_user_pool_client.admins.name == "partyfinder-dev-anna-admins-web"
    error_message = "Client names must be <name_prefix>-users-web / -admins-web."
  }
  assert {
    condition     = aws_cognito_user_pool_client.users.generate_secret == false && aws_cognito_user_pool_client.admins.generate_secret == false
    error_message = "Clients are public: no secret."
  }
  assert {
    condition = (
      aws_cognito_user_pool_client.users.allowed_oauth_flows_user_pool_client &&
      aws_cognito_user_pool_client.admins.allowed_oauth_flows_user_pool_client &&
      toset(aws_cognito_user_pool_client.users.allowed_oauth_flows) == toset(["code"]) &&
      toset(aws_cognito_user_pool_client.admins.allowed_oauth_flows) == toset(["code"])
    )
    error_message = "Only the authorization code flow is allowed."
  }
  assert {
    condition = (
      toset(aws_cognito_user_pool_client.users.allowed_oauth_scopes) == toset(["openid", "email", "profile"]) &&
      toset(aws_cognito_user_pool_client.admins.allowed_oauth_scopes) == toset(["openid", "email", "profile"])
    )
    error_message = "Scopes must be openid, email, profile."
  }
  assert {
    condition = (
      toset(aws_cognito_user_pool_client.users.explicit_auth_flows) == toset(["ALLOW_REFRESH_TOKEN_AUTH"]) &&
      toset(aws_cognito_user_pool_client.admins.explicit_auth_flows) == toset(["ALLOW_REFRESH_TOKEN_AUTH"])
    )
    error_message = "Only refresh-token auth as explicit flow (no password flows)."
  }
  assert {
    condition = (
      aws_cognito_user_pool_client.users.prevent_user_existence_errors == "ENABLED" &&
      aws_cognito_user_pool_client.admins.prevent_user_existence_errors == "ENABLED"
    )
    error_message = "prevent_user_existence_errors must be ENABLED."
  }
  assert {
    condition     = aws_cognito_user_pool_client.users.enable_token_revocation && aws_cognito_user_pool_client.admins.enable_token_revocation
    error_message = "Token revocation must be enabled."
  }
  assert {
    condition = (
      aws_cognito_user_pool_client.users.refresh_token_validity == 1 &&
      aws_cognito_user_pool_client.users.token_validity_units[0].refresh_token == "days" &&
      aws_cognito_user_pool_client.admins.refresh_token_validity == 8 &&
      aws_cognito_user_pool_client.admins.token_validity_units[0].refresh_token == "hours" &&
      aws_cognito_user_pool_client.users.access_token_validity == 60 &&
      aws_cognito_user_pool_client.admins.id_token_validity == 60
    )
    error_message = "Token lifetimes: 60 min id/access, refresh 1 day (users) / 8 hours (admins)."
  }
}

run "clients_urls_with_localhost" {
  command = plan
  module {
    source = "./modules/auth"
  }

  assert {
    condition     = toset(aws_cognito_user_pool_client.users.callback_urls) == toset(["https://d111111abcdef8.cloudfront.net/auth/callback", "http://localhost:8081/auth/callback"])
    error_message = "User callback URLs: HTTPS site + localhost."
  }
  assert {
    condition     = toset(aws_cognito_user_pool_client.users.logout_urls) == toset(["https://d111111abcdef8.cloudfront.net/", "http://localhost:8081/"])
    error_message = "User logout URLs: HTTPS site + localhost."
  }
  assert {
    condition     = toset(aws_cognito_user_pool_client.admins.callback_urls) == toset(["https://d111111abcdef8.cloudfront.net/admin/auth/callback", "http://localhost:8081/admin/auth/callback"])
    error_message = "Admin callback URLs: HTTPS site + localhost."
  }
  assert {
    condition     = toset(aws_cognito_user_pool_client.admins.logout_urls) == toset(["https://d111111abcdef8.cloudfront.net/admin/login", "http://localhost:8081/admin/login"])
    error_message = "Admin logout URLs: HTTPS site + localhost."
  }
}

run "clients_urls_without_localhost_in_prod" {
  command = plan
  module {
    source = "./modules/auth"
  }
  variables {
    allow_localhost = false
  }

  assert {
    condition = alltrue([
      for u in concat(
        tolist(aws_cognito_user_pool_client.users.callback_urls),
        tolist(aws_cognito_user_pool_client.users.logout_urls),
        tolist(aws_cognito_user_pool_client.admins.callback_urls),
        tolist(aws_cognito_user_pool_client.admins.logout_urls),
      ) : !strcontains(u, "localhost") && startswith(u, "https://d111111abcdef8.cloudfront.net/")
    ])
    error_message = "Without allow_localhost only HTTPS site URLs are allowed."
  }
  assert {
    condition     = toset(aws_cognito_user_pool_client.users.callback_urls) == toset(["https://d111111abcdef8.cloudfront.net/auth/callback"]) && toset(aws_cognito_user_pool_client.admins.callback_urls) == toset(["https://d111111abcdef8.cloudfront.net/admin/auth/callback"])
    error_message = "Prod callback URLs must be exactly the HTTPS ones."
  }
}

run "domains_and_outputs" {
  command = apply
  module {
    source = "./modules/auth"
  }

  assert {
    condition     = aws_cognito_user_pool_domain.users.domain == "partyfinder-dev-anna-users" && aws_cognito_user_pool_domain.admins.domain == "partyfinder-dev-anna-admins"
    error_message = "Domain prefixes must be <name_prefix>-users / -admins."
  }
  assert {
    condition     = aws_cognito_user_pool_domain.users.managed_login_version == 1 && aws_cognito_user_pool_domain.admins.managed_login_version == 1
    error_message = "Classic Hosted UI (managed_login_version 1) keeps the Lite tier."
  }
  assert {
    condition     = startswith(output.user_pool_domain, "https://partyfinder-dev-anna-users.auth.") && endswith(output.user_pool_domain, ".amazoncognito.com")
    error_message = "user_pool_domain must be the Hosted UI URL."
  }
  assert {
    condition     = startswith(output.admin_pool_issuer, "https://cognito-idp.") && endswith(output.admin_pool_issuer, "/eu-central-1_Abc123XyZ")
    error_message = "admin_pool_issuer must be the cognito-idp URL with the pool id."
  }
}

# ---------------------------------------------------------------- root wiring (AC-6, AC-7)
# Root runs cannot address resources inside module.auth, so the localhost /
# deletion-protection wiring is asserted via the module's own outputs only
# (non-null). The module-level behaviour is covered by the runs above.
run "root_cognito_outputs_dev" {
  command = apply
  variables {
    stage = "dev-x"
    owner = "x"
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.site
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.images
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  assert {
    condition = alltrue([for v in [
      output.cognito_user_pool_id, output.cognito_user_pool_arn, output.cognito_user_pool_client_id,
      output.cognito_user_pool_domain, output.cognito_user_pool_issuer,
      output.cognito_admin_pool_id, output.cognito_admin_pool_arn, output.cognito_admin_pool_client_id,
      output.cognito_admin_pool_domain, output.cognito_admin_pool_issuer,
    ] : v != null])
    error_message = "All cognito_* outputs must be set for dev-x."
  }
  assert {
    condition     = startswith(output.cognito_user_pool_domain, "https://partyfinder-dev-x-users.auth.")
    error_message = "User pool domain must use the stage name prefix."
  }
}

run "root_cognito_outputs_prod" {
  command = apply
  variables {
    stage = "prod"
    owner = "x"
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.site
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  override_data {
    target = module.web.data.aws_iam_policy_document.images
    values = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  assert {
    condition = alltrue([for v in [
      output.cognito_user_pool_id, output.cognito_user_pool_arn, output.cognito_user_pool_client_id,
      output.cognito_user_pool_domain, output.cognito_user_pool_issuer,
      output.cognito_admin_pool_id, output.cognito_admin_pool_arn, output.cognito_admin_pool_client_id,
      output.cognito_admin_pool_domain, output.cognito_admin_pool_issuer,
    ] : v != null])
    error_message = "All cognito_* outputs must be set for prod."
  }
}
