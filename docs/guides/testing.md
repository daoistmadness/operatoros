---
status: current
last_reviewed: 2026-12-01
---

# Test strategy

Ordinary tiers run against disposable SQLite databases and require neither
Docker nor PostgreSQL. Database configuration, startup, path-safety, and schema
changes escalate through the classifier to the PR or release tier; migration
sensitivity also selects fresh parity and duplicate backend passes.

`mise run test:fast` is the iterative, changed-path-aware gate. It is the
normal gate for documentation-only work. `mise run check:full` delegates to
`make test-release`, the complete release-sensitive authority. The underlying
`make test-pr` and `make test-release` targets remain the implementation
authority. `mise run db:fresh` delegates to `make fresh-db-parity`.

`mise run check:affected` is a separate Turbo package check and does not replace
the classifier or full PR/release gate. It resolves the base and head refs to
commit SHAs once. On a clean tree it passes those immutable SHAs to Turbo's
affected graph. If staged, unstaged, untracked, deleted, renamed, or other
working-tree changes exist, it runs the full Turbo graph because those changes
are not represented by commit refs. Use
`mise run check:affected -- --dry=json` to inspect clean-tree selection without
running tasks; dirty-tree checks intentionally use the full graph.

Workspace and launcher CLI typechecks use the pinned TSRS 7.1.0-beta.tsrs4
runner, which checks the same project configs and strict flags as the prior
TypeScript 7.0.2 CLI. `scripts/typecheck-tsrs.sh` maps TSRS diagnostic exit 2 to
the existing `tsc` exit 1. CI also runs Bun 1.4.5's `bun check` across its six
workspaces. TypeScript 5.9.3 remains for compiler-API and TypeScript 5 peer
consumers; it is not the CLI typecheck compiler.

The single repository-owned CI workflow runs API, frontend, and complete
browser/API smoke checks on every PR, merge group, and supported branch push.
There are no documentation or tooling path exclusions. The browser job runs
`make e2e-smoke` without a scenario filter; Turbo in `api` owns all package
unit/integration/security/migration tests, typechecks, and the production build.
The always-running PR aggregate rejects failed, cancelled, skipped, or missing
E2E results. The same suites are not replayed through `make e2e-full` afterward.
Monday runs the dependency audit; Wednesday and manual dispatch run the full
release tier. See [CI operations](../../.github/CI.md) for exact checks and
schedules. Concurrency cancels superseded PR runs only.

The classifier fails safe for unknown paths. It marks database, contract,
migration, bootstrap, fixture, E2E, and test-infrastructure paths as
schema-sensitive; mapped application paths use their focused selections. The
schema-sensitive fast path runs the relevant safety and database checks,
including fresh-schema parity on a disposable database; it does not
automatically run the PR or release tier. All tests are not run after every
small edit because selection preserves feedback speed without weakening release
coverage.

Every test tier clears inherited database and backup path overrides and points
`XDG_DATA_HOME` at a unique temporary directory. The tier removes that directory
on success and failure. Database, startup, path-safety, and schema tests must use
disposable synthetic SQLite fixtures. Fresh-schema parity and Playwright create
their own temporary databases; Playwright also generates its XLSX fixtures,
uses dynamic ports and readiness checks, and removes successful run artifacts.
Failure artifacts are retained for diagnosis. Protected-path guards are tested
with synthetic path strings; no tier reads, hashes, snapshots, or copies the
production database.

Turbo tasks run with a strict environment. `TMPDIR` is passed through so test
helpers that use Node's `tmpdir()` and the E2E launcher follow the caller's
value. Before running tests, ensure that path exists, is writable, and has
enough available space and applicable quota. Backup-retention API fixtures
create private roots there and remove only those roots.

Release-runner qualification is separate from local diagnostics. The canonical
release gate must run unmodified on a normally provisioned, disk-backed
temporary filesystem with enough measured capacity for SQLite databases, WAL
growth, test fixtures, and cleanup artifacts. Record its filesystem type,
available space, quota, and peak temporary usage. A mount-namespace workaround
that overlays `/tmp` with tmpfs can help diagnose a host-path failure, but it is
not release evidence: different durability and I/O behavior can change SQLite
and timing results. The release engineering owner must approve the runner
profile and assign a named owner before using it as acceptance evidence; the
owner is currently unassigned. A full or quota-exhausted host filesystem is a
separate failure condition and invalidates performance samples even when a
test command exits successfully.

Historical orchestration evidence remains in Git history.

## Staging SSH VM boundary

Staging is a deployment-specific target; no staging SSH host, account, endpoint,
service unit, or remote E2E command is defined by this repository. Before using
one, verify the VM host key against a separately trusted inventory, confirm the
authorized account and test scope, and match the deployed commit and artifact
SHA-256 to the approved release receipt. Confirm the service configuration and
data path point to a disposable synthetic S5.4 database, with no protected or
production database mounted. Obtain an approved restart window before any
service restart.

Within that verified scope, tests may cover read-only health, authentication
and logout using a synthetic account, browser E2E, security tests, SQLite
bootstrap/validation, and restore of a synthetic fixture to a separate
disposable destination. A disposable fresh database should report
`BOOTSTRAPPED` and `VALID` with the `CURRENT_SCHEMA_VERSION` from
[`packages/db/src/manifest.ts`](../../packages/db/src/manifest.ts). Never restore an
operational snapshot to staging or use real student data. Do not infer a remote
test command from the local suite: `make e2e-smoke` creates and owns its own
local stack, temporary database, credentials, ports, and cleanup; it is not a
remote staging runner. A staging browser test needs an independently reviewed
harness and synthetic test account scoped to that VM.

Keep evidence to sanitized command results, the approved source/artifact
identifiers, and SHA-256 manifests of permitted evidence files. Do not export
credentials, cookies, student data, database copies or hashes, or unredacted
logs. Staging access does not authorize production checks, migration, or
restart outside the approved window.

## Audit execution policy

For direct Bun runs by an agent, use `AGENT=1`, `--dots`, and `--parallel` for
file-level suites proven to be independent. `--concurrent` is reserved for
tests whose in-file concurrency has been separately audited. Use
`--randomize --seed=<value>` to reproduce ordering issues and
`--rerun-each=<n>` for focused flake investigation; retries must not hide a
failure.

The API suite uses `bun test --parallel=2` in the normal gate. Four workers
caused contention among Argon2 hashing and SQLite-heavy fixtures; serial
execution was slower and still allowed individual tests to hit the default
timeout. Test fixtures now reuse synthetic password hashes within each worker,
and API SQLite fixture paths follow `TMPDIR`. The full suite passed with two
workers (442 tests), including the NISN filter test. Keep the bounded worker
count unless a new measurement demonstrates a safer and faster setting. The
small contracts, database, Excel, UI, architecture, and boundary suites retain
their proven file-level parallelism.

Tests that allocate worker-sensitive resources should use `BUN_TEST_WORKER_ID`
when process identity alone is insufficient. Current API tests use unique
process/time paths, and each E2E run owns its own data root, ports, browser
session, and output directory; no shared worker allocation is currently
required.

Coverage is diagnostic evidence, not an arbitrary repository-wide percentage
gate. Keep reports temporary unless a machine consumer is justified. The API
coverage baseline is collected with Bun's text reporter; Web unit tests also
run natively with `bun test`, using the workspace `bunfig.toml` happy-dom
environment and setup preload. The tests use React DOM directly rather than
Testing Library, so the preload clears the DOM after each test and components
that mount roots continue to unmount them in their own `afterEach` hooks.

From the workspace root, `bun run test` runs the Turbo workspace test graph
with `--force`, then runs `scripts/tests` once with two workers. Turbo schedules
package tasks; each package retains its Bun Test isolation and preload
configuration, so the frontend DOM preload is not applied to backend tests.
`mise run test` delegates to this root alias without running the script suite a
second time. Root `typecheck` and `build` aliases use the corresponding Turbo
graphs with forced execution; the launcher typecheck remains a root-only check.
The package graph handles application task scheduling, while the changed-path
test tier continues to select schema parity, generated contract, E2E, Docker,
deployment, and other risk-sensitive validation. Playwright E2E specs use their
separate runner and remain covered by CI. The web package script also runs
frontend bundle-report tests. `--isolate` gives each frontend file a fresh
module registry and global object so top-level module mocks cannot leak into
neighboring files.

E2E remains serial (`workers: 1`) because one run owns the application stack and
evidence directory. The launcher creates a unique disposable data root,
selects runtime ports, polls readiness, records process ownership, and cleans
successful output; failure logs, JUnit, screenshots, and traces are retained
only for diagnosis. Browser assertions should wait on semantic UI or network
state rather than fixed sleeps.

## Three-tier feedback model

Tier 1 is fast local iteration. `mise run test:fast` selects the smallest
relevant work from changed files: focused Bun test files, the matching
package typecheck (API typecheck included), and the matching lint and boundary
checks. It never launches Playwright and never runs the full API suite for an
isolated edit. A documentation-only change exits immediately. Measure an
ordinary API-domain loop in the low tens of seconds.

Tier 2 is pre-PR readiness. `mise run check:affected` runs the cached Turbo
typecheck, unit-test, and web-build tasks affected since the captured base SHA
when the tree is clean; it runs the full graph when the worktree is dirty. Add
`make e2e-critical` only when the change affects cross-layer user behavior.
Do not run the full regression before every commit.

Tier 3 is full regression. `mise run check:full` delegates to
`make test-release` and remains the only authoritative broad gate, alongside
the E2E full workflow in CI. Run it for release-sensitive, schema-sensitive,
or difficult changes, and before merge when Tier 2 cannot cover the risk.

## Local resource policy

Tiers already execute serially: one heavyweight lane at a time. Do not run a
Turbo check, a full API suite, a production build, and Playwright
simultaneously on the modest development host. The API suite stays at two
workers; lightweight independent package tests (contracts, DB, Excel, UI,
architecture and boundary checks) keep their proven file-level parallelism.

`make test-fast`, `make test-pr`, and `make test-release` take a nonblocking
per-worktree lock and fail with exit 75 if another tier is already running in
that worktree. Direct E2E or Turbo commands do not take this lock and must still
follow the one-heavyweight-lane policy.

`turbo run typecheck test build` accepts an `OPERATOROS_TURBO_CONCURRENCY`
override and defaults to `4`, which CI keeps. Forced full-graph measurement on
the reference host showed no wall-time difference between concurrency `4` and
`2` (4m43s versus 4m44s); the graph is dependency-bound and saturation comes
from inner runners (Bun). Export
`OPERATOROS_TURBO_CONCURRENCY=2` locally only if process pressure, not elapsed
time, is the observed problem.
