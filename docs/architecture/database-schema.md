---
status: current
last_reviewed: 2026-12-01
---

# Database schema architecture

OperatorOS supports SQLite only. Drizzle is the application persistence layer;
PostgreSQL contracts are not maintained. The S4.7 schema is the fresh-bootstrap
base. The migration manifest at
[`packages/db/src/manifest.ts`](../../packages/db/src/manifest.ts) is the
authority for the current source schema head. Existing outdated databases are
rejected rather than silently migrated.

`20260724_s42` remains historical migration evidence. The TypeScript fresh
bootstrap installs the approved S4.7 base from `packages/db/src/s47-schema.sql`
and applies the employee, school-unit, monthly PTK, UPP archive, student
administration, student identity verification, BOSP reminder, Inventory, and Administrasi PTK extensions
from `packages/db/src/s48-migration.sql` through
`packages/db/src/s57-migration.sql`.
School-unit catalog updates use an integer compare-and-set version, and dated
staff assignments preserve closed and cancelled history with database guards.
S5.7 adds global, server-managed inventory category and funding-source
catalogs. The migration
seeds the existing category and funding identifiers and labels, then adds
restrictive references from assets and allocation history. It copies asset
codes, unit identities, sequence values, acquisition evidence, and audit rows
without changing them. The explicit TypeScript
runner upgrades recognized S4.6 source variants, S4.7, S4.8, S4.9, and S5.0
through S5.6 databases to `CURRENT_SCHEMA_VERSION` from the manifest.
The protected operational database remains separately
governed.

Existing current-schema databases are validated at startup. Validation rejects
any migration-ledger version that is unknown to the running application's
manifest, as well as versions newer than its supported head. Older databases
are not upgraded automatically and require the controlled migration path. The
S59 head at protected-main source `e7eae454b6119b19d74a1add040622fc5edc457b`
is the current development baseline, not a production acceptance. Tests use
disposable databases; protected operational data is never copied into fixtures.
See [database operations](../runbooks/database-operations.md) and the
historical schema-head records retained in Git history.
