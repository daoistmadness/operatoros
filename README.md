# OperatorOS

> Offline-first school attendance and academic analytics system engineered for local, self-contained school infrastructure.

[![CI](https://github.com/daoistmadness/operatoros/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/daoistmadness/operatoros/actions/workflows/ci.yml)

---

OperatorOS delivers school attendance processing, automated Hari Efektif Belajar (HEB) calculations, academic performance tracking against Kriteria Ketuntasan Minimal (KKM), and administrative analytics directly on local hardware without depending on external cloud services or persistent internet connectivity.

The current local runtime is a native Bun/Elysia backend paired with a React
frontend, backed by local SQLite (`bun:sqlite` via Drizzle ORM). Bun builds the
web app and one Elysia listener serves both the API and built SPA. PostgreSQL
is unsupported. The root Bun workflow uses `bun run dev` for development,
`bun run build` for static assets, `bun run start` for a production-mode local
smoke run, and `bun run test` for package-aware tests. Production uses Docker Compose and one
immutable application image, with Caddy for local, LAN, and Tailscale ingress.
An optional $0 Cloudflare Tunnel profile adds remote ingress; local SQLite and
encrypted `OPOSFULLBACK v1` backups work without Cloudflare or internet access.
No R2, Workers, D1, Durable Objects, or paid Cloudflare services are used.
Podman and Quadlet are not current production or development runtimes.

Current developer and operational guidance is indexed in [docs/README.md](docs/README.md); [AGENTS.md](AGENTS.md) is the authoritative execution contract.

---

## Table of Contents

- [Overview & Architecture](#overview--architecture)
- [Capability & Feature Matrix](#capability--feature-matrix)
- [Core Workflows](#core-workflows)
  - [Attendance Import & Ingestion Pipeline](#attendance-import--ingestion-pipeline)
  - [Management Analytics & Academic Configuration](#management-analytics--academic-configuration)
- [Technology Stack](#technology-stack)
- [Repository Layout](#repository-layout)
- [Getting Started](#getting-started)
- [Environment Configuration](#environment-configuration)
- [Data & Security Boundaries](#data--security-boundaries)
- [Continuous Integration & Quality Safeguards](#continuous-integration--quality-safeguards)
- [Troubleshooting & Contribution](#troubleshooting--contribution)
- [Historical Context](#historical-context)
- [Documentation Navigation](#documentation-navigation)

---

## Overview & Architecture

OperatorOS follows a strict local-first architecture where the backend API remains the sole authority for business rules, identity, and analytics computations. The browser serves strictly as a rendering and input interface.

```mermaid
flowchart LR
  subgraph Client ["Client Interface"]
    Browser["Browser / Staff User"]
    FE["React Frontend<br/>(Bun + TanStack Router)"]
  end

  subgraph Server ["Backend API Authority"]
    API["Elysia HTTP API<br/>(Bun 1.4.5 + TSRS 7.1.0-beta.tsrs4)"]
    Excel["Excel & PDF Engines<br/>(ExcelJS 4.4 + pdf-lib 1.17)"]
    DB[("SQLite Database<br/>(Drizzle ORM 0.45)")]
  end

  Contracts["Shared TypeBox Contracts<br/>(@operatoros/contracts)"]

  Browser --> FE
  FE -->|"/api/* (HTTP/JSON)"| API
  API --> DB
  API --> Excel
  FE -.-> Contracts
  API -.-> Contracts
```

### Architectural Principles

- **Server-Owned Computation**: The API server is the sole authority for authentication, role authorization, attendance processing, HEB derivation, and academic metrics. The frontend renders server DTOs and formats charts via Chart.js; it never recomputes business metrics or generates authoritative reports.
- **Browser Routing**: TanStack Router owns file-based routes under `apps/web/src/routes/`. The Router CLI generates the route tree. Route guards manage browser navigation, while the API independently authorizes every protected request. See [UI and routing](docs/architecture/ui-and-routing.md) for route conventions for the SPA boundary.
- **Contract Boundary Integrity**: Monorepo packages enforce strict dependency boundaries via automated architectural tests (`bun run check:architecture`). Shared TypeBox schemas in `packages/contracts/` define cross-boundary DTOs without leaking database or framework internals.
- **Transactional Ingestion**: Attendance data enters through non-mutating preview endpoints (`/api/uploads/preview`) before being confirmed in an explicit transactional commit. Unresolved student identifiers are flagged as conflicts and never create unverified student records.

---

## Capability & Feature Matrix

The table below delineates verified system capabilities, bounded partial features, and explicitly excluded/planned capabilities.

| Capability Area | Status | Contract & Scope |
| --- | :---: | --- |
| **Attendance Ingestion** | **Implemented** | Non-mutating preview (`POST /api/uploads/preview`) and transactional commit (`POST /api/uploads/preview/:batch_id/commit`). Accepts `.xlsx` and legacy `.xls`. Validates required columns (`No. ID`, `Nama`, `Tanggal`, `Scan Masuk`, `Scan Pulang`, `Terlambat`, `Lembur`, `Pengecualian`, `week`). |
| **Student Resolution Safeguard** | **Implemented** | Matches attendance rows against enrolled students by machine device identity (`No. ID`). Unresolved identifiers become conflicts; attendance import never creates new student records. |
| **Academic Calendar & HEB Engine** | **Implemented** | Automated Hari Efektif Belajar (HEB) calculations, Attendance Calendar rules (expected/not-expected dates, cutoffs per jenjang), tardiness tracking, and term reports. |
| **Management Analytics & KKM** | **Implemented** | Overview dashboard (`/analytics`), attendance/tardiness breakdowns, grade distribution, and Below-KKM alert generation with customizable term date ranges and KKM thresholds (legacy fallback `85.0`). |
| **Academic Interventions (API)** | **Implemented** | Canonical API support for intervention tracking and intervention-impact analytics (`/api/academic-interventions/...`, `/api/analytics/intervention-impact`). *(Note: current UI does not expose a create/update workflow from Below-KKM alerts).* |
| **Report Generation** | **Implemented** | Server-generated executive PDF summaries and comprehensive multi-sheet Excel `.xlsx` workbooks. The browser never generates authoritative files locally. |
| **Student Descriptive Views** | **Implemented** | Descriptive Student Indicator and Student Trend views. |
| **Student Roster Import** | **Implemented** | Roster `.xlsx` import preview/commit and attendance reconciliation workflows. |
| **Security & Authentication** | **Implemented** | HttpOnly `astyx_session` cookies (SameSite=Lax), server-side revocable sessions, Argon2id password hashing, and role-based backend authorization (`admin` and `staff`) with server-derived capabilities. |
| **Backup Integrity** | **Implemented** | Local AES-256-GCM `OPOSFULLBACK v1` backup envelopes (`BACKUP_ENCRYPTION_KEY`), SHA-256 checksums, and retention of the newest 10 complete generations. |
| **Guarded Database Restore** | **Implemented** | Admin-authenticated API restore with mandatory password re-entry, identity-compatible backup validation, exact phrase confirmation, pre-restore safety snapshot, and automatic rollback on failure. Revokes all active sessions upon success. |
| **Guarded Data Reset** | **Implemented** | Guarded reset routes (`/api/system/data-reset`) disabled by default (`ENABLE_DESTRUCTIVE_OPERATIONS=true`). Requires admin role, `destructive_data_reset` capability, exact phrase confirmation, and mandatory encrypted pre-reset backup. Never deletes database files, users, sessions, or backups. |
| **User Administration** | **Partial** | Account provisioning is strictly limited to first-run setup plus a local operator CLI (`apps/api/src/user-recovery-cli.ts`). No web-based user management interface exists. |
| **Restore Concurrency** | **Partial** | The runtime does not enforce a worker count, so run one API process per data root. On Linux, the canonical API and CLI share a nonblocking data-root `flock`; CLI restore refuses while the API is running. Other platforms and tools that ignore the lock still require manual writer exclusion. |
| **CLI Restore Utility** | **Partial** | Encrypted CLI restore verifies artifact identity and authentication, SQLite integrity and schema, foreign keys, and an eligible administrator credential; it revokes restored sessions and uses a safety snapshot for rollback when an active database exists. Run it with all API writers stopped; CLI audit writes are best-effort. |
| **Student Risk Classification** | **Not Implemented** | No automated At-Risk student score, classification, cutoff, or persisted risk state exists. Descriptive indicators are strictly informational and do not constitute risk labels (see [Risk Threshold Validation](docs/reference/risk-threshold-validation.md)). |
| **Enterprise / Cloud Auth** | **Not Implemented** | No MFA, SSO, OAuth, LDAP, password-reset emails, or cloud identity integrations. |
| **Database At-Rest Encryption** | **Not Implemented** | Live SQLite database file is application-unencrypted (protected at rest via LUKS2 host volume + `0600` permissions); AES-256-GCM envelopes encrypt backup artifacts via `BACKUP_ENCRYPTION_KEY`. |
| **Server Deployment** | **Implemented** | One immutable OperatorOS application image is deployed via Docker Engine and Docker Compose; Caddy retains local/LAN/Tailscale ingress and Cloudflare Tunnel is optional (see [Ubuntu server deployment](docs/runbooks/ubuntu-server-deployment.md) and [Tunnel runbook](docs/runbooks/cloudflare-tunnel.md)). |

---

## Core Workflows

### Attendance Import & Ingestion Pipeline

```mermaid
flowchart TD
  A["Upload Attendance Workbook (.xlsx or legacy .xls)"] --> B["POST /api/uploads/preview"]
  B --> C["Validate required columns on first worksheet"]
  C --> D["Resolve existing students by device identity (No. ID)"]
  D --> E["Classify rows: new, update, unchanged, conflict, or invalid"]
  E --> F["Review preview table & validation summary in UI"]
  F --> G["POST /api/uploads/preview/:batch_id/commit"]
  G --> H["Insert or update attendance records in one transaction"]
  H --> I["Write immutable upload audit log & return summary"]
```

- **Supported Formats**: The preview endpoint accepts modern `.xlsx` workbooks and legacy `.xls` files. Student roster imports accept `.xlsx` only.
- **Required Columns**: The first worksheet must provide: `No. ID`, `Nama`, `Tanggal`, `Scan Masuk`, `Scan Pulang`, `Terlambat`, `Lembur`, `Pengecualian`, and `week`.
- **Sample Template**: Downloadable via `GET /api/uploads/sample-template`.
- **Conflict Prevention**: Unresolved student identifiers remain in conflict state; attendance import never creates student entities implicitly.

### Management Analytics & Academic Configuration

- **Overview Dashboard**: Accessible at `/analytics` powered by `GET /api/analytics/management-overview`.
- **Export Endpoints**:
  - Executive PDF summary: `GET /api/analytics/management-summary/export/pdf`
  - Comprehensive Excel report: `GET /api/analytics/management-summary/export/excel`
- **Academic Configuration**: Configured under `/academic-management` (`KKM & Term Settings`) and backed by `/api/academic-config/...`.
- **Fallback Metrics**: Analytics preserves the legacy fallback KKM threshold of `85.0` if no custom rule applies, and uses standard Term 1–4 date mappings when custom terms are unset.
- **Interventions**: Canonical APIs under `/api/academic-interventions/...` and `/api/analytics/intervention-impact` record academic interventions and evaluate impact.

---

## Technology Stack

| Layer | Technologies & Dependencies | Version Authority |
| --- | --- | --- |
| **Runtime & Toolchain** | Bun, Node.js, Mise, hk, Turborepo | Bun `1.4.5`, Node `24.19.0`, hk `2.8.1`, Turbo `2.11.13`; Bun owns install, app runtime, frontend build, and unit tests |
| **Backend API** | Elysia, TypeScript, Drizzle ORM, SQLite | TSRS `7.1.0-beta.tsrs4`; TypeScript `5.9.3` for compiler-API compatibility, Elysia `1.4`, Drizzle `0.45`, `bun:sqlite` |
| **Spreadsheet & PDF Engines** | ExcelJS, @operatoros/sheetjs-fork, pdf-lib | ExcelJS `4.4`, `@operatoros/sheetjs-fork` `0.20`, pdf-lib `1.17` |
| **Type Contracts** | TypeBox | `@sinclair/typebox` (monorepo root catalog) |
| **Frontend Web Client** | React, Bun, TanStack Router, TanStack Query, TanStack Table, Tailwind CSS, Chart.js, Framer Motion, lucide-react | React `19.2.7`, TanStack Router `1.170.46`, TanStack Query `5`, TanStack Table `9.3.1`, Tailwind CSS `4`, Chart.js `4` |
| **Testing & Quality** | Oxlint, TSRS, Bun test, Playwright | Oxlint `1.94.0`, TSRS `7.1.0-beta.tsrs4`, Bun-native test runner (API and web unit), Playwright `1.61.1` (E2E) |

Node.js, Playwright, OpenAPI type generation, Turborepo, Mise, and hk remain
because their tooling and CI consumers are still active. They do not replace
Bun as the application runtime, package manager, frontend builder, or unit-test
runner. Vite and Vitest are absent from the workspace lockfile.

---

## Repository Layout

- [`apps/api/`](apps/api/): Elysia HTTP API, domain services, authentication, security, and backup tooling.
- [`apps/web/`](apps/web/): React SPA, file-based routes, API client, query hooks, and frontend configuration.
- [`packages/db/`](packages/db/): Drizzle schema, SQLite lifecycle, schema manifest, migrations, and canonical data-path resolution.
- [`packages/contracts/`](packages/contracts/): Shared TypeBox schemas and types.
- [`packages/ui/`](packages/ui/): Domain-neutral UI primitives and source-owned shadcn components.
- [`packages/excel/`](packages/excel/): Excel infrastructure and workbook handling.
- [`packages/config/`](packages/config/): Shared lint-boundary and TypeScript configurations.
- [`docs/`](docs/): Canonical architecture, security, operations, testing, and product references.
- [`e2e/`](e2e/): Playwright and Bun end-to-end infrastructure and synthetic suites.
- [`scripts/`](scripts/): Validation, launcher helpers, and browser smoke test.
- [`start-dev.sh`](start-dev.sh) and [`stop-dev.sh`](stop-dev.sh): Managed local development launcher and owner-aware stop command.
- [`openapi/operatoros.openapi.json`](openapi/operatoros.openapi.json): Version-controlled OpenAPI specification.

---

## Getting Started

### Prerequisites

- **Native Linux Bun Toolchain**: Bun `1.4.5` installed natively on Linux.
  > [!WARNING]
  > Do not use Windows binaries, `/mnt/c`, or Windows-mounted checkouts.
- **mise-en-place**: Version `2026.10.19` or higher; CI pins `2026.10.19`.
- **Installed via mise**: Node.js `24.19.0` and hk `2.8.1` (managed automatically by `mise install`).
- **Browser Smoke Test (Optional)**: Agent Browser installed on the system `PATH` if executing UI smoke verification. Guidance is documented in [COMMANDS.md](COMMANDS.md).

### 1. Install Toolchain and Dependencies

```bash
mise install
bun install --frozen-lockfile
./scripts/doctor
```

- `mise install`: Installs exact runtime versions from `mise.lock`.
- `bun install --frozen-lockfile`: Installs all monorepo workspace dependencies from the repository root. Nested workspace installs are forbidden.
- `./scripts/doctor`: Validates Git worktree integrity first (fails if `core.worktree`, `GIT_DIR`, or another override makes Git read a different checkout), then toolchain versions, native Linux Bun, workspace packages, `origin/main` alignment, development data directory, schema head, and development database state without launching services. Normal uncommitted work is allowed and reported. (Run `git fetch origin main` first if `origin/main` is stale or missing). Use `./scripts/doctor --git-only` for the Git-integrity subset.

### 2. Start the Development Stack

```bash
bun run dev
```

Open `http://127.0.0.1:8000` when the launcher reports readiness. The same
listener serves the React app, API, and OpenAPI documentation at `/openapi`.
Set `PORT` to select another loopback port. On a fresh database, initialize
the first administrator in the browser. Press Ctrl-C to stop both the
listener and the frontend watcher.

Use `bun run build` for a production frontend build. See the
[development guide](docs/guides/development.md) for startup, reload, and
disposable data roots, and [canonical commands](COMMANDS.md) for verification.

After building, `bun run start` serves the static SPA and API from one Elysia
listener in production mode. It requires a configured `AUTH_COOKIE_SECRET` and
an existing isolated `OPERATOROS_DATA_DIR` (create it with `mkdir -p`); it is a
local smoke path, not the production deployment interface. Set
`OPERATOROS_WEB_ROOT` only when the build output is
not at `apps/web/build/client`. Run `bun run test` from the workspace root for
the package-aware Bun unit, integration, and script suites; Playwright E2E
remains a separate runner.

## Environment Configuration

The managed launcher automatically sets the development data root derived from repository identity and `XDG_DATA_HOME` (`~/.local/share/operatoros/development/<repo-id>/operatoros.sqlite`). For standalone execution, configuration parameters are parsed by [`apps/api/src/config.ts`](apps/api/src/config.ts).

| Variable | Target | Required | Default | Purpose & Constraints | Example |
| --- | --- | :---: | --- | --- | --- |
| `OPERATOROS_DATA_DIR` | Backend | No | Derived data root | Absolute directory path for application storage. Derives `operatoros.sqlite`, `backups/`, and `logs/`. (`OPERATOROS_DEV_DATA_DIR` is a deprecated alias). | `/var/lib/operatoros` |
| `OPERATOROS_WEB_ROOT` | Backend | No | `apps/web/build/client` for `bun run start` | Directory containing the prebuilt SPA shell and assets served by the Elysia listener. | `apps/web/build/client` |
| `DATABASE_URL` | Backend | No | Derived SQLite URL | Explicit SQLite URL. Only SQLite is supported; non-SQLite URLs fail immediately. Must resolve to the same database file if `OPERATOROS_DATA_DIR` is also specified. | `sqlite:////var/lib/operatoros/operatoros.sqlite` |
| `ENABLE_DESTRUCTIVE_OPERATIONS` | Backend | No | `false` | Enables guarded API restore and reset endpoints (`/api/system/data-reset`). Must remain `false` during standard operations. | `true` |
| `AUTH_COOKIE_SECRET` | Backend | **Yes** | Unset | Secret used to derive HMAC digests of server-side session tokens. Must be at least 32 characters. | *(secret value)* |
| `ASTRYX_SETUP_TOKEN` | Backend | No | Unset | Optional external token authorizing first-run admin provisioning. Automatically generated per-session by `./start-dev.sh`. | *(secret value)* |
| `COOKIE_SECURE` | Backend | No | `false` | Sets `Secure` flag on session cookies. Use `false` for localhost HTTP; set to `true` for HTTPS reverse-proxy setups. | `true` |
| `SESSION_IDLE_TIMEOUT_HOURS` | Backend | No | `6` | Idle expiration for server-side sessions, in hours. Must be a positive integer no greater than `SESSION_ABSOLUTE_TIMEOUT_HOURS`. | `6` |
| `SESSION_ABSOLUTE_TIMEOUT_HOURS` | Backend | No | `24` | Absolute expiration for server-side sessions, in hours. Must be a positive integer no less than the idle timeout. | `24` |
| `MAX_FAILED_LOGIN_ATTEMPTS` | Backend | No | `5` | Consecutive failed login attempts before an account is locked. Must be a positive integer. | `5` |
| `ACCOUNT_LOCK_MINUTES` | Backend | No | `30` | Account lock duration after the failed-login limit is reached. Must be a positive integer. | `30` |
| `ALLOWED_ORIGINS` | Backend | No | `http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173` | Comma-separated Origin allowlist for CORS and unsafe state-changing requests. | `http://127.0.0.1:5173` |
| `TRUSTED_PROXY_ADDRESSES` | Backend | No | Unset | Comma-separated IPv4/IPv6 addresses or CIDR ranges for upstream reverse proxies. `CF-Connecting-IP`, `X-Forwarded-For`, and `Forwarded` are used only when the direct peer is in this list. | `172.30.240.0/24,172.30.241.0/24` |
| `HOST` | Backend | No | `127.0.0.1` | IP address bound by the Elysia backend HTTP server. | `127.0.0.1` |
| `PORT` | Backend | No | `8090` | HTTP port bound by the standalone API server (launcher defaults to `8000`). | `8000` |
| `BACKUP_ENCRYPTION_KEY` | Backend | **Yes** (for backup/restore) | Unset | Canonical Base64-encoded 32-byte key used to encrypt and decrypt AES-256-GCM backup archives. Must differ from `AUTH_COOKIE_SECRET`. | *(secret value)* |
| `BACKUP_ENCRYPTION_KEY_ID` | Backend | **Yes** (if key set) | Unset | Identifier tag stored in the backup envelope header for key identification. | `local-1` |

---

## Data & Security Boundaries

### Layered Security Architecture

```mermaid
flowchart TD
  UserBrowser["Staff Browser"] -->|"HttpOnly astyx_session cookie<br/>(SameSite=Lax, Path=/)"| APIGate["API Gateway"]
  APIGate --> SessionAuth["Validated Database Session"]
  SessionAuth --> DBUser["Active Database User"]
  DBUser --> DBRole["Assigned Role<br/>(admin | staff)"]
  DBRole --> CapCheck["Server-Derived Capabilities"]
  CapCheck --> Action["Authorized Operation"]
```

- **Authentication Contracts**: Session state is managed strictly via server-side session tables and HttpOnly, `SameSite=Lax` cookies named `astyx_session`. No JSON Web Tokens (JWT), browser `localStorage` credentials, or token-reading client scripts are permitted. First-run setup cookies use `SameSite=Strict`.
- **Authorization**: Backend roles are limited to `admin` and `staff`. Request authorization is evaluated solely from database-backed sessions and server-derived capabilities. Client-supplied headers or body fields (`request.role`, `reviewed_by`, `uploaded_by`) are untrusted audit metadata, never authorization proofs.
- **Database Schema Management**:
  - The current active application schema head is **S5.7** (`20261127_s57`).
  - Fresh SQLite bootstrap applies the S4.7 base schema from [`packages/db/src/s47-schema.sql`](packages/db/src/s47-schema.sql), followed by the S4.8–S5.7 migrations covering employee history, school units, monthly PTK activity, UPP workbook archive, student administration, student identity verification, BOSP reminder settings, inventory & label printing, Administrasi PTK V1, and global inventory master data (see [Database Schema Architecture](docs/architecture/database-schema.md)).
  - Historical baseline and rollback target is **S4.2** (`20260724_s42`).
  - The latest documented production acceptance records **S5.6** (`20261126_s56`); source now targets S5.7. Verify the exact deployment receipt before any operational migration. Production schema changes require the canonical, separately authorized migration process.
  - The API server opens databases with `create: false`, validates integrity and schema version on startup, and never automatically applies migrations.
- **Backup & Restore Lifecycle**:
  - Backups are encrypted with AES-256-GCM envelopes containing authenticated headers and SHA-256 integrity digests. Unencrypted plaintext backups are rejected unless explicit legacy opt-in is enabled.
  - API restore requires `ENABLE_DESTRUCTIVE_OPERATIONS=true`, an authenticated admin session, password re-entry, identity-compatible backup validation, exact confirmation phrase (`RESTORE_DATABASE`), and creates a pre-restore safety snapshot before writing. If schema or integrity validation fails post-copy, the safety snapshot is restored automatically.
  - A successful restore immediately revokes all active database sessions, requiring re-authentication.
  - Run exactly one API process per SQLite data root. `BACKEND_WORKERS` is not enforced by application code; on Linux, canonical API startup acquires a shared data-root `flock`, so a second API or CLI operation fails closed. Stop the API and other writers before CLI restore; the lock cannot coordinate tools that ignore it or non-Linux API processes.
  - Encrypted CLI restore (`scripts/restore.sh` / `apps/api/src/backup-cli.ts`) verifies the manifest, authenticated decryption, SQLite integrity, foreign keys, schema, and administrator/setup eligibility; it revokes restored sessions and rolls back to a safety snapshot on verified failure. Stop all API writers before running it. CLI audit writes are best-effort, and explicitly opted-in legacy plaintext has no manifest or authenticated-decryption evidence.
- **Guarded Data Reset**:
  - `/api/system/data-reset` is disabled by default. When enabled via `ENABLE_DESTRUCTIVE_OPERATIONS=true`, execution requires the `destructive_data_reset` capability, an exact confirmation phrase, and a verified pre-reset encrypted backup.
  - Data reset wipes application tables but never deletes database files, user accounts, active sessions, schema version metadata, or existing backup files.
- **Data Privacy & Operational Safety**:
  - Spreadsheets, SQLite databases, and exported reports contain sensitive student personal identifiable information (PII).
  - Never commit real school data, backup archives, or environment secrets to version control.

---

## Continuous Integration & Quality Safeguards

The repository enforces strict continuous integration workflows on GitHub Actions running on `ubuntu-26.04`. Merges into `main` are governed by a repository ruleset requiring automated check completion.

### Workflows Overview

| Workflow | Trigger Events | Primary Jobs & Objectives |
| --- | --- | --- |
| **CI**<br/>([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) | Pull Requests, pushes, merge groups, schedules, manual dispatch | **`api`** runs all package tests (including security), typechecks, the production build, audit, lint, architecture, and runtime checks. **`frontend`** runs dependency, boundary, OpenAPI, and documentation checks. **`e2e-full`** runs every browser scenario and API smoke/reset/enrollment checks in parallel, without repeating package tests or the build. **`changes`** and **`result`** retain the mandatory E2E gates. **`audit`** runs Mondays at 03:17 UTC; **`release`** runs full release validation Wednesdays at 04:17 UTC and on manual dispatch. |

### Mandatory Status Checks for Autonomous Merging

Per the active branch protection ruleset for `main`, merging requires all of the following checks to report success from trusted GitHub integrations:
1. `api` (GitHub Actions CI)
2. `frontend` (GitHub Actions CI)
3. `Select E2E scope` (GitHub Actions E2E)
4. `E2E full regression` (GitHub Actions E2E)
5. `E2E regression result` (GitHub Actions E2E)
6. `CodeQL` (GitHub Code Scanning)

### Local Quality & Verification Commands

Contributors must run corresponding local commands before submitting changes:

```bash
# Complete quality check: lint, architecture, typecheck, tests
mise run check

# Execute automated test suites
mise run test

# Compile production web application build
mise run build

# Targeted checks for packages modified since origin/main
mise run check:affected

# Fast iterative changed-path validation tier
mise run test:fast

# Full release validation suite (incorporates E2E and fresh DB parity)
mise run check:full

# Authoritative fresh SQLite bootstrap parity gate
mise run db:fresh

# Verify OpenAPI contract synchronization
bun --filter @operatoros/web api:check
```

---

## Troubleshooting & Contribution

### Common Troubleshooting Scenarios

- **Frontend build fails**: Verify all workspace dependencies are installed. Run `bun install --frozen-lockfile` from the repository root.
- **Upload fails during preview**: Confirm the workbook is an `.xlsx` or `.xls` file and that the required columns exist on the first sheet.
- **Database URL conflicts**: If startup reports that `DATABASE_URL` conflicts with `OPERATOROS_DATA_DIR`, unset the inherited `DATABASE_URL` or ensure it points to the resolved canonical database.
- **Filesystem & WSL2 performance**: Ensure the repository checkout is located on the native Linux filesystem. Do not use `/mnt/c` or Windows-mounted checkouts.

### Contribution Rules

1. Read the relevant application, package, and documentation files first.
2. Make the smallest safe change.
3. Update or add automated tests when behavior changes.
4. Run `mise run check` and `mise run test:fast` before opening a pull request.
5. For user-visible frontend changes, run `./scripts/verify-browser.sh` when Agent Browser is available.
6. Document data migrations or operational caveats in the pull request description.
7. Stage named paths only. Never commit credentials, backups, or real student personal data.

---

## Historical Context

- **Desktop Shell Retirement**: The experimental Tauri desktop wrapper and its Phase 9.6/11 acceptance gates were deprecated and completely removed on 2026-08-20. The application runs exclusively as a local web service in standard modern browsers.
- **Python / FastAPI Backend Retirement**: The legacy Python runtime was replaced by the Bun/Elysia TypeScript implementation. The retained `backend/` directory holds migration, fixture, and operations tooling; it is not the production backend.
- **Operational Database Compatibility**: The latest documented production acceptance records schema **S5.6** (`20261126_s56`); current source targets S5.7 (`20261127_s57`). Verify the exact deployment receipt and schema compatibility before operational migration or rollback. Production changes require the canonical authorized deployment process. Historical S4.2 rollback evidence pairs with commit `c06a6220c2c0c2059521c1a396d1b914635aacff` (`maintenance/s42-rollback`).

---

## Further Reading

- [Documentation Index](docs/README.md)
- [Commands Reference](COMMANDS.md)
- [Contributing Guide](CONTRIBUTING.md)
- [Conventions Guide](CONVENTIONS.md)
- [Agent Execution Contract](AGENTS.md)
- [Frontend Guide](apps/web/README.md)
- [Frontend Architecture](docs/architecture/frontend.md)
- [UI and Routing Architecture](docs/architecture/ui-and-routing.md)
- [Database Schema Architecture](docs/architecture/database-schema.md)
- [Platform Portability](docs/reference/runtime-support.md)
- [Identity & Authentication](docs/reference/identity-authentication.md)
- [Security Hardening](docs/reference/security-model.md)
- [Backup & Restore Security](docs/runbooks/backup-restore.md)
- [User Administration Status](docs/reference/user-administration.md)
- [Database Operations](docs/runbooks/database-operations.md)
- [Data Reset Procedures](docs/runbooks/data-reset.md)
- [Test Strategy](docs/guides/testing.md)
- [E2E Testing Guide](e2e/README.md)
- [GitHub Actions Infrastructure](.github/CI.md)
- [Metrics & Analytics Definitions](docs/reference/metrics.md)
- [Risk Threshold Validation](docs/reference/risk-threshold-validation.md)
