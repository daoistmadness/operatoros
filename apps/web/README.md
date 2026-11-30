# OperatorOS Frontend

## Server-state and error conventions

- Normalize runtime failures at `src/lib/api/client.ts`; UI code consumes the
  typed helpers from `src/lib/api/errors.ts` and never renders raw causes.
- Define deterministic domain keys in `src/lib/query/queryKeys.ts`. Omit
  undefined filters and preserve textual identifiers.
- Prefer feature hooks named `useXxxQuery` or `useXxxMutation`. Query functions
  must forward TanStack Query's `AbortSignal`.
- Keep hooks unconditional and use `enabled` for inactive tabs or missing IDs.
- Mutations use exact domain invalidation; never call `invalidateQueries()`
  without a key.
- Keep local drafts, selections, modal state, browser effects, and explicit file
  downloads outside TanStack Query.

## Feature ownership

- Migrated domains live under `src/features/<feature>/` and expose one narrow
  public surface from `index.ts`.
- Routes and other domains import a feature through that public entry point;
  they do not import its `api/`, `pages/`, `queries/`, or component internals.
- Feature internals may import their own files and domain-neutral infrastructure
  from the existing shared roots. Shared code must never import a feature.
- Generated OpenAPI contracts remain under `src/generated/openapi/`. Only an
  approved feature API adapter may import them.
- Keep route page exports lazy-safe. Do not create a root feature barrel or
  eagerly import every feature page.
- Run `bun run boundaries:check` after changing imports, and
  `bun run boundaries:test` after changing the enforcement rules.

## Responsibilities
This React app provides the staff-facing UI for uploading attendance files, mapping students to classes, configuring HEB and jenjang rules, reviewing attendance overrides, and viewing reports and charts.

## Structure
```text
apps/web/
├── src/
│   ├── components/   # Shared UI and navigation
│   ├── lib/          # API client and helpers
│   ├── pages/        # Route-level screens
│   ├── router.ts     # Start router factory and URL search parsing
│   ├── routes/       # TanStack Router file routes and root boundary
│   ├── routeTree.gen.ts # Start-generated route tree
│   ├── index.css     # Tailwind source
│   └── vite-env.d.ts
├── public/
└── package.json
```

## Requirements
- mise-en-place controls runtime versions (see root `mise.toml`)
- Bun 1.4.5 (installed via `mise install` at repo root)

## Setup
From the repository root:
```bash
mise install
bun install --frozen-lockfile
```

## Run

From the repository root, run `bun run dev`. Elysia serves the browser and
canonical `/api/*` requests from the same origin. See the
[development guide](../../docs/guides/development.md) for startup and reload.

## Production build

Run `bun run build` from the repository root. Bun builds the SPA into
`apps/web/build/client/`. The release uses `_shell.html` and its immutable
assets. See [frontend architecture](../../docs/architecture/frontend.md) for
serving rules and bundle budgets.

## API configuration

The [shared API client](src/lib/api/client.ts) sends JSON, multipart uploads,
and file downloads to the same origin. Authentication uses the backend's
HttpOnly session cookie.

## Routes and Pages
Routes are file-based under [`src/routes/`](src/routes/). Dynamic segments use
`$id` filenames, route authorization runs in `beforeLoad`, and search params
are validated with TypeBox. The generated route tree is `src/routeTree.gen.ts`.
The static entry mounts the router from [src/router.ts](src/router.ts).
The [root route](src/routes/__root.tsx) owns the browser providers, setup
boundary, and route context bridge. Authenticated routes render through
`AppShell`.

Routes include:
- `/` Dashboard
- `/upload` Data Import & Export workspace
- `/upload-center` Legacy redirect to Attendance Upload
- `/data-portability` Legacy redirect to Export
- `/upload-history` Legacy redirect to History
- `/mapping` Class mapping
- `/attendance-review` Manual attendance override review
- `/config/jenjang` Jenjang cutoff configuration
- `/config/heb` HEB overrides
- `/config/absence-reasons` Sakit / Izin / Alfa entry
- `/reports` Attendance report builder
- `/reports/rekap-absensi` Rekap absensi report
- `/reports/tardiness` Tardiness report
- `/settings` System reset and settings
- `/students/$id` Student profile

The `Settings` page hides destructive reset controls unless the backend explicitly reports that destructive operations are enabled.

## Runtime

OperatorOS runs with a local Elysia backend and browser-based React UI backed by SQLite. Docker, Nginx, Compose, and PostgreSQL are not runtime dependencies.

## Verification
```bash
bun run build
```

## Troubleshooting

- If startup fails, check the launcher's build or readiness error.
- If the browser shows HTML instead of JSON, check that the path starts with
  `/api` exactly once.
- If an upload fails, confirm the workbook matches the supplied template.

## Known Limitations
- Frontend tests run with Vitest.
- The UI assumes the backend routes documented in the source code are available.
- Some screens depend on class mapping and HEB data being populated first.
