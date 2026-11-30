# Offline plan-time tests for the Web stack (feature 001, AC-2..AC-7).
# No AWS calls: the provider is mocked. Run: terraform init -backend=false && terraform test

mock_provider "aws" {}

variables {
  stage = "dev-anna"
  owner = "anna"
}

# Terraform tests cannot address resources inside a child module from the root
# configuration (module.web exposes outputs only). Resource-level assertions
# therefore run against ./modules/web directly via `module { source = ... }`;
# root wiring (naming, tags, outputs, stage validation) is asserted at the root.

# ---------------------------------------------------------------- AC-2
run "ac2_valid_dev_stage" {
  command = plan
}

run "ac2_valid_prod_stage" {
  command = plan
  variables {
    stage = "prod"
  }
}

run "ac2_rejects_uppercase" {
  command = plan
  variables {
    stage = "Dev-Anna"
  }
  expect_failures = [var.stage]
}

run "ac2_rejects_unknown_name" {
  command = plan
  variables {
    stage = "test"
  }
  expect_failures = [var.stage]
}

run "ac2_rejects_empty_dev_name" {
  command = plan
  variables {
    stage = "dev-"
  }
  expect_failures = [var.stage]
}

# ---------------------------------------------------------------- AC-3
run "ac3_root_naming_and_tags" {
  command = plan

  assert {
    condition     = output.site_bucket_name == "partyfinder-dev-anna-site"
    error_message = "bucket name must be partyfinder-<stage>-site"
  }
  assert {
    condition     = output.default_tags == { project = "partyfinder", stage = "dev-anna", owner = "anna" }
    error_message = "default_tags must be project/stage/owner"
  }
}

run "ac3_root_prod_naming" {
  command = plan
  variables {
    stage = "prod"
  }

  assert {
    condition     = output.site_bucket_name == "partyfinder-prod-site"
    error_message = "prod bucket name wrong"
  }
  assert {
    condition     = output.default_tags.stage == "prod"
    error_message = "stage tag must be prod"
  }
}

run "ac3_module_names_dev" {
  command = plan
  module {
    source = "./modules/web"
  }
  variables {
    name_prefix                       = "partyfinder-dev-anna"
    image_bucket_id                   = "partyfinder-dev-anna-images"
    image_bucket_arn                  = "arn:aws:s3:::partyfinder-dev-anna-images"
    image_bucket_regional_domain_name = "partyfinder-dev-anna-images.s3.eu-central-1.amazonaws.com"
    force_destroy                     = true
  }

  assert {
    condition     = aws_s3_bucket.site.bucket == "partyfinder-dev-anna-site"
    error_message = "bucket name wrong"
  }
  assert {
    condition     = aws_cloudfront_origin_access_control.site.name == "partyfinder-dev-anna-site-oac"
    error_message = "OAC name wrong"
  }
  assert {
    condition     = aws_cloudfront_distribution.site.comment == "partyfinder-dev-anna-site"
    error_message = "distribution comment wrong"
  }
  assert {
    condition     = aws_s3_bucket.site.force_destroy == true
    error_message = "dev stages must have force_destroy = true"
  }
}

run "ac3_module_prod_no_force_destroy" {
  command = plan
  module {
    source = "./modules/web"
  }
  variables {
    name_prefix                       = "partyfinder-prod"
    image_bucket_id                   = "partyfinder-dev-anna-images"
    image_bucket_arn                  = "arn:aws:s3:::partyfinder-dev-anna-images"
    image_bucket_regional_domain_name = "partyfinder-dev-anna-images.s3.eu-central-1.amazonaws.com"
    force_destroy                     = false
  }

  assert {
    condition     = aws_s3_bucket.site.bucket == "partyfinder-prod-site"
    error_message = "prod bucket name wrong"
  }
  assert {
    condition     = aws_s3_bucket.site.force_destroy == false
    error_message = "prod must not set force_destroy"
  }
}

# ---------------------------------------------------------------- AC-4
run "ac4_bucket_private_and_policy" {
  command = plan
  module {
    source = "./modules/web"
  }
  variables {
    name_prefix                       = "partyfinder-dev-anna"
    image_bucket_id                   = "partyfinder-dev-anna-images"
    image_bucket_arn                  = "arn:aws:s3:::partyfinder-dev-anna-images"
    image_bucket_regional_domain_name = "partyfinder-dev-anna-images.s3.eu-central-1.amazonaws.com"
  }
  override_resource {
    target          = aws_cloudfront_distribution.site
    override_during = plan
    values = {
      arn         = "arn:aws:cloudfront::123456789012:distribution/EDFDVBD6EXAMPLE"
      id          = "EDFDVBD6EXAMPLE"
      domain_name = "d111111abcdef8.cloudfront.net"
    }
  }
  override_resource {
    target          = aws_s3_bucket.site
    override_during = plan
    values = {
      arn = "arn:aws:s3:::partyfinder-dev-anna-site"
      id  = "partyfinder-dev-anna-site"
    }
  }

  assert {
    condition = alltrue([
      aws_s3_bucket_public_access_block.site.block_public_acls,
      aws_s3_bucket_public_access_block.site.block_public_policy,
      aws_s3_bucket_public_access_block.site.ignore_public_acls,
      aws_s3_bucket_public_access_block.site.restrict_public_buckets,
    ])
    error_message = "all four public access block flags must be true"
  }
  assert {
    condition     = one(aws_s3_bucket_ownership_controls.site.rule).object_ownership == "BucketOwnerEnforced"
    error_message = "ownership must be BucketOwnerEnforced"
  }
  assert {
    condition     = one(one(aws_s3_bucket_server_side_encryption_configuration.site.rule).apply_server_side_encryption_by_default).sse_algorithm == "AES256"
    error_message = "SSE must be AES256"
  }

  # The mocked aws_iam_policy_document yields a random .json, so assert on the
  # document's inputs (statement blocks) instead of the rendered JSON.
  assert {
    condition     = length(data.aws_iam_policy_document.site.statement) == 1
    error_message = "expected exactly one policy statement"
  }
  assert {
    condition     = one(data.aws_iam_policy_document.site.statement).actions == toset(["s3:GetObject"])
    error_message = "policy must allow only s3:GetObject"
  }
  assert {
    condition     = one(data.aws_iam_policy_document.site.statement).resources == toset(["arn:aws:s3:::partyfinder-dev-anna-site/*"])
    error_message = "resource must be <bucket arn>/*"
  }
  assert {
    condition     = one(one(data.aws_iam_policy_document.site.statement).principals).type == "Service" && one(one(data.aws_iam_policy_document.site.statement).principals).identifiers == toset(["cloudfront.amazonaws.com"])
    error_message = "principal must be the CloudFront service"
  }
  assert {
    condition = anytrue([for c in one(data.aws_iam_policy_document.site.statement).condition :
      c.test == "StringEquals" && c.variable == "AWS:SourceArn" &&
    length(c.values) == 1 && contains(c.values, "arn:aws:cloudfront::123456789012:distribution/EDFDVBD6EXAMPLE")])
    error_message = "SourceArn condition must equal the distribution ARN"
  }
  assert {
    condition     = aws_s3_bucket_policy.site.bucket == "partyfinder-dev-anna-site"
    error_message = "policy must attach to the site bucket"
  }
}

# ---------------------------------------------------------------- AC-5
run "ac5_oac_and_distribution" {
  command = plan
  module {
    source = "./modules/web"
  }
  variables {
    name_prefix                       = "partyfinder-dev-anna"
    image_bucket_id                   = "partyfinder-dev-anna-images"
    image_bucket_arn                  = "arn:aws:s3:::partyfinder-dev-anna-images"
    image_bucket_regional_domain_name = "partyfinder-dev-anna-images.s3.eu-central-1.amazonaws.com"
  }

  assert {
    condition = (aws_cloudfront_origin_access_control.site.origin_access_control_origin_type == "s3"
      && aws_cloudfront_origin_access_control.site.signing_protocol == "sigv4"
    && aws_cloudfront_origin_access_control.site.signing_behavior == "always")
    error_message = "OAC must be s3 / sigv4 / always"
  }
  assert {
    condition     = aws_cloudfront_distribution.site.default_root_object == "index.html"
    error_message = "default_root_object must be index.html"
  }
  assert {
    condition     = one(aws_cloudfront_distribution.site.default_cache_behavior).viewer_protocol_policy == "redirect-to-https"
    error_message = "viewer protocol policy must redirect to https"
  }
  assert {
    condition     = aws_cloudfront_distribution.site.price_class == "PriceClass_100"
    error_message = "price class must be PriceClass_100"
  }
  assert {
    condition     = one(aws_cloudfront_distribution.site.default_cache_behavior).cache_policy_id == "658327ea-f89d-4fab-a63d-7e88639e58f6"
    error_message = "cache policy must be Managed-CachingOptimized"
  }
  assert {
    condition     = one(aws_cloudfront_distribution.site.viewer_certificate).cloudfront_default_certificate == true
    error_message = "must use the default CloudFront certificate"
  }
  assert {
    condition     = length(coalesce(aws_cloudfront_distribution.site.aliases, [])) == 0
    error_message = "no aliases expected (custom domain is out of scope)"
  }
  assert {
    condition = alltrue([for code in [403, 404] :
      anytrue([for r in aws_cloudfront_distribution.site.custom_error_response :
        r.error_code == code && r.response_code == 200 && r.response_page_path == "/index.html"
    ])])
    error_message = "403 and 404 must map to /index.html with 200"
  }
}

# ---------------------------------------------------------------- 007 AC-20 / AC-21
run "f007_images_behavior_and_policy" {
  command = plan
  module {
    source = "./modules/web"
  }
  variables {
    name_prefix                       = "partyfinder-dev-anna"
    image_bucket_id                   = "partyfinder-dev-anna-images"
    image_bucket_arn                  = "arn:aws:s3:::partyfinder-dev-anna-images"
    image_bucket_regional_domain_name = "partyfinder-dev-anna-images.s3.eu-central-1.amazonaws.com"
  }
  override_resource {
    target          = aws_cloudfront_origin_access_control.site
    override_during = plan
    values = {
      id = "E2OACEXAMPLE"
    }
  }
  override_resource {
    target          = aws_cloudfront_distribution.site
    override_during = plan
    values = {
      arn = "arn:aws:cloudfront::123456789012:distribution/EDFDVBD6EXAMPLE"
    }
  }

  assert {
    condition     = length(aws_cloudfront_distribution.site.ordered_cache_behavior) == 1
    error_message = "expected exactly one ordered cache behavior"
  }
  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[0].path_pattern == "/images/*"
    error_message = "path pattern must be /images/*"
  }
  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[0].target_origin_id == "images"
    error_message = "behavior must target the images origin"
  }
  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[0].allowed_methods == toset(["GET", "HEAD"]) || aws_cloudfront_distribution.site.ordered_cache_behavior[0].allowed_methods == tolist(["GET", "HEAD"])
    error_message = "allowed methods must be GET, HEAD"
  }
  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[0].viewer_protocol_policy == "redirect-to-https"
    error_message = "images must redirect to https"
  }
  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[0].cache_policy_id == "658327ea-f89d-4fab-a63d-7e88639e58f6"
    error_message = "cache policy must be Managed-CachingOptimized"
  }
  assert {
    condition = anytrue([for o in aws_cloudfront_distribution.site.origin :
      o.origin_id == "images" && o.domain_name == "partyfinder-dev-anna-images.s3.eu-central-1.amazonaws.com" &&
    o.origin_access_control_id == "E2OACEXAMPLE"])
    error_message = "images origin must use the images bucket domain and the OAC"
  }
  assert {
    condition     = length(data.aws_iam_policy_document.images.statement) == 1
    error_message = "images policy must have exactly one statement"
  }
  assert {
    condition     = one(data.aws_iam_policy_document.images.statement).actions == toset(["s3:GetObject"])
    error_message = "images policy must allow only s3:GetObject"
  }
  assert {
    condition     = one(data.aws_iam_policy_document.images.statement).resources == toset(["arn:aws:s3:::partyfinder-dev-anna-images/images/*"])
    error_message = "resource must be <images arn>/images/*"
  }
  assert {
    condition     = one(one(data.aws_iam_policy_document.images.statement).principals).type == "Service" && one(one(data.aws_iam_policy_document.images.statement).principals).identifiers == toset(["cloudfront.amazonaws.com"])
    error_message = "principal must be the CloudFront service"
  }
  assert {
    condition = anytrue([for c in one(data.aws_iam_policy_document.images.statement).condition :
      c.test == "StringEquals" && c.variable == "AWS:SourceArn" &&
    length(c.values) == 1 && contains(c.values, "arn:aws:cloudfront::123456789012:distribution/EDFDVBD6EXAMPLE")])
    error_message = "SourceArn condition must equal the distribution ARN"
  }
  assert {
    condition     = aws_s3_bucket_policy.images.bucket == "partyfinder-dev-anna-images"
    error_message = "policy must attach to the images bucket"
  }
}

# ---------------------------------------------------------------- AC-6
run "ac6_placeholder_object" {
  command = plan
  module {
    source = "./modules/web"
  }
  variables {
    name_prefix                       = "partyfinder-dev-anna"
    image_bucket_id                   = "partyfinder-dev-anna-images"
    image_bucket_arn                  = "arn:aws:s3:::partyfinder-dev-anna-images"
    image_bucket_regional_domain_name = "partyfinder-dev-anna-images.s3.eu-central-1.amazonaws.com"
  }

  assert {
    condition     = aws_s3_object.index.key == "index.html"
    error_message = "key must be index.html"
  }
  assert {
    condition     = aws_s3_object.index.content_type == "text/html"
    error_message = "content type must be text/html"
  }
  assert {
    condition     = aws_s3_object.index.cache_control == "no-cache"
    error_message = "cache-control must be no-cache"
  }
}

# ---------------------------------------------------------------- AC-7
# Outputs of the root are only known with the resource overrides; without them
# the mock yields unknown values, so assert the values through overrides.
run "ac7_outputs" {
  command = plan
  override_resource {
    target          = module.web.aws_cloudfront_distribution.site
    override_during = plan
    values = {
      id          = "EDFDVBD6EXAMPLE"
      domain_name = "d111111abcdef8.cloudfront.net"
    }
  }

  assert {
    condition     = output.cloudfront_domain_name == "d111111abcdef8.cloudfront.net"
    error_message = "cloudfront_domain_name output missing"
  }
  assert {
    condition     = output.cloudfront_distribution_id == "EDFDVBD6EXAMPLE"
    error_message = "cloudfront_distribution_id output missing"
  }
  assert {
    condition     = output.site_bucket_name == "partyfinder-dev-anna-site"
    error_message = "site_bucket_name output missing"
  }
}
