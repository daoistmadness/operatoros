.PHONY: e2e-smoke e2e-critical e2e-readiness e2e-release e2e-full e2e-clean e2e-validate fresh-db-parity test-fast test-pr test-release test-scope dev-db-path dev-db-status dev-db-reset dev-db-migrate dev-db-candidates dev-db-adopt dev-sessions-status

test-scope:
	@bun scripts/test-scope.ts

test-fast:
	@bash scripts/test-tier.sh fast

test-pr:
	@bash scripts/test-tier.sh pr

test-release:
	@bash scripts/test-tier.sh release

fresh-db-parity:
	@bash scripts/fresh-db-parity.sh

e2e-smoke:
	@bash e2e/run-smoke.sh

e2e-readiness:
	@bash e2e/run-readiness.sh

e2e-critical:
	@bash e2e/run-readiness.sh
	@OPERATOROS_E2E_GREP='@critical' bash e2e/run-smoke.sh

e2e-release:
	@OPERATOROS_E2E_GREP='@release' bash e2e/run-smoke.sh

e2e-full:
	@bash e2e/run-full.sh

e2e-clean:
	@bash e2e/clean.sh

e2e-validate:
	@bash e2e/run-smoke.sh --validate
	@bash e2e/run-readiness.sh --validate
	@bash e2e/run-full.sh --validate

dev-db-path:
	@bun packages/db/src/data-dir-cli.ts --repo "$(CURDIR)" --format database

dev-db-status:
	@DATA_DIR="$$(bun packages/db/src/data-dir-cli.ts --repo "$(CURDIR)" --format data-dir)" && SOURCE_SCHEMA="$$(bun packages/db/src/schema-version-cli.ts --format current)" && bun packages/db/src/dev-db-cli.ts status --repo "$(CURDIR)" --data-dir "$$DATA_DIR" --expected-schema "$$SOURCE_SCHEMA"

dev-sessions-status:
	@bun scripts/operatoros-dev-runtime.ts status --runtime "$(CURDIR)/.runtime/operatoros-dev" --repo "$(CURDIR)"

dev-db-reset:
	@bun scripts/operatoros-dev-runtime.ts require-no-active-session --runtime "$(CURDIR)/.runtime/operatoros-dev" --repo "$(CURDIR)"
	@DATA_DIR="$$(bun packages/db/src/data-dir-cli.ts --repo "$(CURDIR)" --format data-dir)" && SOURCE_SCHEMA="$$(bun packages/db/src/schema-version-cli.ts --format current)" && bun packages/db/src/dev-db-cli.ts reset --repo "$(CURDIR)" --data-dir "$$DATA_DIR" --expected-schema "$$SOURCE_SCHEMA" --confirm "$(CONFIRM)"

dev-db-migrate:
	@test "$(CONFIRM)" = "MIGRATE" || (echo "CONFIRM=MIGRATE is required" >&2; exit 2)
	@test "$(BACKUP_VERIFIED)" = "YES" || (echo "BACKUP_VERIFIED=YES is required after encrypted backup restore validation" >&2; exit 2)
	@bun scripts/operatoros-dev-runtime.ts require-no-active-session --runtime "$(CURDIR)/.runtime/operatoros-dev" --repo "$(CURDIR)"
	@development_data_dir="$$(bun packages/db/src/data-dir-cli.ts --repo "$(CURDIR)" --format data-dir)" && source_schema="$$(bun packages/db/src/schema-version-cli.ts --format current)" && bun packages/db/src/dev-db-cli.ts migrate --repo "$(CURDIR)" --data-dir "$$development_data_dir" --expected-schema "$$source_schema" --confirm "$(CONFIRM)" --backup-verified "$(BACKUP_VERIFIED)"

dev-db-candidates:
	@DATA_DIR="$$(bun packages/db/src/data-dir-cli.ts --repo "$(CURDIR)" --format data-dir)" && SOURCE_SCHEMA="$$(bun packages/db/src/schema-version-cli.ts --format current)" && bun packages/db/src/dev-db-cli.ts candidates --repo "$(CURDIR)" --runtime "$(CURDIR)/.runtime/operatoros-dev" --data-dir "$$DATA_DIR" --expected-schema "$$SOURCE_SCHEMA"

dev-db-adopt:
	@test -n "$(SESSION)" || (echo "SESSION is required" >&2; exit 2)
	@DATA_DIR="$$(bun packages/db/src/data-dir-cli.ts --repo "$(CURDIR)" --format data-dir)" && SOURCE_SCHEMA="$$(bun packages/db/src/schema-version-cli.ts --format current)" && bun packages/db/src/dev-db-cli.ts adopt --repo "$(CURDIR)" --runtime "$(CURDIR)/.runtime/operatoros-dev" --session "$(SESSION)" --data-dir "$$DATA_DIR" --expected-schema "$$SOURCE_SCHEMA"
