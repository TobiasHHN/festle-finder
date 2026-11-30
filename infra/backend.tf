# Bucket, key and region are passed via -backend-config (key = partyfinder/<stage>.tfstate).
terraform {
  backend "s3" {
    use_lockfile = true
    encrypt      = true
  }
}
