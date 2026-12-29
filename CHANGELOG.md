# Changelog

Notable user-facing changes are recorded here.

## [Unreleased]

- Load saved Compose settings during deployment so configured browser origins persist across releases. (#536)
- Revalidate persistent storage ACLs after backup creation so unexpected group/other access blocks restore verification and schema migration.
- Set up pinned Chromium per worktree and allow a reviewed scratch filesystem override for local test tiers through Mise.
- Route development tools, package caches, and isolated worktree resources through a mount-verified development namespace. (#533)
- Replace TSRS workspace typechecks with Bun 1.5's built-in checker and remove the TSRS exit-code wrapper. (#532)
- Qualify canonical rollback rejection and pointer-interruption recovery with isolated synthetic release fixtures. (#530)
- Remove project-managed Node.js and obsolete TypeScript checker gates; run OpenAPI generation through Bun and retain TypeScript only for compiler-API consumers.
- Replace Turbo with Bun workspace scripts for typechecks, ordered package tests, and web builds; remove task cache configuration and invalidation tests.
- Upgrade the development and CI toolchain to Bun 1.5.0 and TSRS 7.1.0, retaining TypeScript 5.9.3 for compiler-API consumers; replace Oxlint with Bun's native linter.
- Include bounded expected and observed proxy peer addresses in failed Docker qualification evidence without weakening exact-address checks. (#529)
- Qualify supported S60-to-current SQLite upgrades in the isolated Docker consumer and verify database and attachment preservation. (#527)
- Qualify fresh Docker database initialization, API container recreation, and exact report-attachment bytes through the isolated release consumer. (#526)
- Make protected-main provenance rejection cases use the supported GitHub attestation verifier flags. (#525)
- Use a single supported signer selector when verifying exact offline GitHub provenance. (#524)
- Require the canonical Docker deployment verifier to validate exact protected-main GitHub provenance offline, with attestation bundle and trusted-root evidence from the same qualified run.
- Make `Docker Compose release candidate qualification` and the `gold-standard` aggregate required `main` ruleset checks, and document the owner-accepted workflow trust-boundary risk. (#522)
- Refresh Trivy vulnerability databases before Docker candidate scans, retain exact image and package evidence, and rescan the latest protected-main candidate daily; re-enable weekly Bun, Docker, Docker Compose, and GitHub Actions update PRs. (#513)
- Observe a fail-closed `gold-standard` result for exact candidate checks, Docker qualification, and CodeQL without changing required checks. (#511)
- Verify protected-main CodeQL analysis jobs against the exact pushed revision when GitHub does not emit the umbrella check. (#512)
- Run Docker candidate qualification automatically for pull requests, merge groups, and protected-main commits with exact commit/tree identity carried into the isolated consumer (observation mode). (#510)
- Pin Caddy Alpine BusyBox packages to the current CVE-fixed r35 release and raise the API package floor to r35. (#508)
- Route root workspace test, typecheck, and build tasks through Turbo; keep specialized validation selection and cache policy intact. (#507)
- Give every linked Worktrunk worktree isolated SQLite, temporary, cache, artifact, port, and Compose project resources, with a visible resource doctor. (#505)
- Document the six-loop stabilization roadmap, safe Worktrunk task workflow, evidence-based PR checklist, and active seven-check merge requirements. (#504)
- Bound lifecycle readiness requests, remove redundant post-stop sleeps, and clean private API test temp roots through Bun teardown hooks ([#503](https://github.com/daoistmadness/operatoros/pull/503)).
- Make `mise run doctor` enforce development database readiness and add an explicit guarded forward-migration command for backed-up development databases.
- Require API Alpine BusyBox packages to meet the CVE-fixed r32 floor for [CVE-2026-140044](https://security.alpinelinux.org/vuln/CVE-2026-140044) ([#490](https://github.com/daoistmadness/operatoros/pull/490)).
- Allow the API image to use later fixed Alpine BusyBox revisions as the pinned Alpine branch advances ([#491](https://github.com/daoistmadness/operatoros/pull/491)).
- Validate synthetic shared-storage ACL metadata under the privileged host context used for Docker mount inspection ([#492](https://github.com/daoistmadness/operatoros/pull/492)).
- Align Caddy Alpine BusyBox package pins with the pinned base image's repository ([#489](https://github.com/daoistmadness/operatoros/pull/489)).
- Align API Alpine BusyBox package pins with the pinned Bun image's repository ([#488](https://github.com/daoistmadness/operatoros/pull/488)).
- Include bounded, redacted Docker build failure output in candidate qualification logs ([#487](https://github.com/daoistmadness/operatoros/pull/487)).
- Run the production API and Caddy as UID/GID `1001:1000`, preserve existing data ownership, and qualify named-UID ACL access while denying owning-group and other access.
- Update transitive `semver` to patched 6.3.2 ([#485](https://github.com/daoistmadness/operatoros/pull/485)).
- Remove obsolete root-level workbook copies after confirming no repository or owner dependency ([#484](https://github.com/daoistmadness/operatoros/pull/484)).
- Use deterministic synthetic geometric images for the API school-logo test fixtures ([#483](https://github.com/daoistmadness/operatoros/pull/483)).
- Type the Inventory SQLite mutation test result using the existing row generic ([#482](https://github.com/daoistmadness/operatoros/pull/482)).
- Type Inventory web query parameters from the existing asset contract ([#481](https://github.com/daoistmadness/operatoros/pull/481)).
- Type the Inventory summary aggregate result at the SQLite query boundary ([#480](https://github.com/daoistmadness/operatoros/pull/480)).
- Route the confirmed deployment rehearsal through the canonical Docker candidate qualification ([#479](https://github.com/daoistmadness/operatoros/pull/479)).
- Pin ExcelJS's transitive `unzipper` dependency to patched `0.12.5` for the sibling-prefix ZIP path traversal advisory ([#479](https://github.com/daoistmadness/operatoros/pull/479)).
- Disable unsupported URL schemes in AppLink fallback links while preserving safe external destinations ([#478](https://github.com/daoistmadness/operatoros/pull/478)).
- Require explicit, canonical storage roots for Docker deployment operations and status ([#477](https://github.com/daoistmadness/operatoros/pull/477)).
- Add Docker deployment and candidate recovery regression tests to CI and local checks ([#476](https://github.com/daoistmadness/operatoros/pull/476)).
- Restore frozen Bun workspace dependencies through the explicit `mise run install` task, and skip unsupported macOS x64 hk platforms ([#475](https://github.com/daoistmadness/operatoros/pull/475)).
- Align the supported Mise version at 2026.12.6, verify the exact CI release asset, and invalidate stale setup caches when its pin or lockfile changes ([#473](https://github.com/daoistmadness/operatoros/pull/473)).

- Simplify Inventory label printing with explicit selection scopes, bounded sheet-aligned batches, and separate history and calibration views ([#472](https://github.com/daoistmadness/operatoros/pull/472)).

- Add an authoritative Inventory label PDF preview and reject final generation when its signed preview snapshot is stale ([#472](https://github.com/daoistmadness/operatoros/pull/472)).

- Add opt-in Inventory label header modes and versioned V2 rendering while preserving the existing institutional-v1 default ([#472](https://github.com/daoistmadness/operatoros/pull/472)).

- Normalize JPEG logo EXIF orientation, verify Settings previews through authenticated retrieval, and preserve the required managed logo while V2 LOGO_ONLY is active ([#472](https://github.com/daoistmadness/operatoros/pull/472)).

- Reuse active exact-name BOSP funding rows during S59 initialization without changing existing source codes, assets or audit history ([#471](https://github.com/daoistmadness/operatoros/pull/471)).

- Update vulnerable transitive glob and minimatch resolutions to patched releases and remove the obsolete glob 7 patch ([#470](https://github.com/daoistmadness/operatoros/pull/470)).

- Record bounded Inventory label-generation history, physical-print confirmation, and replacement labels; reject batches with unresolved asset IDs and replacement records without a source generation ID (#468).

- Connect configured school branding to measured Inventory labels while preserving complete asset content and all four print presets (#467).

- Add administrator-managed school-logo upload, preview, replacement and removal using existing report storage and backup attachments (#466).

- Reject unknown or unsupported database migration-ledger states before application use, and document S59 as the development baseline with separate production qualification ([#465](https://github.com/daoistmadness/operatoros/pull/465)).

- Add BOSP REGULER and BOSP KINERJA to Inventory funding masters without reclassifying historical BOS assets ([#464](https://github.com/daoistmadness/operatoros/pull/464)).

- Render complete Inventory label content with measured wrapping and preflight fit diagnostics across all four print presets ([#463](https://github.com/daoistmadness/operatoros/pull/463)).

- Bound Inventory registration retry receipts and add schema-preserving forward recovery for Docker candidate qualification ([#462](https://github.com/daoistmadness/operatoros/pull/462)).

- Preserve historical inventory sequences in the runtime prefix namespace and replay keyed registrations consistently after school-unit state changes. (#461)

- Update vulnerable Alpine runtime packages in the API image while retaining the pinned Bun base. (#459)

- Patch the pinned Caddy runtime image with fixed Alpine packages while retaining the Caddy base. (#460)

- Add audited XLSX import with template, row-level preview, all-or-nothing confirmation, server-generated asset codes, and fully filtered inventory exports.

- Load Inventory school-unit options through Inventory authorization and prevent registration with an inactive or unavailable unit.

- Refine workspace widths and Student/Staff directory presentation, and keep Inventory registration actions reachable on short screens.

- Correct G12's required CI list and update vulnerable transitive dependency resolutions. (#456)

- Clarify database and SPA path precedence, proxy trust and single-worker declarations. (#455)

- Make setup, daily development commands and required pre-PR checks discoverable from one quick start. (#454)

- Consolidate source-schema, historical acceptance, release qualification, and production readiness references under their existing canonical documentation owners. (#453)

- Correct active engineering guidance to reflect TanStack Router, current toolchain ownership, and the canonical database runbook; mark the 2026-10-01 notes as historical. (#452)

- Remove unused developer command aliases while preserving API startup, analytics and security test coverage, and the Excel benchmark source ([#451](https://github.com/daoistmadness/operatoros/pull/451)).

- Refine OperatorOS typography, controls, navigation and data surfaces for a more consistent layout across screen sizes ([#450](https://github.com/daoistmadness/operatoros/pull/450)).

- Keep inventory dialog actions visible while scrolling, give category and funding names more room, and make school unit selection explicit when adding an asset ([#449](https://github.com/daoistmadness/operatoros/pull/449)).

- Verify private backup files in the container-owned synthetic data directory during Docker release qualification ([#448](https://github.com/daoistmadness/operatoros/pull/448)).

- Give the inventory master-data integration test enough time to complete its XLSX round trip during hosted release validation.

- Clean up both local and Cloudflare Compose profiles after Docker candidate rehearsal to verify all runner resources are removed ([#446](https://github.com/daoistmadness/operatoros/pull/446)).
- Finalize the Bun-native workflow, bind local production-mode startup to loopback, reconcile current architecture guidance, and remove unreferenced separate-listener, systemd, and Podman launch artifacts. (Phase 5) ([#445](https://github.com/daoistmadness/operatoros/pull/445))
- Add optional, digest-pinned Cloudflare Tunnel ingress with trusted-proxy IP validation while preserving local/Tailscale access and local encrypted backups (Phase 3) ([#441](https://github.com/daoistmadness/operatoros/pull/441)).
- Use exact static proxy peer addresses in Compose so rollback to the Phase 2 image accepts the trusted-proxy configuration ([#442](https://github.com/daoistmadness/operatoros/pull/442)).
- Run the frontend unit suite with Bun Test and remove Vitest and its Vite dependency from the workspace lockfile ([#443](https://github.com/daoistmadness/operatoros/pull/443)).
- Build and qualify one immutable OperatorOS application image containing the API and Bun-built SPA; keep Caddy as ingress and run exclusive backup/migration maintenance only after stopping the app container ([#440](https://github.com/daoistmadness/operatoros/pull/440)).
- Build the React application with Bun and serve it through a single Elysia listener during development ([#439](https://github.com/daoistmadness/operatoros/pull/439)).
- Record the accepted attendance-focused Excel availability risk and feature-freeze readiness in [DECISIONS.md](DECISIONS.md), and link the capacity evidence and [recovery procedure](docs/runbooks/ubuntu-server-deployment.md#excel-admission-lockout-and-interrupted-import-recovery) ([#438](https://github.com/daoistmadness/operatoros/pull/438)).
- Document recovery for Excel admission lockout and interrupted attendance imports, and link the bounded capacity evidence ([#437](https://github.com/daoistmadness/operatoros/pull/437)).
- Protect legacy student routes with their existing capabilities and Staff class/date scope while preserving the documented limited open directory read; document current Excel resource limits, the unresolved capacity decision, and the feature-freeze boundary ([#436](https://github.com/daoistmadness/operatoros/pull/436)).
- Route all production Excel `.xls`/`.xlsx` reads regardless of size through a short-lived `--smol` parser subprocess with parent-side RSS polling, enforce streaming multipart upload byte bounds before buffering, and extend shared admission plus output-buffer accounting across all Excel export routes ([#435](https://github.com/daoistmadness/operatoros/pull/435)).
- Isolate heavy Excel parsing in a short-lived `--smol` subprocess with confirmed `SIGKILL` reaping and automatic recovery, enforce early upload admission before multipart parsing, and share Excel admission across heavy workbook exports ([#434](https://github.com/daoistmadness/operatoros/pull/434)).
- Prevent an attendance workbook timeout from allowing overlapping Excel import work while parser completion is unconfirmed ([#433](https://github.com/daoistmadness/operatoros/pull/433)).
- Replace quadratic duplicate grouping, per-row header maps, and column-sizing spread allocations with linear indexed processing in Excel import and export paths.
- Fix `date1904` epoch propagation in attendance duplicate detection and preserve physical Excel row numbers across blank rows and range offsets in legacy `.xls` imports.
- Harden Excel import container preflight, sparse worksheet bounds, route upload limits, and shared parse admission control; document vendored SheetJS security review coverage.
- Keep Management Overview filters available while results load, distinguish missing scores from zero, clarify Attendance view navigation and narrow-screen layout, and show monthly export actions with the generated report scope ([#429](https://github.com/daoistmadness/operatoros/pull/429)).
- Preserve safe Student and Employee Directory filters when opening and returning from records, make employee results easier to find, and give Inventory filters more room ([#428](https://github.com/daoistmadness/operatoros/pull/428)).
- Put attendance checks and authorized actions at the top of Home, preserve Work Queue filters on return, and open linked attendance follow-up cases directly ([#427](https://github.com/daoistmadness/operatoros/pull/427)).
- Improve Student Directory, Daily Attendance, and Settings with clearer page headings, denser tables, and keyboard focus that returns to the reset preview button ([#426](https://github.com/daoistmadness/operatoros/pull/426)).
- Reorganize primary navigation into nine domains (`Home`, `Work Queue`, `Attendance`, `Students`, `Academics`, `Staff`, `Inventory`, `Insights & Reports`, `Settings`) with contextual domain sub-navigation, grouped Attendance workflows, sticky mobile navigation header, domain-aware breadcrumbs, and bilingual English/Indonesian `Ctrl+K`/`⌘K` command search ([#425](https://github.com/daoistmadness/operatoros/pull/425)).
- Add global inventory category and funding-source management with preserved asset codes, allocation history, and historical labels ([#424](https://github.com/daoistmadness/operatoros/pull/424)).
- Permit owner-approved cleanup of individually verified reproducible dependency directories in registered development worktrees and validation checkouts.
- Consolidate the five-phase OperatorOS release lifecycle, preflight gate, security-scope exception governance, backup/recovery matrix, and standard operational reporting across `AGENTS.md`, `COMMANDS.md`, and canonical deployment, database, and security runbooks. (#423)
- Harden `scripts/docker-deploy.sh` operational migration wrapper to fail closed on missing Compose/config resolution, writer shutdown/exclusion, open database handles or locks, and encrypted backup/restore-disposable prerequisites, and unify migration, validation, and release activation under a continuous lock and maintenance boundary.
- Add Administrasi PTK to staff profiles with a Verval preparation checklist, private document history, and external outcome tracking. (#420)

- Add sanctioned operational migration command (`migrate`) and Compose image tag synchronization to `scripts/docker-deploy.sh` with explicit target authorization in `db-cli.ts`.
- Reconcile Labelindo No. 103 and No. 107 label geometry with official templates, add A4 Standard and A4 Compact presets with optional cutting guides, and unify label templates into an extensible registry with calibration PDFs.
- Add school inventory asset register and precision sticker label printing engine (Labelindo No. 103 and No. 107).
- Enforce database schema compatibility and compose resolution before rollback mutation, support re-entrant deployment locks, and enable Tailscale ingress in Caddy.
- Establish permanent OperatorOS engineering guardrails G01–G17, mandatory feature workflow, acceptance checklist, and multi-agent alignment in AGENTS.md. (#415)
- Consolidate production runbook and add concurrent locking, pre-deploy SQLite integrity verification, and project isolation to canonical Docker deployment tooling.
- Delegate synthetic persistence check to root in Docker candidate consumer when database directory is container-owned. (#413)
- Pass Docker container engine to embedded runtime probe in Docker candidate consumer. (#412)
- Pin Caddy reverse proxy to 2.11.9-alpine with OS package vulnerability scanning to eliminate upstream Trivy findings. (#411)
- Prune development TypeScript compiler binaries from production API container to eliminate unresolved Trivy findings. (#410)

- Establish Docker Compose as the canonical production container architecture, discontinue obsolete Podman and Quadlet deployment paths, and provide verified Docker Compose deployment and rollback tooling.
- Bound development API backup-lock worker startup and shutdown waits without changing production behavior. (#406)
- Add a managed native development command with automatic Bun watch reload for API source changes. (#404)
- Fix native Bun watch reload for atomically saved workspace files while preserving managed process cleanup. (#408)
- Standardize direct TypeScript dependencies on 7.0.2 with CI minimum-version enforcement and isolated architecture checker compatibility. (#403)
- Speed up lint and typechecking with pinned Oxlint and TSRS, and run the full check graph when the worktree is dirty. (#402)
- Update Turborepo to 2.11.13 and verify full workspace package graph checks. (#401)
- Scan both Docker images, verify the archived Compose candidate on a fresh runner, and keep host acceptance gates open. (#400)
- Fix Docker candidate startup fixtures and allow explicit Docker rehearsal on any feature ref. (#399)
- Diagnose Docker Compose startup with sanitized health evidence, verify synthetic SQLite persistence, and isolate protected-main archive attestation. (#398)
- Prepare an attested, registry-independent Docker candidate with isolated Compose startup and rollback evidence; reject non-regular backup audit files. (#397)
- Pin Bun 1.4.5 across mise, CI, development containers, and release images; require the fixed embedded SQLite runtime in release evidence. (#396)
- Align application and release guidance with the accepted pinned Bun runtime.
  Reopen exact-source release qualification. (#395)
- Correct the D1 checklist to record the earlier UID 1002 rehearsal and the remaining Node release qualification. (#394)

- Group outstanding stability work into five packages while retaining the 11 acceptance gates. (#393)
- Add an ordered next-session checklist for outstanding recovery and production-readiness gates. (#392)
- Refresh Gate G with verified PR #389/#390 checks while keeping host and device acceptance open. (#391)
- Clarify the hosted Ubuntu rehearsal result and outstanding OPRSERVER acceptance in the documentation index. (#390)
- Record the exact signed-artifact hosted rehearsal result and keep OPRSERVER acceptance open. (#389)
- Pin the isolated deployment rehearsal to the signed Node and SQLite release artifact and refresh the deployment instructions. (#388)
- Qualify the API image on patched Node and SQLite, remove unused npm, block unresolved High or Critical findings, and verify exact-image readiness, clean restart, encrypted backup, and isolated restore. (#387)
- Record successful post-merge CI and CodeQL validation for PR #385. (#386)
- Verify interactive shell startup, record a same-host isolated Restic restore, and document Bun's SQLite runtime limitation. (#385)
- Record successful hosted validation for PR #383 and a read-only Podman record mismatch in Gate E; keep recovery and alert-delivery gates open. (#384)
- Authenticate the checksum-pinned mise bootstrap and record Gate E monitoring, log-rotation, and Windows access-test evidence while keeping real-device recovery and Identity A/B gates open. (#383)
- Refresh runtime qualification, recovery, and cutover readiness evidence after Phase 7, with the unresolved SQLite and independent-recovery gates recorded.
- Bind the embedded Bun/SQLite CycloneDX inventory to the exact OCI image and source, and reject release evidence with an unqualified runtime. (#381)
- Gate release images on embedded Bun/SQLite evidence before signing and provide a nonpublishing candidate qualification path.
- Disable the D1 and rehearsal Caddy admin listeners to avoid conflicts with the existing Caddy service. (#379)
- Allow the pinned D1 Caddy image to start with only its required `net_bind_service` capability while retaining `NoNewPrivileges` and dropping all others. (#378)
- Pin the host deployment profile to the isolated D1 root, UID 1002, measured capacity reserves, first-admin setup token, and approved loopback ports; keep rehearsal and host Quadlet validation distinct and allocate subordinate IDs deterministically (#377).
- Record a public summary of the read-only host integration findings and the missing attested release for the reviewed main baseline (#363).
- Report and fail closed on an invalid rootless Podman storage context in `operatoros-deploy status`, so a default-store listing cannot be mistaken for the deployed stack (#364).
- Document the two ingress candidates with an evidence-backed container recommendation, the deployment-root/data/container-mount distinction, and Tailscale route ownership (#364).
- Accept GitHub Actions runs whose workflow path has no ref suffix when verifying a release artifact, while still rejecting foreign workflows and non-main refs (#365).
- Add a provenance-verifying single-server deployment command with application-only rollback and interrupted-transaction reporting.
- Prepare a manually confirmed, run-isolated Ubuntu 24.04 deployment rehearsal for the retained verified release artifact.
- Pin the rehearsal to the approved attested release, record its provenance and checksums, and verify WAL-safe SQLite preservation, lock isolation, restart recovery, and SPA cache behavior (#366).
- Pin Podman storage and metadata to the rehearsal workspace and separate JSON output from warnings.
- Retain stable, sanitized failure codes and cleanup status when private Podman-context qualification fails (#367).
- Report the last completed guard accurately for private Podman-context rejection (#368).
- Use the standard private XDG storage config for rehearsal Podman and keep failure summaries synchronized with the rejected guard (#369).
- Prevent duplicate synthetic data-directory creation and retain sanitized deployment and cleanup phase results in rehearsal evidence (#370).
- Bootstrap the synthetic database before creating backups and report setup operations and cleanup-log creation accurately (#371).
- Preserve typed synthetic schema-rejection results and remove only validated read-only workspace directories during rehearsal cleanup (#372).
- Preserve safe Podman failure categories in synthetic schema-validation evidence and redact executable paths from command errors (#373).
- Use the verified private Podman context for synthetic schema validation (#374).
- Preserve SQLite file identity across application transitions without treating normal WAL/SHM lifecycle changes as database replacement, and report rollback failures by operation (#375).
- Verify post-backup SQLite preservation and report interrupted recovery failures by phase in the synthetic deployment rehearsal (#376).
- Scan validated OCI layouts with pinned Trivy and retain safe diagnostics when release builds or scans fail (#358).
- Tear down the isolated release consumer's rootless Podman store safely, inspect rootless mounts correctly, and preserve cleanup failures (#359).

- Align class conflict resolution with Tailwind CSS 4 and share the class utility between the web app and UI package (#357).
- Build checksummed, attested API and static SPA release bundles through manual main-only CI, with verification before container import (#355).

- Add unified `./scripts/dev`, `./scripts/check`, `./scripts/doctor`, and `./scripts/stop` commands with Git worktree-integrity diagnostics, protected-listener preflight guidance, and verified session shutdown.
- Ignore stale Grade Ledger responses so changing assessment sessions cannot discard score edits.
- Add a rootless Podman API image, Quadlet/Caddy configuration, source-tree provenance checks, and a synthetic local deployment harness.
- Keep the dashboard heading available during analytics loading and synchronize E2E checks on relevant page readiness.
- Use the Asia/Jakarta school date for effective-date checks, age and tenure calculations, report defaults, and due status.
- Reject non-standard SQLite schema objects in restore and migration preflight before reading database rows.
- Build local Podman validation artifacts from a clean committed source snapshot with canonical Git file modes.
- Record C6 release, security, and rehearsal blockers with current local validation results.

- Vendor trimmed SheetJS fork and implement lazy legacy XLS parsing in @operatoros/excel (#352).
- Pin affected minimatch dependency paths to the patched release and test their current consumers under Bun and Node.
- Migrate the web app to TanStack Start SPA mode while preserving the standalone Elysia API and same-origin proxy (#351).
- Make attendance conflict-retry commits idempotent across exact and concurrent replays without duplicate audit entries (#350).
- Reject committed attendance-import retries that change the selected rows (#349).
- Include the disposable data-reset scenario in focused pull-request E2E validation (#348).
- Document optional UPP report and student IOM upload-size limits and defaults (#347).
- Align CI documentation with the seven status checks enforced on `main` (#345).
- Document configurable session timeout and account lockout settings (#346).
- Correct the documented SQLite schema head and migration target to S5.4.
- Document the file-based TanStack Router setup and authorization boundaries in the README.
- Align roster and student import validation across the API and web app.
- Reduce repeated score processing in academic analytics summaries (#341).
- Clear protected page state after identity or permission changes and cancel superseded follow-up and analytics reads.
- Add an isolated TanStack Redact research build and document its compatibility and performance results while keeping React as the production renderer.
- Record consolidated frontend release validation against a corrected production-mode baseline and fix mobile navigation focus and cross-browser E2E assumptions.
### Changed
- Defer the Management Overview attendance chart until it approaches the viewport and enforce production page-chunk budgets.
- Add a versioned browser preference for the desktop sidebar, standardize shared state colors, and keep the mobile navigation drawer full width.
- Modernize the Management Overview attendance distribution with Unovis while retaining the exact-value table and Chart.js for other charts.
- Use TanStack Table for attendance follow-up lists and virtualize large result sets.
- Add a TanStack Form pilot for staff profiles with TypeBox validation, mapped API errors, and dirty-navigation protection.
- Revalidate the session before refetching protected queries, apply domain freshness and cancellation policies, and avoid caching authenticated API responses.
- Enforce generated route-policy coverage, discard reserved search keys, and add an opt-in local frontend baseline.
- Add a route-policy-filtered navigation registry, command search, breadcrumbs, and shell page titles.
- Retry transient mise tool downloads and cache checksum-verified archives in CI (#338).
- Run changelog, Markdown, and agent-skill maintainer checks before API and browser E2E jobs, with matching local pre-push checks.
- Migrate web routes to file-based TanStack Router while preserving authorization and legacy route behavior (#335).
- Permitted TanStack Router for web routing in AGENTS.md (#334).
- Reorganized and indexed the project documentation (#324)

### Added
- Manage versioned school units and dated staff assignments with explicit PTK applicability, audited cancellation, and calculated profile age.
- Filter Student Management and CSV exports by whether NISN has been entered (#326).
- Track monthly PTK processing by school unit, month, and year with eligibility snapshots, operator confirmation, history, and exports.
- Track NIK/KK identity verification, DAPODIK registration status, and IOM documents on the student administration profile and management filters (#330).
- Archive and track monthly UPP report workbooks per school unit and month with version replacement and submission tracking.
- Show an operational dashboard, an annual BOSP cut-off reminder, and a cross-module operator work queue with type filters and actionable navigation (#331).

### Fixed
- Require a strong authentication secret at startup, bound archive extraction, reject stale imports atomically, and batch sensitive roster exports (#333).

### Removed
- Remove redundant dependencies and replace simple Dashboard motion with CSS, reducing emitted production JavaScript by 110 kB raw.
