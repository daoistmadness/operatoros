## Summary

Describe the user-visible change.

## Change implementation

- [ ] Acceptance criteria satisfied
- [ ] Change scope is controlled
- [ ] Regression tests added or updated
- [ ] Documentation and contracts updated

## Quality assurance

- [ ] Lint and type checks passed
- [ ] Unit and integration tests passed
- [ ] E2E and business regression tests passed
- [ ] Production build passed
- [ ] Security policy passed
- [ ] Applicable Docker qualification passed

## Release qualification (post-merge or when applicable)

- [ ] Exact source revision verified
- [ ] Artifact and provenance verified
- [ ] Migration and recovery compatibility verified
- [ ] Independent consumer qualification passed

## Production deployment (post-merge or when applicable)

- [ ] Production authorization obtained
- [ ] Backup and host preflight verified
- [ ] Exact release activated and healthy
- [ ] Deployment evidence recorded

## Evidence and applicability

For every checked item, provide the supporting evidence reference (such as a CI
run URL, commit SHA, test report, artifact digest, attestation, or deployment
record) next to the item or in a linked evidence record. Keep inapplicable items
unchecked and explain why they do not apply. N/A does not mean PASS. Release and
deployment evidence is post-merge or when applicable; it is not required to
merge an ordinary PR. This template does not authorize deployment.

## Changelog and canonical documentation

For every PR, add one user-facing `CHANGELOG.md` bullet under `[Unreleased]`
and add the PR number after GitHub assigns it, unless the repository's
`skip-changelog` policy applies. Update canonical documentation when behavior,
configuration, API, or setup changes.

## Unrelated findings

Record unrelated bugs briefly and link their separate tracking issue. Keep their
fixes out of this change; follow G09 and G16 in `AGENTS.md`.
