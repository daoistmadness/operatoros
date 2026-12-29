#!/usr/bin/env bash
# OperatorOS Canonical Docker Compose Deployment and Rollback
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

usage() {
  cat <<'EOF'
Usage:
  scripts/docker-deploy.sh verify <candidate-archive.tar> <source-sha>
  scripts/docker-deploy.sh migrate <candidate-archive.tar> <source-sha> <target-schema> [deploy-dir]
  scripts/docker-deploy.sh deploy <candidate-archive.tar> <source-sha> [deploy-dir]
  scripts/docker-deploy.sh recover <candidate-archive.tar> <source-sha> [deploy-dir]
  scripts/docker-deploy.sh rollback [deploy-dir]
  scripts/docker-deploy.sh status [deploy-dir]

Environment:
  DOCKER_COMPOSE_COMMAND  Command to run docker compose (default: "docker compose")
  DOCKER_COMMAND          Docker CLI binary (default: "docker")
  OPERATOROS_DEPLOY_DIR   Required absolute deployment root; no legacy default
  OPERATOROS_DATA_DIR     Required absolute data root; no legacy default
  OPERATOROS_API_ENV_FILE Host-managed API env file (default: "<deploy-dir>/api.env" or compose env_file)

When the deployment script runs Compose, it passes the deploy-root .env for
persistent settings such as OPERATOROS_ALLOWED_ORIGIN; process values take precedence.

Mutating commands require both roots. The read-only status command also requires
both roots to resolve the Compose configuration, but does not create directories
or acquire the deployment lock. The verify command does not use storage roots.
EOF
  exit 1
}

DOCKER_CMD="${DOCKER_COMPOSE_COMMAND:-docker compose}"
DOCKER_BIN="${DOCKER_COMMAND:-docker}"
DOCKER_USE_SUDO=""

validate_storage_roots() {
  local deploy_dir="$1"
  local data_dir="$2"
  local canonical_roots

  if ! canonical_roots="$(python3 - "$deploy_dir" "$data_dir" <<'PY'
import os
from pathlib import Path
import stat
import sys

def canonical_root(name, raw):
    if not raw:
        raise ValueError(f"{name} is required")
    if any(character in raw for character in "\r\n\t"):
        raise ValueError(f"{name} contains an unsupported control character")
    path = Path(raw)
    if not path.is_absolute() or ".." in path.parts:
        raise ValueError(f"{name} must be an absolute path without parent traversal")
    canonical = Path(os.path.realpath(raw))
    if Path(os.path.normpath(raw)) != canonical:
        raise ValueError(f"{name} must be canonical and must not traverse symlinks")
    if canonical == Path("/"):
        raise ValueError(f"{name} must not be the filesystem root")
    legacy_root = Path("/mnt/podman-data")
    if canonical == legacy_root or legacy_root in canonical.parents:
        raise ValueError(f"{name} must not use the legacy quarantine root")

    current = canonical
    while True:
        try:
            mode = current.lstat().st_mode
        except FileNotFoundError:
            pass
        except OSError:
            raise ValueError(f"{name} cannot be inspected safely") from None
        else:
            if not stat.S_ISDIR(mode):
                raise ValueError(f"{name} and its existing parents must be directories")
        if current == current.parent:
            break
        current = current.parent
    return canonical

try:
    deploy = canonical_root("OPERATOROS_DEPLOY_DIR", sys.argv[1])
    data = canonical_root("OPERATOROS_DATA_DIR", sys.argv[2])
    if deploy == data or deploy in data.parents or data in deploy.parents:
        raise ValueError("OPERATOROS_DEPLOY_DIR and OPERATOROS_DATA_DIR must not overlap")
except ValueError as error:
    raise SystemExit(f"Error: {error}")

print(f"{deploy}\t{data}")
PY
)"; then
    return 1
  fi

  local canonical_deploy_dir canonical_data_dir
  IFS=$'\t' read -r canonical_deploy_dir canonical_data_dir <<< "$canonical_roots"
  if [[ -z "$canonical_deploy_dir" || -z "$canonical_data_dir" ]]; then
    printf 'Error: Deployment and data roots could not be resolved safely.\n' >&2
    return 1
  fi
  export OPERATOROS_DEPLOY_DIR="$canonical_deploy_dir"
  export OPERATOROS_DATA_DIR="$canonical_data_dir"
}

init_docker_runner() {
  if [[ -n "$DOCKER_USE_SUDO" ]]; then
    return 0
  fi
  if [[ -n "${DOCKER_COMMAND:-}" ]]; then
    DOCKER_USE_SUDO="0"
    return 0
  fi
  if "$DOCKER_BIN" info >/dev/null 2>&1; then
    DOCKER_USE_SUDO="0"
  elif command -v sudo >/dev/null 2>&1 && sudo -n "$DOCKER_BIN" info >/dev/null 2>&1; then
    DOCKER_USE_SUDO="1"
  else
    printf 'Error: Docker daemon is not accessible via %s or sudo -n %s\n' "$DOCKER_BIN" "$DOCKER_BIN" >&2
    return 1
  fi
}

run_docker() {
  init_docker_runner
  if [[ "$DOCKER_USE_SUDO" == "1" ]]; then
    sudo -n "$DOCKER_BIN" "$@"
  else
    "$DOCKER_BIN" "$@"
  fi
}

run_compose() {
  local compose_env_args=()
  local deploy_env_file="${OPERATOROS_DEPLOY_DIR:-}/.env"
  if [[ -n "${OPERATOROS_DEPLOY_DIR:-}" && -f "$deploy_env_file" ]]; then
    compose_env_args=(--env-file "$deploy_env_file")
  fi
  if [[ -n "${DOCKER_COMPOSE_COMMAND:-}" ]]; then
    $DOCKER_CMD "${compose_env_args[@]}" "$@"
    return $?
  fi
  init_docker_runner
  if [[ "$DOCKER_USE_SUDO" == "1" ]]; then
    sudo -n --preserve-env=OPERATOROS_API_IMAGE,OPERATOROS_CADDY_IMAGE,OPERATOROS_DEPLOY_DIR,OPERATOROS_DATA_DIR,OPERATOROS_API_ENV_FILE,OPERATOROS_WEB_ROOT,OPERATOROS_CADDYFILE,OPERATOROS_HTTP_PORT,OPERATOROS_API_PORT,OPERATOROS_ALLOWED_ORIGIN,COMPOSE_PROFILES \
      $DOCKER_CMD "${compose_env_args[@]}" "$@"
  else
    $DOCKER_CMD "${compose_env_args[@]}" "$@"
  fi
}

acquire_lock() {
  local deploy_dir="$1"
  if [[ "${OPERATOROS_DEPLOY_LOCK_HELD:-0}" == "1" ]]; then
    return 0
  fi
  mkdir -p "$deploy_dir" || sudo -n mkdir -p "$deploy_dir"
  local lock_file="$deploy_dir/.deploy.lock"
  if [[ -L "$lock_file" ]]; then
    printf 'Error: Deployment lock path must not be a symlink: %s\n' "$lock_file" >&2
    return 1
  fi
  (umask 077 && touch "$lock_file") || sudo -n touch "$lock_file"
  chmod 0600 "$lock_file" 2>/dev/null || sudo -n chmod 0600 "$lock_file" 2>/dev/null || true
  exec 200>"$lock_file"
  if ! flock -n 200; then
    printf 'Error: Concurrent deployment or rollback in progress (lock held on %s)\n' "$lock_file" >&2
    return 1
  fi
  export OPERATOROS_DEPLOY_LOCK_HELD=1
}

assert_no_maintenance_lock() {
  local deploy_dir="$1"
  local maint_file="$deploy_dir/.maintenance_lock"
  if [[ -e "$maint_file" || -L "$maint_file" ]]; then
    printf 'Error: Maintenance lock is active at %s; resolve interrupted maintenance before proceeding.\n' "$maint_file" >&2
    return 1
  fi
}

enter_maintenance_mode() {
  local deploy_dir="$1"
  local sha="$2"
  local target_schema="$3"
  if [[ "${OPERATOROS_DEPLOY_LOCK_HELD:-0}" != "1" ]]; then
    printf 'Error: Maintenance mode requires active deployment lock.\n' >&2
    return 1
  fi
  local maint_file="$deploy_dir/.maintenance_lock"
  if [[ -L "$maint_file" ]]; then
    printf 'Error: Maintenance lock path must not be a symlink: %s\n' "$maint_file" >&2
    return 1
  fi
  if [[ -e "$maint_file" ]]; then
    printf 'Error: Existing maintenance lock found at %s; previous maintenance did not complete cleanly.\n' "$maint_file" >&2
    return 1
  fi
  (
    umask 077
    printf 'pid=%s\nsha=%s\ntarget_schema=%s\nstarted_at=%s\n' "$$" "$sha" "$target_schema" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$maint_file"
  ) || {
    printf 'Error: Failed to establish maintenance lock at %s\n' "$maint_file" >&2
    return 1
  }
  chmod 0600 "$maint_file"
}

exit_maintenance_mode() {
  local deploy_dir="$1"
  local maint_file="$deploy_dir/.maintenance_lock"
  rm -f "$maint_file"
}

resolve_compose_file() {
  local deploy_dir="$1"
  local release_dir="${2:-}"
  local fallback_compose="${OPERATOROS_COMPOSE_FALLBACK_FILE:-/home/mikhailryu/docker/operatoros/docker-compose.yml}"
  if [[ -n "$release_dir" && -f "$release_dir/deploy/docker/docker-compose.yml" ]]; then
    printf '%s\n' "$release_dir/deploy/docker/docker-compose.yml"
  elif [[ -d "$deploy_dir/current" && -f "$deploy_dir/current/deploy/docker/docker-compose.yml" ]]; then
    printf '%s\n' "$deploy_dir/current/deploy/docker/docker-compose.yml"
  elif [[ -f "$deploy_dir/docker-compose.yml" ]]; then
    printf '%s\n' "$deploy_dir/docker-compose.yml"
  elif [[ -f "$fallback_compose" ]]; then
    printf '%s\n' "$fallback_compose"
  else
    return 1
  fi
}

resolve_api_env_file() {
  local compose_file="$1"
  local deploy_dir="$2"
  local candidate="${OPERATOROS_API_ENV_FILE:-}"
  if [[ -z "$candidate" ]]; then
    candidate="$(python3 - "$compose_file" "$deploy_dir" <<'PY'
import pathlib, re, sys
compose_path = pathlib.Path(sys.argv[1])
deploy_dir = pathlib.Path(sys.argv[2])
text = compose_path.read_text(encoding="utf-8")
m = re.search(r"env_file:\s*\n\s*-\s*([^\s#]+)", text)
if m:
    val = m.group(1).strip().strip("'\"")
    if not val.startswith("${"):
        print(val)
        raise SystemExit(0)
default_env = deploy_dir / "api.env"
if default_env.is_file():
    print(default_env)
PY
)" || return 1
  fi
  if [[ -z "$candidate" ]]; then
    printf 'Error: Could not resolve authoritative API env file (set OPERATOROS_API_ENV_FILE or provide %s/api.env)\n' "$deploy_dir" >&2
    return 1
  fi
  python3 - "$candidate" <<'PY' || return 1
import pathlib, stat, sys
p = pathlib.Path(sys.argv[1])
if p.is_symlink():
    raise SystemExit(f"Error: API env file must not be a symlink: {p}")
if not p.is_file():
    raise SystemExit(f"Error: Authoritative API env file not found: {p}")
mode = stat.S_IMODE(p.stat().st_mode)
if mode & 0o077:
    raise SystemExit(f"Error: API env file permissions too permissive ({oct(mode)}): {p} (expected 0600)")
parsed = {}
for raw in p.read_text(encoding="utf-8").splitlines():
    line = raw.strip()
    if not line or line.startswith("#") or "=" not in line:
        continue
    k, v = line.split("=", 1)
    parsed[k.strip()] = v.strip()
for req in ("BACKUP_ENCRYPTION_KEY", "BACKUP_ENCRYPTION_KEY_ID", "AUTH_COOKIE_SECRET"):
    if not parsed.get(req):
        raise SystemExit(f"Error: Mandatory secret {req} missing in API env file {p}")
PY
  printf '%s\n' "$candidate"
}

export_compose_env() {
  local compose_file="$1"
  local deploy_dir="$2"
  local data_dir="$3"
  local api_image="${4:-}"
  local caddy_image="${5:-}"
  local api_env_file="${6:-}"

  if [[ -z "$api_image" || -z "$caddy_image" ]]; then
    local release_dir
    release_dir="$(dirname "$(dirname "$(dirname "$compose_file")")")"
    if [[ -f "$release_dir/manifest.json" ]]; then
      local release_images
      release_images="$(python3 - "$release_dir/manifest.json" <<'PY'
import json, pathlib, sys
manifest = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
print(manifest.get("api_image", {}).get("reference", ""))
print(manifest.get("caddy_image", {}).get("reference", ""))
PY
)"
      [[ -n "$api_image" ]] || api_image="$(printf '%s\n' "$release_images" | sed -n '1p')"
      [[ -n "$caddy_image" ]] || caddy_image="$(printf '%s\n' "$release_images" | sed -n '2p')"
    fi
  fi

  if [[ -n "$api_image" ]]; then
    export OPERATOROS_API_IMAGE="$api_image"
  fi
  if [[ -n "$caddy_image" ]]; then
    export OPERATOROS_CADDY_IMAGE="$caddy_image"
  fi
  export OPERATOROS_DEPLOY_DIR="$deploy_dir"
  export OPERATOROS_DATA_DIR="$data_dir"
  if [[ -n "$api_env_file" ]]; then
    export OPERATOROS_API_ENV_FILE="$api_env_file"
  fi
  if [[ -z "${OPERATOROS_WEB_ROOT:-}" ]] && grep -q 'OPERATOROS_WEB_ROOT' "$compose_file"; then
    local default_web_root
    default_web_root="$(dirname "$deploy_dir")/web/current/client"
    if [[ -d "$default_web_root" ]]; then
      export OPERATOROS_WEB_ROOT="$default_web_root"
    else
      export OPERATOROS_WEB_ROOT="$deploy_dir/current/client"
    fi
  fi
  case ",${COMPOSE_PROFILES:-}," in
    *,local,*) ;;
    *) export COMPOSE_PROFILES="local${COMPOSE_PROFILES:+,$COMPOSE_PROFILES}" ;;
  esac
  local compose_dir
  compose_dir="$(dirname "$compose_file")"
  if [[ -f "$compose_dir/Caddyfile" ]]; then
    export OPERATOROS_CADDYFILE="$compose_dir/Caddyfile"
  elif [[ -z "${OPERATOROS_CADDYFILE:-}" && -f "$deploy_dir/Caddyfile" ]]; then
    export OPERATOROS_CADDYFILE="$deploy_dir/Caddyfile"
  elif [[ -z "${OPERATOROS_CADDYFILE:-}" ]]; then
    export OPERATOROS_CADDYFILE="$ROOT_DIR/deploy/docker/Caddyfile"
  fi
}

validate_compose_config() {
  local compose_file="$1"
  local expected_identity="${2:-1001:1000}"
  local rollback_compatibility="${3:-false}"
  if ! run_compose -p operatoros -f "$compose_file" config --quiet; then
    printf 'Error: Compose configuration validation failed for %s\n' "$compose_file" >&2
    return 1
  fi
  if ! grep -q "operatoros-api" "$compose_file"; then
    printf 'Error: Compose file %s does not define operatoros-api service\n' "$compose_file" >&2
    return 1
  fi
  local effective_config
  if ! effective_config="$(run_compose -p operatoros -f "$compose_file" --profile local config --format json)"; then
    printf 'Error: Could not render effective production Compose configuration for %s\n' "$compose_file" >&2
    return 1
  fi
  if ! python3 /dev/fd/3 "$OPERATOROS_DATA_DIR" "$OPERATOROS_DEPLOY_DIR" "$expected_identity" 3<<'PY' <<<"$effective_config"
import json, os, pathlib, sys

try:
    config = json.load(sys.stdin)
    services = config["services"]
    data_dir = pathlib.Path(sys.argv[1]).resolve()
    deploy_dir = pathlib.Path(sys.argv[2]).resolve()
    expected_identity = sys.argv[3]
    if any(services[name].get("user") != expected_identity for name in ("operatoros-api", "operatoros-caddy")):
        raise ValueError

    expected = {
        "operatoros-api": {"/var/lib/operatoros/data": data_dir},
        "operatoros-caddy": {"/data": deploy_dir / "caddy-data", "/config": deploy_dir / "caddy-config"},
    }
    for name, destinations in expected.items():
        volumes = services[name].get("volumes", [])
        binds = {item.get("target"): item for item in volumes if item.get("type") == "bind"}
        wanted_targets = set(destinations) | ({"/etc/caddy/Caddyfile"} if name == "operatoros-caddy" else set())
        if len(binds) != len(volumes) or set(binds) != wanted_targets:
            raise ValueError
        for target, source in destinations.items():
            if (
                pathlib.Path(binds[target].get("source", "")).resolve() != source.resolve()
                or binds[target].get("read_only", False) is True
            ):
                raise ValueError
        if name == "operatoros-caddy":
            caddyfile_mount = binds["/etc/caddy/Caddyfile"]
            caddyfile_source = pathlib.Path(caddyfile_mount.get("source", "")).resolve()
            expected_caddyfile = pathlib.Path(os.environ["OPERATOROS_CADDYFILE"]).resolve()
            if caddyfile_mount.get("read_only") is not True or caddyfile_source != expected_caddyfile:
                raise ValueError
except (KeyError, TypeError, ValueError, json.JSONDecodeError, OSError):
    raise SystemExit("Error: Effective Compose identity or persistent mounts do not match the approved CP06 contract.")
PY
  then
    return 1
  fi
  validate_runtime_storage_access "$OPERATOROS_DATA_DIR" "$OPERATOROS_DEPLOY_DIR" "$expected_identity" "$rollback_compatibility"
}

validate_runtime_storage_access() {
  python3 /dev/fd/3 "$1" "$2" "${3:-1001:1000}" "${4:-false}" 3<<'PY'
import errno, grp, os, pathlib, pwd, socket, stat, struct, sys

data_root = pathlib.Path(sys.argv[1]).resolve()
deploy_root = pathlib.Path(sys.argv[2]).resolve()
runtime_identity = sys.argv[3]
rollback_compatibility = sys.argv[4] == "true"
shared_gid = 1000
allowed_owners = {0, 1000, 1001}
ACL_ACCESS = "system.posix_acl_access"
ACL_DEFAULT = "system.posix_acl_default"
ACL_TAGS = {0x01, 0x02, 0x04, 0x08, 0x10, 0x20}
ACL_UNDEFINED_ID = 0xFFFFFFFF

def fail(path, reason):
    raise SystemExit(f"Error: Production storage preflight rejected {path}: {reason}")

def inspect(path, owners=allowed_owners):
    try:
        metadata = path.lstat()
    except OSError:
        fail(path, "path is missing or cannot be inspected")
    if stat.S_ISLNK(metadata.st_mode):
        fail(path, "symlink is not allowed")
    if metadata.st_uid not in owners or metadata.st_gid != shared_gid:
        fail(path, "owner or group differs from the approved identity contract")
    return metadata, stat.S_IMODE(metadata.st_mode)

def read_acl(path, attribute, *, required):
    try:
        raw = os.getxattr(path, attribute, follow_symlinks=False)
    except OSError as error:
        if not required and error.errno in (errno.ENODATA, errno.ENOTSUP, errno.EOPNOTSUPP):
            return None
        fail(path, f"required {attribute} could not be verified")
    if len(raw) < 4 or (len(raw) - 4) % 8 or struct.unpack_from("<I", raw)[0] != 2:
        fail(path, f"{attribute} is malformed or unsupported")
    entries = {}
    for offset in range(4, len(raw), 8):
        tag, permissions, identifier = struct.unpack_from("<HHI", raw, offset)
        if tag not in ACL_TAGS or permissions > 7:
            fail(path, f"{attribute} contains an unsupported entry")
        if tag in (0x01, 0x04, 0x10, 0x20):
            identifier = ACL_UNDEFINED_ID
        key = (tag, identifier)
        if key in entries:
            fail(path, f"{attribute} contains duplicate entries")
        entries[key] = permissions
    required_base = {(0x01, ACL_UNDEFINED_ID), (0x04, ACL_UNDEFINED_ID), (0x20, ACL_UNDEFINED_ID)}
    if not required_base.issubset(entries):
        fail(path, f"{attribute} is missing required base entries")
    return entries

def require_acl(path, *, owner_permissions, named_users, mask, default=False, inherited_file_execute=False):
    attribute = ACL_DEFAULT if default else ACL_ACCESS
    entries = read_acl(path, attribute, required=True)
    expected = {
        (0x01, ACL_UNDEFINED_ID): owner_permissions,
        (0x04, ACL_UNDEFINED_ID): 0,
        (0x10, ACL_UNDEFINED_ID): mask,
        (0x20, ACL_UNDEFINED_ID): 0,
    }
    named_keys = {(0x02, uid) for uid in named_users}
    expected_keys = set(expected) | named_keys
    if set(entries) != expected_keys or any(entries[key] != value for key, value in expected.items()):
        fail(path, f"{attribute} does not match the least-privilege UID access policy")
    raw_named = {uid: entries[(0x02, uid)] for uid in named_users}
    permitted_raw = {
        uid: {permissions, permissions | 1} if inherited_file_execute else {permissions}
        for uid, permissions in named_users.items()
    }
    if any(raw_named[uid] not in permitted for uid, permitted in permitted_raw.items()):
        fail(path, f"{attribute} contains permissions outside the approved UID access policy")
    effective_named = {
        uid: entries[(0x02, uid)] & entries[(0x10, ACL_UNDEFINED_ID)]
        for uid in named_users
    }
    if effective_named != named_users:
        fail(path, f"{attribute} does not match the least-privilege UID access policy")

def require_no_acl(path, attribute):
    entries = read_acl(path, attribute, required=False)
    if entries is not None:
        fail(path, f"unexpected {attribute} is outside the approved access policy")

def verify_tree(root, kind):
    canonical_roots = (
        root == pathlib.Path("/var/lib/operatoros/data")
        or root == pathlib.Path("/var/lib/operatoros/deploy/caddy-data")
        or root == pathlib.Path("/var/lib/operatoros/deploy/caddy-config")
    )
    metadata, mode = inspect(root, owners={1000} if canonical_roots else {1000, 1001})
    if not stat.S_ISDIR(metadata.st_mode):
        fail(root, "mount root must be a directory")
    stack = [(root, False, True)]
    while stack:
        path, private, is_root = stack.pop()
        relative = path.relative_to(root)
        if kind == "api" and relative.parts and relative.parts[0] == ".snapshots":
            private = True
        if kind == "api" and relative.parts and any(
            part.startswith(".operatoros-") and part != ".operatoros-backup-cli.lock"
            for part in relative.parts
        ):
            fail(path, "interrupted private operation scratch must be handled before deployment")
        entry, mode = inspect(path)
        if entry.st_gid != shared_gid or entry.st_uid not in (1000, 1001):
            fail(path, "existing owner and group identities must remain in the approved set")
        if stat.S_ISDIR(entry.st_mode):
            if private:
                if mode != 0o700 or entry.st_uid != 1000:
                    fail(path, "protected snapshots must remain UID 1000 mode 0700")
                require_no_acl(path, ACL_ACCESS)
                require_no_acl(path, ACL_DEFAULT)
            elif kind == "api":
                if mode != 0o2770:
                    fail(path, f"persistent API directories must use ACL-masked mode 02770 (found {mode:04o})")
                require_acl(
                    path,
                    owner_permissions=7,
                    named_users={1000: 7, 1001: 7},
                    mask=7,
                )
                require_acl(
                    path,
                    owner_permissions=7,
                    named_users={1000: 7, 1001: 7},
                    mask=7,
                    default=True,
                )
            else:
                if rollback_compatibility and runtime_identity == "1000:1000" and entry.st_uid == 1001:
                    if mode != 0o2770:
                        fail(path, "UID 1000 rollback requires named-user access to service-owned Caddy directories")
                    require_acl(path, owner_permissions=7, named_users={1000: 7}, mask=7)
                elif rollback_compatibility and runtime_identity == "1000:1000" and entry.st_uid == 1000:
                    if mode == 0o0700:
                        require_no_acl(path, ACL_ACCESS)
                    elif mode == 0o2770:
                        require_acl(path, owner_permissions=7, named_users={1001: 7}, mask=7)
                    else:
                        fail(path, "UID 1000 rollback requires owner-only or reviewed named-user Caddy directory access")
                elif entry.st_uid == 1000:
                    if mode != 0o2770:
                        fail(path, "owner-1000 Caddy directories require a named UID 1001 access ACL")
                    require_acl(path, owner_permissions=7, named_users={1001: 7}, mask=7)
                else:
                    if mode != 0o0700:
                        fail(path, "new Caddy directories must remain owner-only")
                    require_no_acl(path, ACL_ACCESS)
                require_no_acl(path, ACL_DEFAULT)
            try:
                children = list(path.iterdir())
            except OSError:
                fail(path, "directory cannot be enumerated safely")
            stack.extend((child, private, False) for child in children)
        elif stat.S_ISREG(entry.st_mode):
            if private:
                if mode != 0o600 or entry.st_uid != 1000:
                    fail(path, "protected snapshots must remain UID 1000 mode 0600")
                require_no_acl(path, ACL_ACCESS)
            elif kind == "api":
                if mode != 0o0660:
                    fail(path, "durable API files must use ACL-masked mode 0660")
                require_acl(
                    path,
                    owner_permissions=6,
                    named_users={1000: 6, 1001: 6},
                    mask=6,
                    inherited_file_execute=True,
                )
            elif rollback_compatibility and runtime_identity == "1000:1000" and entry.st_uid == 1001:
                if mode != 0o0660:
                    fail(path, "UID 1000 rollback requires named-user access to service-owned Caddy files")
                require_acl(path, owner_permissions=6, named_users={1000: 6}, mask=6)
            elif rollback_compatibility and runtime_identity == "1000:1000" and entry.st_uid == 1000:
                if mode == 0o0600:
                    require_no_acl(path, ACL_ACCESS)
                elif mode == 0o0660:
                    require_acl(path, owner_permissions=6, named_users={1001: 6}, mask=6)
                else:
                    fail(path, "UID 1000 rollback requires owner-only or reviewed named-user Caddy file access")
            elif entry.st_uid == 1000:
                if mode != 0o0660:
                    fail(path, "owner-1000 Caddy files require a named UID 1001 access ACL")
                require_acl(path, owner_permissions=6, named_users={1001: 6}, mask=6)
            else:
                if mode != 0o0600:
                    fail(path, "new Caddy files must remain owner-only")
                require_no_acl(path, ACL_ACCESS)
            require_no_acl(path, ACL_DEFAULT)
        else:
            fail(path, "only regular files and directories are allowed")

verify_tree(data_root, "api")
verify_tree(deploy_root / "caddy-data", "caddy")
verify_tree(deploy_root / "caddy-config", "caddy")

if data_root == pathlib.Path("/var/lib/operatoros/data") and deploy_root == pathlib.Path("/var/lib/operatoros/deploy"):
    if socket.gethostname().split(".", 1)[0] != "oprserver":
        raise SystemExit("Error: Canonical production storage may only be used on oprserver.")
    try:
        admin = pwd.getpwuid(1000)
        group = grp.getgrgid(shared_gid)
    except KeyError:
        raise SystemExit("Error: Approved UID/GID 1000 host identity is missing.")
    members = {entry.pw_name for entry in pwd.getpwall() if entry.pw_gid == shared_gid} | set(group.gr_mem)
    if admin.pw_name != "mikhailryu" or members != {admin.pw_name}:
        raise SystemExit("Error: GID 1000 has unapproved host account membership.")
PY
}

stop_and_exclude_writers() {
  local compose_file="$1"
  local data_dir="$2"

  local api_containers
  if ! api_containers="$(run_compose -p operatoros -f "$compose_file" ps -q operatoros-api)"; then
    printf 'Error: Could not inspect operatoros-api through Compose (%s)\n' "$compose_file" >&2
    return 1
  fi
  if [[ -n "$api_containers" ]]; then
    printf 'Stopping operatoros-api writer via Compose (%s)...\n' "$compose_file"
    if ! run_compose -p operatoros -f "$compose_file" stop operatoros-api; then
      printf 'Error: Failed to stop operatoros-api via Compose (%s)\n' "$compose_file" >&2
      return 1
    fi
  else
    printf 'No operatoros-api container exists; verifying that no other database writer is running.\n' >&2
  fi

  # Prevent Docker daemon auto-restart of operatoros-api during maintenance
  if run_docker inspect operatoros-api >/dev/null 2>&1; then
    if ! run_docker update --restart=no operatoros-api >/dev/null; then
      printf 'Error: Failed to establish writer restart exclusion (--restart=no) on operatoros-api\n' >&2
      return 1
    fi
    local restart_policy
    restart_policy="$(run_docker inspect --format '{{.HostConfig.RestartPolicy.Name}}' operatoros-api 2>/dev/null || true)"
    if [[ "$restart_policy" != "no" ]]; then
      printf 'Error: Writer restart exclusion check failed (RestartPolicy=%s, expected no)\n' "$restart_policy" >&2
      return 1
    fi
  fi

  verify_no_running_container_writers "$data_dir"
}

verify_no_running_container_writers() {
  local data_dir="$1"
  local resolved_data_dir
  resolved_data_dir="$(python3 -c 'import pathlib, sys; print(pathlib.Path(sys.argv[1]).resolve())' "$data_dir")"

  local running_ids
  running_ids="$(run_docker ps -q 2>/dev/null || true)"
  if [[ -z "$running_ids" ]]; then
    return 0
  fi

  local inspected
  if ! inspected="$(run_docker inspect --format '{{.Name}} {{range .Mounts}}{{.Source}}|{{end}}' $running_ids 2>/dev/null)"; then
    printf 'Error: Unable to inspect running Docker containers to verify writer exclusion\n' >&2
    return 1
  fi

  python3 - "$resolved_data_dir" "$inspected" <<'PY'
import pathlib, sys
data_dir = pathlib.Path(sys.argv[1]).resolve()
for line in sys.argv[2].splitlines():
    line = line.strip()
    if not line:
        continue
    parts = line.split(" ", 1)
    name = parts[0].lstrip("/")
    mounts = parts[1].split("|") if len(parts) > 1 else []
    if name == "operatoros-api":
        raise SystemExit(f"Error: Database writer container still running: {name}")
    for m in mounts:
        m = m.strip()
        if not m:
            continue
        mp = pathlib.Path(m).resolve()
        if mp == data_dir or data_dir in mp.parents or mp in data_dir.parents:
            raise SystemExit(f"Error: Running container {name} mounts data directory {mp}")
PY
}

verify_writer_quiescence() {
  local data_dir="$1"
  local deploy_dir="${2:-}"
  if [[ -n "$deploy_dir" ]]; then
    local maint_file="$deploy_dir/.maintenance_lock"
    if [[ ! -f "$maint_file" || -L "$maint_file" ]]; then
      printf 'Error: Maintenance writer-exclusion lock missing or invalid at %s\n' "$maint_file" >&2
      return 1
    fi
  fi
  verify_no_running_container_writers "$data_dir"
  python3 "$ROOT_DIR/scripts/verify-writer-quiescence.py" "$data_dir" || \
    (command -v sudo >/dev/null 2>&1 && sudo -n python3 "$ROOT_DIR/scripts/verify-writer-quiescence.py" "$data_dir")
}

backup_sqlite_hot() {
  local data_dir="$1"
  local prefix="$2"
  local db_file="$data_dir/operatoros.sqlite"
  if [[ ! -f "$db_file" ]]; then
    return 0
  fi
  # Keep supplemental plaintext snapshots outside data_dir/backups so encrypted backup containment remains strict
  local snapshot_dir="$data_dir/.snapshots"
  if [[ -L "$snapshot_dir" ]]; then
    printf 'Error: Snapshot directory must not be a symlink: %s\n' "$snapshot_dir" >&2
    return 1
  fi
  mkdir -p "$snapshot_dir" || sudo -n mkdir -p "$snapshot_dir"
  chmod 0700 "$snapshot_dir" || sudo -n chmod 0700 "$snapshot_dir"
  python3 -c 'import errno,os,sys; p=sys.argv[1]; [(os.removexattr(p,a,follow_symlinks=False) if a in os.listxattr(p,follow_symlinks=False) else None) for a in ("system.posix_acl_access","system.posix_acl_default")]' "$snapshot_dir" \
    || sudo -n python3 -c 'import errno,os,sys; p=sys.argv[1]; [(os.removexattr(p,a,follow_symlinks=False) if a in os.listxattr(p,follow_symlinks=False) else None) for a in ("system.posix_acl_access","system.posix_acl_default")]' "$snapshot_dir"
  local backup_file="$snapshot_dir/${prefix}_$(date -u +%Y-%m-%dT%H-%M-%SZ).sqlite3"
  printf 'Creating protected SQLite hot snapshot at %s...\n' "$backup_file"
  (
    umask 077
    python3 -c "import sqlite3, sys; s=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro', uri=True); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.close(); s.close()" "$db_file" "$backup_file"
  ) || (
    umask 077
    sudo -n python3 -c "import sqlite3, sys; s=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro', uri=True); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.close(); s.close()" "$db_file" "$backup_file"
  )
  chmod 0600 "$backup_file" || sudo -n chmod 0600 "$backup_file"
  python3 -c 'import os,sys; p=sys.argv[1]; a="system.posix_acl_access"; os.removexattr(p,a,follow_symlinks=False) if a in os.listxattr(p,follow_symlinks=False) else None' "$backup_file" \
    || sudo -n python3 -c 'import os,sys; p=sys.argv[1]; a="system.posix_acl_access"; os.removexattr(p,a,follow_symlinks=False) if a in os.listxattr(p,follow_symlinks=False) else None' "$backup_file"
  printf 'Verifying SQLite snapshot integrity and foreign keys...\n'
  python3 -c "import sqlite3, sys; con=sqlite3.connect(sys.argv[1]); res=con.execute('PRAGMA integrity_check').fetchone()[0]; fk=con.execute('PRAGMA foreign_key_check').fetchall(); con.close(); assert res == 'ok', f'Integrity check failed: {res}'; assert fk == [], f'Foreign key check failed: {fk}'" "$backup_file" \
    || sudo -n python3 -c "import sqlite3, sys; con=sqlite3.connect(sys.argv[1]); res=con.execute('PRAGMA integrity_check').fetchone()[0]; fk=con.execute('PRAGMA foreign_key_check').fetchall(); con.close(); assert res == 'ok', f'Integrity check failed: {res}'; assert fk == [], f'Foreign key check failed: {fk}'" "$backup_file"
}

create_and_verify_encrypted_backup() {
  local api_image="$1"
  local api_env_file="$2"
  local data_dir="$3"
  local deploy_dir="$4"

  printf 'Creating attachment-aware encrypted backup via %s...\n' "$api_image"
  local backup_output
  if ! backup_output="$(run_offline_app_cli "$api_image" "$api_env_file" "$data_dir" rw bun \
      apps/api/src/backup-cli.ts backup)"; then
    printf 'Error: Attachment-aware encrypted backup creation failed.\n' >&2
    return 1
  fi
  printf '%s\n' "$backup_output"

  local backup_filename
  backup_filename="$(printf '%s\n' "$backup_output" | sed -n 's/^Encrypted backup completed: .*\/\(backup_[^/]*\.sqlite3\)$/\1/p' | tail -n 1)"
  if [[ -z "$backup_filename" ]]; then
    printf 'Error: Could not determine encrypted backup filename from backup-cli output.\n' >&2
    return 1
  fi

  if ! validate_runtime_storage_access "$data_dir" "$deploy_dir" "1001:1000" "false"; then
    printf 'Error: Runtime storage ACL policy failed after encrypted backup creation.\n' >&2
    return 1
  fi
  printf 'Verifying independent disposable restore of %s...\n' "$backup_filename"
  local restore_output
  if ! restore_output="$(run_offline_app_cli "$api_image" "$api_env_file" "$data_dir" rw sh \
      -c 'set -eu; d=$(mktemp -d /tmp/operatoros-restore-verify-XXXXXX); chmod 700 "$d"; trap '\''rm -rf "$d"'\'' EXIT; bun apps/api/src/backup-cli.ts restore-disposable "$1" "$d"' \
      -- "$backup_filename")"; then
    printf 'Error: Independent disposable restore verification failed for %s.\n' "$backup_filename" >&2
    return 1
  fi
  printf '%s\n' "$restore_output"
  if ! printf '%s\n' "$restore_output" | grep -q "RESTORED_DISPOSABLE"; then
    printf 'Error: Disposable restore verification did not report RESTORED_DISPOSABLE.\n' >&2
    return 1
  fi
}

run_offline_app_cli() {
  local image="$1"
  local api_env_file="$2"
  local data_dir="$3"
  local data_access="$4"
  shift 4

  local -a extra_env=()
  while [[ "${1:-}" == "--env" ]]; do
    extra_env+=(-e "$2")
    shift 2
  done
  local entrypoint="$1"
  shift

  # Offline maintenance must not share the API's exclusive backup/migration flock.
  run_docker run --rm --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges --user 1000:1000 \
    --env-file "$api_env_file" "${extra_env[@]}" \
    -e OPERATOROS_DATA_DIR=/var/lib/operatoros/data \
    -v "$data_dir:/var/lib/operatoros/data:$data_access" \
    --tmpfs /tmp:rw,nosuid,nodev,noexec,mode=1777,size=64m \
    --entrypoint "$entrypoint" "$image" "$@"
}

sync_compose_images() {
  local compose_file="$1"
  local api_image="$2"
  local caddy_image="$3"
  python3 - "$compose_file" "$api_image" "$caddy_image" <<'PY'
import pathlib, re, sys
path = pathlib.Path(sys.argv[1])
api_img, caddy_img = sys.argv[2], sys.argv[3]
text = path.read_text(encoding="utf-8")
if api_img:
    text = re.sub(r"(image:\s*)localhost/operatoros-api:[^\s]+", rf"\1{api_img}", text)
if caddy_img:
    text = re.sub(r"(image:\s*)localhost/operatoros-caddy:[^\s]+", rf"\1{caddy_img}", text)
path.write_text(text, encoding="utf-8")
PY
}

resolve_target_schema() {
  local target_release="$1"
  local target_schema=""
  if [[ -f "$ROOT_DIR/packages/db/src/manifest.ts" ]]; then
    target_schema="$(python3 -c "import re; from pathlib import Path; print(re.findall(r'\"([^\"]+)\"', re.search(r'SCHEMA_MIGRATIONS\s*=\s*\[(.*?)\]\s*as\s*const', Path('$ROOT_DIR/packages/db/src/manifest.ts').read_text(), re.DOTALL).group(1))[-1])" 2>/dev/null || true)"
  fi
  if [[ -z "$target_schema" ]] && command -v bun >/dev/null 2>&1; then
    target_schema="$(bun "$ROOT_DIR/packages/db/src/schema-version-cli.ts" --format current 2>/dev/null || true)"
  fi
  if [[ -n "$target_schema" ]]; then
    printf '%s\n' "$target_schema" > "$target_release/.schema_version"
  fi
}

verify_health_endpoints() {
  local http_port="${OPERATOROS_HTTP_PORT:-18088}"
  local api_port="${OPERATOROS_API_PORT:-18090}"
  local max_attempts="${OPERATOROS_HEALTHCHECK_ATTEMPTS:-30}"
  local sleep_seconds="${OPERATOROS_HEALTHCHECK_INTERVAL:-2}"

  printf 'Waiting for services to become healthy...\n'
  local healthy=0
  for _ in $(seq 1 "$max_attempts"); do
    if curl -sf --max-time 2 "http://127.0.0.1:${http_port}/health" >/dev/null 2>&1 && \
       curl -sf --max-time 2 "http://127.0.0.1:${http_port}/ready" >/dev/null 2>&1 && \
       curl -sf --max-time 2 "http://127.0.0.1:${api_port}/health" >/dev/null 2>&1; then
      healthy=1
      break
    fi
    sleep "$sleep_seconds"
  done
  [[ "$healthy" -eq 1 ]]
}

activate_release() {
  local archive="$1"
  local sha="$2"
  local deploy_dir="$3"
  local data_dir="$4"
  local compose_file="$5"
  local api_image="$6"
  local caddy_image="$7"
  local explicit_schema="${8:-}"

  local releases_dir="$deploy_dir/releases"
  local target_release="$releases_dir/$sha"
  local current_link="$deploy_dir/current"
  local release_compose="$target_release/deploy/docker/docker-compose.yml"
  local prev_release=""

  mkdir -p "$releases_dir"
  if [[ -L "$current_link" ]]; then
    prev_release="$(readlink -f "$current_link" || true)"
  fi

  printf 'Extracting release to %s...\n' "$target_release"
  rm -rf "$target_release"
  python3 "$ROOT_DIR/scripts/docker-candidate-release.py" extract "$archive" "$sha" "$target_release"
  if [[ ! -f "$release_compose" || ! -f "$target_release/deploy/docker/Caddyfile" ]]; then
    printf 'Error: Candidate release is missing its Compose or Caddy configuration.\n' >&2
    return 1
  fi

  for img in "$target_release"/*.tar; do
    if [[ -f "$img" && "$img" != "$archive" ]]; then
      printf 'Loading image %s into Docker...\n' "$(basename "$img")"
      run_docker load -i "$img"
    fi
  done

  if [[ -n "$explicit_schema" ]]; then
    printf '%s\n' "$explicit_schema" > "$target_release/.schema_version"
  else
    resolve_target_schema "$target_release"
  fi

  if [[ -n "$prev_release" && "$prev_release" != "$target_release" ]]; then
    printf '%s\n' "$prev_release" > "$deploy_dir/.previous_release"
    if [[ -f "$prev_release/.schema_version" ]]; then
      cp -f "$prev_release/.schema_version" "$deploy_dir/.previous_schema_version" || true
    fi
  fi

  ln -sfn "$target_release" "$current_link"

  export_compose_env "$release_compose" "$deploy_dir" "$data_dir" "$api_image" "$caddy_image" "${OPERATOROS_API_ENV_FILE:-}"
  printf 'Applying Docker Compose configuration from %s (application=%s, Caddy=%s)...\n' "$release_compose" "$api_image" "$caddy_image"
  run_compose -p operatoros -f "$release_compose" up -d --remove-orphans
}

cmd_verify() {
  local archive="$1"
  local sha="$2"
  if [[ ! -f "$archive" ]]; then
    printf 'Error: Archive not found: %s\n' "$archive" >&2
    return 1
  fi
  printf 'Verifying release archive %s for commit %s...\n' "$archive" "$sha"
  python3 "$ROOT_DIR/scripts/docker-candidate-release.py" verify "$archive" "$sha" || return 1
  if ! python3 "$ROOT_DIR/scripts/docker-candidate-release.py" verify-attestation "$archive" "$sha" >/dev/null; then
    printf 'Error: Candidate GitHub provenance verification failed.\n' >&2
    return 1
  fi
  printf 'GitHub provenance verified offline for the exact protected-main source and archive.\n' >&2
}

recover_from_failed_migration() {
  local deploy_dir="$1"
  local data_dir="$2"
  local compose_file="$3"
  local prev_release=""

  if [[ -L "$deploy_dir/current" ]]; then
    prev_release="$(readlink -f "$deploy_dir/current" || true)"
  fi

  if [[ -n "$prev_release" && -d "$prev_release" && -f "$ROOT_DIR/scripts/verify-rollback-schema.py" ]]; then
    local api_image=""
    api_image="$(python3 - "$prev_release/manifest.json" <<'PY'
import json, pathlib, sys
try:
    manifest = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
    print(manifest["api_image"]["reference"])
except (OSError, KeyError, json.JSONDecodeError, TypeError):
    raise SystemExit(1)
PY
)" || true
    local api_env_file=""
    api_env_file="$(resolve_api_env_file "$compose_file" "$deploy_dir")" || true
    if [[ -n "$api_image" && -n "$api_env_file" ]] && \
        python3 "$ROOT_DIR/scripts/verify-rollback-schema.py" "$data_dir" "$prev_release" "$deploy_dir" >/dev/null 2>&1 && \
        run_offline_app_cli "$api_image" "$api_env_file" "$data_dir" ro bun \
          packages/db/src/db-cli.ts validate --data-dir /var/lib/operatoros/data >/dev/null 2>&1; then
      printf 'Database schema and fingerprint remain compatible with active release %s; restoring service.\n' "$prev_release" >&2
      if run_docker inspect operatoros-api >/dev/null 2>&1; then
        run_docker update --restart=unless-stopped operatoros-api >/dev/null 2>&1 || true
      fi
      if run_compose -p operatoros -f "$compose_file" start operatoros-api >/dev/null 2>&1 && verify_health_endpoints; then
        exit_maintenance_mode "$deploy_dir"
        return 0
      fi
    fi
  fi

  printf 'CRITICAL: Refusing to restart previous application against potentially migrated or incompatible database. Maintenance lock retained at %s/.maintenance_lock.\n' "$deploy_dir" >&2
  return 1
}

cmd_migrate() {
  local archive="$1"
  local sha="$2"
  local target_schema="$3"
  local deploy_dir="${OPERATOROS_DEPLOY_DIR-}"
  if [[ $# -ge 4 ]]; then
    deploy_dir="$4"
  fi
  local data_dir="${OPERATOROS_DATA_DIR-}"
  validate_storage_roots "$deploy_dir" "$data_dir" || return 1
  deploy_dir="$OPERATOROS_DEPLOY_DIR"
  data_dir="$OPERATOROS_DATA_DIR"

  acquire_lock "$deploy_dir"
  assert_no_maintenance_lock "$deploy_dir"

  local verify_json
  verify_json="$(cmd_verify "$archive" "$sha")"
  printf '%s\n' "$verify_json"

  local api_image caddy_image
  api_image="$(python3 -c 'import json, sys; payload = sys.argv[1].split("\n", 1)[1] if sys.argv[1].startswith("Verifying ") else sys.argv[1]; d=json.loads(payload); print(d["manifest"]["api_image"]["reference"])' "$verify_json")"
  caddy_image="$(python3 -c 'import json, sys; payload = sys.argv[1].split("\n", 1)[1] if sys.argv[1].startswith("Verifying ") else sys.argv[1]; d=json.loads(payload); print(d["manifest"]["caddy_image"]["reference"])' "$verify_json")"
  if [[ -z "$api_image" || -z "$caddy_image" ]]; then
    printf 'Error: Could not resolve api_image and caddy_image references from verified archive\n' >&2
    return 1
  fi

  local active_compose=""
  if ! active_compose="$(resolve_compose_file "$deploy_dir" "")"; then
    printf 'Error: Authoritative docker-compose.yml could not be resolved for migration in %s\n' "$deploy_dir" >&2
    return 1
  fi

  local tmp_extract
  tmp_extract="$(mktemp -d "${TMPDIR:-/tmp}/operatoros-migrate-extract-XXXXXX")"
  chmod 0700 "$tmp_extract"
  trap 'rm -rf "$tmp_extract"' RETURN
  local extract_payload="$tmp_extract/payload"
  python3 "$ROOT_DIR/scripts/docker-candidate-release.py" extract "$archive" "$sha" "$extract_payload" >/dev/null
  local candidate_compose="$extract_payload/deploy/docker/docker-compose.yml"
  if [[ ! -f "$candidate_compose" ]]; then
    printf 'Error: Candidate release is missing deploy/docker/docker-compose.yml\n' >&2
    return 1
  fi

  local api_env_file
  api_env_file="$(resolve_api_env_file "$candidate_compose" "$deploy_dir")"
  export_compose_env "$candidate_compose" "$deploy_dir" "$data_dir" "$api_image" "$caddy_image" "$api_env_file"
  validate_compose_config "$candidate_compose"
  if [[ -f "$extract_payload/docker-images.tar" ]]; then
    run_docker load -i "$extract_payload/docker-images.tar"
  fi

  enter_maintenance_mode "$deploy_dir" "$sha" "$target_schema"
  export_compose_env "$active_compose" "$deploy_dir" "$data_dir" "$api_image" "$caddy_image" "$api_env_file"
  if ! stop_and_exclude_writers "$active_compose" "$data_dir"; then
    exit_maintenance_mode "$deploy_dir"
    return 1
  fi

  if ! verify_writer_quiescence "$data_dir" "$deploy_dir"; then
    recover_from_failed_migration "$deploy_dir" "$data_dir" "$active_compose" || true
    return 1
  fi

  if ! create_and_verify_encrypted_backup "$api_image" "$api_env_file" "$data_dir" "$deploy_dir"; then
    recover_from_failed_migration "$deploy_dir" "$data_dir" "$active_compose" || true
    return 1
  fi

  if ! verify_writer_quiescence "$data_dir" "$deploy_dir"; then
    recover_from_failed_migration "$deploy_dir" "$data_dir" "$active_compose" || true
    return 1
  fi

  printf 'Executing operational migration to %s using %s...\n' "$target_schema" "$api_image"
  if ! run_offline_app_cli "$api_image" "$api_env_file" "$data_dir" rw \
      --env OPERATOROS_OPERATIONAL_MIGRATION_WRAPPER=docker-deploy-v1 bun \
      packages/db/src/db-cli.ts migrate-operational --data-dir /var/lib/operatoros/data --authorize-target "$target_schema"; then
    printf 'Error: Operational migration failed.\n' >&2
    recover_from_failed_migration "$deploy_dir" "$data_dir" "$active_compose" || true
    return 1
  fi

  printf 'Validating migrated database against %s...\n' "$api_image"
  if ! run_offline_app_cli "$api_image" "$api_env_file" "$data_dir" ro bun \
      packages/db/src/db-cli.ts validate --data-dir /var/lib/operatoros/data; then
    printf 'Error: Migrated database failed post-migration validation. Keeping writer stopped.\n' >&2
    return 1
  fi

  if ! verify_writer_quiescence "$data_dir" "$deploy_dir"; then
    printf 'Error: Writer quiescence boundary violated before release activation.\n' >&2
    return 1
  fi

  if ! activate_release "$archive" "$sha" "$deploy_dir" "$data_dir" "$candidate_compose" "$api_image" "$caddy_image" "$target_schema"; then
    printf 'Error: Release activation failed after database migration. Refusing automatic rollback to incompatible release.\n' >&2
    return 1
  fi

  if verify_health_endpoints; then
    exit_maintenance_mode "$deploy_dir"
    printf 'Operational migration and deployment of %s (%s) successful and verified healthy.\n' "$sha" "$target_schema"
    return 0
  else
    printf 'Error: Healthcheck failed after migrated activation. Maintenance lock retained; use the verified forward recovery command after selecting a compatible candidate.\n' >&2
    return 1
  fi
}

cmd_recover() {
  local archive="$1"
  local sha="$2"
  local deploy_dir="${OPERATOROS_DEPLOY_DIR-}"
  if [[ $# -ge 3 ]]; then
    deploy_dir="$3"
  fi
  local data_dir="${OPERATOROS_DATA_DIR-}"
  validate_storage_roots "$deploy_dir" "$data_dir" || return 1
  deploy_dir="$OPERATOROS_DEPLOY_DIR"
  data_dir="$OPERATOROS_DATA_DIR"
  local maint_file="$deploy_dir/.maintenance_lock"

  acquire_lock "$deploy_dir"
  if [[ ! -f "$maint_file" || -L "$maint_file" ]]; then
    printf 'Error: Forward recovery requires the existing regular maintenance lock.\n' >&2
    return 1
  fi
  local locked_schema
  if ! locked_schema="$(python3 - "$maint_file" <<'PY'
from datetime import datetime
from pathlib import Path
import re, stat, sys
path = Path(sys.argv[1])
try:
    metadata = path.lstat()
    if not stat.S_ISREG(metadata.st_mode) or stat.S_IMODE(metadata.st_mode) != 0o600:
        raise ValueError
    fields = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        key, sep, value = line.partition("=")
        if not sep or key in fields:
            raise ValueError
        fields[key] = value
    if set(fields) != {"pid", "sha", "target_schema", "started_at"}:
        raise ValueError
    if not fields["pid"].isdigit() or int(fields["pid"]) < 1:
        raise ValueError
    if not re.fullmatch(r"[0-9a-f]{40}", fields["sha"]):
        raise ValueError
    if not re.fullmatch(r"[0-9]{8}_s[0-9]+", fields["target_schema"]):
        raise ValueError
    datetime.strptime(fields["started_at"], "%Y-%m-%dT%H:%M:%SZ")
    print(fields["target_schema"])
except (OSError, UnicodeError, ValueError):
    raise SystemExit(1)
PY
  )"; then
    printf 'Error: Existing maintenance lock is malformed or has unsafe ownership or permissions.\n' >&2
    return 1
  fi

  local verify_json
  verify_json="$(cmd_verify "$archive" "$sha")" || return 1
  local api_image caddy_image
  api_image="$(python3 -c 'import json, sys; payload = sys.argv[1].split("\n", 1)[1] if sys.argv[1].startswith("Verifying ") else sys.argv[1]; d=json.loads(payload); print(d["manifest"]["api_image"]["reference"])' "$verify_json")"
  caddy_image="$(python3 -c 'import json, sys; payload = sys.argv[1].split("\n", 1)[1] if sys.argv[1].startswith("Verifying ") else sys.argv[1]; d=json.loads(payload); print(d["manifest"]["caddy_image"]["reference"])' "$verify_json")"
  if [[ -z "$api_image" || -z "$caddy_image" ]]; then
    printf 'Error: Could not resolve application images from the verified recovery archive.\n' >&2
    return 1
  fi

  local tmp_extract
  tmp_extract="$(mktemp -d "${TMPDIR:-/tmp}/operatoros-recover-extract-XXXXXX")"
  chmod 0700 "$tmp_extract"
  trap 'rm -rf "$tmp_extract"' RETURN
  local extract_payload="$tmp_extract/payload"
  python3 "$ROOT_DIR/scripts/docker-candidate-release.py" extract "$archive" "$sha" "$extract_payload" >/dev/null
  local candidate_compose="$extract_payload/deploy/docker/docker-compose.yml"
  if [[ ! -f "$candidate_compose" ]]; then
    printf 'Error: Recovery archive is missing its Compose file. Maintenance lock retained.\n' >&2
    return 1
  fi
  if [[ -f "$extract_payload/docker-images.tar" ]]; then
    run_docker load -i "$extract_payload/docker-images.tar"
  else
    printf 'Error: Recovery archive is missing its Docker image archive. Maintenance lock retained.\n' >&2
    return 1
  fi

  local active_compose=""
  if ! active_compose="$(resolve_compose_file "$deploy_dir" "")"; then
    printf 'Error: Current Compose configuration is unavailable for forward recovery.\n' >&2
    return 1
  fi
  local old_api_env=""
  old_api_env="$(resolve_api_env_file "$active_compose" "$deploy_dir")" || true
  if [[ -z "$old_api_env" ]]; then
    printf 'Error: Existing API environment file is unavailable for forward recovery.\n' >&2
    return 1
  fi
  export OPERATOROS_API_ENV_FILE="$old_api_env"
  if ! stop_and_exclude_writers "$active_compose" "$data_dir" || ! verify_writer_quiescence "$data_dir" "$deploy_dir"; then
    printf 'Error: Could not establish writer quiescence for forward recovery. Maintenance lock retained.\n' >&2
    return 1
  fi

  local schema_validation
  if ! schema_validation="$(run_offline_app_cli "$api_image" "$old_api_env" "$data_dir" ro bun \
      packages/db/src/schema-version-cli.ts --format current)"; then
    printf 'Error: Recovery image could not report its supported schema version.\n' >&2
    return 1
  fi
  schema_validation="$(printf '%s' "$schema_validation" | tr -d '\r\n')"
  if [[ "$locked_schema" != "$schema_validation" ]]; then
    printf 'Error: Verified recovery image schema does not match the recorded maintenance schema. Maintenance lock retained.\n' >&2
    return 1
  fi

  local database_file="$data_dir/operatoros.sqlite"
  local database_kind=""
  if [[ -L "$database_file" ]]; then
    database_kind="symlink"
  elif [[ -f "$database_file" ]]; then
    database_kind="regular"
  else
    database_kind="$(sudo -n python3 - "$database_file" <<'PY'
import os, stat, sys
try:
    mode = os.lstat(sys.argv[1]).st_mode
except OSError:
    raise SystemExit(1)
print("regular" if stat.S_ISREG(mode) else "other")
PY
    )" || database_kind=""
  fi
  if [[ "$database_kind" != "regular" ]]; then
    printf 'Error: Forward recovery requires the existing regular operational database.\n' >&2
    return 1
  fi
  if ! run_offline_app_cli "$api_image" "$old_api_env" "$data_dir" ro bun \
      packages/db/src/db-cli.ts validate --data-dir /var/lib/operatoros/data; then
    printf 'Error: Exact candidate database validation failed; the database and maintenance lock are preserved.\n' >&2
    return 1
  fi

  export_compose_env "$candidate_compose" "$deploy_dir" "$data_dir" "$api_image" "$caddy_image" "$old_api_env"
  validate_compose_config "$candidate_compose"
  unset OPERATOROS_CADDYFILE
  activate_release "$archive" "$sha" "$deploy_dir" "$data_dir" "$candidate_compose" "$api_image" "$caddy_image" "$schema_validation"
  if ! verify_health_endpoints; then
    printf 'Error: Forward recovery health checks failed. Maintenance lock retained; the database was not restored.\n' >&2
    return 1
  fi

  exit_maintenance_mode "$deploy_dir"
  printf 'Forward recovery activated %s against validated schema %s; no database restore or migration was performed.\n' "$sha" "$schema_validation"
}

cmd_deploy() {
  local archive="$1"
  local sha="$2"
  local deploy_dir="${OPERATOROS_DEPLOY_DIR-}"
  if [[ $# -ge 3 ]]; then
    deploy_dir="$3"
  fi
  local data_dir="${OPERATOROS_DATA_DIR-}"
  validate_storage_roots "$deploy_dir" "$data_dir" || return 1
  deploy_dir="$OPERATOROS_DEPLOY_DIR"
  data_dir="$OPERATOROS_DATA_DIR"

  acquire_lock "$deploy_dir"
  assert_no_maintenance_lock "$deploy_dir"

  local verify_json
  verify_json="$(cmd_verify "$archive" "$sha")"
  printf '%s\n' "$verify_json"

  local api_image caddy_image
  api_image="$(python3 -c 'import json, sys; payload = sys.argv[1].split("\n", 1)[1] if sys.argv[1].startswith("Verifying ") else sys.argv[1]; d=json.loads(payload); print(d["manifest"]["api_image"]["reference"])' "$verify_json")"
  caddy_image="$(python3 -c 'import json, sys; payload = sys.argv[1].split("\n", 1)[1] if sys.argv[1].startswith("Verifying ") else sys.argv[1]; d=json.loads(payload); print(d["manifest"]["caddy_image"]["reference"])' "$verify_json")"

  local tmp_extract
  tmp_extract="$(mktemp -d "${TMPDIR:-/tmp}/operatoros-deploy-extract-XXXXXX")"
  chmod 0700 "$tmp_extract"
  trap 'rm -rf "$tmp_extract"' RETURN
  local extract_payload="$tmp_extract/payload"
  python3 "$ROOT_DIR/scripts/docker-candidate-release.py" extract "$archive" "$sha" "$extract_payload" >/dev/null
  local compose_file="$extract_payload/deploy/docker/docker-compose.yml"
  if [[ ! -f "$compose_file" ]]; then
    printf 'Error: Candidate release is missing deploy/docker/docker-compose.yml\n' >&2
    return 1
  fi

  local api_env_file
  api_env_file="$(resolve_api_env_file "$compose_file" "$deploy_dir")"
  export_compose_env "$compose_file" "$deploy_dir" "$data_dir" "$api_image" "$caddy_image" "$api_env_file"
  validate_compose_config "$compose_file"

  if [[ -f "$extract_payload/docker-images.tar" ]]; then
    run_docker load -i "$extract_payload/docker-images.tar"
  fi

  if [[ -f "$data_dir/operatoros.sqlite" ]]; then
    printf 'Validating database compatibility against %s...\n' "$api_image"
    if ! run_offline_app_cli "$api_image" "$api_env_file" "$data_dir" ro bun \
        packages/db/src/db-cli.ts validate --data-dir /var/lib/operatoros/data; then
      printf 'Error: Database schema is not compatible with %s; run scripts/docker-deploy.sh migrate instead.\n' "$api_image" >&2
      return 1
    fi
  fi

  backup_sqlite_hot "$data_dir" "predeploy"
  activate_release "$archive" "$sha" "$deploy_dir" "$data_dir" "$compose_file" "$api_image" "$caddy_image"

  if verify_health_endpoints; then
    printf 'Deployment of %s successful and verified healthy.\n' "$sha"
    return 0
  else
    printf 'Error: Healthcheck failed after deployment. Rolling back...\n' >&2
    cmd_rollback "$deploy_dir"
    return 1
  fi
}

cmd_rollback() {
  local deploy_dir="${OPERATOROS_DEPLOY_DIR-}"
  if [[ $# -ge 1 ]]; then
    deploy_dir="$1"
  fi
  local data_dir="${OPERATOROS_DATA_DIR-}"
  validate_storage_roots "$deploy_dir" "$data_dir" || return 1
  deploy_dir="$OPERATOROS_DEPLOY_DIR"
  data_dir="$OPERATOROS_DATA_DIR"
  local prev_file="$deploy_dir/.previous_release"
  local current_link="$deploy_dir/current"

  acquire_lock "$deploy_dir"
  assert_no_maintenance_lock "$deploy_dir"

  if [[ ! -f "$prev_file" ]]; then
    printf 'Error: No previous release recorded at %s\n' "$prev_file" >&2
    return 1
  fi

  local prev_release
  prev_release="$(cat "$prev_file")"
  if [[ ! -d "$prev_release" ]]; then
    printf 'Error: Recorded previous release directory does not exist: %s\n' "$prev_release" >&2
    return 1
  fi

  local fallback_compose="${OPERATOROS_COMPOSE_FALLBACK_FILE:-/home/mikhailryu/docker/operatoros/docker-compose.yml}"
  local compose_file="$prev_release/deploy/docker/docker-compose.yml"
  if [[ ! -f "$compose_file" && -f "$fallback_compose" ]]; then
    compose_file="$fallback_compose"
  fi

  if [[ -z "$compose_file" || ! -f "$compose_file" ]]; then
    printf 'Error: No docker-compose.yml found in previous release %s or fallback %s\n' "$prev_release" "$fallback_compose" >&2
    return 1
  fi

  local rollback_api_env_file rollback_identity effective_rollback_compose
  rollback_api_env_file="$(resolve_api_env_file "$compose_file" "$deploy_dir")" || true
  export_compose_env "$compose_file" "$deploy_dir" "$data_dir" "" "" "${rollback_api_env_file:-}"
  if ! effective_rollback_compose="$(run_compose -p operatoros -f "$compose_file" --profile local config --format json)"; then
    printf 'Error: Could not render the previous release Compose configuration. Rollback rejected before changing release state.\n' >&2
    return 1
  fi
  rollback_identity="$(python3 -c 'import json,sys; s=json.load(sys.stdin)["services"]; ids=[s[n].get("user") for n in ("operatoros-api","operatoros-caddy")]; print(ids[0] if ids[0] == ids[1] and ids[0] in {"1000:1000","1001:1000"} else "INVALID")' <<<"$effective_rollback_compose")" || return 1
  if [[ "$rollback_identity" == "INVALID" ]]; then
    printf 'Error: Previous release runtime identity is outside the approved rollback contract.\n' >&2
    return 1
  fi
  validate_compose_config "$compose_file" "$rollback_identity" true || {
    printf 'Error: Previous release identity, mounts, or storage access preflight failed. Rollback rejected before changing release state.\n' >&2
    return 1
  }

  local api_image caddy_image
  api_image="$(python3 - "$prev_release/manifest.json" <<'PY'
import json, pathlib, sys
try:
    manifest = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
    print(manifest["api_image"]["reference"])
except (OSError, KeyError, json.JSONDecodeError, TypeError):
    raise SystemExit(1)
PY
)" || {
    printf 'Error: Previous release has no verified application image reference.\n' >&2
    return 1
  }
  caddy_image="$(python3 - "$prev_release/manifest.json" <<'PY'
import json, pathlib, sys
try:
    manifest = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
    print(manifest["caddy_image"]["reference"])
except (OSError, KeyError, json.JSONDecodeError, TypeError):
    raise SystemExit(1)
PY
)" || {
    printf 'Error: Previous release has no verified Caddy image reference.\n' >&2
    return 1
  }

  if [[ -f "$ROOT_DIR/scripts/verify-rollback-schema.py" ]]; then
    python3 "$ROOT_DIR/scripts/verify-rollback-schema.py" "$data_dir" "$prev_release" "$deploy_dir" || \
      (command -v sudo >/dev/null 2>&1 && sudo -n python3 "$ROOT_DIR/scripts/verify-rollback-schema.py" "$data_dir" "$prev_release" "$deploy_dir")
  fi

  if [[ -f "$data_dir/operatoros.sqlite" ]]; then
    local api_env_file
    api_env_file="$(resolve_api_env_file "$compose_file" "$deploy_dir")" || true
    if [[ -z "$api_env_file" ]] || ! run_offline_app_cli "$api_image" "$api_env_file" "$data_dir" ro bun \
        packages/db/src/db-cli.ts validate --data-dir /var/lib/operatoros/data; then
      printf 'Error: Previous application database validation rejected the schema or fingerprint. Rollback rejected before changing release state.\n' >&2
      return 1
    fi
  fi

  printf 'Rolling back to previous release: %s\n' "$prev_release"
  ln -sfn "$prev_release" "$current_link"
  export_compose_env "$compose_file" "$deploy_dir" "$data_dir" "$api_image" "$caddy_image"
  printf 'Applying Docker Compose configuration from %s...\n' "$compose_file"
  run_compose -p operatoros -f "$compose_file" up -d --remove-orphans
  printf 'Rollback complete. Checking health...\n'
  sleep 3
  curl -sf "http://127.0.0.1:${OPERATOROS_HTTP_PORT:-18088}/health" || sudo -n curl -sf "http://127.0.0.1:${OPERATOROS_HTTP_PORT:-18088}/health"
}

cmd_status() {
  local deploy_dir="${OPERATOROS_DEPLOY_DIR-}"
  if [[ $# -ge 1 ]]; then
    deploy_dir="$1"
  fi
  local data_dir="${OPERATOROS_DATA_DIR-}"
  validate_storage_roots "$deploy_dir" "$data_dir" || return 1
  deploy_dir="$OPERATOROS_DEPLOY_DIR"
  data_dir="$OPERATOROS_DATA_DIR"
  local compose_file=""
  if ! compose_file="$(resolve_compose_file "$deploy_dir" "")"; then
    printf 'Error: No docker-compose.yml found for status\n' >&2
    return 1
  fi
  export_compose_env "$compose_file" "$deploy_dir" "$data_dir"
  run_compose -p operatoros -f "$compose_file" ps
}

if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
  case "${1:-}" in
    verify)
      [[ $# -ge 3 ]] || usage
      cmd_verify "$2" "$3"
      ;;
    migrate)
      [[ $# -ge 4 ]] || usage
      if [[ $# -ge 5 ]]; then
        cmd_migrate "$2" "$3" "$4" "$5"
      else
        cmd_migrate "$2" "$3" "$4"
      fi
      ;;
    deploy)
      [[ $# -ge 3 ]] || usage
      if [[ $# -ge 4 ]]; then
        cmd_deploy "$2" "$3" "$4"
      else
        cmd_deploy "$2" "$3"
      fi
      ;;
    recover)
      [[ $# -ge 3 ]] || usage
      if [[ $# -ge 4 ]]; then
        cmd_recover "$2" "$3" "$4"
      else
        cmd_recover "$2" "$3"
      fi
      ;;
    rollback)
      if [[ $# -ge 2 ]]; then
        cmd_rollback "$2"
      else
        cmd_rollback
      fi
      ;;
    status)
      if [[ $# -ge 2 ]]; then
        cmd_status "$2"
      else
        cmd_status
      fi
      ;;
    *)
      usage
      ;;
  esac
fi
