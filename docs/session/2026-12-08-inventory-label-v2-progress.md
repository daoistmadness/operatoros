---
status: current
last_reviewed: 2026-12-09
---

# Inventory Label V2 execution ledger

- Latest work: Loop 12 owner acceptance reconciliation and conditional G05 integration / 2026-12-09 / Codex / `codex/inventory-label-v2-loop01`. Frozen product source remains `826533e9bfc68668ab64d0b16dc3fd1346fea8f0`; the owner-approved historical amendment and appearance decisions are recorded. PR [#472](https://github.com/daoistmadness/operatoros/pull/472) remains open at `1208326fe64b854b72ea12c0a80ed43fa3337df7`; G05 is blocked by required API and E2E checks. The E2E result also reopens AC-070 because `/inventory` overflows horizontally by 39 px at a 390 px viewport.
- Repository identity: Fresh remote `main` and execution base are `50d4ef83ef1762db015a5009b1adae8a2043b77`. Product source is `826533e9bfc68668ab64d0b16dc3fd1346fea8f0` (tree `f87ea160b575a7472f0cf1763624786a0431b19a`). The exact tested tree is `ad8baff0d675a25a11b25b57a6d7691613355dfd` (tree `a93435832a4defb6e4c1e7b4f027c6185e98596f`); the documentation closeout follows it. The shared checkout remains `aae607db51ffb6f18e94c529fd1217675c45a81e`; its unrelated untracked `documents.md` remains untouched.
- Current qualification: `AC_PASS=51/60; AC_OWNER_APPROVED_DEFERRED=2/60 (AC-001, AC-002; NOT_RUN, not PASS); AC_NOT_RUN_PARTIAL=1/60 (AC-011); AC_NOT_RUN_UNEXECUTED=0/60; AC_BLOCKED=6/60 (AC-003, AC-070, AC-084, AC-085, AC-086, AC-087)`. These categories total 60 and are not a production-readiness percentage. AC-051 and AC-056 are `PASS_SYNTHETIC`; AC-058 is `PASS` on owner digital approval; AC-082 remains `PASS_SYNTHETIC`. Physical qualification remains `0/32`; schema remains S61. G03 remains `PASS_SYNTHETIC`; G04 is `PARTIAL` because required E2E evidence now contradicts the AC-070 responsive subrequirement; G00 is satisfied for G05 dependency purposes only under the approved amendment; G01/G02 development requirements are complete; G05 execution is blocked by required checks; G06 is not authorized.
- Appearance evidence: The Loop 10 independent review and owner approval apply only to the frozen 25-PDF synthetic package and tested source. AC-056 passes its digital requirement under the approved provisional nonblocking readability policy; actual institution-logo readability and physical output remain G06 work. AC-011 remains partial because its G06 physical check is outstanding. AC-058 has owner approval for Standard and Compact digital appearance, not actual logo, physical, deployment, or release acceptance.
- Remaining owner-dependent/release items: AC-003 target verification, AC-011 physical verification, AC-084 failed required CI (the current ruleset requires zero approving reviews), actual institution-logo evaluation during target qualification, AC-085–087, G06 deployment authority, physical matrix, and final release sign-off. No G06 authorization is granted.
- The shared checkout and its `documents.md` remain untouched. Loop 12 pushed documentation-only commits on the feature branch and opened PR #472; repository-triggered PR CI ran. No production access or mutation, deployment, migration, service restart, physical test, or G06 action occurred. The Loop 10 archive is a local synthetic owner-transfer package, not a release artifact.

This ledger tracks qualification for the Inventory Label V2 plan. It records
source and test evidence. It does not establish deployed behavior or release
acceptance. Add a dated loop entry and update the traceability register only
when new evidence supports the disposition.

## Loop 01: Recover baseline and diagnose logo upload

```text
LOOP_DISPOSITION = BLOCKED
SELECTED_GATE = G00
GATE_DISPOSITION = BLOCKED
IMPLEMENTATION_STATUS = IN_PROGRESS
START_SHA = aae607db51ffb6f18e94c529fd1217675c45a81e (shared checkout)
EXECUTION_BASE_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77 (local origin/main ref)
END_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77 (no commit created)
PROTECTED_MAIN_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77 (local tracking ref, upstream freshness unverified)
WORKTREE = primary main checkout has untracked documents.md, isolated codex/inventory-label-v2-loop01 worktree has two modified files and one new ledger
ROOT_CAUSE = UNVERIFIED
AC_VERIFIED = 3/60
PHYSICAL_QUALIFICATION = 0/32
PRODUCTION_MUTATIONS = NONE_PERFORMED
FINAL_RELEASE_ACCEPTANCE = PENDING
RUNTIME_IDENTITY = UNVERIFIED
```

### Objective and baseline

The selected objective was to recover the earliest unresolved gate and verify
the synthetic logo upload path without changing a live system. The repository
checkout was `main` at `aae607db51ffb6f18e94c529fd1217675c45a81e`, dated 2026-11-30.
Its only working-tree change was the untracked `documents.md`. It was left
untouched. The locally recorded `origin/main` was
`50d4ef83ef1762db015a5009b91adae8a2043b77`, dated 2026-12-06, 22 commits ahead
of the shared checkout. The loop prompt forbids fetching, so the remote's
current SHA could not be confirmed.

No Inventory Label V2 ledger existed in the checked-out documentation, local
Git refs, or registered OperatorOS worktrees. The supplied plan says its
acceptance register starts at `NOT_RUN`. No previous loop evidence was found.
The available historical source includes commits marked PR #466 (institution
logo upload and managed storage), #467 (branded label integration), and #468
(bounded label history). These commits are in the local `origin/main` history.
Live PR, CI, artifact, and deployment state was not checked.

The Settings component displays “No managed logo is configured” when its
resolved branding has no `logo_preview_url`. The API creates that URL only
when the selected branding record has a valid managed-logo reference. This is
the observed source path, not a confirmed explanation of the reported event.
The shared checkout predates commit `d9f41768` (#466) and contains neither the
Settings logo component nor its managed upload route, so that checkout cannot
reproduce the reported UI flow. This is source drift, not proof of the target's
revision. No authorized upload request and response, deployed revision, or target
database state was available. No live upload or target mutation was attempted.

### Changes

- Added an API integration assertion in
  `apps/api/tests/report-branding-logo.test.ts`. After a synthetic upload, the
  test now reads `GET /api/report-builder/branding` and checks that the
  resolved default is the uploaded branding ID with a preview URL carrying the
  uploaded SHA-256.
- Added this durable ledger and linked it from `docs/README.md`.
- No product code, schema, configuration, production data, service, route, or
deployment changed. The assertion prepares diagnosis. It does not capture a
failure before a fix for the reported target symptom.

### Verification evidence

| Check | Command | Result | Revision and environment |
| --- | --- | --- | --- |
| API baseline | `AGENT=1 mise exec -- bun test --dots --parallel=2 tests/report-branding-logo.test.ts` | Exit 0. Three tests passed with 77 assertions. | Before assertion edit, isolated worktree at `50d4ef83`, Bun 1.4.5, synthetic SQLite and logo fixtures |
| Settings baseline | `AGENT=1 mise exec -- bun test --dots src/components/settings/InstitutionLogoSettingsCard.test.tsx` | Exit 0. Three tests passed with 11 assertions. | Before assertion edit, isolated worktree at `50d4ef83`, Bun 1.4.5, mocked API and UI test environment |
| Upload then branding-list assertion | `AGENT=1 mise exec -- bun test --dots --parallel=2 tests/report-branding-logo.test.ts` | Exit 0. Three tests passed with 79 assertions. | After assertion edit, isolated worktree at `50d4ef83`, Bun 1.4.5, synthetic SQLite and logo fixtures |
| Changed-path fast tier | `mise run test:fast` | Exit 0. Five tests passed with 129 assertions in 4 seconds. The classifier selected `apps/api/tests/core.test.ts`, not the logo test. | Isolated worktree at `50d4ef83`, Bun 1.4.5 |
| Markdown links | `mise exec -- bun .github/scripts/check-markdown-links.ts` | Exit 0 | Isolated worktree at `50d4ef83` |
| Markdown organization | `mise exec -- bun .github/scripts/check-markdown-organization.ts` | Exit 0. The first run caught a missing dated session-log name. The file was renamed and the check passed. | Isolated worktree at `50d4ef83` |
| Current developer documentation | `mise exec -- bun .github/scripts/check-current-developer-docs.ts` | Exit 0 | Isolated worktree at `50d4ef83` |
| Whitespace | `git diff --check` | Exit 0 | Isolated worktree at `50d4ef83`, tracked diff only |

The new assertion passes for the current source and synthetic database. The API
test also exercises valid PNG and JPEG uploads, persistence failure rollback,
managed-byte integrity, authorization, replacement and removal, and logo
attachment backup and restore. The UI test uses mocked API responses. Neither test reproduces
the reported target state or identifies its cause.

### Gate disposition

| Gate | Disposition | Evidence or blocker |
| --- | --- | --- |
| G00 | BLOCKED | Synthetic upload-to-resolution path passes, but the reported event has no authorized runtime trace or state to compare. Root cause and failing-before evidence are absent. |
| G01 | BLOCKED | Logo-management code and tests exist in local `origin/main`. The gate depends on G00, and full lifecycle, recovery, and target evidence remain incomplete. |
| G02 | BLOCKED | Depends on G01. V2 header modes, all required layouts, sample PDFs, and owner visual approval are not qualified. |
| G03 | BLOCKED | Depends on G02. Visual preview and stale-snapshot qualification are not established. |
| G04 | BLOCKED | Depends on G03. Selection, batching, history, replacement, and calibration qualification is incomplete. |
| G05 | BLOCKED | Depends on G00 through G04. Integration, full traceability, required CI review, and release evidence are incomplete. |
| G06 | BLOCKED | Depends on G05 and separate deployment authority. Target and physical equipment evidence are absent. |

No CI run, PR, artifact, deployment, owner approval, or physical test was
created or claimed in this loop. No full release suite was run.
Independent review of this ledger was not run because the repository directs
execution without delegation unless the user requests it.

### Acceptance traceability

The plan has 60 unique AC IDs. Only complete ACs are marked `PASS`. All other
items remain `NOT_RUN` or `BLOCKED`. Partial evidence is noted without closing
the AC.

| AC | Disposition | Evidence or remaining requirement |
| --- | --- | --- |
| AC-001 | BLOCKED | No reproduction or target runtime trace. The synthetic path passed. |
| AC-002 | BLOCKED | No causal root cause or failing-before regression. |
| AC-003 | BLOCKED | Authorized target-runtime verification is absent. |
| AC-010 | PASS | API test uploads valid synthetic PNG and JPEG files successfully. |
| AC-011 | NOT_RUN | Transparency appearance and physical output not qualified. |
| AC-012 | NOT_RUN | JPEG orientation cases not qualified. |
| AC-013 | NOT_RUN | Exact below, equal, and above size and dimension boundaries are not qualified. |
| AC-014 | NOT_RUN | Full unsupported-format and spoofed-extension matrix not qualified. |
| AC-015 | NOT_RUN | Empty, truncated, corrupt, and oversized HTTP cases not fully qualified. |
| AC-016 | NOT_RUN | Extreme aspect-ratio behavior not qualified. |
| AC-017 | NOT_RUN | All rejection cases preserving prior configuration not qualified. |
| AC-020 | NOT_RUN | The UI test uses mocked API responses. Actual persisted UI refresh is not established. |
| AC-021 | NOT_RUN | Replacement cache behavior and new PDF output not qualified. |
| AC-022 | NOT_RUN | Mode-dependent removal behavior is not implemented or qualified for V2. |
| AC-023 | PASS | Injected audit insertion failure leaves the previous reference and bytes intact and removes the unreferenced upload. |
| AC-024 | PASS | Synthetic upload response, managed reference, preview MIME, size, SHA-addressed bytes, and returned bytes agree. |
| AC-025 | NOT_RUN | Deduplication under repeated upload is not tested. |
| AC-026 | NOT_RUN | Concurrent replacement test exists, but concurrent removal and full coherent-state criteria are incomplete. |
| AC-027 | NOT_RUN | Interrupted operation and orphan cleanup bounds are not fully qualified. |
| AC-028 | NOT_RUN | Inventory asset record preservation was not asserted. |
| AC-029 | NOT_RUN | Refresh, logout and login, and restart persistence are not qualified. |
| AC-030 | NOT_RUN | Partial logo attachment backup and restore evidence exists. Inventory, settings, and exact full-state preservation remain unverified. |
| AC-031 | NOT_RUN | Missing, corrupt, and legacy reference cases are not all qualified. |
| AC-040 | NOT_RUN | Shared deterministic Settings and Inventory resolution across multiple records is not qualified. |
| AC-041 | NOT_RUN | UI error-state distinctions and actionable retrieval errors are not fully tested. |
| AC-042 | NOT_RUN | Cache invalidation, repeated-submit prevention, and supersession behavior are not fully tested. |
| AC-043 | NOT_RUN | Existing tests cover some denied requests. The full route and permission matrix is incomplete. |
| AC-044 | NOT_RUN | Shared report settings compatibility is not qualified. |
| AC-050 | NOT_RUN | Three V2 modes and originating-unit heading behavior are not implemented or tested. |
| AC-051 | NOT_RUN | Legacy behavior across installations is not qualified. |
| AC-052 | NOT_RUN | Explicit persistent LOGO_ONLY activation is not implemented or tested. |
| AC-053 | NOT_RUN | Required-logo and NAME_ONLY error behavior is not implemented or tested. |
| AC-054 | NOT_RUN | Renderer version history compatibility is not qualified. |
| AC-055 | NOT_RUN | Standard and compact content fit and glyph diagnostics are not qualified. |
| AC-056 | NOT_RUN | Logo footprint, overlap, clipping, transparency, and monochrome layout are not qualified. |
| AC-057 | NOT_RUN | Four template and preset geometry and boundary cases are not qualified. |
| AC-058 | BLOCKED | Actual sample PDF owner approval is absent. |
| AC-060 | NOT_RUN | JSON preflight and authoritative visual preview consistency are not qualified. |
| AC-061 | NOT_RUN | Visual preview history behavior is not qualified. |
| AC-062 | NOT_RUN | Stale or tampered preview rejection is not qualified. |
| AC-063 | NOT_RUN | Final render and persistence failure semantics are not qualified. |
| AC-064 | NOT_RUN | Preview and generation resource boundary matrix is not qualified. |
| AC-065 | NOT_RUN | Bounded multi-page PDF output and memory and storage behavior are not qualified. |
| AC-070 | NOT_RUN | Print, history, and calibration separation and accessibility are not qualified. |
| AC-071 | NOT_RUN | Explicit selection scopes and stable ordering are not qualified. |
| AC-072 | NOT_RUN | Sheet, slot, batch, last-sheet, and template-change calculations are not qualified. |
| AC-073 | NOT_RUN | Skipped-slot placement and first-sheet offset are not qualified. |
| AC-074 | NOT_RUN | Safe multi-limit batching and retry behavior are not qualified. |
| AC-075 | NOT_RUN | Diagnostics and preserved calibration and history flows are not qualified. |
| AC-076 | NOT_RUN | Final generation metadata and audit behavior are not fully qualified. |
| AC-077 | NOT_RUN | Physical confirmation idempotency and constrained replacement are not qualified. |
| AC-078 | NOT_RUN | Audit retention and failed-operation history semantics are not qualified. |
| AC-080 | NOT_RUN | Migration preservation, restore, and schema compatibility are not qualified. |
| AC-081 | NOT_RUN | Public API compatibility and legacy layout are not qualified. |
| AC-082 | NOT_RUN | Supported rollback and recovery procedure is not qualified. |
| AC-083 | NOT_RUN | Existing inventory registration and lifecycle regression suites were not run in this loop. |
| AC-084 | NOT_RUN | Required CI, review, and artifact provenance were not checked. |
| AC-085 | BLOCKED | No separately authorized target deployment or runtime verification. |
| AC-086 | BLOCKED | No printer, stock, or physical evidence is available. Zero of 32 scenarios passed. |
| AC-087 | BLOCKED | Owner release sign-off is absent. |

### Risks, blockers, and next loop handoff

The remaining blocker is specific: the observed Settings message cannot be
compared with the active application's upload response, resolved branding ID,
persisted managed reference, stored bytes and hash, or logo-image response. The
current repository checkout is older than its local `origin/main` ref, and the
remote was not contacted because the loop prompt forbids fetching. The target
revision and current remote `main` SHA are therefore unverified.

Loop 02 should continue G00 using a sanitized trace from the affected
authorized environment, or separate owner authorization for a synthetic
upload in the target environment. Compare the uploaded branding ID with the
resolved default ID, then compare the persisted reference metadata and bytes
with the `GET /api/report-builder/branding` preview URL and authenticated logo
retrieval response. Add a failing-before regression and make a product fix
only if that evidence identifies a current-source defect. If no such runtime
evidence can be provided, keep G00 blocked and do not begin dependent V2 work.

The loop branch and test change remain uncommitted and unpushed. No deployment,
merge, PR, or production mutation is authorized by this ledger.

## Loop 02: Verify remote baseline and investigate runtime state

```text
LOOP_DISPOSITION = BLOCKED
SELECTED_GATE = G00
GATE_DISPOSITION = BLOCKED
IMPLEMENTATION_STATUS = IN_PROGRESS
SHARED_CHECKOUT_SHA = aae607db51ffb6f18e94c529fd1217675c45a81e
REMOTE_MAIN_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77
LOCAL_ORIGIN_MAIN_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77
EXECUTION_BASE_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77
END_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77 (no commit)
REMOTE_MAIN_FRESHNESS = VERIFIED
WORKTREE = /home/mikhailryu/code/worktrees/operatoros/inventory-label-v2-loop01
BRANCH = codex/inventory-label-v2-loop01
WORKTREE_CHANGES = modified API test and docs index; untracked ledger
RUNTIME_IDENTITY = PARTIAL; live process/image/database binding UNVERIFIED
CONFIGURED_RELEASE_SOURCE_COMMIT = 50d4ef83ef1762db015a5009b91adae8a2043b77
FRONTEND_REVISION = UNVERIFIED (configured app image contains SPA; live image unverified)
BACKEND_REVISION = UNVERIFIED (live image unverified)
SCHEMA_VERSION = 20261204_s60 in canonical host database; active process binding UNVERIFIED
ROOT_CAUSE_CLASSIFICATION = INSUFFICIENT_EVIDENCE
ROOT_CAUSE = UNVERIFIED; canonical host DB currently has no managed-logo reference
REGRESSION_STATUS = LOOP 01 synthetic assertion PASS; no target reproduction
AC_VERIFIED = 3/60 (unchanged)
PHYSICAL_QUALIFICATION = 0/32
PRODUCT_CODE_CHANGES = NONE
PRODUCTION_MUTATIONS = NONE; read-only GETs and SQLite query only
COMMITS_CREATED = NONE
PRS_CREATED = NONE
FINAL_RELEASE_ACCEPTANCE = PENDING
```

### Objective and repository baseline

Recovered the existing Loop 01 worktree, its assertion in
`apps/api/tests/report-branding-logo.test.ts`, the `docs/README.md` ledger link,
and this 60-row traceability register. No branch transfer or replay was needed:
the worktree is already based on the verified remote main SHA. The worktree
still contains only the two Loop 01 tracked edits and this untracked ledger.
The primary checkout remains at
`aae607db51ffb6f18e94c529fd1217675c45a81e` with only its unrelated untracked
`documents.md`; it was not modified.

The configured remote is `git@github.com:daoistmadness/operatoros.git`, matching
the intended repository. `git ls-remote origin refs/heads/main` returned
`50d4ef83ef1762db015a5009b91adae8a2043b77`; a targeted
`git fetch --no-tags origin main` completed successfully. The fetched
`origin/main` and current remote main both equal the previous execution base.
There are zero commits in `50d4ef83..origin/main`; the shared checkout is 22
commits behind this baseline. No main checkout was pulled, merged, rebased, or
reset. There are no commits after the Loop 01 baseline to assess for an upstream
logo fix.

PR metadata was read without triggering CI. PRs #466, #467, and #468 are merged.
Each reports 15 completed checks: 10 success, 5 skipped, zero pending, and zero
failed. The skipped checks include full release validation, audit, Docker
Compose release candidate qualification, isolated Docker candidate consumer,
and protected-main Docker candidate attestation. These historical PR results do
not qualify the current runtime or establish a production release.

### Runtime and database evidence

| Evidence | Observation | Limit |
| --- | --- | --- |
| Active release pointer | `/var/lib/operatoros/deploy/current` resolves to `/var/lib/operatoros/deploy/releases/50d4ef83ef1762db015a5009b91adae8a2043b77`. | The pointer does not prove which image is running. |
| Release manifest | `source_commit` is `50d4ef83ef1762db015a5009b91adae8a2043b77`; `api_image.config_digest` is `sha256:ba670f08c658cb7ff79e30d56da38afd6fe4cea106baaf282cd2730d6c41d94d`; manifest schema version is `1`. | Manifest schema version is not the application database schema. Live container identity is not readable. |
| Local health | `GET http://127.0.0.1:18088/health` returned HTTP 200 `{status:ok}`; `/ready` returned HTTP 200 `{ready:true,persistence:sqlite}`; `http://127.0.0.1:18090/health` returned HTTP 200 `{status:ok}`. | Health responses expose no source revision, application version, schema version, or database identity. |
| Routing | The installed Caddyfile routes port 18088 to `operatoros-api:8090`; both 18088 and 18090 have loopback listeners. | Container-to-host mount and image details remain unverified. |
| Container access | `rtk docker ps --format '{{.Names}} {{.Image}} {{.Status}}'` exited 1: permission denied for `/var/run/docker.sock`. | No privilege escalation or alternate runtime access was attempted. |
| Authenticated branding API | Unauthenticated `GET /api/report-builder/branding` returned HTTP 401 through both loopback ports. Preview status had no existing tab/session. | No authorized authenticated session was available; no auth material was requested or used. |
| Canonical host database | Opened `/var/lib/operatoros/data/operatoros.sqlite` with Bun `Database(..., { readonly: true, create: false })`. File size was 2,121,728 bytes; mtime and size were unchanged. No `-wal`, `-shm`, or `-journal` sidecars were present before or after the query. | This is the canonical host data path, but the running container's actual bind mount could not be verified. |
| Branding rows | The allowlisted query returned one row: ID 1, default=true, non-empty school name (value withheld), and `logo_path` NULL. Resolved default ID is 1. | This state is not yet proven to be the database used by the screenshot's application instance. |
| Managed image storage | `/var/lib/operatoros/data/upp-reports` and `/var/lib/operatoros/data/upp-reports/sha256` are absent. With no managed reference, there was no referenced image to hash or MIME-check. | Effective API storage mount is not verified. |
| Application schema | The canonical database migration ledger's latest row is `20261204_s60`, matching the source's current schema head. | Active process/database binding remains unverified. |

The SQLite query selected only the requested branding fields:
`SELECT id, school_name, is_default, logo_path, updated_at FROM
report_branding_configs ORDER BY is_default DESC, id ASC`. It used Bun's
supported read-only SQLite connection directly; no database copy was made.
Output omitted the school name and contained only row identity,
default/reference state, migration version, file metadata, and before/after
database file metadata. The reproducible script and sanitized JSON result are
stored at `/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop02/`.
The result contains no database row names or logo bytes.
The probe script SHA-256 is
`b23672bf51ba82d8714a7b3d1a09dd267d9e6984d66bd79d675517658e876d1a`.

The image visible in the original screenshots cannot be associated with this
loopback application because the screenshot URL/instance identity is not in the
available evidence. The configured release pointer, host data path, and healthy
SQLite service are useful local evidence, but they do not replace process/image
and mount inspection.

### Source trace and root-cause analysis

The inspected source is the exact execution baseline `50d4ef83` plus the
uncommitted Loop 01 test assertion:

1. `InstitutionLogoSettingsCard` loads the branding list and selects
   `resolved_default ?? items[0]`. On upload it immediately applies the returned
   preview URL, then refreshes from the branding list. A failed refresh leaves
   the upload response's preview URL in component state and tells the user to
   reload Settings if preview does not update.
2. `uploadReportBrandingLogo` sends multipart `file` to
   `POST /api/report-builder/branding/:id/logo`. On a successful backend path,
   the handler validates the image, writes SHA-addressed bytes below the
   configured data directory, transactionally persists the managed reference,
   and returns branding ID, MIME, size, SHA, and preview URL. No upload request
   or response from the reported event was available.
3. `GET /api/report-builder/branding` orders rows by `is_default DESC, id ASC`.
   Serialization emits a preview URL only when `parseManagedSchoolLogo` accepts
   the persisted managed reference. The synthetic Loop 01 test asserts that
   upload followed by this GET resolves the same default ID and SHA-bearing
   preview URL.
4. `GET /api/report-builder/branding/:id/logo` requires authentication and
   serves the stored file with the reference MIME. The live unauthenticated GET
   returned 401; authenticated retrieval status, returned MIME, byte count and
   SHA were unavailable.
5. Inventory labels query the same deterministic default row. A missing
   `logo_path` produces branding without a logo; the PDF renderer only embeds a
   logo when `branding.logo` is present. A valid managed reference loads and
   validates the corresponding bytes. No production label PDF was requested or
   generated.

The canonical host database currently has a default record with no managed
reference, and its managed-logo directory is absent. If this file is the
reported instance's active database, that data state explains why Settings has
no preview URL and inventory label rendering receives no logo. The running
container's mount, the screenshot's instance, and the original upload response
remain unverified, so this is a supported condition, not a confirmed cause.
There is no evidence of a frontend/backend revision mismatch, invalid legacy
reference, missing referenced file, hash mismatch, upload validation failure,
or current-source defect.

**Classification: `INSUFFICIENT_EVIDENCE`.** Do not classify the missing
reference as `CURRENT_SOURCE_DEFECT` or as a confirmed upload failure without
the original upload response and proof that this database belongs to the
affected instance. `DEPLOYMENT_VERSION_DRIFT` and `FRONTEND_BACKEND_MISMATCH`
also remain unproven because the running image cannot be inspected. No newer
remote commits exist after the execution base, so `ALREADY_FIXED_UPSTREAM` is
not supported.

### Changes

Loop 02 changes only this execution ledger. No product source, API contract,
schema, configuration, deployment, route, service, production record, logo, or
managed file was changed. No commit or PR was created. The prior Loop 01
assertion and docs index link were preserved.

### Verification evidence

| Check | Command / evidence | Result | Revision and environment |
| --- | --- | --- | --- |
| Remote identity and freshness | `git remote get-url origin`; `git ls-remote origin refs/heads/main`; `git fetch --no-tags origin main`; `git rev-list --count 50d4ef83ef1762db015a5009b91adae8a2043b77..origin/main` | Exit 0 for remote query/fetch; remote URL matched; remote SHA and `origin/main` both `50d4ef83`; zero commits after base. | Authorized GitHub remote; no shared checkout mutation. |
| Existing synthetic upload-to-resolution regression | `AGENT=1 mise exec -- bun test --dots --parallel=2 tests/report-branding-logo.test.ts` | Loop 01 recorded exit 0, 3 tests / 79 assertions after the assertion was added. Not rerun because code and execution baseline have not drifted. | Synthetic SQLite/filesystem in this worktree at source SHA `50d4ef83`. |
| Existing Settings regression | `AGENT=1 mise exec -- bun test --dots src/components/settings/InstitutionLogoSettingsCard.test.tsx` | Loop 01 recorded exit 0, 3 tests / 11 assertions. Not rerun because source and test inputs have not drifted. | Mocked API/UI test environment at source SHA `50d4ef83`. |
| Runtime health and read-only branding GET | `curl --silent --show-error --max-time 3 --write-out '\nHTTP_STATUS=%{http_code}\n' <loopback URL>` | Health/readiness GETs returned 200; branding GET returned 401 without a session. | Local loopback runtime; no mutation. |
| SQLite branding diagnostics | `bun /home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop02/readonly-branding-probe.ts` | Exit 0; one default row with NULL managed reference; migration head S60; database size/mtime unchanged; no SQLite sidecars created. Sanitized result SHA-256: `7ad7e8ad84918c3b6015a2dfed69f78290acfa9975f7870e5b7f94efddb10d31`. | Canonical host data path; active process bind unverified. |
| Docker container listing | `rtk docker ps --format '{{.Names}} {{.Image}} {{.Status}}'` | Exit 1; Docker socket permission denied. | Existing user permissions only; no escalation. |
| PR metadata | `mcp__t3_code__pull_request_read` for #466, #467, #468, with checks | Each merged; 10 success, 5 skipped, 0 pending, 0 failed. | Historical PR checks; skipped release qualification is not PASS. |

Loop 01 test evidence remains valid because the source SHA and synthetic test
tree are unchanged. Loop 02 did not rerun the logo-specific product tests.
`mise run test:fast` selected `apps/api/tests/core.test.ts` (5 tests, 129
assertions, exit 0); its classifier reported the pre-existing logo test diff as
`BACKEND_UNIT`, so this fast result does not replace the Loop 01 logo test.
Documentation checks for the appended ledger all passed: Markdown links,
Markdown organization, and current developer documentation each exited 0.

### Gate disposition

| Gate | Loop 02 disposition | Evidence or blocker |
| --- | --- | --- |
| G00 | BLOCKED | Remote baseline and source path are verified. Canonical DB shows no managed logo reference, but the affected screenshot/runtime, live image and DB mount, authenticated image retrieval, and original upload response are not causally linked. |
| G01 | BLOCKED | Depends on G00. No current-source defect has been established; existing synthetic lifecycle evidence is retained. |
| G02 | BLOCKED | Depends on G01; no V2 implementation started. |
| G03 | BLOCKED | Depends on G02; no visual preview implementation started. |
| G04 | BLOCKED | Depends on G03; no print UX implementation started. |
| G05 | BLOCKED | Depends on G00–G04; no integration qualification started. |
| G06 | BLOCKED | Depends on G05 and separate release/deployment authority; no deployment or physical qualification was attempted. |

### Acceptance traceability

No acceptance disposition changed in Loop 02. The existing 60 AC IDs remain
intact: 3 PASS, 7 BLOCKED, and 50 NOT_RUN (`AC_VERIFIED = 3/60`). The three
previous PASS results remain tied to the same source SHA and synthetic
environment; no source drift invalidated them. The canonical host DB observation
is diagnostic evidence only and does not close AC-001, AC-002, or AC-003.
Physical qualification remains 0/32.

### Blocker and next loop handoff

G00 needs evidence that joins the screenshot, running artifact, active database
and upload attempt. The current user has no existing authenticated preview
session, and the Docker socket denies read-only container inspection. Do not
escalate permissions or use credentials. The smallest owner action is to provide
the following sanitized output from an already authorized user session or
operator-controlled read-only inspection:

- Identify the screenshot's application origin/instance (the host may be
  redacted only if the operator can attest it maps to this runtime).
- For `POST /api/report-builder/branding/{id}/logo`: HTTP status, declared
  MIME, upload byte count, and response `status`, `branding_id`, `mime_type`,
  `size_bytes`, `sha256`, `logo_preview_url`, `cleanup_pending`, or sanitized
  error code/detail. Omit file contents, cookies and all authentication headers.
- For the subsequent `GET /api/report-builder/branding`: only
  `items[].id`, `items[].is_default`, whether `logo_path` is null/managed/legacy,
  parsed MIME/size/SHA where present, `logo_preview_url`, and
  `resolved_default.id`. Redact school names and unrelated branding fields.
- For authenticated `GET /api/report-builder/branding/{id}/logo`: status,
  content type, byte count and SHA-256 of the returned bytes only; omit the
  response body and all authentication material.
- A sanitized runtime identity from the operator: API container name, image ID
  and configured image reference, OCI revision label if present, running state,
  and data/storage mount destination plus read/write flag. Do not include
  container environment values or secret-bearing configuration.

Next loop should first reconcile those observations with the existing canonical
DB result. If the runtime confirms the same null reference and the upload
response failed or targeted another branding ID, identify the precise data or
request cause. If a successful upload response conflicts with the subsequent
GET on the same instance, capture the mismatch as the regression target. Only a
confirmed current-source defect unlocks an isolated failing-before test and
bounded G01 fix. Stop before production writes, deployment, or any schema change.


## Loop 03: Separate tracks and implement the G02 foundation

```text
LOOP_DISPOSITION = G02_FOUNDATION_SLICE_COMPLETED; QUALIFICATION_PENDING
SELECTED_IMPLEMENTATION_SCOPE = G02_FOUNDATION
SHARED_CHECKOUT_SHA = aae607db51ffb6f18e94c529fd1217675c45a81e
REMOTE_MAIN_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77
LOCAL_ORIGIN_MAIN_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77
EXECUTION_BASE_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77
END_SHA = baa5644c08db33362d95d1f60e5a24ea9078b3b8 (verified product source commit; subsequent ledger closeout is documentation-only)
REMOTE_MAIN_FRESHNESS = VERIFIED
WORKTREE = /home/mikhailryu/code/worktrees/operatoros/inventory-label-v2-loop01
BRANCH = codex/inventory-label-v2-loop01
WORKTREE_CHANGES = clean after product source and documentation-only ledger closeout commits
LOCAL_COMMITS_CREATED = 2 local commits: product source plus documentation-only ledger closeout
G00_INCIDENT_INVESTIGATION = BLOCKED; no new owner/runtime evidence
G01_DEVELOPMENT = NOT_ADVANCED; no reliability defect was established
G01_QUALIFICATION = BLOCKED_FOR_FINAL_QUALIFICATION
G02_DEVELOPMENT = BOUNDED_FOUNDATION_IMPLEMENTED
G02_QUALIFICATION = PARTIAL; NOT_PASS
G03 = NOT_STARTED
G04 = NOT_STARTED
G05 = BLOCKED_ON_G00_G01_G02_G03_G04
G06 = BLOCKED_ON_G05_AND_SEPARATE_RELEASE_AUTHORIZATION
ROOT_CAUSE = UNVERIFIED (INSUFFICIENT_EVIDENCE)
CURRENT_LOGO_BEHAVIOR = Synthetic source flow verified for configured modes; original target-runtime incident remains unreproduced
AC_VERIFIED = 5/60
PHYSICAL_QUALIFICATION = 0/32
PRODUCT_CODE_CHANGES = Inventory label settings, V2 mode rendering, API/UI, contracts, additive migration S61
SCHEMA_CHANGES = Additive SQLite S61 inventory_label_settings, default institutional-v1 / LOGO_AND_NAME
SAMPLE_PDF_ARTIFACTS = 17 synthetic local PDFs; structural checks pass; raster visual inspection unavailable
PRODUCTION_MUTATIONS = NONE
COMMITS_CREATED = baa5644c08db33362d95d1f60e5a24ea9078b3b8 (product source) plus one documentation-only ledger closeout commit; no push
PRS_CREATED = NONE
FINAL_RELEASE_ACCEPTANCE = PENDING
```

### Repository, runtime, and incident findings

The isolated worktree is based on the freshly verified `origin/main` commit
`50d4ef83ef1762db015a5009b91adae8a2043b77`. The shared checkout remains at
`aae607db51ffb6f18e94c529fd1217675c45a81e` and was not edited; its untracked
`documents.md` remains untouched. No new owner-provided runtime evidence was
available. Runtime instance, active frontend/backend artifacts, schema version,
and active container database/storage bindings remain unverified. The canonical
host database observation already recorded in Loop 02 is not attributed to the
screenshot or upload and was not repeated. No denied Docker access was retried,
no unauthenticated branding GET was repeated, and no production operation was
performed.

The Loop 03 plan amendment is recorded in the supplied implementation plan at
`/home/mikhailryu/.t3/userdata/attachments/149ec7b6-8f3b-42d3-9bd9-b1ec747998bf-c6d1e0a7-9243-4dd6-8f08-2a73dd7d0843-md.md`.
Track A retains the unresolved incident and G01 qualification. Track B permits
independent synthetic G02 development. G05/G06 remain dependent on both tracks.

### G02 implementation and design

- Added inventory-specific layout and header settings. New/fresh databases and
  upgraded S60 databases default to `institutional-v1` and `LOGO_AND_NAME`;
  existing installations are not automatically enabled for V2.
- Added `GET`/`PUT /api/inventory/labels/settings`. Reads require the existing
  inventory viewing capability; updates require administrator role and write an
  audit event. The setting does not change shared institution name or academic
  report layout.
- Added V2 `LOGO_ONLY`, `LOGO_AND_NAME`, and `NAME_ONLY` handling to the
  inventory label path and recorded the selected layout/header in preflight and
  generation history. `NAME_ONLY` selects only the institution name and does
  not parse, read, retrieve, or embed managed logo bytes.
- A missing required logo returns 409; a configured but unavailable logo returns
  503. Removing the default logo while V2 `LOGO_ONLY` is active returns 409 and
  asks the operator to switch modes first. Activation rechecks the resolved
  branding snapshot within its write transaction after async file validation; a
  concurrent logo change returns 409 instead of saving stale `LOGO_ONLY` state.
- Kept the measured PDF renderer authoritative. V1 continues using its existing
  geometry and typography. V2 increases the permitted logo footprint by 15%,
  allocates header columns for the institution and originating school unit, and
  raises the preferred/minimum asset-code font sizes. All four registered
  template geometries are asserted unchanged.
- Added the additive S61 settings table and forward migration. Migration tests
  cover S60 to S61, the legacy V1 default, label-generation history preservation,
  integrity/foreign-key checks, and idempotent rerun. The fresh-database gate
  passes. No production database was changed.
- Updated the OpenAPI source and generated frontend types for the settings routes,
  preflight mode/version fields, and logo-related 409/503 errors. Added an
  Unreleased changelog entry.

A failing concurrent-removal regression exposed a stale-validation race in the new
settings activation path. The write transaction now rechecks the resolved branding
snapshot and rejects stale activation with 409; the regression passes. This is a
G02 integration defect, not evidence about the historical logo incident.

The selected scope is a coherent G02 development foundation. It does not complete
G02 qualification: owner visual approval, persistent backup/restore and rollback
qualification, full migration compatibility, release CI/review, and integrated
G05 evidence remain outstanding. G03 and G04 were not started.

### Root cause and Track A disposition

`ROOT_CAUSE_CLASSIFICATION = INSUFFICIENT_EVIDENCE`. No evidence now ties an
upload status/response, resolved branding ID, stored reference/bytes, running
artifact, and active database to the screenshot. The original incident was not
reproduced. The source behavior exercised synthetically in Loop 03 works for the
implemented modes, including errors for missing/unavailable required logos and
NAME_ONLY independence from logo storage; this is not evidence about the
historical target runtime and is not a G00 pass. No independent G01 defect or
coverage gap requiring a product change was established, so G01 development was
not advanced. Existing logo tests were retained and rerun as documented below.

### Verification commands and results

All commands ran in the isolated worktree with Bun 1.4.5 unless noted. Tests used
synthetic SQLite and managed-file roots. Exit codes are recorded explicitly.

| Command | Exit | Result |
| --- | ---: | --- |
| In `apps/api`: `AGENT=1 mise exec -- bun test --dots tests/inventory.test.ts -t 'keeps V2 opt-in'` before implementation | 1 | Expected red regression: settings route returned 404 instead of expected 200. |
| In `apps/api`: `AGENT=1 mise exec -- bun test --dots tests/inventory.test.ts -t 'rejects LOGO_ONLY activation when concurrent default-logo removal wins'` before the snapshot recheck | 1 | Expected red concurrency regression: activation returned 200 after concurrent default-logo removal. |
| In `apps/api`: `AGENT=1 mise exec -- bun test --dots tests/inventory.test.ts -t 'rejects LOGO_ONLY activation when concurrent default-logo removal wins'` after the snapshot recheck | 0 | 1 passed, 5 assertions; removal wins and stale activation returns 409. |
| In `apps/api`: `AGENT=1 mise exec -- bun test --dots tests/inventory.test.ts -t 'keeps V2 opt-in|renders each V2 header mode|keeps registered template geometry'` | 0 | 3 passed, 53 assertions. |
| In `apps/api`: `AGENT=1 mise exec -- bun test --dots tests/inventory.test.ts` after the concurrency fix | 0 | 46 passed, 17,442 assertions; includes registration, batch, retirement, import/export, auth/audit, and label flows. |
| In `apps/api`: `AGENT=1 mise exec -- bun test --parallel=2` first full pass before updating snapshots | 1 | 528 passed, 6 failed, 21,938 assertions; five golden-fixture schema-history expectations and the OpenAPI operation-count expectation still described S60/468 operations. These snapshots were updated for S61 and the two new routes. |
| In `apps/api`: `AGENT=1 mise exec -- bun test --parallel=2` final full backend pass 1 | 0 | 534 passed, 22,092 assertions across 82 files. |
| In `apps/api`: `AGENT=1 mise exec -- bun test --parallel=2` final full backend pass 2 | 0 | 534 passed, 22,092 assertions across 82 files. |
| In `apps/api`: `AGENT=1 mise exec -- bun test --dots tests/report-branding-logo.test.ts` | 0 | 3 passed, 79 assertions; synthetic logo API lifecycle and Loop 01 upload-to-list assertion. |
| In `apps/web`: `AGENT=1 mise exec -- bun test --dots src/pages/InventoryManagement.test.tsx` | 0 | 17 passed, 140 assertions. |
| `AGENT=1 mise run test:fast` | 0 | Changed-path tier: 227 passed, 999 assertions; selected classifier, DB package, UI package, and fresh-database parity suites. Classifier separately required two full API passes, completed above. |
| In `packages/db`: `AGENT=1 mise exec -- bun test --dots tests/bootstrap.test.ts tests/db.test.ts tests/migrate-existing.test.ts tests/inventory-label-settings-migration.test.ts tests/inventory-label-history-constraint.test.ts tests/inventory-funding-classification.test.ts` | 0 | 47 passed, 444 assertions. |
| In `packages/db`: `AGENT=1 mise exec -- bun test --dots tests/inventory-master-data-migration.test.ts` | 0 | 1 passed, 21 assertions. |
| In `packages/db`: `AGENT=1 mise run db:fresh` | 0 | Fresh schema gate: 10 passed, 131 assertions; `FRESH_DATABASE_RELEASE_GATE_ESTABLISHED`. Temporary isolated DB removed by the task. |
| In `packages/contracts`: `AGENT=1 mise exec -- bun test --dots` | 0 | 9 passed, 49 assertions. |
| In `packages/contracts`: `AGENT=1 mise exec -- bun run typecheck` | 0 | Typecheck passed. |
| In `apps/api`: `AGENT=1 mise exec -- bun run typecheck` | 0 | Typecheck passed. |
| In `apps/web`: `AGENT=1 mise exec -- bun run typecheck` | 0 | Typecheck passed. |
| In `packages/db`: `AGENT=1 mise exec -- bun run typecheck` | 0 | Typecheck passed. |
| In `apps/web`: `AGENT=1 mise exec -- bun run api:generate` | 0 | OpenAPI TypeScript contracts regenerated from the updated committed spec. |
| In `apps/web`: `AGENT=1 mise exec -- bun run api:check` | 0 | `API_GENERATION_DRIFT_NONE`. |
| `git diff --check` | 0 | No whitespace errors. |

The full inventory suite prints `[INVENTORY_LABEL_HISTORY_PERSISTENCE_FAILED]`
from its existing fault-injection case; the suite exits 0 with all assertions
passing. It is an expected diagnostic, not a test failure.


### Additional repository checks

| Command | Exit | Result |
| --- | ---: | --- |
| `AGENT=1 mise exec -- bun .github/scripts/check-markdown-links.ts` | 0 | Markdown links look valid. |
| `AGENT=1 mise exec -- bun .github/scripts/check-markdown-organization.ts` | 0 | Markdown organization looks valid. |
| `AGENT=1 mise exec -- bun .github/scripts/check-current-developer-docs.ts` | 0 | Current developer documentation check passed. |
| `AGENT=1 mise exec -- bun run check:contracts` | 0 | Contract boundaries passed; zero forbidden imports. |
| `AGENT=1 mise exec -- bun run check:architecture` | 0 | 4,234 source edges and 71 manifest dependencies checked; zero exceptions. |
| `AGENT=1 mise exec -- bun run check:typebox` | 0 | TypeBox resolution passed. |
| In `apps/web`: `AGENT=1 mise exec -- bun run typecheck` after OpenAPI regeneration | 0 | Typecheck passed. |
| In `apps/web`: `AGENT=1 mise exec -- bun run api:check` after OpenAPI regeneration | 0 | `API_GENERATION_DRIFT_NONE`. |
| `mise run test:fast` after the final ledger metadata update | 0 | Changed-path classifier selected `documentation-static-only`; no product suites rerun. |
| `git diff --check` | 0 | No whitespace errors. |

### Synthetic sample PDFs

Generated from synthetic asset data and a synthetic 96×48 PNG logo, with
monochrome output. These are local digital artifacts, not physical-print or
owner-approval evidence. All 17 are one-page PDFs; the structural checker
reports full code/name/unit/funding/year presence, mode-specific institution
text and image presence, logo bounds within content bounds, and monochrome logo
samples. The four registered template geometries match the existing registry.
Generated with `AGENT=1 mise exec -- bun /home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop03/generate-samples.ts`. Verified with `AGENT=1 mise exec -- bun /home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop03/verify-samples.ts`; all 17 hashes, page counts, extracted content, image/mode behavior, logo bounds and aspect ratios pass. `structural-checks.json` has `all_passed: true` and records `raster_page_inspection = UNAVAILABLE_NO_LOCAL_PDF_RASTERIZER`; rendered-page
visual inspection could not be performed locally. Owner approval remains
pending. Artifact directory:

`/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop03/`

| PDF | SHA-256 |
| --- | --- |
| `103-legacy.pdf` | `1fc5c34c8f6472b828cff96386875c1abb1be532e4e4c3573880e451960e7689` |
| `103-logo_only.pdf` | `7ec31d3b0caff34f43a557aea87c99205b822f5204a007ede3f5e0aa52a0239c` |
| `103-logo_and_name.pdf` | `623aee0a2e936d9d56f21cf9fca65732f626118200ac27dae4c8c4e77b494503` |
| `103-name_only.pdf` | `d8f396f4a9a8c9aa00ecfd2123f9bead7fa8a0e491c8666620da3e6b0f1f84e0` |
| `107-legacy.pdf` | `c62df033661c43702b48713368e742be9315996cc92654cede0a209d1ccaa8a5` |
| `107-logo_only.pdf` | `5df8a083afe3ef44b9d2c4e34f7a44fc496b31a0d0645518776985238a19f317` |
| `107-logo_and_name.pdf` | `0eb119dbf66916c1c77b5cdfd60851787cc51f3c7565fe8df7fe584d210e4e53` |
| `107-name_only.pdf` | `4d91f9ccaaff65798308ed437377b7bc0a8bb5bf58826d721abd5cbd22c0573c` |
| `a4-standard-legacy.pdf` | `c982f5c7dc0fb5d009463ca08a84af2999c9c032deccd44057b43e74f5ad080a` |
| `a4-standard-logo_only.pdf` | `69dddb927db6387aa0d6553b58c1e5cd972bd031d001c4a43243d87de66062d7` |
| `a4-standard-logo_and_name.pdf` | `169496cc24a0fd9b14516d8807f99a5577f15788788519ae573c7bffaf663edd` |
| `a4-standard-name_only.pdf` | `0b2e61df1c1aab89426ad12a3c686abc029caa5a4f9961acc22c5d2da75e7dc4` |
| `a4-compact-legacy.pdf` | `f83e46f022694df8ff3b76ee4f93b8957b2ac3023ac5619384a77e4874b9ab16` |
| `a4-compact-logo_only.pdf` | `26ae3b14cdf5ae5845d49e93e412e9422fbfd0fe437ed359e957c442e7db5ecb` |
| `a4-compact-logo_and_name.pdf` | `b7eb1250c4a64d32892a1b9cb1eb2ae8680a42d44ccbcc24b95bc5058cf01c2f` |
| `a4-compact-name_only.pdf` | `70911122d51b56cb35b5d8630cf0a40484b293130e7e0834df0ae26018df7f61` |
| `103-legacy-no-logo.pdf` | `ab2ea55f0f59575b0abedbe6c2da76e00d8ee3c4abe5bb2c6f8078f9f5ea3544` |

### Acceptance disposition delta

The acceptance denominator remains 60. AC-050 and AC-083 now meet their
specific synthetic/test-suite criteria. No target-runtime or owner/physical
criterion was closed. All other AC final dispositions remain as recorded in Loop
02; evidence for those criteria was not promoted from partial.

| AC | Previous | New | Implementation | Synthetic verification | Target runtime | Owner/physical approval | Supporting evidence and limitation |
| --- | --- | --- | --- | --- | --- | --- | --- |
| AC-050 | NOT_RUN | PASS | Implemented | PASS | NOT_RUN | Not required for this AC | V2 mode API/PDF test and 4-template digital sample set. Does not close G02 owner visual approval. |
| AC-051 | NOT_RUN | NOT_RUN | PARTIAL | PARTIAL | NOT_RUN | Pending for final appearance | V1 default, V1 history, and a no-logo sample verified; not all legacy/no-branding installation cases are covered. |
| AC-052 | NOT_RUN | NOT_RUN | PARTIAL | PARTIAL | NOT_RUN | Pending | Admin can select LOGO_ONLY; persistence verified in synthetic DB, but restart/restore and target configuration are not qualified. |
| AC-053 | NOT_RUN | NOT_RUN | PARTIAL | PARTIAL | NOT_RUN | Not required for synthetic portion | Missing logo 409, unavailable logo 503, and NAME_ONLY flow tested. Full corrupt/missing-name matrix is incomplete. |
| AC-054 | NOT_RUN | NOT_RUN | PARTIAL | PARTIAL | NOT_RUN | Not required for this AC | V1/V2 version persisted and S60 history preserved; mixed historical API readability is not fully qualified. |
| AC-055 | NOT_RUN | NOT_RUN | PARTIAL | PARTIAL | NOT_RUN | Pending for visual sign-off | Long standard and compact fixtures fit in samples with complete text; complete unsupported-glyph and boundary matrix remains incomplete. |
| AC-056 | NOT_RUN | NOT_RUN | PARTIAL | PARTIAL | NOT_RUN | PENDING | Structural bounds/aspect/monochrome checks ran; raster clipping/overlap, transparent appearance, and owner review remain unavailable. |
| AC-057 | NOT_RUN | NOT_RUN | PARTIAL | PARTIAL | NOT_RUN | Not required for these digital checks | Four geometries and fit were checked; all boundary start slots/offsets are not covered. |
| AC-058 | BLOCKED | BLOCKED | Partial digital implementation | PARTIAL | NOT_RUN | PENDING | Owner has not approved standard/compact appearance, typography, or logo treatment. |
| AC-080 | NOT_RUN | NOT_RUN | PARTIAL | PARTIAL | NOT_RUN | Not required for synthetic migration | S60→S61 preserves a synthetic label-history row; full record-family, backup/restore and supported rollback matrix remains. |
| AC-081 | NOT_RUN | NOT_RUN | PARTIAL | PARTIAL | NOT_RUN | Not required for synthetic contract checks | V1 defaults and template geometry retained; OpenAPI/generated types synchronized. Broader API/runtime compatibility remains unqualified. |
| AC-083 | NOT_RUN | PASS | Existing workflows preserved | PASS | NOT_RUN | Not required for this AC | The full API suite passed twice (534 tests/22,092 assertions each); the inventory suite separately passed 46 tests/17,442 assertions, covering registration, batch, retirement, import/export, authorization and audit paths. No target runtime was tested. |

### Loop 03 status by stage — all acceptance IDs

For each ID, “implementation” describes Loop 03 changes. `INHERITED` means no
Loop 03 implementation/evidence change; the prior register’s implementation
notes and evidence remain authoritative. For changed rows, source is SHA
`50d4ef83ef1762db015a5009b91adae8a2043b77` plus the Loop 03 worktree changes;
synthetic checks used isolated local SQLite/storage and Bun 1.4.5. Target runtime
verification remains `NOT_RUN` for every AC. Owner/physical status is explicit
where required; other rows do not require approval. AC-050 and AC-083 are the
only final disposition changes this loop. The preceding delta table records
previous/new dispositions and supporting test evidence for every row with new
evidence.

| AC | Implementation (Loop 03) | Synthetic verification | Target runtime | Owner/physical approval | Final disposition |
| --- | --- | --- | --- | --- | --- |
| AC-001 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | BLOCKED |
| AC-002 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | BLOCKED |
| AC-003 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | OWNER_RUNTIME_EVIDENCE_PENDING | BLOCKED |
| AC-010 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | PASS |
| AC-011 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | PHYSICAL_PENDING | NOT_RUN |
| AC-012 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-013 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-014 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-015 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-016 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-017 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-020 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-021 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-022 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-023 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | PASS |
| AC-024 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | PASS |
| AC-025 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-026 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-027 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-028 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-029 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-030 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-031 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-040 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-041 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-042 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-043 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-044 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-050 | IMPLEMENTED | PASS | NOT_RUN | NOT_REQUIRED | PASS |
| AC-051 | PARTIAL | PARTIAL | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-052 | PARTIAL | PARTIAL | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-053 | PARTIAL | PARTIAL | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-054 | PARTIAL | PARTIAL | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-055 | PARTIAL | PARTIAL | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-056 | PARTIAL | PARTIAL | NOT_RUN | PHYSICAL_PENDING | NOT_RUN |
| AC-057 | PARTIAL | PARTIAL | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-058 | DIGITAL_ONLY | PARTIAL | NOT_RUN | OWNER_VISUAL_PENDING | BLOCKED |
| AC-060 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-061 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-062 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-063 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-064 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-065 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-070 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-071 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-072 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-073 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-074 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-075 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-076 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-077 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-078 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-080 | PARTIAL | PARTIAL | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-081 | PARTIAL | PARTIAL | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-082 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-083 | EXISTING | PASS | NOT_RUN | NOT_REQUIRED | PASS |
| AC-084 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | NOT_REQUIRED | NOT_RUN |
| AC-085 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | DEPLOYMENT_AUTHORIZATION_PENDING | BLOCKED |
| AC-086 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | PHYSICAL_PENDING | BLOCKED |
| AC-087 | INHERITED / UNCHANGED | INHERITED FROM LOOP 02 | NOT_RUN | OWNER_SIGNOFF_PENDING | BLOCKED |

All 60 AC IDs remain present in the original acceptance register. The three
previous PASS criteria remain valid on the same source baseline and synthetic
environments; AC-050 and AC-083 are newly verified above. `AC_VERIFIED = 5/60`; this count includes only AC-010, AC-023,
AC-024, AC-050, and AC-083. Physical qualification remains `0/32`.

### Gate disposition

| Gate | Loop 03 disposition | Evidence or blocker |
| --- | --- | --- |
| G00 | BLOCKED | No new owner evidence links the historical screenshot, upload response, runtime artifacts, active DB and managed storage. |
| G01 development | NOT_ADVANCED | No confirmed reliability defect or missing contract was established for a new G01 change. Existing synthetic logo tests remain. |
| G01 qualification | BLOCKED_FOR_FINAL_QUALIFICATION | G00 remains unresolved and full lifecycle/recovery/target evidence is incomplete. |
| G02 development | BOUNDED_FOUNDATION_IMPLEMENTED | Three modes, opt-in settings, S61 migration, API/UI/contracts, measured renderer changes and sample PDFs are implemented and locally tested. |
| G02 qualification | PARTIAL / NOT_PASS | Owner visual approval, broader integration/persistence/recovery qualification and runtime/physical evidence remain. |
| G03 | NOT_STARTED | No authoritative visual-preview work was started. |
| G04 | NOT_STARTED | No printing-UX work was started. |
| G05 | BLOCKED | Requires both tracks and complete integration qualification. |
| G06 | BLOCKED | No qualified release, owner deployment authorization, target verification or physical evidence. |

### Remaining risks and next-loop handoff

The original incident still requires sanitized, user-operated evidence listed in
Loop 02. The smallest unblock is to identify the affected application instance
and provide sanitized upload status/response identity, resolved default branding
ID/reference status, authenticated logo GET status/MIME/size/hash, and the
active database/storage binding. Do not repeat the unchanged database query or
unauthenticated GET. A target-runtime diagnosis remains separate from the
synthetic source behavior.

Next loop should preserve G00/G01 dispositions, continue only with new owner
incident evidence or a concrete independent G01 reliability gap, and complete
G02 qualification follow-up only after reviewing this local slice. Required
follow-up includes restart/restore persistence, broader old-history and
migration compatibility, visual raster inspection when a local renderer is
available, owner approval, and integrated compatibility evidence. Do not begin
G03/G04 until G02 has a coherent reviewed qualification plan. No push, merge,
PR, deployment, production mutation, physical print, or release acceptance was
performed or claimed.

## Loop 04: qualify G02 and advance independent G01 reliability

### Recovered state and repository baseline

Loop 04 continued the existing `codex/inventory-label-v2-loop01` worktree. The
shared checkout remained at `aae607db51ffb6f18e94c529fd1217675c45a81e`; its
untracked `documents.md` was not edited. The two Loop 03 commits and all 60
acceptance IDs were preserved. The feature worktree was clean before Loop 04.

| Item | Verified value |
| --- | --- |
| Configured remote | `origin` → `git@github.com:daoistmadness/operatoros.git` |
| Remote main | `50d4ef83ef1762db015a5009b91adae8a2043b77` (`git ls-remote origin refs/heads/main`) |
| Fresh local `origin/main` | `50d4ef83ef1762db015a5009b91adae8a2043b77` after `git fetch origin main` |
| Execution base | `50d4ef83ef1762db015a5009b91adae8a2043b77`, verified ancestor of feature branch |
| Previous Loop 03 closeout | `8a271b0a2cefdd64c3d2067b917cd1e58c0adbde` |
| Product source | `f8b1a59c57b6a04dfdc4924587512cc64ef95d75` |
| Worktree | `/home/mikhailryu/code/worktrees/operatoros/inventory-label-v2-loop01`, branch `codex/inventory-label-v2-loop01` |
| Migration authority | S61 in `packages/db/src/manifest.ts`; the product migration was implemented in Loop 03 and was not changed in Loop 04 |

The configured origin is the OperatorOS repository; remote main still matches
the previously verified baseline. No PR or CI metadata was needed. No new
owner-provided runtime incident evidence was available.

### Track A — incident and logo reliability

`G00 = BLOCKED`; the original Settings screenshot/upload incident remains
unreproduced and `ROOT_CAUSE = UNVERIFIED`. No affected runtime identity, upload
response, active database/storage binding or authenticated image GET evidence
was supplied. Loop 04 did not repeat unchanged runtime probes or associate a
synthetic database with the screenshot.

Three independently testable source defects were confirmed and fixed:

1. JPEG EXIF orientation was ignored during Inventory label rendering. The
   regression uses asymmetric JPEG fixtures for all eight orientations,
   compares decoded corner colors and checks measured aspect ratio. Before the
   correction, orientation 6 measured as `2.0` rather than `0.5`.
2. V2 `LOGO_AND_NAME` treated a nonempty unrecognized/legacy logo reference as
   no logo and emitted a name-only PDF. The regression reproduced HTTP 200
   where the contract requires an unavailable-image error; current behavior
   returns 503. `NAME_ONLY` still avoids logo-byte retrieval.
3. Branding mutation guards assumed the resolved default always had
   `is_default = 1`. The API also resolves the lowest-ID row when no explicit
   default exists. A failing regression reproduced removal of that fallback
   logo during V2 `LOGO_ONLY` (200 instead of 409); the corrected API protects
   the actual resolved row and revalidates generic updates inside the
   transaction.

The third regression ran red (6 pass, 1 fail; expected 409, received 200), then
green after the guard correction (7 pass, 0 fail). API source inspection found
no other insert/update/delete path for `report_branding_configs`.

Independent G01 tests now cover identical-content deduplication, storage-write
failure preserving the prior valid reference and bytes, database/audit failure
rollback, inventory-record preservation through upload/replacement/removal,
Settings persisted-identity/image retrieval before success feedback, and
actionable configured-but-unavailable errors. These changes do not establish
the historical incident's cause.

### Track B — G02 technical qualification

No S61 schema migration was added. Synthetic migration/recovery tests use the
canonical migration authority and isolated SQLite/data roots:

- A representative S60 database contains synthetic school units, active and
  retired assets, category/funding relationships, branding and managed bytes,
  audit history, and V1 label history. The S60 fingerprint is checked before
  migration; migration returns `MIGRATED`, then `NOOP` on rerun.
- S61 retains the V1 default (`institutional-v1` / `LOGO_AND_NAME`); migration
  does not enable V2 or `LOGO_ONLY`. Fingerprint, migration ledger,
  `PRAGMA integrity_check`, and `PRAGMA foreign_key_check` are checked.
- An isolated application starts on S61, generates a V1 label from old
  history, explicitly activates `LOGO_ONLY`, and generates V2. After a real
  isolated process restart, a new authenticated session reads the setting and
  exact managed-logo SHA-256. Supported encrypted backup and
  `restore-disposable` reconstruct the database/managed bytes; the restored
  app generates the expected V2 label and retains assets, branding, audits and
  mixed V1/V2 history.
- Recovery authority is forward-only for S60→S61. No evidence establishes
  that an S60 application can consume S61. Application rollback remains
  conditional on exact schema compatibility; backup restoration is separate
  and is not claimed as an automatic downgrade.

All four registered template IDs and geometry/orientation remain unchanged.
Tests cover the three modes; missing branding/logo; corrupt bytes;
unrecognized references; required-name errors; multiple-record default
resolution; complete codes/names; fit/glyph diagnostics; starting-slot and
calibration-offset boundaries.

The review package is outside the product tree at
`/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop04-review/`.
It contains 39 actual renderer PDFs, every template/mode/color combination,
synthetic wide/square/tall/transparent/JPEG logos, standard and compact long
name samples, fit diagnostics, structural checks, and per-file SHA-256 hashes.
The 172-character item name fits A4 Standar and correctly returns
`TEXT_DOES_NOT_FIT` for A4 Kompak; a separate 94-character name renders fully
on A4 Kompak. Structural verification passed. Raster visual inspection remains
unavailable because the browser downloaded PDFs and no approved rasterizer was
installed. Owner visual approval is pending; physical qualification remains
`0/32`.

### Product changes and migration impact

Product changes are limited to JPEG orientation normalization, explicit
unavailable-reference errors in V2, transactional protection for the resolved
default logo, authenticated blob retrieval in Settings, and verifying the
persisted branding identity before reporting success. No contracts or product
schema migration changed. There were no production writes/uploads/migrations,
service restarts, deployments, pushes, PRs, or merges.

Product source is commit `f8b1a59c57b6a04dfdc4924587512cc64ef95d75`; the
documentation closeout is a separate commit.

### Verification record

All application data, storage and recovery paths were synthetic and temporary.

| Command | Result |
| --- | --- |
| `cd apps/api && bun test --isolate tests/report-branding-logo.test.ts` | 7 pass, 0 fail; includes the red/green fallback-default regression |
| `cd apps/api && bun test --isolate tests/inventory.test.ts` | 50 pass, 0 fail |
| `cd apps/api && bun test --isolate tests/inventory-label-v2-recovery.test.ts` | 1 pass, 0 fail; migration, restart, backup/restore and generation |
| `cd apps/web && bun test --isolate src/components/settings/InstitutionLogoSettingsCard.test.tsx` | 8 pass, 0 fail |
| `cd apps/web && bun test --isolate src/api/reportBuilder.test.ts` | 5 pass, 0 fail |
| `cd packages/db && bun test --isolate tests/inventory-label-settings-migration.test.ts` | 2 pass, 0 fail |
| `bun run typecheck` | exit 0 across contracts, Excel, DB, UI, API, web and launcher |
| `bun run test` | all workspace packages completed successfully; scripts reported 227 pass, 0 fail across 14 files. This aggregate preceded the final fallback-default guard change; affected API suites and typecheck were rerun afterward. |
| `bun run test:architecture` | 37 pass, 0 fail |
| `bun run check:architecture` | pass; 4,246 source edges, 71 manifest dependencies, zero exceptions |
| `bun --filter @operatoros/web api:check` | `API_GENERATION_DRIFT_NONE`, exit 0 |
| `python3 -m unittest scripts.tests.test_docker_deploy.TestSchemaAwareRollback` | 7 tests, OK |
| `bun .github/scripts/check-markdown-links.ts` | pass |
| `bun .github/scripts/check-markdown-organization.ts` | pass |
| `bun .github/scripts/check-current-developer-docs.ts` | pass |
| `bun /home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop04-review/generate-review-package.ts` with `OPERATOROS_PRODUCT_SOURCE_SHA=f8b1a59c57b6a04dfdc4924587512cc64ef95d75` | generated 39 PDFs against the product commit |
| `bun /home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop04-review/verify-review-package.ts` | `PDFS_VERIFIED=39; STRUCTURAL_CHECKS=PASS; SAME_LONG_NAME=PASS; REQUIRED_DIAGNOSTICS=PASS; RASTER_VISUAL=UNAVAILABLE` |
| `bun /home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop04-review/compare-v1-baseline.ts` | `LEGACY_SAMPLES=5; STRUCTURE_TEXT_PAGE_MATCH=5/5; VISUAL_EQUIVALENCE=UNAVAILABLE` |
| `git diff --check` | pass |

The first aggregate test attempt failed because a test-only relative import
crossed the `@operatoros/db` package boundary. It was changed to the canonical
package export; architecture tests and the later aggregate run passed. No test
was disabled or weakened.

### Acceptance traceability delta

All 60 AC IDs remain in the original register. `PASS` below means complete
synthetic evidence at product source
`f8b1a59c57b6a04dfdc4924587512cc64ef95d75`; target-runtime verification is
`NOT_RUN` for every row. Partial evidence does not close an AC.

| AC | Prior → new final | Implementation / synthetic evidence | Target / owner | Limitation |
| --- | --- | --- | --- | --- |
| AC-010 | PASS → PASS | PNG/JPEG upload; logo API suite, 7 pass | Target NOT_RUN | Synthetic only |
| AC-011 | NOT_RUN → NOT_RUN (partial evidence) | Transparent PNG alpha-mask and monochrome PDF structure checked; inventory suite/package | Target NOT_RUN; physical pending | No raster appearance or black-fill inspection |
| AC-012 | NOT_RUN → PASS | All eight EXIF orientations, decoded corner colors and PDF aspect ratio; inventory suite, 50 pass | Target NOT_RUN | Synthetic JPEGs |
| AC-013 | NOT_RUN → PASS | Exact max bytes, per-axis and total-pixel boundaries plus over-limit cases; logo API suite | Target NOT_RUN | Synthetic fixtures |
| AC-014 | NOT_RUN → NOT_RUN (partial evidence) | SVG/mismatched content-type rejection checked; logo API suite | Target NOT_RUN | Full GIF/WebP/PDF and spoofed-extension matrix not complete |
| AC-015 | NOT_RUN → PASS | Empty, truncated, corrupt and oversized rejection; prior reference preservation; logo API suite | Target NOT_RUN | Synthetic inputs |
| AC-016 | NOT_RUN → NOT_RUN (partial evidence) | Extreme axis and wide/square/tall placement fixtures; logo/inventory suites | Target NOT_RUN | Full extreme-ratio rendered matrix remains |
| AC-017 | NOT_RUN → NOT_RUN (partial evidence) | Corrupt/oversize, DB audit failure and storage-write failure preserve prior logo; logo API suite | Target NOT_RUN | Not every rejected media case checks all prior state |
| AC-020 | NOT_RUN → PASS | Settings refreshes branding identity and retrieves authenticated image before success; UI suite, 8 pass; API integration | Target NOT_RUN | Synthetic component/API evidence |
| AC-021 | NOT_RUN → NOT_RUN (partial evidence) | Refreshed blob preview and digest URL; UI/API tests | Target NOT_RUN | New PDF after replacement and unchanged historic PDF bytes not tested |
| AC-022 | NOT_RUN → NOT_RUN (partial evidence) | `LOGO_ONLY` removal denied; removal works outside required mode; inventory suite | Target NOT_RUN | Full mode-dependent removal matrix incomplete |
| AC-023 | PASS → PASS | DB/audit rollback and storage-write failure preserve old reference/bytes; logo API suite, 7 pass | Target NOT_RUN | Synthetic fault injection |
| AC-024 | PASS → PASS | Managed MIME/size/SHA agrees with canonical bytes and authenticated retrieval; logo API suite | Target NOT_RUN | Synthetic storage |
| AC-025 | NOT_RUN → PASS | Identical content returns same digest/reference; logo API suite | Target NOT_RUN | Synthetic storage |
| AC-026 | NOT_RUN → NOT_RUN (partial evidence) | Concurrent activation/removal and resolved-default mutation guards; inventory/logo suites | Target NOT_RUN | Full concurrent replace/remove matrix incomplete |
| AC-028 | NOT_RUN → PASS | Inventory rows unchanged across logo upload, replacement, removal and re-upload; recovery test, 1 pass | Target NOT_RUN | Synthetic database |
| AC-029 | NOT_RUN → PASS | Setting/logo survive application restart and new authenticated session; recovery test | Target NOT_RUN | No target runtime |
| AC-030 | NOT_RUN → PASS | Backup/restore retains settings, logo hash, assets, branding, audit and history; recovery test | Target NOT_RUN | Synthetic encrypted backup/disposable restore |
| AC-031 | NOT_RUN → PASS | No config, missing/corrupt bytes and legacy reference have explicit mode behavior; inventory suite | Target NOT_RUN | Synthetic fixtures |
| AC-040 | NOT_RUN → PASS | Settings resolved-default ID and Inventory PDF school name agree across multiple records; inventory suite | Target NOT_RUN | Synthetic database |
| AC-041 | NOT_RUN → PASS | UI distinguishes absent/unavailable and shows actionable validation/storage/retrieval errors; UI/API suites | Target NOT_RUN | Synthetic component/API evidence |
| AC-042 | NOT_RUN → PASS | Authenticated blob preview, object URL refresh, duplicate-submit prevention and supersession notice; UI/API suites | Target NOT_RUN | No target browser/cache test |
| AC-043 | NOT_RUN → NOT_RUN (partial evidence) | Staff upload denial, unauthenticated image retrieval denial, admin-only source guards; logo/API suites | Target NOT_RUN | Full direct API authorization matrix incomplete |
| AC-044 | NOT_RUN → PASS | V2 setting activation leaves shared report branding rows and templates unchanged; recovery test | Target NOT_RUN | Synthetic database |
| AC-050 | PASS → PASS | All three V2 modes retain school-unit heading and mode-specific logo/name behavior; inventory suite | Target NOT_RUN | Raster appearance pending |
| AC-051 | NOT_RUN → NOT_RUN (partial evidence) | V1 default retained; five legacy PDFs match text, geometry and measured bounds | Target NOT_RUN | Raster comparison unavailable; PDF hashes vary |
| AC-052 | NOT_RUN → PASS | Administrator activates `LOGO_ONLY`; setting persists through restart/restore; recovery test | Target NOT_RUN | No target approval/runtime |
| AC-053 | NOT_RUN → PASS | Missing/corrupt/legacy required logo fails; `NAME_ONLY` bypasses bytes; missing-name errors tested | Target NOT_RUN | Synthetic fixtures |
| AC-054 | NOT_RUN → PASS | Persisted layout version and old S60 V1 generation remain readable in mixed history; migration/recovery tests | Target NOT_RUN | No prior release runtime tested |
| AC-055 | NOT_RUN → PASS | Full name/code retained or field-specific fit/glyph diagnostic returned; inventory suite and PDF package | Target NOT_RUN | Visual readability unapproved |
| AC-056 | NOT_RUN → NOT_RUN (partial evidence) | Aspect ratio, measured bounds, transparency/monochrome structure checked; inventory suite/package | Target NOT_RUN; owner pending | Raster clipping, overlap and readability not inspected |
| AC-057 | NOT_RUN → PASS | Four template geometries/orientations, starting-slot and legal-offset boundaries; inventory suite | Target NOT_RUN | Synthetic measured renderer |
| AC-058 | BLOCKED → BLOCKED | 39 synthetic PDFs and SHA-256 manifest prepared | Owner approval PENDING | Raster inspection unavailable; actual PDFs await owner review |
| AC-080 | NOT_RUN → PASS | S60→S61 preservation, idempotent rerun, fingerprint and integrity/FK checks; migration/recovery tests | Target NOT_RUN | Synthetic database |
| AC-081 | NOT_RUN → PASS | V1 route/render compatibility and generated API contract checked; API tests and `api:check` | Target NOT_RUN | No deployed client/runtime |
| AC-082 | NOT_RUN → NOT_RUN (partial evidence) | Forward-only migration and backup recovery authority reviewed; rollback suite, 7 pass | Target NOT_RUN | S60 app on S61 remains unqualified |
| AC-083 | PASS → PASS | Workspace regressions and Inventory suite preserve registration/lifecycle paths | Target NOT_RUN | Final fallback guard verified in focused suites |

Twenty new criteria now have complete synthetic evidence; five prior PASS
criteria remain supported. `AC_VERIFIED = 25/60`. Partial rows remain
`NOT_RUN`; AC-058 remains `BLOCKED`. Physical qualification remains `0/32`.

### Loop 04 gate disposition

| Gate | Loop 04 disposition | Evidence or blocker |
| --- | --- | --- |
| G00 | BLOCKED | No affected-runtime identity or sanitized owner trace; historical cause unverified. |
| G01 development | IMPLEMENTED — bounded reliability fixes | Three evidence-backed current-source defects corrected; no historical incident fix claimed. |
| G01 synthetic qualification | PARTIAL | Admission/storage/UI coverage advanced; concurrency/input-preservation and target cases remain. |
| G01 final qualification | BLOCKED_FOR_G00_AND_RUNTIME_EVIDENCE | Historical cause and target behavior unavailable. |
| G02 implementation | COMPLETE — V2 foundation retained | Three modes, opt-in V2 and S61 schema retained; only focused reliability corrections were made. |
| G02 automated qualification | PARTIAL | Migration, restart/restore, compatibility modes, fit diagnostics, geometry and API contracts pass synthetically; raster overlap/clipping evidence unavailable. |
| G02 raster visual inspection | UNAVAILABLE | Browser downloads PDFs; no approved rasterizer. |
| G02 owner visual approval | PENDING | Owner has not reviewed/approved the package. |
| G02 final qualification | BLOCKED | Owner visual/raster and shared integration/target evidence remain. |
| G03 | NOT_STARTED; recommend isolated development eligibility next loop | Renderer/mode/schema/API contracts are stable for isolated work; this is not G02 final approval. |
| G04 | NOT_STARTED | No printing UX work started. |
| G05 | BLOCKED | G00/G01 final qualification and G02 visual/integration evidence remain. |
| G06 | BLOCKED | Target, physical, release and owner authorization gates remain. |

### Remaining blockers and next-loop handoff

For G00, the owner action remains to identify the affected instance and provide
sanitized upload status/response identity, resolved branding ID/reference
state, authenticated logo retrieval status/MIME/size/hash, and active
database/storage binding. Do not repeat unchanged runtime probes.

For G02, inspect the actual PDFs in the Loop 04 review package with an approved
viewer/raster tool and provide visual approval or specific corrections.
Physical qualification remains separate. Next loop may begin isolated G03
implementation while preserving G00/G01 final blockers and keeping G05/G06
blocked. No production mutation, PR, push, merge, deployment, physical print or
release acceptance occurred.

## Loop 05: authoritative visual preview and consistency

```text
LOOP_DISPOSITION = G03_TECHNICAL_QUALIFICATION_PASS_SYNTHETIC
SELECTED_SCOPE = G03_VISUAL_PREVIEW_AND_PREVIEW_TO_FINAL_CONSISTENCY
REMOTE_MAIN_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77
EXECUTION_BASE_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77
PRODUCT_SOURCE_SHA = 82d7c880f8730a58071e84eeb28de53bfbb32c17
TESTED_TREE_SHA = a36c6df8657641a8d290a6fe39c5d133a8113f51 (test-only additions after PRODUCT_SOURCE_SHA)
END_SHA = FINAL_LOOP_05_LEDGER_CLOSEOUT_COMMIT (exact SHA in final report)
WORKTREE = /home/mikhailryu/code/worktrees/operatoros/inventory-label-v2-loop01
BRANCH = codex/inventory-label-v2-loop01
LOCAL_COMMITS_CREATED = 4_PRODUCT_AND_TEST_COMMITS; 2_LEDGER_COMMITS (initial summary and final closeout); 6_TOTAL
G00 = BLOCKED
G01_DEVELOPMENT = IMPLEMENTED_IN_LOOP_04
G01_SYNTHETIC_QUALIFICATION = PARTIAL
G01_FINAL_QUALIFICATION = BLOCKED_FOR_G00_AND_TARGET_EVIDENCE
G02_IMPLEMENTATION = COMPLETE_RETAINED
G02_AUTOMATED_QUALIFICATION = PARTIAL
G02_RASTER_VISUAL_INSPECTION = UNAVAILABLE
G02_OWNER_VISUAL_APPROVAL = PENDING
G02_FINAL_QUALIFICATION = PARTIAL
G03_IMPLEMENTATION = COMPLETE
G03_AUTOMATED_QUALIFICATION = PASS_SYNTHETIC
G03_RASTER_VISUAL_INSPECTION = UNAVAILABLE
G03_OWNER_VISUAL_APPROVAL = PENDING
G03_TECHNICAL_GATE = PASS_WITH_SYNTHETIC_EVIDENCE
G04 = NOT_STARTED
G05 = BLOCKED
G06 = BLOCKED
ROOT_CAUSE = UNVERIFIED
S61_MIGRATION = PASS_SYNTHETIC_IN_LOOP_04; UNCHANGED
S61_RESTART_PERSISTENCE = PASS_SYNTHETIC_IN_LOOP_04; UNCHANGED
S61_BACKUP_RESTORE = PASS_SYNTHETIC_IN_LOOP_04; UNCHANGED
S61_SUPPORTED_RECOVERY = PARTIAL_FORWARD_ONLY; UNCHANGED
SCHEMA_CHANGES = NONE
AC_VERIFIED = 32/60
PHYSICAL_QUALIFICATION = 0/32
PRODUCTION_MUTATIONS = NONE
PR_CI_DEPLOYMENT = NONE
FINAL_RELEASE_ACCEPTANCE = PENDING
```

### Repository baseline and recovered state

Loop 05 continued the existing isolated branch and retained the four earlier
local commits. Before implementation, the worktree was clean at
`c07a810bdbf30e08ed70af1a817ee67654e2a29e`. The configured origin was
`git@github.com:daoistmadness/operatoros.git`. `git fetch --no-tags origin main`
and `git ls-remote origin refs/heads/main` both verified
`50d4ef83ef1762db015a5009b91adae8a2043b77`; the selected execution base is that
fresh `origin/main`, an ancestor of the feature branch. The shared checkout
remained at `aae607db51ffb6f18e94c529fd1217675c45a81e`; its unrelated untracked
`documents.md` was not changed. The branch is local only; no PR, CI run, push,
merge, release artifact or deployment was created.

The branch's prior implementation is retained: S61 settings with V1 defaults,
administrator opt-in for V2, all three header modes, four template geometries,
the measured PDF renderer, logo-integrity behavior and the Loop 04 resolved-
default mutation protection. The Loop 04 S61 migration/restart/backup evidence
and 39-PDF review package were preserved. No new owner-provided incident or
target-runtime evidence was available, and no denied or unchanged runtime
probe was repeated.

The prompt-named `operatoros-inventory-v2-full-plan.md` and
`operatoros-inventory-v2-handover.md` were not present in the recovered
worktree, repository checkout or targeted attachment/artifact search. The
available earlier attached Inventory Label V2 plan's G03 and acceptance
sections, this Loop 05 directive, repository instructions, source and latest
ledger were used. This unavailable historical handover is a documentation
lineage limitation; it did not block the explicitly bounded G03 scope.

### G03 implementation

The existing JSON `POST /api/inventory/labels/preview` remains available with
its prior response semantics. A fitting V2 response adds a signed
`preview_token`. A new authenticated `POST /api/inventory/labels/preview-pdf`
returns an inline PDF generated by the existing authoritative measured
renderer. The response is `application/pdf` and `Cache-Control: no-store`; it
does not write official generation history, generation audit, physical
confirmation or replacement-completion state.

The stateless HMAC token is bound to the actor and a server-resolved snapshot.
The snapshot includes the ordered asset IDs (including repeats), resolved
rendered fields and master data, originating school-unit values, branding
identity/name, mode-sensitive managed-logo bytes and hash, V2 settings and
renderer version, template geometry, start slot, offsets, output flags and
replacement source context. `NAME_ONLY` does not retrieve or fingerprint logo
bytes. No client-supplied asset content or digest is trusted. Final V2
generation requires a current token; legacy V1 callers can continue without
one. Invalid, stale and missing preview state returns stable 409 codes with
renewal guidance.

The API resolves and validates an authoritative snapshot before rendering,
checks for drift after asynchronous logo work, and checks again inside the
immediate transaction that persists generation history and mandatory audit.
The same immutable resolved snapshot feeds fit checks and rendering. An audit
failure rolls the history write back and returns no PDF. The implementation
does not claim exactly-once delivery; a lost final response remains an
uncertain outcome. Existing 300-asset, 32 KiB manifest, 10 MiB PDF and two
active-render limits remain in force. The UI obtains the actual preview blob,
shows it in the dialog, requires a current preview before final download,
renews after stale-state responses, and releases preview/download object URLs.
No schema, database migration, durable preview store or dependency was added.

The accepted OpenAPI document and generated web types include the new route and
error contracts. `CHANGELOG.md` has an Unreleased entry. No G04 print/history/
calibration redesign or new product scope was started.

### G03 and affected G01/G02 verification

All tests used isolated synthetic SQLite and managed-file roots. No target
runtime was tested. Exact product source is `82d7c880f8730a58071e84eeb28de53bfbb32c17`;
the final API test tree is `a36c6df`.

| Command | Exit | Result and evidence |
| --- | ---: | --- |
| In `apps/api`: `bun test --isolate tests/inventory.test.ts` with `OPERATOROS_LABEL_PREVIEW_ARTIFACT_DIR=/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop05-preview` | 0 | 61 passed, 0 failed on test tree `a36c6df`. Covers 0/1/299/300/301 IDs, exact 32 KiB/32 KiB+1 manifest boundary, preview equivalence, stale/tamper, race, authorization, history/audit and resource limits. Generated actual preview PDFs, including ordered two-page logo output. |
| In `apps/api`: `bun test --isolate tests/inventory.test.ts -t 'keeps preview asset, manifest, PDF, and concurrent-render bounds|binds LOGO_ONLY previews to the actual managed-logo content'` | 0 | 2 passed on test tree `a36c6df`. Covers 0/1/299/300/301 IDs, 25-page output, exact manifest and PDF boundaries, 429 concurrency cap, logo on each page and cross-page asset order. |
| `bun --filter @operatoros/api test` | 0 | 554 passed, 0 failed, 22,459 assertions, 83 files; full API suite passed twice on product source `82d7c880`. Later test-only resource refinements were covered by the final 61-test Inventory suite on `a36c6df`. |
| In `apps/api`: `bun test --isolate tests/inventory-label-v2-recovery.test.ts` | 0 | 1 passed on the retained Loop 04 S61 synthetic migration/restart/backup/restore flow; updated to preflight and submit V2 preview token after restart and restore. Full API suite also includes this test. |
| In `apps/api`: `bun test apps/api/tests/openapi-contract.test.ts` | 0 | 1 passed, 109 assertions; route/request/error contract matches the accepted OpenAPI spec. |
| In `apps/web`: `bun test --isolate src/pages/InventoryManagement.test.tsx` | 0 | 20 passed; preview invalidation, stale renew, retrieval errors, download gating and URL cleanup. |
| `bun run --filter @operatoros/api typecheck && bun run --filter @operatoros/contracts typecheck && bun run --filter @operatoros/web typecheck` | 0 | All three typechecks passed on product source `82d7c880`. |
| `bun run lint` | 0 | Passed on product source `82d7c880`. |
| `bun run check:architecture && bun run check:typebox && bun run check:contracts` | 0 | Architecture, TypeBox resolution and contract boundaries passed. |
| `bun --filter @operatoros/web api:check` | 0 | `API_GENERATION_DRIFT_NONE`. |
| `git diff --check` | 0 | Passed before ledger closeout; rerun with final docs checks below. |

The initial rerun of the resource test used the deliberately oversized ID in
its concurrency case and failed its expectation. The fixture was corrected to
use a normal-length ID; the focused test and full Inventory suite then passed.
This was a test-fixture issue, not a product-source failure. No test was
weakened or skipped.

### PDF review artifacts and visual limits

Actual PDF response artifacts are outside the product tree at
`/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop05-preview/`.
The package contains one color `LOGO_ONLY` PDF per registered template, a
monochrome `LOGO_ONLY` Labelindo No. 103 PDF, and `NAME_ONLY` PDFs for all four
templates. Template page count/dimensions, text, embedded synthetic image and
no-history behavior are covered by tests. `README.md` identifies tested source
and limitations; `SHA256SUMS` records all ten artifact hashes. The Loop 04
39-PDF package remains intact with legacy/V2 comparisons, long-name examples
and additional logo/output fixtures.

No approved PDF rasterizer/viewer was installed (`pdftoppm`, `pdftocairo`,
`mutool`, `mupdf`, `qpdf`, `gs` and `magick` were not available). Raster
inspection is therefore `UNAVAILABLE`, not PASS. Owner digital approval,
target-runtime evidence and physical print qualification remain pending.

### Acceptance traceability delta

The denominator remains 60 and all IDs are retained. The ledger's previous
recorded count was 25/60. This loop adds six fully verified synthetic G03
criteria and completes AC-076's directly affected generation/history/audit
contract, for 32/60 recorded PASS. The inherited 25 remain attributed to the
Loop 04 evidence and source revision; this count does not represent a new
independent retest of every inherited criterion. Target-runtime verification
remains `NOT_RUN` for each changed row. Owner approval and physical status are
tracked separately.

| AC | Previous final | Implementation | Synthetic evidence / tested source | Target | Owner/physical | New final and limitation |
| --- | --- | --- | --- | --- | --- | --- |
| AC-060 | NOT_RUN | COMPLETE | `inventory.test.ts`: preserved JSON preflight, token and visual-PDF route; preview/final extracted text, page geometry and page commands match; all four template PDFs; source `82d7c880`, test tree `a36c6df` | NOT_RUN | Owner digital review pending; physical not required here | PASS, synthetic only |
| AC-061 | NOT_RUN | COMPLETE | Inventory API tests compare generation/audit counts before and after preview; no physical confirmation is created; source `82d7c880` | NOT_RUN | Owner digital review pending; physical not required here | PASS, synthetic only |
| AC-062 | NOT_RUN | COMPLETE | Tampered token and stale asset/master/branding ID/name/logo bytes/settings/mode/template/order/slot/options/replacement context return stable invalid/stale conflicts; source `82d7c880` | NOT_RUN | Owner digital review pending; physical not required here | PASS, synthetic only |
| AC-063 | NOT_RUN | COMPLETE | Async pre-render and in-transaction race regressions reject stale snapshots; injected audit failure leaves no new history/audit record and returns no PDF; source `82d7c880` | NOT_RUN | Owner digital review pending; physical not required here | PASS, synthetic only; lost-response delivery remains uncertain |
| AC-064 | NOT_RUN | COMPLETE | 0/1/299/300/301 IDs checked across preflight/preview; 300 labels produce 25 pages; 32 KiB manifest passes and +1 byte returns 413; 10 MiB predicate boundary and +1 reject; concurrency cap returns 429; source `82d7c880`, test tree `a36c6df` | NOT_RUN | Owner digital review pending; physical not required here | PASS, synthetic only |
| AC-065 | NOT_RUN | COMPLETE | Repeated IDs across pages; ordered two-page `LOGO_ONLY` PDF places logo on both pages and keeps the second asset on page two; 25-page bounded PDF, output-size cap and no persistent preview state; source `82d7c880`, test tree `a36c6df` | NOT_RUN | Owner digital review pending; physical not required here | PASS, synthetic only; bounded by existing render/input/output caps, without heap profiling |
| AC-076 | NOT_RUN | COMPLETE | Matching final output/history/audit, null physical confirmation after generation, history/audit rollback on persistence failure, bounded generation history; source `82d7c880` | NOT_RUN | Owner digital review pending; physical not required here | PASS, synthetic only; no exactly-once delivery claim |

No other AC final disposition changed. AC-058 remains blocked on owner approval;
AC-011, AC-056 and other visual/physical criteria remain open. Physical
qualification remains `0/32`.

### Loop 05 gate disposition and handoff

| Gate | Loop 05 disposition | Evidence or blocker |
| --- | --- | --- |
| G00 | BLOCKED | Historical logo incident still lacks affected-runtime identity and sanitized owner trace; root cause remains unverified and unreproduced. |
| G01 development | IMPLEMENTED — Loop 04 fixes retained | Loop 05 made no unrelated logo reliability changes. |
| G01 synthetic qualification | PARTIAL | Prior synthetic work retained; remaining lifecycle and broad matrix are incomplete. |
| G01 final qualification | BLOCKED | G00 and target-runtime evidence remain unresolved. |
| G02 implementation | COMPLETE — retained | S61, V1 defaults, V2 opt-in, three modes and renderer retained. |
| G02 automated qualification | PARTIAL | Loop 04 synthetic migration/restart/restore evidence retained; complete cross-track and legacy raster evidence remain. |
| G02 raster visual inspection | UNAVAILABLE | No approved local PDF rasterizer/viewer. |
| G02 owner visual approval | PENDING | Owner has not approved generated samples. |
| G02 final qualification | PARTIAL / BLOCKED | Owner visual approval, target/integration and full compatibility evidence remain. |
| G03 implementation | COMPLETE | Authenticated visual PDF preview and server-enforced V2 preview-to-final consistency implemented. |
| G03 automated qualification | PASS — SYNTHETIC | Authoritative renderer, staleness, async race, history/audit atomicity, auth and limits passed locally. |
| G03 raster visual inspection | UNAVAILABLE | Actual PDFs are packaged; no approved rasterizer was available. |
| G03 owner visual approval | PENDING | Synthetic PDFs await owner-side digital review. |
| G03 technical gate | PASS — ISOLATED SCOPE | Defined synthetic engineering criteria pass; this is not target, physical or release acceptance. |
| G04 | NOT_STARTED | No G04 product implementation. |
| G05 | BLOCKED | G00/G01/G02 qualification and shared integration/release evidence remain. |
| G06 | BLOCKED | Target, physical, release and separate deployment authorization gates remain. |

No schema delta, production mutation, PR, CI run, deployment, owner sign-off,
physical print or release acceptance occurred. The next bounded work package is
G04 only after this G03 slice is reviewed; preserve G00/G01/G02 follow-ups and
do not treat the G03 synthetic gate as closing G05/G06. The smallest G00 owner
action remains providing the affected application instance and sanitized
upload status/response, resolved branding identity/reference, authenticated
logo retrieval status/MIME/size/hash, and actual database/storage binding.

## Loop 06: Implement bounded inventory label printing workflow

```text
LOOP_DISPOSITION = G04_IMPLEMENTED_TECHNICAL_QUALIFICATION_PARTIAL
SELECTED_SCOPE = G04_PRINTING_WORKFLOW_SELECTION_BATCHING_HISTORY_CALIBRATION
REMOTE_MAIN_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77
REMOTE_MAIN_FRESHNESS = VERIFIED_BY_TARGETED_FETCH_AND_LS_REMOTE
SHARED_CHECKOUT_SHA = aae607db51ffb6f18e94c529fd1217675c45a81e
EXECUTION_BASE_SHA = 50d4ef83ef1762db015a5009b91adae8a2043b77
PREVIOUS_PRODUCT_SOURCE_SHA = 82d7c880f8730a58071e84eeb28de53bfbb32c17
PREVIOUS_TESTED_TREE = a36c6df8657641a8d290a6fe39c5d133a8113f51
PRODUCT_SOURCE_SHA = 223e387feaad8737cadeb8561f13d4b9f6fe899f
PRODUCT_SOURCE_TREE = b77ee78ca6ef2e21e7c5ec2d5107a60dd35d894b
TEST_VERIFICATION_SHA = 3dbf547675537f0feb2b44f276ad26a5db4e631d
TESTED_TREE_SHA = f595f183020e2a2e49dea05dbf35a0642c1fcf53
END_SHA = 3dbf547675537f0feb2b44f276ad26a5db4e631d (product source plus test-only verification commit; ledger closeout is a separate documentation commit)
BRANCH = codex/inventory-label-v2-loop01
WORKTREE = isolated feature worktree; clean after ledger closeout
LOCAL_COMMITS_CREATED = 223e387feaad8737cadeb8561f13d4b9f6fe899f, 3dbf547675537f0feb2b44f276ad26a5db4e631d, plus the ledger closeout commit
G00 = BLOCKED
G01_DEVELOPMENT = IMPLEMENTED; retained
G01_SYNTHETIC_QUALIFICATION = PARTIAL
G01_FINAL_QUALIFICATION = BLOCKED
G02_IMPLEMENTATION = COMPLETE; retained
G02_AUTOMATED_QUALIFICATION = PARTIAL
G02_OWNER_VISUAL_APPROVAL = PENDING
G03_IMPLEMENTATION = COMPLETE; retained
G03_AUTOMATED_TECHNICAL_QUALIFICATION = PASS_SYNTHETIC_ISOLATED
G03_OWNER_VISUAL_APPROVAL = PENDING
G04_IMPLEMENTATION = COMPLETE_FOR_BOUNDED_SLICE
G04_TECHNICAL_QUALIFICATION = PARTIAL
G04_RASTER_VISUAL_INSPECTION = UNAVAILABLE
G04_OWNER_VISUAL_APPROVAL = PENDING
G05 = BLOCKED
G06 = BLOCKED
S61_MIGRATION = INHERITED_LOOP04_SYNTHETIC_EVIDENCE; NOT_CHANGED_OR_RERUN
S61_RESTART_PERSISTENCE = INHERITED_LOOP04_SYNTHETIC_EVIDENCE; NOT_CHANGED_OR_RERUN
S61_BACKUP_RESTORE = INHERITED_LOOP04_SYNTHETIC_EVIDENCE; NOT_CHANGED_OR_RERUN
S61_SUPPORTED_RECOVERY = PARTIAL_FORWARD_ONLY; NO_DOWNGRADE_ATTEMPTED
ROOT_CAUSE = UNVERIFIED
AC_VERIFIED = 34/60
PHYSICAL_QUALIFICATION = 0/32
PRODUCT_CODE_CHANGES = SELECTION_MANIFEST_AND_G04_PRINTING_WORKFLOW
SCHEMA_CHANGES = NONE
PRODUCTION_MUTATIONS = NONE
PRS_CREATED = NONE
CI_RUNS = NONE
DEPLOYMENT = NONE
ARTIFACT_PACKAGE = /home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop06
FINAL_RELEASE_ACCEPTANCE = PENDING
```

### Repository recovery and authority

The feature worktree was recovered at Loop 05 ledger closeout
`564fe4021f835197a9d709e926f7fe4507226a68`, on
`codex/inventory-label-v2-loop01`, with a clean initial working tree and ten
commits ahead of `origin/main`. Its remote is
`git@github.com:daoistmadness/operatoros.git`. Targeted remote discovery
(`git fetch --no-tags origin main` and `git ls-remote origin refs/heads/main`)
verified remote main and fresh `origin/main` at
`50d4ef83ef1762db015a5009b91adae8a2043b77`; the execution base is the same
commit and is an ancestor of the feature branch. The product commit's parent is
the prior ledger closeout; the product and test-only commits bring the branch to
twelve commits ahead of main. The primary shared checkout remains at
`aae607db51ffb6f18e94c529fd1217675c45a81e`; its unrelated untracked
`documents.md` was not touched.

The supplied consolidated `operatoros-inventory-v2-full-plan.md` and
`operatoros-inventory-v2-handover.md` were not present in the repository or
available local artifact search. The missing documents were requested earlier
but were not supplied. This loop proceeded only within the explicit Loop 06
scope, root `AGENTS.md`, repository documentation, and the latest execution
ledger. No assertion is made that the missing documents were read. The ledger
retains all 60 acceptance IDs and all 32 physical scenarios.

### G03 entry reconciliation

No new G03 product defect was established. The existing server preflight
intentionally issues an actor-bound token before the visual-PDF request. That
token establishes server-side snapshot consistency; it does not prove that a
person viewed the preview. The supported V2 UI separately retrieves the actual
PDF and enables final generation only while a preview for the matching request
is current. Final generation re-resolves and verifies authoritative inputs on
the server. Legacy V1 callers retain their supported behavior. This contract
was kept; no token redesign, durable preview state, database table, or
renderer was added. Direct API use can request a consistent snapshot without
proving human visual review, so owner review remains separate.

The actor binding, server canonicalization, current asset/master-data values,
branding identity, mode-sensitive managed-logo hash (with no logo-byte
retrieval for `NAME_ONLY`), layout/template/settings, ordered IDs and repeats,
slot/offset/output settings, and replacement context remain in the existing
snapshot contract. The current API tests exercise the exact shared admission
boundary across JSON preflight, preview PDF and final generation: three
concurrent operations return two `200` responses and one `429`, with one
successful generation record. AC-064/065 and AC-076 were revalidated by the
current Inventory/OpenAPI and full API tests. AC-076's responsible actor,
generation record, transactional audit, and separately idempotent physical
confirmation remain supported. No production or target-runtime observation
was made.

### G04 implementation

- Added authenticated `POST /api/inventory/labels/selection-manifest`. It uses
  the existing inventory filter semantics and `created_at DESC, id DESC`
  order for `FILTERS`; `IDS` resolution preserves requested order and
  intentional repeats. It reports missing IDs rather than silently dropping
  them. It uses the existing `view_inventory` capability and bounds a
  resolved selection at 11,700 records.
- Added explicit `SELECTED`, `CURRENT_PAGE`, and `ALL_FILTERED` operator scopes.
  A changed selection/filter invalidates the verified manifest and requires
  re-resolution. “Halaman ini” is labeled separately from all filtered results.
- Added a bounded planner that preserves order and repeats, aligns batch
  boundaries to sheet capacity where constraints permit, starts later batches
  at slot one, and limits each generation by 300 IDs, 32 KiB serialized
  history manifest, and 300 pages. When a PDF request returns the existing
  resource-limit response, the operator sees an explicit smaller-plan action;
  every re-planned batch gets a fresh preview and token. Total resolved
  selection is bounded to 11,700.
- Added distinct print, history, and calibration views; label count, template,
  header mode, starting slot, sheet/batch count, final-sheet open slots, and
  100% Actual Size guidance; actionable fit, missing-asset, stale-preview,
  limit, generation, and uncertain-outcome messages; and preview object-URL
  cleanup.
- Added batch outcome states for generated, failed, and uncertain outcomes.
  A lost or server-error response remains uncertain, history is scanned before
  retry, and absence from the scanned history does not prove failure. Retry
  after uncertainty requires an explicit duplicate-risk acknowledgment. The
  UI does not claim exactly-once generation or physical printing.
- Kept existing generation history, confirmation and replacement endpoints;
  added regression coverage rejecting whitespace-only replacement reasons
  without creating a generation. No schema, migration, database, renderer,
  dependency, credential, or production change was made.

The local product commit is
`223e387feaad8737cadeb8561f13d4b9f6fe899f` (tree
`b77ee78ca6ef2e21e7c5ec2d5107a60dd35d894b`). The commit updates 14 files,
including the changelog, contracts/OpenAPI, API, frontend, tests, and browser
smoke coverage. No G05/G06 implementation was started.

### Verification evidence

All repository API/web tests used isolated synthetic databases, sessions,
assets, and storage. The full affected-package run was executed on the G04
working tree before the product commit; the committed product files match the
tested behavior. The subsequent normalization removed only extra blank lines at
EOF in three new files. The focused API suite and initial 30-test web suite
were rerun against the exact product commit. An additional 413-replan
regression was then tested on test-only commit `3dbf547` (tree `f595f183`). No
target-runtime evidence is implied.

| Check | Command | Exit | Result |
| --- | --- | ---: | --- |
| API selection, inventory, generation, history, replacement, resource and OpenAPI regressions | From `apps/api`: `bun test --isolate tests/inventory.test.ts tests/openapi-contract.test.ts` | 0 | 63 passed, 0 failed across 2 files on product commit `223e387`, including exact mixed preflight/preview/generation concurrency boundary and whitespace-only replacement rejection. |
| Frontend workflow and batching | From `apps/web`: `bun test --isolate src/pages/InventoryManagement.test.tsx src/lib/inventory/label-batching.test.ts` | 0 | 30 passed, 0 failed on product commit `223e387`; after adding the explicit 413 replan regression, 31 passed, 0 failed across 2 files on test-only commit `3dbf547`. |
| Actual browser/API printing flow | `OPERATOROS_E2E_GREP='@inventory-label-printing|@data-reset' OPERATOROS_LABEL_EVIDENCE_DIR=/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop06 make e2e-smoke` | 0 | Backend 8/8 and web 4/4; synthetic asset resolved through the UI, actual PDF preview created without history, final generation recorded with `physical_print_confirmed_at = null`; evidence PDFs and manifest written. |
| Actual browser/API history flow | `OPERATOROS_E2E_GREP='@inventory-label-history|@data-reset' make e2e-smoke` | 0 | Backend 8/8 and web 4/4; history, replacement and confirmation flow passed, including the History view. |
| Affected-package gate | `mise run check:affected` | 0 | 14/14 Turbo tasks succeeded. Full API suite: 555 passed, 0 failed, 22,516 assertions, 83 files. `affected_base=origin/main` at `50d4ef83`; script reported working-tree changes are not represented by commit refs. |
| API typecheck | `bun run --filter @operatoros/api typecheck` | 0 | Passed. |
| Contracts typecheck | `bun run --filter @operatoros/contracts typecheck` | 0 | Passed. |
| Web typecheck | `bun run --filter @operatoros/web typecheck` | 0 | Passed on the test-only verification commit. |
| Lint | `bun run lint` | 0 | Passed on the test-only verification commit. |
| Architecture, TypeBox, contract boundaries | `bun run check:architecture && bun run check:typebox && bun run check:contracts` | 0 | All three checks passed. |
| OpenAPI generation drift | `bun --filter @operatoros/web api:check` | 0 | `API_GENERATION_DRIFT_NONE`. |
| Documentation | `bun .github/scripts/check-markdown-links.ts && bun .github/scripts/check-markdown-organization.ts && bun .github/scripts/check-current-developer-docs.ts` | 0 | All three passed on the Loop 06 ledger working tree before its documentation commit. |
| Staged product diff integrity | `git diff --cached --check` | 0 | Passed after correcting extra final blank lines. |

Two earlier `mise run check:affected` attempts exited 1 with 554 API tests
passing and one OpenAPI contract failure: the newly added selection-manifest
route was absent from the accepted OpenAPI document. The accepted request
schema and route were added, web API types regenerated, and `api:check` returned
`API_GENERATION_DRIFT_NONE`; the final affected-package run then passed 555/555
API tests. No existing contract assertion was weakened.

A web unit-test command was first invoked from the repository root instead of
`apps/web`; it exited 1 with 24 failures because `window` was undefined under
the root Node test context. This did not exercise the workspace's configured
browser environment. The corrected `apps/web` command first passed 30/30 tests
on the product commit. After adding the 413 regression, the same command
passed 31/31 on the test-only verification commit.

### PDF evidence and review limits

The external package is
`/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop06/`.
It contains actual preview/final PDF response bytes from the synthetic browser
flow, `manifest.json`, `README.md`, and `SHA256SUMS`. Hash verification with
`sha256sum -c SHA256SUMS` passed for all four files. Both PDFs are 1,197 bytes
and SHA-256
`bc1d646a564841f5400931168e45821379d49286d9aac5bb49539bdd08686738`; the
manifest hash is
`aa9d041249c2367114fcb6b54c34f9763d478792642c569c414965eb64d35bbf`.

The Loop 04 39-PDF owner-review package and Loop 05 package were preserved;
Loop 05's ten recorded hashes were previously verified. The prior approved
rasterizer discovery found no installed `pdftoppm`, `pdftocairo`, `mutool`,
`mupdf`, `qpdf`, `gs`, or `magick`; no raster inspection is claimed here. The
new PDF pair qualifies actual endpoint output and matching inputs only. It does
not establish visual approval, target behavior, or physical printing.

### Acceptance traceability delta

The denominator remains 60, with all IDs retained. The previous recorded
count was 32/60 from Loop 05. This loop newly qualifies AC-077 and AC-078 on
synthetic API evidence, bringing the recorded count to 34/60. AC-070 through
AC-075 have implementation evidence but remain PARTIAL because this loop did
not complete the full accessibility, page-change, skipped-slot placement,
uncertain multi-batch and calibration-PDF qualification matrix. AC-064,
AC-065 and AC-076 retain their previous PASS and were revalidated by current
source tests as noted above. Target status remains NOT_RUN; owner and physical
status are separate.

| AC | Previous final | Implementation | Synthetic evidence / tested source | Target | Owner / physical | New final and limitation |
| --- | --- | --- | --- | --- | --- | --- |
| AC-064 | PASS (Loop 05) | COMPLETE | Loop 05 resource matrix retained; current `inventory.test.ts` tests exact shared two-operation admission cap across preflight, PDF preview, and final generation; source `223e387` | NOT_RUN | Owner visual pending; no physical test required for API boundary | PASS; synthetic only, no heap profiling |
| AC-065 | PASS (Loop 05) | COMPLETE | Loop 05 multi-page order, repeated IDs, logo placement and output bounds retained; current full API and Inventory suites pass; source `223e387` | NOT_RUN | Owner visual pending; physical separate | PASS; synthetic bounded renderer only |
| AC-070 | NOT_RUN | COMPLETE | `InventoryManagement.test.tsx` verifies separate print/history/calibration task views; history and print browser smoke flows pass; source `223e387` | NOT_RUN | Owner UI review pending; no physical evidence | PARTIAL; keyboard/focus and full empty/error/accessibility matrix incomplete |
| AC-071 | NOT_RUN | COMPLETE | API tests verify filter order, repeats, missing IDs, authorization and invalid scope; UI tests distinguish selected/current page/all-filtered and re-resolve filters; selected-scope E2E; source `223e387` | NOT_RUN | Owner review pending | PARTIAL; no browser E2E for every scope and page-change boundary |
| AC-072 | NOT_RUN | COMPLETE | Planner tests cover all four capacities, 620 labels with slot offset, page totals, 301-label batches and 32 KiB splitting; source `223e387` | NOT_RUN | Owner review pending | PARTIAL; complete template/start-slot change matrix not qualified |
| AC-073 | NOT_RUN | COMPLETE | Existing renderer tests cover `starting_index=2`, offsets and slot assignment; planner applies first slot only to first batch; source `223e387` | NOT_RUN | Owner digital review and physical printing pending | PARTIAL; PDF skipped-slot emptiness/placement not independently inspected |
| AC-074 | NOT_RUN | COMPLETE | Planner tests ID/page/manifest limits and split ordering; UI test on `3dbf547` injects final-generation 413, confirms explicit replan and a fresh token for the smaller manifest; other batching/uncertain-response tests on `223e387` | NOT_RUN | Owner review pending | PARTIAL; multi-batch partial failure is component-tested, not exercised in browser E2E |
| AC-075 | NOT_RUN | COMPLETE | UI surfaces fit/missing/stale/resource/generation states and preserves history/calibration views; history browser flow passes; source `223e387` | NOT_RUN | Owner digital review pending | PARTIAL; calibration PDF and full diagnostic matrix remain unqualified |
| AC-076 | PASS (Loop 05) | COMPLETE | Actor metadata, generation/history/audit transaction, no physical confirmation at generation, and audit-failure rollback remain covered by current API suite; source `223e387` | NOT_RUN | Owner visual pending; physical remains separate | PASS; synthetic only, no exactly-once delivery claim |
| AC-077 | NOT_RUN | COMPLETE | Current API integration test verifies idempotent confirmation, allowed source-manifest replacement, invalid unrelated asset, whitespace-only reason rejection without history mutation, and successful required-reason replacement; source `223e387` | NOT_RUN | Physical printing remains 0/32 | PASS; API semantics synthetic only |
| AC-078 | NOT_RUN | COMPLETE | Current API test caps generations at 500, preserves all 500 paginated history records, confirms evicted generation's administrative audit remains, and verifies failed persistence atomicity; source `223e387` | NOT_RUN | Owner review pending | PASS; synthetic only |

No other AC final disposition changed. In particular G00's incident criteria,
G01/G02 final qualification, G03 owner visual approval, AC-082, and all
owner/target/physical requirements remain open. AC-080, AC-081, and AC-083
were already PASS in Loop 04 and remain PASS; AC-082 remains incomplete.
Physical qualification is still `0/32`.

### Loop 06 gate disposition and handoff

| Gate | Loop 06 disposition | Evidence or blocker |
| --- | --- | --- |
| G00 | BLOCKED | No new owner-provided runtime trace; original upload/logo failure remains unreproduced and root cause unverified. |
| G01 development | IMPLEMENTED — retained | No G01 product change this loop. |
| G01 synthetic qualification | PARTIAL | Prior synthetic work retained; outstanding lifecycle matrix remains. |
| G01 final qualification | BLOCKED | G00 and target-runtime evidence remain unresolved. |
| G02 implementation | COMPLETE — retained | S61 configuration, legacy default, opt-in V2, header modes and measured renderer retained. |
| G02 automated qualification | PARTIAL | Synthetic migration and rendering evidence retained; owner visual and remaining compatibility evidence open. |
| G02/G03 owner visual approval | PENDING | Owner review of packaged actual PDFs has not been supplied. |
| G03 technical qualification | PASS — SYNTHETIC ISOLATED SCOPE | Snapshot consistency and actual preview flow remain; token alone does not prove a human viewed the preview. |
| G04 implementation | COMPLETE FOR BOUNDED SLICE | Explicit scopes, manifest endpoint, batches, preview/final workflow, history and calibration views implemented. |
| G04 technical qualification | PARTIAL | AC-070–075 remain partial; AC-077/078 pass. No raster, target, owner, or physical evidence. |
| G05 | BLOCKED | G00/G01/G02/G03 final qualification and shared integration evidence remain outstanding. |
| G06 | BLOCKED | Target, physical, release and separate deployment acceptance remain outstanding. |

No schema delta, production mutation, PR, CI run, deployment, owner visual
approval, physical print, or release acceptance occurred. Next bounded work is
to finish the specific G04 partial matrix (scope/page-change integration,
skipped-slot PDF placement, multi-batch uncertain/partial failure, calibration
PDF and keyboard/focus states) without starting G05. Keep G00 owner evidence,
G02/G03 visual review, and S61 supported recovery as separate unresolved work.

## Post-closeout document receipt

After Loop 06 closeout, the owner supplied
`operatoros-inventory-v2-full-plan.md` and
`operatoros-inventory-v2-handover.md`. Both identify Loop 03 as their latest
reported execution and describe Loop 06 as proposed work. They are planning
references, not newer execution evidence or release certification. Their G04
Phase 04 and AC-070 through AC-078 requirements align with the Loop 06
execution directive. In particular, the G04 exit requires integrated selected,
current-page, all-filtered, multi-batch, history, replacement, calibration,
starting-slot, and error/retry workflows. At Loop 06 closeout, G04 was PARTIAL
because browser E2E did not cover every selection scope or multi-batch
completion; Loop 07 adds bounded evidence for those gaps. This historical
receipt note changes no source or result from Loop 06. The explicit Loop 06
directive and repository evidence remain the authority for its execution.

## Loop 07: Complete G04 synthetic technical qualification

```text
LOOP_DISPOSITION = G04_TECHNICAL_QUALIFICATION_PASS_SYNTHETIC
SELECTED_SCOPE = G04_QUALIFICATION_AC_070_THROUGH_AC_075
REMOTE_MAIN_SHA = 50d4ef83ef1762db015a5009b1adae8a2043b77
REMOTE_MAIN_FRESHNESS = VERIFIED_BY_TARGETED_FETCH_AND_LS_REMOTE
SHARED_CHECKOUT_SHA = aae607db51ffb6f18e94c529fd1217675c45a81e
EXECUTION_BASE_SHA = 50d4ef83ef1762db015a5009b1adae8a2043b77
PRODUCT_SOURCE_SHA = 223e387feaad8737cadeb8561f13d4b9f6fe899f
PRODUCT_SOURCE_TREE = b77ee78ca6ef2e21e7c5ec2d5107a60dd35d894b
TEST_VERIFICATION_SHA = 7601f5d877ff7afba3e05dc211f45c5a17461c41
TESTED_TREE_SHA = b84696fc9808294a5e27e0ac5d69bd474145590e
END_SHA = LOOP_07_LEDGER_CLOSEOUT_COMMIT (exact SHA in final report)
BRANCH = codex/inventory-label-v2-loop01
WORKTREE = /home/mikhailryu/code/worktrees/operatoros/inventory-label-v2-loop01
WORKTREE_STATUS = CLEAN_AFTER_LEDGER_CLOSEOUT
LOCAL_COMMITS_CREATED = 7601f5d877ff7afba3e05dc211f45c5a17461c41 (qualification tests); ledger closeout commit identity is reported in final handoff
G00 = BLOCKED
G01_DEVELOPMENT = IMPLEMENTED_RETAINED
G01_SYNTHETIC_QUALIFICATION = PARTIAL
G01_FINAL_QUALIFICATION = BLOCKED
G02_IMPLEMENTATION = COMPLETE_RETAINED
G02_AUTOMATED_QUALIFICATION = PARTIAL
G02_OWNER_VISUAL_APPROVAL = PENDING
G03_IMPLEMENTATION = COMPLETE_RETAINED
G03_AUTOMATED_QUALIFICATION = PASS_SYNTHETIC
G03_OWNER_VISUAL_APPROVAL = PENDING
G04_IMPLEMENTATION = COMPLETE_RETAINED
G04_TECHNICAL_QUALIFICATION = PASS_SYNTHETIC
G04_RASTER_VISUAL_INSPECTION = UNAVAILABLE
G04_OWNER_VISUAL_APPROVAL = PENDING
G04_TARGET_QUALIFICATION = NOT_RUN
G05 = BLOCKED
G06 = BLOCKED
S61_MIGRATION = INHERITED_LOOP04_SYNTHETIC_EVIDENCE; UNCHANGED
S61_RESTART_PERSISTENCE = INHERITED_LOOP04_SYNTHETIC_EVIDENCE; UNCHANGED
S61_BACKUP_RESTORE = INHERITED_LOOP04_SYNTHETIC_EVIDENCE; UNCHANGED
S61_SUPPORTED_RECOVERY = PARTIAL_FORWARD_ONLY; NO_DOWNGRADE_ATTEMPTED
ROOT_CAUSE = UNVERIFIED
AC_VERIFIED = 40/60
PHYSICAL_QUALIFICATION = 0/32
PRODUCT_CODE_CHANGES = NONE
SCHEMA_CHANGES = NONE
PRODUCTION_MUTATIONS = NONE
PRS_CI_DEPLOYMENT = NONE
FINAL_RELEASE_ACCEPTANCE = PENDING
```

### Repository baseline and entry reconciliation

The isolated feature branch was recovered at
`9b2e9a2fc87da18e1e669d35cd61b9494f03dfaf`, clean and 15 commits ahead of
`origin/main`. The configured remote is
`git@github.com:daoistmadness/operatoros.git`; targeted fetch and
`git ls-remote origin refs/heads/main` verified `origin/main` at
`50d4ef83ef1762db015a5009b1adae8a2043b77`. The shared checkout remains at
`aae607db51ffb6f18e94c529fd1217675c45a81e`; its unrelated untracked
`documents.md` was not changed. The owner-provided plan and handover, repository
instructions, guardrails, Intent Elysia guidance, canonical architecture,
testing, security and database docs, and latest ledger were reviewed.

Loop 06 product source remains `223e387` (tree `b77ee78`). Its test-only
verification commit was `3dbf547` (tree `f595f183`), followed by closeout and
document-receipt commit `9b2e9a2`. Loop 07's test-only commit is `7601f5d`
(tree `b84696f`); product source and schema did not change. The Loop 06 full
API run included `tests/inventory-label-v2-recovery.test.ts`, whose synthetic
S60-to-S61 restart/restore test passed. That evidence is inherited and was not
repeated because migration code and inputs are unchanged.

Entry review confirmed AC-064/065 remain supported by prior G03 evidence and
unchanged source. AC-076/077/078 retain their prior PASS evidence; no generation,
confirmation, replacement, retention or audit code changed, so their suites
were not rerun for this test-only loop. Loop 04 recorded AC-080 and AC-081 as
NOT_RUN to PASS and AC-083 as PASS to PASS. The Loop 06 narrative that grouped
AC-080 through AC-083 as open was inaccurate and is corrected above. AC-082
remains incomplete: forward recovery does not prove an S60 application can
consume S61. This correction changes neither evidence nor the prior count.

The 11,700 manifest ceiling is unchanged. API tests establish 11,699 and
11,700 successes, a filtered 11,701 selection's actionable `413
LABEL_SELECTION_TOO_LARGE`, and an explicit-ID over-limit schema rejection
(HTTP 400); no assets are silently truncated. Inventory has no sort UI; the
server's `created_at DESC, id DESC` ordering is authoritative and was compared
against exact manifests. The boundary fixture also verifies that
`status=ACTIVE` filters exclude retired rows, while explicit ID resolution
retains extant retired IDs and intentional repeats under the existing contract.
No unsupported sort control is claimed.

### G04 qualification evidence

The package at
`/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop07/`
contains actual renderer PDFs, ordered manifests, calibration/stale-preview
JSON, README, manifest and `SHA256SUMS`. `sha256sum -c SHA256SUMS` passed for
every listed file. The API's partially-used-sheet PDF test checks slot index
2, +1.5/-0.5 mm offsets, one label border, one logo draw, text runs, and
coordinates equal to registered geometry plus calibration. Browser/API output
includes the actual slot-3 final PDF and calibration PDF with monochrome and
cutting guides. These are synthetic outputs; no target or physical state is
implied.

The integrated 301-asset run verified selected-row, current-page and
all-filtered manifests across pages and after page/filter changes. With slot 2,
the authoritative initial plan is 298+3 over 26 sheets with 9 open slots on
the last sheet. A controlled 413 response caused explicit 149+149+3 replanning
over 27 sheets. Each batch received a fresh preview token for its exact ordered
manifest; only batch one used slot 2, while the calibration offsets were kept
across all batches. A controlled later 422 was reported as failed and created
no history. In the uncertain case, the actual server operation committed via
`route.fetch`, then the browser response was dropped. History proved that
commit before the operator flow continued; it was not retried. The later
batches succeeded and history contained exactly the 301 IDs in order, without
omissions or unintended repeats. This does not claim exactly-once delivery.

Browser accessibility/calibration evidence covers keyboard activation,
logical task order, visible focus, Escape focus restoration, responsive bounds
at 390px and 1365px, disabled empty selection, template slot reset, calibration
bounds/reset/preferences, preview loading/stale state, disabled generation
while pending, duplicate-submit prevention and object-URL revocation. Existing
API/UI tests cover fit and glyph errors, stale or missing assets, unavailable
branding/configuration errors, PDF preview retrieval failure, resource-limit
replanning, uncertain-history reconciliation, calibration, history pagination
and replacement. Raster inspection was unavailable because no approved local
PDF rasterizer was installed. Structural assertions do not establish visual
approval.

### Verification commands and results

Commands ran on local Bun 1.4.5 with synthetic fixtures and isolated databases.
The browser suite used the repository's local disposable-database E2E harness.
The API and browser suites were run directly because the changed-path
classifier omits them.

| Check | Command and working directory | Result / tested revision |
| --- | --- | --- |
| Inventory API | From `apps/api`: `OPERATOROS_LABEL_QUALIFICATION_ARTIFACT_DIR=/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop07 AGENT=1 bun test --dots --parallel=2 --isolate tests/inventory.test.ts` | Exit 0; 64 passed, 0 failed. API test file tree `1ea733e4a8d584ee0b81218287f562472f6e829d`, unchanged in final tree `b84696f`. |
| Browser/API smoke | Repo root: `OPERATOROS_E2E_GREP='@inventory-label-loop07|@data-reset' OPERATOROS_LABEL_EVIDENCE_DIR=/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop07 OPERATOROS_LABEL_TESTED_TREE=b84696fc9808294a5e27e0ac5d69bd474145590e timeout 300 make e2e-smoke` | Exit 0 on tree `b84696f`; backend 8/8, browser 5/5 (two Loop 07 cases and three required reset sentinels). |
| Focused web/planner | From `apps/web`: `bun test --isolate src/pages/InventoryManagement.test.tsx src/lib/inventory/label-batching.test.ts` | Exit 0 on tree `b84696f`; 31 passed, 0 failed across 2 files. |
| Changed-path tier | Repo root: `mise run test:fast` | Exit 0 on tree `b84696f`; classifier ran architecture/classifier, DB/UI package checks and fresh DB parity: architecture 227 passed/0 failed, 999 assertions across 14 files; DB 10 passed; contracts 9 passed. API and E2E suites were run directly. |
| API typecheck | From `apps/api`: `bun run typecheck` | Exit 0 on tree `1ea733e`; relevant API source/test unchanged in `b84696f`. |
| Lint | Repo root: `bun run lint` | Exit 0 on tree `1ea733e`; no product source changed and lint excludes the later E2E-only additions. |
| Markdown links | Repo root: `bun .github/scripts/check-markdown-links.ts` | Exit 0; `Markdown links look valid.` on the Loop 07 ledger tree. |
| Markdown organization | Repo root: `bun .github/scripts/check-markdown-organization.ts` | Exit 0; `Markdown organization looks valid.` on the Loop 07 ledger tree. |
| Current developer docs | Repo root: `bun .github/scripts/check-current-developer-docs.ts` | Exit 0; `PASS` on the Loop 07 ledger tree. |
| Diff integrity | `git diff --check` | Exit 0 on the Loop 07 ledger working tree. |

No failing-before product regression was warranted: no product defect was
found. Early E2E authoring caught incorrect test locators and an incorrect
expected sheet split; the test assumptions were fixed without product changes.
The full release gate was not invoked, and `test:fast` is not represented as
full release qualification.

### Acceptance traceability delta

The prior count was 34/60. AC-070 through AC-075 move from PARTIAL to PASS on
unchanged product source `223e387` and test tree `b84696f`. Target-runtime
verification remains NOT_RUN, owner digital review PENDING, and physical
qualification 0/32. The verified count is 40/60; the denominator and all 60
IDs are unchanged.

| AC | Previous final | Implementation | New synthetic evidence | Target | Owner / physical | New final and limitation |
| --- | --- | --- | --- | --- | --- | --- |
| AC-070 | PARTIAL | COMPLETE, retained | Loop 07 E2E keyboard/task/focus/empty/disabled/loading/stale/pending states and responsive bounds; web tests; tree `b84696f` | NOT_RUN | Owner UI review pending | PASS; synthetic browser evidence |
| AC-071 | PARTIAL | COMPLETE, retained | Exact selected/current-page/all-filtered manifests, cross-page resolution, filter/page changes, stable server ordering and 11,699/11,700/11,701 API boundary | NOT_RUN | Owner review pending | PASS; no sort UI exists; over-limit selection is rejected |
| AC-072 | PARTIAL | COMPLETE, retained | Four template capacities and planner tests; 301 labels slot 2 plan 298+3 then explicit 149+149+3 replan; template change resets incompatible slot | NOT_RUN | Owner review pending | PASS; synthetic planner/browser evidence |
| AC-073 | PARTIAL | COMPLETE, retained | Actual partially-used-sheet PDF structure/coordinates, multi-page ordering, slot 2 then slot 0, retained X/Y offsets; artifact hashes | NOT_RUN | Owner visual and physical pending | PASS; raster/physical checks separate |
| AC-074 | PARTIAL | COMPLETE, retained | Integrated multi-batch success, controlled 413/replan and 422 failure, committed response-loss reconciliation, fresh exact tokens, exact history order/no omissions/repeats, no automatic retry | NOT_RUN | Owner review pending | PASS; no exactly-once claim |
| AC-075 | PARTIAL | COMPLETE, retained | Calibration browser/PDF, bounds/reset/preferences/guides; existing API/UI diagnostics, history/replacement, stale/resource/uncertain states | NOT_RUN | Owner digital review pending | PASS; synthetic UI/API evidence only |

AC-076/077/078 remain PASS on prior evidence, unchanged and not rerun. AC-080,
AC-081 and AC-083 remain PASS from Loop 04. AC-082 remains incomplete with
partial forward-only recovery evidence. No other AC disposition changed.
`AC_VERIFIED = 40/60`; `PHYSICAL_QUALIFICATION = 0/32`.

### Gate disposition and handoff

| Gate | Loop 07 disposition | Evidence or blocker |
| --- | --- | --- |
| G00 | BLOCKED | No new owner runtime evidence; original incident is unreproduced and root cause unverified. |
| G01 development | IMPLEMENTED, retained | No product change this loop. |
| G01 synthetic qualification | PARTIAL | Existing evidence retained; remaining lifecycle and target evidence open. |
| G01 final qualification | BLOCKED | G00 and target evidence remain unresolved. |
| G02 implementation | COMPLETE, retained | V2 settings and renderer unchanged. |
| G02 automated qualification | PARTIAL | Synthetic evidence retained; raster/owner visual and inherited limitations remain. |
| G02 owner visual | PENDING | No owner review supplied. |
| G03 implementation | COMPLETE, retained | Snapshot contract and authoritative preview unchanged. |
| G03 automated qualification | PASS_SYNTHETIC | Prior evidence retained; no G03 source change. |
| G03 owner visual | PENDING | Actual PDFs await review; raster inspection unavailable. |
| G04 implementation | COMPLETE, retained | No product source change; implementation qualified. |
| G04 technical qualification | PASS_SYNTHETIC | AC-070–078 applicable technical criteria have synthetic evidence; target/owner/physical are separate. |
| G05 | BLOCKED | Integration and prior G00/G01/G02/G03 qualification requirements remain open; not started. |
| G06 | BLOCKED | Target, physical, release and owner authorization remain outstanding; not started. |

S61 migration, restart persistence, and backup/restore retain Loop 04 synthetic
evidence and were not repeated. Supported recovery remains partial and
forward-only. There were no product, schema, security, infrastructure or
production changes. No PR, CI, artifact release, push, merge, deployment,
owner approval, physical print, or final release acceptance was created or
claimed. Loop 04, Loop 05 and Loop 06 review packages remain preserved.

Next bounded work is owner review of the Loop 04/05/07 actual-PDF packages and
separate provision of sanitized affected-runtime evidence for G00. G05/G06
were not authorized by this loop and must not be started from this closeout.
Physical qualification remains `0/32`.

## Loop 08 — Independent reliability, digital, and recovery qualification

### Closeout disposition

```text
LOOP = 08
LOOP_DISPOSITION = INDEPENDENT_SYNTHETIC_QUALIFICATION_ADVANCED; G01_PARTIAL
EXECUTION_BASE_SHA = 50d4ef83ef1762db015a5009b1adae8a2043b77
ENTRY_HEAD = 4a84dd87bc813a0a196a529982d03f0081151990
TEST_ONLY_COMMIT = 565dc12951806868167ffa84e1acdc1290d88e54
PRODUCT_SOURCE_COMMIT = 920b865a71e48753433ff11219f2378e488332df
PRODUCT_SOURCE_TREE = b98370eb1d7baa2add2f1dd6b0c0156d87f69ebd
BRANCH = codex/inventory-label-v2-loop01
REMOTE_MAIN = 50d4ef83ef1762db015a5009b1adae8a2043b77
SHARED_CHECKOUT = aae607db51ffb6f18e94c529fd1217675c45a81e (preserved)
G00 = BLOCKED
G01_DEVELOPMENT = COMPLETE_RETAINED; ONE BOUNDED STORAGE-RECOVERY FIX
G01_SYNTHETIC_QUALIFICATION = PARTIAL
G01_FINAL_QUALIFICATION = BLOCKED
G02_DEVELOPMENT = COMPLETE_RETAINED
G02_SYNTHETIC_DIGITAL_QUALIFICATION = PASS_SYNTHETIC FOR AC-051, AC-056
G02_FINAL_QUALIFICATION = BLOCKED; OWNER VISUAL APPROVAL PENDING
G03 = PASS_SYNTHETIC (RETAINED)
G04 = PASS_SYNTHETIC (RETAINED)
G05 = BLOCKED; NOT STARTED
G06 = BLOCKED; NOT STARTED
S61_MIGRATION_RESTART_BACKUP_RESTORE = PASS_SYNTHETIC (INHERITED)
S61_SUPPORTED_RECOVERY = PASS_SYNTHETIC; FORWARD-ONLY, INCOMPATIBLE ROLLBACK FAILS CLOSED
AC_VERIFIED = 51/60
PHYSICAL_QUALIFICATION = 0/32
PRODUCT_CODE_CHANGES = STARTUP RECONCILIATION OF INTERRUPTED MANAGED-FILE WRITES
SCHEMA_CHANGES = NONE
PRODUCTION_MUTATIONS = NONE
PUSH_PR_CI_DEPLOYMENT = NONE
FINAL_RELEASE_ACCEPTANCE = PENDING
```

The isolated branch was clean at entry at `4a84dd87`; targeted remote discovery
confirmed `origin/main` remained `50d4ef83`. The test and product commits brought
the branch to 20 commits ahead of that baseline; this ledger closeout adds one
local documentation commit. The shared checkout remains at `aae607db`; its
unrelated untracked `documents.md` is unchanged. No pull, reset, rebase, stash,
cleanup, push, PR, merge, CI run, deployment, or production mutation occurred.

The owner-provided full plan and handover, repository instructions and
guardrails, Intent Elysia guidance, canonical architecture/testing/security/
database/recovery documentation, and this ledger were reviewed. The prior
accepted product source was `223e387feaad8737cadeb8561f13d4b9f6fe899f`. The
Loop 08 test-only qualification commit is `565dc129` (tree
`8e27fb8f22d011fd9053dd852a754903e8269833`); the bounded product correction
and its regression are in `920b865` (tree `b98370eb1d7baa2add2f1dd6b0c0156d87f69ebd`).
The G02 renderer and geometry were not changed.

### Findings and bounded correction

No new owner-provided evidence connects the historical Settings screenshot to
an application instance, upload response, active database, or managed-file
mount. G00 remains blocked, the original incident remains unreproduced, and its
root cause remains unverified. Previously denied runtime probes were not
repeated.

Synthetic fault review found that ordinary upload exceptions remove their
`.upload-*` temporary file and clean a newly published but unreferenced managed
file. A process interruption after filesystem publication could bypass that
`finally` and leave an unreferenced content-addressed file; server startup had
no corresponding reconciliation. A startup recovery test failed before the
fix because the unreferenced file remained. The fix adds
`cleanupInterruptedReportFileStorage`, using the existing authoritative
`referencedReportFiles` set to preserve referenced school logos and report,
student IOM, and staff PTK attachments; it removes only regular `.upload-*`
files and unreferenced, correctly sharded content-addressed files. It runs
before the API begins serving requests, only for the canonical database while
the existing exclusive data-operation lock is held. The regression seeds a
valid synthetic managed logo reference, an unreferenced file, and an
interrupted-upload temporary file; after restart the reference and exact logo
bytes remain, while the orphan and temporary file are removed.

This is a local storage-recovery correction, not a background service or new
storage abstraction. It changes no database schema, migration, API contract,
authorization, audit semantics, renderer, or dependencies. The test is a
synthetic interrupted-state recovery fixture; no production filesystem was
inspected or changed.

### Acceptance disposition changes

All 60 acceptance IDs remain present. These eleven complete synthetic
qualifications move from `NOT_RUN` (AC-082 previously had partial inherited
recovery evidence) to `PASS`:

| AC | Previous final disposition | Loop 08 evidence and limitation | New final disposition |
| --- | --- | --- | --- |
| AC-014 | NOT_RUN | Synthetic upload API rejects GIF, WebP, SVG, PDF, spoofed extension, and MIME/content mismatch; API suite at Loop 08 test commit and affected workspace suite. | PASS |
| AC-016 | NOT_RUN | Existing exact axis and pixel boundaries plus 4096×1 accepted / 4097×1 rejected; all eight JPEG EXIF cases verify normalized dimensions and output aspect ratio; renderer tests cover wide, square, and tall logos. | PASS |
| AC-017 | NOT_RUN | Rejected replacement matrix asserts the active persisted reference, managed bytes, authenticated preview status, MIME, and returned bytes are unchanged for each rejection. | PASS |
| AC-021 | NOT_RUN | Synthetic upload/replacement verifies the new digest URL, authenticated JPEG preview, next generated PDF, unchanged prior generation hash/manifest, and unchanged asset identity. No durable historical-PDF store is claimed. | PASS |
| AC-022 | NOT_RUN | API matrix verifies V1 and V2 `LOGO_AND_NAME`/`NAME_ONLY` removal, and rejects removal of the resolved default under V2 `LOGO_ONLY`. | PASS |
| AC-026 | NOT_RUN | Concurrent replacement/removal and replacement tests verify coherent persisted reference, matching active bytes/preview, and audit count in isolated storage. | PASS |
| AC-027 | NOT_RUN | Failing-before startup-recovery regression; startup cleanup preserves referenced valid PNG bytes and removes simulated interrupted temporary/unreferenced files under the exclusive lock. | PASS_SYNTHETIC |
| AC-043 | NOT_RUN | Direct API tests cover unauthenticated branding and label routes plus staff/admin capability boundaries for upload, removal, branding mutations, settings, preview, generation, and history. | PASS |
| AC-051 | NOT_RUN | V1 remains the fresh default; synthetic no-branding/no-logo fallback and legacy output are covered; S60 history remains readable after S61 migration; prior V1 structural comparison retained. Raster equivalence is unavailable and owner review is separate under AC-058. | PASS_SYNTHETIC |
| AC-056 | NOT_RUN | Authoritative renderer checks template page bounds, text bounds, logo/name non-overlap, wide/square/tall ratios, JPEG, PNG transparency soft mask, and monochrome output structure. Raster inspection is unavailable; owner appearance approval is separate under AC-058. | PASS_SYNTHETIC |
| AC-082 | NOT_RUN with partial evidence | Existing S60→S61 migration/restart/encrypted-backup/disposable-restore test plus canonical forward-only recovery contract; deployment tests exercise supported recovery and rejection of incompatible S60-on-S61 rollback without changing DB bytes or release pointer. | PASS_SYNTHETIC |

These remain unchanged:

| AC | Disposition | Evidence state |
| --- | --- | --- |
| AC-001, AC-002, AC-003 | BLOCKED | Historical incident/runtime linkage and causal evidence are still absent; no new owner runtime evidence was supplied. |
| AC-011 | NOT_RUN with partial evidence | Transparent PNG is present in authenticated preview fixtures and generated PDFs carry a PDF soft mask; no approved rasterizer is installed to inspect actual pixels/UI appearance, and physical verification remains in G06. |
| AC-058 | BLOCKED | Owner review of actual standard/compact appearance has not been supplied. |
| AC-084 | NOT_RUN | No PR, required CI, review, or release artifact/provenance qualification was authorized or created. |
| AC-085, AC-086, AC-087 | BLOCKED | Target deployment, all physical scenarios, and owner release approval remain outstanding. |

AC-080, AC-081, and AC-083 remain PASS on their prior evidence. G03 and G04
remain `PASS_SYNTHETIC`; no accepted G03/G04 behavior was reopened. The final
arithmetic is `51 PASS + 2 NOT_RUN + 7 BLOCKED = 60`; physical qualification
remains `0/32`.

### Verification evidence

All tests used synthetic identities and isolated databases/storage. The
aggregate affected-package check ran on the Loop 08 working tree based at
`4a84dd87`, before the final test-fixture cleanup (using the valid synthetic
PNG and removing a redundant directory creation) and equivalent explicit
`dataPaths` guard refinement. Both changed paths were rechecked afterward by
the focused startup-recovery test and API typecheck against product tree
`b98370e`; the full affected check is not represented as an exact-final-tree
rerun.

| Check | Exact command / environment | Result |
| --- | --- | --- |
| Logo API admission/lifecycle | From `apps/api`: `bun test --isolate tests/report-branding-logo.test.ts` | Exit 0; 8 passed, 0 failed. |
| Inventory API additions | From `apps/api`: `bun test --isolate --test-name-pattern 'rejects unauthenticated direct label API requests|uses a successful managed-logo replacement|allows logo removal in V1' tests/inventory.test.ts` | Exit 0; 3 passed, 0 failed. |
| Full affected inventory API file | From `apps/api`: `bun test --isolate tests/inventory.test.ts` | Exit 0; 67 passed, 0 failed. The later full API package run also included this suite. |
| Startup interruption regression before correction | From `apps/api`: `bun test --isolate --test-name-pattern 'reconciles interrupted managed-file publication' tests/lifecycle.test.ts` | Exit 1; 0 passed, 1 failed because the unreferenced file remained. This was the demonstrated defect. |
| Startup interruption regression after correction | Same command, against product tree `b98370e` | Exit 0; 1 passed, 0 failed. |
| Settings component regression | From `apps/web`: `bun test --isolate src/components/settings/InstitutionLogoSettingsCard.test.tsx` | Exit 0; 8 passed, 0 failed; frontend source did not change. |
| S61/S60 rollback fail-closed case | `python3 scripts/tests/test_docker_deploy.py TestRollbackComposeResolution.test_s61_database_rejects_s60_rollback_without_mutating_database_or_pointer` | Exit 0; 1 passed. Synthetic DB bytes and current release pointer remained unchanged. |
| Deployment/recovery tests | `python3 scripts/tests/test_docker_deploy.py` | Exit 0; 32 passed, 0 failed, including supported forward-recovery and incompatible rollback checks. |
| Candidate recovery helpers | `python3 scripts/tests/test_docker_candidate_recovery.py` | Exit 0; 3 passed, 0 failed. |
| Changed-path tier | `mise run test:fast` | Exit 0; architecture 227 passed / 999 assertions, DB 10 passed / 131 assertions, contracts 9 passed; boundaries and fresh DB parity passed. API and lifecycle suites were run directly. |
| Affected package checks | `mise run check:affected` | Exit 0; Turbo typecheck, test, and build completed across 8 affected packages. API 562 passed / 0 failed / 22,678 assertions; DB 82, UI 8, contracts 9, Excel 19 passed. Web build reported route chunk budgets passed. |
| Final API typecheck | From `apps/api`: `bun run typecheck` | Exit 0 against product tree `b98370e`. |
| Documentation static tier | `mise run test:fast` after the ledger update | Exit 0; classifier selected `DOCUMENTATION_ONLY`, `documentation-static-only`; 0 seconds. |
| Markdown link check | `bun .github/scripts/check-markdown-links.ts` | Exit 0; Markdown links valid. |
| Markdown organization | `bun .github/scripts/check-markdown-organization.ts` | Exit 0; organization valid. |
| Current developer documentation | `bun .github/scripts/check-current-developer-docs.ts` | Exit 0; PASS. |
| Diff integrity | `git diff --check` after the ledger update | Exit 0. |
| Artifact integrity | `sha256sum -c SHA256SUMS` in Loop 05, Loop 06, and Loop 07 package directories | Exit 0 for every listed file. Loop 04's 39 manifest-listed PDF sizes/hashes were independently verified; structural checks report success and raster inspection unavailable. |

The exact test commit `565dc129` and product tree `b98370e` are recorded above.
`mise run check:affected` reported its immutable base as
`50d4ef83ef1762db015a5009b1adae8a2043b77`, working changes included, and all
eight affected packages passed. No full release gate, CI, or browser E2E was
run in Loop 08 because no frontend behavior changed and the bounded criteria
were covered by direct API/component tests and repository package checks.

### PDF evidence and remaining limitations

No approved rasterizer was available: `pdftoppm`, `mutool`, `gs`, and
`pdfimages` were absent from PATH. No system package was installed and no
production dependency was added. No new PDFs were generated because the
renderer did not change.

The inherited actual-PDF review packages remain intact:

| Package | Evidence identity |
| --- | --- |
| Loop 04 `/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop04-review/` | `manifest.json` SHA-256 `dbbf92648f0217b7cfa5c3dacda71b2d972745e8490d455d2cab30b4e806aa96`; `legacy-baseline-comparison.json` SHA-256 `d53093edb8fb9842bc7b4dad72e93836a53b25cb3d3fd542e4bf4dfbcb80ac2c`; 39 PDF hashes/sizes verified. |
| Loop 05 `/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop05-preview/` | `SHA256SUMS` SHA-256 `599c1f966797173c9fdfdeca5794fca86811bb02e5891616b3a4d6454a437412`; all ten listed PDFs verified. |
| Loop 06 `/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop06/` | `SHA256SUMS` SHA-256 `a013a672e97d3ec555bb2de76fbde1039121ee76e02d8ad0619f59216c2fbbbb`; listed manifest and preview/generated PDFs verified. |
| Loop 07 `/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-loop07/` | `SHA256SUMS` SHA-256 `46e47de1a8ee4c00a6a555d0621fd6ec02734954df7fdfcd140bb28d2e3a801c`; listed PDFs, manifests, ordered batch data, and calibration evidence verified. |

These are synthetic digital artifacts. They establish neither raster visual
inspection nor owner approval, target-runtime behavior, or physical printing.

### Remaining blockers and handoff

- **G00 / AC-001–003:** Owner must identify the affected application instance
  and provide sanitized upload status/response, resolved branding identity,
  authenticated retrieval result, and the actual active database/storage
  binding. Do not send full HAR files or credentials.
- **AC-011 / AC-058:** Approved raster inspection and explicit owner review of
  the actual standard/compact PDFs remain outstanding; physical scenarios
  remain 0/32.
- **AC-084:** Required protected PR review, CI, and immutable artifact
  provenance must be established in the applicable release phase.
- **AC-085–087 / G05–G06:** Target qualification, physical matrix, and owner
  sign-off remain blocked. No subsequent gate is authorized by this closeout.
- **S61 recovery:** Supported path is forward-only. Do not run an S60 app on
  S61, automatically restore an older database, or claim a safe downgrade.

Recommended next bounded work is owner-side review/provision of the requested
G00 and PDF evidence, then separately authorized integration qualification
after G00/G01/G02 prerequisites are satisfied. G03 and G04 remain closed;
G05/G06 were not started.

## Pre-integration hold closeout — startup cleanup and artifact transfer

### Repository and scope

The accepted Loop 08 product source was `920b865a71e48753433ff11219f2378e488332df`,
with reported worktree end `236369ab1c339c323fb5a5134aea9ce852745738`. At entry,
the isolated branch matched that reported HEAD, was clean, and was 21 commits
ahead of `origin/main`. The configured remote resolved to the intended
OperatorOS repository; a fresh `git ls-remote origin refs/heads/main` returned
`50d4ef83ef1762db015a5009b1adae8a2043b77`, matching local `origin/main` and the
execution base. The shared checkout remained at
`aae607db51ffb6f18e94c529fd1217675c45a81e`; its untracked `documents.md` was
not changed.

### Startup cleanup assurance and correction

Source review confirmed `referencedReportFiles` collects managed-file references
from report versions, UPP submission evidence, student IOM attachments, staff
PTK attachments, and managed institution logos. It validates all references
before `cleanupInterruptedReportFileStorage` begins deletion. The sweep is
called only after canonical data-path validation and acquisition of the
exclusive backup/data-operation lock. Existing lock tests establish lock
contention refusal, lock lifetime, and symlink lock-path rejection.

The review found one path-identity gap: a canonical configured database path
could be paired with a different injected `DatabaseHandle`. Startup then used
the different handle to collect references while scanning canonical managed
storage. The synthetic regression failed before correction: the cleanup
removed a logo file referenced by the canonical database when given an empty
alternate database handle. The correction requires the handle's own path to
equal the canonical database path before running this cleanup. No migration,
storage format, or other startup behavior changed.

The expanded isolated lifecycle regression covers every supported reference
family, actual SHA-256 preservation, orphan and interrupted-upload cleanup,
unrecognized paths and wrong-shard files, a hash-shaped symlink inside a valid
shard, repeat startup, invalid reference collection failing before deletion,
and mismatched database-handle identity. No production files or databases were
used. The change is committed as `cc3aed258aaf3b6c79a7c88faced01148f84446f`
(product/test tree `f535010b14ffa1d683838e7f1f6fc918b2c19ef1`).

### Verification evidence

All paths below refer to the isolated worktree and synthetic fixtures. The
pre-fix regression command was
`AGENT=1 mise exec -- bun test --isolate --test-name-pattern 'does not reconcile managed files from a database handle' tests/lifecycle.test.ts`
from `apps/api`; it exited 1 with 0 passed / 1 failed because the canonically
referenced file was deleted. After the correction, the focused lifecycle
command `AGENT=1 mise exec -- bun test --isolate tests/lifecycle.test.ts`
exited 0 (7 passed, 41 assertions), and
`AGENT=1 mise exec -- bun test --isolate tests/backup-operation-lock.test.ts`
exited 0 (9 passed, 49 assertions). API typecheck exited 0.

The changed-path fast tier, `AGENT=1 mise run test:fast`, exited 0 (5 passed,
129 assertions); its classifier selected the unrelated core suite, so it was
not used as a substitute for affected validation. The exact product/test commit
was then checked with `AGENT=1 mise run check:affected` (exit 0): commit-range
mode from `origin/main` at `50d4ef83ef1762db015a5009b1adae8a2043b77`, 14/14
Turbo tasks successful across the affected workspace, API 564 passed / 0
failed / 22,702 assertions across 83 files. The check included typecheck, tests,
and builds. `git diff --check` exited 0.

### Owner-transfer PDF archive

Original package files were not regenerated or modified. Loop 04's 39 PDFs
and 3 synthetic logos matched all 42 manifest entries. Loop 05, Loop 06 and
Loop 07 checksum files validated 10, 4 and 15 entries respectively. The
archive contains the four complete source packages, including their original
PDFs, manifests, READMEs, structural comparisons and checksum files. `tar
--compare` completed successfully; the archive lists 89 entries.

Archive: `/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-owner-transfer-loop04-07.tar.gz`

SHA-256: `5a1aa1dfc86dd158b0b1d32a3fababf9fb77a90d0ab2149584fb2c85d17891fa`

The source manifests and package checksums remain the evidence authorities.
No rasterizer was installed and no raster images were created. Existing
structural comparisons do not establish visual appearance, clipping,
readability, or owner approval. The package contains synthetic evidence only.

### Acceptance and hold status

No acceptance dispositions changed: the reported total remains `51/60` and
physical qualification remains `0/32`. AC-027's synthetic startup recovery
evidence now includes all supported reference families and failure-safe
behavior. AC-011 remains incomplete. AC-051 and AC-056 remain structural-only
until actual raster appearance inspection; AC-058 still requires explicit
owner visual approval. S61 is unchanged.

G00 remains blocked pending owner-provided target runtime identity and causal
incident evidence. G01 final qualification, G02 appearance/owner review,
supported recovery completion, target qualification, physical printing, and
release acceptance remain unresolved. G03/G04 were not reopened; G05/G06 were
not started. No PR, CI, deployment, production mutation, migration, restore,
or service restart occurred.

## Loop 09 — Final digital evidence reconciliation

### Closeout disposition

```text
LOOP = 09
LOOP_DISPOSITION = DIGITAL_EVIDENCE_RECONCILED; OWNER_DECISIONS_PENDING
SCOPE = AC-011_BROWSER_EVIDENCE; AC-051_ARTIFACT_RECOVERY; AC-056_SPECIFICATION_RECONCILIATION
REMOTE_MAIN = 50d4ef83ef1762db015a5009b1adae8a2043b77 (fresh `git ls-remote`)
EXECUTION_BASE = 50d4ef83ef1762db015a5009b1adae8a2043b77
ENTRY_HEAD = 1cdc6ff74d4790afe111d8a4c5125ca3e97db92d
PRODUCT_SOURCE = cc3aed258aaf3b6c79a7c88faced01148f84446f
TEST_COMMIT = 6ff2ad0947fb7cdf269cc7ffecbdb93d0e2d56df
TESTED_TREE = 9f3ba50b757248d7ce0f2c89a4969f26bb4e9e5b
BRANCH = codex/inventory-label-v2-loop01
SCHEMA = S61 (unchanged)
G00 = BLOCKED
G01_FINAL = BLOCKED
G02_FINAL = BLOCKED; OWNER_VISUAL_APPROVAL_PENDING
G03 = PASS_SYNTHETIC (RETAINED; NOT REOPENED)
G04 = PASS_SYNTHETIC (RETAINED; NOT REOPENED)
G05 = BLOCKED; NOT STARTED
G06 = BLOCKED; NOT STARTED
AC_VERIFIED = 49/60
AC_NOT_RUN_WITH_PARTIAL_EVIDENCE = 4/60
AC_BLOCKED = 7/60
PHYSICAL_QUALIFICATION = 0/32
PRODUCT_SOURCE_CHANGES = NONE
SCHEMA_CHANGES = NONE
PRODUCTION_MUTATIONS = NONE
PR_CI_PUSH_DEPLOYMENT = NONE
FINAL_RELEASE_ACCEPTANCE = PENDING
```

At entry the isolated branch was clean at `1cdc6ff74d4790afe111d8a4c5125ca3e97db92d`, 23 commits ahead of `origin/main`. The configured `origin` is the intended OperatorOS repository; fresh `git ls-remote origin refs/heads/main` returned `50d4ef83ef1762db015a5009b1adae8a2043b77`, matching local `origin/main`. The shared checkout remained at `aae607db51ffb6f18e94c529fd1217675c45a81e`; its unrelated untracked `documents.md` was untouched. No pull, reset, rebase, stash, cleanup, push, PR, merge, CI, deployment, or production operation occurred.

The product source remained `cc3aed258aaf3b6c79a7c88faced01148f84446f` (tree `f535010b14ffa1d683838e7f1f6fc918b2c19ef1`). The new test and fixture are in test-only commit `6ff2ad0947fb7cdf269cc7ffecbdb93d0e2d56df`, whose tree `9f3ba50b757248d7ce0f2c89a4969f26bb4e9e5b` was the exact tree used by the passing browser test. No product layout, renderer, database, schema, API, or production behavior changed.

### Independent PDF review supplied for reconciliation

The owner-transfer archive was independently re-hashed in this environment:

- Archive: `/home/mikhailryu/data/operatoros-run-artifacts/2026-12-08/operatoros-inventory-label-v2-owner-transfer-loop04-07.tar.gz`
- SHA-256: `5a1aa1dfc86dd158b0b1d32a3fababf9fb77a90d0ab2149584fb2c85d17891fa` (verified)

The following review findings were **supplied by the independent reviewer**; they were not executed by this coding agent: 71/71 manifest-listed files hash-verified; 62/62 PDFs rendered and 147 pages rasterized at 300 DPI; all 39 Loop 04 PDFs passed required-text extraction; all four digital template geometries and first-slot boundaries matched (within 0.005 mm); logo ratios were preserved for wide, square, tall, and JPEG examples; transparent-PNG PDF appearance passed raster inspection, including a Poppler confirmation, with no observed black fill; 17 inspected monochrome label documents had grayscale-only raster pixels; no visible clipping or text/logo overlap was found; standard 172-character and compact 94-character names remained complete; all 28 preview/final pages and a 13-page retry-preview comparison were raster-identical; 301 unique expected asset codes and partial-sheet/calibration geometry were inspected.

The supplied review reports standard/compact asset-code fonts of 15 pt / 11 pt and V2 maximum logo-box widths of 11.50 mm / 8.05 mm, each 15% above the 10 mm / 7 mm V1 allocation. It measured a standard wide logo at 11.50 × 3.83 mm, compact wide at 8.05 mm wide, standard square at about 6.33 × 6.33 mm, and standard tall at about 2.11 × 6.33 mm. These are reported sampled outputs, not minimum-footprint requirements. No local PDF rasterizer was installed or used in this loop; this agent did not claim independent PDF raster execution.

### AC-011 — authenticated Settings transparency evidence

There was no existing real-browser test for the Settings logo preview; prior component tests mocked API behavior. A new Playwright E2E test uploads a synthetic 96×32 RGBA PNG through the authenticated Settings flow and checks the persisted branding ID, digest-bearing preview URL, authenticated retrieval status/MIME/bytes/hash, decoded alpha, aspect ratio, white preview surface, actual screenshot pixel composition, and the same image after reload. It uses the isolated synthetic E2E database and administrator fixture. No production identity or institution logo is involved.

Exact command (exit 0):

```sh
OPERATOROS_E2E_GREP='@inventory-logo-transparency|@data-reset' \
OPERATOROS_LABEL_EVIDENCE_DIR='/home/mikhailryu/data/operatoros-run-artifacts/2026-12-09/operatoros-inventory-label-v2-loop09-settings-ui' \
OPERATOROS_LABEL_TESTED_TREE='9f3ba50b757248d7ce0f2c89a4969f26bb4e9e5b' \
timeout 300 make e2e-smoke
```

Result: backend 8 passed / 0 failed; web 4 passed / 0 failed (the new logo E2E plus three required reset scenarios); disposable reset verification passed. The fixture SHA-256 is `5104dd4933e377bebd6a81af9c5be17e6cde77471dbc70dba965859c653e9911`. Evidence directory:
`/home/mikhailryu/data/operatoros-run-artifacts/2026-12-09/operatoros-inventory-label-v2-loop09-settings-ui/`.

- Actual browser screenshot `settings-transparent-logo-preview.png`: SHA-256 `fb62a9d275fa4835e7f32cd58fc6356d23bf5d3ce2cca542c6d35dcc2deafe9a`.
- Machine-readable `settings-transparent-logo-evidence.json`: SHA-256 `943aa201e915183d2fa321f1b36018bb6c6d2d5ec6490fc82f67e19a570b06c1`.
- `README.md` documents source, command, environment and limits; `SHA256SUMS` verifies these files.

The browser evidence establishes the applicable synthetic digital UI behavior. AC-011 remains `NOT_RUN` with partial evidence because its full plan criterion explicitly includes physical verification, which remains part of G06; no physical result is inferred. The supplied independent PDF transparency raster result completes the PDF subpart only.

Two earlier test attempts are retained accurately as harness/test-development failures, not product failures: (1) filtering only the new scenario omitted the E2E harness's required `@data-reset` scenario and caused the runner reset gate to exit 2; (2) the first screenshot sample coordinate was too close to the locator edge and sampled the outline. The final command includes the required reset scenarios and samples interior transparent pixel `[48,8]`. No product behavior was changed to obtain the pass.

### AC-051 — original comparison pair recovery

The original five baseline PDFs were recovered unchanged from the Loop 03 synthetic package, and their five Loop 04 replay PDFs from the original replay package. No PDF was reconstructed or regenerated. Their byte hashes match the `old_sha256` and replay hashes in the existing `legacy-baseline-comparison.json`. The original comparison reports 5/5 structural matches for text, page geometry and recorded layout structure; it did not establish raster equivalence. The exact baseline source tree and original runtime/tool versions were not recorded, so provenance remains incomplete for exact reproduction.

Transfer package:

- Directory: `/home/mikhailryu/data/operatoros-run-artifacts/2026-12-09/operatoros-inventory-label-v2-loop09-ac051-legacy-comparison/`
- Archive: `/home/mikhailryu/data/operatoros-run-artifacts/2026-12-09/operatoros-inventory-label-v2-loop09-ac051-legacy-comparison.tar.gz`
- Archive SHA-256: `7d0c400342f88dbb281d6a0197dc5f709e0ee238771d34a041e90f4bb8998c97`
- Package `SHA256SUMS` SHA-256: `30e7237f2f9275cdafcf437a13a2a862bc7a2484bb0c134ac657f1dbbbbfa1f9`

The package contains both original five-PDF sets, the original synthetic logo, comparison results, provenance notes, README and checksums. `sha256sum -c SHA256SUMS` passed for all 13 listed files. It explicitly records that the baseline tree is unknown and no Loop 09 raster comparison ran. Therefore AC-051 is corrected from Loop 08 `PASS_SYNTHETIC` to `NOT_RUN` with partial structural evidence; the recovered pairs are ready for independent raster review but do not themselves close historical visual equivalence.

### AC-056 — alignment, logo footprint, and calibration monochrome

The controlling full plan §7.1 explicitly requires a white background, institution logo at top left, and originating school unit at top right. No later owner decision superseding that requirement was found in the provided plan, handover, or ledger. The current authoritative renderer `apps/api/src/domains/inventory-labels.ts` lays out institution and school-unit blocks in adjacent columns (see `layoutAssetLabel` and `appendBlock` around lines 463–475 and 546–550); the school-unit block is positioned after the logo/institution column, rather than aligned to the right content edge. This affects V2 headers across registered templates and modes where the unit heading is rendered. The supplied inspected LOGO_ONLY and NAME_ONLY PDFs show the same discrepancy. This is a specification-to-renderer mismatch; no alignment change is authorized here. The owner must confirm whether top-right remains mandatory and, if so, specify expected behavior for wrapping and each header mode/template before a separately authorized correction.

The renderer defines maximum logo allocation boxes only: standard 10 × 5.5 mm and compact 7 × 3.8 mm in `READABILITY` (around lines 141–160), multiplied by 1.15 for V2 (around lines 408–414); `scaleToFit` preserves source aspect ratio within the box (around lines 427–430). There is no minimum displayed-artwork dimension, effective-resolution threshold, or minimum-fit diagnostic. The plan asks for a minimum logo footprint/readability criteria but supplies no numeric threshold. The owner decision needed is the minimum visible logo size for Standard and Compact (dimensions or short-side rule), minimum acceptable source/effective resolution, and the permitted response for aspect ratios that cannot meet the threshold. The measured examples above show why one width threshold alone would not constrain square/tall artwork. No minimum is invented and no logo is stretched.

The plan's monochrome requirement applies to labels and their logo treatment. `generateCalibrationPdf` in the same renderer uses monochrome colors for the main/target marks but keeps `colorLight = rgb(0.65, 0.68, 0.72)` for non-target slot markings and cutting guides (around lines 899–960). The controlling calibration requirements preserve the existing calibration PDF and supported cutting guides and do not require strictly grayscale calibration pages. This is an existing, permitted calibration contract; no change was made.

Accordingly AC-056 is corrected from Loop 08 `PASS_SYNTHETIC` to `NOT_RUN` with partial evidence. Supplied raster review supports several subparts (ratio, no visible overlap/clipping in sampled artifacts, monochrome label pages), but does not resolve top-right alignment or the unspecified minimum footprint. AC-058 remains `BLOCKED` pending explicit owner review/approval.

### Acceptance disposition correction and gate status

| AC | Prior reported disposition | Loop 09 evidence | Final disposition |
| --- | --- | --- | --- |
| AC-011 | NOT_RUN, partial | Real authenticated synthetic Settings browser upload/retrieval/render/reload evidence; supplied independent PDF transparency raster evidence; physical criterion remains unverified. | NOT_RUN, partial |
| AC-051 | PASS_SYNTHETIC (Loop 08) | Authentic historical pairs recovered; prior comparison is structural only; no raster equivalence and exact baseline tree/runtime are unavailable. | NOT_RUN, partial (corrected) |
| AC-056 | PASS_SYNTHETIC (Loop 08) | Supplied raster findings support subparts; explicit top-right requirement is not met, and minimum logo footprint/resolution criterion is underspecified. | NOT_RUN, partial (corrected) |
| AC-058 | BLOCKED | No owner visual approval supplied. | BLOCKED |

Corrected cumulative arithmetic: `49 PASS + 4 NOT_RUN (with partial evidence) + 7 BLOCKED = 60`. This corrects Loop 08's overstatement and is not a target. No other AC disposition changed. Physical qualification remains `0/32`. G00 remains blocked without historical runtime identity and causal upload/retrieval evidence; G01 final and G02 final remain incomplete; G03/G04 remain accepted as `PASS_SYNTHETIC`; G05/G06 remain blocked and were not started.

### Verification and remaining owner decisions

The only new behavioral test is the authenticated Settings UI E2E above. Product and accepted G03/G04 source are unchanged, so the prior exact-scope product/API evidence remains inherited; the full affected-package suite was not rerun. The scoped changed-path command was
`TEST_CHANGED_FILES=$'e2e/smoke/web/settings-logo-transparency.spec.ts\ne2e/fixtures/uploads/school-logo-transparent.synthetic.png\ndocs/session/2026-12-08-inventory-label-v2-progress.md' mise run test:fast` (exit 0). It ran the classifier suite (227 passed / 0 failed / 999 assertions), DB package suite (10 passed / 0 failed / 131 assertions), contracts typecheck/tests (9 contract tests / 49 assertions), TypeBox and contract/UI boundary checks, UI package checks, and fresh database parity. The classifier identified `E2E_INFRASTRUCTURE` and `DOCUMENTATION_ONLY`, `schema_sensitive=yes`, and no backend/frontend source changes. This is not represented as a full API package run.

Documentation checks each exited 0: `bun .github/scripts/check-markdown-links.ts`, `bun .github/scripts/check-markdown-organization.ts`, and `bun .github/scripts/check-current-developer-docs.ts`. `git diff --check` and `git diff --cached --check` exited 0. The Settings UI `SHA256SUMS` and AC-051 package `SHA256SUMS` both validated all listed entries. The recovered artifact checksums and supplied independent review are recorded with their distinct provenance. The test commit is `6ff2ad0947fb7cdf269cc7ffecbdb93d0e2d56df`; the ledger closeout is committed separately so its parent history retains the exact tested tree.

Owner actions before appearance/release acceptance: (1) provide affected-runtime identity and sanitized upload/retrieval facts for G00; (2) decide whether the school-unit heading must be top-right as written and define wrap behavior; (3) define standard/compact minimum visible logo footprint and resolution acceptance/handling; (4) review the actual synthetic and actual-branding appearance where available; (5) complete physical qualification and release approval in the separately authorized phase. No owner approval is inferred here. No PR, CI, push, deployment, production access/mutation, migration, or restart occurred. G05/G06 remain on hold.

## Loop 10 — V2 appearance correction and legacy acceptance

### Closeout disposition

```text
LOOP = 10
LOOP_DISPOSITION = V2_ALIGNMENT_CORRECTED; AC051_ACCEPTED_SYNTHETIC; OWNER_REVIEW_PENDING
SCOPE = V2_SCHOOL_UNIT_ALIGNMENT; LOGO_READABILITY_MEASUREMENT; AC051_RECONCILIATION
REMOTE_MAIN = 50d4ef83ef1762db015a5009b1adae8a2043b77 (fresh targeted discovery)
EXECUTION_BASE = 50d4ef83ef1762db015a5009b1adae8a2043b77
ENTRY_HEAD = 7ca5fdf5c3963e537018e1f839c1f0f242cd26e8
PRODUCT_SOURCE = 826533e9bfc68668ab64d0b16dc3fd1346fea8f0
PRODUCT_SOURCE_TREE = f87ea160b575a7472f0cf1763624786a0431b19a
TEST_COMMIT = 6ba65df56e998968c02aeff42915d3b0e44d1565
TEST_FIX_COMMIT = ad8baff0d675a25a11b25b57a6d7691613355dfd
TESTED_TREE = a93435832a4defb6e4c1e7b4f027c6185e98596f
TESTED_BRANCH_DISTANCE = 29 commits ahead of origin/main before this ledger closeout
BRANCH = codex/inventory-label-v2-loop01
SCHEMA = S61 (unchanged)
G00 = BLOCKED
G01_FINAL = BLOCKED
G02_FINAL = BLOCKED; CORRECTED PDF OWNER REVIEW PENDING
G03 = PASS_SYNTHETIC (RETAINED; AFFECTED PREVIEW/FINAL REGRESSION PASSED)
G04 = PASS_SYNTHETIC (RETAINED)
G05 = BLOCKED; NOT STARTED
G06 = BLOCKED; NOT STARTED
AC_VERIFIED = 50/60
AC_NOT_RUN_WITH_PARTIAL_EVIDENCE = 3/60
AC_BLOCKED = 7/60
PHYSICAL_QUALIFICATION = 0/32
PRODUCT_CHANGES = V2 SCHOOL-UNIT TEXT RIGHT ALIGNMENT; RENDERER IDENTITY 1 TO 2
SCHEMA_CHANGES = NONE
PRODUCTION_MUTATIONS = NONE
PUSH_PR_CI_DEPLOYMENT = NONE
FINAL_RELEASE_ACCEPTANCE = PENDING
```

At entry, the recovered feature worktree was clean at `7ca5fdf5`; `origin/main` was fresh at `50d4ef83`. The configured remote was the intended OperatorOS repository. The shared checkout stayed on `main` at `aae607db51ffb6f18e94c529fd1217675c45a81e`; its unrelated untracked `documents.md` was not changed. The tested tree is `ad8baff0d675a25a11b25b57a6d7691613355dfd` with tree `a93435832a4defb6e4c1e7b4f027c6185e98596f`. The ledger closeout is a later documentation-only commit and does not change that tested tree.

The local product correction is commit `826533e9bfc68668ab64d0b16dc3fd1346fea8f0`. The test-first commit is `6ba65df56e998968c02aeff42915d3b0e44d1565`. The final test fixture typing correction is `ad8baff0d675a25a11b25b57a6d7691613355dfd`. No source branch after the tested tree was included in the verification result.

### V2 alignment correction

The controlling plan requires the originating school-unit heading at the top right. The Loop 09 comparison showed the renderer placed that heading beside the institution content rather than at the right content boundary. The source confirmed the behavior in `planAssetLayout` and its measured `appendBlock` path.

The new regression first failed against product source `cc3aed258aaf3b6c79a7c88faced01148f84446f`. At Labelindo 103 / `LOGO_ONLY`, the measured text end was `89.8961220472441 pt` while the content boundary was `192.30236220472443 pt`, a `102.40624015748033 pt` shortfall. The test command exited 1 as expected:

```sh
AGENT=1 mise exec -- bun test --isolate --test-name-pattern 'right-aligns every V2 school-unit text line' tests/inventory.test.ts
```

The correction makes each V2 school-unit line start at `contentRight - measuredTextWidth`. The existing authoritative layout feeds JSON preflight, visual PDF preview, and final generation. `institutional-v1` continues to use its prior x position. `INVENTORY_LABEL_RENDERER_VERSION` advanced from `1` to `2`, so pending tokens fingerprint the changed output. The snapshot token format, history, settings schema, and V1 layout contract did not change.

The tests measure every school-unit line against the actual right content boundary within `10^-6 pt`. They cover all four registered templates, all three V2 modes, short and wrapped headings, fit failures, and NAME_ONLY with invalid logo bytes. V1 coordinate baselines pass for branded and unbranded output on all four templates. Long school-unit and institution content returns field-specific fit diagnostics rather than truncating.

### Logo readability measurements

The source applies the reported `1.15` V2 factor to existing standard `10 × 5.5 mm` and compact `7 × 3.8 mm` maximum boxes. The resulting bounds are standard `11.50 × 6.325 mm` and compact `8.05 × 4.37 mm`. Placement uses aspect-preserving `scaleToFit`.

The tests and `appearance-measurements.json` record normalized source pixels, actual placed dimensions, placed-image short side, effective PPI, threshold comparison, and PNG visible alpha bounds. The policy is provisional and does not reject uploads or labels. No image is stretched, cropped, upscaled, sharpened, or otherwise transformed to satisfy a threshold.

Measured examples include:

| Synthetic logo | Preset | Placed image | Effective resolution | Provisional result |
| --- | --- | --- | --- | --- |
| Wide transparent PNG, 96 × 32 px | Standard | 11.50 × 3.83 mm | 212 PPI | Placed short side passes 3 mm; preferred 300 PPI is not met. Nontransparent alpha bounds are about 9.22 × 2.99 mm, so visible-artwork size still needs raster/owner review. |
| Tall PNG, 32 × 96 px | Standard | 2.11 × 6.325 mm | 386 PPI | Placed short side is below 3 mm. |
| EXIF-6 JPEG, normalized from 96 × 32 to 32 × 96 px | Compact | 1.457 × 4.37 mm | 558 PPI | Placed short side is below 2 mm. |
| Low-resolution PNG, 24 × 8 px | Standard | 11.50 × 3.83 mm | 53 PPI | Below the 150 PPI review threshold; renderer still fits and generates the PDF. |

The short-side threshold applies to the placed image box, not visible opaque artwork. The PPI value uses normalized source dimensions and actual placed dimensions. It does not measure physical readability.

### AC-051 independent legacy evidence

The authentic Loop 09 archive is `/home/mikhailryu/data/operatoros-run-artifacts/2026-12-09/operatoros-inventory-label-v2-loop09-ac051-legacy-comparison.tar.gz`, SHA-256 `7d0c400342f88dbb281d6a0197dc5f709e0ee238771d34a041e90f4bb8998c97`. Its 13-entry `SHA256SUMS` passed locally. The independent review archive itself was supplied for this loop with SHA-256 `7d0c400342f88dbb281d6a0197dc5f709e0ee238771d34a041e90f4bb8998c97`.

The supplied independent reviewer reports that all 13 manifest-listed files verified, all ten original baseline/replay PDF hashes matched historical metadata, and all five original pairs were pixel-identical within both PyMuPDF 1.26.7 and Poppler 25.06.0 at 300 DPI. The report also records matching extracted text and page dimensions. These raster commands were not run by this agent. The separate evidence JSON with supplied digest `028fd365a435a8b7e1a1ab298f5a7afe7f55cf90f59f2a016572f7ad440af6de` was not present in the local filesystem, so that JSON digest was not independently rehashed.

The exact historical baseline source tree and original runtime versions remain unknown. The controlling AC-051 behavior requires prior V1 behavior/layout to remain, including no automatic V2 activation; it does not require reconstruction of the exact historical toolchain. The authentic paired artifacts and supplied raster results, current V1 default tests, and this loop's all-template V1 coordinate regression support `PASS_SYNTHETIC`. The provenance limitation is retained and does not establish target deployment behavior.

### Corrected V2 appearance package

The owner-transfer package is:

`/home/mikhailryu/data/operatoros-run-artifacts/2026-12-09/operatoros-inventory-label-v2-loop10-appearance.tar.gz`

- SHA-256: `666f17dfc7cd81026bd38f96167c8fc6b7bf473e307d3c4c03beed361791fe47`
- Size: `37,524` bytes
- Contents: `35` files, including `25` actual PDFs, synthetic PNG/JPEG fixtures, two fit-diagnostic JSON files, measured geometry/resolution JSON, README, and SHA256SUMS.
- SHA256SUMS digest: `6785499cdc8a902d08972b4ad1cbb3cfdf29f932f117cc810c4f9338d2442435`; every listed file passed verification.

The PDFs include color samples for all template/mode combinations, short headings, representative monochrome modes, transparent/wide/square/tall/JPEG logos, a low-resolution logo, long standard item text, a partially used calibrated sheet, and a server API preview/final pair. `pdf-lib` parsed the PDFs and checked text, geometry, fit, and measured coordinates. The preview/final API test verified equal page geometry and content commands, and verified that preview created no generation or audit record. The actual preview and final sample PDF hashes also match. No rasterization ran on the corrected package, and no owner visual or physical approval is claimed.

### Verification evidence

All source and tests used synthetic data and isolated in-memory or temporary SQLite/storage fixtures. The repository environment used Bun 1.4.5.

| Check | Command | Result and tested revision |
| --- | --- | --- |
| Expected failing alignment regression | `AGENT=1 mise exec -- bun test --isolate --test-name-pattern 'right-aligns every V2 school-unit text line' tests/inventory.test.ts` | Exit 1 before the correction at product source `cc3aed258aaf3b6c79a7c88faced01148f84446f`; expected boundary mismatch recorded above. |
| Focused corrected appearance, V1, fit, logo, and preview/final tests | From `apps/api`: `OPERATOROS_LABEL_APPEARANCE_ARTIFACT_DIR=/home/mikhailryu/data/operatoros-run-artifacts/2026-12-09/operatoros-inventory-label-v2-loop10-appearance AGENT=1 mise exec -- bun test --isolate --test-name-pattern 'right-aligns every V2 school-unit text line|preserves measured institutional-v1 header placement|measures the provisional V2 logo policy|generates measured V2 appearance samples for owner review|returns a school-unit fit diagnostic|issues a verifiable V2 visual preview without history and records only its matching final PDF' tests/inventory.test.ts` | Exit 0; 6 passed, 0 failed, 655 assertions; tested tree `ad8baff0` / `a9343583`. |
| Full affected package gate, first attempt | `mise run check:affected` | Exit 1 at `826533e9`; API test TypeScript error TS7053 because the test indexed template logo fixtures with a general string ID. No product test ran to a product failure. |
| Focused test typecheck after fixture correction | From `apps/api`: `AGENT=1 mise exec -- bun run typecheck` | Exit 0 at test fixture correction `ad8baff0`. |
| Full affected package gate, final tested tree | `mise run check:affected` | Exit 0; `14/14` Turbo tasks. API 569 tests / 23,337 assertions; web 620 tests / 2,389 assertions plus 4 bundle-report tests / 13 assertions; DB 82 tests; Excel 19; contracts 9 / 49 assertions; UI 8 / 17 assertions. Tested `ad8baff0` tree `a9343583`, base `origin/main` `50d4ef83`. |
| Artifact integrity | `sha256sum -c SHA256SUMS` in Loop 09 AC-051 package and Loop 10 package | Exit 0; 13 original package entries and 34 Loop 10 payload entries verified. The Loop 10 archive contains the manifest as the 35th file. |
| Diff integrity | `git diff --check` | Exit 0 before product commits; documentation checks follow below. |

The first `check:affected` failure was a test fixture type error. The fixture lookup now has an explicit missing-template guard. The final affected run includes the corrected test and all affected package typechecks, tests, and builds. No CI workflow was invoked.

### Acceptance and gate disposition

The denominator remains all 60 AC IDs. The corrected cumulative arithmetic is `50 PASS + 3 NOT_RUN + 7 BLOCKED = 60`.

| AC | Previous final disposition | Loop 10 evidence | New final disposition |
| --- | --- | --- | --- |
| AC-011 | NOT_RUN with partial evidence | Retains Loop 09 authenticated synthetic Settings browser evidence and supplied transparent-PDF raster evidence. No physical result exists. | NOT_RUN with partial evidence |
| AC-051 | NOT_RUN with partial evidence | Five authentic historical V1 pairs were reported pixel-identical in two independent raster engines. Current V1 output positions remain unchanged across all templates. Exact old source/runtime provenance remains unknown but is not required by the criterion. | PASS_SYNTHETIC |
| AC-056 | NOT_RUN with partial evidence | V2 right alignment is corrected and measured; geometry, aspect ratio, fit diagnostics, and logo resolution are documented. Corrected samples have not received independent raster or owner review. | NOT_RUN with partial evidence |
| AC-058 | BLOCKED | No owner approval of the corrected PDFs or actual logo appearance was supplied. | BLOCKED |
| AC-082 | PASS_SYNTHETIC | Reuse Loop 08's supported forward-only migration, restart, encrypted backup, disposable restore, and fail-closed incompatible rollback evidence. No new contradictory evidence. | PASS_SYNTHETIC |
| AC-084 | NOT_RUN | No PR, CI, review, or release artifact qualification was authorized or run. | NOT_RUN |

AC-082 is explicitly retained as PASS_SYNTHETIC. Its old Loop 01 traceability row is historical and is superseded by Loop 08's recovery qualification. No other AC disposition changed. Physical qualification remains `0/32`.

Gate status remains: G00 blocked without causal runtime evidence; G01 final qualification blocked; G02 final qualification blocked pending corrected appearance review and remaining requirements; G03/G04 synthetic technical acceptance retained; G05/G06 blocked and not started. The full plan sequences G05 integration qualification before G06 release/target/physical acceptance. It does not require G06 physical evidence before G05 can begin. G00 remains an independent G05 prerequisite, so no phase amendment is needed and G05 is not authorized in this loop.

### Remaining limitations and handoff

- New corrected PDFs need independent raster review and explicit owner approval. No local rasterizer was installed or used.
- The provisional placed-image thresholds do not establish readable visible artwork or physical print quality. Review the transparent-margin and below-threshold examples in the package.
- AC-011 still has a physical requirement. AC-056 remains partial. AC-058 remains blocked.
- The original logo incident remains unreproduced; `ROOT_CAUSE = UNVERIFIED`. Do not associate this correction or prior startup-storage fixes with G00.
- G05/G06 remain blocked and not started. No target runtime, production resource, PR, CI workflow, deployment, push, or merge was accessed or changed.

The next owner action is to review the corrected Loop 10 archive with an independent rasterizer and decide whether the measured sample appearance is acceptable. G00 still needs the affected runtime identity and sanitized upload/retrieval evidence. Separate authorization remains required before G05 integration qualification.

## Loop 11: Development freeze and integration-entry reconciliation

```text
LOOP_DISPOSITION = DEVELOPMENT_FROZEN; INTEGRATION_ENTRY_RECONCILED
PRODUCT_SOURCE = 826533e9bfc68668ab64d0b16dc3fd1346fea8f0
PRODUCT_SOURCE_TREE = f87ea160b575a7472f0cf1763624786a0431b19a
TESTED_COMMIT = ad8baff0d675a25a11b25b57a6d7691613355dfd
TESTED_TREE = a93435832a4defb6e4c1e7b4f027c6185e98596f
REMOTE_MAIN = EXECUTION_BASE = 50d4ef83ef1762db015a5009b1adae8a2043b77
END_SHA = DOCUMENTATION_CLOSEOUT_COMMIT
PRODUCT_SOURCE_CHANGES = NONE
SCHEMA = S61; RENDERER_ID = 2
G00 = BLOCKED; G01_FINAL = BLOCKED; G02_FINAL = BLOCKED
G03 = PASS_SYNTHETIC; G04 = PASS_SYNTHETIC
G05 = BLOCKED / NOT_STARTED; G06 = BLOCKED / NOT_STARTED
AC_PASS = 50/60
AC_NOT_RUN_PARTIAL = 2/60 (AC-011, AC-056)
AC_NOT_RUN_UNEXECUTED = 1/60 (AC-084)
AC_BLOCKED = 7/60
PHYSICAL_QUALIFICATION = 0/32
OWNER_VISUAL_APPROVAL = PENDING
PRODUCTION_MUTATIONS = NONE
PUSH_PR_CI_MERGE_DEPLOYMENT = NONE
FINAL_RELEASE_ACCEPTANCE = PENDING
```

### Baseline and freeze

The feature worktree was clean at `847cc245b75c9471c83703759962b3c1e85be2eb` before this documentation change. `git ls-remote origin refs/heads/main` returned `50d4ef83ef1762db015a5009b1adae8a2043b77`, matching local `origin/main` and the execution base. The configured origin is `git@github.com:daoistmadness/operatoros.git`; ancestry is 30 commits ahead and zero behind. No main movement or branch divergence was found. Product source `826533e9` is the frozen source; the tested commit `ad8baff0` includes test-fixture typing correction and has tree `a9343583`. This closeout changes documentation only. The shared checkout remains at `aae607db51ffb6f18e94c529fd1217675c45a81e`; its unrelated untracked `documents.md` was preserved.

The owner-authorized development freeze is recorded at product source `826533e9bfc68668ab64d0b16dc3fd1346fea8f0`, tree `f87ea160b575a7472f0cf1763624786a0431b19a`. No source, tests, schema, dependencies, generated PDFs, or application configuration changed in Loop 11. G03/G04 synthetic technical acceptance and the accepted S61, V1-default, renderer identity 2, managed-file, preview, batching, history, audit, authorization, and recovery behavior are retained.

### Independent evidence reconciliation

**Loop 10 corrected appearance package — VERIFIED identity; REPORTED external review.** The supplied review attachment digest is `816f7d33cf05b28443ab815cefe7b7ab4dc50fdedb3d904aff9311b56f34cdb3`. The package at `/home/mikhailryu/data/operatoros-run-artifacts/2026-12-09/operatoros-inventory-label-v2-loop10-appearance.tar.gz` hashes to `666f17dfc7cd81026bd38f96167c8fc6b7bf473e307d3c4c03beed361791fe47` (37,524 bytes, 35 files); its 34 payload checksums were verified previously and its 25 PDFs span 25 pages. The independent attachment reports raster inspection at 300 DPI, all four templates and three V2 modes, 37 school-unit text lines in 23 measured samples plus four API preview/final occurrences, no visible clipping or overlap, corrected right alignment, retained transparency/monochrome behavior, normalized JPEG orientation and partial-sheet placement. It reports a maximum school-unit origin error of `0.0000263 pt`, maximum independent font-advance residual `0.3375 pt` (about 0.12 mm), and zero changed pixels for the preview/final comparison. The matching PDF SHA-256 is `3c4beb719d9ef9a8f21187928294e9293dfa21a0d1494b19fd18e6f8e0f11f7d`. These raster checks were performed by the independent reviewer, not locally.

**AC-051 — PASS_SYNTHETIC retained.** The supplied evidence attachment hashes to `028fd365a435a8b7e1a1ab298f5a7afe7f55cf90f59f2a016572f7ad440af6de` and names the authentic archive SHA-256 `7d0c400342f88dbb281d6a0197dc5f709e0ee238771d34a041e90f4bb8998c97`. The archive is present locally at `/home/mikhailryu/data/operatoros-run-artifacts/2026-12-09/operatoros-inventory-label-v2-loop09-ac051-legacy-comparison.tar.gz` and hashes to that value. Its 13-entry manifest digest is `30e7237f2f9275cdafcf437a13a2a862bc7a2484bb0c134ac657f1dbbbbfa1f9`. The supplied independent review reports all ten original PDF hashes matching historical comparison metadata and five authentic baseline/replay pairs pixel-identical with zero changed pixels in both PyMuPDF 1.26.7 and Poppler 25.06.0 at 300 DPI, with matching text and page dimensions. Current V1 coordinate-preservation tests and the documented V1 defaults/fallback remain supporting local evidence. The historical source tree and original generation-toolchain versions remain unknown; exact historical reconstruction is not required by AC-051's legacy-preservation wording. No raster command was executed locally in this loop.

### AC-056 readability and appearance disposition

The controlling AC-056 wording is: “Logo aspect ratio and minimum footprint validated; zero clipping, overlap or silent truncation; transparent and monochrome output correct.” Loop 10's authorized provisional policy measures allocation and placed-image geometry separately; it does not impose a new runtime upload/generation rejection. Allocation maxima are standard `11.50 × 6.325 mm` and compact `8.05 × 4.37 mm`; provisional minimum placed-image short sides are `3.0 mm` and `2.0 mm`, preferred resolution is `300 PPI`, and below `150 PPI` requires review. Aspect ratio is preserved and managed bytes remain unchanged.

Independent measurements include: standard wide transparent PNG `11.50 × 3.83 mm`, `212 PPI`; compact square PNG `4.37 × 4.37 mm`, `372 PPI`; standard tall PNG `2.11 × 6.33 mm`, `386 PPI`; compact oriented JPEG `1.46 × 4.37 mm`, `558 PPI`; and standard low-resolution PNG `11.50 × 3.83 mm`, `53 PPI`. The tall and JPEG examples fall below the provisional short-side threshold; the low-resolution example falls below the review threshold. For the synthetic transparent source, the non-white visible line is only about `9.22 × 0.36 mm` despite a placed image of about `11.50 × 3.83 mm`, showing that placed box size is not visible-artwork size. The independent reviewer attributes that thin line to the synthetic fixture. These are documented exceptions, not renderer failures or policy-enforced rejection. No actual institution logo was reviewed. Digital alignment, sampled geometry/aspect ratio, transparency, monochrome and sampled clipping/overlap checks are supported; actual-brand readability and physical output remain unverified. AC-056 therefore remains `NOT_RUN` with partial evidence; no owner or physical result is inferred.

### Acceptance register correction and owner decision record

The prior Loop 10 summary's `3 NOT_RUN (partial evidence)` label incorrectly grouped AC-084 with the two partial rows. No AC disposition changes in Loop 11; the current arithmetic is:

| Disposition | Count | Criteria |
| --- | ---: | --- |
| PASS | 50 | Includes AC-051 and AC-082 `PASS_SYNTHETIC`; G03/G04 are retained synthetic technical gate results. |
| NOT_RUN with partial evidence | 2 | AC-011 and AC-056. AC-011 retains prior authenticated synthetic Settings/PDF transparency evidence; its physical requirement is outstanding. |
| NOT_RUN, unexecuted | 1 | AC-084; no PR, exact-head CI, review, or release artifact qualification was executed. |
| BLOCKED | 7 | AC-001, AC-002, AC-003, AC-058, AC-085, AC-086, AC-087. |

All 60 acceptance IDs and all 32 physical scenarios remain in the register. AC-058 is still blocked because the independent reviewer is not the owner. Owner review should reference frozen source `826533e9bfc68668ab64d0b16dc3fd1346fea8f0`, corrected appearance archive SHA-256 `666f17dfc7cd81026bd38f96167c8fc6b7bf473e307d3c4c03beed361791fe47`, and independent review attachment SHA-256 `816f7d33cf05b28443ab815cefe7b7ab4dc50fdedb3d904aff9311b56f34cdb3`. The package shows standard and compact appearance, all three V2 header modes, corrected top-right school-unit headings, and the provisional logo policy and synthetic exceptions above. It uses synthetic logos only. Record separately: (1) approval of corrected synthetic digital appearance — pending; (2) approval of actual institution-logo appearance if required — pending; (3) physical-print qualification — `0/32`; (4) G05 integration authorization — not granted; (5) G06 deployment authorization — not granted; (6) final release acceptance — pending. None implies another.

### G00 and integration/release entry

G00 remains `BLOCKED`; classification is `INSUFFICIENT_EVIDENCE`, root cause `UNVERIFIED`, incident unreproduced. No new affected-runtime identity, sanitized upload/retrieval evidence, or database/storage binding was provided. No denied or unchanged runtime probes were repeated. If evidence becomes available, the owner can provide affected instance/revision, sanitized upload status and response identity, resolved branding ID/reference state, authenticated retrieval status/MIME/size/hash, and actual runtime database/storage binding. If the owner confirms the historical evidence is irretrievable, a proposed amendment may preserve the incident as unreproduced with root cause unverified, defer only the historical reproduction/cause evidence, retain current-source synthetic reliability results, retain AC-003 target upload/retrieval verification and all physical requirements, and state residual risk. This is only a conditional proposal outline: no irretrievability confirmation, amendment approval, gate change, or security exception exists. It cannot waive mandatory repository security, data-protection, release, or deployment controls.

| Phase | Entry/evidence requirements from controlling plan and repository procedure | Loop 11 status |
| --- | --- | --- |
| Before G05 integration | G00–G04 development evidence converged; resolve G00 or obtain explicit owner-approved project-scope amendment; complete applicable G01/G02 development criteria and record owner appearance decision where required (AC-058); retain G03/G04 technical acceptance; establish exact source/test identities and separately authorize integration. | Not eligible: G00 and final G01/G02/AC-058 are unresolved; no integration authorization. |
| During G05 | Maintain AC-to-test/command/artifact/CI/revision traceability; integrate under normal protected-branch review and exact-head discipline; pass required branch checks. Repository guardrails list `preflight`, `frontend`, `api`, `Select E2E scope`, `E2E full regression`, `E2E regression result`, and `CodeQL`. Local validation is not a substitute for exact-head CI/review. | Not run. No PR or CI invocation. The plan states G05 is development/integration qualification; target-only and physical evidence belongs to G06. |
| During G06 | After G05, qualify the exact approved source and immutable CI artifact/provenance; verify image/config digests, SBOM/security scan and schema/recovery compatibility; separately authorize canonical deployment; perform target-runtime checks and the 32-scenario physical matrix; record owner acceptance and exact deployed artifact. Follow `docs/runbooks/release-bundles.md`, `docs/runbooks/ubuntu-server-deployment.md`, and deployment/recovery guardrails. | Not started. No artifact qualification, deployment, target runtime or physical test. |

The sequencing is not circular: the plan explicitly assigns G05 development qualification and G06 target-only/physical completion. AC-058 owner appearance approval is distinct from G06 physical qualification; AC-011's physical check and AC-086's physical matrix remain later G06 work. No G06-only physical or deployed-runtime result is required before G05 can begin. G00 and AC-058 remain independent current blockers to G05; no phase requirement was waived or amended.

### Validation and closeout

No product tests were rerun because Loop 11 changed no product or test input. Existing exact tested-tree evidence remains the Loop 10 `mise run check:affected` result: exit 0, 14/14 Turbo tasks, API 569 tests/23,337 assertions, web 620 tests/2,389 assertions plus four bundle-report tests, DB 82, Excel 19, contracts 9/49 assertions, UI 8/17 assertions. These are inherited Loop 10 results, not new Loop 11 executions. The AC-051 and Loop 10 JSON attachment digests and both local archive hashes were checked in Loop 11; independent raster work remains attributed to its reviewer. Documentation-only checks and `git diff --check` are recorded with this closeout revision. No CI workflow, PR, merge, push, production access/mutation, migration, deployment or physical test occurred.

This supersedes Loop 10's pending independent-raster handoff: that review is now recorded above, while owner appearance approval remains pending. **Next action belongs to the owner:** review and decide the corrected synthetic appearance; provide historical G00 evidence or confirm its irretrievability and decide whether to approve a narrowly scoped amendment; then separately authorize G05 only when its entry requirements are satisfied. No further development loop is authorized by this closeout.

## Loop 12: Owner acceptance reconciliation and conditional G05 integration

### Entry identities and authorization

```text
LOOP_DISPOSITION = OWNER_DECISIONS_RECONCILED; G05_BLOCKED
REMOTE_MAIN_SHA = EXECUTION_BASE_SHA = 50d4ef83ef1762db015a5009b1adae8a2043b77
FROZEN_PRODUCT_SOURCE = 826533e9bfc68668ab64d0b16dc3fd1346fea8f0
FROZEN_PRODUCT_TREE = f87ea160b575a7472f0cf1763624786a0431b19a
ACCEPTED_TEST_COMMIT = ad8baff0d675a25a11b25b57a6d7691613355dfd
ACCEPTED_TEST_TREE = a93435832a4defb6e4c1e7b4f027c6185e98596f
ENTRY_HEAD = 76f4b43247633a75672a60f4b88b6bb93f97888c
G05_ENTRY = ELIGIBLE; G05_EXECUTION = BLOCKED
G05_STATUS = BLOCKED; PR_472_OPEN; REQUIRED_API_AND_E2E_CHECKS_FAILED
PR_472_CHECKED_HEAD = 1208326fe64b854b72ea12c0a80ed43fa3337df7
LOCAL_CLOSEOUT_COMMIT = THIS_LEDGER_COMMIT (not pushed)
G04 = PARTIAL; AC-070_RESPONSIVE_EVIDENCE_CONTRADICTED
G06 = NOT_AUTHORIZED; NOT_STARTED
PRODUCT_SOURCE_CHANGES = NONE
PHYSICAL_QUALIFICATION = 0/32
PRODUCTION_MUTATIONS = NONE
FINAL_RELEASE_ACCEPTANCE = PENDING
```

At entry the feature worktree was clean, branch `codex/inventory-label-v2-loop01` was 31 commits ahead and zero behind, and fresh `git ls-remote origin refs/heads/main` matched `origin/main` at `50d4ef83ef1762db015a5009b1adae8a2043b77`. The frozen source and accepted tested tree are unchanged. Since the tested commit, the only changes are documentation closeout; the earlier test-only fixture correction is included in the accepted tested tree. Shared checkout `main` remains at `aae607db51ffb6f18e94c529fd1217675c45a81e` with untracked `documents.md` untouched.

The supplied owner decisions authorize the specified historical-scope amendment and Standard/Compact review for the corrected synthetic appearance package only. They retain the development freeze, condition G05 authorization on mandatory entry, and explicitly withhold G06 authorization.

### Owner-approved historical-scope amendment

The owner confirms original G00 evidence is irretrievable and authorizes a narrow amendment to the project acceptance scope. This ledger records the amendment as the status authority for the historical planning attachment; it does not alter repository security, data-integrity, recovery, release, or deployment controls.

| Criterion / gate | Amended disposition | Preserved obligation |
| --- | --- | --- |
| AC-001 | `NOT_RUN — OWNER_APPROVED_HISTORICAL_SCOPE_DEFERRED`; not PASS. Historical incident reproduction and historical runtime/source correlation are deferred. | Preserve the unreproduced incident and all historical observations; do not claim a fix. |
| AC-002 | `NOT_RUN — OWNER_APPROVED_HISTORICAL_SCOPE_DEFERRED`; not PASS. Historical causal identification is deferred. | Retain regression requirements for every demonstrated current-source defect; do not attribute later JPEG, storage, cleanup, concurrency, or renderer fixes to the original incident. |
| AC-003 | `BLOCKED` until its designated G06 target verification. | Verify deployed upload/retrieval behavior and actual runtime identity; no synthetic result substitutes. |
| G00 dependency | Satisfied for G05 integration purposes under this owner-approved scope amendment, subject to the remaining G01/G02 development requirements below. The incident remains causally unresolved. | Target, physical, security, migration/recovery, and release obligations remain in their assigned phases. |

This applies the controlling plan's authorized owner resolution for an unreproducible original incident. It changes no mandatory repository/security rule and grants no target or production access.

### Appearance and acceptance reconciliation

The owner approved Standard and Compact digital appearance and accepted the provisional readability policy as nonblocking. Approval applies to frozen source `826533e9bfc68668ab64d0b16dc3fd1346fea8f0`, Loop 10 archive SHA-256 `666f17dfc7cd81026bd38f96167c8fc6b7bf473e307d3c4c03beed361791fe47`, and independent review JSON SHA-256 `816f7d33cf05b28443ab815cefe7b7ab4dc50fdedb3d904aff9311b56f34cdb3`. It covers the reviewed Standard/Compact synthetic samples, all three V2 modes and the corrected top-right school-unit heading. The independent raster findings remain attributed to that reviewer.

- **AC-056: `NOT_RUN` → `PASS_SYNTHETIC`.** The complete digital criterion is supported by measured renderer checks and the independent raster review. The owner accepts the documented below-threshold synthetic cases under the provisional policy: standard/compact minimum placed-image short sides of 3/2 mm, preferred 300 PPI, review below 150 PPI, and existing maximum allocation boxes. Below-threshold results remain measured exceptions; no claim says every synthetic logo meets the thresholds. No upload restriction or hard runtime rejection was added. Actual institution-logo readability is deferred to target qualification, and physical printing remains separate.
- **AC-058: `BLOCKED` → `PASS` (owner-approved digital appearance).** The owner explicitly approves both Standard and Compact corrected digital appearance. The review concerns synthetic-logo samples; actual institution-logo review, physical output, deployment authorization, and final release acceptance are not implied.
- **AC-011 remains `NOT_RUN` with partial evidence.** Authenticated synthetic Settings/PDF transparency evidence is retained; the plan assigns physical verification to G06.
- **AC-051 remains `PASS_SYNTHETIC`; AC-082 remains `PASS_SYNTHETIC`; G03/G04 remain `PASS_SYNTHETIC`.** No contradictory evidence was found.

At the G05 entry checkpoint, the arithmetic was `52 PASS + 2 OWNER_APPROVED_DEFERRED (AC-001/002; underlying disposition NOT_RUN) + 1 NOT_RUN_PARTIAL (AC-011) + 1 NOT_RUN_UNEXECUTED (AC-084) + 4 BLOCKED (AC-003/085/086/087) = 60`. After PR CI ran, current arithmetic is `51 PASS + 2 OWNER_APPROVED_DEFERRED (AC-001/002; underlying disposition NOT_RUN) + 1 NOT_RUN_PARTIAL (AC-011) + 0 NOT_RUN_UNEXECUTED + 6 BLOCKED (AC-003/070/084/085/086/087) = 60`. AC-084 moved from unexecuted to blocked because required API and E2E checks executed but failed. Deferred historical criteria are reported separately and are not counted as passing tests or removed from the denominator. Physical qualification remains `0/32`.

### G01/G02 development qualification

**G01 development: COMPLETE for the amended development scope; synthetic evidence retained.** The Loop 08/09 accepted evidence covers valid and rejected PNG/JPEG admission, boundaries and EXIF, preservation of prior configuration, deduplication and stored-byte integrity, database/storage failures, concurrent replacement/removal, default-branding protection, interrupted-write cleanup and canonical DB-handle protection, direct API role checks, restart, encrypted backup/disposable restore, and supported forward-only recovery. No source change or new defect was identified in Loop 12. Historical AC-001/002 are deferred as above; AC-003 target verification remains in G06. G01 target/final deployment qualification is therefore still pending G06.

**G02 development qualification: COMPLETE; owner-approved digital appearance.** The accepted S61/V1-default/V2-opt-in implementation, three modes, four geometries, measured renderer, corrected V2 alignment and fit behavior remain unchanged. AC-056 and AC-058 now have their applicable digital dispositions. Actual institution-logo evaluation remains G06; this is not production activation or final release acceptance.

### Mandatory G05 entry checkpoint

| Requirement | Evidence / disposition |
| --- | --- |
| Repository instructions, branch, ancestry, remote and branch rules | VERIFIED: root instructions and current `COMMANDS.md`/CI/docs inspected; branch is current with remote main; active repository `main` ruleset is strict and up-to-date. |
| Frozen product and applicable tests | VERIFIED: product `826533e9` / tree `f87ea160`; tested commit `ad8baff0` / tree `a9343583`; no product/test drift after that tested tree. |
| Historical amendment | VERIFIED: explicitly authorized and recorded above; AC-001/002 remain deferred, AC-003 remains G06. |
| G00 dependency for integration | SATISFIED FOR G05 ONLY under amendment; root cause remains unverified. |
| G01 and G02 development requirements | COMPLETE under amended scope; owner appearance decisions reconciled. |
| G03 technical acceptance | PASS_SYNTHETIC retained; no contradictory preview/final evidence. |
| G04 technical acceptance | PARTIAL: prior PASS_SYNTHETIC retained historically, but AC-070 responsive evidence is contradicted by this PR's exact-head browser regression. |
| Migration/recovery evidence | PASS_SYNTHETIC retained for S60→S61, restart, encrypted backup/disposable restore, and forward-only fail-closed recovery. No S60-on-S61 downgrade is claimed. |
| Known critical/high integration defect | Source review found none, but the exact-head required API check failed on a HIGH dependency advisory in inherited `exceljs → unzipper@0.10.14`; G05 merge is blocked pending an authorized correction. |
| Acceptance traceability | VERIFIED: all 60 IDs retained; AC-001/002 deferrals, AC-003 target block, AC-070 responsive blocker, and AC-084 failed required checks are distinct. |
| Owner authorization | VERIFIED: conditional G05 authority applies after this checkpoint; G06 is explicitly not authorized. |
| Security/repository-policy conflict | NONE IDENTIFIED. The historical amendment does not waive mandatory controls. |

`G05_ENTRY = ELIGIBLE`. Eligibility does not claim PR, CI, review, merge, artifact qualification, deployment, or release acceptance has occurred.

### Integration review and repository process

The focused cumulative-diff review checked the S61 additive migration/schema authority, legacy V1 defaults and opt-in V2 settings, managed-logo validation/storage and mutation guards, renderer/preflight/preview/final consistency, selection/batching and history interfaces, generated API/OpenAPI contracts, backup/recovery coverage, existing inventory lifecycle regression coverage, documentation and changelog. No source mismatch or known mandatory critical/high defect was identified. Existing exact-tree evidence is reused: Loop 10 `mise run check:affected` passed 14/14 Turbo tasks (API 569 tests/23,337 assertions; web 620/2,389 plus 4 bundle-report tests; DB 82; Excel 19; contracts 9/49 assertions; UI 8/17). Loop 11 documentation-only checks passed. These are inherited local results, not exact-head PR CI.

Local G05 validation: `bun run check:pre-push` from the feature worktree first stopped because the repository Intent maintainer review had 48 pending cumulative-path items. The applicable maintainer procedure was completed with `intent maintainer review --unchanged` and a recorded reason that the accepted feature changes do not require updates to the installed Elysia guidance. A second `bun run check:pre-push` completed with exit 0; it fetched `main` and used base `50d4ef83ef1762db015a5009b1adae8a2043b77` and entry head `76f4b43247633a75672a60f4b88b6bb93f97888c`. Markdown links, Markdown organization, Intent validation/maintainer checks, changelog validation, architecture validation, and the changed-path `test:fast` tier all passed. Product and test files remain unchanged. This is local integration evidence only; PR CI and exact reviewed-head checks remain required.

Read-only GitHub inspection found no existing PR or remote feature branch before the authorized push. The active `main` repository ruleset (ID `24918867`) requires pull requests, strict/up-to-date status checks, and squash-only merge; it requires zero approving reviews, has no code-owner/last-push approval requirement, and has no bypass actors (`current_user_can_bypass=never`). The classic branch-protection endpoint returns 404 because these rules are provided by the active ruleset. Required exact-head checks are `preflight`, `api`, `frontend`, `Select E2E scope`, `E2E full regression`, `E2E regression result`, and `CodeQL`. G05 may use ordinary protected-branch integration; it does not include the separate release-only Docker qualification campaign. PR [#472](https://github.com/daoistmadness/operatoros/pull/472) was opened at `aeb4f657b7291c547f4243267ba772d6a5a5d12b`; the PR-number changelog update advanced the checked head to `1208326fe64b854b72ea12c0a80ed43fa3337df7`. `preflight`, `frontend`, `Select E2E scope`, and `CodeQL` succeeded. `api`, `E2E full regression`, and aggregate `E2E regression result` failed; release-only checks were skipped and are not passes. Actions run `48259231241`: API job `148148960491` failed in `bun run security:audit` before API package tests because `exceljs` resolves `unzipper@0.10.14`, reported HIGH for GHSA-2756-j7rr-9464 (Zip Slip arbitrary file write). `package.json`, `bun.lock`, and `apps/excel/package.json` do not differ from `origin/main`; the same dependency resolution is present on protected main, so the finding is inherited and not introduced by this feature. No dependency correction was attempted under the development freeze, and auto-merge was not enabled. The PR-triggered E2E run recorded backend 8 passed/0 failed and web 87 passed/5 failed. Three inventory mobile-viewport specs measured 39 px of horizontal overflow on `/inventory` at 390 px (expected at most 1 px); one label-history assertion failed because its text locator matched five rows instead of one, so the assertion did not establish a user-visible generation failure; the remaining web failure was `@lateness @critical` and was not diagnosed in this loop. The mobile overflow is concrete contrary evidence for AC-070's responsive requirement; no cause or product correction was investigated under the freeze. PR checks were repository-triggered; no CI workflow was manually dispatched.

**AC-070 disposition correction: `PASS` → `BLOCKED` (contrary integration evidence).** The required exact-head E2E run recorded 39 px of horizontal overflow on the inventory route at a 390 px viewport in three inventory mobile-viewport specs. This contradicts the responsive portion previously supported by synthetic qualification. The workflow's exact cause remains undiagnosed, and no product/test files were changed. AC-070 and G04 are therefore blocked/partial until the responsive behavior is corrected and requalified. The remaining two E2E failures are tracked above; the repeated history-message locator is a test assertion ambiguity, and the `@lateness @critical` failure was not diagnosed in this bounded closeout.

**AC-084 disposition correction: `NOT_RUN` → `BLOCKED`.** Required PR CI executed on `1208326fe64b854b72ea12c0a80ed43fa3337df7`; the API and E2E checks failed. Exact-head required checks must pass before this criterion can close. The active ruleset requires zero approving reviews; no approval review is a blocker. Any release-only artifact provenance remains with its assigned phase. This is not counted as an unexecuted criterion.

G05 entry was eligible under the owner-approved historical scope amendment, but G05 execution is blocked by the required API security audit and E2E checks. The smallest actions to resume are: owner authorization for a focused remediation of the inherited `exceljs → unzipper` high-severity finding; authorization to correct and requalify the 390 px inventory overflow; and diagnosis/correction of the failing E2E assertion and remaining failures as appropriate. Then run a fresh exact-head required-check set. Do not merge PR #472 unless every required check passes and the branch is current with `main`. Any release artifact provenance not required for development integration remains for G06. G06 remains not authorized; no production, target, migration, physical-print, deployment, or final-release action may be taken.

### Documentation closeout validation

The ledger-only update was validated on the worktree after recording the exact-head CI results. `bunx --no-install --package @tanstack/intent intent maintainer review --unchanged "Loop 12 PR CI closeout updates acceptance evidence and records required-check failures; no installed skill guidance applies or changed."` and `bunx --no-install --package @tanstack/intent intent maintainer check` both exited 0. `bun .github/scripts/check-markdown-links.ts`, `bun .github/scripts/check-markdown-organization.ts`, `bun .github/scripts/check-current-developer-docs.ts`, and `git diff --check` each exited 0. `mise run test:fast` exited 0; it selected `classifier-tests`, `db-package`, `ui-package`, and `fresh-db-parity`, with 227 classifier tests/999 assertions, 10 fresh-database tests/131 assertions, and 9 contract tests/49 assertions reported in the output. No product source, tests, schema, dependency manifest, or lockfile changed in this closeout. These local checks do not replace the failed exact-head API/E2E PR checks.

### Loop 13 required-check remediation

The owner's remediation request authorized a focused correction of the actionable required-check findings on PR #472. Each finding was reproduced or traced before changing files.

- **`api` — inherited HIGH dependency advisory.** `bun run security:audit` failed on `exceljs → unzipper@0.10.14` (GHSA-2756-j7rr-9464). A root `unzipper: 0.12.4` override was added to `package.json`, and `bun.lock` was regenerated; no direct dependency version changed. `bun install --frozen-lockfile` and `bun run security:audit` now pass (no vulnerabilities across 523 packages), and `packages/excel` passes 19/19 tests.
- **Inventory 390 px overflow (AC-070 evidence).** Reproduced locally with the full browser suite. The inventory pagination row kept its controls on one line, so the controls' right edge extended 39 px beyond a 390 px viewport once the shared fixture held more than one page of assets. The pagination container and control group now wrap, and the inventory route measures no horizontal overflow in the mobile-viewport specs.
- **Label history locator ambiguity.** The shared fixture retains several unconfirmed generation rows, so the exact-text assertion matched five elements. The assertion now requires the first matching history row to be visible; the generated record itself is already verified through the history API in the same test.
- **`@lateness @critical` order dependency.** The failure was not a PR regression: `phase11-verification.spec.ts` records fixed `SCHOOL_BREAK` exceptions for `2026-12-14`/`2026-12-15`, which collided with the next-Monday dates computed by `term-lateness.spec.ts` in the shared disposable database. The lateness scenario now asserts its own `EXPECTED` exceptions for the dates it computes instead of depending on suite order.

Local validation after these changes: `bash e2e/run-smoke.sh` reports backend 8 passed/0 failed and web 92 passed/0 failed; the web `InventoryManagement` suite passes 25/25, the web typecheck passes, and `mise run test:fast` passes. These are local results only. AC-070 and AC-084 remain `BLOCKED` until a fresh exact-head required-check run passes; no merge, release, deployment, or G06 activity is implied.
