---
status: current
last_reviewed: 2026-12-04
---

# Inventory S59 development baseline and forward-only migrations

## Context

The BOSP funding release added S59 to protected main at
`e7eae454b6119b19d74a1add040622fc5edc457b`. Its manual Docker candidate
qualification failed at `incompatible_rollback_image_not_rejected` because the
historical S58 application did not reject the unknown S59 ledger entry. The
release owner has designated S59 as the starting development baseline and
authorized a future retirement policy for pre-S59 rollback targets after a
successful production transition and acceptance.

## Decision

- S59 is the development schema baseline. It is not an accepted production
  baseline or permission to deploy.
- Future database migrations are forward-only. Downgrade migrations are not
  supported.
- Supported applications reject migration-ledger versions that are unknown to
  their manifest or newer than their supported schema head before application
  operations.
- Historical S58 and earlier artifacts are not to be retrofitted or rebuilt
  solely for rollback compatibility. Their retirement as production rollback
  targets takes effect only after a successful production transition and owner
  acceptance.
- Until that transition is accepted, the currently deployed application,
  database, backups, and recovery obligations remain unchanged.
- Normal isolated feature development is gated by source CI and relevant
  synthetic verification. Docker candidate scanning, archive consumption,
  provenance, protected-main attestation, backup/recovery qualification, and
  explicit deployment authorization remain a separate production release
  gate.

## Qualification record

The historical qualification disposition for S59 source
`e7eae454b6119b19d74a1add040622fc5edc457b` remains **FAIL** with
`incompatible_rollback_image_not_rejected` in
[workflow run 47165192411](https://github.com/daoistmadness/operatoros/actions/runs/47165192411).
This policy decision does not retroactively change that result. Production
qualification and acceptance must use the exact future protected-main source
and artifacts selected for release.
