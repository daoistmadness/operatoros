#!/usr/bin/env bash
set -euo pipefail

repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo"

base_ref="${OPERATOROS_CHECK_BASE:-origin/main}"
head_ref="${OPERATOROS_CHECK_HEAD:-HEAD}"
base_sha="$(git rev-parse --verify "${base_ref}^{commit}" 2>/dev/null)" || {
  printf 'check:affected cannot resolve base %s.\n' "$base_ref" >&2
  printf 'Next: git fetch origin main\n' >&2
  exit 2
}
head_sha="$(git rev-parse --verify "${head_ref}^{commit}" 2>/dev/null)" || {
  printf 'check:affected cannot resolve head %s.\n' "$head_ref" >&2
  exit 2
}

printf 'affected_base=%s (%s)\n' "$base_ref" "$base_sha"
printf 'affected_head=%s (%s)\n' "$head_ref" "$head_sha"
export OPERATOROS_CHECK_BASE="$base_sha" OPERATOROS_CHECK_HEAD="$head_sha"

if [[ -n "$(git status --porcelain=v1 --untracked-files=all)" ]]; then
  printf 'affected_mode=full (working-tree changes require conservative validation)\n'
else
  printf 'affected_mode=commit-range (risk selection remains in mise run test:fast)\n'
fi
bun run typecheck
bun run test
bun run build
