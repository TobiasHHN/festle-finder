#!/usr/bin/env bash
# Self-test of helpers.sh and the stubs.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/helpers.sh"
setup_stubs

# default response: exit 0, empty stdout
out="$(aws s3 ls)"
assert_eq "" "$out" "default stdout"
assert_log_contains "aws s3 ls"

# matched response; first match wins
stub_respond aws "sts get-caller-identity" 0 "123456789012"
stub_respond aws "sts" 5 "second"
out="$(aws sts get-caller-identity --query Account --output text)"
assert_eq "123456789012" "$out" "matched stdout"
assert_exit 5 aws sts other

# non-zero exit from a canned response
stub_respond docker "info" 1 ""
assert_exit 1 docker info

# log order and negatives
terraform init -reconfigure
terraform apply -auto-approve
assert_log_order "aws s3 ls" "terraform init" "terraform apply"
assert_log_not_contains "docker push"
assert_log_contains "terraform apply -auto-approve"

# order assertion must fail when reversed (run in subshell)
if (assert_log_order "terraform apply" "terraform init") 2> /dev/null; then
  echo "assert_log_order should have failed" >&2
  exit 1
fi

# npx env lines, stdin drain
EXPO_PUBLIC_API_URL=https://x NODE_ENV=production npx expo export
assert_log_order "npx expo export" "ENV EXPO_PUBLIC_API_URL=https://x" "ENV NODE_ENV=production"
echo secret | docker login --password-stdin
assert_log_contains "docker login --password-stdin"

# assert_exit captures output
assert_exit 0 echo hello
assert_eq "hello" "$LAST_OUTPUT"
assert_contains "$LAST_OUTPUT" "ell"
assert_not_contains "$LAST_OUTPUT" "xyz"
assert_exit 3 bash -c 'exit 3'

# hide_cmd: neither stub nor a real binary is found; others stay
command -v docker > /dev/null || { echo "docker stub should be visible" >&2; exit 1; }
hide_cmd docker
hide_cmd git
if command -v docker > /dev/null 2>&1; then echo "docker should be hidden" >&2; exit 1; fi
if command -v git > /dev/null 2>&1; then echo "git should be hidden" >&2; exit 1; fi
command -v terraform > /dev/null || { echo "terraform should remain" >&2; exit 1; }
command -v jq > /dev/null || { echo "real jq should remain" >&2; exit 1; }
echo "harness ok"
