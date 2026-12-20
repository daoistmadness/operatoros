# Commands

## Developer quick start

Use a native Linux filesystem, including under WSL. Install Git, Bash, Make,
lsof and Mise, and activate Mise in your shell. From the repository root, run
`mise install` to install the tools pinned in [mise.toml](mise.toml) and
[mise.lock](mise.lock), then run `mise run install` (or its underlying
`bun install --frozen-lockfile`) for all workspaces.
Use `./scripts/doctor` to diagnose setup problems.

This repository requires Mise 2026.12.6 or newer. CI installs the exact
2026.12.6 release and verifies its archive and binary checksums before loading
the locked toolchain.

| During development | Command | What it does |
|---|---|---|
| Start the app | `mise run dev` | Prepares the development database, builds and watches the SPA, and serves it alongside the API. Open the loopback URL printed at readiness. Press Ctrl-C in that terminal to stop the listener and watcher. |
| Get fast feedback | `mise run test:fast` | Selects local checks from changed paths. |
| Check a product change | `mise run check` | Runs lint, compiler and architecture checks, boundary checks, type checking and the aggregate tests. |
| Run just the test suites | `mise run test` | Runs Turbo workspace tests and the root script suite once. Playwright runs separately. |
| Typecheck | `mise exec -- bun run typecheck` | Runs Turbo workspace typechecks and the development launcher check. |
| Build locally | `mise run build` | Runs the Turbo build graph and generates the web workspace’s SPA assets for Elysia. Release artifact construction belongs to protected-main CI. |

Turbo owns application workspace scheduling for `typecheck`, `test`, and
`build`. Root aliases force fresh execution; `turbo:check` and affected checks
retain the task cache policy in `turbo.json`. The changed-path test tier remains
the policy authority for schema parity, generated contracts, root and CI
configuration, E2E, Docker, deployment, and other risk-sensitive selection.
Turbo's package graph does not replace that selector.

Use development data only. For concurrent stacks give each an unused loopback
`PORT` and a dedicated absolute `OPERATOROS_DATA_DIR`. Never point development
or tests at operational storage or select a database through an inherited
`DATABASE_URL`. See the [development guide](docs/guides/development.md).

### Isolated task worktrees (Worktrunk; development only)

Use one task, one branch, one Worktrunk worktree, and one GitHub PR. Worktrunk
commands below follow the official [wt list](https://worktrunk.dev/list/),
[wt switch](https://worktrunk.dev/switch/), and
[wt remove](https://worktrunk.dev/remove/) documentation. Worktrunk is a
development-workspace tool only; do not install or configure it on OPRSERVER.

Inspect, create, and resume a task worktree:

```bash
wt list
git fetch origin main
wt switch --create codex/<topic> --base origin/main
wt switch codex/<topic>
```

The Worktrunk `pre-start` hook creates a private, ignored `.env.worktree` for each
new task worktree. Approve the project's hook commands with `wt config approvals
add` after reviewing them. The generated configuration assigns a unique absolute
`OPERATOROS_DATA_DIR`, loopback application and Compose ports, temporary and
cache directories, a Compose project name, and an artifact root. It does not
copy databases, environment files, secrets, or production data. `mise.toml`
loads this configuration for managed commands; `bun run dev` initializes and
loads it directly. For an existing linked worktree, run:

```bash
mise run worktree:init
mise run worktree:doctor
```

Run `mise run worktree:doctor` before application or test execution. Worktree
isolation alone does not cover resources created outside these configured paths;
runtime or tests using Docker must use a development/test Compose definition
that honors the generated project name and uses unique resource names. The
production deployment Compose file and scripts are not development commands.
Run root Bun commands through `mise run` or `mise exec -- <command>` so resource
paths are loaded. Never use production storage.

Integrate changes only through the protected GitHub PR process. Never use
`wt merge` to integrate into a protected branch. Remove only the current task's
worktree after verifying the PR is merged, its merge commit is integrated into
remote `main`, the local branch still equals the PR head, the worktree is clean,
and no unique unmerged work remains. These checks distinguish the task PR from
any extra branch commits or local edits:

```bash
set -euo pipefail
BRANCH=codex/my-topic
PR=123
TASK_WORKTREE_PATH=/absolute/path/to/task-worktree
PR_STATE=$(gh pr view "$PR" --json state --jq .state)
test "$PR_STATE" = MERGED
gh pr view "$PR" --json state,mergedAt,headRefOid,mergeCommit
MERGE_SHA=$(gh pr view "$PR" --json mergeCommit --jq .mergeCommit.oid)
PR_HEAD=$(gh pr view "$PR" --json headRefOid --jq .headRefOid)
REMOTE_STATUS=$(gh api "repos/daoistmadness/operatoros/compare/${MERGE_SHA}...main" --jq .status)
test "$(git -C "$TASK_WORKTREE_PATH" rev-parse HEAD)" = "$PR_HEAD"
test -z "$(git -C "$TASK_WORKTREE_PATH" status --porcelain)"
test "$REMOTE_STATUS" = ahead || test "$REMOTE_STATUS" = identical
git -C "$TASK_WORKTREE_PATH" status --short --ignored
```

Stop here and inspect the output before removal. The PR must be merged, the merge
commit must be on remote `main`, the local branch must equal the PR head, and the
worktree must be clean. Preserve or confirm disposable all ignored and untracked
material; if any unique work remains or any check fails, keep the worktree and
stop. Never force-remove uncommitted or unmerged work.

After that separate review confirms the worktree is safe to remove, run:

```bash
wt remove --foreground --no-delete-branch "$BRANCH"
```

If Worktrunk refuses removal, preserve the worktree and stop.

Worktrunk does not reclaim Docker images, build caches, containers, or volumes.
Never use `docker system prune -a` or `docker compose down -v` as cleanup
shortcuts. Docker disk reclamation requires a separate scoped plan and
authorization.

### Before opening a PR

For product changes run the root check and fast tier above, then run
`mise run check:affected` for affected packages on the committed branch. Use
the [test strategy](docs/guides/testing.md) for change-specific E2E coverage. For documentation alone, run the fast tier and the Markdown
link, organization and current developer documentation checks listed below.
Push the committed change with hooks enabled. The pre-push gate
(`bun run check:pre-push`) checks the committed diff against fetched main.
[Contribution policy](CONTRIBUTING.md) and [CI checks](.github/CI.md) cover
change-specific and hosted requirements.

## Specialized commands

Use the sections below for diagnostics, individual packages, browser tests,
release and operations. For example, `bun run test:web` selects the web suite.
For a local production-mode smoke after building, see the
[development guide](docs/guides/development.md).

Mise lists all tasks with `mise tasks`. Internally its fast tier invokes Make,
affected package checks use Turbo, and hk invokes the Git checks. The supported
`mise run dev` task delegates to the same root development command.

Optional browser tooling is external to the workspace:

- `npm install -g agent-browser && agent-browser install`
- `agent-browser install --with-deps` — Linux browser dependencies on
  `oprserver`.

## Development

- `mise run doctor` — check the active toolchain, checkout and development database readiness.
- `./start-dev.sh --check` — validate startup prerequisites without starting services.
- `make dev-db-status` — inspect the managed development database.
- `make dev-db-migrate CONFIRM=MIGRATE BACKUP_VERIFIED=YES` — explicitly migrate a backed-up, recognized development database after stopping all writers.
- `make dev-sessions-status` — inspect managed development sessions.

The default development root is resolved under `XDG_DATA_HOME` (or
`~/.local/share`) and uses `operatoros.sqlite`. A legacy-only
`operatoros-development.db`, older schema, dual layout, invalid state, or busy
database fails closed; startup does not migrate or rename existing data.
Use the separately authorized procedure in
[database operations](docs/runbooks/database-operations.md).
Set `OPERATOROS_DATA_DIR` only when an approved absolute override is intentional.

## Validation

- `mise run check:affected` — run Turbo `typecheck`, `test`, and `build` for packages affected since `origin/main`.
- `mise run check:affected -- --dry=json` — inspect Turbo's selected tasks without running them.
- `mise run test:fast` — run the changed-path-aware validation tier.
- `mise run check:full` — run the complete release-sensitive repository gate.
- `mise run db:fresh` — run fresh SQLite database parity.
- `bun .github/scripts/check-markdown-links.ts` — validate Markdown links.
- `bun .github/scripts/check-markdown-organization.ts` — validate documentation organization.
- `bun .github/scripts/check-current-developer-docs.ts` — validate current command documentation.

The affected check requires a locally available `origin/main`; run `git fetch
origin main` first when the remote-tracking ref is stale or missing. It captures
base and head commit SHAs once. A clean tree uses that exact commit range;
staged, unstaged, untracked, deleted, renamed, or configuration changes select
the full Turbo graph. Full PR and CI validation remains authoritative even when
affected checks pass. The pre-push hook fetches once, captures one merge base,
and supplies the same base/head SHAs to all affected local checks.

## Formatting

There is no repository-wide formatter command or automatic formatting hook.
`bun run lint`, `hk check --all`, and `mise run check` do not format files.
Keep formatting edits scoped to files being changed and follow their existing
style; do not run a whole-repository formatter.

## Production deployment

Canonical OPRSERVER production roots reside on LUKS2-encrypted storage (`OPERATOROS_DEPLOY_DIR=/var/lib/operatoros/deploy`, `OPERATOROS_DATA_DIR=/var/lib/operatoros/data`). Mutating commands require both roots explicitly and reject relative paths, symlink traversal, overlapping roots, and the legacy `/mnt/podman-data` quarantine. `status` requires both roots to resolve Compose configuration but remains read-only; it creates no directories and acquires no deployment lock. `verify` does not use storage roots (see [Ubuntu server deployment runbook](docs/runbooks/ubuntu-server-deployment.md)):

- `scripts/docker-deploy.sh verify <candidate-archive.tar> <source-sha>` — verify the candidate archive, SBOM, fresh Trivy evidence, runtime identity, and adjacent `.attestation.jsonl` / `.trusted-root.jsonl` sidecars offline against exact protected-main GitHub provenance. The sidecars must come from the provenance artifact of the same qualified workflow run.
- `scripts/docker-deploy.sh migrate <candidate-archive.tar> <source-sha> <target-schema> [deploy-dir]` — execute fail-closed operational migration and release activation under continuous `.deploy.lock` and `.maintenance_lock` writer exclusion, with `scripts/verify-writer-quiescence.py`, attachment-aware encrypted backup, and disposable restore verification.
- `scripts/docker-deploy.sh deploy <candidate-archive.tar> <source-sha> [deploy-dir]` — deploy a schema-compatible verified release artifact with SQLite validation, protected pre-deploy snapshot in `.snapshots/`, atomic symlink switch, and healthcheck verification.
- `scripts/docker-deploy.sh recover <candidate-archive.tar> <source-sha> [deploy-dir]` — complete a verified forward recovery under the existing maintenance lock without restoring or migrating the database.
- `scripts/docker-deploy.sh rollback [deploy-dir]` — roll back to the recorded previous release after schema-compatibility verification (`scripts/verify-rollback-schema.py`).
- `scripts/docker-deploy.sh status [deploy-dir]` — report current Docker Compose container status.

## Release qualification and database CLI

- `gh workflow run ci.yml --repo daoistmadness/operatoros --ref main -f docker_qualification=true` — run GitHub-hosted Docker candidate build, scans, isolated consumer check, and provenance attestation (see [CI release bundles](docs/runbooks/release-bundles.md)).
- `gh run download <run-id> --repo daoistmadness/operatoros --name operatoros-docker-candidate-<source-sha>-<run-id>-<attempt> --dir <private-staging>`, followed by the same command for `operatoros-docker-provenance-<source-sha>-<run-id>-<attempt>` — stage the archive and exact-run offline provenance sidecars together.
- `python3 scripts/docker-candidate-release.py verify <candidate-archive.tar> <source-sha>` — validate archive, image, SBOM, Trivy, and SPA identity for qualification before provenance is created; this command alone is not release authentication.
- `bun packages/db/src/db-cli.ts <bootstrap|migrate-existing|validate> --data-dir <absolute-directory>` — disposable database bootstrap, synthetic upgrade (OS temp root only), or read-only validation (`migrate-operational` requires `scripts/docker-deploy.sh migrate`; see [database operations](docs/runbooks/database-operations.md)).
- `OPERATOROS_DATA_DIR=<absolute-directory> bun apps/api/src/backup-cli.ts <backup|restore-disposable <backup-file> <empty-temp-dir>>` — create an attachment-aware AES-256-GCM backup or verify an independent disposable restore (see [Backup and Restore Security](docs/runbooks/backup-restore.md)).
- `bun scripts/check-backup-dir.ts <data-dir>/backups` — read-only containment check for complete encrypted backup pairs and audit files.

## Lower-level ownership commands

- `bun run turbo:check` — run the full Turbo typecheck, test, and build task graph using the configured cache policy.
- `bun run test:turbo` — verify Turbo invalidation behavior.
- `bun run test` — force fresh Turbo workspace tests, then run root script tests once.
- `bun run typecheck` — force fresh Turbo workspace typechecks, then check development launchers.
- `bun run build` — force fresh Turbo workspace builds.
- `bun run check` — run the root static, typecheck, architecture, boundary, and test checks.
- `make test-pr` — ordinary PR gate.
- `make test-release` — release, startup, script, and test-infrastructure gate.
- `./scripts/verify-browser.sh` — run the browser smoke test against a live local stack.

Git and merge policy is owned by [AGENTS.md](AGENTS.md) and
[CONTRIBUTING.md](CONTRIBUTING.md); hk provides local feedback. Worktree
lifecycle remains owned by Worktrunk and Git. Normal application startup uses `bun run dev`.
