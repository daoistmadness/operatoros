operatoros_e2e_prepare_production_runtime_root() {
  local runtime_root="$1" expected_parent="$2" prefix="$3" canonical_parent uid groups
  canonical_parent="$(cd -- "$expected_parent" && pwd -P)" || return 1
  [[ "$runtime_root" == "$canonical_parent/$prefix."* && -d "$runtime_root" && ! -L "$runtime_root" ]] || return 1
  uid="$(id -u)"
  [[ "$(stat -c '%u' -- "$runtime_root")" == "$uid" ]] || return 1

  groups=" $(id -G) "
  if [[ "$(stat -c '%g' -- "$runtime_root")" != 1000 ]]; then
    if [[ "$groups" == *" 1000 "* || "$uid" == 0 ]]; then
      chgrp 1000 -- "$runtime_root"
    elif [[ "${CI:-false}" == true ]]; then
      sudo -n chgrp 1000 -- "$runtime_root"
    else
      printf '%s\n' "E2E production storage requires GID 1000 access." >&2
      return 1
    fi
  fi

  if [[ "$groups" == *" 1000 "* || "$uid" == 0 ]]; then
    chmod 2770 -- "$runtime_root"
  elif [[ "${CI:-false}" == true ]]; then
    sudo -n chmod 2770 -- "$runtime_root"
  else
    printf '%s\n' "E2E production storage requires GID 1000 access." >&2
    return 1
  fi

  [[ "$(stat -c '%u:%g:%a' -- "$runtime_root")" == "$uid:1000:2770" ]]
}

operatoros_e2e_remove_runtime_root() {
  local runtime_root="$1" expected_parent="${2:-/tmp}" suffix
  expected_parent="$(cd -- "$expected_parent" && pwd -P)" || return 1
  [[ "$runtime_root" == "$expected_parent/operatoros-e2e."* && -d "$runtime_root" && ! -L "$runtime_root" ]] || return 1
  suffix="${runtime_root#"$expected_parent/operatoros-e2e."}"
  [[ "$suffix" =~ ^[[:alnum:]]{6}$ ]] || return 1
  find "$runtime_root" -depth -delete
}

operatoros_e2e_cleanup() {
  local runtime_root="$1" stack_started="$2" stack_stopped="$3" cleanup_function="${4:-}" status=0 expected_parent="${5:-/tmp}"
  if [[ "$stack_started" == true && "$stack_stopped" != true && -n "$cleanup_function" ]]; then "$cleanup_function" || status=$?; fi
  operatoros_e2e_remove_runtime_root "$runtime_root" "$expected_parent" || status=$?
  return "$status"
}
