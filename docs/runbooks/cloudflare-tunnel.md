---
status: current
last_reviewed: 2026-11-30
---

# Optional Cloudflare Tunnel ingress

Cloudflare Tunnel is an optional ingress path for the Docker Compose
deployment. The API and its SQLite data remain on the host; Cloudflare Tunnel
does not replace local, LAN, or Tailscale access, OperatorOS authentication, or
the local encrypted `OPOSFULLBACK v1` backup workflow. This runbook describes
the repository configuration and does not provision or change Cloudflare
account resources.

The `cloudflared` connector uses outbound connections and does not publish an
origin port on the host. It reaches Elysia directly on the Compose-only
`operatoros-tunnel-origin` network. That network is marked `internal`; a second
connector-only bridge provides outbound connectivity. The connector image is
digest-pinned and pulled only when its profile is enabled. Cloudflare documents
Tunnel as available on all plans and states that publishing an application
through Tunnel does not require a paid Access plan ([Tunnel overview](https://developers.cloudflare.com/tunnel/),
[published applications](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/)).
No R2, Workers, D1, Durable Objects, or other paid add-ons are used.

## Local and offline operation

Start the application and the existing Caddy ingress without the Tunnel:

```bash
docker compose --profile local --env-file "$COMPOSE_ENV" --file "$COMPOSE_FILE" up --detach
```

This starts the same Elysia container and Caddy loopback ingress used by
Tailscale Serve. The tunnel image and Cloudflare credentials are not required.
If the host has no Internet connection, this profile continues to serve the
local application from its already loaded release images and host-mounted
SQLite data.

To keep local/Tailscale ingress and additionally enable the Tunnel profile:

```bash
docker compose --profile local --profile cloudflare --env-file "$COMPOSE_ENV" --file "$COMPOSE_FILE" up --detach
```

The canonical `scripts/docker-deploy.sh` keeps the `local` profile enabled by
default. Cloudflare ingress is separately opt-in and routes directly to
`http://operatoros-api:8090`; it does not pass through Caddy. To stop only the
connector while retaining local ingress:

```bash
docker compose --profile cloudflare --env-file "$COMPOSE_ENV" --file "$COMPOSE_FILE" stop operatoros-cloudflared
```

When the Tunnel or Internet is unavailable, the connector retries in its own
container; the API, Caddy, host database, and Tailscale Serve path remain
independent.

## Token and origin configuration

Create a remotely managed Tunnel and configure its public hostname route to
`http://operatoros-api:8090`. Cloudflare account configuration is performed by
the service owner; this repository does not call Cloudflare APIs. If using
Cloudflare Access, configure its policy as an optional perimeter. OperatorOS
Argon2id passwords, server-side sessions, RBAC, and exact-origin CSRF checks
remain authoritative.

Store the remotely managed Tunnel token in a host file owned by UID/GID
`1000:1000`, with mode `0600`, outside the repository and release archive. The
default path is `/var/lib/operatoros/deploy/cloudflared.token`; set
`OPERATOROS_CLOUDFLARED_TOKEN_FILE` in the Compose environment file to use a
different absolute path. The token is mounted read-only and passed to
`cloudflared` by file path rather than environment value or command-line token.
Never place the token in Compose files, `api.env`, shell history, or logs.

Set `OPERATOROS_ALLOWED_ORIGIN` to the exact public browser origin and set
`COOKIE_SECURE=true` in the host API environment file for HTTPS. Keep
`ALLOWED_ORIGINS` exact and do not use wildcards. Cloudflare Access does not
replace these checks. `/api/*` and negotiated SPA HTML responses remain
`private, no-store`; hashed assets retain immutable caching. Do not
add a Cloudflare cache rule that overrides those response headers.

The default Compose proxy networks are `172.30.240.0/24` for Caddy and
`172.30.241.0/24` for the private Tunnel origin. Compose assigns Caddy
`172.30.240.2`, the API `172.30.240.3` and `172.30.241.3`, and `cloudflared`
`172.30.241.2`. The API env example trusts only the two exact proxy addresses:
`172.30.240.2,172.30.241.2`. This keeps trust limited to the direct peers and
keeps the environment compatible with the previous application image during
rollback. The API still accepts configured IPv4/IPv6 CIDRs, but the Compose
deployment uses exact service IPs.

Choose non-overlapping private ranges if the defaults conflict with networks
already configured on the Docker host. If either subnet or a service address
changes, update the corresponding `OPERATOROS_*_IP` values in the Compose
environment and the exact `TRUSTED_PROXY_ADDRESSES` list in the host API env
file together. Keep the Tunnel origin network limited to the API and
`cloudflared` service. The API accepts `CF-Connecting-IP` only when the direct
socket peer matches a configured trusted address. Caddy strips
client-supplied `CF-Connecting-IP` before forwarding local and Tailscale
traffic; it continues to set the normal forwarded-client chain. Invalid
forwarded addresses are ignored.

## Upload and download behavior

UPP workbook and student IOM file limits remain 25 MiB in the application.
Multipart framing is allowed around that file-size cap; the actual uploaded
file remains bounded by the existing API limit. Cloudflare's current Free plan
upload limit is 100 MB, above the OperatorOS limit ([Cloudflare upload limits](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/#customization-options-and-limits)).
Keep the origin and any Cloudflare rules from imposing a smaller body limit.
Downloads continue directly from the API with private no-store headers.

## Verification boundary

The Docker candidate qualification runs local Compose with the `local` profile
and uses a synthetic connector process to verify that the `cloudflare` profile
starts, shares the internal origin network with the API, and publishes no host
ports. It does not use a real Tunnel token or create a public hostname. A live
Cloudflare control-plane connection requires a service-owner-managed Tunnel
token and is outside local synthetic qualification.
