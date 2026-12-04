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

## Retention and storage limits

- Keep at most 500 successful PDF generation records. A new successful
  generation removes the oldest records beyond this limit in the same database
  transaction. The newest record remains.
- Keep generation metadata only. PDF bytes are returned to the requester and
  are not persisted. Store a SHA-256 digest and byte length for audit and
  duplicate-generation comparison.
- Each request retains at most 300 asset references. The serialized asset
  manifest is limited to 32 KiB per record. A history response returns at most
  20 records.
- Reject generated PDFs larger than 10 MiB before recording or returning them.
- Keep mandatory `operations_audit_events` records when bounded print-history
  rows are removed. Print-history cleanup must never prune audit evidence.

## Failure and retry behavior

- A failed preflight or PDF render creates no generation record.
- Generation metadata and its required audit event commit atomically. If either
  insert fails, the transaction rolls back and the PDF is not returned.
- Each successful generation request creates a distinct generation record,
  including repeated requests. There is no print-generation idempotency key;
  clients must treat a lost response followed by a retry as a new generation.
- Physical-print confirmation is idempotent. Only the first confirmation
  inserts its mandatory audit event; retries return the existing confirmation.
- A replacement records the source generation ID and reason, preserves input
  order and repeated asset IDs, and records the exact generated PDF digest.

The 500-record limit bounds the feature history; administrative audit events
remain the durable accountability record after history cleanup.
