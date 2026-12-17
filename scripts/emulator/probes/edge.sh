#!/usr/bin/env bash
# Probe: CloudFront with origin access control (OAC) in front of a private S3 bucket.
# Contract: see the header of scripts/emulator/probe.sh. Definitions only; own resources start with `probe-`.
# Variables used by cleanups are global on purpose (the EXIT trap runs after the probe function returned).

EDGE_BUCKET="probe-edge-bucket"
EDGE_OAC_NAME="probe-edge-oac"
EDGE_COMMENT="probe-edge"

# edge_delete_dists: disable and delete every distribution with our comment (leftovers of earlier runs and this run)
edge_delete_dists() {
  local id cfg etag n
  for id in $(pa cloudfront list-distributions --query "DistributionList.Items[?Comment=='${EDGE_COMMENT}'].Id" --output text 2> /dev/null | tr -d '\r'); do
    [ "$id" != "None" ] || continue
    cfg="${PROBE_TMP}/cleanup-${id}.json"
    pa cloudfront get-distribution-config --id "$id" --query DistributionConfig --output json 2> /dev/null | sed 's/^    "Enabled": true/    "Enabled": false/' > "$cfg" || true
    etag="$(pa cloudfront get-distribution-config --id "$id" --query ETag --output text 2> /dev/null | tr -d '\r')"
    pa cloudfront update-distribution --id "$id" --if-match "$etag" --distribution-config "file://${cfg}" > /dev/null 2>&1 || true
    n=0
    while [ "$n" -lt 10 ]; do
      etag="$(pa cloudfront get-distribution --id "$id" --query ETag --output text 2> /dev/null | tr -d '\r')"
      if pa cloudfront delete-distribution --id "$id" --if-match "$etag" > /dev/null 2>&1; then break; fi
      sleep 2
      n=$((n + 1))
    done
  done
}

edge_cleanup() {
  local id etag
  edge_delete_dists
  for id in $(pa cloudfront list-origin-access-controls --query "OriginAccessControlList.Items[?Name=='${EDGE_OAC_NAME}'].Id" --output text 2> /dev/null | tr -d '\r'); do
    [ "$id" != "None" ] || continue
    etag="$(pa cloudfront get-origin-access-control --id "$id" --query ETag --output text 2> /dev/null | tr -d '\r')"
    pa cloudfront delete-origin-access-control --id "$id" --if-match "$etag" > /dev/null 2>&1 || true
  done
  pa s3 rm "s3://${EDGE_BUCKET}" --recursive > /dev/null 2>&1 || true
  pa s3api delete-bucket --bucket "$EDGE_BUCKET" > /dev/null 2>&1 || true
}

edge_exit() {
  edge_cleanup
  rm -rf "${PROBE_TMP:?}"
}

# item: CloudFront + OAC delivers a private S3 object
probe_cloudfront_oac() {
  local out oac dist dom arn code body n direct denied_before="" pol
  trap edge_exit EXIT
  edge_cleanup
  if ! out="$(pa s3api create-bucket --bucket "$EDGE_BUCKET" --create-bucket-configuration "LocationConstraint=${AWS_REGION}" 2>&1)"; then
    probe_report "not tested" "could not create the S3 bucket: $(p_errcode "$out")"
    return
  fi
  printf 'hello-edge-%s' "$$" > "${PROBE_TMP}/obj.txt"
  body="hello-edge-$$"
  if ! out="$(pa s3api put-object --bucket "$EDGE_BUCKET" --key index.html --body "${PROBE_TMP}/obj.txt" --content-type text/html 2>&1)"; then
    probe_report "not tested" "could not put the S3 object: $(p_errcode "$out")"
    return
  fi
  pa s3api put-public-access-block --bucket "$EDGE_BUCKET" \
    --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true > /dev/null 2>&1 || true
  if ! oac="$(pa cloudfront create-origin-access-control --origin-access-control-config \
    "Name=${EDGE_OAC_NAME},SigningProtocol=sigv4,SigningBehavior=always,OriginAccessControlOriginType=s3" \
    --query OriginAccessControl.Id --output text 2>&1 | tr -d '\r')" || [ "${oac%% *}" != "$oac" ]; then
    probe_report "not supported" "create-origin-access-control failed: $(p_errcode "$oac")"
    return
  fi
  cat > "${PROBE_TMP}/dist.json" << EOF
{"CallerReference":"probe-edge-$$-${RANDOM:-0}","Comment":"${EDGE_COMMENT}","Enabled":true,"DefaultRootObject":"index.html",
"Origins":{"Quantity":1,"Items":[{"Id":"s3","DomainName":"${EDGE_BUCKET}.s3.${AWS_REGION}.amazonaws.com","OriginAccessControlId":"${oac}","S3OriginConfig":{"OriginAccessIdentity":""}}]},
"DefaultCacheBehavior":{"TargetOriginId":"s3","ViewerProtocolPolicy":"allow-all","CachePolicyId":"658327ea-f89d-4fab-a63d-7e88639e58f6","AllowedMethods":{"Quantity":2,"Items":["GET","HEAD"]}}}
EOF
  if ! out="$(pa cloudfront create-distribution --distribution-config "file://${PROBE_TMP}/dist.json" --query 'Distribution.[Id,DomainName]' --output text 2>&1)"; then
    probe_report "not supported" "create-distribution failed: $(p_errcode "$out")"
    return
  fi
  dist="$(printf '%s' "$out" | tr -d '\r' | cut -f1)"
  dom="$(printf '%s' "$out" | tr -d '\r' | cut -f2)"
  arn="arn:aws:cloudfront::$(p_account):distribution/${dist}"
  # wait until deployed
  n=0
  while [ "$n" -lt 15 ]; do
    out="$(pa cloudfront get-distribution --id "$dist" --query Distribution.Status --output text 2> /dev/null | tr -d '\r')"
    [ "$out" != "Deployed" ] || break
    sleep 2
    n=$((n + 1))
  done
  # before the bucket policy: the private bucket must refuse the distribution
  code="$(pcurl -sS -o "${PROBE_TMP}/discard" -w '%{http_code}' "https://${dom}/index.html" 2> /dev/null)" || code="curl-error"
  denied_before="$code"
  cat > "${PROBE_TMP}/pol.json" << EOF
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"cloudfront.amazonaws.com"},"Action":"s3:GetObject","Resource":"arn:aws:s3:::${EDGE_BUCKET}/*","Condition":{"StringEquals":{"AWS:SourceArn":"${arn}"}}}]}
EOF
  if ! out="$(pa s3api put-bucket-policy --bucket "$EDGE_BUCKET" --policy "file://${PROBE_TMP}/pol.json" 2>&1)"; then
    probe_report partial "distribution created (${denied_before} before policy), put-bucket-policy failed: $(p_errcode "$out")"
    return
  fi
  got="$(pcurl -sS -w '\n%{http_code}' "https://${dom}/index.html" 2> /dev/null)" || got=""
  code="${got##*$'\n'}"
  body_got="${got%$'\n'*}"
  direct="$(pcurl -sS -o "${PROBE_TMP}/discard" -w '%{http_code}' "${AWS_ENDPOINT_URL}/${EDGE_BUCKET}/index.html" 2> /dev/null)" || direct="curl-error"
  if [ "$code" = "200" ] && [ "$body_got" = "$body" ]; then
    if [ "$direct" = "403" ]; then
      probe_report works "GET via distribution -> 200 with the object body (${denied_before} before the OAC bucket policy); unsigned direct S3 GET -> ${direct}"
    else
      probe_report partial "distribution delivers the object (200), but unsigned direct S3 GET -> ${direct} (expected 403)"
    fi
  else
    probe_report partial "distribution created and bucket policy set, but GET via distribution -> HTTP ${code:-none} (before policy: ${denied_before}); direct S3 -> ${direct}"
  fi
}
