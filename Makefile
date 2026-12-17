# Deploy entry points (feature 011). All logic lives in scripts/deploy/*.sh; Make only dispatches.
# GNU Make 3.81 compatible. STAGE is not validated here: the scripts do that (validate_stage).
# Command-line variables (make deploy STAGE=prod CONFIRM=prod) are exported explicitly so the
# scripts see them; plain environment variables (CONFIRM=prod make deploy ...) work as well.
.PHONY: help check plan deploy deploy-infra deploy-backend deploy-frontend test-scripts emulator-up emulator-down emulator-test emulator-probe local-up local-test

export OWNER ALERT_EMAIL ENABLE_ALARMS SKIP_CHECKS CONFIRM STAGE

# Windows (PowerShell/cmd): a bare `bash` resolves to System32\bash.exe (WSL) and awk is not on PATH.
# So there, run the scripts with Git for Windows' bash, derived from `git --exec-path` (<root>/<x>/libexec/git-core).
# Inside an MSYS shell (Git Bash, MSYSTEM set) and on macOS/Linux plain `bash` is used and git is not called.
# (cmd would expand the % of a printf format, so help pads with substr instead.)
# BASH_CMD is not BASH on purpose: that name is inherited from the environment.
BASH_CMD := bash
HELP_RUN := awk 'BEGIN {FS = ":.*\#\# "} /^[a-zA-Z0-9_-]+:.*\#\# / {printf "  %-18s %s\n", $$1, $$2}' $(MAKEFILE_LIST)
ifeq ($(OS),Windows_NT)
space := $(subst ,, )
ifndef MSYSTEM
GIT_EXEC := $(shell git --exec-path)
ifneq ($(GIT_EXEC),)
GIT_BASH := $(GIT_EXEC)/../../../bin/bash.exe
ifneq ($(wildcard $(subst $(space),\ ,$(GIT_BASH))),)
BASH_CMD := "$(GIT_BASH)"
HELP_RUN := $(BASH_CMD) -c "awk -F ':.*\#\# ' -v l='  ' -v p='                   ' '/^[a-zA-Z0-9_-]+:.*\#\# /{print l substr($$1 p,1,19) $$2}' $(MAKEFILE_LIST)"
# make runs recipes through sh (echo $$ prints a pid; cmd would print $$, e.g. Git\bin on PATH): the double-quoted program is expanded by sh too, so escape the $
ifeq ($(findstring $$,$(shell echo $$$$)),)
HELP_RUN := $(subst $$,\$$,$(HELP_RUN))
endif
endif
endif
endif
endif

help: ## List available targets
	@$(HELP_RUN)

check: ## Run the quality gates (gofmt, vet, tests, typecheck, terraform fmt/validate)
	@$(BASH_CMD) scripts/deploy/check.sh

plan: ## Validate and plan the infra (STAGE=dev-<name>|prod)
	@$(BASH_CMD) scripts/deploy/plan.sh "$(STAGE)"

deploy: ## Full deploy: gates, image, infra, web (STAGE=dev-<name>|prod)
	@$(BASH_CMD) scripts/deploy/deploy.sh "$(STAGE)"

deploy-infra: ## Apply the infra only, keep the deployed image (STAGE=...)
	@$(BASH_CMD) scripts/deploy/infra.sh "$(STAGE)"

deploy-backend: ## Build/push the image and apply it (STAGE=...)
	@$(BASH_CMD) scripts/deploy/backend.sh "$(STAGE)"

deploy-frontend: ## Build the web app, upload to S3, invalidate CloudFront (STAGE=...)
	@$(BASH_CMD) scripts/deploy/frontend.sh "$(STAGE)"

test-scripts: ## Run the offline tests for the deploy scripts
	@$(BASH_CMD) scripts/tests/run.sh

# Local AWS Emulator (feature 017). EMULATOR_PORT (default 9297) is exported like the variables above.
export EMULATOR_PORT

emulator-up: ## Start the local AWS Emulator and create table, pools, bucket (EMULATOR_PORT=9297)
	@$(BASH_CMD) scripts/emulator/up.sh

emulator-down: ## Remove the emulator container and .emulator/
	@$(BASH_CMD) scripts/emulator/down.sh

emulator-test: ## Run the Go integration tests against the running emulator
	@$(BASH_CMD) scripts/emulator/test.sh

emulator-probe: ## Check which AWS services of our architecture the emulator supports
	@$(BASH_CMD) scripts/emulator/probe.sh

# Local app on the emulator (feature 018). LOCAL_PROXY_PORT (8082) and LOCAL_API_PORT (8083) are exported as well.
export LOCAL_PROXY_PORT LOCAL_API_PORT

local-up: ## Start emulator, API, proxy and Expo web with test logins; Ctrl+C stops
	@$(BASH_CMD) scripts/local/up.sh

local-test: ## Run the end-to-end checks against the running local app
	@$(BASH_CMD) scripts/local/test.sh
