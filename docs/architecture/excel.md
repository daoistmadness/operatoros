---
status: current
last_reviewed: 2026-11-29
---

# OperatorOS Excel architecture

## Ownership

`@operatoros/excel` owns reusable Excel infrastructure. It lives in
`packages/excel/` and remains private.

The package owns workbook creation and reading, ExcelJS wrappers, legacy `.xls`
adaptation, cell normalization, safe sheet names, safe filenames, styles, and
export metadata. It may depend on `@operatoros/contracts`, ExcelJS `4.4.0`,
and the internal `@operatoros/sheetjs-fork` `.xls` adapter.

The package does not own HTTP transport, authorization, database access,
React state, Chart.js state, or attendance, grade, KKM, ranking, or analytics
formulas. The API prepares business values and passes them to the package.

The allowed graph is:

```text
apps/api -> @operatoros/excel -> @operatoros/contracts
```

The web application does not depend on Excel. Excel package imports of DB,
apps, UI, React, Elysia, and Drizzle are forbidden by the architecture
architecture checker and Bun lint import restrictions.

## Import and export flows

The import flow is:

```text
uploaded file -> format adapter -> normalized worksheet rows
              -> API domain mapper -> validated domain operation
```

ExcelJS reads `.xlsx` files. The internal `@operatoros/sheetjs-fork` adapter reads legacy
BIFF8 `.xls` files. The API keeps filename, multipart, permission, and domain
validation rules. Both formats retain their accepted fixture behavior.

The export flow is:

```text
API/service DTO -> workbook factory -> sheets and styles -> XLSX buffer
```

The browser downloads the server-created `.xlsx` file. It does not generate
authoritative reports.

Inventory asset workbooks are managed by the API and require the existing
`manage_inventory` capability for template download and import. The import
template provides active-unit, category, funding-source, and condition lists;
the preview validates every row before a separate confirmation request can
write anything. Imports are limited to 500 new assets per workbook, allocate
asset codes on the server, preserve existing unit IDs for historical current
assignments, and use the uploaded workbook SHA-256 in the audit event to make
retries idempotent. A failed row or audit write rolls back the entire import.
The export uses the existing `export_inventory` capability, applies the
directory filters (including current unit) to all matching records, freezes
the header, enables worksheet filtering, keeps dates and amounts as typed
cells, leaves unavailable values blank, and escapes formula-like text.
Neither workflow changes the database schema or generates business values in
the workbook.

## Metadata and templates

The workbook factory sets safe OperatorOS metadata. The export format marker is
`operatoros-excel-v1`. Metadata contains no secrets, session IDs, tokens, or
database paths.

Template identifiers and required headers remain domain/API concerns until a
versioned template requires a shared technical adapter. Unversioned existing
templates keep their current compatibility behavior.

## Technical rules

- `Date` values keep the existing UTC/date-only interpretation. Note: for
  historical 1900 serials `1..60` (including Excel's fictitious `1900-02-29` at
  serial `60`), SheetJS (`cellDates: true`) and ExcelJS already convert
  date-formatted cells to `Date` differently before `parseExcelDate()` runs, so
  raw serial `60` rejection is deferred pending an explicit historical-date
  policy decision (`APPROVAL_REQUIRED`). Modern school calendar dates (`>= 2020`)
  and `date1904` epoch propagation are consistent across both engines.
- Server DTO numeric values are written as supplied. Excel formatting does not
  recalculate business values.
- Values beginning with `=`, `+`, `-`, or `@` are escaped when they are written
  as untrusted text.
- Sheet names remove invalid characters, respect the 31-character limit, and
  receive deterministic collision suffixes.
- Export filenames remove path segments and unsafe characters.
- Generated OOXML uses the `.xlsx` extension and its standard MIME type.
- Temporary workbook files are not placed in the database, backup, or log
  directories. Current exports use memory buffers.
- Workbook tests reopen generated files and compare semantic values, sheets,
  metadata, and material styles. Byte equality is not required.
- Workbook loaders enforce pre-parse container checks (OOXML ZIP central-directory
  entry/declared-size/macro/encryption limits and OLE2 magic-byte checks), actual
  ZIP entry-output limits, post-load worksheet/row/column/cell budgets
  (`EXCEL_RESOURCE_LIMITS`), and sparse row iteration in `readXlsxWorkbook()` to
  prevent rectangular empty-cell blowup.
- Before ExcelJS loads an OOXML workbook, `validateXlsxActualUncompressedBytes()`
  streams each stored or DEFLATE ZIP entry and counts the emitted bytes. The
  actual cumulative output is checked against `maxUncompressedBytes` even when
  central-directory sizes underreport the contents. A DEFLATE stream is
  cancelled at the first output chunk that crosses this byte limit; the actual
  aggregate compression ratio is checked after the bounded scan. This bounds
  parser input expansion but is not an OS memory ceiling or an independent
  parser container.
- Heavy Excel upload, parse, and export routes share a bounded admission
  controller (`maxActiveJobs=1`, `maxQueuedJobs=2`, `maxQueuedBytes=50 MiB`) in
  `apps/api`, paired with early request admission (`maxActiveUploads=2`,
  `maxInFlightBytes=50 MiB`) and streaming `onParse` body-byte enforcement in
  `apps/api/src/import/excel-upload-admission.ts`, shared export admission plus
  retained output-buffer byte accounting (`maxRetainedOutputBytes=50 MiB` in
  `createAdmittedXlsxResponse`), and a short-lived `--smol` parser subprocess
  (`excel-subprocess.ts` / `excel-parser-child.ts`) for all production `.xls`
  and `.xlsx` reads regardless of compressed size, with parent-side
  `/proc/<pid>/statm` RSS polling, child-side RSS watchdog, and `SIGKILL` +
  `proc.exited` reaping before permit release. Note: RSS polling is defense in
  depth rather than a hard OS memory limit. The child remains in the API
  container's resource domain; polling can overshoot or miss short-lived peaks.
  The owner approved verification of an attendance-only workload: a
  5,000-row XLSX import with one queued assigned-class attendance export,
  authenticated API reads, a repeated import/export pair, a separate 1,000-row
  BIFF8 attendance import, and controlled parser cancellation and recovery. The
  [synthetic campaign][excel-capacity-run]
  reported four passes on source `13291d43b20d5fb9e93e0386a9fb5812a04f7650`
  at 512 MiB and one CPU. The peak was 188,604,416 bytes with zero cgroup
  maximum events, OOMs, OOM kills, or unexpected API errors.
  The [evidence bundle][excel-capacity-evidence] contains the manifest,
  fixture identities, raw counters, and checksums.
  On 2026-11-29, the owner accepted the remaining Option A availability risk for
  feature freeze at 512 MiB and one CPU. The accepted application-source
  baseline is `2fd561ec182bd39d9f2a0f145f9df75628f4e875`. The bounded campaign
  used unchanged application source
  `13291d43b20d5fb9e93e0386a9fb5812a04f7650`. The decision, exact workload,
  accepted risks, exclusions, evidence, and review triggers are recorded in
  [DECISIONS.md](../../DECISIONS.md).
  Larger workbooks, other Excel workflows, higher concurrency, sustained
  endurance, unverified slow-consumer conditions, general workbook-capacity
  guarantees, and guaranteed API survival after a shared-cgroup OOM are outside
  this acceptance. Follow the [Excel recovery runbook](../runbooks/ubuntu-server-deployment.md#excel-admission-lockout-and-interrupted-import-recovery)
  for interrupted operations and service recovery.
- The parser subprocess holds its shared admission permit through confirmed
  termination and reaping. Timeout, abort, RSS threshold, or oversized IPC
  output requests `SIGKILL`; the permit is released only after `proc.exited`
  confirms reaping. If reaping remains unconfirmed after the bounded wait, the
  reservation remains fail-closed for the API process lifetime. Input and IPC
  output have byte limits, and parent decoding is bounded by the IPC cap; these
  limits do not establish a separate parent-process memory ceiling.
- Multipart upload admission is reserved before Elysia parses the body. The
  streaming reader counts actual received request-body bytes, including the
  multipart envelope, and cancels above the per-route cap plus its fixed
  envelope allowance. Request abort, completion, parse failure, and response
  completion release the reservation idempotently. This bounds request bodies
  and active upload count; it is not an OS-level memory limit.
- `@operatoros/sheetjs-fork` is a vendored `workspace:*` package skipped by
  `bun audit`; upstream SheetJS CE `v0.20.3` advisories are tracked manually
  per `packages/sheetjs-fork/UPSTREAM.md`.

Business formulas stay outside this package. Excel may display a supplied
percentage or metric. It must not calculate that metric.

## Streaming decision

The standard ExcelJS workbook path is the current authority. A local benchmark
used one styled workbook with one sheet:

| Rows | Sheets | Bytes | Elapsed |
| ---: | ---: | ---: | ---: |
| 1,000 | 1 | 20,729 | 231.1 ms |
| 10,000 | 1 | 148,816 | 576.9 ms |

The benchmark is synthetic and is not a production capacity claim. The
current decision is `EXCEL_STREAMING_DECISION=NOT_REQUIRED`. Streaming is not
enabled globally. Reconsider it only for a measured large, flat export when
the required workbook features remain compatible.

## Analytics and reports

Analytics values and report data are computed by the API. Excel may display
server-supplied values but does not calculate business metrics. Export workbooks
are created by the server and downloaded by the browser.

[excel-capacity-run]: https://github.com/daoistmadness/operatoros/actions/runs/46113936522
[excel-capacity-evidence]: https://github.com/daoistmadness/operatoros/actions/runs/46113936522/artifacts/15250372753
