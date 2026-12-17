# Terraform override file: replaces only the package attributes of aws_lambda_function.api.
# Copied next to the module by scripts/local/app-infra.sh as api/lambda_override.tf.
# It sits in override/ so that Terraform does not pick it up here. Every other attribute and
# resource of infra/modules/api stays as it is (tested in scripts/tests/test_local_infra.sh).
resource "aws_lambda_function" "api" {
  package_type  = "Zip"
  image_uri     = null
  filename      = "${path.module}/../context.zip"
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  architectures = ["x86_64"]
}
