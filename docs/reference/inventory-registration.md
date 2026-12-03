---
status: current
last_reviewed: 2026-12-03
---

# Inventory registration contract

## Retry keys

`POST /api/inventory/assets` and `POST /api/inventory/assets/batch` accept an
optional `Idempotency-Key` header. Keys are scoped to the authenticated actor
and operation. The same validated request replays its original response for 24
hours; a different request with that key returns `409`. Object-key order does
not change request identity. After 24 hours, the key may be reused for a new
registration.

Receipts created before canonical hashing remain replayable for the rest of
their original 24-hour window when the retry has the same validated property
order used to create that receipt. New receipts use canonical hashing and
replay regardless of object-key order.

Expired receipts are purged at startup and hourly; an expired key is also
removed when it is reused. The normal cap is 512 active receipts per database,
and each new persisted response is limited to 64 KiB (at most 32 MiB of
response JSON for new receipts). A new keyed registration returns `503` when
the receipt cap is full; callers can retry after existing receipts expire.
Existing receipts created before these limits are preserved through their
original retry window, so the table may temporarily exceed the cap until they
expire; no new receipts are added while the cap is full. An oversized keyed
registration returns `413` and rolls back asset writes, sequence changes,
audit event, and receipt together. Requests without the header keep their
existing response-size behavior. Authorization is checked on every request,
including replays.

Inventory XLSX import receipts use the existing audit-backed import flow and
remain independent of these registration retry keys.
