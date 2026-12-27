#!/usr/bin/env bash
# test-permissions.sh — protection item 3 checks, no root and no network needed.
# Exercises lib-permissions.sh on a temporary tree as the current user, and asserts the
# installer/update/backup scripts and the systemd units they write carry the policy.
#   bash pmis/tools/install/test-permissions.sh
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib-permissions.sh
source "$DIR/lib-permissions.sh"
ME=$(id -un); MYGROUP=$(id -gn)
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
fails=0
ok()   { echo "ok    $1"; }
bad()  { echo "FAIL  $1"; fails=$((fails + 1)); }
mode_of() { stat -c '%a' "$1"; }

# --- code tree: dirs 750, plain 640, executables 750, world bits gone, idempotent
mkdir -p "$TMP/api/dist" "$TMP/api/node_modules/.bin"
echo code > "$TMP/api/dist/main.js"; chmod 666 "$TMP/api/dist/main.js"
printf '#!/bin/sh\ntrue\n' > "$TMP/api/node_modules/.bin/tool"; chmod 777 "$TMP/api/node_modules/.bin/tool"
ln -s ../dist/main.js "$TMP/api/node_modules/.bin/link"
chmod 777 "$TMP/api" "$TMP/api/dist"
sham_harden_code_tree "$TMP/api" "$ME" "$MYGROUP"
[[ $(mode_of "$TMP/api") == 750 && $(mode_of "$TMP/api/dist") == 750 ]] && ok "code dirs 750" || bad "code dirs 750"
[[ $(mode_of "$TMP/api/dist/main.js") == 640 ]] && ok "plain code file 640" || bad "plain code file 640"
[[ $(mode_of "$TMP/api/node_modules/.bin/tool") == 750 ]] && ok "executable 750 (read+execute only)" || bad "executable 750"
sham_harden_code_tree "$TMP/api" "$ME" "$MYGROUP"
[[ $(mode_of "$TMP/api/dist/main.js") == 640 ]] && ok "re-run is idempotent" || bad "re-run is idempotent"

# --- verify-not-writable: passes on a read-only tree, fails when a file is writable
chmod -R a-w "$TMP/api"
sham_verify_not_writable_by "$ME" "$TMP/api" && ok "read-only tree verified" || bad "read-only tree verified"
chmod u+w "$TMP/api/dist/main.js"
if sham_verify_not_writable_by "$ME" "$TMP/api" 2>/dev/null; then bad "writable file detected"; else ok "writable file detected"; fi
chmod -R u+w "$TMP/api"

# --- secret files: 640/600 exact, absent optional file is a no-op
echo secret > "$TMP/sham.env"; chmod 644 "$TMP/sham.env"
sham_harden_secret_file "$TMP/sham.env" 640 "$ME" "$MYGROUP"
sham_verify_mode "$TMP/sham.env" 640 "$ME" "$MYGROUP" && ok "secret file 640" || bad "secret file 640"
sham_harden_secret_file "$TMP/absent.env" 600 "$ME" "$MYGROUP" && ok "absent optional secret skipped" || bad "absent optional secret skipped"

# --- guards: root and symlinked targets refused
sham_harden_code_tree / "$ME" "$MYGROUP" 2>/dev/null && bad "refuses /" || ok "refuses /"
ln -s "$TMP/api" "$TMP/linkdir"
sham_harden_code_tree "$TMP/linkdir" "$ME" "$MYGROUP" 2>/dev/null && bad "refuses symlink dir" || ok "refuses symlink dir"

# --- scripts carry the policy (installer, update, backup, secret checker)
has() { grep -qF "$2" "$DIR/$1" && ok "$1: $3" || bad "$1: $3"; }
has install-ubuntu.sh 'sham_harden_code_tree "$API_ROOT.new" root "$SERVICE_USER"' "API code root-owned, service read+execute"
has install-ubuntu.sh 'sham_harden_code_tree "$WEB_ROOT" root www-data' "web code root-owned, nginx read+execute"
has install-ubuntu.sh 'sham_verify_not_writable_by "$SERVICE_USER" "$API_ROOT"' "installer verifies service cannot write code"
has install-ubuntu.sh 'service_dir "$ANCHOR_DIR" 700' "log-anchor dir 700 service-only"
has ../../infra/templates/api.service.tpl 'UMask=0027' "systemd UMask 0027"
has ../../infra/templates/api.service.tpl 'ProtectSystem=strict' "systemd ProtectSystem=strict"
has ../../infra/templates/api.service.tpl 'NoNewPrivileges=true' "systemd NoNewPrivileges"
has ../../infra/templates/api.service.tpl 'CapabilityBoundingSet=' "systemd empty capability set"
has ../../infra/templates/api.service.tpl 'ReadOnlyPaths=@@API_ROOT@@ @@CONF_DIR@@' "systemd code+config read-only"
has update.sh 'sham_harden_secret_file "$SYSTEM_ENV_FILE" 640 root "$SYSTEM_USER"' "update re-applies secret modes"
has install-ubuntu.sh 'install -d -m 750 -o root -g "$SERVICE_USER" "$SYSTEM_LIB_DIR"' "backup code dir 750"
has install-ubuntu.sh 'backup-provision.py" "$SYSTEM_LIB_DIR/backup-provision.py"' "provisioning helper root-owned"
has ../../infra/templates/api.service.tpl 'ProtectSystem=strict' "api unit hardened"
has check-secrets.sh 'check_file "$SYSTEM_OPT_DIR/api" 750 root "$SERVICE_USER"' "checker verifies code dir mode"

if (( fails > 0 )); then echo; echo "$fails check(s) failed." >&2; exit 1; fi
echo; echo "All permission checks passed."
