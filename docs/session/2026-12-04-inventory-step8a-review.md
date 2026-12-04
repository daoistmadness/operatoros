---
status: current
last_reviewed: 2026-12-04
---

# Inventory Phase 2 Step 8A review evidence

- Date / agent / branch / PR: 2026-12-04 / Codex / `codex/inventory-phase2-step6-print-history-pr` / #468.
- Goal: Close the SQLite NULL-semantics review finding in the unreleased S60 label-history constraint.
- Finding: the REPLACEMENT check previously evaluated to SQL `NULL` when `replacement_of_id` was null. SQLite accepts a `CHECK` expression that evaluates to NULL, so a malformed row passed.
- Correction: require `replacement_of_id IS NOT NULL` in the REPLACEMENT branch in the S60 SQL migration and Drizzle schema. Keep the column nullable for ORIGINAL records. Recompute the S60 fingerprint; keep S60 version and S58/S59 history unchanged.
- Regression evidence: before the correction, both fresh-S60 and S59-upgrade tests accepted the malformed row. Afterward, positive ORIGINAL/REPLACEMENT inserts pass and NULL-source REPLACEMENT inserts fail in both database paths.
- Independent review: confirmed the SQLite NULL behavior with a separate disposable Bun SQLite check, verified SQL/Drizzle parity and fresh/upgrade fingerprint parity, and found no unrelated schema or behavior changes. No blocking findings.
- Focused results: `bun test packages/db/tests/inventory-label-history-constraint.test.ts` — 5/5; DB regression set — 39/39; Inventory API — 41/41. `mise run db:fresh` passed. A browser smoke run with `@inventory-label-history|@data-reset` passed: 8 backend and 4 web tests, including cleanup verification.
- Repository checks: `mise run check:full` passed, including two full API runs (529 tests each), backend E2E 8/8, browser E2E 88/88, build, typecheck, architecture, OpenAPI, and readiness checks. `hk check --all` passed. `bun run security:audit` found no vulnerabilities in 530 packages. Markdown links, organization, and current developer-doc checks passed.
- Intent review: 33 affected source/artifact entries recorded as no-change because the installed Elysia v2 guidance is unrelated to this SQLite constraint; `intent maintainer check` passed with 0 pending items.
- Logo preview finding: Settings currently calls `storedReportFile()` to verify a path and then `readFileSync(path)`, which opens the path a second time. Inventory label rendering already uses `readStoredReportFile()`, which opens with `O_NOFOLLOW`, verifies file type/size, and hashes bytes read from that descriptor. Reusing the descriptor-based reader in the preview would avoid a path-reopen race. This was recorded only; no logo-route behavior was changed in this scope.
- Synthetic PDFs: the `pdfs/labels/` and `pdfs/funding/` directories preserve the previously generated four-preset, with/without-logo, color/monochrome, and BOSP samples. Their original temporary output paths are noted in `SHA256SUMS.txt`; original generating source SHA was not embedded in those files and is not inferred here.
- Synthetic browser evidence: `browser/inventory-label-history.png` was captured by the focused Playwright scenario against the disposable test stack. It demonstrates generated PDF, explicit physical-print confirmation, and replacement-label flow; it is not owner visual or physical-print acceptance.
- SHA-256 values for all preserved files are in [SHA256SUMS.txt](assets/inventory-phase2-step8a/SHA256SUMS.txt).
- Open issues: logo preview reader reuse is a follow-up finding; the normalized BOSP funding-name collision remains subject to owner data review before deployment; CVE-2026-4738 remains separately tracked. No production or operational systems were accessed.
- Stack landing plan: preserve the repository's squash-only merge policy and land #465, #466, #467, then #468 bottom-up. A squash merge does not preserve the lower PR's original commit ancestry in `main`. After each lower squash, create a fresh branch from updated `main`, cherry-pick only the downstream PR's unique change commits, open/retarget the replacement PR against `main`, and close the superseded stacked PR only after its replacement diff is verified. Do not force-push or merge a dependent PR while its base changes. Re-run required checks and exact-head review on every replacement head; repeat combined-stack qualification after the last layer. This is a plan only; no PR was merged or retargeted.
- Owner visual acceptance: pending. Physical-print acceptance: pending.
