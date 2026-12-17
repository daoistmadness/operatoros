operatoros_e2e_prepare_production_data_tree() {
  local data_root="$1" runtime_root="$2" uid groups invalid
  [[ "$data_root" == "$runtime_root"/*/state && -d "$runtime_root" && ! -L "$runtime_root" ]] || return 1
  [[ -d "$data_root" && ! -L "$data_root" ]] || return 1
  [[ -z "$(find "$data_root" -xdev -mindepth 0 ! -type d ! -type f -print -quit)" ]] || return 1

  uid="$(id -u)"
  [[ -z "$(find "$data_root" -xdev ! -uid "$uid" -print -quit)" ]] || return 1
  groups=" $(id -G) "
  if [[ "$groups" == *" 1000 "* || "$uid" == 0 ]]; then
    chgrp -R 1000 -- "$data_root"
    find "$data_root" -xdev -type d -exec chmod 2770 {} +
    find "$data_root" -xdev -type f -exec chmod 0660 {} +
  elif [[ "${CI:-false}" == true ]]; then
    sudo -n chgrp -R 1000 -- "$data_root"
    sudo -n find "$data_root" -xdev -type d -exec chmod 2770 {} +
    sudo -n find "$data_root" -xdev -type f -exec chmod 0660 {} +
  else
    printf '%s\n' "E2E production storage requires GID 1000 access." >&2
    return 1
  fi

  invalid="$(find "$data_root" -xdev \( ! -group 1000 -o \( -type d ! -perm 2770 \) -o \( -type f ! -perm 0660 \) \) -print -quit)"
  [[ -z "$invalid" ]]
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
