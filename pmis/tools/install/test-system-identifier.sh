#!/usr/bin/env bash
# Proves the installation names are derived from the one identifier registry, not written as
# literals: the current registry gives the current names (so an upgrade keeps its users, folders,
# units and settings file), a different registry value derives different names everywhere, the
# compatibility link is left at a former path without replacing a real folder, and the generated
# identifier file carries the derived names to the scripts installed outside the checkout.
# Needs only bash. The Android application id default is app.workspace.connect (item 330).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
O=$(mktemp -d); trap 'rm -rf "$O"' EXIT
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1" >&2; exit 1; }

# 1. The registry in this checkout derives the names an existing installation already has.
(
  . "$HERE/lib-system-identifier.sh"
  [[ $SYSTEM_IDENTIFIER == Sham ]] || bad "identifier is $SYSTEM_IDENTIFIER"
  [[ $SYSTEM_SLUG == sham && $SYSTEM_ENV_PREFIX == SHAM ]] || bad "slug/prefix"
  [[ $SYSTEM_USER == sham && $SYSTEM_MINIO_USER == sham-minio ]] || bad "service users"
  [[ $SYSTEM_CONF_DIR == /etc/sham && $SYSTEM_STATE_DIR == /var/lib/sham && $SYSTEM_BACKUP_DIR == /var/backups/sham ]] || bad "state folders"
  [[ $SYSTEM_LIB_DIR == /usr/local/lib/sham && $SYSTEM_OPT_DIR == /opt/sham && $SYSTEM_WEB_DIR == /var/www/sham && $SYSTEM_TLS_DIR == /etc/ssl/sham ]] || bad "install folders"
  [[ $SYSTEM_ENV_FILE == /etc/sham/sham.env && $SYSTEM_SITE_FILE == /etc/nginx/sites-available/sham ]] || bad "settings file and site"
  [[ $SYSTEM_PGBACKREST_DIR == /etc/pgbackrest && $SYSTEM_UNIT_DIR == /etc/systemd/system && $SYSTEM_API_UNIT == sham-api && $SYSTEM_MINIO_UNIT == sham-minio && $SYSTEM_FILES_BACKUP_UNIT == sham-files-backup && $SYSTEM_DB_JOB_PREFIX == sham-db ]] || bad "units"
  [[ $SYSTEM_DB_NAME_DEFAULT == sham && $SYSTEM_STANZA_DEFAULT == sham && $SYSTEM_LICENSE_PREFIX == SHAM ]] || bad "new-install defaults"
  [[ $SYSTEM_DESCRIPTION == 'PMO/PMIS' ]] || bad "visible description"
  system_write_identifier_env "$O/system-identifier.env"
  grep -q '^SYSTEM_SLUG=sham$' "$O/system-identifier.env" && grep -q '^SYSTEM_API_UNIT=sham-api$' "$O/system-identifier.env" || bad "generated identifier file"
)
ok "current registry derives the current installation names"

# 2. A different registry value derives every name from that value (nothing is a literal).
cat > "$O/registry.ts" <<'TS'
export const SYSTEM_IDENTIFIER = 'Example' as const;
TS
(
  SYSTEM_IDENTIFIER_FILE="$O/registry.ts" SYSTEM_IDENTIFIER_FILE_OVERRIDE=1 . "$HERE/lib-system-identifier.sh"
  [[ $SYSTEM_IDENTIFIER == Example && $SYSTEM_SLUG == example && $SYSTEM_ENV_PREFIX == EXAMPLE ]] || bad "example slug/prefix"
  [[ $SYSTEM_USER == example && $SYSTEM_MINIO_USER == example-minio && $SYSTEM_CONF_DIR == /etc/example ]] || bad "example user/folder"
  [[ $SYSTEM_ENV_FILE == /etc/example/example.env && $SYSTEM_API_UNIT == example-api && $SYSTEM_LICENSE_PREFIX == EXAMPLE ]] || bad "example file/unit/license"
)
ok "a different registry value derives different names everywhere"

# 3. Compatibility link: left at the former path, repointed when it is a link, and a real folder
#    at the former path is never replaced.
mkdir -p "$O/current" "$O/real"
(
  . "$HERE/lib-system-identifier.sh"
  system_compat_link "$O/current" "$O/former"
  [[ -L $O/former && $(readlink "$O/former") == "$O/current" ]] || bad "compat link created"
  system_compat_link "$O/current" "$O/former"
  [[ -L $O/former ]] || bad "compat link idempotent"
  if system_compat_link "$O/current" "$O/real" 2>/dev/null; then bad "real folder replaced"; fi
  [[ -d $O/real && ! -L $O/real ]] || bad "real folder untouched"
)
ok "compatibility link for upgraded paths"

# 4. A registry without the definition, or a drifted twin, stops the derivation.
echo 'export const OTHER = 1;' > "$O/bad.ts"
if ( SYSTEM_IDENTIFIER_FILE="$O/bad.ts" SYSTEM_IDENTIFIER_FILE_OVERRIDE=1 . "$HERE/lib-system-identifier.sh" ) 2>/dev/null; then
  bad "missing definition accepted"
fi
ok "missing registry definition refused"

# 5. The Android application id default is unchanged; Settings > Connect > Mobile
# may stamp another bundle id into a build through CONNECT_BUNDLE_ID.
grep -q "appId: process.env.CONNECT_BUNDLE_ID || 'app.workspace.connect'" "$ROOT/apps/web/capacitor.config.ts" || bad "android application id"
ok "android application id default app.workspace.connect unchanged, bundle id from settings"

echo "system-identifier: all checks passed"
