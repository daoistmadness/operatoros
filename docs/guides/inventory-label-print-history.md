---
status: current
last_reviewed: 2026-12-04
---

# Inventory label generation history

## Recorded facts

Generating a label PDF records a generation event after the PDF is rendered. A
generation event does not mean that paper was printed. Operators can separately
confirm that the labels were physically printed; the confirmation records its
own operator and timestamp and can be submitted again safely.

Replacement generation starts from an earlier generation and may include only
asset IDs from that generation. The server checks that every selected asset
still exists. A non-empty replacement reason is required. This workflow only
reads inventory assets and generates labels; it does not register assets,
allocate asset codes, or change quantities or financial values.

Preflight keeps `total_assets` as the count of resolved rows, including repeated
IDs, and reports unresolved IDs in `missing_asset_ids` with `fits: false`.
The UI blocks PDF generation and asks the operator to refresh the selection.
The PDF endpoint resolves IDs again and returns HTTP 422 with the unresolved
IDs if the request is incomplete; it never creates a partial label batch.

## Retention and storage limits

- Keep at most 500 successful PDF generation records. A new successful
  generation removes the earliest inserted records beyond this limit in the
  same database transaction. A database sequence keeps this order stable when
  the system clock moves backwards.
- Keep generation metadata only. PDF bytes are returned to the requester and
  are not persisted. Store a SHA-256 digest and byte length for audit and
  later integrity comparison.
- Each request retains at most 300 asset references. The serialized asset
  manifest is limited to 32 KiB per record. History uses stable cursor pages of
  at most 20 records, so operators can reach the retained history without
  unbounded responses.
- At most two label preflight or PDF render requests run concurrently in one
  API process. Excess render requests fail immediately with HTTP 429 and a
  one-second retry hint; they are not queued.
- Displayed label fields longer than 4,096 Unicode code points are rejected
  with a field-specific fit diagnostic before full text is loaded for
  rendering. Embedded NUL characters are rejected as unsupported glyphs; the
  original stored value remains unchanged.
- Reject generated PDFs larger than 10 MiB before recording or returning them.
  Each render is also bounded by the 300-asset and 300-page limits and the
  existing validated school-logo byte and pixel limits.
- Keep mandatory `operations_audit_events` records when bounded print-history
  rows are removed. Print-history cleanup must never prune audit evidence.

## Failure and retry behavior

- A failed preflight or PDF render creates no generation record. Requests with
  unresolved asset IDs are unfit in preflight and rejected by the PDF endpoint.
- Generation metadata and its required audit event commit atomically. If either
  insert fails, the transaction rolls back and the PDF is not returned.
- Each successful generation request creates a distinct generation record,
  including repeated requests. There is no print-generation idempotency key;
  clients must treat a lost response followed by a retry as a new generation.
- Physical-print confirmation is idempotent. Only the first confirmation
  inserts its mandatory audit event; retries return the existing confirmation.
- A replacement records the source generation ID and reason, preserves input
  order and repeated asset IDs, and records the exact generated PDF digest.
  The database requires each replacement row's source generation ID to have a
  trimmed length between 1 and 64 characters.

The 500-record limit bounds the feature history; administrative audit events
remain the durable accountability record after history cleanup.
