#!/usr/bin/env bash
# Probes: DynamoDB, S3, presigned POST. Contract: see the header of scripts/emulator/probe.sh.
# Definitions only; every probe uses its own `probe-` resources and removes them afterwards.

# item: DynamoDB conditional write + GSI query
probe_dynamodb() {
  t="probe-ddb-table" # no `local` for what the EXIT trap uses (locals are gone when it runs)
  local out cond_err gsi_count put_ok=0
  cleanup_ddb() {
    local n=0
    pa dynamodb delete-table --table-name "$t" > /dev/null 2>&1 || return 0
    # deletion is asynchronous: wait (bounded) so that a repeated run can create the table again
    while [ "$n" -lt 30 ] && pa dynamodb describe-table --table-name "$t" > /dev/null 2>&1; do
      sleep 1
      n=$((n + 1))
    done
  }
  trap cleanup_ddb EXIT
  cleanup_ddb
  if ! out="$(pa dynamodb create-table --table-name "$t" --billing-mode PAY_PER_REQUEST \
    --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S AttributeName=gsi1pk,AttributeType=S \
    --key-schema AttributeName=pk,KeyType=HASH AttributeName=sk,KeyType=RANGE \
    --global-secondary-indexes 'IndexName=gsi1,KeySchema=[{AttributeName=gsi1pk,KeyType=HASH}],Projection={ProjectionType=ALL}' 2>&1)"; then
    probe_report "not supported" "create-table failed: $(p_errcode "$out")"
    return
  fi
  pa dynamodb wait table-exists --table-name "$t" > /dev/null 2>&1 || true
  if pa dynamodb put-item --table-name "$t" --item '{"pk":{"S":"a"},"sk":{"S":"1"},"gsi1pk":{"S":"g"}}' \
    --condition-expression 'attribute_not_exists(pk)' > /dev/null 2>&1; then
    put_ok=1
  fi
  out="$(pa dynamodb put-item --table-name "$t" --item '{"pk":{"S":"a"},"sk":{"S":"1"},"gsi1pk":{"S":"other"}}' \
    --condition-expression 'attribute_not_exists(pk)' 2>&1)" && cond_err="accepted (no error)" || cond_err="$(p_errcode "$out")"
  gsi_count="$(pa dynamodb query --table-name "$t" --index-name gsi1 --key-condition-expression 'gsi1pk = :g' \
    --expression-attribute-values '{":g":{"S":"g"}}' --query 'Count' --output text 2> /dev/null | tr -d '\r')" || gsi_count="error"
  if [ "$put_ok" -eq 1 ] && [ "$cond_err" = "ConditionalCheckFailedException" ] && [ "$gsi_count" = "1" ]; then
    probe_report works "2nd conditional put -> ${cond_err}; GSI query returned ${gsi_count} item"
  elif [ "$put_ok" -eq 1 ]; then
    probe_report partial "item written; conditional re-put: ${cond_err:-none}; GSI query count: ${gsi_count}"
  else
    probe_report "not supported" "first put-item failed on a fresh table"
  fi
}

# item: S3 put / get / delete round trip
probe_s3() {
  b="probe-s3-bucket"
  k="probe-object.txt"
  local out got after
  cleanup_s3() {
    pa s3api delete-object --bucket "$b" --key "$k" > /dev/null 2>&1 || true
    pa s3api delete-bucket --bucket "$b" > /dev/null 2>&1 || true
  }
  trap cleanup_s3 EXIT
  cleanup_s3
  if ! out="$(pa s3api create-bucket --bucket "$b" --create-bucket-configuration "LocationConstraint=${AWS_REGION}" 2>&1)"; then
    probe_report "not supported" "create-bucket failed: $(p_errcode "$out")"
    return
  fi
  printf 'probe-content-123' > "${PROBE_TMP}/in.txt"
  if ! out="$(pa s3api put-object --bucket "$b" --key "$k" --body "${PROBE_TMP}/in.txt" 2>&1)"; then
    probe_report partial "bucket created, put-object failed: $(p_errcode "$out")"
    return
  fi
  pa s3api get-object --bucket "$b" --key "$k" "${PROBE_TMP}/out.txt" > /dev/null 2>&1 || true
  got="$(cat "${PROBE_TMP}/out.txt" 2> /dev/null || true)"
  pa s3api delete-object --bucket "$b" --key "$k" > /dev/null 2>&1 || true
  after="$(pa s3api head-object --bucket "$b" --key "$k" 2>&1 || true)"
  if [ "$got" = "probe-content-123" ]; then
    case "$after" in
      *"Not Found"* | *NotFound* | *404*) probe_report works "get returned the same bytes; head-object after delete: 404" ;;
      *) probe_report partial "get returned the same bytes; object still there after delete" ;;
    esac
  else
    probe_report partial "put ok, get returned different content (${#got} bytes)"
  fi
}

# hmac_hex <hex-key> <data>   (hex key) and hmac_txt <text-key> <data>; print the hex digest
hmac_hex() { printf '%s' "$2" | openssl dgst -sha256 -mac HMAC -macopt "hexkey:$1" -hex 2> /dev/null | sed 's/^.*= *//'; }
hmac_txt() { printf '%s' "$2" | openssl dgst -sha256 -mac HMAC -macopt "key:$1" -hex 2> /dev/null | sed 's/^.*= *//'; }

# item: Presigned POST (exact size ok, larger rejected)
probe_presigned_post() {
  b="probe-post-bucket"
  k="probe-post-object"
  local size=2048 cf ak sk date day scope policy sig kh url code1 code2 body2 stored
  cleanup_post() {
    pa s3api delete-object --bucket "$b" --key "$k" > /dev/null 2>&1 || true
    pa s3api delete-bucket --bucket "$b" > /dev/null 2>&1 || true
  }
  trap cleanup_post EXIT
  if ! p_have openssl; then
    probe_report "not tested" "openssl not installed (needed to sign the POST policy)"
    return
  fi
  if [ -z "$(hmac_txt k data)" ]; then
    probe_report "not tested" "this openssl has no 'dgst -mac HMAC -macopt' (LibreSSL?); cannot sign the policy"
    return
  fi
  cf="$AWS_SHARED_CREDENTIALS_FILE"
  ak="$(sed -n 's/^aws_access_key_id *= *//p' "$cf" | head -n 1 | tr -d '\r ')"
  sk="$(sed -n 's/^aws_secret_access_key *= *//p' "$cf" | head -n 1 | tr -d '\r ')"
  if [ -z "$ak" ] || [ -z "$sk" ]; then
    probe_report "not tested" "no access key found in the emulator credentials file"
    return
  fi
  cleanup_post
  pa s3api create-bucket --bucket "$b" --create-bucket-configuration "LocationConstraint=${AWS_REGION}" > /dev/null 2>&1 \
    || {
      probe_report "not tested" "cannot create the probe bucket"
      return
    }

  date="$(date -u +%Y%m%dT%H%M%SZ)"
  day="${date%%T*}"
  scope="${day}/${AWS_REGION}/s3/aws4_request"
  policy="$(printf '{"expiration":"2099-01-01T00:00:00Z","conditions":[{"bucket":"%s"},{"key":"%s"},["content-length-range",%s,%s],{"x-amz-algorithm":"AWS4-HMAC-SHA256"},{"x-amz-credential":"%s/%s"},{"x-amz-date":"%s"}]}' \
    "$b" "$k" "$size" "$size" "$ak" "$scope" "$date" | openssl base64 -A)"
  kh="$(hmac_txt "AWS4${sk}" "$day")"
  kh="$(hmac_hex "$kh" "$AWS_REGION")"
  kh="$(hmac_hex "$kh" "s3")"
  kh="$(hmac_hex "$kh" "aws4_request")"
  sig="$(hmac_hex "$kh" "$policy")"
  url="${AWS_ENDPOINT_URL}/${b}/"

  post_file() { # <bytes> -> prints the HTTP status, body into out.xml
    head -c "$1" /dev/zero | tr '\0' 'a' > "${PROBE_TMP}/file.bin"
    (cd "$PROBE_TMP" && pcurl -sS -o out.xml -w '%{http_code}' \
      --form-string "key=${k}" --form-string "x-amz-algorithm=AWS4-HMAC-SHA256" \
      --form-string "x-amz-credential=${ak}/${scope}" --form-string "x-amz-date=${date}" \
      --form-string "policy=${policy}" --form-string "x-amz-signature=${sig}" \
      -F "file=@file.bin" "$url" 2> /dev/null) || true
  }
  code1="$(post_file "$size")"
  stored="$(pa s3api head-object --bucket "$b" --key "$k" --query ContentLength --output text 2> /dev/null | tr -d '\r' || true)"
  pa s3api delete-object --bucket "$b" --key "$k" > /dev/null 2>&1 || true
  code2="$(post_file $((size + 1)))"
  body2="$(sed -n 's/.*<Code>\([A-Za-z]*\)<\/Code>.*/\1/p' "${PROBE_TMP}/out.xml" 2> /dev/null | head -n 1)"
  case "$code1" in
    2??)
      if [ "$stored" = "$size" ]; then
        case "$code2" in
          4??) probe_report works "exact ${size} bytes: ${code1}, object stored (${stored} B); +1 byte: ${code2} ${body2}" ;;
          *) probe_report partial "exact size ${code1} ok, but +1 byte answered ${code2} (limit not enforced)" ;;
        esac
      else
        probe_report partial "exact size answered ${code1}, but stored size is '${stored}'"
      fi
      ;;
    *) probe_report "not supported" "form with exact size answered '${code1}' ${body2}" ;;
  esac
}
