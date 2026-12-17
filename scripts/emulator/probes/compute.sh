#!/usr/bin/env bash
# Probes: Lambda (zip, container image), ECR push, API Gateway HTTP API with /health and a JWT authorizer.
# Contract: see the header of scripts/emulator/probe.sh. Definitions only; own resources start with `probe-`.
# Variables used by cleanups are global on purpose (the EXIT trap runs after the probe function returned).
# Every aws CLI start takes ~2 s on Windows, so cleanups run their calls in parallel.

CP_ROLE="probe-lrole"
CP_REPO="probe-repo"
CP_FN_ZIP="probe-fn-zip"
CP_FN_IMG="probe-fn-img"
CP_API="probe-api"
CP_POOL="probe-pool-api"
CP_USER="probe-user"
CP_PASSWORD='Probe-Pass-12345'
CP_LOCAL_TAG="probe-api:probe"
CP_ECR_TAG=""
CP_ASSUME='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'

# cp_cleanup: remove everything of the compute probes (leftovers of an earlier run and this run), then PROBE_TMP.
cp_cleanup() {
  local id
  (pa lambda delete-function --function-name "$CP_FN_ZIP" > /dev/null 2>&1 || true) &
  (pa lambda delete-function --function-name "$CP_FN_IMG" > /dev/null 2>&1 || true) &
  (pa ecr delete-repository --repository-name "$CP_REPO" --force > /dev/null 2>&1 || true) &
  for id in $(pa apigatewayv2 get-apis --query "Items[?starts_with(Name,'${CP_API}')].ApiId" --output text 2> /dev/null | tr -d '\r'); do
    [ "$id" != "None" ] || continue
    (pa apigatewayv2 delete-api --api-id "$id" > /dev/null 2>&1 || true) &
  done
  for id in $(pa cognito-idp list-user-pools --max-results 60 --query "UserPools[?Name=='${CP_POOL}'].Id" --output text 2> /dev/null | tr -d '\r'); do
    [ "$id" != "None" ] || continue
    (pa cognito-idp delete-user-pool --user-pool-id "$id" > /dev/null 2>&1 || true) &
  done
  wait
  # the role only after the functions that use it
  pa iam delete-role --role-name "$CP_ROLE" > /dev/null 2>&1 || true
  # local Docker: only the tags this probe created (the build cache stays, so the next build is quick)
  if p_have docker; then
    [ -z "$CP_ECR_TAG" ] || docker rmi "$CP_ECR_TAG" > /dev/null 2>&1 || true
    docker rmi "$CP_LOCAL_TAG" > /dev/null 2>&1 || true
  fi
}

cp_exit() {
  cp_cleanup
  rm -rf "${PROBE_TMP:?}"
}

# cp_make_role: creates the Lambda role (an existing one is reused); 1 on failure, CP_NOTE set
cp_make_role() {
  local out
  CP_NOTE=""
  if out="$(pa iam create-role --role-name "$CP_ROLE" --assume-role-policy-document "$CP_ASSUME" --query Role.Arn --output text 2>&1)"; then
    CP_ROLE_ARN="$(printf '%s' "$out" | tr -d '\r')"
  else
    CP_ROLE_ARN="arn:aws:iam::$(p_account):role/${CP_ROLE}"
    [ "$(p_errcode "$out")" = "EntityAlreadyExists" ] || {
      CP_NOTE="create-role failed: $(p_errcode "$out")"
      return 1
    }
  fi
}

# cp_zip <zip> <js file>: a zip with this one file (no zip tool needed: a tiny Go program, Go is a required tool)
cp_zip() {
  local zip="$1" js="$2" out
  if p_have zip; then
    (cd "$PROBE_TMP" && zip -q "$zip" "$js") > /dev/null 2>&1 && return 0
  fi
  cat > "${PROBE_TMP}/mkzip.go" << 'EOF'
package main

import (
	"archive/zip"
	"os"
)

func main() {
	out, err := os.Create(os.Args[1])
	if err != nil {
		panic(err)
	}
	zw := zip.NewWriter(out)
	b, err := os.ReadFile(os.Args[2])
	if err != nil {
		panic(err)
	}
	w, _ := zw.Create(os.Args[2])
	w.Write(b)
	zw.Close()
	out.Close()
}
EOF
  p_have go || return 1
  (cd "$PROBE_TMP" && go run mkzip.go "$zip" "$js") > /dev/null 2>&1
}

# cp_wait_active <function>: waits until the Lambda state is Active (max ~20 s); prints the last state
cp_wait_active() {
  local st="" n=0
  while [ "$n" -lt 8 ]; do
    st="$(pa lambda get-function --function-name "$1" --query Configuration.State --output text 2> /dev/null | tr -d '\r')"
    [ "$st" != "Active" ] || break
    sleep 2
    n=$((n + 1))
  done
  printf '%s' "$st"
}

# cp_image_push [pull-back]: builds our backend image (backend/Dockerfile) for the host architecture, pushes it to the
# emulated ECR and registers the manifest with ecr put-image. Return: 0 image is in the repository; 1 not tested
# (tool or build problem); 2 the registry refused it. Sets CP_NOTE (what happened), CP_IMG_URI (host:port/repo:tag),
# CP_LARCH (Lambda architecture), CP_PUSH_NOTE (what docker push did).
cp_image_push() {
  local arch plat out uri host ctx dg n=0 cfg tmo="" prc=0 have
  CP_NOTE=""
  CP_PUSH_NOTE=""
  p_have docker || { CP_NOTE="docker not installed"; return 1; }
  arch="$(docker version --format '{{.Server.Arch}}' 2> /dev/null | tr -d '\r')"
  case "$arch" in
    amd64 | x86_64) plat="linux/amd64"; CP_LARCH="x86_64" ;;
    arm64 | aarch64) plat="linux/arm64"; CP_LARCH="arm64" ;;
    *) CP_NOTE="Docker daemon not reachable or unknown architecture '${arch}'"; return 1 ;;
  esac
  if timeout --version 2> /dev/null | grep -q GNU; then tmo="timeout 80"; fi
  if ! out="$(pa ecr create-repository --repository-name "$CP_REPO" --query repository.repositoryUri --output text 2>&1)"; then
    CP_NOTE="ecr create-repository failed: $(p_errcode "$out")"
    return 2
  fi
  uri="$(printf '%s' "$out" | tr -d '\r')"
  host="${uri%%/*}"
  case "$host" in
    "127.0.0.1:"*) ;;
    *) CP_NOTE="registry host is '${host}', not 127.0.0.1 - not pushing"; return 1 ;;
  esac
  CP_ECR_TAG="${uri}:probe"
  CP_IMG_URI="$CP_ECR_TAG"
  # The default Docker config is used for the build (it holds the buildx plugin); no attestations, one plain manifest.
  ctx="$(emu_native_path "${EMU_REPO_ROOT}/backend")"
  # shellcheck disable=SC2086
  if ! BUILDX_NO_DEFAULT_ATTESTATIONS=1 $tmo docker build --platform "$plat" \
    --output "type=image,name=${CP_LOCAL_TAG},oci-mediatypes=false" "$ctx" < /dev/null > "${PROBE_TMP}/build.log" 2>&1; then
    CP_NOTE="docker build of backend/ did not finish (80 s limit, first build downloads images; run again): $(p_oneline "$(tail -n 1 "${PROBE_TMP}/build.log")")"
    return 1
  fi
  docker tag "$CP_LOCAL_TAG" "$CP_ECR_TAG" > /dev/null 2>&1 || { CP_NOTE="docker tag failed"; return 1; }
  # manifest of the image, taken from docker save (the registry does not accept a manifest PUT, see below)
  (cd "$PROBE_TMP" && docker save "$CP_LOCAL_TAG" -o api.tar) > /dev/null 2>&1 || { CP_NOTE="docker save failed"; return 1; }
  dg="$(cd "$PROBE_TMP" && tar -xOf api.tar index.json 2> /dev/null | sed -n 's/.*"digest":"sha256:\([0-9a-f]*\)".*/\1/p' | head -n 1)"
  [ -n "$dg" ] && (cd "$PROBE_TMP" && tar -xOf api.tar "blobs/sha256/${dg}" > manifest.json 2> /dev/null) || {
    CP_NOTE="could not read the image manifest from docker save"
    return 1
  }
  # temporary Docker config for the login: the user's ~/.docker/config.json stays untouched
  cfg="${PROBE_TMP}/dockercfg"
  mkdir -p "$cfg"
  echo '{}' > "${cfg}/config.json"
  if ! pa ecr get-login-password 2> /dev/null | DOCKER_CONFIG="$cfg" docker login --username AWS --password-stdin "$host" > /dev/null 2>&1; then
    CP_NOTE="docker login to ${host} failed"
    return 2
  fi
  DOCKER_CONFIG="$cfg" docker push "$CP_ECR_TAG" < /dev/null > "${PROBE_TMP}/push.log" 2>&1 || prc=$?
  if [ "$prc" -eq 0 ]; then
    CP_PUSH_NOTE="docker push completed"
  else
    CP_PUSH_NOTE="docker push: $(p_oneline "$(tail -n 1 "${PROBE_TMP}/push.log" | sed "s/^error from registry: //")")"
  fi
  have="$(pa ecr describe-images --repository-name "$CP_REPO" --image-ids imageTag=probe --query 'imageDetails[0].imageDigest' --output text 2> /dev/null | tr -d '\r')"
  case "$have" in
    sha256:*) CP_NOTE="${CP_PUSH_NOTE}; image listed"; ;;
    *)
      if ! out="$(pa ecr put-image --repository-name "$CP_REPO" --image-tag probe --image-manifest "file://${PROBE_TMP}/manifest.json" 2>&1)"; then
        CP_NOTE="${CP_PUSH_NOTE}; put-image failed: $(p_errcode "$out")"
        return 2
      fi
      CP_NOTE="${CP_PUSH_NOTE}; put-image ok"
      ;;
  esac
  if [ "${1:-}" = "pull-back" ]; then
    docker rmi "$CP_ECR_TAG" > /dev/null 2>&1 || true
    if DOCKER_CONFIG="$cfg" docker pull "$CP_ECR_TAG" < /dev/null > "${PROBE_TMP}/pull.log" 2>&1; then
      CP_NOTE="${CP_NOTE}; docker pull ok"
    else
      CP_NOTE="${CP_NOTE}; docker pull failed: $(p_oneline "$(tail -n 1 "${PROBE_TMP}/pull.log")")"
    fi
  fi
  return 0
}

# item: Lambda zip function (create, invoke, result)
probe_lambda_zip() {
  local out want="probe-$$-${RANDOM:-0}" got
  trap cp_exit EXIT
  cp_cleanup
  if ! cp_make_role; then
    probe_report "not supported" "$CP_NOTE"
    return
  fi
  cat > "${PROBE_TMP}/index.js" << 'EOF'
exports.handler = async (event) => ({ echo: event.x, product: 6 * 7 });
EOF
  if ! cp_zip "zip-fn.zip" "index.js"; then
    probe_report "not tested" "could not build a zip file (no zip tool, go run failed)"
    return
  fi
  if ! out="$(pa lambda create-function --function-name "$CP_FN_ZIP" --runtime nodejs20.x --handler index.handler \
    --role "$CP_ROLE_ARN" --zip-file "fileb://${PROBE_TMP}/zip-fn.zip" --query State --output text 2>&1)"; then
    probe_report "not supported" "create-function (zip) failed: $(p_errcode "$out")"
    return
  fi
  cp_wait_active "$CP_FN_ZIP" > /dev/null
  printf '{"x":"%s"}' "$want" > "${PROBE_TMP}/payload.json"
  if ! out="$(pa lambda invoke --function-name "$CP_FN_ZIP" --payload "fileb://${PROBE_TMP}/payload.json" "${PROBE_TMP}/out.json" 2>&1)"; then
    probe_report partial "function created, invoke failed: $(p_errcode "$out") $(p_oneline "$(printf '%s' "$out" | sed -n 's/.*: //p' | head -n 1)")"
    return
  fi
  got="$(tr -d '\r\n' < "${PROBE_TMP}/out.json" 2> /dev/null)"
  case "$got" in
    *"$want"*"42"*) probe_report works "invoke returned the handler result: ${got}" ;;
    *) probe_report partial "created and invoked (no error), but the result is not the handler's: $(p_oneline "$(printf '%s' "$got" | cut -c1-80)")" ;;
  esac
}

# item: ECR push of our backend image
probe_ecr_push() {
  local rc=0
  trap cp_exit EXIT
  cp_cleanup
  cp_image_push pull-back || rc=$?
  case "$rc" in
    0)
      case "$CP_NOTE" in
        "docker push completed"*) probe_report works "$CP_NOTE" ;;
        *) probe_report partial "$CP_NOTE" ;;
      esac
      ;;
    1) probe_report "not tested" "$CP_NOTE" ;;
    *) probe_report "not supported" "$CP_NOTE" ;;
  esac
}

# item: Lambda container image (create, invoke /health)
probe_lambda_image() {
  local rc=0 out st ev
  trap cp_exit EXIT
  cp_cleanup
  if ! cp_make_role; then
    probe_report "not supported" "$CP_NOTE"
    return
  fi
  cp_image_push || rc=$?
  case "$rc" in
    0) ;;
    1) probe_report "not tested" "$CP_NOTE"; return ;;
    *) probe_report "not supported" "image could not be stored in ECR: $CP_NOTE"; return ;;
  esac
  if ! out="$(pa lambda create-function --function-name "$CP_FN_IMG" --package-type Image --code "ImageUri=${CP_IMG_URI}" \
    --role "$CP_ROLE_ARN" --architectures "$CP_LARCH" --timeout 29 --memory-size 512 \
    --environment "Variables={TABLE_NAME=${TABLE_NAME:-probe-table},IMAGE_BUCKET=${IMAGE_BUCKET:-probe-bucket}}" \
    --query State --output text 2>&1)"; then
    probe_report "not supported" "create-function (Image) failed: $(p_errcode "$out") $(p_oneline "$(printf '%s' "$out" | sed -n 's/.*: //p' | head -n 1)")"
    return
  fi
  st="$(cp_wait_active "$CP_FN_IMG")"
  cat > "${PROBE_TMP}/ev.json" << 'EOF'
{"version":"2.0","routeKey":"GET /health","rawPath":"/health","rawQueryString":"","headers":{"host":"probe"},"requestContext":{"http":{"method":"GET","path":"/health","protocol":"HTTP/1.1","sourceIp":"127.0.0.1"},"stage":"$default"},"isBase64Encoded":false}
EOF
  if out="$(pa lambda invoke --function-name "$CP_FN_IMG" --payload "fileb://${PROBE_TMP}/ev.json" "${PROBE_TMP}/out.json" 2>&1)"; then
    ev="$(tr -d '\r\n' < "${PROBE_TMP}/out.json" 2> /dev/null)"
    case "$ev" in
      *'"status":"ok"'* | *'\"status\":\"ok\"'*) probe_report works "image Lambda answered /health: $(printf '%s' "$ev" | cut -c1-80)" ;;
      *) probe_report partial "image function ${st}, invoke returned no /health answer: $(p_oneline "$(printf '%s' "$ev" | cut -c1-80)")" ;;
    esac
  else
    probe_report partial "image function created (state ${st:-?}), invoke refused: $(p_errcode "$out") $(p_oneline "$(printf '%s' "$out" | sed -n 's/.*): //p' | head -n 1 | cut -c1-60)")"
  fi
}

# item: HTTP API -> backend image Lambda, GET /health
probe_httpapi_health() {
  local rc=0 out api ep st body
  trap cp_exit EXIT
  cp_cleanup
  if ! cp_make_role; then
    probe_report "not supported" "$CP_NOTE"
    return
  fi
  cp_image_push || rc=$?
  case "$rc" in
    0) ;;
    1) probe_report "not tested" "$CP_NOTE"; return ;;
    *) probe_report "not supported" "image could not be stored in ECR: $CP_NOTE"; return ;;
  esac
  if ! out="$(pa lambda create-function --function-name "$CP_FN_IMG" --package-type Image --code "ImageUri=${CP_IMG_URI}" \
    --role "$CP_ROLE_ARN" --architectures "$CP_LARCH" --timeout 29 --memory-size 512 \
    --environment "Variables={TABLE_NAME=${TABLE_NAME:-probe-table},IMAGE_BUCKET=${IMAGE_BUCKET:-probe-bucket}}" \
    --query FunctionArn --output text 2>&1)"; then
    probe_report "not supported" "create-function (Image) failed: $(p_errcode "$out")"
    return
  fi
  fn_arn="$(printf '%s' "$out" | tr -d '\r')"
  cp_wait_active "$CP_FN_IMG" > /dev/null
  # quick create: $default route, Lambda proxy integration (payload 2.0) and stage in one call
  if ! out="$(pa apigatewayv2 create-api --name "$CP_API" --protocol-type HTTP --target "$fn_arn" --query '[ApiId,ApiEndpoint]' --output text 2>&1)"; then
    probe_report "not supported" "create-api failed: $(p_errcode "$out")"
    return
  fi
  api="$(printf '%s' "$out" | tr -d '\r' | cut -f1)"
  ep="$(printf '%s' "$out" | tr -d '\r' | cut -f2)"
  pa lambda add-permission --function-name "$CP_FN_IMG" --statement-id probe-apigw --action lambda:InvokeFunction \
    --principal apigateway.amazonaws.com --source-arn "arn:aws:execute-api:${AWS_REGION}:$(p_account):${api}/*/*" > /dev/null 2>&1 || true
  st="$(pcurl -sS -o "${PROBE_TMP}/body" -w '%{http_code}' "${ep}/health" 2> "${PROBE_TMP}/err")" || st="curl-error"
  body="$(tr -d '\r\n' < "${PROBE_TMP}/body" 2> /dev/null | cut -c1-70)"
  case "$st:$body" in
    200:*'"status":"ok"'*) probe_report works "GET ${ep}/health -> 200 ${body}" ;;
    curl-error:*) probe_report partial "API created, but GET /health failed: $(p_oneline "$(cat "${PROBE_TMP}/err" 2> /dev/null)")" ;;
    *) probe_report "not supported" "API created, GET /health -> HTTP ${st} ${body}" ;;
  esac
}

# cp_token: sets CP_TOKEN (an id token of a fresh user), CP_POOL_ID, CP_CLIENT_ID, CP_SUB; returns 1 and sets CP_NOTE on failure
cp_token() {
  local out
  CP_NOTE=""
  CP_TOKEN=""
  if ! out="$(pa cognito-idp create-user-pool --pool-name "$CP_POOL" --query UserPool.Id --output text 2>&1 | tr -d '\r')" \
    || [ "${out#*_}" = "$out" ]; then
    CP_NOTE="create-user-pool failed: $(p_errcode "$out")"
    return 1
  fi
  CP_POOL_ID="$out"
  out="$(pa cognito-idp create-user-pool-client --user-pool-id "$CP_POOL_ID" --client-name probe-client \
    --explicit-auth-flows ALLOW_ADMIN_USER_PASSWORD_AUTH ALLOW_REFRESH_TOKEN_AUTH --query UserPoolClient.ClientId --output text 2>&1 | tr -d '\r')"
  case "$out" in "" | *" "*) CP_NOTE="create-user-pool-client failed: $(p_errcode "$out")"; return 1 ;; esac
  CP_CLIENT_ID="$out"
  pa cognito-idp admin-create-user --user-pool-id "$CP_POOL_ID" --username "$CP_USER" --message-action SUPPRESS > /dev/null 2>&1 || { CP_NOTE="admin-create-user failed"; return 1; }
  pa cognito-idp admin-set-user-password --user-pool-id "$CP_POOL_ID" --username "$CP_USER" --password "$CP_PASSWORD" --permanent > /dev/null 2>&1 || { CP_NOTE="admin-set-user-password failed"; return 1; }
  if ! out="$(pa cognito-idp admin-initiate-auth --user-pool-id "$CP_POOL_ID" --client-id "$CP_CLIENT_ID" --auth-flow ADMIN_USER_PASSWORD_AUTH \
    --auth-parameters "USERNAME=${CP_USER},PASSWORD=${CP_PASSWORD}" --query AuthenticationResult.IdToken --output text 2>&1)"; then
    CP_NOTE="sign-in failed: $(p_errcode "$out")"
    return 1
  fi
  CP_TOKEN="$(printf '%s' "$out" | tr -d '\r\n')"
  case "$CP_TOKEN" in *.*.*) ;; *) CP_NOTE="no token in the sign-in answer"; CP_TOKEN=""; return 1 ;; esac
  CP_SUB="$(p_b64url_decode "$(printf '%s' "$CP_TOKEN" | cut -d. -f2)" 2> /dev/null | sed -n 's/.*"sub" *: *"\([^"]*\)".*/\1/p' | head -n 1)"
  CP_ISS="$(p_b64url_decode "$(printf '%s' "$CP_TOKEN" | cut -d. -f2)" 2> /dev/null | sed -n 's/.*"iss" *: *"\([^"]*\)".*/\1/p' | head -n 1)"
  return 0
}

# item: HTTP API JWT authorizer (valid, missing, manipulated token)
probe_httpapi_jwt() {
  local out api ep auth fn_arn s_ok s_none s_bad sig head ch bad body_ok
  trap cp_exit EXIT
  cp_cleanup
  if ! cp_make_role; then
    probe_report "not supported" "$CP_NOTE"
    return
  fi
  cat > "${PROBE_TMP}/index.js" << 'EOF'
exports.handler = async (event) => {
  const jwt = ((event.requestContext || {}).authorizer || {}).jwt || {};
  const claims = jwt.claims || {};
  return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ sub: claims.sub || null, path: event.rawPath }) };
};
EOF
  if ! cp_zip "jwt-fn.zip" "index.js"; then
    probe_report "not tested" "could not build a zip file (no zip tool, go run failed)"
    return
  fi
  if ! cp_token; then
    probe_report "not tested" "no token to test with: ${CP_NOTE}"
    return
  fi
  if ! fn_arn="$(pa lambda create-function --function-name "$CP_FN_ZIP" --runtime nodejs20.x --handler index.handler \
    --role "$CP_ROLE_ARN" --zip-file "fileb://${PROBE_TMP}/jwt-fn.zip" --query FunctionArn --output text 2>&1 | tr -d '\r')" \
    || [ "${fn_arn%% *}" != "$fn_arn" ]; then
    probe_report "not tested" "backend function for the API not created: $(p_errcode "$fn_arn")"
    return
  fi
  cp_wait_active "$CP_FN_ZIP" > /dev/null
  if ! out="$(pa apigatewayv2 create-api --name "$CP_API" --protocol-type HTTP --query '[ApiId,ApiEndpoint]' --output text 2>&1)"; then
    probe_report "not supported" "create-api failed: $(p_errcode "$out")"
    return
  fi
  api="$(printf '%s' "$out" | tr -d '\r' | cut -f1)"
  ep="$(printf '%s' "$out" | tr -d '\r' | cut -f2)"
  # the issuer is the emulator's own (https://127.0.0.1:<port>/<pool>), as in the token
  if ! auth="$(pa apigatewayv2 create-authorizer --api-id "$api" --authorizer-type JWT --name probe-auth \
    --identity-source '$request.header.Authorization' --jwt-configuration "Audience=${CP_CLIENT_ID},Issuer=${CP_ISS}" \
    --query AuthorizerId --output text 2>&1 | tr -d '\r')" || [ "${auth%% *}" != "$auth" ]; then
    probe_report "not supported" "create-authorizer (JWT) failed: $(p_errcode "$auth")"
    return
  fi
  integ="$(pa apigatewayv2 create-integration --api-id "$api" --integration-type AWS_PROXY --integration-uri "$fn_arn" \
    --payload-format-version 2.0 --query IntegrationId --output text 2>&1 | tr -d '\r')"
  case "$integ" in "" | *" "*) probe_report partial "API and authorizer created, create-integration failed: $(p_errcode "$integ")"; return ;; esac
  if ! out="$(pa apigatewayv2 create-route --api-id "$api" --route-key 'GET /whoami' --target "integrations/${integ}" \
    --authorization-type JWT --authorizer-id "$auth" 2>&1)"; then
    probe_report partial "API, authorizer and integration created, create-route failed: $(p_errcode "$out")"
    return
  fi
  pa apigatewayv2 create-stage --api-id "$api" --stage-name '$default' --auto-deploy > /dev/null 2>&1 || true
  pa lambda add-permission --function-name "$CP_FN_ZIP" --statement-id probe-apigw --action lambda:InvokeFunction \
    --principal apigateway.amazonaws.com --source-arn "arn:aws:execute-api:${AWS_REGION}:$(p_account):${api}/*/*" > /dev/null 2>&1 || true

  s_none="$(pcurl -sS -o "${PROBE_TMP}/b_none" -w '%{http_code}' "${ep}/whoami" 2> /dev/null)" || s_none="curl-error"
  s_ok="$(pcurl -sS -o "${PROBE_TMP}/b_ok" -w '%{http_code}' -H "Authorization: Bearer ${CP_TOKEN}" "${ep}/whoami" 2> /dev/null)" || s_ok="curl-error"
  # manipulated token: one character of the signature is changed
  head="${CP_TOKEN%.*}"
  sig="${CP_TOKEN##*.}"
  ch="${sig:10:1}"
  if [ "$ch" = "A" ]; then ch="B"; else ch="A"; fi
  bad="${head}.${sig:0:10}${ch}${sig:11}"
  s_bad="$(pcurl -sS -o "${PROBE_TMP}/b_bad" -w '%{http_code}' -H "Authorization: Bearer ${bad}" "${ep}/whoami" 2> /dev/null)" || s_bad="curl-error"
  body_ok="$(tr -d '\r\n' < "${PROBE_TMP}/b_ok" 2> /dev/null)"
  case "$body_ok" in
    *"\"sub\":\"${CP_SUB}\""*) body_ok="sub claim reached the function" ;;
    *) body_ok="body: $(printf '%s' "$body_ok" | cut -c1-40)" ;;
  esac
  if [ "$s_ok" = "200" ] && [ "$s_none" = "401" ] && [ "$s_bad" = "401" ] && [ "$body_ok" = "sub claim reached the function" ]; then
    probe_report works "valid token -> 200 (${body_ok}); no token -> ${s_none}; manipulated token -> ${s_bad}"
  else
    probe_report partial "valid -> ${s_ok} (${body_ok}); no token -> ${s_none}; manipulated -> ${s_bad}; expected 200, 401, 401"
  fi
}
