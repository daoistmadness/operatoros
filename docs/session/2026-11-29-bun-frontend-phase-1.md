---
status: current
last_reviewed: 2026-11-29
---

# Bun frontend Phase 1 handover

[PR #439](https://github.com/daoistmadness/operatoros/pull/439) implements Phase 1
from the approved spike baseline `a75407225bd1cff3e6fabb468f9f23a4973ef605`.
The branch also includes the 24 intervening main commits through
`ffe47a9a800a0ea8573a099c5d156277b8be2831`. Compare against that main commit
to isolate Phase 1 from the intervening changes.

Bun 1.4.5 runs development and builds the React client with standalone
TanStack Router and Tailwind 4.2.2. One loopback Elysia listener serves the
browser and API in development. It serves the last successful frontend build
after a failed rebuild. The API keeps its process, database handle, and locks
during frontend edits. Backend edits restart the process. Production Caddy
serves prebuilt files from the existing read-only mount. Vitest keeps its
transitive Vite dependency.

The implementation qualification at `c1e689cd34f041d8af6e88cd8b1107d8ba107422`
recorded two backend runs of 493 tests each, 583 Vitest cases, and three bundle
reporter tests. Production Chromium passed 74 cases, including the two
opt-in cases. Three readiness cases passed after the student search locator
was corrected. Four development Chromium cases and a separate live reload
and restart scenario passed. The web build measured 170,490 gzip bytes in the
initial static import closure against the 180,000-byte budget.

Phase 1 leaves schema, migrations, triggers, backup format, and OpenAPI
unchanged relative to the implementation base. The local synthetic Docker
candidate verified the client mount, SQLite 3.54.1, and Caddy cache behavior.
See the PR for the qualification runs of the final head. A production release
still requires protected-main artifact attestation under the existing policy.

See [Frontend architecture](../architecture/frontend.md),
[Development](../guides/development.md), and [CI policy](../../.github/CI.md).
