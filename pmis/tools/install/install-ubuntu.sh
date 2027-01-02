#!/usr/bin/env bash
# PMO/PMIS: interactive installer and upgrader for Ubuntu 22.04 / 24.04.
#
# Installs what the repository can run today (see HANDOVER.md §2 and ADR 0012):

#   - PostgreSQL 16 with the PMO/PMIS database, the sham_app role and every migration not applied yet
#   - the API (apps/api, NestJS) as the systemd service $SYSTEM_API_UNIT: local sign-in, users and groups

#   - the first System Admin (asked here, only while none exists)
#   - document storage: a directory on local disk (default) or, optionally, a MinIO server on this machine (installed here, with its bucket
#     and a bucket-only user), see "Document storage" below
#   - optional: ClamAV virus scan of uploads, and a nightly encrypted backup of the stored files (install-clamav.sh, install-file-backup.sh)
#   - the web app (apps/web) served by nginx over HTTPS, built for the real API only (no sample data; SHAM_DEMO=1 builds a demo on purpose)
#
# Every value (address, ports, database name, passwords) is asked here, on the server, and nothing secret is written to
# the repository. Answers are kept in $SYSTEM_INSTALL_CONF, so running it again (after git pull) only needs Enter.
#   sudo bash pmis/tools/install/install-ubuntu.sh          (first time, asks the questions)
#   sudo bash pmis/tools/install/update.sh                  (later updates, no questions)
# Offline (ARCH46-42): OFFLINE_BUNDLE=/path/bundle sudo -E bash pmis/tools/install/install-ubuntu.sh
#   serves every package/Node/npm/MinIO step from the verified bundle (offline-bundle.sh,
#   README-offline.md) and never falls back to the network silently.
set -euo pipefail
_install_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; . "$_install_dir/lib-system-identifier.sh"  # installation names derived from the one identifier registry

# --update: no questions; every answer comes from the previous run (used by update.sh).
AUTO=0; [[ ${1-} == --update ]] && AUTO=1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SYSTEM_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
MIGRATIONS_DIR="$SYSTEM_DIR/apps/api/prisma/migrations"
API_SRC="$SYSTEM_DIR/apps/api"
TEMPLATES="$SYSTEM_DIR/infra/templates"
# shellcheck source=lib-render.sh
. "$SCRIPT_DIR/lib-render.sh"
WEB_DIR="$SYSTEM_DIR/apps/web"
API_ROOT=$SYSTEM_OPT_DIR/api
WEB_ROOT=$SYSTEM_WEB_DIR
CONF_DIR=$SYSTEM_CONF_DIR
CSP_STATE=$CONF_DIR/csp-mode
NGX_CSP_INC=/etc/nginx/$SYSTEM_SLUG-csp.conf
HTTP_STATE=$CONF_DIR/http-headers
NGX_HTTP_INC=/etc/nginx/$SYSTEM_SLUG-http-headers.conf
TLS_DIR=$SYSTEM_TLS_DIR
ACME_ROOT=/var/www/letsencrypt
# Let's Encrypt's directory (certbot). Overridable only for tests on a copy of the tree; the server uses the default.
LE_DIR=${LE_DIR:-/etc/letsencrypt}
SITE=$SYSTEM_SITE_FILE
SERVICE_USER=$SYSTEM_USER
# Protection item 3 (narrower file permissions): shared helpers, see lib-permissions.sh.
# shellcheck source=lib-permissions.sh
source "$SCRIPT_DIR/lib-permissions.sh"
# Migrations the first installer applied without recording them (used only to adopt an older installation).
LEGACY_LAST=0009_identity_writes

say()  { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m!! %s\033[0m\n' "$*"; }
# S7: the old environment variable names are still read when the new ones are not set (deprecated: they go in a later release).
legacy_env() { local new=$1 old=$2; if [[ -z ${!new-} && -n ${!old-} ]]; then printf -v "$new" '%s' "${!old}"; warn "$old is deprecated, use $new"; fi; }
legacy_env SHAM_DEMO GSDN_DEMO
legacy_env SHAM_SKIP_PRE_UPDATE_BACKUP GSDN_SKIP_PRE_UPDATE_BACKUP
legacy_env SHAM_UNATTENDED GSDN_UNATTENDED
die()  { printf '\033[1;31mxx %s\033[0m\n' "$*" >&2; exit 1; }

# ---------------------------------------------------------------- offline bundle (ARCH46-42)
# OFFLINE_BUNDLE=/path/bundle (built and verified by offline-bundle.sh, see README-offline.md):
# every package, Node, npm and MinIO step below is served from the bundle and NO step falls
# back to the network silently: a missing part aborts with the part named. The bundle is
# verified (fingerprints, required parts, Ubuntu release and architecture) before any change.
# Unset = the normal online install, unchanged. The sub-installers (ClamAV, file/db backup)
# read the same variable from the environment this script exports.
OFFLINE_BUNDLE=${OFFLINE_BUNDLE:-}
OFFLINE_APT_DONE=0
if [[ -n $OFFLINE_BUNDLE ]]; then
  [[ -d $OFFLINE_BUNDLE ]] || die "OFFLINE_BUNDLE is not a directory: $OFFLINE_BUNDLE (build one with pmis/tools/install/offline-bundle.sh build, see pmis/tools/install/README-offline.md)"
  OFFLINE_BUNDLE=$(cd "$OFFLINE_BUNDLE" && pwd)
  bash "$SCRIPT_DIR/offline-bundle.sh" verify "$OFFLINE_BUNDLE" || die "The offline bundle at $OFFLINE_BUNDLE did not verify (fingerprint mismatch or a required part is missing). Nothing was installed."
  _bundle_arch=$(sed -n 's/.*"arch":"\([^"]*\)".*/\1/p' "$OFFLINE_BUNDLE/BUNDLE.json")
  _bundle_ubuntu=$(sed -n 's/.*"ubuntu":"\([^"]*\)".*/\1/p' "$OFFLINE_BUNDLE/BUNDLE.json")
  [[ -z $_bundle_arch || $_bundle_arch == "$(dpkg --print-architecture)" ]] || die "The offline bundle is for architecture $_bundle_arch, this server is $(dpkg --print-architecture). Build a bundle on the same architecture."
  if [[ -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    . /etc/os-release
    [[ -z $_bundle_ubuntu || $_bundle_ubuntu == unknown || $_bundle_ubuntu == "${VERSION_CODENAME:-}" ]] || die "The offline bundle is for Ubuntu $_bundle_ubuntu, this server is ${VERSION_CODENAME:-unknown}. Build a bundle on the same Ubuntu release."
  fi
  export OFFLINE_BUNDLE DEBIAN_FRONTEND=noninteractive
  export npm_config_cache="$OFFLINE_BUNDLE/npm-cache" npm_config_offline=true npm_config_audit=false npm_config_fund=false
  echo "Offline install from bundle $OFFLINE_BUNDLE (no network step; a missing part aborts by name)."
fi
# apt through the bundle: the first call installs every bundled .deb in one --no-download
# transaction (dependencies resolve inside the bundle or the install aborts); later calls only
# prove the named packages are present, so a package the bundle does not carry aborts by name
# instead of reaching for the network.
apt_install() {
  if [[ -z $OFFLINE_BUNDLE ]]; then apt-get install -y -qq "$@"; return; fi
  if (( ! OFFLINE_APT_DONE )); then
    apt-get install -y -qq --no-download "$OFFLINE_BUNDLE"/apt/*.deb || die "Installing the bundled packages failed (a dependency is missing from $OFFLINE_BUNDLE/apt). Nothing was downloaded; rebuild the bundle on a connected machine of the same Ubuntu release and architecture, including dependencies."
    OFFLINE_APT_DONE=1
  fi
  local pkg
  for pkg in "$@"; do
    dpkg -s "$pkg" >/dev/null 2>&1 || die "The offline bundle does not provide the package $pkg. Rebuild the bundle including it, or run the online install."
  done
}
apt_update() {
  if [[ -n $OFFLINE_BUNDLE ]]; then echo "   Offline: apt lists are not refreshed (bundled packages only)."; return; fi
  apt-get update -qq
}
# npm through the bundled cache only; a package missing from the cache aborts, never downloads.
npm_ci() {
  if [[ -n $OFFLINE_BUNDLE ]]; then npm ci --offline --cache "$OFFLINE_BUNDLE/npm-cache" --no-audit --no-fund
  else npm ci --no-audit --no-fund; fi
}

# ask VAR "Question" [default]
ask() {
  local __var=$1 __q=$2 __def=${3-} __ans
  if (( AUTO )); then
    [[ -n $__def ]] || die "No previous answer for \"$__q\". Run install-ubuntu.sh once without --update."
    echo "$__q: $__def"; printf -v "$__var" '%s' "$__def"; return
  fi
  if [[ -n $__def ]]; then read -rp "$__q [$__def]: " __ans; else read -rp "$__q: " __ans; fi
  __ans=${__ans:-$__def}
  [[ -n $__ans ]] || die "A value is required: $__q"
  printf -v "$__var" '%s' "$__ans"
}

# ask_opt VAR "Question" [default]: may stay empty
ask_opt() {
  local __var=$1 __q=$2 __def=${3-} __ans
  (( AUTO )) && { printf -v "$__var" '%s' "$__def"; return; }
  read -rp "$__q${__def:+ [$__def]} (optional): " __ans
  printf -v "$__var" '%s' "${__ans:-$__def}"
}

# ask_secret VAR "Question" [allow_generate]: hidden input, asked twice; empty generates a random one when allowed.
ask_secret() {
  local __var=$1 __q=$2 __gen=${3-1} __a __b
  (( AUTO )) && die "\"$__q\" needs an answer. Run install-ubuntu.sh once without --update."
  if (( __gen )); then read -rsp "$__q (leave empty to generate one): " __a; else read -rsp "$__q: " __a; fi; echo
  if [[ -z $__a ]]; then
    (( __gen )) || die "A value is required."
    __a=$(openssl rand -base64 24 | tr -d '/+=' | cut -c1-24)
    echo "   Generated. It will be saved in $SYSTEM_ENV_FILE (not readable by other users)."
  else
    read -rsp "   Repeat: " __b; echo
    [[ $__a == "$__b" ]] || die "The two entries do not match."
    (( ${#__a} >= 12 )) || die "Use at least 12 characters."
  fi
  printf -v "$__var" '%s' "$__a"
}

ask_yes() { local a; read -rp "$1 [y/N]: " a; [[ $a =~ ^[Yy] ]]; }
ask_no()  { (( AUTO )) && return 0; local a; read -rp "$1 [Y/n]: " a; [[ ! $a =~ ^[Nn] ]]; }

is_port() { [[ $1 =~ ^[0-9]+$ ]] && (( $1 >= 1 && $1 <= 65535 )); }
port_busy() {
  if command -v ss >/dev/null; then ss -ltnH "( sport = :$1 )" | grep -q .
  else (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; fi
}

# ---------------------------------------------------------------- existing Let's Encrypt certificate (TLS option 4)
# The certificate stays where certbot keeps it and is renewed by certbot; nginx reads it in place (no copy).
# BEGIN le-existing (tools/install/test-le-existing.sh extracts this block; keep the markers)
le_names() {
  local d n
  for d in "$LE_DIR"/live/*/; do
    [[ -d $d ]] || continue
    n=$(basename "$d"); [[ $n == README ]] && continue
    printf '%s\n' "$n"
  done
}

# le_covers CERT HOST: true when the certificate matches HOST (a domain or an IP address)
le_covers() {
  local cert=$1 host=$2
  if [[ $host =~ ^[0-9]+(\.[0-9]+){3}$ ]]; then
    openssl x509 -noout -checkip "$host" -in "$cert" 2>/dev/null | grep -q 'does match'
  else
    openssl x509 -noout -checkhost "$host" -in "$cert" 2>/dev/null | grep -q 'does match'
  fi
}

# le_choose: sets TLS_LE_NAME. Interactive: a numbered list, then a number or a name. Non-interactive: the TLS_LE_NAME variable.
le_choose() {
  local names=() n i def
  if (( NONINT_TLS )); then
    [[ -n ${TLS_LE_NAME:-} ]] || die "Set TLS_LE_NAME to the name of the certificate under $LE_DIR/live/."
    return 0
  fi
  mapfile -t names < <(le_names)
  if (( ! AUTO )); then
    if (( ${#names[@]} == 0 )); then
      die "No certificates under $LE_DIR/live/. Choose option 1 (new Let's Encrypt certificate) or option 2 (your own files)."
    fi
    echo "Certificates under $LE_DIR/live/:"
    i=1; for n in "${names[@]}"; do echo "  $i) $n"; i=$((i + 1)); done
  fi
  def=${PREV_LE_NAME:-}
  if [[ -z $def ]] && (( ${#names[@]} > 0 )); then def=${names[0]}; fi
  ask TLS_LE_NAME "Certificate name (a number from the list, or a name)" "$def"
  if [[ $TLS_LE_NAME =~ ^[0-9]+$ ]] && (( TLS_LE_NAME >= 1 && TLS_LE_NAME <= ${#names[@]} )); then
    TLS_LE_NAME=${names[TLS_LE_NAME - 1]}
  fi
}

# le_check NAME HOST: dies unless the certificate NAME exists, is valid now, matches its key and covers HOST.
le_check() {
  local name=$1 host=$2 cert key
  [[ $name =~ ^[A-Za-z0-9._-]+$ && $name != . && $name != .. ]] || die "Not a certificate name: $name"
  cert=$LE_DIR/live/$name/fullchain.pem; key=$LE_DIR/live/$name/privkey.pem
  [[ -r $cert && -r $key ]] || die "No fullchain.pem and privkey.pem under $LE_DIR/live/$name (the installer must run as root)."
  openssl x509 -checkend 0 -noout -in "$cert" >/dev/null 2>&1 \
    || die "The certificate $name has expired, or is not a certificate. Renew it first: certbot renew --cert-name $name"
  [[ $(openssl x509 -noout -pubkey -in "$cert" 2>/dev/null) == "$(openssl pkey -pubout -in "$key" 2>/dev/null)" ]] \
    || die "The private key $key does not belong to $cert."
  echo "   Subject: $(openssl x509 -noout -subject -in "$cert" | sed 's/^subject= *//')"
  echo "   SAN:     $(openssl x509 -noout -ext subjectAltName -in "$cert" 2>/dev/null | tail -n +2 | sed 's/^ *//' || true)"
  echo "   Expires: $(openssl x509 -noout -enddate -in "$cert" | sed 's/^notAfter=//')"
  le_covers "$cert" "$host" || die "The certificate $name does not cover $host. Choose a name that the certificate covers."
}

# le_renewal_hook: certbot runs it after each renewal so nginx reloads the new file. Never overwrites another hook.
le_renewal_hook() {
  local dir="$LE_DIR/renewal-hooks/deploy" body f
  body=$'#!/bin/sh\nsystemctl reload nginx'
  install -d "$dir"
  for f in "$dir/reload-nginx" "$dir/$SYSTEM_RELOAD_HOOK"; do
    if [[ -e $f || -L $f ]]; then
      if [[ $(cat "$f" 2>/dev/null) == "$body" ]]; then
        chmod 700 "$f"; echo "   Renewal hook already in place: $f"; return 0
      fi
      continue
    fi
    printf '%s\n' "$body" > "$f"; chmod 700 "$f"
    echo "   Renewal hook installed: $f (nginx is reloaded after each renewal)"
    return 0
  done
  die "Both $dir/reload-nginx and $dir/$SYSTEM_RELOAD_HOOK exist with other content. Add 'systemctl reload nginx' to one of them yourself, then run the installer again."
}
# END le-existing

# ---------------------------------------------------------------- preflight
[[ $EUID -eq 0 ]] || die "Run as root: sudo bash $0"
# An installation is brought to the current layout first; nothing happens on a new server or one already at the current layout.
bash "$SCRIPT_DIR/migrate-layout.sh"
[[ -r /etc/os-release ]] && . /etc/os-release
[[ ${ID:-} == ubuntu ]] || die "This script supports Ubuntu only (found: ${PRETTY_NAME:-unknown})."
[[ -d $MIGRATIONS_DIR && -f $WEB_DIR/package.json ]] || die "Run it from inside the repository checkout ($SYSTEM_DIR looks wrong)."
[[ -f $API_SRC/package.json ]] || die "The API code ($API_SRC) is not in this checkout yet. Nothing was changed; run git pull later and try again."
command -v openssl >/dev/null || apt_install openssl

# ---------------------------------------------------------------- previous answers
# Saved answers first; for an installation made before install.conf existed, read nginx and $SYSTEM_ENV_FILE_NAME.
PREV_SERVER_NAME='' PREV_HTTPS_PORT='' PREV_HTTP_PORT='' PREV_CERT_PATH='' PREV_KEY_PATH='' PREV_DB_NAME='' PREV_DB_PORT=''
PREV_DB_PASSWORD='' PREV_API_PORT='' PREV_LOG_HMAC_KEY='' PREV_TOTP_ENC_KEY='' PREV_FILE_ENC_KEY='' PREV_PMIS_CONTEXT_KEY=''
PREV_STORAGE_MODE='' PREV_STORAGE_DIR='' PREV_MINIO_PORT='' PREV_MINIO_DIR='' PREV_S3_ACCESS_KEY='' PREV_S3_SECRET_KEY='' PREV_MINIO_ROOT_PASSWORD=''
PREV_TLS_MODE='' PREV_LE_NAME='' PREV_CSP_MODE='' PREV_HSTS_INCLUDE_SUBDOMAINS=''
PREV_PERMISSIONS_POLICY='' PREV_COOP_VALUE='' PREV_COEP_VALUE='' PREV_CORP_VALUE='' PREV_CORS_ALLOWED_ORIGINS=''
if [[ -r $CONF_DIR/install.conf ]]; then
  # shellcheck disable=SC1091
  . "$CONF_DIR/install.conf"
fi
if [[ -r $SITE ]]; then
  [[ -n $PREV_SERVER_NAME ]] || PREV_SERVER_NAME=$(awk '/server_name/ {gsub(";",""); print $2; exit}' "$SITE")
  [[ -n $PREV_HTTP_PORT ]]   || PREV_HTTP_PORT=$(awk '/listen/ && !/ssl/ {gsub(";",""); print $2; exit}' "$SITE")
  [[ -n $PREV_HTTPS_PORT ]]  || PREV_HTTPS_PORT=$(awk '/listen/ && /ssl/ {gsub(";",""); print $2; exit}' "$SITE")
  # The certificate in use is always read from the live nginx site.
  PREV_CERT_PATH=$(awk '/ssl_certificate / {gsub(";",""); print $2; exit}' "$SITE")
  PREV_KEY_PATH=$(awk '/ssl_certificate_key/ {gsub(";",""); print $2; exit}' "$SITE")
  # A site already pointing into $LE_DIR/live/<name>/ (set by hand, or by option 1) is option 4 even without install.conf.
  if [[ -z $PREV_TLS_MODE && $PREV_CERT_PATH == "$LE_DIR"/live/*/fullchain.pem ]]; then
    PREV_TLS_MODE=le-existing
    PREV_LE_NAME=${PREV_CERT_PATH#"$LE_DIR/live/"}; PREV_LE_NAME=${PREV_LE_NAME%/fullchain.pem}
  fi
fi
if [[ -r $SYSTEM_ENV_FILE ]]; then
  _url=$(sed -n 's/^DATABASE_URL=//p' "$SYSTEM_ENV_FILE")
  if [[ -n $_url ]]; then
    # Secrets go through stdin, never argv (visible to every local user in ps).
    read -r PREV_DB_PORT PREV_DB_NAME PREV_DB_PASSWORD < <(python3 -c '
import sys, urllib.parse as u
p = u.urlsplit(sys.stdin.read().strip()); print(p.port or 5432, p.path.lstrip("/"), u.unquote(p.password or ""))' <<<"$_url")
  fi
  PREV_LOG_HMAC_KEY=$(sed -n 's/^LOG_HMAC_KEY=//p' "$SYSTEM_ENV_FILE")
  PREV_TOTP_ENC_KEY=$(sed -n 's/^TOTP_ENC_KEY=//p' "$SYSTEM_ENV_FILE")
  PREV_INTEGRATION_ENC_KEY=$(sed -n 's/^INTEGRATION_ENC_KEY=//p' "$SYSTEM_ENV_FILE")
  PREV_PMIS_CONTEXT_KEY=$(sed -n 's/^PMIS_CONTEXT_KEY=//p' "$SYSTEM_ENV_FILE")
  PREV_FILE_ENC_KEY=$(sed -n 's/^FILE_ENC_KEY=//p' "$SYSTEM_ENV_FILE")
  PREV_API_PORT=${PREV_API_PORT:-$(sed -n 's/^PORT=//p' "$SYSTEM_ENV_FILE")}
  PREV_S3_ACCESS_KEY=$(sed -n 's/^S3_ACCESS_KEY=//p' "$SYSTEM_ENV_FILE")
  PREV_S3_SECRET_KEY=$(sed -n 's/^S3_SECRET_KEY=//p' "$SYSTEM_ENV_FILE")
  # an installation made before document storage existed has neither STORAGE_DIR nor S3_*: it gets local disk
  if [[ -z $PREV_STORAGE_MODE && -n $PREV_S3_ACCESS_KEY ]]; then PREV_STORAGE_MODE=minio; fi
  [[ -n $PREV_STORAGE_DIR ]] || PREV_STORAGE_DIR=$(sed -n 's/^STORAGE_DIR=//p' "$SYSTEM_ENV_FILE")
fi
if [[ -r $CONF_DIR/minio.env ]]; then
  PREV_MINIO_ROOT_PASSWORD=$(sed -n 's/^MINIO_ROOT_PASSWORD=//p' "$CONF_DIR/minio.env")
fi
UPGRADE=0; [[ -n $PREV_DB_NAME ]] && UPGRADE=1

cat <<EOF

GSDN Workspace installer
Repository: $SYSTEM_DIR
Ubuntu:     $PRETTY_NAME
Mode:       $( (( UPGRADE )) && echo "upgrade of the existing installation (previous answers are the defaults)" || echo "new installation" )

Answer the questions below. Press Enter to accept the value in [brackets].
EOF

# ---------------------------------------------------------------- questions
say "1/6 Server address"
DEFAULT_IP=$(hostname -I 2>/dev/null | awk '{print $1}')
echo "Enter the domain name if you have one (for example pmis.example.ly), or the server IP."
ask SERVER_NAME "Domain or IP" "${PREV_SERVER_NAME:-$DEFAULT_IP}"
if [[ $SERVER_NAME =~ ^[0-9]+(\.[0-9]+){3}$ ]]; then IS_IP=1; else IS_IP=0; fi
ask HTTPS_PORT "HTTPS port" "${PREV_HTTPS_PORT:-443}"
ask HTTP_PORT  "HTTP port (redirects to HTTPS)" "${PREV_HTTP_PORT:-80}"
is_port "$HTTPS_PORT" && is_port "$HTTP_PORT" || die "Ports must be numbers between 1 and 65535."

say "2/6 HTTPS certificate"
echo "The web app needs HTTPS: browsers refuse its service worker on plain HTTP or with an untrusted certificate."
HAVE_CERT=0
if [[ -n $PREV_CERT_PATH && -r $PREV_CERT_PATH && -n $PREV_KEY_PATH && -r $PREV_KEY_PATH && $SERVER_NAME == "$PREV_SERVER_NAME" ]]; then
  HAVE_CERT=1
  echo "  0) Keep the current certificate ($PREV_CERT_PATH)"
fi
echo "  1) Let's Encrypt  (needs a public domain pointing to this server and port 80 reachable)"
echo "  2) My own certificate files (for example from your internal CA)"
echo "  3) Self-signed    (you must then install the certificate as trusted on every client PC)"
echo "  4) A Let's Encrypt certificate already on this server, used in place (no copy: certbot renewals reach GSDN Workspace)"
if (( HAVE_CERT )); then DEF_TLS=0; elif [[ $PREV_TLS_MODE == le-existing ]]; then DEF_TLS=4; elif (( IS_IP )); then DEF_TLS=3; else DEF_TLS=1; fi
# Non-interactive: TLS_MODE=0..4 (or le-existing) skips this question. Option 4 also needs TLS_LE_NAME=<name>.
# Example: sudo env TLS_MODE=le-existing TLS_LE_NAME=pmis.example.ly bash pmis/tools/install/install-ubuntu.sh
NONINT_TLS=0
if [[ -n ${TLS_MODE:-} ]]; then
  NONINT_TLS=1
  [[ $TLS_MODE == le-existing ]] && TLS_MODE=4
  echo "Certificate choice from the environment: $TLS_MODE"
else
  ask TLS_MODE "Choose" "$DEF_TLS"
fi
case $TLS_MODE in
  0) (( HAVE_CERT )) || die "There is no current certificate to keep." ;;
  1) [[ -z $OFFLINE_BUNDLE ]] || die "Let's Encrypt needs the network (ACME), so it cannot run from an offline bundle. Choose your own certificate files (2), a self-signed certificate (3), or an existing certificate (4), then run the installer again."
     (( IS_IP )) && die "Let's Encrypt does not issue certificates for an IP address."
     [[ $HTTP_PORT == 80 ]] || die "Let's Encrypt needs the HTTP port to be 80."
     ask LE_EMAIL "Email for Let's Encrypt expiry notices" ;;
  2) ask CERT_FILE "Path to the certificate (full chain, PEM)"
     ask KEY_FILE  "Path to the private key (PEM)"
     [[ -r $CERT_FILE && -r $KEY_FILE ]] || die "Cannot read the certificate or key file." ;;
  3) ;;
  4) le_choose
     # server_name: asked here (default: the certificate name); unattended runs keep the domain from the question above when the certificate covers it
     if (( AUTO )); then :
     elif (( NONINT_TLS )); then
       if [[ $SERVER_NAME != "$TLS_LE_NAME" ]] && le_covers "$LE_DIR/live/$TLS_LE_NAME/fullchain.pem" "$SERVER_NAME"; then :; else SERVER_NAME=$TLS_LE_NAME; fi
     else
       ask SERVER_NAME "Name in the site address (server_name)" "$TLS_LE_NAME"
     fi
     if [[ $SERVER_NAME =~ ^[0-9]+(\.[0-9]+){3}$ ]]; then IS_IP=1; else IS_IP=0; fi
     le_check "$TLS_LE_NAME" "$SERVER_NAME" ;;
  *) die "Unknown choice: $TLS_MODE" ;;
esac
# What is remembered for the next run (the name only; the files stay where certbot keeps them)
SAVED_TLS_MODE=''; SAVED_LE_NAME=''
if [[ $TLS_MODE == 4 ]]; then
  SAVED_TLS_MODE=le-existing; SAVED_LE_NAME=$TLS_LE_NAME
elif [[ $TLS_MODE == 0 && $PREV_TLS_MODE == le-existing ]]; then
  SAVED_TLS_MODE=le-existing; SAVED_LE_NAME=$PREV_LE_NAME
fi

say "3/6 Database (PostgreSQL 16, listens on localhost only)"
# Other PostgreSQL clusters on this server are left alone; The system gets its own 16/main cluster.
PG16_PORT=$(awk '/^port *=/ {print $3}' /etc/postgresql/16/main/postgresql.conf 2>/dev/null || true)
if command -v pg_lsclusters >/dev/null && pg_lsclusters -h 2>/dev/null | grep -q .; then
  echo "PostgreSQL clusters already on this server (only 16/main is used by GSDN Workspace):"
  pg_lsclusters | sed 's/^/   /'
fi
if [[ -n $PG16_PORT ]]; then
  DEFAULT_DB_PORT=$PG16_PORT
else
  DEFAULT_DB_PORT=5432
  while port_busy "$DEFAULT_DB_PORT"; do DEFAULT_DB_PORT=$((DEFAULT_DB_PORT + 1)); done
fi
ask DB_NAME "Database name" "${PREV_DB_NAME:-$SYSTEM_DB_NAME_DEFAULT}"
ask DB_PORT "PostgreSQL 16 port" "${PREV_DB_PORT:-$DEFAULT_DB_PORT}"
is_port "$DB_PORT" || die "Invalid port."
if [[ $DB_PORT != "${PG16_PORT:-}" ]] && port_busy "$DB_PORT"; then
  die "Port $DB_PORT is already used by another service. Choose a free port."
fi
[[ $DB_NAME =~ ^[a-z_][a-z0-9_]*$ ]] || die "Use lowercase letters, digits and _ only."
echo "The application role is sham_app (fixed: the migrations grant rights to this name)."
if [[ -n $PREV_DB_PASSWORD ]] && ask_no "Keep the current password of sham_app?"; then
  DB_APP_PASSWORD=$PREV_DB_PASSWORD
else
  ask_secret DB_APP_PASSWORD "Password for database role sham_app"
fi
echo "The PostgreSQL superuser 'postgres' keeps peer login only (sudo -u postgres psql), no password over the network."

say "4/6 API service"
DEFAULT_API_PORT=${PREV_API_PORT:-3000}
if [[ -z $PREV_API_PORT ]]; then while port_busy "$DEFAULT_API_PORT"; do DEFAULT_API_PORT=$((DEFAULT_API_PORT + 1)); done; fi
echo "The API listens on 127.0.0.1 only; nginx forwards /api/ to it."
ask API_PORT "API port" "$DEFAULT_API_PORT"
is_port "$API_PORT" || die "Invalid port."
if [[ $API_PORT != "${PREV_API_PORT:-}" ]] && port_busy "$API_PORT"; then die "Port $API_PORT is already used. Choose a free port."; fi

say "Document storage (uploaded documents and photos)"
echo "Files are kept outside the database, under random names, never in a public place; every download goes through the API and is audited."
echo "  1) A directory on this server's disk (simple; fine for small installations)"
echo "  2) MinIO, an S3-compatible object store installed on this server (listens on 127.0.0.1 only; needs the MinIO programs placed at"
echo "     /usr/local/bin/minio and /usr/local/bin/mc first, or a download address with its sha256 in the environment)"
case ${PREV_STORAGE_MODE:-} in minio) DEF_STORAGE=2 ;; *) DEF_STORAGE=1 ;; esac
ask STORAGE_CHOICE "Choose" "$DEF_STORAGE"
case $STORAGE_CHOICE in
  1) STORAGE_MODE=local
     ask STORAGE_DIR "Directory for the documents" "${PREV_STORAGE_DIR:-$SYSTEM_STORAGE_DIR}"
     [[ $STORAGE_DIR == /* ]] || die "Use an absolute path."
     [[ $STORAGE_DIR =~ ^[A-Za-z0-9_./-]+$ ]] || die "Use letters, digits and _ . / - only in the path." ;;
  2) STORAGE_MODE=minio
     STORAGE_DIR=${PREV_STORAGE_DIR:-$SYSTEM_STORAGE_DIR}   # kept, so documents saved earlier on disk can be copied into the bucket
     ask MINIO_PORT "MinIO port (127.0.0.1)" "${PREV_MINIO_PORT:-9000}"
     is_port "$MINIO_PORT" || die "Invalid port."
     if [[ $MINIO_PORT != "${PREV_MINIO_PORT:-}" ]] && port_busy "$MINIO_PORT"; then die "Port $MINIO_PORT is already used. Choose a free port."; fi
     [[ $((MINIO_PORT + 1)) != "$API_PORT" ]] || die "MinIO also uses port $((MINIO_PORT + 1)) for its console: choose another port."
     ask MINIO_DIR "Directory for the MinIO data" "${PREV_MINIO_DIR:-$SYSTEM_MINIO_DIR}"
     [[ $MINIO_DIR == /* && $MINIO_DIR =~ ^[A-Za-z0-9_./-]+$ ]] || die "Use an absolute path with letters, digits and _ . / - only." ;;
  *) die "Unknown choice: $STORAGE_CHOICE" ;;
esac

say "5/6 First System Admin"
psql_su() { sudo -u postgres env PGOPTIONS="-c client_min_messages=warning" psql -p "$DB_PORT" -v ON_ERROR_STOP=1 -qAt "$@"; }
# SQL string literal for a value sent on stdin (standard_conforming_strings is on: only ' needs doubling).
sql_lit() { local v=${1//\'/\'\'}; printf "'%s'" "$v"; }
source "$SCRIPT_DIR/migration-checksums.sh"
ADMINS=0
if [[ -n $PG16_PORT && $PG16_PORT == "$DB_PORT" ]] && systemctl is-active -q postgresql@16-main 2>/dev/null; then
  ADMINS=$(psql_su -d "$DB_NAME" -c "SELECT count(*) FROM group_members gm JOIN groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active" 2>/dev/null || echo 0)
fi
NEED_ADMIN=0
if (( ADMINS > 0 )); then
  echo "A System Admin already exists ($ADMINS). Create more users from Users & Roles in the app."
else
  NEED_ADMIN=1
  echo "This account signs in to GSDN Workspace first and creates everybody else. Use real details of the admin (not synthetic)."
  ask ADMIN_NAME  "Full name"
  ask ADMIN_EMAIL "Email"
  [[ $ADMIN_EMAIL == *@*.* ]] || die "That does not look like an email."
  ask_opt ADMIN_EMP "Employee ID (4 digits)"
  [[ -z $ADMIN_EMP || $ADMIN_EMP =~ ^[0-9]{4}$ ]] || die "The employee ID is 4 digits."
  ask_opt ADMIN_PHONE "Phone in international format (+2189...)"
  [[ -z $ADMIN_PHONE || $ADMIN_PHONE =~ ^\+[1-9][0-9]{7,14}$ ]] || die "Use the international format, for example +218911234567."
  echo "Password policy: 12 to 128 characters, not containing the email, ID or phone, not a common password."
  ask_secret ADMIN_PASSWORD "Password for this admin" 0
fi

say "6/6 Firewall"
USE_UFW=0
echo "Answer no if other apps on this server use ports besides SSH, HTTP and HTTPS: ufw would block them."
if (( AUTO )); then
  # S-4: an unattended run hardens by default: ufw on (SSH port from SSH_PORT, default 22). UFW=off in the environment turns it off.
  if [[ ${UFW:-on} != off ]]; then
    USE_UFW=1
    SSH_PORT=${SSH_PORT:-22}
    is_port "$SSH_PORT" || die "Invalid port."
  fi
elif ask_yes "Enable the ufw firewall (allow only SSH, HTTP and HTTPS)?"; then
  USE_UFW=1
  ask SSH_PORT "Your SSH port (so you do not lock yourself out)" 22
  is_port "$SSH_PORT" || die "Invalid port."
fi

if (( HTTPS_PORT == 443 )); then APP_URL="https://$SERVER_NAME"; else APP_URL="https://$SERVER_NAME:$HTTPS_PORT"; fi

cat <<EOF

Summary
  Address:        $SERVER_NAME
  App URL:        $APP_URL
  HTTP port:      $HTTP_PORT (redirect)
  Certificate:    $( case $TLS_MODE in 0) echo "keep $PREV_CERT_PATH";; 1) echo "Let's Encrypt ($LE_EMAIL)";; 2) echo "$CERT_FILE";; 3) echo "self-signed";; 4) echo "existing Let's Encrypt $TLS_LE_NAME, in place ($LE_DIR/live/$TLS_LE_NAME)";; esac )

  Database:       $DB_NAME on 127.0.0.1:$DB_PORT, role sham_app
  API:            127.0.0.1:$API_PORT (service $SYSTEM_API_UNIT)

  Documents:      $( [[ $STORAGE_MODE == minio ]] && echo "MinIO on 127.0.0.1:$MINIO_PORT, data in $MINIO_DIR, bucket pmis" || echo "local disk, $STORAGE_DIR" )
  First admin:    $( (( NEED_ADMIN )) && echo "$ADMIN_NAME <$ADMIN_EMAIL>" || echo "already exists" )
  Firewall:       $( (( USE_UFW )) && echo "ufw on, SSH port $SSH_PORT" || echo "not changed" )
EOF
if (( ! AUTO )) && ! ask_yes "Start the installation?"; then
  if (( OFFLINE_APT_DONE )); then die "Cancelled. The bundled base packages were installed; no installation step ran."; fi
  die "Cancelled. Nothing was changed."
fi

# ---------------------------------------------------------------- packages
say "Installing base packages"
export DEBIAN_FRONTEND=noninteractive
apt_update
apt_install curl ca-certificates gnupg lsb-release git python3 nginx openssl

if ! command -v node >/dev/null || (( $(node -p 'process.versions.node.split(".")[0]') < 24 )); then
  if [[ -n $OFFLINE_BUNDLE ]]; then
    # Node from the bundle tarball, unpacked to /usr so /usr/bin/node (the systemd unit) and
    # npm/npx are the bundled ones. No NodeSource, no download.
    say "Installing Node.js from the offline bundle"
    tar -xJf "$OFFLINE_BUNDLE/node/node.tar.xz" -C /usr --strip-components=1 || die "Could not unpack the bundled Node.js ($OFFLINE_BUNDLE/node/node.tar.xz). Nothing was downloaded."
    hash -r
  else
  # Node.js 24 LTS, the major CI tests (NODE_VERSION in .github/workflows/ci.yml), from the NodeSource apt
  # repository. No downloaded script is run as root: the repository signing key is fetched, its fingerprint
  # must equal the pinned one below, and apt then verifies every package against that key (signed-by).
  say "Installing Node.js 24 LTS (NodeSource signed repository)"
  NODE_ARCH=$(dpkg --print-architecture)
  case $NODE_ARCH in amd64|arm64) ;; *) die "NodeSource has no Node.js package for architecture $NODE_ARCH (amd64 and arm64 only). Install Node.js 24 by hand and run this installer again." ;; esac
  NODE_KEY_TMP=$(mktemp)
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key -o "$NODE_KEY_TMP"
  NODE_KEY_FPR=$(gpg --batch --show-keys --with-colons "$NODE_KEY_TMP" | awk -F: '$1 == "fpr" { print $10; exit }')
  if [[ $NODE_KEY_FPR != 6F71F525282841EEDAF851B42F59B5F99B1BE0B4 ]]; then
    rm -f "$NODE_KEY_TMP"
    die "The NodeSource signing key fingerprint is ${NODE_KEY_FPR:-unreadable}, not the pinned 6F71F525282841EEDAF851B42F59B5F99B1BE0B4. Nothing was installed from it."
  fi
  install -d /usr/share/keyrings
  gpg --batch --yes --dearmor -o /usr/share/keyrings/nodesource.gpg "$NODE_KEY_TMP"
  chmod 644 /usr/share/keyrings/nodesource.gpg
  rm -f "$NODE_KEY_TMP" /etc/apt/sources.list.d/nodesource.list
  cat > /etc/apt/sources.list.d/nodesource.sources <<NODE_EOF
Types: deb
URIs: https://deb.nodesource.com/node_24.x
Suites: nodistro
Components: main
Architectures: $NODE_ARCH
Signed-By: /usr/share/keyrings/nodesource.gpg
NODE_EOF
  printf 'Package: nodejs\nPin: origin deb.nodesource.com\nPin-Priority: 600\n' > /etc/apt/preferences.d/nodejs
  apt_update
  apt_install nodejs
  fi
fi
command -v node >/dev/null || die "Node.js is not installed. ${OFFLINE_BUNDLE:+The offline bundle did not provide it; rebuild the bundle.} Run the installer again."
(( $(node -p 'process.versions.node.split(".")[0]') >= 24 )) || die "Node.js 24 or newer is required (found $(node -v)). ${OFFLINE_BUNDLE:+Rebuild the offline bundle with Node.js 24.} Run the installer again."
echo "Node $(node -v), npm $(npm -v)"

if [[ ! -x /usr/lib/postgresql/16/bin/postgres ]]; then
  if [[ -n $OFFLINE_BUNDLE ]]; then
    say "Installing PostgreSQL 16 from the offline bundle"
    apt_install postgresql-16
  else
  say "Installing PostgreSQL 16 (PGDG repository)"
  install -d /usr/share/postgresql-common/pgdg
  curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
  echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" \
    > /etc/apt/sources.list.d/pgdg.list
  apt_update
  apt_install postgresql-16
  fi
fi
# The package creates 16/main on the next free port only when no cluster exists yet.
[[ -d /etc/postgresql/16/main ]] || pg_createcluster 16 main -p "$DB_PORT"

# ---------------------------------------------------------------- PostgreSQL
say "Configuring PostgreSQL"
PG_CONF=/etc/postgresql/16/main/postgresql.conf
[[ -f $PG_CONF ]] || die "PostgreSQL 16 cluster 'main' not found."
sed -i -E "s/^#?port = .*/port = $DB_PORT/" "$PG_CONF"
sed -i -E "s/^#?listen_addresses = .*/listen_addresses = 'localhost'/" "$PG_CONF"
systemctl enable -q postgresql
systemctl restart postgresql@16-main

if [[ $(psql_su -c "SELECT 1 FROM pg_roles WHERE rolname = 'sham_app'") == 1 ]]; then
  printf 'ALTER ROLE sham_app WITH LOGIN PASSWORD %s;\n' "$(sql_lit "$DB_APP_PASSWORD")" | psql_su >/dev/null
elif [[ $(psql_su -c "SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'") == 1 ]]; then
  # Compatibility (live update): a database with the legacy pmis_app role
  # upgrades it in place to sham_app (the OID is kept, so every grant and
  # object owner is preserved), and migration 8853 then only adds the
  # NOLOGIN alias. The ALTER below resets the password.
  printf 'ALTER ROLE pmis_app RENAME TO sham_app;\n' | psql_su >/dev/null
  echo "Role sham_app ready."
  # The pmis_app role still holds every grant, so keep it as sham_app
  # instead of creating an empty sham_app. The role keeps its OID, hence
  # every grant and object owner, and migration 8853 then only adds the
  # NOLOGIN pmis_app role. The ALTER below resets the password (the
  # ALTER alone would carry the old password over).
  echo "Role sham_app is in place."
  printf 'ALTER ROLE sham_app WITH LOGIN PASSWORD %s;\n' "$(sql_lit "$DB_APP_PASSWORD")" | psql_su >/dev/null
else
  printf 'CREATE ROLE sham_app LOGIN PASSWORD %s;\n' "$(sql_lit "$DB_APP_PASSWORD")" | psql_su >/dev/null
  echo "Role sham_app created."
fi

# Migration 0048 grants to pmis_app, so the pmis_app NOLOGIN role must
# exist before any migration runs. The role carries no password and
# cannot log in.
if [[ $(psql_su -c "SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'") != 1 ]]; then
  printf 'CREATE ROLE pmis_app NOLOGIN;\n' | psql_su >/dev/null
  echo "Role pmis_app created (NOLOGIN)."
fi

DB_EXISTED=1
if [[ $(psql_su -c "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'") != 1 ]]; then
  sudo -u postgres createdb -p "$DB_PORT" "$DB_NAME"
  echo "Database $DB_NAME created."
  DB_EXISTED=0
fi

# P7: before anything in an existing database changes, keep a copy for rollback.sh. No copy, no update (SHAM_SKIP_PRE_UPDATE_BACKUP=1 skips it on purpose).
if (( DB_EXISTED )) && [[ ${SHAM_SKIP_PRE_UPDATE_BACKUP:-0} != 1 ]]; then
  say "Saving the database before the update"
  PRE_UPDATE_DUMP=$(bash "$SCRIPT_DIR/pre-update-backup.sh" "$DB_NAME" "$DB_PORT") || die "The pre-update database copy failed. Nothing was changed. Fix the cause (disk space?) or set SHAM_SKIP_PRE_UPDATE_BACKUP=1."
  echo "   Saved: $PRE_UPDATE_DUMP (go back with: sudo bash pmis/tools/install/rollback.sh --with-db)"
fi

say "Applying migrations"
# shellcheck source=lib-migrate.sh
. "$SCRIPT_DIR/lib-migrate.sh"
sham_apply_migrations
# The level of the schema, kept as a database setting: GET /health compares it with the newest migration shipped with the code.
# The level is the last migration in the official lexicographic order (every
# numeric folder, not only 0* ones: a leading-0 glob froze the level at 0995).
LEVEL=$(find "$MIGRATIONS_DIR" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*' -printf '%f\n' | LC_ALL=C sort | tail -1)
printf 'ALTER DATABASE "%s" SET workspace.migration_level = %s;\n' "$DB_NAME" "$(sql_lit "$LEVEL")" | psql_su >/dev/null
psql_su --single-transaction -d "$DB_NAME" -f - < "$SYSTEM_DIR/db/sql/app_grants.sql" >/dev/null
echo "   Application role rights refreshed (db/sql/app_grants.sql)."


# Session context key (migration 0069, ADR 0003 section 6): 32 random bytes. The API signs every transaction's context with it (PMIS_CONTEXT_KEY in $SYSTEM_ENV_FILE_NAME);
# the database keeps the same key in pmis_context_keys (readable only by sham_definer) and verifies. Created once; an update keeps it, and loads it again

# (the call is idempotent, so a database restored from a backup gets it back). Never printed, never logged: it travels by stdin only.
PMIS_CONTEXT_KEY=${PREV_PMIS_CONTEXT_KEY:-$(openssl rand -hex 32)}
[[ $PMIS_CONTEXT_KEY =~ ^[0-9a-fA-F]{64}$ ]] || { echo "PMIS_CONTEXT_KEY in $SYSTEM_ENV_FILE is not 64 hex characters; fix or remove it and run again." >&2; exit 1; }
printf 'SELECT app_ctx_key_install(%s);\n' "$(sql_lit "$PMIS_CONTEXT_KEY")" | psql_su -d "$DB_NAME" >/dev/null
echo "   Session context key loaded into the database (kept in $SYSTEM_ENV_FILE)."
# Deployment log (migration 0045, GET /admin/deployments): version, git commit, the migrations of this run, who and where. update.sh runs this script too.
if [[ $(psql_su -d "$DB_NAME" -c "SELECT 1 FROM pg_proc WHERE proname = 'log_deployment'") == 1 ]]; then
  DEPLOY_VERSION=$(sed -n 's/^  version: *//p' "$SYSTEM_DIR/contracts/openapi.yaml" | head -1)
  DEPLOY_SHA=$(git -C "$SYSTEM_DIR" rev-parse HEAD 2>/dev/null || true)
  [[ $DEPLOY_SHA =~ ^[0-9a-f]{7,40}$ ]] || DEPLOY_SHA=""
  DEPLOY_MIGRATIONS="{$(IFS=,; echo "${APPLIED_NAMES[*]}")}"
  printf 'SELECT log_deployment(%s, nullif(%s, %s), %s::text[], %s, %s);\n' "$(sql_lit "${DEPLOY_VERSION:-unknown}")" "$(sql_lit "$DEPLOY_SHA")" "''" \
    "$(sql_lit "$DEPLOY_MIGRATIONS")" "$(sql_lit "${SUDO_USER:-$(id -un)}")" "$(sql_lit "$(hostname)")" | psql_su -d "$DB_NAME" >/dev/null \
    && echo "   Deployment recorded (version ${DEPLOY_VERSION:-unknown})."
fi

# ---------------------------------------------------------------- API
say "Building the API"
id -u "$SERVICE_USER" >/dev/null 2>&1 || useradd --system --home-dir $SYSTEM_OPT_DIR --shell /usr/sbin/nologin "$SERVICE_USER"
cd "$API_SRC"
npm_ci
npx --no-install prisma generate >/dev/null
npm run build
# 2026-11-10 (owner report): with a strict root umask (077) "install -d" made $SYSTEM_STATE_DIR 0700 root, so the API (the service user) could not
# reach the document store below it (EACCES on mkdir). A service folder is created with umask 022, its own parent of the GSDN Workspace data root is
# made traversable (0755: it only holds the service folders, each 0700/0750 and owned by the service user), and the service user must be able to
# write it before the installer goes on.
service_dir() {
  local dir=$1 mode=$2 parent
  (umask 022; install -d -m "$mode" -o "$SERVICE_USER" -g "$SERVICE_USER" "$dir")
  parent=$(dirname "$dir")
  if [[ $parent == $SYSTEM_STATE_DIR && -d $parent && ! -L $parent ]]; then chown root:root "$parent"; chmod 755 "$parent"; fi
  runuser -u "$SERVICE_USER" -- test -w "$dir" || die "The service user $SERVICE_USER cannot write $dir. A folder above it is closed to that user; check with: namei -l $dir"
}

# Installed code: owner root, service account read+execute only (750/640), other users nothing.
sham_harden_dir "$SYSTEM_OPT_DIR" 750 root "$SERVICE_USER"
rm -rf "$API_ROOT.new"
sham_harden_dir "$API_ROOT.new" 750 root "$SERVICE_USER"
cp -a dist node_modules package.json prisma "$API_ROOT.new/"
sham_harden_code_tree "$API_ROOT.new" root "$SERVICE_USER"
rm -rf "$API_ROOT.old"; [[ -d $API_ROOT ]] && mv "$API_ROOT" "$API_ROOT.old"
[[ -d $API_ROOT.old ]] && sham_harden_code_tree "$API_ROOT.old" root "$SERVICE_USER"
mv "$API_ROOT.new" "$API_ROOT"
sham_verify_not_writable_by "$SERVICE_USER" "$API_ROOT" || die "The service user $SERVICE_USER can write the installed API code in $API_ROOT. Fix the owners/modes (root:$SERVICE_USER, 750/640) and run the installer again."
cd - >/dev/null

install -d -m 750 -o root -g "$SERVICE_USER" "$CONF_DIR"

# ---------------------------------------------------------------- document storage
S3_LINES=''
if [[ $STORAGE_MODE == minio ]]; then
  say "Setting up MinIO"
  MINIO_ARCH=$(uname -m)
  case $MINIO_ARCH in x86_64) MINIO_ARCH=amd64 ;; aarch64) MINIO_ARCH=arm64 ;; *) die "MinIO is not set up for $MINIO_ARCH: use local disk storage." ;; esac
  # L-5: the installer no longer downloads MinIO by itself (dl.min.io no longer serves the programs, and an unpinned download cannot be checked). Place minio and mc at /usr/local/bin (chmod 755) first, or give a
  # download address AND its sha256 for each (MINIO_URL, MINIO_SHA256, MC_URL, MC_SHA256, in the environment): the file is kept only when sha256sum -c passes.
  for tool in minio mc; do
    if ! command -v "$tool" >/dev/null && [[ ! -x /usr/local/bin/$tool ]]; then
      if [[ -n $OFFLINE_BUNDLE ]]; then
        # MinIO/mc from the bundle when carried; absence aborts by name (no download).
        if [[ -x $OFFLINE_BUNDLE/bin/$tool ]]; then
          install -m 750 "$OFFLINE_BUNDLE/bin/$tool" "/usr/local/bin/$tool"
          continue
        fi
        die "$tool is not installed and the offline bundle does not carry bin/$tool. Place $tool at /usr/local/bin/$tool yourself (chmod 755) and run the installer again, rebuild the bundle on a machine that has it, or choose local disk storage. Nothing was downloaded."
      fi
      if [[ $tool == minio ]]; then url=${MINIO_URL:-}; sum=${MINIO_SHA256:-}; else url=${MC_URL:-}; sum=${MC_SHA256:-}; fi
      [[ -n $url && $sum =~ ^[0-9a-f]{64}$ ]] || die "$tool is not installed. Place the program at /usr/local/bin/$tool yourself (chmod 755) and run the installer again, or give the environment values for its download address and its sha256 (see docs/ops/installer-downloads.md), or choose local disk storage."
      echo "   Downloading $tool (sha256 checked)"
      curl -fsSL -o "/usr/local/bin/$tool.part" "$url" || { rm -f "/usr/local/bin/$tool.part"; die "Could not download $tool."; }
      echo "$sum  /usr/local/bin/$tool.part" | sha256sum -c --status || { rm -f "/usr/local/bin/$tool.part"; die "The $tool download does not match the given sha256. Nothing was installed."; }
      chmod 755 "/usr/local/bin/$tool.part"; mv "/usr/local/bin/$tool.part" "/usr/local/bin/$tool"
    fi
  done
  MINIO_BIN=$(command -v minio); MC_BIN=$(command -v mc)
  id -u $SYSTEM_MINIO_USER >/dev/null 2>&1 || useradd --system --home-dir "$MINIO_DIR" --shell /usr/sbin/nologin $SYSTEM_MINIO_USER
  # Downloaded binaries: root-owned, execute only for root and the MinIO account.
  for tool in minio mc; do
    if [[ -f /usr/local/bin/$tool && ! -L /usr/local/bin/$tool ]]; then chown root:$SYSTEM_MINIO_USER "/usr/local/bin/$tool"; chmod 750 "/usr/local/bin/$tool"; fi
  done
  install -d -m 700 -o $SYSTEM_MINIO_USER -g $SYSTEM_MINIO_USER "$MINIO_DIR"
  MINIO_ROOT_PASSWORD=${PREV_MINIO_ROOT_PASSWORD:-$(openssl rand -hex 24)}
  umask 077
  cat > "$CONF_DIR/minio.env" <<EOF
# MinIO settings written by install-ubuntu.sh on $(date -Is). Keep this file private (root and $SYSTEM_MINIO_USER only).
MINIO_ROOT_USER=pmis-root
MINIO_ROOT_PASSWORD=$MINIO_ROOT_PASSWORD
MINIO_VOLUMES=$MINIO_DIR
MINIO_OPTS=--address 127.0.0.1:$MINIO_PORT --console-address 127.0.0.1:$((MINIO_PORT + 1))
EOF
  umask 022
  chown root:$SYSTEM_MINIO_USER "$CONF_DIR/minio.env"; chmod 640 "$CONF_DIR/minio.env"
  render_template "$TEMPLATES/minio.service.tpl" /etc/systemd/system/$SYSTEM_MINIO_UNIT.service CONF_DIR="$CONF_DIR" MINIO_BIN="$MINIO_BIN" SYSTEM_DESCRIPTION="$SYSTEM_DESCRIPTION" SYSTEM_MINIO_USER="$SYSTEM_MINIO_USER" \
    MINIO_DIR="$MINIO_DIR" || die "Could not write the MinIO service."
  systemctl daemon-reload
  systemctl enable -q $SYSTEM_MINIO_UNIT
  systemctl restart $SYSTEM_MINIO_UNIT
  for i in $(seq 1 30); do curl -fs "http://127.0.0.1:$MINIO_PORT/minio/health/live" >/dev/null && break; sleep 1; done
  curl -fs "http://127.0.0.1:$MINIO_PORT/minio/health/live" >/dev/null || { journalctl -u $SYSTEM_MINIO_UNIT -n 20 --no-pager; die "MinIO did not start (see the log above)."; }
  # the bucket is private; the API's user can use this one bucket only (it cannot administer MinIO or read other buckets)
  MC_DIR=$(mktemp -d); export MC_CONFIG_DIR=$MC_DIR
  "$MC_BIN" alias set pmislocal "http://127.0.0.1:$MINIO_PORT" pmis-root "$MINIO_ROOT_PASSWORD" >/dev/null
  "$MC_BIN" mb --ignore-existing pmislocal/pmis >/dev/null
  S3_ACCESS_KEY=${PREV_S3_ACCESS_KEY:-pmis-app}
  S3_SECRET_KEY=${PREV_S3_SECRET_KEY:-$(openssl rand -hex 24)}
  cat > "$MC_DIR/policy.json" <<EOF
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:GetObject","s3:PutObject","s3:DeleteObject","s3:ListBucket"],"Resource":["arn:aws:s3:::pmis","arn:aws:s3:::pmis/*"]}]}
EOF
  "$MC_BIN" admin policy create pmislocal pmis-bucket-rw "$MC_DIR/policy.json" >/dev/null 2>&1 || true
  if ! "$MC_BIN" admin user info pmislocal "$S3_ACCESS_KEY" >/dev/null 2>&1; then
    "$MC_BIN" admin user add pmislocal "$S3_ACCESS_KEY" "$S3_SECRET_KEY" >/dev/null
  fi
  "$MC_BIN" admin policy attach pmislocal pmis-bucket-rw --user "$S3_ACCESS_KEY" >/dev/null 2>&1 || true
  # documents saved on local disk before MinIO was chosen keep their keys: copy them into the bucket (a re-run copies only what is new)
  if [[ -d $STORAGE_DIR && -n $(ls -A "$STORAGE_DIR" 2>/dev/null) ]]; then
    echo "   Copying the documents saved on local disk ($STORAGE_DIR) into the bucket"
    "$MC_BIN" mirror --quiet "$STORAGE_DIR" pmislocal/pmis >/dev/null
  fi
  unset MC_CONFIG_DIR; rm -rf "$MC_DIR"
  S3_LINES="S3_ENDPOINT=http://127.0.0.1:$MINIO_PORT
S3_BUCKET=pmis
S3_ACCESS_KEY=$S3_ACCESS_KEY
S3_SECRET_KEY=$S3_SECRET_KEY
S3_REGION=us-east-1"
  API_AFTER=" $SYSTEM_MINIO_UNIT.service"
  echo "MinIO is up on 127.0.0.1:$MINIO_PORT; bucket pmis (private)."
else
  API_AFTER=''
  service_dir "$STORAGE_DIR" 700
  S3_LINES="STORAGE_DIR=$STORAGE_DIR"
fi

DB_URL_PW=$(python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.stdin.read().rstrip("\n"), safe=""))' <<<"$DB_APP_PASSWORD")
LOG_HMAC_KEY=${PREV_LOG_HMAC_KEY:-$(openssl rand -hex 32)}
# Two-factor secrets are encrypted with this key (32 bytes). An update keeps the existing one and creates it for an installation that lacks it. Never regenerate a key that is in use: every enrolled user would have to enrol again.
TOTP_ENC_KEY=${PREV_TOTP_ENC_KEY:-$(openssl rand -hex 32)}
# External-integration secrets (SCIM/esign/ERP/Jira/release/teams) have their own key, never the TOTP key (TEST2-09).
# Kept on update; an installation that lacks it gets a fresh one here and still reads its older rows through the
# service fallback (derived key, then the pre-fix TOTP key), while every new save uses this dedicated key.
INTEGRATION_ENC_KEY=${PREV_INTEGRATION_ENC_KEY:-$(openssl rand -hex 32)}
# Stored files are encrypted with this key (32 bytes, ADR 0008 amendment). Kept on update; never regenerate a key in use (the stored files
# could not be read). Settings of the optional steps (virus scan, key id, old keys) and the template upload limits are kept
# from the previous file as they are.
FILE_ENC_KEY=${PREV_FILE_ENC_KEY:-$(openssl rand -hex 32)}
KEEP_LINES=$( [[ -r $SYSTEM_ENV_FILE ]] && grep -E '^(FILE_ENC_KEY_ID|FILE_ENC_OLD_KEYS|MALWARE_SCAN|CLAMD_SOCKET|CLAMD_HOST|CLAMD_PORT|CLAMD_TIMEOUT_MS|SCAN_FAILURE|SHAM_IMPORT_MAX_BYTES|SHAM_IMPORT_MAX_ROWS|SHAM_IMPORT_MAX_UNCOMPRESSED_BYTES|PMIS_IMPORT_MAX_BYTES|PMIS_IMPORT_MAX_ROWS|PMIS_IMPORT_MAX_UNCOMPRESSED_BYTES)=' "$SYSTEM_ENV_FILE" || true )
grep -q '^FILE_ENC_KEY_ID=' <<<"$KEEP_LINES" || KEEP_LINES="${KEEP_LINES:+$KEEP_LINES
}FILE_ENC_KEY_ID=k1"
# DIRECT-ACT-48: the PDF engine activation (enabled, Chromium path, sandbox switch) is the
# pmo_exports screen setting in Settings > PMO export, never the server environment. The old
# PDF environment lines are not kept above, so an update drops them from the env file.
# Outbound mail (owner answer Q167, migration 0055) and the integrity anchors (Q171). The SMTP lines are filled by IT on the server and are kept as
# they are on every update; a first install writes them empty (mail off: GSDN Workspace records what it would have sent). See tools/install/README.md.
MAIL_LINES=$( [[ -r $SYSTEM_ENV_FILE ]] && grep -E '^(SMTP_HOST|SMTP_PORT|SMTP_USER|SMTP_PASS|SMTP_FROM|SMTP_TLS|SMTP_TLS_REJECT_UNAUTHORIZED|SMTP_CA_FILE|SMTP_ALLOW_PLAIN_AUTH|SMTP_TIMEOUT_MS|SMTP_HELO_NAME|APP_BASE_URL)=' "$SYSTEM_ENV_FILE" || true )
grep -q '^SMTP_HOST=' <<<"$MAIL_LINES" || MAIL_LINES="${MAIL_LINES:+$MAIL_LINES
}SMTP_HOST=
SMTP_PORT=587
SMTP_TLS=starttls
SMTP_USER=
SMTP_PASS=
SMTP_FROM="
ANCHOR_DIR=$( [[ -r $SYSTEM_ENV_FILE ]] && sed -n 's/^LOG_ANCHOR_DIR=//p' "$SYSTEM_ENV_FILE" || true )
ANCHOR_DIR=${ANCHOR_DIR:-$SYSTEM_ANCHOR_DIR}
# SEC-3: Content-Security-Policy mode. enforce (default on a fresh server) blocks what the policy does not allow;
# report-only only logs violations to the API; off sends nothing. Choose with CSP_MODE on the command line; the
# choice is kept in install.conf, so an upgrade keeps the mode the server already had. A mode an administrator set in Settings > Security is written
# only to $CSP_STATE, so that file wins over install.conf (CSP_STATE_MODE below): the next upgrade does not revert it.
CSP_STATE_MODE=''
if [[ -r $CSP_STATE ]]; then CSP_STATE_MODE=$(tr -d '[:space:]' < "$CSP_STATE" 2>/dev/null || true); fi
case $CSP_STATE_MODE in report-only|enforce|off) PREV_CSP_MODE=$CSP_STATE_MODE ;; esac
CSP_MODE=${CSP_MODE:-${PREV_CSP_MODE:-enforce}}
case $CSP_MODE in report-only|enforce|off) ;; *) die "CSP_MODE must be report-only, enforce or off (got: $CSP_MODE)" ;; esac
# HSTS covers subdomains by default. A server whose subdomains cannot all serve HTTPS opts out once with
# HSTS_INCLUDE_SUBDOMAINS=off; the choice is kept in install.conf like CSP_MODE.
HSTS_INCLUDE_SUBDOMAINS=${HSTS_INCLUDE_SUBDOMAINS:-${PREV_HSTS_INCLUDE_SUBDOMAINS:-on}}
case $HSTS_INCLUDE_SUBDOMAINS in on|off) ;; *) die "HSTS_INCLUDE_SUBDOMAINS must be on or off (got: $HSTS_INCLUDE_SUBDOMAINS)" ;; esac
HSTS_VALUE="max-age=31536000"
[[ $HSTS_INCLUDE_SUBDOMAINS == on ]] && HSTS_VALUE="$HSTS_VALUE; includeSubDomains"
# SEC27-05/06: Permissions-Policy + COOP/COEP/CORP and CORS are settings. The Settings screen
# (Settings > Security > Headers, CORS and production guard) is where an administrator changes
# them; these installer answers are the bootstrap fallback, kept in install.conf like CSP_MODE/HSTS,
# and the same values go to nginx (the http-headers include) and to the API env file. Header values an
# administrator saved on the screen are written only to $HTTP_STATE, so that file wins over install.conf
# (below): the next upgrade does not revert them. CORS is EMPTY by default: no cross-origin browser read
# is granted until exact https origins are listed on the screen or here.
if [[ -r $HTTP_STATE ]]; then
  PREV_PERMISSIONS_POLICY=$(sed -n 's/^permissions_policy=//p' "$HTTP_STATE" | head -1)
  PREV_COOP_VALUE=$(sed -n 's/^coop=//p' "$HTTP_STATE" | head -1)
  PREV_COEP_VALUE=$(sed -n 's/^coep=//p' "$HTTP_STATE" | head -1)
  PREV_CORP_VALUE=$(sed -n 's/^corp=//p' "$HTTP_STATE" | head -1)
fi
PERMISSIONS_POLICY=${PERMISSIONS_POLICY:-${PREV_PERMISSIONS_POLICY:-camera=(self), microphone=(self), display-capture=(self), fullscreen=(self), clipboard-write=(self), geolocation=(), payment=(), usb=(), bluetooth=(), serial=(), midi=(), accelerometer=(), gyroscope=(), magnetometer=(), autoplay=(), encrypted-media=(), picture-in-picture=(), web-share=(), xr-spatial-tracking=()}}
case $PERMISSIONS_POLICY in *'"'*|*"'"*|*'<'*|*'>'*) die "PERMISSIONS_POLICY must not contain quotes or angle brackets" ;; esac
COOP_VALUE=${CROSS_ORIGIN_OPENER_POLICY:-${PREV_COOP_VALUE:-same-origin}}
case $COOP_VALUE in same-origin|same-origin-allow-popups) ;; *) die "CROSS_ORIGIN_OPENER_POLICY must be same-origin or same-origin-allow-popups in production (got: $COOP_VALUE)" ;; esac
COEP_VALUE=${CROSS_ORIGIN_EMBEDDER_POLICY:-${PREV_COEP_VALUE:-credentialless}}
case $COEP_VALUE in require-corp|credentialless) ;; *) die "CROSS_ORIGIN_EMBEDDER_POLICY must be require-corp or credentialless in production (got: $COEP_VALUE)" ;; esac
CORP_VALUE=${CROSS_ORIGIN_RESOURCE_POLICY:-${PREV_CORP_VALUE:-same-origin}}
case $CORP_VALUE in same-origin|same-site) ;; *) die "CROSS_ORIGIN_RESOURCE_POLICY must be same-origin or same-site in production (got: $CORP_VALUE)" ;; esac
CORS_ALLOWED_ORIGINS=${CORS_ALLOWED_ORIGINS:-${PREV_CORS_ALLOWED_ORIGINS:-}}
case $CORS_ALLOWED_ORIGINS in *'*'*|*' '*) die "CORS_ALLOWED_ORIGINS is a comma-separated list of exact https origins, no wildcard, no spaces (got: $CORS_ALLOWED_ORIGINS)" ;; esac
service_dir "$ANCHOR_DIR" 700
umask 027
cat > "$SYSTEM_ENV_FILE" <<EOF
# GSDN Workspace settings written by install-ubuntu.sh on $(date -Is). Keep this file private.
NODE_ENV=production
APP_URL=$APP_URL
HOST=127.0.0.1
PORT=$API_PORT
COOKIE_SECURE=true
DATABASE_URL=postgresql://sham_app:$DB_URL_PW@127.0.0.1:$DB_PORT/$DB_NAME
LOG_HMAC_KEY=$LOG_HMAC_KEY
TOTP_ENC_KEY=$TOTP_ENC_KEY
INTEGRATION_ENC_KEY=$INTEGRATION_ENC_KEY
FILE_ENC_KEY=$FILE_ENC_KEY
PMIS_CONTEXT_KEY=$PMIS_CONTEXT_KEY
$KEEP_LINES
$S3_LINES
# Mail: fill SMTP_HOST, SMTP_FROM (and SMTP_USER / SMTP_PASS when the relay needs them), then: sudo systemctl restart $SYSTEM_API_UNIT
$MAIL_LINES
LOG_ANCHOR_DIR=$ANCHOR_DIR
# SEC27-05/06 (installer settings; empty CORS = no cross-origin browser reads)
CORS_ALLOWED_ORIGINS=$CORS_ALLOWED_ORIGINS
PERMISSIONS_POLICY="$PERMISSIONS_POLICY"
CROSS_ORIGIN_OPENER_POLICY=$COOP_VALUE
CROSS_ORIGIN_EMBEDDER_POLICY=$COEP_VALUE
CROSS_ORIGIN_RESOURCE_POLICY=$CORP_VALUE
CSP_STATE_FILE=$CSP_STATE
HTTP_HEADERS_STATE_FILE=$HTTP_STATE
EOF
cat > "$CONF_DIR/install.conf" <<EOF
# Answers of the last run of install-ubuntu.sh (no secrets). They are the defaults of the next run.
PREV_SERVER_NAME='$SERVER_NAME'
PREV_HTTPS_PORT='$HTTPS_PORT'
PREV_HTTP_PORT='$HTTP_PORT'
PREV_API_PORT='$API_PORT'
PREV_STORAGE_MODE='$STORAGE_MODE'
PREV_STORAGE_DIR='$STORAGE_DIR'
PREV_MINIO_PORT='${MINIO_PORT:-}'
PREV_MINIO_DIR='${MINIO_DIR:-}'
PREV_TLS_MODE='$SAVED_TLS_MODE'
PREV_LE_NAME='$SAVED_LE_NAME'
PREV_CSP_MODE='$CSP_MODE'
PREV_HSTS_INCLUDE_SUBDOMAINS='$HSTS_INCLUDE_SUBDOMAINS'
PREV_PERMISSIONS_POLICY='$PERMISSIONS_POLICY'
PREV_COOP_VALUE='$COOP_VALUE'
PREV_COEP_VALUE='$COEP_VALUE'
PREV_CORP_VALUE='$CORP_VALUE'
PREV_CORS_ALLOWED_ORIGINS='$CORS_ALLOWED_ORIGINS'
EOF
umask 022
# Config/secrets: 640 root:service-group where the service reads them, else 600 root:root.
sham_harden_secret_file "$SYSTEM_ENV_FILE" 640 root "$SERVICE_USER"
sham_harden_secret_file "$CONF_DIR/install.conf" 600 root root
sham_harden_secret_file "$CONF_DIR/backup.env" 640 root "$SERVICE_USER"
sham_harden_secret_file "$CONF_DIR/restic.password" 640 root "$SERVICE_USER"
sham_harden_secret_file "$CONF_DIR/minio.env" 640 root "$SYSTEM_MINIO_USER"
# Derived names for the scripts installed outside the checkout (backup scripts read this file).
system_write_identifier_env "$CONF_DIR/system-identifier.env"; chmod 644 "$CONF_DIR/system-identifier.env"

render_template "$TEMPLATES/api.service.tpl" /etc/systemd/system/$SYSTEM_API_UNIT.service CONF_DIR="$CONF_DIR" SERVICE_USER="$SERVICE_USER" SYSTEM_DESCRIPTION="$SYSTEM_DESCRIPTION" SYSTEM_ENV_FILE_NAME="$SYSTEM_ENV_FILE_NAME" \
  API_AFTER="$API_AFTER" API_ROOT="$API_ROOT" STORAGE_DIR="$STORAGE_DIR" ANCHOR_DIR="$ANCHOR_DIR" CSP_STATE="$CSP_STATE" HTTP_STATE="$HTTP_STATE" || die "Could not write the API service."
render_template "$TEMPLATES/worker.service.tpl" /etc/systemd/system/${SYSTEM_WORKER_UNIT:-${SYSTEM_API_UNIT%-api}-worker}.service CONF_DIR="$CONF_DIR" SERVICE_USER="$SERVICE_USER" SYSTEM_DESCRIPTION="$SYSTEM_DESCRIPTION" SYSTEM_ENV_FILE_NAME="$SYSTEM_ENV_FILE_NAME" \
  API_AFTER="$API_AFTER" API_ROOT="$API_ROOT" STORAGE_DIR="$STORAGE_DIR" ANCHOR_DIR="$ANCHOR_DIR" || die "Could not write the worker service."
systemctl daemon-reload
systemctl enable -q $SYSTEM_API_UNIT ${SYSTEM_WORKER_UNIT:-${SYSTEM_API_UNIT%-api}-worker}
systemctl restart $SYSTEM_API_UNIT
systemctl restart ${SYSTEM_WORKER_UNIT:-${SYSTEM_API_UNIT%-api}-worker}
systemctl is-active -q $SYSTEM_API_UNIT || die "The API unit is not active."
systemctl is-active -q ${SYSTEM_WORKER_UNIT:-${SYSTEM_API_UNIT%-api}-worker} || die "The worker unit is not active; background jobs would not run." 
for i in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$API_PORT/api/v1/auth/session" || true)
  [[ $code == 401 || $code == 200 ]] && break
  sleep 1
done
[[ ${code:-} == 401 || ${code:-} == 200 ]] || { journalctl -u $SYSTEM_API_UNIT -n 30 --no-pager; die "The API did not start (see the log above)."; }
echo "API is up on 127.0.0.1:$API_PORT."
bash "$SCRIPT_DIR/health-gate.sh" "$API_PORT" || { journalctl -u $SYSTEM_API_UNIT -n 30 --no-pager; die "The health check of the API failed (see above). The installation is not complete."; }

if (( NEED_ADMIN )); then
  say "Creating the first System Admin"
  ADMIN_HASH=$(printf '%s' "$ADMIN_PASSWORD" | node "$API_ROOT/dist/cli.js" hash-password) || die "The password was refused (see the message above). Run the installer again."
  printf 'SELECT idm_bootstrap_admin(%s, %s, nullif(%s, %s), nullif(%s, %s), %s);\n' \
    "$(sql_lit "$ADMIN_EMAIL")" "$(sql_lit "$ADMIN_NAME")" "$(sql_lit "$ADMIN_EMP")" "''" "$(sql_lit "$ADMIN_PHONE")" "''" "$(sql_lit "$ADMIN_HASH")" \
    | psql_su -d "$DB_NAME" >/dev/null
  unset ADMIN_PASSWORD ADMIN_HASH
  echo "Created. Sign in with $ADMIN_EMAIL${ADMIN_EMP:+ or $ADMIN_EMP} and the password you typed."
  echo "Two-factor (TOTP) is off for this account. Nobody turns it on or off for themselves: create a second System Admin, who can turn it on for you in Users & Roles."
  echo "If an admin loses the authenticator and no other admin exists, reset it on the server: sudo bash $SYSTEM_DIR/tools/install/reset-two-factor.sh <email> (add --disable to turn it off). A reset prints a one-time enrolment code for the user."
fi

# ---------------------------------------------------------------- optional: virus scan and backup of the stored files (owner answer Q134)
# Each step asks once; an update keeps the answer (the settings it wrote stay in $SYSTEM_ENV_FILE_NAME and backup.env).
# Owner answer Q195 (2026-11-04): the virus scan is ON by default on a production install, without a question. It is skipped only when the owner
# says so: SHAM_VIRUS_SCAN=off on the command line, or MALWARE_SCAN=off already in $SYSTEM_ENV_FILE_NAME (an earlier explicit choice, kept on every update).
if grep -q '^MALWARE_SCAN=clamd' "$SYSTEM_ENV_FILE"; then CLAM_ON=1
elif [[ ${SHAM_VIRUS_SCAN:-${PMIS_VIRUS_SCAN-}} == off ]] || grep -q '^MALWARE_SCAN=off' "$SYSTEM_ENV_FILE"; then
  CLAM_ON=0
  grep -q '^MALWARE_SCAN=' "$SYSTEM_ENV_FILE" || echo 'MALWARE_SCAN=off' >> "$SYSTEM_ENV_FILE"
  echo "Virus scan of uploads: OFF by the owner's choice (SHAM_VIRUS_SCAN=off). Not recommended for production."
else CLAM_ON=1; fi
if (( CLAM_ON )); then say "Setting up the ClamAV virus scan"; bash "$SYSTEM_DIR/tools/install/install-clamav.sh"; fi
if [[ -r $CONF_DIR/backup.env ]]; then BACKUP_ON=1; elif (( AUTO )); then BACKUP_ON=0; elif ask_yes "Back up the stored files every night with restic (encrypted, 14 daily, 8 weekly, 12 monthly)?"; then BACKUP_ON=1; else BACKUP_ON=0; fi
if (( BACKUP_ON )); then say "Setting up the nightly backup of the stored files"; bash "$SYSTEM_DIR/tools/install/install-file-backup.sh"; fi
if [[ -r /etc/pgbackrest/db-backup.env ]]; then DBBACKUP_ON=1; elif (( AUTO )); then DBBACKUP_ON=0; elif ask_yes "Back up the database with pgBackRest (point-in-time restore, WAL every 5 minutes, encrypted, a copy in another building)?"; then DBBACKUP_ON=1; else DBBACKUP_ON=0; fi
if (( DBBACKUP_ON )); then say "Setting up the database backup (pgBackRest)"; bash "$SYSTEM_DIR/tools/install/install-db-backup.sh"; fi

# ---------------------------------------------------------------- web app
say "Building the web app"
cd "$WEB_DIR"
npm_ci
# Real API only: every screen talks to /api/v1 and no sample data or mock worker is in the build. A demo build (sample data for the screens whose
# API is not wired, sign-in and users real) is made only on purpose: SHAM_DEMO=1 on the command line.
if [[ ${SHAM_DEMO-} == 1 ]]; then
  warn "SHAM_DEMO=1: building the demo web app (sample data on most screens). Do not use it for production."
  VITE_USE_MOCKS=true VITE_REAL_API=auth-users VITE_API_BASE_URL=/api/v1 npm run build
else
  VITE_USE_MOCKS=false VITE_API_BASE_URL=/api/v1 npm run build
  # The worker file is copied from public/ into every build; nothing registers it in a real build, so it is removed. A mock bundle would be a mistake: stop.
  rm -f dist/mockServiceWorker.js
  if grep -rlE 'setupWorker|mockServiceWorker' dist >/dev/null 2>&1; then die "The web build contains the mock worker. It was not installed."; fi
fi
# Web code: owner root, nginx worker (www-data) read+execute only; the API service
# account and other local users get nothing.
sham_harden_dir "$WEB_ROOT" 750 root www-data
# previous web app kept next to the new one for rollback.sh
rm -rf "$WEB_ROOT.old"; cp -a "$WEB_ROOT" "$WEB_ROOT.old"
rm -rf "${WEB_ROOT:?}"/*
cp -a dist/. "$WEB_ROOT/"
sham_harden_code_tree "$WEB_ROOT" root www-data
[[ -d $WEB_ROOT.old ]] && sham_harden_code_tree "$WEB_ROOT.old" root www-data
sham_verify_not_writable_by "$SERVICE_USER" "$WEB_ROOT" || die "The service user $SERVICE_USER can write the installed web code in $WEB_ROOT."
cd - >/dev/null

# ---------------------------------------------------------------- certificate
say "Preparing the HTTPS certificate"
sham_harden_dir "$TLS_DIR" 750 root root
sham_harden_dir "$ACME_ROOT" 750 root www-data
case $TLS_MODE in
  0) CERT_PATH=$PREV_CERT_PATH; KEY_PATH=$PREV_KEY_PATH ;;
  1) # Temporary HTTP server for the ACME challenge, then the real certificate.
     render_template "$TEMPLATES/nginx-acme.conf.tpl" "$SITE" HTTP_PORT="$HTTP_PORT" SERVER_NAME="$SERVER_NAME" ACME_ROOT="$ACME_ROOT" \
       || die "Could not write the nginx site."
     ln -sf "$SITE" /etc/nginx/sites-enabled/$SYSTEM_SITE_NAME
     rm -f /etc/nginx/sites-enabled/default
     nginx -t && systemctl reload nginx
     command -v certbot >/dev/null || apt_install certbot
     certbot certonly --webroot -w "$ACME_ROOT" -d "$SERVER_NAME" -m "$LE_EMAIL" --agree-tos -n
     CERT_PATH=/etc/letsencrypt/live/$SERVER_NAME/fullchain.pem
     KEY_PATH=/etc/letsencrypt/live/$SERVER_NAME/privkey.pem
     install -d /etc/letsencrypt/renewal-hooks/deploy
     printf '#!/bin/sh\nsystemctl reload nginx\n' > /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
     chmod 700 /etc/letsencrypt/renewal-hooks/deploy/reload-nginx ;;
  2) install -m 640 -o root -g root "$CERT_FILE" "$TLS_DIR/fullchain.pem"
     install -m 600 "$KEY_FILE"  "$TLS_DIR/privkey.pem"
     CERT_PATH=$TLS_DIR/fullchain.pem; KEY_PATH=$TLS_DIR/privkey.pem ;;
  3) if (( IS_IP )); then SAN="IP:$SERVER_NAME"; else SAN="DNS:$SERVER_NAME"; fi
     openssl req -x509 -newkey rsa:3072 -sha256 -days 825 -nodes \
       -keyout "$TLS_DIR/privkey.pem" -out "$TLS_DIR/fullchain.pem" \
       -subj "/CN=$SERVER_NAME" -addext "subjectAltName=$SAN" 2>/dev/null
     chown root:root "$TLS_DIR/fullchain.pem" "$TLS_DIR/privkey.pem"
     chmod 640 "$TLS_DIR/fullchain.pem"; chmod 600 "$TLS_DIR/privkey.pem"
     CERT_PATH=$TLS_DIR/fullchain.pem; KEY_PATH=$TLS_DIR/privkey.pem ;;
  4) CERT_PATH=$LE_DIR/live/$TLS_LE_NAME/fullchain.pem; KEY_PATH=$LE_DIR/live/$TLS_LE_NAME/privkey.pem
     le_renewal_hook ;;
esac

# ---------------------------------------------------------------- nginx
say "Configuring nginx"
# SEC-3: Content-Security-Policy (mode resolved above, before install.conf is written). Style elements may only
# come from this server (style-src-elem); inline style attributes stay allowed (style-src-attr) because React
# sets dynamic widths and colours as style attributes and a nonce or hash cannot cover those.
# shellcheck source=lib-csp.sh
. "$SCRIPT_DIR/lib-csp.sh"
CSP_DIRECTIVE=$(csp_directive "$CSP_MODE")

# The site includes $NGX_CSP_INC instead of baking the line in, so a System Admin can later flip report-only/enforce in Settings > Security > Scan and page policy
# (migration 1121): the API writes the mode to $CSP_STATE and the $SYSTEM_SLUG-csp.path unit runs $SYSTEM_SLUG-csp-mode, which rewrites the include and reloads nginx.
printf '%s\n' "$CSP_DIRECTIVE" > "$NGX_CSP_INC"
printf '%s\n' "$CSP_MODE" > "$CSP_STATE"
chown "$SERVICE_USER:$SERVICE_USER" "$CSP_STATE"
chmod 0600 "$CSP_STATE"
cat > /usr/local/sbin/$SYSTEM_SLUG-csp-mode <<'CSP_EOF'
#!/usr/bin/env bash
# Applies the page policy mode (report-only|enforce|off) to the nginx include and reloads nginx.
# Run by the csp service (root) when the state file changes, and by the installer.
# Arguments: <state-file> <nginx-include>. Without a mode argument the mode is read from the state file.
set -euo pipefail
STATE=${1:?state file}
INC=${2:?nginx include}
MODE=${3:-}
if [[ -z $MODE ]]; then MODE=$(tr -d '[:space:]' < "$STATE"); fi
case $MODE in report-only|enforce|off) ;; *) echo "csp-mode: bad mode '$MODE' (want report-only, enforce or off)" >&2; exit 2 ;; esac
POLICY="default-src 'self'; script-src 'self'; style-src 'self'; style-src-elem 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self'; frame-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; report-uri /api/v1/csp-report"
case $MODE in
  report-only) LINE="add_header Content-Security-Policy-Report-Only \"$POLICY\" always;" ;;
  enforce)     LINE="add_header Content-Security-Policy \"$POLICY\" always;" ;;
  off)         LINE='' ;;
esac
if [[ -f $INC ]]; then cp -f "$INC" "$INC.bak"; fi
printf '%s\n' "$LINE" > "$INC"
if ! nginx -t -q; then
  if [[ -f $INC.bak ]]; then mv -f "$INC.bak" "$INC"; else rm -f "$INC"; fi
  echo "csp-mode: nginx rejected the new include, rolled back" >&2
  exit 1
fi
rm -f "$INC.bak"
systemctl reload nginx
CSP_EOF
chmod 755 /usr/local/sbin/$SYSTEM_SLUG-csp-mode
cat > /etc/systemd/system/$SYSTEM_SLUG-csp.service <<EOF
[Unit]
Description=$SYSTEM_DESCRIPTION page policy apply (Settings > Security > Scan and page policy)

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/$SYSTEM_SLUG-csp-mode $CSP_STATE $NGX_CSP_INC
EOF
cat > /etc/systemd/system/$SYSTEM_SLUG-csp.path <<EOF
[Unit]
Description=Watch the $SYSTEM_DESCRIPTION page policy state file

[Path]
PathModified=$CSP_STATE
Unit=$SYSTEM_SLUG-csp.service

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable -q $SYSTEM_SLUG-csp.path
systemctl start $SYSTEM_SLUG-csp.path
# SEC27-05: the four browser headers live in $NGX_HTTP_INC, included by the site (server and every
# location with its own add_header) instead of baked into the template, so a System Admin can change
# them in Settings > Security > Headers, CORS and production guard: the API writes the values to
# $HTTP_STATE and the $SYSTEM_SLUG-http-headers.path unit runs the root helper below, which rewrites
# the include and reloads nginx (the CSP mechanism above). A value of off omits that header.
printf 'permissions_policy=%s\ncoop=%s\ncoep=%s\ncorp=%s\n' "$PERMISSIONS_POLICY" "$COOP_VALUE" "$COEP_VALUE" "$CORP_VALUE" > "$HTTP_STATE"
chown "$SERVICE_USER:$SERVICE_USER" "$HTTP_STATE"
chmod 0600 "$HTTP_STATE"
{
  [[ $PERMISSIONS_POLICY != off ]] && printf 'add_header Permissions-Policy "%s" always;\n' "$PERMISSIONS_POLICY"
  [[ $COOP_VALUE != off ]] && printf 'add_header Cross-Origin-Opener-Policy "%s" always;\n' "$COOP_VALUE"
  [[ $COEP_VALUE != off ]] && printf 'add_header Cross-Origin-Embedder-Policy "%s" always;\n' "$COEP_VALUE"
  [[ $CORP_VALUE != off ]] && printf 'add_header Cross-Origin-Resource-Policy "%s" always;\n' "$CORP_VALUE"
  true
} > "$NGX_HTTP_INC"
cat > /usr/local/sbin/$SYSTEM_SLUG-http-headers <<'HTTP_EOF'
#!/usr/bin/env bash
# Applies the browser header settings (Settings > Security > Headers, CORS and production
# guard) to the nginx include and reloads nginx. Run by the http-headers service (root)
# when the state file changes. Arguments: <state-file> <nginx-include>.
set -euo pipefail
STATE=${1:?state file}
INC=${2:?nginx include}
PP=$(sed -n 's/^permissions_policy=//p' "$STATE" | head -1)
COOP=$(sed -n 's/^coop=//p' "$STATE" | head -1)
COEP=$(sed -n 's/^coep=//p' "$STATE" | head -1)
CORP=$(sed -n 's/^corp=//p' "$STATE" | head -1)
case $PP in *'"'*|*"'"*|*'<'*|*'>'*|*'$'*|*'\'*|*'`'*|'') echo "http-headers: bad permissions_policy" >&2; exit 2 ;; esac
case $COOP in same-origin|same-origin-allow-popups|unsafe-none|off) ;; *) echo "http-headers: bad coop '$COOP'" >&2; exit 2 ;; esac
case $COEP in require-corp|credentialless|unsafe-none|off) ;; *) echo "http-headers: bad coep '$COEP'" >&2; exit 2 ;; esac
case $CORP in same-origin|same-site|cross-origin|off) ;; *) echo "http-headers: bad corp '$CORP'" >&2; exit 2 ;; esac
if [[ -f $INC ]]; then cp -f "$INC" "$INC.bak"; fi
{
  [[ $PP != off ]] && printf 'add_header Permissions-Policy "%s" always;\n' "$PP"
  [[ $COOP != off ]] && printf 'add_header Cross-Origin-Opener-Policy "%s" always;\n' "$COOP"
  [[ $COEP != off ]] && printf 'add_header Cross-Origin-Embedder-Policy "%s" always;\n' "$COEP"
  [[ $CORP != off ]] && printf 'add_header Cross-Origin-Resource-Policy "%s" always;\n' "$CORP"
  true
} > "$INC"
if ! nginx -t -q; then
  if [[ -f $INC.bak ]]; then mv -f "$INC.bak" "$INC"; else rm -f "$INC"; fi
  echo "http-headers: nginx rejected the new include, rolled back" >&2
  exit 1
fi
rm -f "$INC.bak"
systemctl reload nginx
HTTP_EOF
chmod 755 /usr/local/sbin/$SYSTEM_SLUG-http-headers
cat > /etc/systemd/system/$SYSTEM_SLUG-http-headers.service <<EOF
[Unit]
Description=$SYSTEM_DESCRIPTION browser headers apply (Settings > Security > Headers, CORS and production guard)

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/$SYSTEM_SLUG-http-headers $HTTP_STATE $NGX_HTTP_INC
EOF
cat > /etc/systemd/system/$SYSTEM_SLUG-http-headers.path <<EOF
[Unit]
Description=Watch the $SYSTEM_DESCRIPTION browser headers state file

[Path]
PathModified=$HTTP_STATE
Unit=$SYSTEM_SLUG-http-headers.service

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable -q $SYSTEM_SLUG-http-headers.path
systemctl start $SYSTEM_SLUG-http-headers.path
if (( HTTPS_PORT == 443 )); then REDIRECT_HOST='$host'; else REDIRECT_HOST="\$host:$HTTPS_PORT"; fi
# S-4: OCSP stapling asks the CA for the revocation proof and hands it to the client; only for a public CA (Let's Encrypt).
# A private or self-signed certificate has no public responder, so stapling stays off there. The resolver is systemd-resolved,
# which Ubuntu Server runs by default; without a resolver stapling only logs a notice.
STAPLING=''
if (( TLS_MODE == 1 || TLS_MODE == 4 )); then
  STAPLING=$'ssl_stapling on;\n  ssl_stapling_verify on;\n  ssl_trusted_certificate '"$CERT_PATH"$';\n  resolver 127.0.0.53 valid=300s;'
fi
# Map tiles (contract 0.15.341, off unless TILES_DIR is set): the site map can draw real map tiles, served from this server only (same address as the app, so the
# page security policy is unchanged). Put the tiles in TILES_DIR as {z}/{x}/{y}.png and set the address /tiles/{z}/{x}/{y}.png in Settings > Screens > Map.
TILES_LOCATION=''
if [[ -n "${TILES_DIR:-}" ]]; then
  TILES_LOCATION=$(render_template "$TEMPLATES/nginx-tiles.location.tpl" - TILES_DIR="${TILES_DIR%/}" NGX_CSP_INC="$NGX_CSP_INC" NGX_HTTP_INC="$NGX_HTTP_INC" HSTS_VALUE="$HSTS_VALUE") || die "Could not write the map tiles location."
fi
# the site as it is now, put back if nginx rejects the new one (nothing is reloaded in that case)
SITE_BEFORE=$(mktemp)
if [[ -f $SITE ]]; then cp -f "$SITE" "$SITE_BEFORE"; else rm -f "$SITE_BEFORE"; fi
render_template "$TEMPLATES/nginx-site.conf.tpl" "$SITE" HTTP_PORT="$HTTP_PORT" HTTPS_PORT="$HTTPS_PORT" SERVER_NAME="$SERVER_NAME" ACME_ROOT="$ACME_ROOT" \
  REDIRECT_HOST="$REDIRECT_HOST" CERT_PATH="$CERT_PATH" KEY_PATH="$KEY_PATH" WEB_ROOT="$WEB_ROOT" API_HOST=127.0.0.1 API_PORT="$API_PORT" \
  NGX_CSP_INC="$NGX_CSP_INC" NGX_HTTP_INC="$NGX_HTTP_INC" HSTS_VALUE="$HSTS_VALUE" STAPLING="$STAPLING" TILES_LOCATION="$TILES_LOCATION" SYSTEM_NGINX_SSL_CACHE="$SYSTEM_NGINX_SSL_CACHE" SYSTEM_NGINX_API_ZONE="$SYSTEM_NGINX_API_ZONE" SYSTEM_NGINX_AUTH_ZONE="$SYSTEM_NGINX_AUTH_ZONE" SYSTEM_NGINX_CONN_ZONE="$SYSTEM_NGINX_CONN_ZONE" || die "Could not write the nginx site."
# S-3: per-address request and connection limits. The zones live in conf.d (http context); the site below references them.
# The API's own limiters (progressive sign-in, per-person heavy routes) stay the primary defence; nginx is the outer layer that
# also covers a flooded address before the API spends work on it.
cat > $SYSTEM_LIMITS_FILE <<EOF
limit_req_zone \$binary_remote_addr zone=$SYSTEM_NGINX_API_ZONE:10m rate=30r/s;
limit_req_zone \$binary_remote_addr zone=$SYSTEM_NGINX_AUTH_ZONE:10m rate=10r/m;
limit_conn_zone \$binary_remote_addr zone=$SYSTEM_NGINX_CONN_ZONE:10m;
EOF
ln -sf "$SITE" /etc/nginx/sites-enabled/$SYSTEM_SITE_NAME
rm -f /etc/nginx/sites-enabled/default
# nginx before 1.25 does not know "http2 on;": fall back to the old syntax.
if ! nginx -t 2>/dev/null; then
  sed -i -e '/^  http2 on;$/d' -e "s/listen $HTTPS_PORT ssl;/listen $HTTPS_PORT ssl http2;/" "$SITE"
fi
if ! nginx -t; then
  if [[ -s $SITE_BEFORE ]]; then cp -f "$SITE_BEFORE" "$SITE"; warn "The previous nginx site was put back ($SITE); nginx was not reloaded."
  else rm -f "$SITE"; fi
  rm -f "$SITE_BEFORE"
  die "nginx rejected the new configuration (see the messages above). Fix it, then run the installer again."
fi
rm -f "$SITE_BEFORE"
systemctl enable -q nginx
systemctl reload nginx || systemctl restart nginx

# ---------------------------------------------------------------- firewall
if (( USE_UFW )); then
  say "Configuring ufw"
  apt_install ufw
  ufw allow "$SSH_PORT/tcp"
  ufw allow "$HTTP_PORT/tcp"
  ufw allow "$HTTPS_PORT/tcp"
  ufw --force enable
fi

# ---------------------------------------------------------------- host hardening (S-4)
say "Hardening the host"
# Security updates install themselves. Ubuntu's default unattended-upgrades config already covers the security pocket; the
# 20auto-upgrades file turns the mechanism on. HARDENING=off in the environment skips this section (an appliance image that
# manages its own updates).
if [[ ${HARDENING:-on} != off ]]; then
  apt_install unattended-upgrades fail2ban
  if [[ -n $OFFLINE_BUNDLE ]]; then
    # An offline server must not try to reach the archives on a timer: periodic apt stays off
    # until an admin with a network (or a newer bundle) turns it on deliberately.
    warn "Offline bundle: unattended-upgrades is installed but its periodic network checks stay OFF."
    cat > /etc/apt/apt.conf.d/20auto-upgrades <<EOF
APT::Periodic::Update-Package-Lists "0";
APT::Periodic::Unattended-Upgrade "0";
EOF
  else
    cat > /etc/apt/apt.conf.d/20auto-upgrades <<EOF
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
  fi
  # fail2ban on SSH: an address that keeps failing sign-in is banned for an hour (default filter, 5 tries in 10 minutes).
  cat > /etc/fail2ban/jail.d/gsdn-sshd.local <<EOF
[sshd]
enabled = true
port = ${SSH_PORT:-22}
bantime = 1h
EOF
  systemctl enable -q fail2ban
  systemctl restart fail2ban
  # S-4: optional SSH key-only enforcement (SSHD_ENFORCE_KEYS=on). Off by default: a wrong sshd edit locks everyone out.
  # Guards: a key must already work, the config is backed up, the new config is tested before it is applied, and the
  # rollback is a single file removal.
  if [[ ${SSHD_ENFORCE_KEYS:-off} == on ]]; then
    key_found=""
    for d in /root /home/*; do
      [[ -s "$d/.ssh/authorized_keys" ]] && key_found=1
    done
    if [[ -z $key_found ]]; then
      warn "SSHD_ENFORCE_KEYS=on but no ~/.ssh/authorized_keys found anywhere; leaving sshd unchanged."
    else
      cp -a /etc/ssh/sshd_config "/etc/ssh/sshd_config.gsdn-backup-$(date +%Y%m%d%H%M%S)"
      cat > /etc/ssh/sshd_config.d/gsdn-keys-only.conf <<EOF2
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
EOF2
      if sshd -t; then
        systemctl reload ssh 2>/dev/null || systemctl reload sshd
        say "SSH password sign-in disabled (keys only). Rollback: rm /etc/ssh/sshd_config.d/gsdn-keys-only.conf && systemctl reload ssh"
      else
        rm -f /etc/ssh/sshd_config.d/gsdn-keys-only.conf
        warn "sshd rejected the new config (sshd -t failed); left unchanged. Backup kept at /etc/ssh/sshd_config.gsdn-backup-*"
      fi
    fi
  fi
fi

# ---------------------------------------------------------------- done
say "Done"
cat <<EOF
Open:            $APP_URL
Sign in:         your local account (employee ID, email or phone, and password)
API service:     systemctl status $SYSTEM_API_UNIT   |   journalctl -u $SYSTEM_API_UNIT -f
Database:        sudo -u postgres psql -p $DB_PORT $DB_NAME
Documents:       $( [[ $STORAGE_MODE == minio ]] && echo "MinIO on 127.0.0.1:$MINIO_PORT (systemctl status $SYSTEM_MINIO_UNIT), bucket pmis" || echo "local disk, $STORAGE_DIR" )
Settings:        $SYSTEM_ENV_FILE (secrets; readable by root and the API service only)
Upgrade later:   git pull, then run this script again and press Enter at each question
Security:        $( [[ ${HARDENING:-on} != off ]] && echo "automatic security updates on, fail2ban watches SSH" || echo "host hardening skipped (HARDENING=off)" )
EOF
cat <<EOF

Keep an offline copy (paper or a USB stick in a safe, NOT on this server). Without it a lost disk means lost
data and every user signs up for two-factor again. The values are in $SYSTEM_ENV_FILE and stay on the server:
  - DB_PASSWORD         the database password
  - FILE_ENC_KEY        encrypts the uploaded documents (keep FILE_ENC_KEY_ID and FILE_ENC_OLD_KEYS with it)
  - LOG_HMAC_KEY        masks identifiers in the security log
  - TOTP_ENC_KEY        encrypts the two-factor secrets
  - INTEGRATION_ENC_KEY encrypts the external-integration secrets
  - PMIS_CONTEXT_KEY    signs each database session
When install-db-backup.sh ran, also copy the backup cipher keys in /etc/pgbackrest/conf.d/secret.conf; a backup
cannot be read without them.
Check the permissions of these files at any time:  sudo bash tools/install/check-secrets.sh
Rotate the keys as docs/ops/key-rotation.md describes.
EOF
# S-4: password sign-in over SSH is the most common way into a server like this. The installer does not change sshd (a wrong
# edit locks everyone out); it prints the recommendation instead.
warn "SSH: once signing in with a key works, turn password sign-in off (PasswordAuthentication no in sshd_config, then reload ssh)."
if [[ $TLS_MODE == 3 ]]; then
  warn "Self-signed certificate: copy $TLS_DIR/fullchain.pem to each client PC and install it as a"
  warn "trusted root certificate, or the browser will block the app's service worker."
fi
