#!/usr/bin/env bash
# server_url allowlist for the mobile build workflows (99985 completion).
#
# Usage: server-url-allowlist.sh <input_server_url> <var_server_url> <allowlist>
#   allowlist: comma/space/newline separated bare https origins from the
#   CONNECT_SERVER_URL_ALLOWLIST repository variable.
# Prints the normalised origin to bake in (empty when unset) or exits 1.
#
# Rules (fail closed):
#   - an explicit input server_url must be an exact allowlist member;
#   - the CONNECT_SERVER_URL variable is an implicit allowlist member, and
#     when an allowlist is configured it must be listed there too;
#   - with no allowlist and no variable, an explicit input is refused and a
#     blank input stays unset (on-device runtime override).
set -euo pipefail

input="${1:-}"
var_url="${2:-}"
allowlist_raw="${3:-}"

normalise() {
  local v="$1"
  v="$(printf '%s' "$v" | tr -d '[:space:]')"
  v="${v%/}"
  # lowercase scheme+host (origins carry no path, so the whole value lowers)
  printf '%s' "$v" | tr '[:upper:]' '[:lower:]'
}

is_bare_https_origin() {
  [[ "$1" =~ ^https://(\[[0-9a-f:]+\]|[a-z0-9.-]+)(:[0-9]{1,5})?$ ]] && [[ "$1" != *".."* ]]
}

declare -a allowed=()
while IFS= read -r entry; do
  [ -n "$entry" ] || continue
  entry="$(normalise "$entry")"
  if ! is_bare_https_origin "$entry"; then
    echo "CONNECT_SERVER_URL_ALLOWLIST entry is not a bare https origin: $entry" >&2
    exit 1
  fi
  allowed+=("$entry")
done < <(printf '%s\n' "$allowlist_raw" | tr ',;' '\n\n')

in_allowlist() {
  local needle="$1" entry
  for entry in "${allowed[@]:-}"; do
    [ "$entry" = "$needle" ] && return 0
  done
  return 1
}

input_n="$(normalise "$input")"
var_n="$(normalise "$var_url")"

if [ -n "$input_n" ]; then
  if ! is_bare_https_origin "$input_n"; then
    echo "server_url must be a bare https origin, e.g. https://pmis.example.com" >&2
    exit 1
  fi
  if [ "${#allowed[@]}" -eq 0 ]; then
    echo "server_url refused: CONNECT_SERVER_URL_ALLOWLIST is not configured (fail closed)" >&2
    exit 1
  fi
  if ! in_allowlist "$input_n"; then
    echo "server_url refused: $input_n is not on the CONNECT_SERVER_URL_ALLOWLIST" >&2
    exit 1
  fi
  printf '%s\n' "$input_n"
  exit 0
fi

if [ -n "$var_n" ]; then
  if ! is_bare_https_origin "$var_n"; then
    echo "CONNECT_SERVER_URL must be a bare https origin, e.g. https://pmis.example.com" >&2
    exit 1
  fi
  if [ "${#allowed[@]}" -gt 0 ] && ! in_allowlist "$var_n"; then
    echo "CONNECT_SERVER_URL refused: $var_n is not on the CONNECT_SERVER_URL_ALLOWLIST" >&2
    exit 1
  fi
  printf '%s\n' "$var_n"
  exit 0
fi

# Unset: the app uses the on-device runtime override / same-origin.
printf '\n'
