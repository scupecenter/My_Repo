#!/usr/bin/env bash
# check-secrets.sh — verify that the secret files of a PMO/PMIS server keep their restrictive permissions and
# that every generated key is present and well formed. Prints one line per check; exits 1 when any check fails.
# Run after install and after any change to $SYSTEM_CONF_DIR:  sudo bash pmis/tools/install/check-secrets.sh
set -euo pipefail
_install_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; . "$_install_dir/lib-system-identifier.sh"  # installation names derived from the one identifier registry

CONF_DIR=$SYSTEM_CONF_DIR
SERVICE_USER=$SYSTEM_USER
PG_SECRET=/etc/pgbackrest/conf.d/secret.conf
fails=0

ok()   { echo "ok    $1"; }
bad()  { echo "FAIL  $1"; fails=$((fails + 1)); }

# check_file <path> <wanted mode> <wanted owner> <wanted group>
check_file() {
  local path=$1 mode=$2 owner=$3 group=$4
  if [[ ! -e $path ]]; then bad "$path is missing"; return; fi
  local actual
  actual=$(stat -c '%a %U %G' "$path")
  if [[ $actual == "$mode $owner $group" ]]; then ok "$path ($actual)"
  else bad "$path is $actual, expected $mode $owner $group"; fi
}

# check_hex_key <name>: the key exists in $SYSTEM_ENV_FILE_NAME and is 64 hex characters (openssl rand -hex 32).
check_hex_key() {
  local name=$1 value
  value=$(sed -n "s/^$name=//p" "$SYSTEM_ENV_FILE" 2>/dev/null | head -1)
  if [[ -z $value && $name == SHAM_CONTEXT_KEY ]]; then
    value=$(sed -n "s/^PMIS_CONTEXT_KEY=//p" "$SYSTEM_ENV_FILE" 2>/dev/null | head -1)
  fi
  if [[ -z $value ]]; then bad "$name is missing from $SYSTEM_ENV_FILE"
  elif [[ $value =~ ^[0-9a-fA-F]{64}$ ]]; then ok "$name present (64 hex)"
  else bad "$name in $SYSTEM_ENV_FILE is not 64 hex characters"; fi
}

check_file "$SYSTEM_ENV_FILE" 640 root "$SERVICE_USER"
for key in DB_PASSWORD FILE_ENC_KEY LOG_HMAC_KEY TOTP_ENC_KEY SHAM_CONTEXT_KEY; do
  if [[ $key == DB_PASSWORD ]]; then
    if grep -q '^DB_PASSWORD=.\+' "$SYSTEM_ENV_FILE" 2>/dev/null; then ok "DB_PASSWORD present"
    else bad "DB_PASSWORD is missing from $SYSTEM_ENV_FILE"; fi
  else
    check_hex_key "$key"
  fi
done

# install.conf holds the installer's answers only; a key line in it means someone pasted a secret there.
check_file "$CONF_DIR/install.conf" 600 root root
if grep -qE '(PASSWORD|_KEY|SECRET)=' "$CONF_DIR/install.conf" 2>/dev/null; then
  bad "$CONF_DIR/install.conf contains a line that looks like a secret (PASSWORD/_KEY/SECRET)"
else
  ok "$CONF_DIR/install.conf holds no secret lines"
fi

# Protection item 3: installed code and config dirs (checked when present, so this also
# works before the first install completes). Code is root-owned, read+execute only for
# the account that runs it; other local users get nothing.
if [[ -e $CONF_DIR ]]; then check_file "$CONF_DIR" 750 root "$SERVICE_USER"; fi
if [[ -e $SYSTEM_OPT_DIR ]]; then check_file "$SYSTEM_OPT_DIR" 750 root "$SERVICE_USER"; fi
if [[ -e $SYSTEM_OPT_DIR/api ]]; then check_file "$SYSTEM_OPT_DIR/api" 750 root "$SERVICE_USER"; fi
if [[ -e $SYSTEM_WEB_DIR ]]; then check_file "$SYSTEM_WEB_DIR" 750 root www-data; fi
if [[ -e $SYSTEM_TLS_DIR/privkey.pem ]]; then check_file "$SYSTEM_TLS_DIR/privkey.pem" 600 root root; fi
# systemd hardening of the API unit (the installer rewrites it on every update).
if [[ -e /etc/systemd/system/$SYSTEM_API_UNIT.service ]]; then
  for directive in 'UMask=0027' 'NoNewPrivileges=true' 'ProtectSystem=strict' 'ProtectHome=true' 'PrivateTmp=true' 'CapabilityBoundingSet=' "ReadOnlyPaths=$SYSTEM_OPT_DIR/api $CONF_DIR"; do
    if grep -qxF "$directive" "/etc/systemd/system/$SYSTEM_API_UNIT.service"; then ok "$SYSTEM_API_UNIT.service has $directive"
    else bad "$SYSTEM_API_UNIT.service is missing $directive (run update.sh)"; fi
  done
fi

# Optional files, checked only when the feature was installed.
if [[ -e $CONF_DIR/minio.env ]]; then check_file "$CONF_DIR/minio.env" 640 root $SYSTEM_MINIO_USER; fi
if [[ -e $CONF_DIR/backup.env ]]; then check_file "$CONF_DIR/backup.env" 640 root "$SERVICE_USER"; fi
if [[ -e $CONF_DIR/restic.password ]]; then check_file "$CONF_DIR/restic.password" 640 root "$SERVICE_USER"; fi
if [[ -e $PG_SECRET ]]; then
  actual=$(stat -c '%a' "$PG_SECRET")
  if [[ $actual == 640 || $actual == 600 ]]; then ok "$PG_SECRET (mode $actual)"
  else bad "$PG_SECRET is mode $actual, expected 640 or 600 (backup cipher keys and S3 keys)"; fi
fi

if (( fails > 0 )); then echo; echo "$fails check(s) failed." >&2; exit 1; fi
echo; echo "All secret-file checks passed."
