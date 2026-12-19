# GitHub Actions CI

## Workflows

[`ci.yml`](workflows/ci.yml) is the single repository-owned workflow. On every PR, merge group, and push to `main`, `master`, or `develop`, `preflight` runs before API checks, E2E scope selection, and the complete browser/API smoke suite. The remaining frontend checks run independently. No path exclusions apply. The `main` ruleset requires all nine checks listed under Security settings and rollback for pull requests targeting `main`.

Pull-request label changes also trigger the workflow so `skip-changelog` takes effect immediately. Any label change reruns the required jobs.

The daily schedule runs the dependency audit and rescans the newest successful push or Wednesday scheduled Docker candidate for the exact current protected-main commit. The scan verifies the source tree, workflow event, run and attempt, artifact identity, and archive digest before refreshing Trivy's vulnerability database and scanning both images. The Wednesday schedule also runs full release validation and a clean Docker candidate qualification. Scheduled release and audit jobs do not depend on preflight. A main-only manual dispatch can run the candidate rescan without repeating full release validation. Dependabot checks Bun, Docker Containerfiles, Docker Compose images, and GitHub Actions weekly; CodeQL and Dependency Graph remain separate GitHub-managed workflows.

A manual dispatch on a non-main ref builds that exact source commit as an
ephemeral OCI image, generates Trivy SBOM/scan reports, and probes SQLite in
Bun's embedded `bun:sqlite` runtime. This path retains image metadata and JSON
reports for seven days. It does not upload the OCI image, sign or attest it, or
deploy it. The previous SQLite 3.53.4 acceptance applied only to Bun 1.4.4,
source ID `2026-07-24 19:02:57 bf7c7f30031888f4e796e429ab3978879485813aaca6f641c7b33e4e09459bcc`,
and `docker.io/oven/bun:1.4.4-alpine@sha256:5a1fe2d60106ee903ee62008deab884376f18e07bbb6676cc86e9e1e1e710690`. The workflow
records that historical finding as `OPEN` with disposition `ACCEPTED`. Current
source pins Bun 1.4.5, whose release updates SQLite to 3.54.1; its candidate
must pass the normal runtime probe and scan with the finding resolved. Any
affected SQLite identity remains blocked. A runtime-gate PASS does not make
the unsigned candidate a release artifact.

The `preflight` job validates Markdown links and organization, validates agent skills, runs the Intent maintainer check against the event base, and checks the pull-request changelog. It fetches the pull-request, merge-group, or push base before the maintainer check. A first push with an all-zero `before` SHA falls back to the event SHA. A failed preflight skips `api`, E2E scope selection, and `E2E full regression`; `E2E regression result` still runs and fails when those required results are missing. The main ruleset requires `preflight` so a failed gate cannot pass as a successful skipped check.

The `api` job's `bun run turbo:check` runs all package tests, including security, auth, backup/restore, and SQLite migration tests, plus workspace and launcher typechecks and the Bun production build with the locked Tailwind 4.2.2 compiler. A separate blocking step runs Bun 1.4.5's `bun check` across six workspaces. The `frontend` job uses the same frozen lockfile for its dependency and boundary checks, validates docs structure and the index, tests documentation checker fixtures, checks current developer commands, and verifies every package file in the agent-skills tarball. It installs the tarball into a temporary consumer with lifecycle scripts disabled and verifies allowlisted discovery and task-scoped loading. The `E2E full regression` job runs `make e2e-smoke` with no scenario filter after preflight passes: the default Chromium scenarios, API smoke checks, and disposable reset and enrollment verification run. The two browser measurement scenarios remain opt-in. Separate readiness tests run during full release validation. It no longer repeats the API unit suite, web unit suite, or production build after the browser suite. `E2E regression result` rejects skipped, cancelled, failed, or missing results.

The previous merged-main E2E run `39458747765` measured `6m22s` inside the regression command, including `4m06s` for the complete smoke suite. The remaining `2m16s` repeated tests and a build already covered by the required `api` job. PR #252 measured `4m02s` for the smoke command after consolidation. See [CI performance](../docs/reference/ci-performance.md) for measured job durations and queue-time limits.

All Linux jobs use GitHub-hosted `ubuntu-26.04` x64. Pull-request CI checks the disposable development database through `mise run doctor`; the full release tier also runs doctor weekly or by manual request.

The `gold-standard` job runs after the required application, E2E, and Docker jobs on pull requests, merge groups, and protected-main pushes. It records the aggregate result and is one of the nine required ruleset checks. It fails on failed, cancelled, skipped, missing, or stale evidence. Workflow job results are bound to the current run's candidate commit. Pull requests and merge groups require the GitHub Code Scanning app (`57789`) check to match the source commit. On protected-main pushes, GitHub's managed CodeQL setup emits per-language `Analyze (...)` jobs from the GitHub Actions app (`15368`) rather than the Code Scanning umbrella check. The evaluator requires the exact current set (`Analyze (actions)`, `Analyze (javascript-typescript)`, and `Analyze (python)`) to be successful on the pushed commit and part of the same check suite. It waits up to five minutes and fails closed if either evidence form is missing or cannot be read.

The evaluator accepts a Docker or CodeQL inapplicable result only when the exact base-to-candidate diff contains allowlisted Markdown documentation, and the proof matches the candidate commit, tree, base, and changed-path digest. Empty, unknown, binary, workflow, source, dependency, runtime, database, deployment, or Docker changes remain applicable. The Docker qualification job currently runs for every pull request, merge group, and protected-main push, so the documentation-only exception is used only if a future workflow condition explicitly skips it.

The aggregate evidence artifact records each check state, revision, source app, run link, candidate tree, and any inapplicability proof for 14 days. The Docker qualification and independent consumer also expose the exact source commit, tree, workflow run, attempt, and archive digest; the aggregate blocks if those identities are missing or disagree. Because this repository is user-owned with no independent workflow source, the workflow and evaluator remain editable by a pull request. Owner risk acceptance was recorded for that residual self-weakening risk before the `Docker Compose release candidate qualification` and `gold-standard` contexts were added to the main ruleset; see the Loop 04 closure evidence. The existing `CodeQL` check remains independently required by the main ruleset.

## Toolchain and dependency setup

[`actions/setup-bun`](actions/setup-bun/action.yml) reads the exact Mise version from `min_version` in [`mise.toml`](../mise.toml), downloads the corresponding pinned release asset with the workflow's read-only `contents` token, and verifies the archive and extracted binary against the release's Minisign-verified checksums. CI currently uses Mise 2026.12.6. It then installs the tools in [`mise.toml`](../mise.toml) and [`mise.lock`](../mise.lock), verifies Bun 1.4.5, hk 2.8.1, Node.js 24.19.0, and the Turbo version declared by the root package manifest and lockfile, then runs `bun install --frozen-lockfile` from the repository root. The action works in jobs with a different default working directory. A version change must update the release asset ID and both checksums in the action; the runtime version assertion fails if those values no longer match the repository minimum.

External actions use verified full commit SHAs. The workflow pins `actions/checkout` v7.0.1, `jdx/mise-action` v5.1.1, `actions/cache` v6.1.0, and `actions/upload-artifact` v6.0.0. Dependabot checks Bun, Docker Containerfiles, and GitHub Actions weekly.

## Caching

- Preflight restores the setup caches and sets `cache-write: false`. It does not save a second copy of the setup caches.
- The setup action caches mise's content-addressed download store with a key hashed from the setup action, checked-in configuration, and lockfile, so version or integrity changes invalidate it. Mise retries transient download failures six times and checks cached downloads against their lockfile checksums. Setup fails if the download store is empty. The action does not restore installed tool trees.
- Bun downloads use an exact key containing OS, architecture, Bun version, and `bun.lock`; there are no stale restore prefixes.
- The API job caches `.turbo` by runner, Turbo version, lock/toolchain inputs, and commit. Restore prefixes can reuse older task outputs because Turbo validates its own content hashes. Cache hit and check duration appear in the job summary.
- Playwright is pinned to 1.65.0 and runs under Bun. Chromium uses an exact cache key from Ubuntu version, architecture, the web manifest, and `bun.lock`. `playwright install --with-deps chromium` still runs so the runner installs required system libraries even on a browser-cache hit.
- Setup, Turbo, and browser caches are saved only on trusted push, schedule, or manual runs. Pull requests and merge groups restore without saving. The Monday audit restores setup caches without saving them.

No cache contains application data, credentials, or database files. PR code uses `pull_request` with `contents: read`; no privileged `pull_request_target` execution is used.

## Running and debugging

Run `bun run check:pre-push` before pushing. The hk pre-push hook runs it with the Markdown, skills, Intent maintainer, and changelog checks used by CI. The local changelog check runs in PR mode against the merge base with `origin/main`. Use GitHub Actions **Run workflow** for `CI` to run full validation. Run `bun run security:audit` locally for an isolated lockfile audit. The former E2E and security-audit workflow files are consolidated into CI; older runs can remain visible in GitHub history.

CI summaries report cache hits and Turbo duration. E2E uploads summaries, synthetic database before/after metadata, and JUnit XML for 14 days; failures also upload logs, screenshots, and traces for 7 days. The full release job uploads its E2E evidence on failure. These artifacts do not contain SQLite database files.

The E2E job keeps its fixed admin credentials scoped to the test job. The runners create and seed disposable synthetic SQLite roots, verify reset/enrollment boundaries, and never use the protected operational database.

## Security settings and rollback

The Mise version floor in `mise.toml` is the CI version source. The setup
action checks that the downloaded release and binary match its pinned asset ID
and checksums, and the runtime assertion compares the installed version with
that floor. Roll back a Mise change through a protected PR that restores the
floor, release asset ID/checksums, lockfile, cache-key inputs, and guidance as
one change. Do not lower the floor while retaining a newer lock format, or
reuse an archive/binary checksum for a different release. This CI rollback
does not change a developer's installed Mise binary or application data.

Workflow jobs default to `contents: read`. Docker qualification retains a feature-ref archive for one day only so a separate GitHub-hosted job can import and consume the exact bytes. It receives no attestation permissions. On protected `main`, the candidate archive is retained for 30 days. The attestation job receives `id-token: write` and `attestations: write` only after Compose rehearsal, image SBOM and Trivy checks, full release validation, E2E, and the isolated consumer succeed. GitHub's separate default CodeQL setup scans JavaScript/TypeScript, Python, and Actions; its required `CodeQL` result must remain enforced for PR integration. Repository secret scanning and push protection remain enabled.

The active [`main` ruleset](https://github.com/daoistmadness/operatoros/rules/24918867) requires pull requests and strict, up-to-date status checks. It requires zero approving reviews, no code-owner review, and no last-push approval. It has no bypass actors, including administrators, and blocks branch deletion and force-push. This is ruleset enforcement; the classic branch-protection endpoint can return 404 even while these rules apply. The repository has a personal-account owner, so there is no parent organization ruleset.

The active `main` ruleset requires these nine checks from their trusted GitHub integrations:

- `api`, `frontend`, and `preflight` (GitHub Actions, app ID `15368`);
- `Select E2E scope`, `E2E full regression`, and `E2E regression result` (GitHub Actions, app ID `15368`);
- `Docker Compose release candidate qualification` and `gold-standard` (GitHub Actions, app ID `15368`);
- `CodeQL` (GitHub Code Scanning, app ID `57789`).

`preflight` covers relative Markdown links, Markdown organization and index, the changelog rule, agent-skill validation, and Intent maintainer review. `api` covers frozen installation, the security audit, hk lint/architecture, Turbo workspace typechecks/tests (including security behavior)/production build, development-launcher typecheck, synthetic SQLite migration/fresh-schema tests, runtime health, TypeBox, architecture fixtures, and contract boundaries. `frontend` covers dependency consistency, package-manager regressions, UI/web boundaries, OpenAPI drift, documentation checker fixtures, current developer guidance, and the tarball consumer smoke test. No production credentials or real student data are needed. Weekly/manual full release validation remains an additional gate, not a required PR check that is skipped on ordinary PRs.

Enable repository auto-merge only after effective protection enforces all checks. Allow only squash merges and automatic deletion of merged feature branches; the ruleset protects `main` from deletion. No merge queue is configured; strict up-to-date validation serializes changes against the latest base. Reinspect live repository settings and `/rules/branches/main` before merging; checked-in documentation is not proof of effective protection.

Use the [contributor PR procedure](../CONTRIBUTING.md) for merge and recovery. A failed check blocks merging. Keep evidence in Actions and the PR, allow at most two focused correction attempts, and leave unresolved PRs open. Reverting a workflow change uses a new protected PR; never disable a rule to recover.

## Manual release artifacts

The `Manual release bundle` job runs only on a main-branch manual dispatch after
full release validation and E2E acceptance. It builds the Bun API OCI image and
SPA from the event SHA, records the embedded Bun/SQLite finding disposition,
requires the pinned Bun 1.4.5 image and SQLite 3.54.1 with the finding resolved,
attests the bundle, tests an isolated consumer, and retains it for 90 days. No
scheduled, push, or PR event publishes a bundle. See the
[release bundle runbook](../docs/runbooks/release-bundles.md) for verification,
security limitations, helper adoption, and CI rollback.

A manual dispatch on a non-main branch runs full validation and builds an
ephemeral Bun API candidate for Trivy scanning and embedded SQLite
qualification. The candidate is not uploaded, signed, or published; sanitized
reports are retained for seven days. It must use the pinned Bun 1.4.5 image and
SQLite 3.54.1, with the finding resolved by the fixed version. Affected or
mismatched runtime identities are rejected, so a successful workflow can still
report the candidate as blocked.

The Docker candidate job now runs automatically for every pull request, merge
group candidate, and protected `main` push. It conservatively qualifies all
changes, including documentation-only changes, so unknown or ambiguous paths
cannot skip runtime checks. Pull request evidence identifies the GitHub
integration candidate separately from the PR head and base; merge-group evidence
identifies the exact group head and base; protected-main evidence identifies the
exact pushed commit. The job records the candidate commit and Git tree, verifies
the checkout again after qualification, and passes this identity with the
checksummed archive to a separate GitHub-hosted consumer. The consumer verifies
that its checkout and run identity match the qualification artifact before
loading the exact images. Both Docker jobs run on every pull request, merge group, and protected-main push; the qualification job is itself a required status context, and the `gold-standard` required aggregate fails when the isolated consumer does not succeed.

Candidate finalization downloads Trivy's vulnerability database once, records
its schema version, update time, next-update deadline, download time, and scan
time in the immutable candidate manifest, then scans both images against that
same database snapshot. Candidate verification rejects missing, expired, or
stale database evidence. The daily rescan keeps the prior artifact immutable
and retains a separate report with the current database identity, exact image
config digests, vulnerability reports, package SBOMs, and their hashes. It
reports the deployed artifact digest as `UNKNOWN` when no repository evidence
supplies one. The scheduled workflow does not access production. The daily
scan and weekly rebuild remain observation evidence and do not add required
checks or publish a production release.

The candidate job uses the existing Docker Compose qualification with synthetic
SQLite data and random credentials, validates runtime and routes, switches to a
prior-main API image to rehearse rollback, checks database integrity before and
after both images, scans the exact API and Caddy images, and verifies the final
archive checksum and report identities. PR and merge-group candidate artifacts
are retained for one day; protected-main artifacts are retained for 30 days.
The workflow does not publish to a registry or deploy. PR jobs receive no
production secrets, attestation permissions, or publishing credentials and do
not use `pull_request_target`. Manual and reusable qualification paths remain
available; those runs also require full release validation and E2E to pass.
Only a protected-main manual or reusable run can reach the separate attestation
job, which receives `id-token: write` and `attestations: write` after Compose
qualification and isolated consumption succeed. See the
[Docker release candidate procedure](../docs/runbooks/release-bundles.md#prepare-a-docker-host-change).

The confirmed `deployment-rehearsal.yml` entry point is restricted to `main`
and calls this workflow as a reusable workflow with
`docker_qualification: true`. It runs the same Docker qualification and
protected-main attestation. It does not invoke the historical Podman rehearsal
script.

Historical candidate results and their source/artifact identities are recorded
in the [release-bundle runbook](../docs/runbooks/release-bundles.md#historical-qualification-record-pre-single-image-pipeline).
The dated S56 production acceptance is recorded in the
[Docker Compose deployment decision](../docs/decisions/docker-compose-deployment.md).
Neither record establishes the currently running production release or schema.

The API job also runs the pinned Trivy OCI-layout compatibility test on a
synthetic image in an isolated rootless store. It creates no release bundle.
Failed compatibility or release build/scan steps retain only allowlisted
non-sensitive JSON/log/text diagnostics for seven days; Docker scan failures
retain the same bounded files, and scanner failures remain blocking. Both
scanner report identities must match the exported image config.
