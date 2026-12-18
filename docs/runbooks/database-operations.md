---
status: current
last_reviewed: 2026-12-17
---

# Database operations

Production SQLite storage is resolved under `OPERATOROS_DATA_DIR` (canonical
production root `/var/lib/operatoros/data`); legacy `backend/attendance.db` and
old `/mnt/podman-data` paths are not the current production storage contract.
The [Docker Compose deployment decision](../decisions/docker-compose-deployment.md)
records dated production acceptance evidence. It does not establish the
currently running release or schema; verify the exact deployment receipt
before an operational migration. Never use production storage in tests, E2E,
development, fixtures, or deployment rehearsal.

The current intended source schema is `CURRENT_SCHEMA_VERSION` from the
[migration manifest](../../packages/db/src/manifest.ts). Ordinary startup
validates existing databases and never migrates them automatically.

The schema history builds through S5.6 (Administrasi PTK V1) and S5.7 (global inventory master data). The upgrade runner (`packages/db/src/migrate-existing.ts`) supports direct non-destructive upgrades from recognized S4.6 variants and S4.7–S5.6 databases to `CURRENT_SCHEMA_VERSION`; intermediate release deployments are unnecessary. See [schema architecture](../architecture/database-schema.md) for details.

## Selecting the database

[The path resolver](../../packages/db/src/data-dir.ts) takes the first nonblank
root from `OPERATOROS_DATA_DIR` and its deprecated alias
`OPERATOROS_DEV_DATA_DIR`. The selected root must be absolute and outside the
checkout. With neither set, Linux uses `operatoros/development/<repository-id>`
under `XDG_DATA_HOME` or `~/.local/share`. Linked worktrees share the Git
common directory used to derive that ID. The canonical file is
`operatoros.sqlite` under the root. Compose mounts the required host data
directory at the explicit container root in its service definition.

For a directly launched API, [loadConfig](../../apps/api/src/config.ts)
reads `DATABASE_URL` first. Only an **unset** URL enables the
`DATABASE_PATH` fallback. An empty URL selects the canonical file even if
`DATABASE_PATH` is set. The parser strips a leading `sqlite:///`; an
absolute file URL therefore has four slashes before its first path component.
With either root variable selected, a nonempty database setting must be an
absolute path resolving to the canonical file or configuration fails.
Without an explicit root, the selected path passes to the database opener.
It rejects relative file paths and the protected basename `attendance.db`;
`:memory:` is a special SQLite value. An unset or empty path falls back to
the canonical file.

Development launchers first ensure the database under the resolved root,
then pass its URL to the API. An inherited URL cannot select the development
file. The shell launcher warns even for an explicitly empty URL. The ordinary
Bun launcher replaces it in the child environment. Use an isolated data root
for synthetic runs.

## Production operational migration

Production schema migrations MUST use the canonical artifact-bound deployment wrapper `scripts/docker-deploy.sh migrate` (with `OPERATOROS_DEPLOY_DIR=/var/lib/operatoros/deploy` and `OPERATOROS_DATA_DIR=/var/lib/operatoros/data`):

1. **Explicit target authorization & lock:** Requires `.deploy.lock` and `.maintenance_lock`, verifies candidate integrity, and sets `OPERATOROS_OPERATIONAL_MIGRATION_WRAPPER=docker-deploy-v1` when invoking `packages/db/src/db-cli.ts migrate-operational --authorize-target <schema>`. Direct manual execution of `migrate-operational` outside the wrapper is rejected.
2. **Writer exclusion & quiescence:** Stops an existing `operatoros-api` container (or confirms that none exists), sets `--restart=no` when present, checks zero container mounts on the data root, and runs `scripts/verify-writer-quiescence.py` (`lsof`, `/proc/*/fd`, `-wal`/`-shm`/`-journal` checks, and `BEGIN EXCLUSIVE` lock probe). Mere absence of `-wal`/`-shm` files is never sufficient proof of quiescence.
3. **Mandatory pre-migration backup & disposable restore:** Runs `apps/api/src/backup-cli.ts backup` (including attached UPP/student/PTK document contents), verifies `0600` file modes, and verifies `apps/api/src/backup-cli.ts restore-disposable` into a `0700` container temp directory before touching the live database.
4. **Migration, validation & preservation:** Executes `migrate-operational`, runs `db-cli.ts validate`, re-checks writer quiescence, activates the matching candidate release, verifies readiness, then clears `.maintenance_lock`. Existing records and attachments are preserved.

The S59 funding initialization treats an already active master row with the exact normalized name `bosp reguler` or `bosp kinerja` as that BOSP classification. The existing source code and asset references remain unchanged; duplicate rows are not created. A matching inactive row, an inconsistent display-name/normalized-name pair, or a conflicting canonical code fails closed for owner review. Label styling recognizes BOSP REGULER by its normalized display name as well as its canonical code.

## Rollback and recovery boundaries

Inventory development follows forward-only migrations from the S59 source
baseline. That baseline is not production acceptance. Downgrade migrations are
unsupported, and the historical qualification result for source
`e7eae454b6119b19d74a1add040622fc5edc457b` remains failed. Retirement of
pre-S59 application rollback targets is intended only after a successful
production transition and owner acceptance; until then, preserve the currently
deployed application, database, and recovery obligations. Future supported
applications must reject unknown or unsupported migration-ledger versions
before performing application operations.

Application rollback (`scripts/docker-deploy.sh rollback`) uses `scripts/verify-rollback-schema.py` and is permitted only when the live database schema matches or remains compatible with the previous release. Never automatically restore an older production database over committed data, discard committed records, revert schema destructively, delete attachments, or restart an incompatible prior release against a migrated database. Do not put backup locations or live secret/credential values in committed documentation.

If the previous application does not validate the current schema head and
fingerprint, rollback is rejected before the release pointer changes. Keep the
maintenance boundary in place and report `RECOVERY REQUIRED`. Restoring a
pre-migration backup is a separate owner-authorized database recovery action;
restoring it discards any business or administrative records committed after
the backup. Once post-migration transactions exist, preserve the migrated
database and use a compatible forward release instead of restoring the older
copy.

When a committed migration leaves `.maintenance_lock` active, use the explicit
forward recovery command with a checksummed, security-qualified candidate
archive: `scripts/docker-deploy.sh recover <candidate-archive.tar> <source-sha>`.
It requires the archived application to report the lock's exact target schema,
validates the existing database with that exact image, and verifies writer
quiescence before activation. It never migrates or restores the database. The
lock is cleared only after health and readiness succeed; a failed attempt keeps
the lock and migrated database for operator recovery.

## Disposable synthetic migration rehearsal and development backup

For a disposable migration rehearsal, use a synthetic database under the OS temporary root and:
`bun run db:migrate-existing --data-dir <absolute-tmpdir-path>`
(which validates source fingerprints against [schema manifest](../../packages/db/src/manifest.ts) and targets `CURRENT_SCHEMA_VERSION`, reporting `NOOP` when already current). Never use that command on `backend/attendance.db` or live production storage.

The historical Podman-era `scripts/migrate-dev-db-s47.sh` wrapper is discontinued and unsupported.

For an approved development database, stop all writers and make a verified
encrypted backup with `OPERATOROS_DATA_DIR=<absolute-development-data-dir> bun
apps/api/src/backup-cli.ts backup`. Do not print secrets. Restore the artifact
to an empty temporary directory with
`bun apps/api/src/backup-cli.ts restore-disposable <encrypted-backup-file>
<absolute-temporary-data-dir>`. The restore command verifies the encrypted
artifact and its recognized source schema. If that schema is older than the
current schema, rehearse the upgrade on this disposable copy with
`bun packages/db/src/db-cli.ts migrate-existing --data-dir
<absolute-temporary-data-dir>`, then run
`bun packages/db/src/db-cli.ts validate --data-dir
<absolute-temporary-data-dir>`. `migrate-existing` is restricted to a directory
under the OS temporary root. Remove only that disposable restore directory
after validation; keep the encrypted backup. Ordinary startup never migrates.
The development launcher uses Bun for session and port management and never
invokes Python during startup.

After the disposable restore validates, stop all development writers and run
`make dev-db-migrate CONFIRM=MIGRATE BACKUP_VERIFIED=YES` from the repository
root. The target requires no managed development session, and the database CLI
also rejects open handles, SQLite sidecars, noncanonical layouts, unsupported
schema fingerprints, missing or mismatched development ownership metadata, and
the production and Podman-quarantine roots. It invokes
the existing transactional forward migration runner, validates the resulting
schema and integrity, and updates the local database manifest. `BACKUP_VERIFIED=YES`
is an operator confirmation that the encrypted backup restore, disposable
forward migration, and validation above succeeded; it is not a substitute for
those steps. Finish with
`make dev-db-status` and `mise run doctor`. Current-schema databases report
`NOOP`; ordinary startup remains migration-free.
