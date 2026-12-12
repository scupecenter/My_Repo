#!/usr/bin/env bash
# Sham PMIS: update an existing installation to the latest code, without questions.
# Pulls the branch, applies new migrations, rebuilds and restarts the API and the web app. Data and settings are kept.
#   sudo bash pmis/tools/install/update.sh
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
[[ $EUID -eq 0 ]] || { echo "Run as root: sudo bash $0" >&2; exit 1; }
[[ -r /etc/sham/install.conf || -r /etc/gsdn-pmis/install.conf ]] || { echo "No previous installation found. Run: sudo bash pmis/tools/install/install-ubuntu.sh" >&2; exit 1; }
cd "$REPO"
BRANCH=$(git rev-parse --abbrev-ref HEAD)
echo "==> Pulling $BRANCH"
git pull --ff-only origin "$BRANCH"
git log --oneline -1
# An installation is brought to the current layout before anything else reads a path. Nothing happens on
# a new server or one already at the current layout. The installer below runs it again.
bash "$REPO/pmis/tools/install/migrate-layout.sh"
# 0074 (CHANGELOG 106): raise proxy_read_timeout of Sham PMIS site to at least 300 s, also when the installer below stops early. Only that directive, only
# when it is lower; the file is put back when nginx -t refuses the result, and nginx is reloaded only after a good test. Running it again changes nothing.
patch_nginx_timeout() {
  local site=/etc/nginx/sites-available/sham want=300 backup
  [[ -f $site ]] && command -v nginx >/dev/null 2>&1 || return 0
  # shellcheck disable=SC2016
  awk -v w="$want" 'match($0, /^[[:space:]]*proxy_read_timeout[[:space:]]+[0-9]+s?;/) { v = substr($0, RSTART, RLENGTH); gsub(/[^0-9]/, "", v); if (v + 0 < w) found = 1 }
    END { exit !found }' "$site" || return 0
  backup=$(mktemp)
  cp -p "$site" "$backup"
  # shellcheck disable=SC2016
  awk -v w="$want" '{
    if (match($0, /^[[:space:]]*proxy_read_timeout[[:space:]]+[0-9]+s?;/)) {
      v = substr($0, RSTART, RLENGTH); n = v; gsub(/[^0-9]/, "", n)
      if (n + 0 < w) { ind = v; sub(/proxy_read_timeout.*/, "", ind); $0 = ind "proxy_read_timeout " w "s;" substr($0, RSTART + RLENGTH) }
    }
    print
  }' "$backup" > "$site"
  if nginx -t >/dev/null 2>&1; then
    systemctl reload nginx || true
    echo "==> nginx: proxy_read_timeout raised to ${want}s in $site"
  else
    cp -p "$backup" "$site"
    echo "WARNING: nginx refused the raised proxy_read_timeout; $site was put back unchanged." >&2
  fi
  rm -f "$backup"
}
patch_nginx_timeout

# 2026-11-10 (owner report): a folder inside the document store created by root (for example by a restore or a manual copy) made the API fail with
# EACCES when it created imports/<year>/<month>. Give anything in the store that the service user does not own back to it. Symbolic links are not
# followed, nothing outside the store is touched, and the modes are kept. Running it again changes nothing.
repair_storage_owner() {
  local env=/etc/sham/sham.env dir user=sham n
  [[ -r $env ]] || return 0
  dir=$(sed -n 's/^STORAGE_DIR=//p' "$env" | tail -1)
  [[ $dir == /* && $dir != / && -d $dir ]] && id -u "$user" >/dev/null 2>&1 || return 0
  # Hardened (security review 2026-11-10): the store is writable by the service user, so a path could be swapped for a link between find and chown.
  # Only real directories and single-link regular files on the same file system are changed; -execdir works from a descriptor-anchored
  # directory with the bare name, chown -h never follows a link, and links, devices and other types are left alone.
  local sel=( -xdev ! -user "$user" \( -type d -o \( -type f -links 1 \) \) )
  n=$(find "$dir" "${sel[@]}" -print | wc -l)
  [[ $n -gt 0 ]] || return 0
  find "$dir" "${sel[@]}" -execdir chown -h "$user:$user" {} +
  echo "==> document store: $n item(s) in $dir given back to $user"
}
repair_storage_owner

# Protection item 3: re-apply narrower permissions on every update, even if the installer
# below stops early. Secrets 600/640 now; the installer re-applies code-tree modes
# (root-owned, service read+execute only), writable-only data/log/upload dirs and the
# systemd hardening, then verifies them. Idempotent. إعادة تطبيق الصلاحيات الضيقة مع كل تحديث.
if [[ -r "$REPO/pmis/tools/install/lib-permissions.sh" ]]; then
  # shellcheck source=lib-permissions.sh
  source "$REPO/pmis/tools/install/lib-permissions.sh"
  sham_harden_dir /etc/sham 750 root sham
  sham_harden_secret_file /etc/sham/sham.env 640 root sham
  sham_harden_secret_file /etc/sham/install.conf 600 root root
  sham_harden_secret_file /etc/sham/backup.env 640 root sham
  sham_harden_secret_file /etc/sham/restic.password 640 root sham
  sham_harden_secret_file /etc/sham/minio.env 640 root sham-minio
  echo "==> permissions: config/secrets re-applied (600/640); code and systemd verified by the installer below"
fi

# The installer may have changed in this pull: run the new copy.
# install-ubuntu.sh runs health-gate.sh after the API restarts and fails when the installation is not healthy.
exec bash "$REPO/pmis/tools/install/install-ubuntu.sh" --update
