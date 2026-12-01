---
status: current
last_reviewed: 2026-12-01
---

# SQLite-only local runtime

## Decision

OperatorOS uses file-backed SQLite and one Elysia API process per data root.
PostgreSQL is unsupported. Local development runs the API and React browser
app natively with Bun. Production uses the accepted Docker Compose architecture
and its canonical deployment runbook. Podman and Quadlet are not supported
development or production runtimes.

## Rationale

SQLite keeps application data in one locally managed database and avoids a
network database service as a runtime prerequisite. The browser communicates
with the API; it never connects to SQLite directly.

## Consequences

- `packages/db` owns the SQLite schema, lifecycle, and canonical data paths.
- Existing databases are validated at startup and are never migrated by
  ordinary application startup.
- Fresh bootstrap installs the S4.7 base and the ordered migrations recorded
  in [`packages/db/src/manifest.ts`](../../packages/db/src/manifest.ts), which
  defines the current intended source schema.
- The [Docker Compose deployment decision](docker-compose-deployment.md) keeps
  the dated production acceptance record. It does not establish current
  production schema state; verify the deployment receipt before migration.
  Migration requires separate authorization and the canonical Docker
  deployment procedure.
- The API and CLI backup and restore paths retain their single-process
  restrictions.
- PostgreSQL support requires a new architecture decision and operational
  evidence. Old PostgreSQL migration files do not establish support.

See [runtime support](../reference/runtime-support.md),
[database operations](../runbooks/database-operations.md), and the accepted
[Docker Compose deployment decision](docker-compose-deployment.md).
