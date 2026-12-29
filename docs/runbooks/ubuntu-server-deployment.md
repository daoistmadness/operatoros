---
status: current
last_reviewed: 2026-11-30
---

# Ubuntu server deployment runbook

## Canonical production operating contract

OperatorOS production on OPRSERVER is deployed via Docker Engine and Docker Compose
using `deploy/docker/docker-compose.yml` and `scripts/docker-deploy.sh`. Releases consume
CI-built, verified, immutable artifacts attested by the canonical GitHub Actions workflow.

The Docker Compose production architecture was formally accepted by owner directive on
2026-11-24. Podman and Quadlet deployment paths are discontinued. Production API and Caddy
processes use UID/GID `1001:1000`. Host UID 1000 is the trusted administrator and remains
the owner of existing persistent storage. Persistent SQLite storage is mounted from
the configured `OPERATOROS_DATA_DIR` and ingress is routed through Caddy and Tailscale HTTPS
(`https://oprserver.taile856.ts.net:8447`).

### Architectural parameters

| Parameter | Specification | Notes |
| --- | --- | --- |
| **Container engine** | Docker Engine 28.0+ | Standard Ubuntu Docker daemon |
| **Orchestration** | Docker Compose | Managed via `deploy/docker/docker-compose.yml` |
| **Host administrator** | UID/GID `1000:1000` (`mikhailryu`) | Trusted host administrator and existing owner of persistent data; may access Caddy TLS private keys through host administration |
| **API and Caddy runtime user** | UID/GID `1001:1000` | Numeric non-root identity in Docker's current unmapped host namespace; named UID ACLs provide the approved persistent API-data access |
| **Persistent storage** | Encrypted host data root (`OPERATOROS_DATA_DIR=/var/lib/operatoros/data`) | Existing ownership remains unchanged; API data directories are `02770`, durable files `0660` as the ACL mask, named UID 1000/1001 entries grant access, owning-group and other ACL entries remain denied; root reserve is `>= 10 GiB` |
| **Database** | SQLite 3.54.1 `operatoros.sqlite` | The [migration manifest](../../packages/db/src/manifest.ts) defines the current source target. Dated production acceptance is recorded in the [Docker Compose deployment decision](../decisions/docker-compose-deployment.md); verify the exact deployment receipt before migration. |
| **Deployment root** | `OPERATOROS_DEPLOY_DIR=/var/lib/operatoros/deploy` | Houses releases, `current` symlink, `api.env` (`0600`), and release-specific Compose/Caddy files |
| **Reverse proxy** | Caddy `2.11.9-alpine` | Binds to `127.0.0.1:18088` (loopback only) |
| **Application service** | Elysia API and SPA (Bun 1.5.0) | Binds to `127.0.0.1:18090` (mapped to internal `8090`); SPA assets ship in the same immutable image |
| **HTTPS ingress** | Tailscale Serve | Forwards `https://oprserver.taile856.ts.net:8447` to `http://127.0.0.1:18088` |
| **Network posture** | Private tailnet only | Loopback-only service binds; no public WAN exposure |

Whenever the canonical deployment script runs Docker Compose, it passes
`<deploy-dir>/.env` for persistent interpolation settings such as
`OPERATOROS_ALLOWED_ORIGIN`. Process environment values override that file.
Keep application secrets in the separate `api.env` file.

### Persistent access policy

The API data tree preserves existing file owners. Its access ACL must grant the
required permissions to named UIDs 1000 and 1001; the owning-group and other
entries must be empty. Directories use `02770` and files use `0660` as the ACL
mask. Directories also carry default named-UID ACL entries so new API files
retain UID 1000 maintenance access. These group-class mode bits are ACL masks,
not a grant to every member of GID 1000.

Existing Caddy data/config entries owned by UID 1000 receive only the named
UID 1001 access required by Caddy; group and other remain denied. Caddy-created
private state stays owner-only (`0700` directories and `0600` files). Caddy's
bind mounts remain separate from the API container. UID 1000 is the trusted host
administrator and can access Caddy state through host administration; ordinary
status checks use the existing Caddy health path and public certificates use
the existing verified tailnet TLS endpoint.

## Canonical deployment procedures

Deployments MUST use the canonical deployment script (`scripts/docker-deploy.sh`) executed from a clean trusted checkout matching or compatible with the release interface. Mutating commands require explicit deployment and data roots; the script rejects missing, empty, relative, symlink-resolved, overlapping, or legacy-quarantine roots before creating locks or changing release state. Set the canonical OPRSERVER roots:

```bash
export OPERATOROS_DEPLOY_DIR=/var/lib/operatoros/deploy
export OPERATOROS_DATA_DIR=/var/lib/operatoros/data
```

The read-only `status` command also requires both roots to resolve the Compose
configuration, but does not create directories or acquire the deployment lock.
The `verify` command validates the candidate archive and its adjacent GitHub
attestation bundle and trusted-root sidecars offline; it does not use storage
roots or contact GitHub.

### Standard deployment preflight gate

Before production mutation, verify only the checks applicable to the deployment scope:

1. **Release requirements (Phase 3):** Approved exact source SHA; mandatory CI and `docker_qualification=true` completion; the candidate archive plus its provenance artifact from the same protected-main workflow run; and `scripts/docker-deploy.sh verify` `PASS`. The canonical verifier checks the archive SHA-256, image identities, runtime identity, SBOM, fresh vulnerability evidence with no CRITICAL/HIGH findings, and offline GitHub provenance for the exact archive, `main` source SHA, repository, and workflow. Establish schema compatibility separately. The app image contains the SPA; no separate client archive or `client/release.json` is used.
2. **Production host requirements:** Correct host (`oprserver`); current live release symlink and live SQLite schema; authoritative Compose, `ALLOWED_ORIGINS`, and `0600` `api.env`; current `/health` and `/ready`; encrypted LUKS2 active storage; approved GID 1000 membership; unchanged existing owners; exact named UID 1000/1001 API access ACLs, Caddy UID 1001 ACLs only on existing UID 1000 Caddy state, denied owning-group/other entries, required ACL masks and modes; exact active RW data mounts and read-only Caddyfile mount; minimum `10 GiB` free-space reserve on `/`; valid recovery custody; exclusive operational ownership (no active `.deploy.lock` / `.maintenance_lock`).
3. **Migration-specific requirements (omit when schema is unchanged):** Verified direct upgrade path from current live schema; confirmed writer shutdown & quiescence; fresh consistent attachment-aware encrypted backup and independent `restore-disposable`; post-migration `integrity_check`, `foreign_key_check`, and existing record/attachment preservation.

### Evidence lifecycle and reuse

Reuse valid unchanged evidence (attested candidate archive, CI feature acceptance, synthetic migration tests, approved host baselines, unchanged LUKS header/key custody) across sessions without re-running qualification. Revalidate whenever release SHA, artifact identity, CI status, schema compatibility, production config, storage topology, security policy, recovery keys, or authorization scope changes.

### Deployment exclusivity

Only one execution context may hold `<deploy-dir>/.deploy.lock` and `<deploy-dir>/.maintenance_lock`. Operators MUST NOT run parallel production mutations, remove another active operation's locks, or restart `operatoros-api` while another maintenance operation holds it stopped under `--restart=no`.

### Offline maintenance boundary

`backup-cli.ts` backup/restore and operational migrations take exclusive data
directory locks. Run them with the exact qualified application image after the
API container has stopped and restart exclusion is active. The canonical
`scripts/docker-deploy.sh migrate` sequence establishes that boundary, checks
writer quiescence, runs the encrypted backup and disposable restore, applies
the authorized migration, validates the database, then activates the release.
Its maintenance containers use UID/GID `1000:1000`, no network, a read-only
image filesystem, dropped capabilities, and only the required host data bind.
Do not use `docker exec` for these exclusive operations while the server is
running; the API may hold the same `flock` and cause maintenance to fail closed.

`apps/api/src/cli/admin-recovery.ts` is also an offline operator tool. Stop the
application and establish the maintenance writer-exclusion boundary before
using it against the data directory. Run it from the exact qualified image as
UID/GID `1000:1000`, without network access, with a read-only image filesystem
and only the required data bind. Keep its password prompt attached to a
private operator TTY; never pass recovery passwords in arguments, environment
variables, or logs. Do not use `docker exec` against the running application.

### 1. Release artifact verification

Every release artifact must be qualified by CI and verified before promotion. The verification
checks archive checksum, embedded source manifest, SBOM, Trivy 0-CVE scan, and cosign-compatible
attestation:

```bash
scripts/docker-deploy.sh verify <candidate-archive.tar> <source-sha>
```

### 2. Schema-compatible release deployment (no migration)

When the live database already matches the candidate release's target schema:

```bash
scripts/docker-deploy.sh deploy <candidate-archive.tar> <source-sha> [deploy-dir]
```

The automated deployment procedure executes the following steps:
1. **Lock and maintenance check:** Acquires the exclusive deployment lock (`<deploy-dir>/.deploy.lock`) and fails closed if an interrupted maintenance lock (`<deploy-dir>/.maintenance_lock`) exists.
2. **Verification:** Verifies the archive envelope and inner checksums against the target source SHA.
3. **Configuration resolution:** Resolves the authoritative `docker-compose.yml` and `api.env` (`0600` with mandatory secrets), validates effective service identities and exact mount sources/access modes, and verifies the production ACL/mode preflight before changing release state.
4. **Extraction & image loading:** Loads the embedded container image tarballs into Docker (`docker load`).
5. **Pre-deploy schema compatibility validation:** Runs `db-cli.ts validate` inside the candidate API image; fails closed if a schema migration is required.
6. **Protected pre-deploy SQLite snapshot:** Creates a `0600` SQLite online backup snapshot inside `<data-dir>/.snapshots/` (`0700`), leaving `<data-dir>/backups/` strictly for encrypted backups.
7. **Atomic activation:** Extracts `releases/<source-sha>`, records `.previous_release`, switches the `current` symlink, and starts the release's versioned Compose and Caddy configuration with the attested image references.
8. **Service reconstitution & verification:** Runs Compose with the `local` profile (`docker compose --profile local up -d --remove-orphans`) and polls `/health` and `/ready` on Caddy (`18088`) and `/health` on API (`18090`).
9. **Automated rollback on failure:** Invokes `cmd_rollback` if health probes fail within the timeout window.

### 3. Operational schema migration and release activation

When upgrading to a release whose schema is newer than the validated database:

```bash
scripts/docker-deploy.sh migrate <candidate-archive.tar> <source-sha> <target-schema> [deploy-dir]
```

`migrate` runs the complete operational migration, validation, and release activation sequence
under one continuous deployment lock and writer-exclusion boundary (fail-closed at every step):
1. **Lock & verification:** Acquires `<deploy-dir>/.deploy.lock`, rejects any leftover `.maintenance_lock`, and verifies `<candidate-archive.tar>` against `<source-sha>`.
2. **Authoritative configuration resolution:** Resolves `docker-compose.yml` and `api.env` (`0600`, required `BACKUP_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY_ID`, `AUTH_COOKIE_SECRET`), validates effective service identities and exact mount sources/access modes, and verifies the production ACL/mode preflight before migration.
3. **Image loading & maintenance boundary:** Loads candidate images and creates `<deploy-dir>/.maintenance_lock` (`0600`).
4. **Writer shutdown & restart exclusion:** Stops `operatoros-api` via `docker compose --profile local stop`, sets `--restart=no` on `operatoros-api` to prevent daemon restart during maintenance, and rejects any other running container mounting `<data-dir>`.
5. **Independent writer quiescence verification:** Verifies via `scripts/verify-writer-quiescence.py` that zero processes hold open handles on `operatoros.sqlite*` (`lsof` and `/proc/*/fd`), no `-journal` or non-empty `-wal` sidecar exists, and a non-blocking `BEGIN EXCLUSIVE` SQLite lock probe succeeds.
6. **Mandatory recovery prerequisite (attachment-aware encrypted backup + disposable restore):** Runs `apps/api/src/backup-cli.ts backup` inside the verified API image (`--env-file <api.env>`), verifies `0600` artifact/metadata permissions, and verifies independent decryption, schema, and attachment integrity via `apps/api/src/backup-cli.ts restore-disposable` into an ephemeral `0700` container-tmp directory.
7. **Operational migration & validation:** Re-verifies quiescence, executes `packages/db/src/db-cli.ts migrate-operational --authorize-target <target-schema>`, and runs `db-cli.ts validate`. On migration failure, checks `scripts/verify-rollback-schema.py` before any restart and refuses to restart an incompatible application against a migrated or uncertain database.
8. **Release activation & health verification:** Extracts the verified release, updates symlinks and Compose image tags, clears `.maintenance_lock`, starts the qualified containers via `docker compose --profile local up -d --remove-orphans`, and verifies `/health` and `/ready` before releasing the deployment lock.

### 4. Service status inspection

Inspect container states:

```bash
scripts/docker-deploy.sh status
```

Or query the Docker daemon and health probes directly:

```bash
docker compose -f <deploy-dir>/docker-compose.yml ps
curl -sf http://127.0.0.1:18088/health
curl -sf http://127.0.0.1:18088/ready
curl -sf http://127.0.0.1:18090/health
```

### 5. Emergency rollback and recovery boundaries

If an operational anomaly occurs on a schema-compatible deployment:

```bash
scripts/docker-deploy.sh rollback /var/lib/operatoros/deploy
```

Rollback checks `scripts/verify-rollback-schema.py` before mutating symlinks, refuses to
roll back if the live database is newer than the previous release's expected schema, restores
the `current` symlink and Compose configuration, restarts the previous containers, and
validates endpoint health. It also validates effective Compose mounts and current storage ACLs
against the prior runtime identity before changing `current`. If UID 1000 cannot access
UID-1001-owned Caddy state needed by the previous runtime, rollback stops before changing the
release pointer; obtain an owner-approved exact named-UID ACL recovery plan first. Never
automatically restore an older production database over committed records, discard committed
data, destructively revert schema, delete attachments, or restart an incompatible prior
release against a migrated database; preserve the database and report `RECOVERY REQUIRED`
for explicit owner authorization.

## Excel Admission Lockout and Interrupted Import Recovery

1. **Separate queue pressure from lockout.** One heavy Excel job runs at a time.
   A busy response or queue timeout during active work can be normal. Pause new
   Excel requests and let the current operation finish. A parser timeout,
   supported cancellation, or resource-limit error can trigger child
   termination. The permit returns only after the API confirms reaping.
   Unconfirmed reaping can keep the permit held for the API process lifetime.
   A closed browser tab does not establish cancellation of a staged upload.
   If health and readiness pass but Excel requests still cannot proceed after
   known work has drained, treat this as suspected lockout. A timeout or a
   missing child PID alone does not identify the permit state.
   See [Excel parser lifecycle](../architecture/excel.md#technical-rules).
2. **Capture evidence before changing service state.** Set the canonical
   production roots above and use `scripts/docker-deploy.sh status` and the
   [health and readiness probes](#4-service-status-inspection). Record UTC
   times, HTTP statuses, sanitized error categories, whether a known job still
   runs, and any available child PID, exit, or reap evidence. Use authorized
   runtime inspection for process evidence. Health and readiness do not report
   the Excel queue. Keep credentials, workbook contents, and student records
   out of incident notes.
3. **Reconcile an interrupted write before replay.** Identify the operation and
   batch ID from the original preview or response. In **Upload History**, use
   the authorized detail, **Timeline**, and **Row Outcomes** views to check the batch,
   checksum prefix, commit or rollback evidence, and selected rows where
   recorded. Compare the selection to the original preview and verify affected
   attendance in the authorized application views. An identifier or checksum
   prefix is only for correlation. The legacy staged attendance commit accepts
   an exact replay of the same batch, full preview checksum, and selected row
   ID set, and returns the stored result for an already committed batch.
   A different selection returns HTTP `409 Conflict` with
   `ATTENDANCE_COMMIT_REPLAY_MISMATCH`.
   Other conflicts, including source or record changes, require review before
   a fresh preview. If you cannot establish the persisted outcome, stop and
   escalate to the owner. See the
   [commit implementation](../../apps/api/src/domains/attendance-import.ts)
   and [Upload History evidence](../../apps/api/src/domains/upload-history.ts).
4. **Recover at the smallest scope.** If reaping returns the permit and a
   single authorized read-only Excel export completes, continue without a
   restart. If admission stays locked, escalate for separate owner
   authorization of an API-only restart of the active, schema-compatible
   release. This runbook grants no restart authority. Follow
   [deployment exclusivity](#deployment-exclusivity). Confirm that you own
   the operation, no maintenance or deployment owns the writer, and no second
   writer can start. Use the active OperatorOS Compose configuration and
   target only `operatoros-api` under the approved procedure. The
   [deployment script](../../scripts/docker-deploy.sh) uses Compose
   `stop` and `start` for that service within its controlled recovery
   paths. It has no standalone restart command. If no safe authorized
   procedure exists, hold the service state and escalate.
5. **Verify recovery.** Check service status, API and proxy health, and
   readiness. Confirm a single authorized read-only Excel export completes
   and that the affected batch and attendance records still match the
   reconciled state. If the writer cannot be isolated, persisted state
   remains ambiguous, or recovery requires a schema or release compatibility
   decision, report `RECOVERY REQUIRED` and follow
   [database operations](database-operations.md#rollback-and-recovery-boundaries).

## Production acceptance

Verify and report after activation:

1. **Identity & Schema:** Deployed `/var/lib/operatoros/deploy/current`, application and Caddy image config digests, `operatoros_schema_migrations` version/fingerprint, `PRAGMA integrity_check = ok`, `PRAGMA foreign_key_check = []`, and preservation of existing rows/attachments.
2. **Health, Auth, CORS & Ingress:** Loopback (`18088`, `18090`) and Tailscale HTTPS (`/health`, `/ready`); unauthenticated `401` on protected routes (e.g. `/api/auth/me`, `/api/staff`, `/api/inventory/*`, `/api/admin/backups*` — never infer auth enforcement from `200` on open SPA/read routes); exact `ALLOWED_ORIGINS` match and `403` on foreign origins.
3. **Feature Smoke & Workloads:** Core SPA/feature asset availability without creating synthetic business records or dummy personnel documents; cleanup of `.maintenance_lock`; all unrelated OPRSERVER workloads (`adguard`, `beszel`, `beszel-agent`, `homarr`, `uptime-kuma`, `veraset-mysql`) healthy; DNS/Tailscale routes intact; `>= 10 GiB` free space on `/`; original repo working tree preserved.

### Standard deployment prompt contract and reporting

Routine production deployments require only: (1) approved exact release SHA, (2) target host (`oprserver`), (3) scope (`deploy` vs authorized non-destructive `migrate` to `<target-schema>`), and (4) any explicit exceptions. Reports MUST use one disposition (**`PRODUCTION ACCEPTED`**, **`DEPLOYMENT BLOCKED`**, or **`RECOVERY REQUIRED`**), separating deferred host-security limitations from application deployment acceptance.

## Database backup and recovery

### Encrypted attachment-aware backups

Production encrypted backups (`backup_<timestamp>.sqlite3` + `.meta.json`) are managed by
`apps/api/src/backup-cli.ts` and the API backup scheduler in `<data-dir>/backups/` (`0700`
directory, `0600` files). Containment is verified read-only with:

```bash
bun scripts/check-backup-dir.ts <data-dir>/backups
```

### Protected supplemental snapshots

Any supplemental plaintext SQLite snapshot created by `docker-deploy.sh deploy` is stored
outside `<data-dir>/backups/` in `<data-dir>/.snapshots/` (mode `0700`, files `0600`) so it
cannot pollute encrypted backup retention or expose plaintext data.

### Integrity verification

Verify database integrity and foreign key constraints:

```bash
sqlite3 <data-dir>/operatoros.sqlite "PRAGMA integrity_check;"
sqlite3 <data-dir>/operatoros.sqlite "PRAGMA foreign_key_check;"
```

## Ingress and networking

### Tailscale Serve HTTPS

Tailscale Serve provides valid HTTPS certificates for the private tailnet domain and proxies
incoming TLS traffic on port 8447 to Caddy on loopback:

```bash
tailscale serve --bg --https=8447 http://127.0.0.1:18088
```

Inspect active Serve routes:

```bash
tailscale serve status
```

Verify HTTPS access from authorized nodes:

```bash
curl -sI https://oprserver.taile856.ts.net:8447
```

### Caddy reverse proxy

Caddy runs in the Compose `local` profile as the internal reverse proxy:
- Proxies all requests to the single Elysia application container (`operatoros-api:8090`), which serves the API and prebuilt Bun SPA.
- Exposes health endpoints on `/health` and `/ready`.
- Enforces security headers, blocks dotfile access, and returns 404 for missing assets.

The optional Cloudflare Tunnel profile routes directly to Elysia over its
private Docker network. It does not replace Caddy or Tailscale Serve. See the
[optional Cloudflare Tunnel ingress runbook](cloudflare-tunnel.md) for the
offline behavior, token handling, and trusted-proxy configuration.

## Historical Podman & Quadlet architecture (Archived / Superseded)

> [!NOTE]
> On 2026-11-24, Podman and Quadlet deployment architectures were discontinued by Owner Directive.
> The historical D1 synthetic qualification and UID 1002 rehearsal notes below are preserved
> strictly for historical auditing purposes. Do not execute them.

Historical context:
- Earlier proposals evaluated rootless Podman 5.7.0 and systemd Quadlets under a proposed UID 1002
  (`operatoros-runtime`) on a synthetic mount `/mnt/podman-data/operatoros-d1-synthetic`.
- Loop 82 exercised UID 1002 Quadlets with an older Bun runtime.
- Rootless storage configurations required dedicated `storage.conf` overrides and `RequiresMountsFor`.
- The owner formally rejected Podman and Quadlet on 2026-11-24 in favor of standard Docker Engine
  and Docker Compose, standardizing on the established host identity UID/GID 1000:1000.

## References

- [Docker Compose deployment decision](../decisions/docker-compose-deployment.md)
- [Podman single-host deployment (Superseded)](../decisions/podman-deployment.md)
- [Database operations](database-operations.md)
- [Backup and restore](backup-restore.md)
- [Secret rotation](secret-rotation.md)
- [Security model](../reference/security-model.md)
- [Production origin and cookie profile](../reference/production-profile.md)
