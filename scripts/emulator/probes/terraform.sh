#!/usr/bin/env bash
# Probe: terraform apply of the full root infra/ against the emulator, with LOCAL state in a temporary copy.
# Contract: see the header of scripts/emulator/probe.sh. Definitions only.
#
# Safety: the copy lives in PROBE_TMP, has no S3 backend, its own local state and a provider block that sets a loopback
# endpoint for EVERY service the configuration uses (checked before the first apply) and allows only account
# 000000000000. The stage is dev-probe (names partyfinder-dev-probe-*), so the resources of `make emulator-up`
# (partyfinder-dev-emulator-*) and .emulator/tf-* stay untouched. Variables used by cleanups are global on purpose.

TFP_STAGE="dev-probe"
TFP_PREFIX="partyfinder-dev-probe"

# tfp_sweep: removes leftovers of the probe stage by CLI (after a failed destroy, or of an earlier run), in parallel.
tfp_sweep() {
  local n id dom
  (
    for n in $(pa s3api list-buckets --query "Buckets[?starts_with(Name,'${TFP_PREFIX}-')].Name" --output text 2> /dev/null | tr -d '\r'); do
      [ "$n" != "None" ] || continue
      pa s3 rm "s3://${n}" --recursive > /dev/null 2>&1 || true
      pa s3api delete-bucket --bucket "$n" > /dev/null 2>&1 || true
    done
  ) &
  (
    for id in $(pa cognito-idp list-user-pools --max-results 60 --query "UserPools[?starts_with(Name,'${TFP_PREFIX}-')].Id" --output text 2> /dev/null | tr -d '\r'); do
      [ "$id" != "None" ] || continue
      dom="$(pa cognito-idp describe-user-pool --user-pool-id "$id" --query UserPool.Domain --output text 2> /dev/null | tr -d '\r')"
      case "$dom" in "" | None | null) ;; *) pa cognito-idp delete-user-pool-domain --user-pool-id "$id" --domain "$dom" > /dev/null 2>&1 || true ;; esac
      pa cognito-idp delete-user-pool --user-pool-id "$id" > /dev/null 2>&1 || true
    done
  ) &
  (
    for n in $(pa dynamodb list-tables --query "TableNames[?starts_with(@,'${TFP_PREFIX}-')]" --output text 2> /dev/null | tr -d '\r'); do
      [ "$n" != "None" ] || continue
      pa dynamodb delete-table --table-name "$n" > /dev/null 2>&1 || true
    done
  ) &
  (
    for n in $(pa ecr describe-repositories --query "repositories[?starts_with(repositoryName,'${TFP_PREFIX}-')].repositoryName" --output text 2> /dev/null | tr -d '\r'); do
      [ "$n" != "None" ] || continue
      pa ecr delete-repository --repository-name "$n" --force > /dev/null 2>&1 || true
    done
  ) &
  (
    for id in $(pa cloudfront list-origin-access-controls --query "OriginAccessControlList.Items[?starts_with(Name,'${TFP_PREFIX}-')].Id" --output text 2> /dev/null | tr -d '\r'); do
      [ "$id" != "None" ] || continue
      pa cloudfront delete-origin-access-control --id "$id" --if-match "$(pa cloudfront get-origin-access-control --id "$id" --query ETag --output text 2> /dev/null | tr -d '\r')" > /dev/null 2>&1 || true
    done
  ) &
  wait
}

# tfp_leftovers: prints what of the probe stage still exists (empty = clean). Same lists as the sweep, read only.
tfp_leftovers() {
  local out=""
  out="${out}$(pa s3api list-buckets --query "Buckets[?starts_with(Name,'${TFP_PREFIX}-')].Name" --output text 2> /dev/null | tr -d '\r' | sed 's/^None$//')"
  out="${out}$(pa cognito-idp list-user-pools --max-results 60 --query "UserPools[?starts_with(Name,'${TFP_PREFIX}-')].Name" --output text 2> /dev/null | tr -d '\r' | sed 's/^None$//')"
  out="${out}$(pa dynamodb list-tables --query "TableNames[?starts_with(@,'${TFP_PREFIX}-')]" --output text 2> /dev/null | tr -d '\r' | sed 's/^None$//')"
  out="${out}$(pa ecr describe-repositories --query "repositories[?starts_with(repositoryName,'${TFP_PREFIX}-')].repositoryName" --output text 2> /dev/null | tr -d '\r' | sed 's/^None$//')"
  printf '%s' "$out"
}

tfp_exit() {
  tfp_sweep
  rm -rf "${PROBE_TMP:?}"
}

# tfp_check_copy <dir>: refuses to continue (return 1, TFP_NOTE set) unless the copy cannot reach a real account.
tfp_check_copy() {
  local dir="$1" fam allowed=" apigatewayv2 caller cloudfront cloudwatch cognito dynamodb ecr iam lambda region s3 sns " src
  TFP_NOTE=""
  if grep -rEq '^[[:space:]]*backend[[:space:]]+"' "$dir" --include='*.tf'; then
    TFP_NOTE="the copy still has a backend block - not applying"
    return 1
  fi
  if [ "$(grep -rhE '^[[:space:]]*provider[[:space:]]+"' "$dir" --include='*.tf' | wc -l | tr -d ' ')" != "1" ]; then
    TFP_NOTE="expected exactly one provider block in the copy - not applying"
    return 1
  fi
  if grep -rE '^[[:space:]]*(assume_role|access_key|secret_key|token|profile)[[:space:]]*(=|\{)' "$dir/providers.tf" > /dev/null 2>&1; then
    TFP_NOTE="provider block sets credentials or a profile - not applying"
    return 1
  fi
  for src in $(grep -rhE '^[[:space:]]*source[[:space:]]*=[[:space:]]*"' "$dir" --include='*.tf' | sed 's/.*"\(.*\)".*/\1/' | tr -d '\r'); do
    case "$src" in ./modules/* | hashicorp/aws | '${path.module}/'*) ;; *) TFP_NOTE="module or provider source '${src}' is not local - not applying"; return 1 ;; esac
  done
  for fam in $(grep -rhoE '^(resource|data)[[:space:]]+"aws_[a-z0-9]+' "$dir" --include='*.tf' | sed 's/.*"aws_//' | sort -u); do
    case "$allowed" in
      *" ${fam} "*) ;;
      *) TFP_NOTE="resource family aws_${fam}_* has no loopback endpoint in the probe - not applying"; return 1 ;;
    esac
  done
  # endpoint lines of the provider block: all loopback, one per service used
  for fam in apigatewayv2 cloudfront cloudwatch cloudwatchlogs cognitoidp dynamodb ecr iam lambda s3 s3control sns sts; do
    grep -Eq "^[[:space:]]+${fam}[[:space:]]+=[[:space:]]+local\\.endpoint\$" "$dir/providers.tf" || { TFP_NOTE="provider has no loopback endpoint for ${fam}"; return 1; }
  done
  grep -Eq "^[[:space:]]+endpoint[[:space:]]+=[[:space:]]+\"https://127\\.0\\.0\\.1:${EMULATOR_PORT}\"\$" "$dir/providers.tf" || { TFP_NOTE="provider endpoint is not https://127.0.0.1:<port>"; return 1; }
  grep -Eq 'allowed_account_ids[[:space:]]+=[[:space:]]+\["000000000000"\]' "$dir/providers.tf" || { TFP_NOTE="provider does not restrict the account"; return 1; }
  return 0
}

# item: Terraform apply of the full root infra/ (local state)
probe_terraform_apply() {
  local src dir plug out rc=0 drc=0 swept="" created failed notreached total types first lookup destroy_note left tmo=""
  trap tfp_exit EXIT
  tfp_sweep
  p_have terraform || {
    probe_report "not tested" "terraform is not installed"
    return
  }
  src="${EMU_REPO_ROOT}/infra"
  dir="${PROBE_TMP}/infra"
  plug="$(emu_native_path "${EMU_DIR}/tf-data/providers")"
  if [ ! -d "$plug" ]; then
    probe_report "not tested" "no provider copy in .emulator/tf-data/providers (run make emulator-up first); not downloading ~700 MB"
    return
  fi
  if timeout --version 2> /dev/null | grep -q GNU; then tmo="timeout"; fi

  # temporary copy of the root: *.tf and modules/, without backend.tf, state, .terraform, tfvars, bootstrap, emulator, tests
  mkdir -p "$dir"
  cp "$src"/*.tf "$dir"/ 2> /dev/null
  rm -f "${dir}/backend.tf"
  cp -r "${src}/modules" "${dir}/modules"
  find "$dir" \( -name '.terraform' -o -name '*.tfstate*' -o -name '*.tfvars' -o -name '.terraform.lock.hcl' \) -prune -exec rm -rf {} + 2> /dev/null
  # providers.tf: same locals as the real one, plus the restrictions of infra/emulator
  cat > "${dir}/providers.tf" << EOF
locals {
  name_prefix = "partyfinder-\${var.stage}"
  tags = {
    project = "partyfinder"
    stage   = var.stage
    owner   = var.owner
  }
  endpoint = "https://127.0.0.1:${EMULATOR_PORT}"
}

provider "aws" {
  region              = var.region
  allowed_account_ids = ["000000000000"]
  s3_use_path_style   = true

  endpoints {
    apigatewayv2   = local.endpoint
    cloudfront     = local.endpoint
    cloudwatch     = local.endpoint
    cloudwatchlogs = local.endpoint
    cognitoidp     = local.endpoint
    dynamodb       = local.endpoint
    ecr            = local.endpoint
    iam            = local.endpoint
    lambda         = local.endpoint
    s3             = local.endpoint
    s3control      = local.endpoint
    sns            = local.endpoint
    sts            = local.endpoint
  }

  default_tags {
    tags = local.tags
  }
}
EOF
  if ! tfp_check_copy "$dir"; then
    probe_report "not tested" "$TFP_NOTE"
    return
  fi
  # The emulator credentials, CA and AWS_ENDPOINT_URL come from emu_env (the guard ran in the parent).
  export TF_DATA_DIR="${PROBE_TMP}/tfdata" TF_IN_AUTOMATION=1 TF_INPUT=0
  tfv=(-var "stage=${TFP_STAGE}" -var "owner=probe")
  if ! out="$(cd "$dir" && ${tmo:+$tmo 60} terraform init -input=false -no-color -backend=false -plugin-dir="${plug}" 2>&1 < /dev/null)"; then
    probe_report "not supported" "terraform init failed: $(p_oneline "$(printf '%s' "$out" | tr -d '\r' | grep -i 'error' | head -n 1 | cut -c1-90)")"
    return
  fi
  (cd "$dir" && ${tmo:+$tmo 75} terraform apply -auto-approve -input=false -no-color -lock=false "${tfv[@]}" < /dev/null > "${PROBE_TMP}/apply.log" 2>&1) || rc=$?
  tr -d '\r' < "${PROBE_TMP}/apply.log" > "${PROBE_TMP}/apply.txt"
  created="$(grep -c 'Creation complete after' "${PROBE_TMP}/apply.txt" || true)"
  failed="$(awk '/^Warning:/ { e = 0 } /^Error:/ { e = 1 } /^[[:space:]]+with [a-z]/ { if (e) print; e = 0 }' "${PROBE_TMP}/apply.txt" | sed 's/^[[:space:]]*with //; s/,$//' | sort -u)"
  types="$(printf '%s\n' "$failed" | sed 's/^.*\.\(aws_[a-z0-9_]*\)\..*/\1/; s/^\(aws_[a-z0-9_]*\)\..*/\1/' | grep . | sort | uniq -c | sed 's/^ *\([0-9]*\) \(.*\)/\2 x\1/' | tr '\n' ' ')"
  failed="$(printf '%s\n' "$failed" | grep -c . || true)"
  lookup="$(sed -n 's/.*lookup \([^ ]*\): no such host.*/\1/p' "${PROBE_TMP}/apply.txt" | head -n 1)"
  first="$(grep -m1 '^Error: ' "${PROBE_TMP}/apply.txt" | cut -c8-70)"
  # resources that were not reached because they depend on a failed one: what a plan still wants to create
  notreached="$(cd "$dir" && ${tmo:+$tmo 40} terraform plan -refresh=false -input=false -no-color -lock=false "${tfv[@]}" < /dev/null 2> /dev/null | tr -d '\r' | grep -c '^  # .* will be created' || true)"
  total=$((created + failed + notreached))
  # destroy only this temporary stack: its own state, no refresh (a refresh would hit the same S3 Control gap)
  (cd "$dir" && ${tmo:+$tmo 60} terraform destroy -refresh=false -auto-approve -input=false -no-color -lock=false "${tfv[@]}" < /dev/null > "${PROBE_TMP}/destroy.log" 2>&1) || drc=$?
  left="$(tfp_leftovers)"
  if [ -n "$left" ]; then
    swept=1
    tfp_sweep
    left="$(tfp_leftovers)"
  fi
  if [ -z "$left" ] && [ "$drc" -eq 0 ] && [ -z "$swept" ]; then destroy_note="destroyed, none left"
  elif [ -z "$left" ]; then destroy_note="destroy exit $drc, rest removed by CLI, none left"
  else destroy_note="LEFTOVER: $(p_oneline "$left")"
  fi

  if [ "$rc" -eq 0 ] && [ "$failed" -eq 0 ]; then
    probe_report works "apply created all ${created} resources of infra/ (api and monitoring off: no image digest); ${destroy_note}"
  elif [ "$created" -gt 0 ]; then
    probe_report partial "${created}/${total} created, ${failed} failed (${types% }${lookup:+; no host ${lookup}}), ${notreached} not reached; ${destroy_note}"
  else
    probe_report "not supported" "apply created nothing (exit ${rc}): ${first}; ${destroy_note}"
  fi
}
