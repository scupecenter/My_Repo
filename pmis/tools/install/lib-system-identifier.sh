#!/usr/bin/env bash
# PMO/PMIS installer: the one internal code identifier and every installation name derived from it.
# Source it: . lib-system-identifier.sh
#
# The identifier itself is defined once, in code, in apps/api/src/settings/system-identifier.ts
# (SYSTEM_IDENTIFIER), with a byte-identical twin in packages/contracts/src/shared/. This library
# reads that registry and derives the installation names from it: the service users, the folders,
# the settings file, the systemd units, the nginx site and limit zones, the environment-variable
# prefix, the default database name and pgBackRest stanza of a new installation, and the license
# key prefix. No installer script writes those names as literals of its own.
#
# It is not the display name: ui.product_name in Settings is independent and a manager may change
# it; nothing here reads or writes it. Visible descriptions say PMO/PMIS (SYSTEM_DESCRIPTION).
#
# Upgrade compatibility: the derived names are the names an existing installation already has, so
# an upgrade keeps its users, folders, units and settings file in place. Installations from before
# the current layout are brought forward by migrate-layout.sh, which leaves a symbolic link at each
# former folder path and accepts the former environment-variable names as fallbacks (legacy_env in
# install-ubuntu.sh, db-common.sh); the pgBackRest stanza and the database name of an existing
# server are kept as they are. system_compat_link below is the same link rule for any other
# generated path: a link is left at the former path, a real folder is never replaced.
#
# Test hooks: SYSTEM_IDENTIFIER_FILE names the registry file to read instead of the one in this
# checkout (test-system-identifier.sh uses it to prove the derivation, not the current value).

_system_identifier_lib_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
_system_identifier_root="$(cd "$_system_identifier_lib_dir/../.." && pwd)"
SYSTEM_IDENTIFIER_FILE=${SYSTEM_IDENTIFIER_FILE:-"$_system_identifier_root/apps/api/src/settings/system-identifier.ts"}
_system_identifier_twin="$_system_identifier_root/packages/contracts/src/shared/system-identifier.ts"

if [[ ! -r $SYSTEM_IDENTIFIER_FILE ]]; then
  echo "lib-system-identifier: cannot read the identifier registry: $SYSTEM_IDENTIFIER_FILE" >&2
  return 1 2>/dev/null || exit 1
fi
# The twin must stay byte-identical; a drifted twin means the one definition is broken, so stop.
if [[ -z ${SYSTEM_IDENTIFIER_FILE_OVERRIDE:-} && -r $_system_identifier_twin ]] && ! cmp -s "$SYSTEM_IDENTIFIER_FILE" "$_system_identifier_twin"; then
  echo "lib-system-identifier: the identifier registry and its contracts twin differ; refusing to derive installation names." >&2
  return 1 2>/dev/null || exit 1
fi
SYSTEM_IDENTIFIER="$(sed -n "s/^export const SYSTEM_IDENTIFIER = '\([A-Za-z][A-Za-z0-9]*\)' as const;$/\1/p" "$SYSTEM_IDENTIFIER_FILE" | head -1)"
if [[ -z $SYSTEM_IDENTIFIER ]]; then
  echo "lib-system-identifier: no SYSTEM_IDENTIFIER definition found in $SYSTEM_IDENTIFIER_FILE" >&2
  return 1 2>/dev/null || exit 1
fi

SYSTEM_SLUG="$(printf '%s' "$SYSTEM_IDENTIFIER" | tr '[:upper:]' '[:lower:]')"
SYSTEM_ENV_PREFIX="$(printf '%s' "$SYSTEM_IDENTIFIER" | tr '[:lower:]' '[:upper:]')"
# Visible description of the system in unit descriptions and installer text. Never the identifier.
SYSTEM_DESCRIPTION='PMO/PMIS'

SYSTEM_USER="$SYSTEM_SLUG"
SYSTEM_MINIO_USER="$SYSTEM_SLUG-minio"
SYSTEM_CONF_DIR="/etc/$SYSTEM_SLUG"
SYSTEM_STATE_DIR="/var/lib/$SYSTEM_SLUG"
SYSTEM_BACKUP_DIR="/var/backups/$SYSTEM_SLUG"
SYSTEM_LIB_DIR="/usr/local/lib/$SYSTEM_SLUG"
SYSTEM_OPT_DIR="/opt/$SYSTEM_SLUG"
SYSTEM_WEB_DIR="/var/www/$SYSTEM_SLUG"
SYSTEM_TLS_DIR="/etc/ssl/$SYSTEM_SLUG"
SYSTEM_ENV_FILE_NAME="$SYSTEM_SLUG.env"
SYSTEM_ENV_FILE="$SYSTEM_CONF_DIR/$SYSTEM_ENV_FILE_NAME"
SYSTEM_INSTALL_CONF="$SYSTEM_CONF_DIR/install.conf"
SYSTEM_SITE_NAME="$SYSTEM_SLUG"
SYSTEM_SITE_FILE="/etc/nginx/sites-available/$SYSTEM_SITE_NAME"
SYSTEM_LIMITS_FILE="/etc/nginx/conf.d/$SYSTEM_SLUG-limits.conf"
SYSTEM_API_UNIT="$SYSTEM_SLUG-api"
SYSTEM_MINIO_UNIT="$SYSTEM_SLUG-minio"
SYSTEM_FILES_BACKUP_UNIT="$SYSTEM_SLUG-files-backup"
SYSTEM_DB_JOB_PREFIX="$SYSTEM_SLUG-db"
SYSTEM_STORAGE_DIR="$SYSTEM_STATE_DIR/files"
SYSTEM_MINIO_DIR="$SYSTEM_STATE_DIR/minio"
SYSTEM_ANCHOR_DIR="$SYSTEM_STATE_DIR/log-anchors"
SYSTEM_STAGING_DIR="/var/tmp/$SYSTEM_SLUG-files-staging"
SYSTEM_RELOAD_HOOK="reload-nginx-$SYSTEM_SLUG"
# Defaults for a NEW installation only; an existing server keeps its database name and stanza.
SYSTEM_DB_NAME_DEFAULT="$SYSTEM_SLUG"
SYSTEM_STANZA_DEFAULT="$SYSTEM_SLUG"
SYSTEM_LICENSE_PREFIX="$SYSTEM_ENV_PREFIX"
SYSTEM_NGINX_API_ZONE="${SYSTEM_SLUG}_api"
SYSTEM_NGINX_AUTH_ZONE="${SYSTEM_SLUG}_auth"
SYSTEM_NGINX_CONN_ZONE="${SYSTEM_SLUG}_conn"
SYSTEM_NGINX_SSL_CACHE="${SYSTEM_ENV_PREFIX}SSL"
# The derived names above are the interface for the scripts that source this library.
export SYSTEM_DESCRIPTION SYSTEM_INSTALL_CONF SYSTEM_SITE_FILE SYSTEM_LIMITS_FILE SYSTEM_STORAGE_DIR SYSTEM_MINIO_DIR SYSTEM_ANCHOR_DIR SYSTEM_RELOAD_HOOK SYSTEM_DB_NAME_DEFAULT SYSTEM_STANZA_DEFAULT SYSTEM_LICENSE_PREFIX SYSTEM_NGINX_API_ZONE SYSTEM_NGINX_AUTH_ZONE SYSTEM_NGINX_CONN_ZONE SYSTEM_NGINX_SSL_CACHE

# system_compat_link <current-path> <former-path>: leave a symbolic link at the former path so a
# script or command line that still uses it keeps working after an upgrade. A real file or folder
# at the former path is never replaced; an existing link is pointed at the current path.
system_compat_link() {
  local current=$1 former=$2
  [[ $current != "$former" ]] || return 0
  if [[ -L $former ]]; then ln -sfn "$current" "$former"; return 0; fi
  if [[ -e $former ]]; then
    echo "system_compat_link: $former exists and is not a link; leaving it as it is." >&2
    return 1
  fi
  ln -s "$current" "$former"
}

# system_write_identifier_env <file>: record the derived names for the scripts installed outside
# the checkout (the backup scripts in SYSTEM_LIB_DIR run without the registry file). Written by
# the installer from the registry above; the installed scripts read it and fall back to the
# current names when it is absent (an installation made before this file existed).
system_write_identifier_env() {
  local dest=$1
  {
    printf '# Generated by the installer from the internal code identifier registry\n'
    printf '# (apps/api/src/settings/system-identifier.ts). Do not edit by hand.\n'
    printf 'SYSTEM_IDENTIFIER=%s\n' "$SYSTEM_IDENTIFIER"
    printf 'SYSTEM_SLUG=%s\n' "$SYSTEM_SLUG"
    printf 'SYSTEM_ENV_PREFIX=%s\n' "$SYSTEM_ENV_PREFIX"
    printf 'SYSTEM_USER=%s\n' "$SYSTEM_USER"
    printf 'SYSTEM_MINIO_USER=%s\n' "$SYSTEM_MINIO_USER"
    printf 'SYSTEM_CONF_DIR=%s\n' "$SYSTEM_CONF_DIR"
    printf 'SYSTEM_STATE_DIR=%s\n' "$SYSTEM_STATE_DIR"
    printf 'SYSTEM_BACKUP_DIR=%s\n' "$SYSTEM_BACKUP_DIR"
    printf 'SYSTEM_LIB_DIR=%s\n' "$SYSTEM_LIB_DIR"
    printf 'SYSTEM_OPT_DIR=%s\n' "$SYSTEM_OPT_DIR"
    printf 'SYSTEM_WEB_DIR=%s\n' "$SYSTEM_WEB_DIR"
    printf 'SYSTEM_TLS_DIR=%s\n' "$SYSTEM_TLS_DIR"
    printf 'SYSTEM_ENV_FILE=%s\n' "$SYSTEM_ENV_FILE"
    printf 'SYSTEM_API_UNIT=%s\n' "$SYSTEM_API_UNIT"
    printf 'SYSTEM_MINIO_UNIT=%s\n' "$SYSTEM_MINIO_UNIT"
    printf 'SYSTEM_FILES_BACKUP_UNIT=%s\n' "$SYSTEM_FILES_BACKUP_UNIT"
    printf 'SYSTEM_DB_JOB_PREFIX=%s\n' "$SYSTEM_DB_JOB_PREFIX"
    printf 'SYSTEM_STAGING_DIR=%s\n' "$SYSTEM_STAGING_DIR"
  } > "$dest"
}
