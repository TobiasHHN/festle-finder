locals {
  name_prefix = "partyfinder-${var.stage}"
  tags = {
    project = "partyfinder"
    stage   = var.stage
    owner   = var.owner
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = local.tags
  }
}
