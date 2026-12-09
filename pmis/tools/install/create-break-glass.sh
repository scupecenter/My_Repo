#!/usr/bin/env bash
# Sham PMIS: make (or renew) the one break-glass account (AU-08, ADR 0002 item 7). Run as root on the server:
#   sudo bash pmis/tools/install/create-break-glass.sh breakglass@example.com
# It asks for a password twice, makes the authenticator secret with the API's own key (TOTP_ENC_KEY from sham.env) and gives the database the password hash and
# the encrypted secret only. The secret and its otpauth address are printed once, below: add them to an authenticator app and keep the password sealed.
# The account signs in only at POST /auth/break-glass, from an address inside the internal ranges (Settings, break_glass.internal_cidrs), with its email,
# password and a code. Every use is logged and mailed to the System Admins. Running it again with the same email renews the password and the secret.
# Environment overrides for a non-standard installation: CONF_DIR (default /etc/sham), API_ROOT (default /opt/sham/api),
# PSQL_CMD (default: sudo -u postgres psql), used by the tests.
set -euo pipefail

CONF_DIR=${CONF_DIR:-/etc/sham}
API_ROOT=${API_ROOT:-/opt/sham/api}
die() { echo "ERROR: $*" >&2; exit 1; }

EMAIL=${1-}
[[ -n $EMAIL && $EMAIL == *@* ]] || die "usage: sudo bash $0 <email>"
[[ -n ${PSQL_CMD-} || $EUID -eq 0 ]] || die "Run as root: sudo bash $0 $EMAIL"
[[ -r $CONF_DIR/sham.env ]] || die "No installation found ($CONF_DIR/sham.env is missing)."

URL=$(sed -n 's/^DATABASE_URL=//p' "$CONF_DIR/sham.env")
read -r DB_PORT DB_NAME < <(python3 -c '
import sys, urllib.parse as u
p = u.urlsplit(sys.stdin.read().strip()); print(p.port or 5432, p.path.lstrip("/"))' <<<"$URL")
KEY=$(sed -n 's/^TOTP_ENC_KEY=//p' "$CONF_DIR/sham.env")
[[ -n $KEY ]] || die "TOTP_ENC_KEY is missing in $CONF_DIR/sham.env."

psql_su() {
  if [[ -n ${PSQL_CMD-} ]]; then $PSQL_CMD -v ON_ERROR_STOP=1 -qAt "$@"
  else sudo -u postgres env PGOPTIONS="-c client_min_messages=warning" psql -p "$DB_PORT" -v ON_ERROR_STOP=1 -qAt "$@"; fi
}
sql_lit() { printf "'%s'" "${1//\'/\'\'}"; }

read -r -s -p "Password for the break-glass account: " PW1; echo
read -r -s -p "Again: " PW2; echo
[[ -n $PW1 && $PW1 == "$PW2" ]] || die "The two passwords differ."

# An existing account keeps its id: the secret is encrypted for that id.
OLD=$(printf 'SELECT id FROM users WHERE is_break_glass AND deleted_at IS NULL AND email = lower(btrim(%s));\n' "$(sql_lit "$EMAIL")" | psql_su -d "$DB_NAME")
OTHER=$(printf 'SELECT email FROM users WHERE is_break_glass AND deleted_at IS NULL AND email <> lower(btrim(%s));\n' "$(sql_lit "$EMAIL")" | psql_su -d "$DB_NAME")
[[ -z $OTHER ]] || die "There is already a break-glass account ($OTHER). There is one only: run this with that email to renew it."
LINE=$(printf '%s' "$PW1" | TOTP_ENC_KEY=$KEY SHAM_EMAIL=$EMAIL node "$API_ROOT/dist/cli.js" break-glass-new "$EMAIL") || die "The password was refused (see the message above)."
read -r NEW_ID HASH SECRET_ENC SECRET URI <<<"$LINE"
[[ $HASH == '$argon2id$'* && $SECRET_ENC != "" && $SECRET =~ ^[A-Z2-7]+$ ]] || die "The generator answered something unexpected."
if [[ -n $OLD && $OLD != "$NEW_ID" ]]; then
  # the secret must be encrypted for the existing id: ask the generator again with that id
  LINE=$(printf '%s' "$PW1" | TOTP_ENC_KEY=$KEY BREAK_GLASS_ID=$OLD node "$API_ROOT/dist/cli.js" break-glass-new "$EMAIL") || die "The password was refused (see the message above)."
  read -r NEW_ID HASH SECRET_ENC SECRET URI <<<"$LINE"
  [[ $NEW_ID == "$OLD" ]] || die "The generator did not keep the account id."
fi
printf 'SELECT idm_installer_bootstrap_break_glass(%s::uuid, %s, %s, %s, %s);\n' "$(sql_lit "$NEW_ID")" "$(sql_lit "$EMAIL")" "$(sql_lit "Break-glass account")" "$(sql_lit "$HASH")" "$(sql_lit "$SECRET_ENC")" | psql_su -d "$DB_NAME" >/dev/null
echo "The break-glass account $EMAIL is ready. It signs in only from the internal network, with its password and a code."
echo
echo "    Authenticator secret:  $SECRET"
echo "    Authenticator address: $URI"
echo
echo "These are shown only now. Add the secret to an authenticator app, then seal the password and the secret. Every use is logged and mailed to the System Admins."
