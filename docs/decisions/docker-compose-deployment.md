---
status: current
last_reviewed: 2026-12-21
---

# Docker Compose deployment architecture

## Status

Latest tracked production acceptance record: it attributes acceptance to
2026-11-24 and identifies release `5f158ae7f1b14e4f26641ae0f9e8705a04d03ba6`
with S56 (`20261126_s56`) and protected-main qualification
[run 45779081840](https://github.com/daoistmadness/operatoros/actions/runs/45779081840).
The record states that this release was consumed on OPRSERVER through
`scripts/docker-deploy.sh` after full validation, E2E, Docker Compose rehearsal,
Trivy/SBOM, isolated-consumer, and attestation checks. Git records the release
commit timestamp as `2026-11-26T04:23:34Z`, later than the recorded acceptance
date; both dates are preserved pending owner reconciliation. This is dated
historical evidence, not a re-verification of the currently running release or
schema, and it does not authorize future production mutations. The current
intended source schema is defined by
[`packages/db/src/manifest.ts`](../../packages/db/src/manifest.ts); this record
does not imply production has migrated to it. Docker Engine and Docker Compose are the single
canonical production container deployment architecture for OperatorOS on OPRSERVER.
Production API and Caddy processes run as UID/GID 1001:1000 with Caddy reverse proxy,
Tailscale HTTPS ingress, and persistent LUKS2-backed SQLite storage. Host UID 1000 is
the trusted host administrator and retains existing data ownership; persistent API
data access is granted to named UIDs without changing owners. Podman and Quadlet alternatives
are discontinued. Native Bun is the single canonical development runtime. Ongoing preflight, migration, and acceptance rules live in [the Ubuntu server deployment runbook](../runbooks/ubuntu-server-deployment.md).

## Canonical source files

The reviewed files are `deploy/docker/docker-compose.yml`,
`deploy/docker/Caddyfile`, and `deploy/docker/api.env.example`. Compose is a
parameterized template: the host supplies the application and Caddy image
references, env file, data root, and deployment directories. The `local` profile
keeps Caddy available for loopback and Tailscale Serve. Its host-rendered copy
is therefore not byte-identical to the repository template. A host-side
checksum proves the integrity of that copy, not its provenance from this Git
revision.

The Caddyfile matches the observed host copy. The API env file stays outside
the repository and candidate archive; its mode is `0600`, and its parent
directories are `0700`. The immutable OperatorOS application image is built
from `deploy/docker/Containerfile.api`. It contains the Bun runtime, API,
prebuilt SPA, Excel worker and vendored SheetJS, migrations, OpenAPI document,
and offline administrative CLIs. It contains no persistent database,
attachments, operational backups, or production secrets.

Compose keeps API and Caddy ports on loopback, runs services as numeric
non-root users with read-only root filesystems, drops capabilities, and applies
resource limits. Elysia serves the SPA and API from the same application
container. Caddy's `local` profile forwards all requests to Elysia and does not
mount a separate client archive. The optional `cloudflare` profile runs a
digest-pinned `cloudflared` connector without publishing a host port. It routes
directly to Elysia over an internal Docker network; a separate connector-only
bridge provides outbound access to Cloudflare. Caddy and `cloudflared` use
fixed service IPs, and only those exact direct peer addresses are trusted for
forwarded client IP headers. Local and Tailscale use remains
available with the Tunnel profile disabled. Caddy stays in place because
Tailscale Serve currently forwards HTTPS to its loopback listener. SQLite
remains a host-mounted file-backed database; no database container or schema
migration is introduced.

The production API and Caddy use numeric UID/GID `1001:1000`; the optional
`cloudflared` profile retains its separate `1000:1000` identity. Existing
persistent ownership is not changed. API data directories use mode `02770` and
durable files use `0660` as the POSIX ACL mask: named UID 1000 and UID 1001
entries provide their approved access, while the owning-group ACL entry and
other access remain denied. Existing UID 1000-owned Caddy entries retain owner
access and grant UID 1001 the named access Caddy requires; group and other
remain denied. New Caddy state stays owner-only to UID 1001. UID 1000 is trusted
with host-level administrative access, including Caddy TLS private keys;
container identity is not a confidentiality boundary against that administrator.
Do not grant API-data ACLs or GID-based access to Caddy keys. Temporary
plaintext, scratch, and secret files retain `0700`/`0600`.
Deployment checks must fail closed on unexpected ACL entries, ownership, modes,
or mounts.

Cloudflare Tunnel is an optional egress connection, not an application
dependency. No Cloudflare account resources, Access policies, Workers, R2, D1,
or paid add-ons are provisioned by this repository. The Cloudflare image is
pulled by its pinned digest only when the `cloudflare` profile is enabled, so an
offline local deployment does not need the image or Internet access. A real
Tunnel token stays in a host-managed `0600` file and is never stored in Compose
environment values. Cloudflare documents Tunnel availability on all plans and
that a paid Access plan is not required to publish an application through a
Tunnel ([Tunnel](https://developers.cloudflare.com/tunnel/), [published applications](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/)).

The optional Tunnel source change does not enable Tunnel or constitute a
production deployment or acceptance. Deployment still requires qualification
of an exact protected-main candidate and separate owner authorization.

## Candidate qualification

Manual Docker-only CI qualification runs on a GitHub-hosted runner after full
release validation and E2E checks. A feature-ref run builds the API from a clean
committed source archive, checks Bun and embedded `bun:sqlite`, and builds the
candidate Caddy image from the pinned Docker Official Image for Caddy
2.11.9-alpine with fixed Alpine BusyBox and OpenSSL packages. It starts Compose
with a synthetic database and distinct random API secrets, checks health/readiness,
SPA routes, missing-asset and dotfile responses, starts the optional Tunnel
profile with a synthetic connector process, verifies the private origin network
and absence of host port bindings. It validates the prior-main API image against
the synthetic database, then invokes the canonical rollback script in a clean
synthetic deployment root. The rehearsal rejects an older schema before moving
the release pointer, interrupts rollback after its pointer update, verifies the
deployment lock is released, and reruns rollback to restore API readiness. It
checks that an audit marker and attachment survive and records recovery time.
Read-only database status checks confirm the synthetic SQLite file remains
valid before and after each image. Startup failure reports contain container
state, health probe exit codes, and allowlisted log categories; raw container
logs are not retained. Cleanup removes only the qualification's Compose
projects, image tags, and private runner-temporary root without removing
Docker volumes or using broad Docker cleanup.

The feature-ref run retains only its sanitized report and receives no
attestation permissions. After the change is merged, the same selector on
protected `main` repeats the rehearsal. Once full release validation and E2E
succeed, a separate job checks the archive SHA-256, embedded source SHA, and
Bun 1.4.5/SQLite 3.54.1 versions, then attests and retains the Docker-loadable
archive. The archive contains the application and Caddy images, Compose files,
and env examples. The optional digest-pinned `cloudflared` image is fetched only
when its profile is enabled and is not required for offline/local startup. The
archive contains no separate client tarball, populated API env file, secrets,
or database. It does not publish to GHCR and can be loaded without an image
registry. Each artifact qualifies only its exact source SHA and synthetic
runner environment.

The pre-single-image Docker candidate evidence for PR #399 is retained in the
[release-bundle runbook](../runbooks/release-bundles.md#historical-qualification-record-pre-single-image-pipeline).

The qualification details in the linked runbook are historical evidence for
their recorded source SHA. The current workflow and its required candidate evidence
are defined by [CI](../../.github/workflows/ci.yml) and the
[release-bundle runbook](../runbooks/release-bundles.md). A candidate qualifies
only its exact source SHA and synthetic runner environment. It does not
establish current target-host state or authorize deployment.

## Operational boundary

Docker Compose acceptance was recorded in the status above. The older
pre-acceptance checklist and candidate rehearsal are not current operational
instructions. The [Ubuntu server deployment runbook](../runbooks/ubuntu-server-deployment.md)
is the single authority for exact artifact verification, host preflight,
backup and migration prerequisites, deployment, rollback, and production GO.
Each release still requires its own applicable authorization and exact
candidate qualification. This decision does not assert current host or
production state.
