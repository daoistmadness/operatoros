---
status: current
last_reviewed: 2026-12-01
---

# Frontend architecture

The browser application lives in `apps/web`. React renders in the browser and
standalone TanStack Router owns navigation. `tsr generate` produces
`src/routeTree.gen.ts` from the file routes. The API retains responsibility for
authentication, authorization, and domain logic.

`bun run build` compiles the browser entry and split chunks with Bun. Tailwind
4.2.2 compiles CSS using its Node compiler and Oxide scanner, including sources
from the shared UI workspace. The build produces `apps/web/build/client/` with
the shell, assets, and private asset manifest. The application OCI image
includes this output and sets `OPERATOROS_FRONTEND_DIR` to it. Compose sets the same image path.
The [API configuration](../../apps/api/src/config.ts) takes the first trimmed,
nonblank value from `OPERATOROS_FRONTEND_DIR` and `OPERATOROS_WEB_ROOT`.
With neither, the direct API installs no SPA handler. Relative directories
resolve against the API working directory. A missing or unsafe selected root
returns 404 for eligible frontend requests.

Development supplies its watcher’s temporary publish directory.
`bun run start` clears `OPERATOROS_FRONTEND_DIR` and supplies the workspace
build directory when `OPERATOROS_WEB_ROOT` is unset or empty. The deployment
script’s host-directory fallback applies only to older Compose files that
reference `OPERATOROS_WEB_ROOT`.
Elysia serves
the shell and assets from the same listener as the API; Caddy remains the
ingress proxy and forwards requests to that listener. Compose does not mount a
separate host client directory.

Elysia can serve the same artifacts directly. GET and HEAD select the shell
when an explicit `text/html` range has positive quality and outranks explicit
`application/json`. Each media type uses the highest valid quality in the header, and JSON wins ties. Wildcards and absent Accept preserve API
routing. The response varies on Accept as well as any existing dimensions.
The API, health, readiness, and OpenAPI namespaces bypass negotiation.

Elysia serves only build-manifest assets and rejects symlinked files and
output directories that overlap application data. The manifest stays private
and direct dotfile requests return 404. HTML uses `no-store`.
Hashed build assets are immutable for one year. Public files revalidate.
Missing static assets return 404. The reload stream is development-only.

The bundle report checks each lazy route at 160,000 raw bytes and 40,000 gzip
bytes, with a 180,000-byte gzip limit for the entire static boot dependency
closure. It also measures additional dependencies loaded by each route and
rejects server dependencies in browser output. Production builds remain
immutable. A lazy import failure can trigger one reload after the browser
detects a newer shell.

Bun Test runs the web unit suite with happy-dom and per-file isolation. The
single immutable application image is the current Compose application
artifact; Caddy remains the ingress proxy, and the optional Cloudflare Tunnel
profile routes directly to Elysia. Production qualification and deployment
acceptance remain separate from this source architecture.

## Routing

The static entry in `apps/web/index.html` loads `src/main.tsx`.
The React root mounts the router and its providers. The root route owns the
setup boundary and the auth/setup context bridge.

Authenticated routes use `beforeLoad` guards and render through `AppShell`.
`AppShell` checks the current path and auth state before it renders protected
content. Elysia remains authoritative for session, capability, and resource
authorization. Pages are lazy-loaded from their file routes.

The route-tree test compares normalized generated paths with the authorization
policy keys. A missing `authorizeRoute` policy denies that route. The generated
`/$` route remains an authenticated fallback for unmatched URLs.

See [UI and routing](ui-and-routing.md) for search-key behavior and URL policy
coverage.

## Data and API

One in-memory TanStack Query client owns server state. Pages call feature APIs
through the shared client, which uses canonical `/api/` domain paths and
sanitized API errors. Query keys include their filters, mutations invalidate
the affected query families, and logout clears protected query data. Authenticated
queries are not persisted to localStorage.

The committed OpenAPI contract is generated from the API and checked for drift.
Pages do not import generated contract code directly. Cross-workspace DTOs use
the TypeBox schemas in packages/contracts.

## UI preferences

`UiPreferencesProvider` restores the versioned allowlist in
`apps/web/src/lib/ui-preferences.ts`. The current schema stores only the
sidebar's collapsed state. It contains no identity, role, session, or school
data. Unsupported or malformed values fall back to defaults, and the Settings
page can remove the stored preference. If browser storage is unavailable, the
control still works for the current session and reports that it was not saved.
The collapsed state applies to wide-screen navigation; an opened mobile drawer
always uses its full width.

## Forms

The staff profile form is the first TanStack Form pilot. It uses a small
TypeBox `Value.Check` / `Value.Errors` adapter and shared field controls built
on the existing UI primitives. API errors pass through the sanitized API error
layer before field paths are mapped to the currently visible fields.

Forms submit through existing feature APIs and TanStack Query mutations. Failed
submissions retain entered values; a successful API response resets the form
before navigation. Dirty forms use TanStack Router blockers, with a history blocker for
hash-only transitions and Router's before-unload integration. Protected staff
form values remain in memory and are not persisted in browser storage.

## Tables

The attendance follow-up queue uses TanStack Table for stable row identity and
column visibility. Its tab and enum filters use allowlisted URL values through
the shared router search layer. Free-text search can contain student details,
so it stays in memory and is not added to the URL or browser history. Table
column visibility is also in memory.

The queue receives complete candidate and case arrays from the existing API.
`VirtualizedDataTable` virtualizes these two lists at 100 or more filtered rows,
with stable row IDs, semantic table markup, row counts and indices, and keyboard
focus movement across virtual windows. The API payload and server-side
authorization remain unchanged. Student Management continues to use server
pagination; virtualization is not applied to its bounded page of results.

Tables retain their page-specific filtering and pagination behavior. The
follow-up queue has no export action; any future export must use the full
filtered dataset rather than the currently mounted virtual rows.

## Presentation

Route and business behavior belong in apps/web. Domain-neutral UI primitives
belong in packages/ui. Server responses own analytics calculations and Excel
exports; the browser formats values and adapts chart data for display. The
Management Overview attendance distribution uses the shared Unovis chart
surface, typed DTO adapter, tooltip, and status legend. Its adjacent semantic
table remains the exact-value alternative. Other production charts continue
to use Chart.js, including student-specific, report, and print/export charts;
keep Chart.js until Unovis parity is demonstrated for each required feature.
Unovis charts do not calculate metrics or persist chart data.
Shared loading, empty, error, and restricted states use semantic color tokens.
Loading animation and transitions are reduced by the global
`prefers-reduced-motion` rule in `apps/web/src/index.css`. Use CSS for simple
effects; do not add an animation library without a measured need. Virtualized
table rows should not receive per-row animation.

Large charts use `DeferredChart` when deferring their code is useful. The
wrapper reserves layout space and loads the chart module only as it approaches
the viewport. Keep accessible labels, tabular values, and the page's data
available outside that boundary. The Management Overview attendance table
remains present while its Unovis chart is deferred.

See [UI and routing](ui-and-routing.md) for the current router and shell
structure, and [frontend data flow](frontend-data.md) for query ownership.
