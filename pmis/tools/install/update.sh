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

# Signed-update gate: a plain git pull is not proof the new code came from
# the vendor, so by default an update must present a vendor-signed package
# (SHAM_UPDATE_PACKAGE, a directory holding manifest.json, manifest.json.sig
# and the artifact) that verify-update-package.sh accepts against the
# embedded public key (trusted-update-key.pub) before anything is pulled.
# SHAM_REQUIRE_SIGNED_UPDATES=0 is the explicit, warned opt-out for
# operators who deliberately update from their own mirror/fork. This gate
# covers code updates only; in-system settings and configuration changes
# are unaffected.
REQUIRE_SIGNED_UPDATES="${SHAM_REQUIRE_SIGNED_UPDATES:-1}"
case "$REQUIRE_SIGNED_UPDATES" in
  0|1) ;;
  *) echo "SHAM_REQUIRE_SIGNED_UPDATES must be 0 or 1 (got: $REQUIRE_SIGNED_UPDATES). Refusing to update." >&2; exit 1 ;;
esac
if [[ -n "${SHAM_UPDATE_PACKAGE:-}" ]]; then
  VERIFIER="$REPO/pmis/tools/install/verify-update-package.sh"
  [[ -f "$VERIFIER" ]] || { echo "Signed update package given but verifier not found: $VERIFIER. Refusing to update." >&2; exit 1; }
  INSTALLED_VERSION="${SHAM_INSTALLED_VERSION:-}"
  if [[ -z "$INSTALLED_VERSION" ]]; then
    for conf in /etc/sham/install.conf /etc/gsdn-pmis/install.conf; do
      [[ -r "$conf" ]] || continue
      INSTALLED_VERSION=$(sed -n 's/^\(SHAM_\|INSTALLED_\)\?VERSION=//p' "$conf" | tail -1 | tr -d '"'"'"' \r')
      [[ -n "$INSTALLED_VERSION" ]] && break
    done
  fi
  echo "==> Verifying signed update package: $SHAM_UPDATE_PACKAGE"
  SHAM_REQUIRE_SIGNED_UPDATES="$REQUIRE_SIGNED_UPDATES" \
    bash "$VERIFIER" --package "$SHAM_UPDATE_PACKAGE" \
      ${INSTALLED_VERSION:+--installed-version "$INSTALLED_VERSION"} \
    || { echo "Signed update package verification FAILED. Refusing to update; nothing was pulled." >&2; exit 1; }
  echo "==> Signed update package verified."
elif [[ "$REQUIRE_SIGNED_UPDATES" == "1" ]]; then
  echo "Refusing unsigned update: signed updates are required (SHAM_REQUIRE_SIGNED_UPDATES=1, the default)" >&2
  echo "but no signed package was given. Re-run with SHAM_UPDATE_PACKAGE=/path/to/signed-package," >&2
  echo "or, only if you deliberately trust this git remote, opt out explicitly:" >&2
  echo "  sudo SHAM_REQUIRE_SIGNED_UPDATES=0 bash pmis/tools/install/update.sh" >&2
  exit 1
else
  echo "WARNING: SHAM_REQUIRE_SIGNED_UPDATES=0 — updating by plain git pull WITHOUT vendor signature verification." >&2
  echo "WARNING: only do this if you deliberately trust this git remote and branch." >&2
fi

PREV_HEAD="$(git rev-parse HEAD)"
if [[ -n "${SHAM_UPDATE_PACKAGE:-}" ]]; then
  # Bind the installed tree to the signed package: its manifest names the
  # exact commit it installs. Fetch the branch, then fast-forward to that
  # commit only — never to whatever the branch tip happens to be, and never
  # with a reset that could discard local changes. A package commit that is
  # not on the fetched branch, or not a fast-forward from here, is refused
  # with the tree untouched.
  PACKAGE_COMMIT="$(sed -n 's/.*"commit"[[:space:]]*:[[:space:]]*"\([0-9a-fA-F]\{40\}\)".*/\1/p' "$SHAM_UPDATE_PACKAGE/manifest.json" | head -1 | tr '[:upper:]' '[:lower:]')"
  [[ "$PACKAGE_COMMIT" =~ ^[0-9a-f]{40}$ ]] || { echo "ERROR: signed package manifest has no valid commit. Refusing to update; nothing was pulled." >&2; exit 1; }
  echo "==> Fetching $BRANCH for signed package commit $PACKAGE_COMMIT"
  git fetch origin "$BRANCH"
  git cat-file -e "$PACKAGE_COMMIT^{commit}" 2>/dev/null || { echo "ERROR: signed package commit $PACKAGE_COMMIT was not fetched from origin/$BRANCH. Refusing to update; tree untouched at $PREV_HEAD." >&2; exit 1; }
  git merge-base --is-ancestor "$PACKAGE_COMMIT" "origin/$BRANCH" || { echo "ERROR: signed package commit $PACKAGE_COMMIT is not on origin/$BRANCH. Refusing to update; tree untouched at $PREV_HEAD." >&2; exit 1; }
  git merge-base --is-ancestor "$PREV_HEAD" "$PACKAGE_COMMIT" || { echo "ERROR: signed package commit $PACKAGE_COMMIT is not a fast-forward from $PREV_HEAD. Refusing to update; tree untouched." >&2; exit 1; }
  git merge --ff-only "$PACKAGE_COMMIT"
  [[ "$(git rev-parse HEAD)" == "$PACKAGE_COMMIT" ]] || { echo "ERROR: HEAD is not the signed package commit $PACKAGE_COMMIT after fast-forward. Refusing to continue." >&2; exit 1; }
  echo "==> Installed tree is the signed package commit $PACKAGE_COMMIT."
else
  echo "==> Pulling $BRANCH"
  git pull --ff-only origin "$BRANCH"
fi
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

# The installer may have changed in this pull: run the new copy.
# install-ubuntu.sh runs health-gate.sh after the API restarts and fails when the installation is not healthy.
exec bash "$REPO/pmis/tools/install/install-ubuntu.sh" --update
