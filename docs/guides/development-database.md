---
status: current
last_reviewed: 2026-12-01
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
