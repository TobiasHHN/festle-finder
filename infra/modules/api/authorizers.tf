# Two JWT authorizers (feature 002 AC-5). API Gateway only validates the token
# (signature, issuer, audience, expiry); role checks happen in the backend.
resource "aws_apigatewayv2_authorizer" "users" {
  api_id           = aws_apigatewayv2_api.api.id
  name             = "users"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    issuer   = var.user_pool_issuer
    audience = [var.user_pool_client_id]
  }
}

resource "aws_apigatewayv2_authorizer" "admins" {
  api_id           = aws_apigatewayv2_api.api.id
  name             = "admins"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    issuer   = var.admin_pool_issuer
    audience = [var.admin_pool_client_id]
  }
}
