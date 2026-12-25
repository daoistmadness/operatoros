---
status: current
last_reviewed: 2026-12-25
---

# Development

From the repository root, use the pinned Bun toolchain.

```sh
mise run worktree:init
mise run install
mise run worktree:doctor
mise run doctor
bun run dev
```

For local browser E2E tests, install the pinned Chromium binary once in each
worktree with `mise run install:browser`. The browser goes into the isolated
cache created for that worktree; this task does not install system packages.

The launcher generates the route tree, builds the frontend, and starts Elysia
at `http://127.0.0.1:8000`. Open the URL after the launcher reports readiness.
Set `PORT` to select a different loopback port. Use a separate
`OPERATOROS_DATA_DIR` for every concurrent validation stack. The development
database still uses the canonical SQLite setup and validation tools.

Frontend and shared UI changes rebuild in sequence. Browsers reload through
the development event stream when a complete new build becomes available.
A failed build keeps the last successful output. API and backend workspace
changes stop and restart Elysia, while frontend-only edits keep the same
backend process and SQLite connection. Press Ctrl-C to stop the process and
its watchers.

Run `bun run build` to generate and validate production frontend artifacts.
See [Frontend architecture](../architecture/frontend.md) for serving and bundle
policies and [Test strategy](testing.md) for browser and package checks.

For a local production-mode smoke run, build first, set a synthetic
`OPERATOROS_DATA_DIR`, create that directory, set the required
`AUTH_COOKIE_SECRET`, bootstrap a new synthetic database with
`bun packages/db/src/db-cli.ts bootstrap --data-dir "$OPERATOROS_DATA_DIR"`,
then run `bun run start`. It serves the built SPA and API from the same Elysia
listener without the development watcher. Production deployments use the
verified Docker Compose release interface instead.
