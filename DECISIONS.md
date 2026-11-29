---
status: current
last_reviewed: 2026-11-29
---

# OperatorOS stability decisions

## Decisions from the 25 most recent pull requests

Reviewed the 25 newest GitHub PRs returned on 2026-11-13: #362–#386. PR #386
was open; #362–#385 were merged. Review covered titles, descriptions, changed
files, and the hosted/local failure and validation evidence recorded in the PRs.
The recurring lessons are:

- **Bind each release result to its source and artifact.** PRs #366, #380, and
  #381 bind qualification to source, run, artifact, and image identity. PRs
  #382, #384, #385, and #386 show why those records also need exact merge and
  post-merge CI/CodeQL commits, with skipped release jobs reported as skipped.
  Keep signing fail-closed until the runtime inventory, scan, and security
  disposition match the same source and image digest.
- **Test state changes, not only health.** PRs #375 and #376 preserve a unique
  write made after backup across restart, rollback, and interrupted recovery.
  Require the same invariant in future rehearsal evidence; a healthy endpoint
  or pre-backup row is insufficient.
- **Carry one verified runtime context through every operation.** PRs #362,
  #369, #371, and #374 exposed storage configuration drift, a non-empty
  bootstrap root, and a validator that lost the accepted private Podman
  context. PR #383 found active systemd-managed monitors missing from the
  queried Podman listing, so that runtime context still needs reconciliation.
  Pass the verified context to validators and units, and assert effective
  identity and paths.
- **Make failures and cleanup auditable without leaking internals.** PRs #367
  through #375 show how stale stage names, missing operation identity, combined
  stdout/stderr, and incomplete cleanup can hide the first failure. Keep stable
  allowlisted failure classes, the last completed guard, operation and exit
  status, and cleanup status. Keep raw stderr, secrets, databases, private
  paths, and shared stores out of retained evidence.
- **Keep privileges and host acceptance narrow.** PRs #363 and #377–#379
  separate preparation from host changes, allow only the Caddy capability
  required by the pinned image, and disable its unused admin endpoint. PR #383
  hardened Windows checks but left the actual restore and Identity A/B results
  unverified. Static checks do not replace an authorized Windows run.
- **Make CI prerequisites deterministic.** PR #383 authenticated the existing
  checksum-pinned mise asset request with the workflow's read-only token after
  hosted bootstrap failures. Keep both asset and extracted-binary hashes
  pinned, and grant only `contents: read`.
- **Close each fix at the boundary that failed.** PRs #365 and #378–#379 added
  checks for the actual GitHub response shape and pinned image behavior; PRs
  #367–#376 added isolated rehearsal checks after recorded hosted failures.
  Keep a small regression test for each reproduced failure and run the exact
  image or host boundary that unit tests cannot cover.
- **Run lifecycle checks on the scanned image.** PR #387 now binds isolated
  API startup, clean stop/restart, encrypted backup, and disposable restore to
  the candidate image config ID and source revision covered by runtime and scan
  reports. A locally rebuilt image helps debug the harness; only the hosted
  same-image result qualifies that candidate.

The resulting order is to qualify the final image runtime, run exact-source CI,
bind the SBOM and provenance to one digest, exercise lifecycle and recovery
against that image, then verify independent recovery and access controls before
any production decision. Keep the single-server SQLite architecture and
production NO-GO boundary in place.

## Current decisions

- Keep the existing single-server design: Elysia API, browser frontend, and
  file-backed SQLite. Do not add a database service or broaden the runtime
  migration without evidence and review.
- Bun 1.4.5 is pinned across mise, package metadata, CI, development containers,
  and the proposed API image. Bun's release notes report SQLite 3.54.1, above
  the affected range for CVE-2026-119373. Application controls still reject
  virtual tables and have no FTS5 query path; they do not patch SQLite. The
  exact-source Docker candidate report independently verifies the embedded
  SQLite 3.54.1 engine and marks the finding `RESOLVED_BY_FIXED_VERSION`.
  This evidence applies to the candidate image only; no production runtime was
  checked or changed.
- PR #399 was merged as `99574ecffe84d470e19ab374f3dc7804e158bf63`.
  Protected-main run [44982611327](https://github.com/daoistmadness/operatoros/actions/runs/44982611327)
  passed full release validation, E2E, Docker Compose startup and rollback, and
  protected-main archive attestation. Artifact `14738472380` has source SHA
  `99574ecffe84d470e19ab374f3dc7804e158bf63` and archive SHA-256
  `6135be84f7ea683a4b106310a8b69ca8c92a6ce624f0bd2567119b0d9ae4e580`.
  The Docker selector skipped the separate Manual release bundle job; there is
  no SBOM, Trivy image scan, or isolated-consumer result for this archive.
  Keep it a review candidate until those release checks and target-host gates
  pass. The prior Node artifact below does not qualify this source.
- PR #380 was squash-merged at `e410a562bce588e70573cc8eb0d0d83b6e0e9106`
  after all seven required checks passed. Keep the embedded-runtime release
  gate in force; the merge does not qualify the current Bun/SQLite runtime.
- Historical Node release for PR #387: it was squash-merged at
  `fe05ad2ca6c115616ec97bfc5a3ad36cf55a2e98`.
  Main release run [43408580871](https://github.com/daoistmadness/operatoros/actions/runs/43408580871)
  produced an attested, immutable bundle; its exact-source verifier, Node/SQLite
  gate, Trivy scan, SBOM, and isolated consumer all passed. The signed OCI uses
  Node 24.22.3 and SQLite 3.54.1 in both providers. Bundle SHA-256 is
  `d4ea92904c7b5bb6f87d8c4418fe12082c829de154d606b4bf007a2f584e272e`; OCI
  manifest is `sha256:0485346284956100517d06d4b4448eb4dcf10ca79f7cbe31412121c8e4e81d81`.
  This evidence applies to that Node-based source only. It does not qualify the
  current Bun source. The artifact was not imported to OPRSERVER. The current
  Docker candidate fixes the embedded SQLite version for its exact image, but
  host rehearsal, recovery, access-control, and full release checks remain
  open. The prior Bun acceptance was limited to its recorded image identity;
  no deployment was authorized.
- PR #388 merged at `37bfa038b3054bf2a113bbd58925320cd6b2c55f`. Post-merge
  CI run `43418614983` and CodeQL run `43418614165` passed. Hosted rehearsal
  [43419441002](https://github.com/daoistmadness/operatoros/actions/runs/43419441002)
  used signed artifact `14028942446` on disposable Ubuntu 24.04 and passed its
  synthetic deployment, SQLite preservation, rollback, and interrupted-recovery
  checks. The retained evidence artifact is `14034070389`;
  `rehearsal-evidence.json` SHA-256 is
  `b7c6953b5d7306d598ba4a2c71ad0a2f874dad92c13effb418a1a9fdea8f4301`. This
  does not qualify OPRSERVER or close Windows recovery, D2, or Gate E. No
  production data or host service was touched.
- Enforce squash-only merges in both the repository settings and the active
  `main` ruleset. Strict status checks, no-bypass enforcement, and branch
  deletion/force-push protection remain enabled.
- Fetch the checksum-pinned mise release asset using the workflow's
  read-only `contents` token. Anonymous GitHub API traffic shares a 60-request
  hourly limit by originating IP ([GitHub rate-limit policy](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api));
  keep the release asset ID and archive and binary checksums pinned, and do not
  grant the bootstrap write permissions.
- Historical G3 candidate runs 43381159685–43396108609 record the source and
  artifact iterations before release. Those local OCI candidates used Node
  24.22.3 and `better-sqlite3` 13.1.1 with SQLite 3.54.1 in both `node:sqlite`
  and the native addon; their final images contained no Bun
  runtime. The image base digest is pinned, the Node binary and both SQLite
  copies are probed from the image, and local synthetic API, worker, restart,
  encrypted-backup, and restore checks passed. Node 24.22.3
  is the official security release ([release](https://nodejs.org/en/blog/release/v24.22.3),
  [security advisory](https://nodejs.org/en/blog/vulnerability/november-2026-security-releases)).
  Exact-source candidate run [43381159685](https://github.com/daoistmadness/operatoros/actions/runs/43381159685)
  passed runtime, scan, and same-image lifecycle gates on source `7231cdf`.
  Full release validation and E2E also passed; the main-only release bundle was
  skipped. The image was ephemeral and unsigned.
  The hosted lifecycle check covers clean source identity, API readiness,
  restart, encrypted backup, and isolated restore.
  Both clean-source acceptance and dirty-source rejection now have focused
  tests. The official
  [Bun release list](https://github.com/oven-sh/bun/releases)
  still showed v1.4.4 on 2026-11-13, and the active host probe reports SQLite
  3.53.4. No supported patched Bun runtime was found; SQLite 3.54.1 is listed
  in the [official release history](https://www.sqlite.org/chronology.html).
  At that time, Bun remained the local build/development tool. This candidate
  does not qualify a release artifact or production host. The 2026-11-13 note
  that no security exception was active predates the owner's 2026-11-16
  acceptance of the exact pinned Bun finding recorded above.
  The later exact-source run [43385232734](https://github.com/daoistmadness/operatoros/actions/runs/43385232734)
  passed runtime, scan, and all eight lifecycle stages on `c4b6cf6`; full
  release validation passed in 569 seconds and E2E passed. The manual bundle
  remained skipped on the non-main dispatch. The image remains ephemeral and
  unsigned; PR review, signed provenance, and target-host rehearsal remain.
  Exact-source run [43388751408](https://github.com/daoistmadness/operatoros/actions/runs/43388751408)
  then passed on `a5fc398`. Node 24.22.3 and both SQLite providers reported
  3.54.1 with FTS5; Trivy found zero vulnerabilities across its Alpine and
  Node targets. The embedded-runtime report marks CVE-2026-119373 resolved.
  All eight lifecycle stages, E2E, and full release validation passed. The
  run took 678 seconds. The candidate remained ephemeral and unsigned.
  The next exact-source run [43392577115](https://github.com/daoistmadness/operatoros/actions/runs/43392577115)
  passed on `224741a0f7af2046a572724e2c8d808bca0e6a48`. Node 24.22.3 and both
  SQLite providers reported 3.54.1 with FTS5; Trivy found zero vulnerabilities
  in the Alpine and Node targets; CycloneDX and embedded-runtime evidence mark
  CVE-2026-119373 resolved. All eight lifecycle stages, E2E, and full release
  validation passed in 662 seconds. Manifest `sha256:81676cfcfd87dc9383391f6755f4a706c261567dc1841d492d7a81cd699122ac`,
  config `sha256:9d301cc684212d1a9eec0fb1e652f405bc4f16291f5101fe0014ec11eba2d40a`,
  and archive SHA-256 `44eef8d5614e10da23caa0805811549c240902a2af4adc56254500b740a9325b`.
  The manual bundle was skipped; the candidate remains ephemeral and unsigned.
  Exact-source workflow [43396108609](https://github.com/daoistmadness/operatoros/actions/runs/43396108609)
  then passed on `1dc7f7bde84b14d32112477891c1ea0fee955332`. Both SQLite
  providers reported 3.54.1 with FTS5, Trivy found zero Alpine/Node
  vulnerabilities, and all eight lifecycle stages passed. Full release
  validation and E2E passed in 585 seconds and 3m 2s respectively. Manifest
  `sha256:8e6a808660948822f2c9f0e0bdb406e72ac78e01ba41e9100b7a514518b0cfc8`,
  image config `sha256:c62521e9fb8d38aeb5b0eba0c8ca3463ca440b556f0a46c8716ba079aa36bd2f`,
  and archive SHA-256 `82d1638403b1fc7ae0aeee4fc67947f33067e7578b08db820ae746f0f26c737f`.
  The release bundle was skipped; the candidate remains ephemeral and unsigned.
- The first local Node-image lifecycle run exposed a shutdown bug: closing the
  raw adapter server bypassed Elysia `onStop` hooks, leaving the backup
  scheduler and employee-retention timer active while SQLite closed. The timer
  then queried a closed database, and SIGTERM did not exit cleanly. The server
  now calls `app.stop(true)` for both adapters so lifecycle hooks run before
  the database and operation lock close. The corrected exact-source image
  passed three clean SIGTERM stops, API readiness, encrypted backup and active
  restore, schema/integrity validation, and pre/post-backup sentinel checks on
  synthetic data. Evidence is recorded in the [stability report](STABILITY_REPORT.md).
- The hosted Node candidate scan on source `5dece3befffcdf3b4015918643b499d37ccb7255`
  found 19 CVEs: 6 High, 12 Medium, and 1 Low. Trivy located every finding in
  the Node base image's unused npm tree at
  `/usr/local/lib/node_modules/npm`; the application does not invoke npm at
  runtime. Remove npm and its `npm`/`npx` shims from the final image, and make
  the shared candidate and release verifier reject any unresolved High or Critical
  Trivy finding. Keep all scan findings in the retained SBOM/report; do not
  suppress them. The exact-source scan on `789c2a33` passed with zero Trivy
  findings after npm was removed. Candidate run 43381159685 then passed the
  lifecycle step on source `7231cdf`. That evidence is tied to its source;
  later test or report changes need their own exact-source checks.
  The pinned-scanner compatibility fixture checks OCI normalization, report
  identity, and corrupt-archive rejection; its minimal image is not a current
  vulnerability-detection positive control. Real Trivy run 43365066088 did
  report 19 findings in the removed npm tree, and unit tests verify that the
  release gate rejects injected High/Critical findings. Keep these scopes
  distinct when describing scanner evidence.
- A read-only OPRSERVER recheck found the Beszel agent and Uptime Kuma Quadlet
  units active with live conmon and application payload processes. Their
  loopback responses were 200 and 302. Podman 5.7.0 rootless default and
  external listings still omit both containers, and `podman container exists`
  rejects their live IDs. Do not sync, repair, or restart the state while the
  services are running. The cause and alert delivery/ownership remain unknown;
  retain this as a Gate E blocker until an owner-approved recovery path is
  established. Evidence: external `gate-e-monitoring-state-recheck-20261113.json`.
  A further read-only probe found that both conmon processes use the
  configured graph and run roots, but their bundle paths and overlay-container
  metadata directories are absent while the units and payloads stay active.
  The cause remains unknown. No repair or restart was attempted. Evidence:
  external `gate-e-monitoring-orphaned-state-probe-20261113.json` and its
  SHA-256 file.
- Do not rebind the development service or migrate its live database until a
  relaunchable s48 source and source-plus-database recovery path pass isolated
  tests, a fresh backup is verified, and development cutover is authorized.
- Do not change Tailscale, firewall, production routes, host services, or
  production data as part of readiness work.
- D2 access evidence must come from separate online Windows Tailscale sessions.
  Compare device and user fingerprints, have a tailnet administrator map them
  to the approved identities and verify effective grants, and require TCP 443
  to fail for both identities. A command-line identity label or an offline
  device is not authorization evidence.
- Keep the proposed audit-log rotation policy in draft until its host config,
  retention, disk budget, and named monitoring owner are accepted. A synthetic
  logrotate drill does not authorize changes to host logging configuration.
- Keep production NO-GO until all mandatory gates pass and the owner explicitly
  authorizes deployment.

These are status decisions, not replacements for the canonical architecture
and operating procedures linked below.

## Excel Option A residual-risk acceptance (2026-11-29)

The owner accepted Option A for the approved attendance-focused Excel workload
on 2026-11-29. The accepted application-source baseline is protected main
`2fd561ec182bd39d9f2a0f145f9df75628f4e875`. The bounded capacity campaign
used application source `13291d43b20d5fb9e93e0386a9fb5812a04f7650`, which
remained unchanged through PR #437. [PR #436](https://github.com/daoistmadness/operatoros/pull/436)
records source acceptance. [PR #437](https://github.com/daoistmadness/operatoros/pull/437)
records the recovery procedure and capacity evidence.

The accepted workload is a 5,000-row XLSX attendance import with one queued
assigned-class attendance export, authenticated API reads, a repeated
import/export pair, and controlled parser cancellation and recovery. It also
includes a separate 1,000-row BIFF8 attendance import. Existing parser and
admission controls remain at 512 MiB (`536870912` bytes) and one CPU.

The owner accepts these residual risks within that boundary:

- The parser subprocess and API share one memory cgroup. RSS sampling does not
  enforce a separate hard memory limit.
- Memory exhaustion can interrupt the API and in-flight operations.
- If the API cannot confirm that it reaped the parser, Excel admission can
  remain unavailable until service recovery.
- Operators must verify persisted state before replaying an interrupted
  mutating request. Any production restart needs separate authorization under
  the [Ubuntu server deployment runbook](docs/runbooks/ubuntu-server-deployment.md#excel-admission-lockout-and-interrupted-import-recovery).

This acceptance excludes larger workbooks, other Excel workflows, higher
concurrency, sustained endurance, unverified slow-consumer conditions, general
workbook-capacity guarantees, and guaranteed API survival after a shared-cgroup
OOM.

Review this decision after a confirmed OOM or OOM kill, repeated Excel admission
lockout, material workload or concurrency growth, a change to resource limits
or parser isolation, sustained memory growth or availability degradation, or
evidence that contradicts the accepted envelope.

The campaign reported four passing scenarios, a peak of `188604416` bytes,
`536870912` bytes of memory, one CPU, and zero cgroup maximum events, OOMs, OOM
kills, or unexpected API errors. See [capacity run
46113936522](https://github.com/daoistmadness/operatoros/actions/runs/46113936522)
and [evidence artifact
15250372753](https://github.com/daoistmadness/operatoros/actions/runs/46113936522/artifacts/15250372753).
PR #437's seven required checks passed on its exact head in [CI run
46120839254](https://github.com/daoistmadness/operatoros/actions/runs/46120839254)
and [CodeQL run
46120836289](https://github.com/daoistmadness/operatoros/actions/runs/46120836289).
Post-merge CI and CodeQL passed on
`2fd561ec182bd39d9f2a0f145f9df75628f4e875` in [CI run
46121216717](https://github.com/daoistmadness/operatoros/actions/runs/46121216717)
and [CodeQL run
46121216708](https://github.com/daoistmadness/operatoros/actions/runs/46121216708).

This decision does not accept general production capacity, authorize release
qualification, or authorize production deployment. See the
[Excel architecture](docs/architecture/excel.md) and [recovery
runbook](docs/runbooks/ubuntu-server-deployment.md#excel-admission-lockout-and-interrupted-import-recovery).

## Canonical decisions and runbooks

- [SQLite-only local runtime](docs/decisions/sqlite-only-runtime.md)
- [Docker Compose deployment](docs/decisions/docker-compose-deployment.md)
- [Podman single-host deployment (Superseded)](docs/decisions/podman-deployment.md)
- [Database operations](docs/runbooks/database-operations.md)
- [Ubuntu server deployment](docs/runbooks/ubuntu-server-deployment.md)
- [Backup and restore security](docs/runbooks/backup-restore.md)
- [Release bundle verification](docs/runbooks/release-bundles.md)
