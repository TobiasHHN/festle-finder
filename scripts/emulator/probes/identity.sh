#!/usr/bin/env bash
# Probes: Cognito sign-in, JWKS, Hosted UI login, IAM denial. Contract: see the header of scripts/emulator/probe.sh.
# Definitions only; every probe uses its own `probe-` resources and removes them afterwards.
# Variables used by cleanups are global on purpose (the EXIT trap runs after the probe function returned).

ID_PASSWORD='Probe-Pass-12345'
ID_USER="probe-user"
ID_CALLBACK="https://example.com/callback"

# id_delete_pools <pool name>: delete every pool with this name (and its domain). Used before and after.
id_delete_pools() {
  local name="$1" id dom
  for id in $(pa cognito-idp list-user-pools --max-results 60 --query "UserPools[?Name=='${name}'].Id" --output text 2> /dev/null | tr -d '\r'); do
    dom="$(pa cognito-idp describe-user-pool --user-pool-id "$id" --query UserPool.Domain --output text 2> /dev/null | tr -d '\r')"
    case "$dom" in "" | None | null) ;; *) pa cognito-idp delete-user-pool-domain --user-pool-id "$id" --domain "$dom" > /dev/null 2>&1 || true ;; esac
    pa cognito-idp delete-user-pool --user-pool-id "$id" > /dev/null 2>&1 || true
  done
}

# id_setup <pool name> <with-hosted-ui 0|1>: sets ID_POOL, ID_CLIENT; creates user ID_USER with a permanent password.
# Returns 1 and sets ID_ERR on failure.
id_setup() {
  local name="$1" ui="$2" out
  ID_POOL=""
  ID_CLIENT=""
  ID_ERR=""
  id_delete_pools "$name"
  if ! ID_POOL="$(pa cognito-idp create-user-pool --pool-name "$name" --query UserPool.Id --output text 2>&1 | tr -d '\r')" \
    || [ "${ID_POOL#*_}" = "$ID_POOL" ]; then
    ID_ERR="create-user-pool failed: $(p_errcode "$ID_POOL")"
    ID_POOL=""
    return 1
  fi
  if [ "$ui" = "1" ]; then
    out="$(pa cognito-idp create-user-pool-client --user-pool-id "$ID_POOL" --client-name probe-client \
      --explicit-auth-flows ALLOW_ADMIN_USER_PASSWORD_AUTH ALLOW_REFRESH_TOKEN_AUTH \
      --allowed-o-auth-flows code --allowed-o-auth-scopes openid --allowed-o-auth-flows-user-pool-client \
      --callback-urls "$ID_CALLBACK" --supported-identity-providers COGNITO --query UserPoolClient.ClientId --output text 2>&1 | tr -d '\r')"
    pa cognito-idp create-user-pool-domain --user-pool-id "$ID_POOL" --domain "probe-ui-domain" > /dev/null 2>&1 || true
  else
    out="$(pa cognito-idp create-user-pool-client --user-pool-id "$ID_POOL" --client-name probe-client \
      --explicit-auth-flows ALLOW_ADMIN_USER_PASSWORD_AUTH ALLOW_REFRESH_TOKEN_AUTH --query UserPoolClient.ClientId --output text 2>&1 | tr -d '\r')"
  fi
  case "$out" in
    *" "* | "") ID_ERR="create-user-pool-client failed: $(p_errcode "$out")" ; return 1 ;;
  esac
  ID_CLIENT="$out"
  if ! out="$(pa cognito-idp admin-create-user --user-pool-id "$ID_POOL" --username "$ID_USER" --message-action SUPPRESS 2>&1)"; then
    ID_ERR="admin-create-user failed: $(p_errcode "$out")"
    return 1
  fi
  if ! out="$(pa cognito-idp admin-set-user-password --user-pool-id "$ID_POOL" --username "$ID_USER" --password "$ID_PASSWORD" --permanent 2>&1)"; then
    ID_ERR="admin-set-user-password failed: $(p_errcode "$out")"
    return 1
  fi
  return 0
}

# id_login: sets ID_TOKEN (IdToken), ID_ERR on failure
id_login() {
  local out
  ID_TOKEN=""
  if ! out="$(pa cognito-idp admin-initiate-auth --user-pool-id "$ID_POOL" --client-id "$ID_CLIENT" \
    --auth-flow ADMIN_USER_PASSWORD_AUTH --auth-parameters "USERNAME=${ID_USER},PASSWORD=${ID_PASSWORD}" \
    --query AuthenticationResult.IdToken --output text 2>&1)"; then
    ID_ERR="admin-initiate-auth failed: $(p_errcode "$out")"
    return 1
  fi
  ID_TOKEN="$(printf '%s' "$out" | tr -d '\r\n')"
  case "$ID_TOKEN" in
    *.*.*) return 0 ;;
  esac
  ID_ERR="no token in the sign-in answer"
  ID_TOKEN=""
  return 1
}

# id_claim <jwt> <part 1|2> <name>: string claim from header (1) or payload (2)
id_claim() {
  p_b64url_decode "$(printf '%s' "$1" | cut -d. -f"$2")" 2> /dev/null | sed -n "s/.*\"$3\" *: *\"\([^\"]*\)\".*/\1/p" | head -n 1
}

# item: Cognito sign-in and token (admin password flow)
probe_cognito_signin() {
  local iss pool_in_iss
  trap 'id_delete_pools probe-pool-signin' EXIT
  if ! id_setup probe-pool-signin 0 || ! id_login; then
    probe_report "not supported" "${ID_ERR}"
    return
  fi
  iss="$(id_claim "$ID_TOKEN" 2 iss)"
  case "$iss" in
    *"/${ID_POOL}") pool_in_iss="pool id at the end" ;;
    *) pool_in_iss="pool id NOT at the end" ;;
  esac
  case "$iss" in
    "https://cognito-idp.${AWS_REGION}.amazonaws.com/"*) probe_report works "token issued; iss has the AWS format (https://cognito-idp.${AWS_REGION}.amazonaws.com/<pool>)" ;;
    *) probe_report works "token issued; iss=${iss%/*}/<pool>  (AWS: cognito-idp.<region>.amazonaws.com), ${pool_in_iss}" ;;
  esac
}

# item: Cognito JWKS contains the token's key id
probe_cognito_jwks() {
  local kid iss url body
  trap 'id_delete_pools probe-pool-jwks' EXIT
  if ! id_setup probe-pool-jwks 0 || ! id_login; then
    probe_report "not supported" "${ID_ERR}"
    return
  fi
  kid="$(id_claim "$ID_TOKEN" 1 kid)"
  iss="$(id_claim "$ID_TOKEN" 2 iss)"
  if [ -z "$kid" ]; then
    probe_report partial "token issued, but its header has no kid"
    return
  fi
  case "$iss" in
    "${AWS_ENDPOINT_URL}/"*) url="${iss}/.well-known/jwks.json" ;; # the emulator's own issuer: fetch it
    *)
      url="${AWS_ENDPOINT_URL}/${ID_POOL}/.well-known/jwks.json" # a foreign issuer is never fetched
      ;;
  esac
  if ! body="$(pcurl -sS -w '\n%{http_code}' "$url" 2>&1)"; then
    probe_report partial "token issued (kid found), JWKS request failed: $(p_oneline "$body")"
    return
  fi
  case "$body" in
    *"\"${kid}\""*) probe_report works "token's kid found in the JWKS at <iss>/.well-known/jwks.json (HTTP ${body##*$'\n'}); signature not verified" ;;
    *) probe_report partial "JWKS answered HTTP ${body##*$'\n'}, but the token's kid ${kid} is not in it" ;;
  esac
}

# item: Cognito Hosted UI login (authorization code + PKCE)
probe_cognito_hosted_ui() {
  local verifier challenge hdr code loc form action state="probe-state-1" st body
  trap 'id_delete_pools probe-pool-ui' EXIT
  if ! p_have openssl; then
    probe_report "not tested" "openssl not installed (needed for the PKCE challenge)"
    return
  fi
  if ! id_setup probe-pool-ui 1; then
    probe_report "not supported" "${ID_ERR}"
    return
  fi
  verifier="$(openssl rand -hex 32)"
  challenge="$(printf '%s' "$verifier" | openssl dgst -sha256 -binary | openssl base64 -A | tr '+/' '-_' | tr -d '=')"
  hdr="${PROBE_TMP}/hdr"
  jar="${PROBE_TMP}/jar"

  # step 1: /oauth2/authorize
  st="$(pcurl -sS -o "${PROBE_TMP}/body" -D "$hdr" -w '%{http_code}' -c "$jar" -b "$jar" -G "${AWS_ENDPOINT_URL}/oauth2/authorize" \
    --data-urlencode "client_id=${ID_CLIENT}" --data-urlencode "response_type=code" --data-urlencode "scope=openid" \
    --data-urlencode "redirect_uri=${ID_CALLBACK}" --data-urlencode "state=${state}" \
    --data-urlencode "code_challenge=${challenge}" --data-urlencode "code_challenge_method=S256" 2> "${PROBE_TMP}/err")" || st="curl-error"
  loc="$(sed -n 's/^[Ll]ocation: *//p' "$hdr" | tr -d '\r' | head -n 1)"
  if [ "$st" != "302" ] || [ -z "$loc" ]; then
    probe_report partial "stopped at step 1 authorize: HTTP ${st}, no redirect to a login page $(p_oneline "$(cat "${PROBE_TMP}/err" 2> /dev/null)")"
    return
  fi
  case "$loc" in
    "${AWS_ENDPOINT_URL}/"*) ;;
    *)
      probe_report partial "stopped at step 1 authorize: redirect leaves the emulator (not followed)"
      return
      ;;
  esac

  # step 2: login page with a form
  body="$(pcurl -sS -w '\n%{http_code}' -c "$jar" -b "$jar" "$loc" 2> /dev/null)" || body=""
  st="${body##*$'\n'}"
  action="$(printf '%s' "$body" | sed -n 's/.*<form[^>]* action="\([^"]*\)".*/\1/p' | head -n 1 | sed 's/&amp;/\&/g')"
  if [ "$st" != "200" ] || [ -z "$action" ]; then
    probe_report partial "stopped at step 2 login page: HTTP ${st:-none}, form found: $([ -n "$action" ] && echo yes || echo no)"
    return
  fi
  case "$action" in
    "${AWS_ENDPOINT_URL}/"*) ;;
    *)
      probe_report partial "stopped at step 2: form posts outside the emulator (not followed)"
      return
      ;;
  esac

  # step 3: post the credentials, expect a redirect to the callback with a code
  st="$(pcurl -sS -o "${PROBE_TMP}/body" -D "$hdr" -w '%{http_code}' -c "$jar" -b "$jar" "$action" \
    --data-urlencode "username=${ID_USER}" --data-urlencode "password=${ID_PASSWORD}" 2> /dev/null)" || st="curl-error"
  loc="$(sed -n 's/^[Ll]ocation: *//p' "$hdr" | tr -d '\r' | head -n 1)"
  code="$(printf '%s' "$loc" | sed -n 's/.*[?&]code=\([^&]*\).*/\1/p')"
  case "$loc" in "${ID_CALLBACK}"*) ;; *) code="" ;; esac
  if [ "$st" != "302" ] || [ -z "$code" ]; then
    probe_report partial "stopped at step 3 post credentials: HTTP ${st}, no redirect with a code"
    return
  fi
  case "$loc" in *"state=${state}"*) ;; *) state="" ;; esac

  # step 4: exchange the code (with the PKCE verifier) for tokens
  body="$(pcurl -sS -w '\n%{http_code}' "${AWS_ENDPOINT_URL}/oauth2/token" \
    --data-urlencode "grant_type=authorization_code" --data-urlencode "client_id=${ID_CLIENT}" \
    --data-urlencode "code=${code}" --data-urlencode "redirect_uri=${ID_CALLBACK}" \
    --data-urlencode "code_verifier=${verifier}" 2> /dev/null)" || body=""
  st="${body##*$'\n'}"
  case "$body" in
    *'"id_token"'*) probe_report works "authorize 302 -> login 200 -> credentials 302 with code$([ -n "$state" ] && echo ' and state') -> token ${st} with id_token (PKCE)" ;;
    *) probe_report partial "stopped at step 4 token exchange: HTTP ${st:-none} $(printf '%s' "$body" | sed -n 's/.*"error" *: *"\([^"]*\)".*/\1/p' | head -n 1)" ;;
  esac
}

# item: IAM allow and deny (user without, then with a policy)
probe_iam_denial() {
  local out ak sk who code
  IAM_USER="probe-iam-user"
  IAM_KEY=""
  cleanup_iam() {
    pa iam delete-user-policy --user-name "$IAM_USER" --policy-name probe-list-tables > /dev/null 2>&1 || true
    [ -z "$IAM_KEY" ] || pa iam delete-access-key --user-name "$IAM_USER" --access-key-id "$IAM_KEY" > /dev/null 2>&1 || true
    pa iam delete-user --user-name "$IAM_USER" > /dev/null 2>&1 || true
  }
  # Positive control: the same user gets a minimal policy (dynamodb:ListTables); that call must now work, another one must still be denied.
  iam_positive_control() {
    local ak="$1" sk="$2" denied="$3" out a_out a_code="" b_out b_code="" n=0 pol
    pol='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"dynamodb:ListTables","Resource":"*"}]}'
    if ! out="$(pa iam put-user-policy --user-name "$IAM_USER" --policy-name probe-list-tables --policy-document "$pol" 2>&1)"; then
      probe_report partial "list-tables -> ${denied} without a policy, but put-user-policy failed: $(p_errcode "$out")"
      return
    fi
    while [ "$n" -lt 3 ]; do # a short retry in case the policy takes a moment to apply
      a_code=""
      a_out="$(env "AWS_ACCESS_KEY_ID=${ak}" "AWS_SECRET_ACCESS_KEY=${sk}" aws --cli-connect-timeout 5 --cli-read-timeout 40 \
        dynamodb list-tables 2>&1)" || a_code="$(p_errcode "$a_out")"
      [ -n "$a_code" ] || break
      sleep 1
      n=$((n + 1))
    done
    b_out="$(env "AWS_ACCESS_KEY_ID=${ak}" "AWS_SECRET_ACCESS_KEY=${sk}" aws --cli-connect-timeout 5 --cli-read-timeout 40 \
      s3api list-buckets 2>&1)" && b_code="" || b_code="$(p_errcode "$b_out")"
    case "$a_code:$b_code" in
      ":AccessDenied" | ":AccessDeniedException")
        case "$a_out" in
          *TableNames*) probe_report works "list-tables ${denied} without policy; allowed after a ListTables policy; s3 list-buckets still ${b_code}" ;;
          *) probe_report partial "list-tables ${denied} without policy; after the policy it gave no error but an unexpected answer" ;;
        esac
        ;;
      *) probe_report partial "list-tables ${denied} without policy; with ListTables policy: ${a_code:-allowed}; s3 list-buckets: ${b_code:-ALLOWED}" ;;
    esac
  }
  trap cleanup_iam EXIT
  # leftovers of an earlier run
  pa iam delete-user-policy --user-name "$IAM_USER" --policy-name probe-list-tables > /dev/null 2>&1 || true
  for k in $(pa iam list-access-keys --user-name "$IAM_USER" --query 'AccessKeyMetadata[].AccessKeyId' --output text 2> /dev/null | tr -d '\r'); do
    pa iam delete-access-key --user-name "$IAM_USER" --access-key-id "$k" > /dev/null 2>&1 || true
  done
  pa iam delete-user --user-name "$IAM_USER" > /dev/null 2>&1 || true
  if ! out="$(pa iam create-user --user-name "$IAM_USER" 2>&1)"; then
    probe_report "not supported" "iam create-user failed: $(p_errcode "$out")"
    return
  fi
  if ! out="$(pa iam create-access-key --user-name "$IAM_USER" --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text 2>&1)"; then
    probe_report partial "user created, create-access-key failed: $(p_errcode "$out")"
    return
  fi
  ak="$(printf '%s' "$out" | tr -d '\r' | cut -f1)"
  sk="$(printf '%s' "$out" | tr -d '\r' | cut -f2)"
  IAM_KEY="$ak"
  # The key exists only in the environment of these two commands; endpoint, CA and region stay as set by emu_env.
  who="$(env "AWS_ACCESS_KEY_ID=${ak}" "AWS_SECRET_ACCESS_KEY=${sk}" aws --cli-connect-timeout 5 --cli-read-timeout 40 \
    sts get-caller-identity --query Arn --output text 2>&1 | tr -d '\r')" || true
  out="$(env "AWS_ACCESS_KEY_ID=${ak}" "AWS_SECRET_ACCESS_KEY=${sk}" aws --cli-connect-timeout 5 --cli-read-timeout 40 \
    dynamodb list-tables 2>&1)" && code="" || code="$(p_errcode "$out")"
  case "$who" in
    *"user/${IAM_USER}"*) who="key signs in as user/${IAM_USER}" ;;
    *) who="identity of the key: $(p_oneline "$(printf '%s' "$who" | cut -c1-60)")" ;;
  esac
  case "$code" in
    "")
      case "$out" in
        *TableNames*) probe_report "not supported" "dynamodb list-tables ALLOWED for a user without any policy (${who})" ;;
        *) probe_report partial "list-tables did not fail, answer not understood (${who})" ;;
      esac
      ;;
    AccessDenied | AccessDeniedException) iam_positive_control "$ak" "$sk" "$code" ;;
    *) probe_report partial "list-tables failed with ${code}, not an access-denied error (${who})" ;;
  esac
}
