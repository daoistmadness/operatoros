---
status: current
last_reviewed: 2026-12-17
---

# Persistent development database

Development retains its SQLite database across restarts. See
[database selection](../runbooks/database-operations.md#selecting-the-database)
for the root, compatibility alias and inherited URL rules.

`./start-dev.sh` creates an ephemeral owned process session for logs, ports,
PIDs, locks, and generated configuration. Normal shutdown removes that session
and retains the development database. First-admin setup remains an explicit
authorized operation; it is shown only until the persistent database has an
administrator.

Use `make dev-db-path`, `make dev-db-status`, and `make dev-sessions-status`,
and `make dev-db-reset CONFIRM=RESET` to manage the database. Reset is destructive
and refuses a verified active development session. `make dev-db-candidates` and
`make dev-db-adopt SESSION=<id>` support explicit adoption only; old session
databases are never selected or merged automatically.

Startup refuses legacy-only, dual-file, invalid, busy, unsupported, or older-schema
layouts. It does not migrate the database. Inspect it with `make dev-db-status`
and consult the database runbook before any migration.

For a recognized older canonical development database, use the documented
backup-and-restore preflight and then run
`make dev-db-migrate CONFIRM=MIGRATE BACKUP_VERIFIED=YES`. This is an explicit
forward migration through the existing schema manifest. The target refuses an
active managed session, open database handles, SQLite sidecars, unsupported
schemas, missing or mismatched database ownership metadata, and production or
quarantine data roots. The confirmation token records
that the encrypted backup was restored and validated; the target does not
inspect or create that backup. Startup still never migrates automatically.

`mise run doctor` accepts a missing database for first-run setup and a compatible
current database. It fails when the persistent database needs migration or has
an unsupported state, matching the development launcher instead of reporting a
misleading pass.

## If the setup/admin-creation screen reappears unexpectedly

1. Check whether either data-root variable is set in your shell. The shell
   launcher warns about inherited database URLs and ignores stale URL entries
   in the backend environment file.
2. Run `make dev-db-path` and `make dev-db-status`. Confirm the path is the
   expected persistent database, `administrator_configured` is `true`, and
   `users_count` is at least `1`.

Do not delete the persistent database as the first troubleshooting step. Old
session databases are not adopted automatically.

The protected `backend/attendance.db` is never a development or test runtime
database.
