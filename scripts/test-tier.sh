#!/usr/bin/env bash
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tier="${1:?tier required}"
case "$tier" in fast|pr|release) ;; *) printf 'unknown tier: %s\n' "$tier" >&2; exit 2 ;; esac
if ! command -v flock >/dev/null 2>&1; then
  printf '%s\n' "flock is required to serialize test tiers in this worktree." >&2
  exit 2
fi
exec {tier_lock_fd}<"$repo/.git"
if ! flock -n -x "$tier_lock_fd"; then
  printf '%s\n' "Another test tier is already running in this worktree." >&2
  exit 75
fi
source "$repo/scripts/validate-wsl-bun.sh"
if ! operatoros_wsl_prepare_bun "$repo"; then
  printf '%s\n' "Bun toolchain validation failed" >&2
  printf '%s\n' "$OPERATOROS_WSL_TOOLCHAIN_ERROR" >&2
  exit 1
fi
bun_bin="$(dirname -- "$OPERATOROS_BUN_REALPATH")"
node_path="$(mise which node 2>/dev/null || true)"
mise_node_version="$(mise current node 2>/dev/null || true)"
node_version=""
if [[ -n "$node_path" && -x "$node_path" ]]; then
  node_version="$("$node_path" --version 2>/dev/null || true)"
fi
if [[ -z "$mise_node_version" || "$node_version" != "v$mise_node_version" ]]; then
  printf '%s\n' "The mise-pinned Node.js runtime is unavailable or does not match mise.toml." >&2
  printf '%s\n' "Next: run mise install and verify the trusted project toolchain." >&2
  exit 1
fi
node_bin="$(dirname -- "$node_path")"
export PATH="$bun_bin:$node_bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
unset NODE_PATH npm_config_prefix npm_config_script_shell NPM_CONFIG_SCRIPT_SHELL COMSPEC ComSpec PATHEXT INIT_CWD
export SHELL=/bin/bash
hash -r
started=$SECONDS
source "$repo/scripts/test-tier-environment.sh"
test_parent="$(cd -- "${TMPDIR:-/tmp}" && pwd -P)"
test_root="$(mktemp -d "$test_parent/operatoros-test-tier.XXXXXX")"
scope_file="$test_root/scope.json"

cleanup() {
  operatoros_test_tier_cleanup "$test_root" "$test_parent" "$?"
}
trap cleanup EXIT

operatoros_test_tier_isolate_environment "$test_root/xdg-data"

scope_args=()
if [[ -n "${TEST_CHANGED_FILES:-}" ]]; then
  while IFS= read -r path; do [[ -n "$path" ]] && scope_args+=(--changed-file "$path"); done <<<"$TEST_CHANGED_FILES"
elif [[ -n "${TEST_BASE_REVISION:-}" ]]; then
  scope_args+=(--base "$TEST_BASE_REVISION" --head "${TEST_HEAD_REVISION:-HEAD}")
fi
bun "$repo/scripts/test-scope.ts" "${scope_args[@]}" >"$scope_file"

bun "$repo/scripts/test-scope.ts" --report "$scope_file"
printf 'tier=%s\n' "$tier"

json_value() {
  bun -e 'const value=(await Bun.file(process.argv[1]).json())[process.argv[2]]; console.log(value===true ? "yes" : value===false ? "no" : value)' "$scope_file" "$1"
}

frontend_changed="$(json_value frontend_changed)"
backend_changed="$(json_value backend_changed)"
schema_sensitive="$(json_value schema_sensitive)"
documentation_only="$(json_value documentation_only)"
api_drift_required="$(json_value api_drift_required)"
frontend_build_required="$(json_value frontend_build_required)"
ui_changed="$(json_value ui_changed)"

frontend_static() {
  (cd "$repo/apps/web" && PATH="$bun_bin:$PATH" bun run check:dependencies && bun run check:node-regressions && bun run boundaries:check && bun run api:check && bun run typecheck)
}
backend_full() {
  (cd "$repo" && PATH="$bun_bin:$PATH" bun run check:typebox && bun run check:contracts && bun --filter @operatoros/contracts typecheck && bun --filter @operatoros/contracts test && bun --filter @operatoros/db typecheck && bun --filter @operatoros/db test)
  (cd "$repo/apps/api" && PATH="$bun_bin:$PATH" bun run typecheck && bun run test)
}
tooling_tests() {
  bun test "$repo"/scripts/tests/*.test.ts
}

case "$tier" in
  fast)
    if [[ "$documentation_only" == yes ]]; then
      echo "selected_suites=documentation-static-only"
    elif [[ "$schema_sensitive" == yes ]]; then
      echo "selected_suites=classifier-tests,db-package,ui-package,fresh-db-parity"
      tooling_tests
      (cd "$repo" && PATH="$bun_bin:$PATH" bun run check:typebox && bun run check:contracts && bun run check:ui && bun --filter @operatoros/contracts typecheck && bun --filter @operatoros/contracts test && bun --filter @operatoros/db typecheck && bun --filter @operatoros/db test && bun --filter @operatoros/ui typecheck && bun --filter @operatoros/ui test)
      make -C "$repo" fresh-db-parity
    else
      if [[ "$frontend_changed" == yes ]]; then
        frontend_static
        mapfile -t frontend_tests < <(bun -e '(await Bun.file(process.argv[1]).json()).focused_tests.filter(path=>path.startsWith("src/")).forEach(path=>console.log(path))' "$scope_file")
        if ((${#frontend_tests[@]})); then
          (cd "$repo/apps/web" && PATH="$bun_bin:$PATH" bun test --isolate "${frontend_tests[@]}" && bun test --isolate ../../scripts/frontend-bundle-report.test.mjs)
        fi
        if [[ "$frontend_build_required" == yes ]]; then
          (cd "$repo/apps/web" && PATH="$bun_bin:$PATH" bun run build)
        fi
        if [[ "$ui_changed" == yes ]]; then
          (cd "$repo" && PATH="$bun_bin:$PATH" bun run check:ui && bun --filter @operatoros/ui typecheck && bun --filter @operatoros/ui test)
        fi
      fi
      if [[ "$backend_changed" == yes ]]; then
        mapfile -t backend_tests < <(bun -e '(await Bun.file(process.argv[1]).json()).focused_tests.filter(path=>path.startsWith("backend/")||path.startsWith("apps/api/")).forEach(path=>console.log(path))' "$scope_file")
        ((${#backend_tests[@]})) || backend_tests=("apps/api/tests/app.test.ts")
        (cd "$repo/apps/api" && PATH="$bun_bin:$PATH" bun run typecheck && bun test --parallel=2 "${backend_tests[@]#apps/api/}")
      fi
    fi
    ;;
  pr)
    echo "selected_suites=classifier,boundaries,api-drift,typecheck,bun-tests,bun-build,api,focused-browser"
    frontend_static
    (cd "$repo" && PATH="$bun_bin:$PATH" bun run check:ui && bun --filter @operatoros/ui typecheck && bun --filter @operatoros/ui test)
    (cd "$repo/apps/web" && PATH="$bun_bin:$PATH" bun run test && bun run build)
    tooling_tests
    backend_full
    scenario_grep="$(bun -e 'const items=(await Bun.file(process.argv[1]).json()).browser_scenarios; console.log(items.length ? items.map(item=>"@"+item).join("|") : "@release")' "$scope_file")"
    scenario_grep="${scenario_grep}|@data-reset"
    OPERATOROS_E2E_GREP="$scenario_grep" make -C "$repo" e2e-smoke
    ;;
  release)
    echo "selected_suites=fresh-db-parity,protected-data-safety,api,bun-tests,bun-build,boundaries,api-drift,typecheck,ui-package,playwright-release,e2e-validation"
    make -C "$repo" fresh-db-parity
    bun test "$repo/scripts/tests/e2e-workspace.test.ts"
    passes=1
    reliable_change_context=no
    [[ -n "${TEST_BASE_REVISION:-}" || -n "${TEST_CHANGED_FILES:-}" ]] && reliable_change_context=yes
    [[ "$schema_sensitive" == yes || "$reliable_change_context" == no || "${RELEASE_DOUBLE_BACKEND:-0}" == 1 ]] && passes=2
    echo "backend_full_passes_required=$passes"
    if [[ "${RELEASE_DOUBLE_BACKEND:-0}" == 1 ]]; then
      echo "reason=explicit RELEASE_DOUBLE_BACKEND=1"
    elif [[ "$reliable_change_context" == no ]]; then
      echo "reason=no reliable git comparison"
    elif [[ "$schema_sensitive" == yes ]]; then
      echo "reason=schema/startup/test-infrastructure-sensitive classification"
    else
      echo "reason=ordinary release change"
    fi
    for ((pass=1; pass<=passes; pass++)); do echo "backend_full_pass=$pass"; backend_full; done
    frontend_static
    (cd "$repo" && PATH="$bun_bin:$PATH" bun run check:ui && bun --filter @operatoros/ui typecheck && bun --filter @operatoros/ui test)
    (cd "$repo/apps/web" && PATH="$bun_bin:$PATH" bun run test && bun run build)
    make -C "$repo" e2e-validate
    make -C "$repo" e2e-smoke
    make -C "$repo" e2e-readiness
    make -C "$repo" e2e-clean
    ;;
  *) echo "unknown tier: $tier" >&2; exit 2 ;;
esac

echo "tier_result=passed"
echo "elapsed_seconds=$((SECONDS-started))"
