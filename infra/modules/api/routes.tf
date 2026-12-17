# Route map per ARCHITECTURE.md section 3.6 (feature 002 AC-5).
# Public routes: no authorizer. Everything else falls into the `users`
# catch-all (there is no unauthenticated catch-all). /admin/* uses the `admins`
# authorizer; the more specific route key wins over `ANY /{proxy+}`.
# CORS preflights carry no Authorization header. The explicit `OPTIONS /{proxy+}`
# route (authorization NONE) guarantees preflights are never authorized by the
# `users` JWT authorizer on the catch-all. The route forwards to the Lambda,
# which answers every OPTIONS request with 204 (browsers need a 2xx preflight);
# API Gateway adds the CORS headers from cors_configuration.
# `OPTIONS /admin/{proxy+}` (authorization NONE) does the same for /admin/*: the AWS docs list
# `ANY /admin/{proxy+}` and `OPTIONS /{proxy+}` in the same priority tier without a tie-break, so
# the explicit route makes the match for admin preflights unambiguous (feature 002 T-25).
locals {
  integration_target = "integrations/${aws_apigatewayv2_integration.lambda.id}"
}

# --- public ---
resource "aws_apigatewayv2_route" "health" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "GET /health"
  target             = local.integration_target
  authorization_type = "NONE"
}

resource "aws_apigatewayv2_route" "events_list" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "GET /events"
  target             = local.integration_target
  authorization_type = "NONE"
}

resource "aws_apigatewayv2_route" "events_get" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "GET /events/{id}"
  target             = local.integration_target
  authorization_type = "NONE"
}

# --- user pool ---
resource "aws_apigatewayv2_route" "me" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "GET /me"
  target             = local.integration_target
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.users.id
}

resource "aws_apigatewayv2_route" "proxy" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "ANY /{proxy+}"
  target             = local.integration_target
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.users.id
}

resource "aws_apigatewayv2_route" "options" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "OPTIONS /{proxy+}"
  target             = local.integration_target
  authorization_type = "NONE"
}

# --- admin pool ---
resource "aws_apigatewayv2_route" "admin_options" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "OPTIONS /admin/{proxy+}"
  target             = local.integration_target
  authorization_type = "NONE"
}

resource "aws_apigatewayv2_route" "admin_me" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "GET /admin/me"
  target             = local.integration_target
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.admins.id
}

resource "aws_apigatewayv2_route" "admin_proxy" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "ANY /admin/{proxy+}"
  target             = local.integration_target
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.admins.id
}
