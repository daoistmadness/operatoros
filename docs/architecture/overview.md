---
status: current
last_reviewed: 2026-11-28
---

# Architecture overview

OperatorOS is an offline-first school attendance and academic analytics system.
Its local development runtime is a native Elysia API, a React application in
the browser, and SQLite. PostgreSQL is unsupported. Production uses the
accepted Docker Compose architecture documented in
[`docker-compose-deployment.md`](../decisions/docker-compose-deployment.md)
and the [Ubuntu server deployment runbook](../runbooks/ubuntu-server-deployment.md).

## Workspace ownership

| Workspace | Owns |
| --- | --- |
| apps/api | HTTP transport, authorization, domain services, backup policy, and scheduling |
| apps/web | Browser routes, feature APIs, business forms, and presentation |
| packages/db | Drizzle schema, SQLite lifecycle, schema manifest, and data paths |
| packages/contracts | Framework-neutral TypeBox DTOs shared across workspace boundaries |
| packages/ui | Domain-neutral UI primitives and source-owned shadcn components |
| packages/excel | Excel infrastructure used by the API |

React renders the SPA with standalone TanStack Router. Bun builds the client
from `apps/web/src/main.tsx`. One Elysia listener serves the client and API
locally. Caddy serves prebuilt assets in production and proxies API requests
to Elysia. See [Frontend architecture](frontend.md). The historical
[Podman deployment proposal](../decisions/podman-deployment.md) is superseded
and does not describe a supported runtime.

## Request and data flow

The browser calls canonical `/api/` domain paths through the shared web API
client. Elysia routes validate requests, authorize the actor, call domain
services, and map internal rows to DTOs. The database package owns SQLite
persistence; the browser does not import database rows or compute canonical
analytics metrics.

## Related architecture

- [Workspace boundaries](module-boundaries.md) defines package ownership and
  allowed dependency directions.
- [Change safety golden path](change-safety-golden-path.md) describes the
  checks required for cross-layer feature changes.
- [Frontend architecture](frontend.md) describes routing, server state, and API
  contracts.
- [Database schema](database-schema.md) describes the schema authority and
  startup contract.
- [Runtime support](../reference/runtime-support.md) records supported and
  unsupported deployment modes.
