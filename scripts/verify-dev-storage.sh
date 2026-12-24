set -euo pipefail

storage_root="$(printenv OPERATOROS_DEVELOPMENT_STORAGE_ROOT || true)"
storage_uuid="$(printenv OPERATOROS_DEVELOPMENT_STORAGE_UUID || true)"
if [ -z "$storage_root" ] && [ -z "$storage_uuid" ]; then
  exit 0
fi
if [ -z "$storage_root" ] || [ -z "$storage_uuid" ] || [ ! -d "$storage_root" ]; then
  printf '%s\n' "FAIL: development storage configuration or mount is unavailable" >&2
  exit 1
fi
if [ "$(realpath -- "$storage_root")" != "$storage_root" ]; then
  printf '%s\n' "FAIL: development storage path is not canonical" >&2
  exit 1
fi

mount_info="$(findmnt --noheadings --raw --target "$storage_root" --output TARGET,FSTYPE,UUID)" || {
  printf '%s\n' "FAIL: development storage mount is unavailable" >&2
  exit 1
}
read -r mount_target filesystem actual_uuid <<< "$mount_info"
actual_uuid_lower="$(printf '%s' "$actual_uuid" | tr '[:upper:]' '[:lower:]')"
expected_uuid_lower="$(printf '%s' "$storage_uuid" | tr '[:upper:]' '[:lower:]')"
if [ "$filesystem" != "ext4" ] || [ "$actual_uuid_lower" != "$expected_uuid_lower" ] || [ "$storage_root" != "$mount_target/dev-storage" ]; then
  printf '%s\n' "FAIL: development storage filesystem identity does not match" >&2
  exit 1
fi

read -r owner mode kind <<< "$(stat -c '%u %a %F' "$storage_root")"
if [ "$owner" != "$(id -u)" ] || [ "$mode" != "700" ] || [ "$kind" != "directory" ]; then
  printf '%s\n' "FAIL: development storage namespace must be user-owned mode 0700" >&2
  exit 1
fi
