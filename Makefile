# Deploy entry points (feature 011). All logic lives in scripts/deploy/*.sh; Make only dispatches.
# GNU Make 3.81 compatible. STAGE is not validated here: the scripts do that (validate_stage).
# Command-line variables (make deploy STAGE=prod CONFIRM=prod) are exported explicitly so the
# scripts see them; plain environment variables (CONFIRM=prod make deploy ...) work as well.
.PHONY: help check plan deploy deploy-infra deploy-backend deploy-frontend test-scripts

export OWNER ALERT_EMAIL ENABLE_ALARMS SKIP_CHECKS CONFIRM STAGE

help: ## List available targets
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-18s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

check: ## Run the quality gates (gofmt, vet, tests, typecheck, terraform fmt/validate)
	@bash scripts/deploy/check.sh

plan: ## Validate and plan the infra (STAGE=dev-<name>|prod)
	@bash scripts/deploy/plan.sh "$(STAGE)"

deploy: ## Full deploy: gates, image, infra, web (STAGE=dev-<name>|prod)
	@bash scripts/deploy/deploy.sh "$(STAGE)"

deploy-infra: ## Apply the infra only, keep the deployed image (STAGE=...)
	@bash scripts/deploy/infra.sh "$(STAGE)"

deploy-backend: ## Build/push the image and apply it (STAGE=...)
	@bash scripts/deploy/backend.sh "$(STAGE)"

deploy-frontend: ## Build the web app, upload to S3, invalidate CloudFront (STAGE=...)
	@bash scripts/deploy/frontend.sh "$(STAGE)"

test-scripts: ## Run the offline tests for the deploy scripts
	@bash scripts/tests/run.sh
