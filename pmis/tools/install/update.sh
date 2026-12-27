#!/usr/bin/env bash
# PMO/PMIS: update an existing installation, without questions, from a
# vendor-signed update package only.
#   sudo SHAM_UPDATE_PACKAGE=/path/to/signed-package bash pmis/tools/install/update.sh
#
# Fail-closed signed-update gate: a plain git pull is not proof the new code
# came from the vendor, so there is no unsigned path and no opt-out. The
# package (a directory holding manifest.json, manifest.json.sig and the
# artifact) must verify against the vendor public key embedded at
# packaging beside the verifier (the only trust root for this gate)
# before anything is fetched,
# and the tree is then fast-forwarded to exactly the commit named in the
# verified manifest — never to whatever the branch tip happens to be.
# SHAM_REQUIRE_SIGNED_UPDATES=0, SHAM_TRUSTED_UPDATE_KEY and
# SHAM_VERIFY_TEST_MODE in the environment are refused outright: nothing in
# the environment can disable verification, replace the trust root, or let
# a test verification reach an install. While the embedded key is absent or still
# the release placeholder every update is refused (fail-closed) until
# packaging embeds the real vendor public key. The vendor key entered in
# Settings > Data > Activation stays sealed in the database, governs
# in-application verification only, and is never written to a server file.
# Data and settings are kept. This gate covers code updates only; in-system
# settings and configuration changes are unaffected.
set -euo pipefail
_install_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; . "$_install_dir/lib-system-identifier.sh"  # installation names derived from the one identifier registry
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
[[ $EUID -eq 0 ]] || { echo "Run as root: sudo bash $0" >&2; exit 1; }

# A previous installation is recognised at the current layout path and at
# the legacy path that predates it. The legacy install.conf stays accepted
# until migrate-layout.sh (run below, after the signed tree is in place)
# has relocated it: refusing it here would strand every pre-layout server
# before the migration that is supposed to bring it forward could run.
INSTALL_CONF=$SYSTEM_INSTALL_CONF
LEGACY_INSTALL_CONF=/etc/gsdn-pmis/install.conf
if [[ ! -r "$INSTALL_CONF" && ! -r "$LEGACY_INSTALL_CONF" ]]; then
  echo "No previous installation found ($INSTALL_CONF and legacy $LEGACY_INSTALL_CONF both missing). Run: sudo bash pmis/tools/install/install-ubuntu.sh" >&2
  exit 1
fi
if [[ ! -r "$INSTALL_CONF" && -r "$LEGACY_INSTALL_CONF" ]]; then
  echo "==> Previous installation found at the legacy layout ($LEGACY_INSTALL_CONF); it will be brought to the current layout below, keeping its saved answers."
fi
cd "$REPO"
BRANCH=$(git rev-parse --abbrev-ref HEAD)

# --- Refuse every environment override of the gate ---------------------------
if [[ -n "${SHAM_TRUSTED_UPDATE_KEY:-}" ]]; then
  echo "Refusing to update: SHAM_TRUSTED_UPDATE_KEY is not accepted; the vendor key embedded at packaging beside the verifier is the only trust root and cannot be replaced from the environment." >&2
  exit 1
fi
case "${SHAM_REQUIRE_SIGNED_UPDATES:-1}" in
  1) ;;
  *) echo "Refusing to update: SHAM_REQUIRE_SIGNED_UPDATES=${SHAM_REQUIRE_SIGNED_UPDATES} is not accepted; signed-update verification is always required and cannot be disabled (fail-closed, no opt-out, no plain git pull)." >&2; exit 1 ;;
esac
if [[ -n "${SHAM_VERIFY_TEST_MODE:-}" ]]; then
  echo "Refusing to update: SHAM_VERIFY_TEST_MODE is set; a test verification must never reach an install. Unset it and re-run with a package signed by the real vendor key." >&2
  exit 1
fi
# None of these may leak into the verifier or the installer either.
unset SHAM_TRUSTED_UPDATE_KEY SHAM_REQUIRE_SIGNED_UPDATES SHAM_VERIFY_TEST_MODE

if [[ -z "${SHAM_UPDATE_PACKAGE:-}" ]]; then
  echo "Refusing unsigned update: a vendor-signed update package is always required; there is no plain-pull path." >&2
  echo "Re-run with the signed package directory:" >&2
  echo "  sudo SHAM_UPDATE_PACKAGE=/path/to/signed-package bash pmis/tools/install/update.sh" >&2
  exit 1
fi
[[ -d "$SHAM_UPDATE_PACKAGE" ]] || { echo "Signed update package directory not found: $SHAM_UPDATE_PACKAGE. Refusing to update." >&2; exit 1; }

VERIFIER="$REPO/pmis/tools/install/verify-update-package.sh"
[[ -f "$VERIFIER" ]] || { echo "Signed update package given but verifier not found: $VERIFIER. Refusing to update." >&2; exit 1; }

# Installed version for the downgrade/from-version guards: the saved
# answers first (current layout, then legacy), the environment only as a
# fallback when neither file records one. Unknown means refused below.
INSTALLED_VERSION=""
for conf in "$INSTALL_CONF" "$LEGACY_INSTALL_CONF"; do
  [[ -r "$conf" ]] || continue
  INSTALLED_VERSION=$(sed -n 's/^\(SHAM_\|INSTALLED_\)\?VERSION=//p' "$conf" | tail -1 | tr -d '"'\'' \r')
  [[ -n "$INSTALLED_VERSION" ]] && break
done
if [[ -z "$INSTALLED_VERSION" && -n "${SHAM_INSTALLED_VERSION:-}" ]]; then
  INSTALLED_VERSION="$SHAM_INSTALLED_VERSION"
  echo "WARNING: installed version taken from SHAM_INSTALLED_VERSION because install.conf records none." >&2
fi
[[ -n "$INSTALLED_VERSION" ]] || { echo "Refusing to update: the installed version is unknown (no VERSION in $INSTALL_CONF or $LEGACY_INSTALL_CONF), so the downgrade guard cannot run (fail-closed)." >&2; exit 1; }

# Verify once, on the verifier's pinned snapshot. The commit installed is
# the one the verifier writes to this private file after every check has
# passed; the manifest on disk is never re-read or re-parsed here, so
# swapping it after verification cannot change what gets installed.
VERIFIED_COMMIT_FILE="$(mktemp)"
trap 'rm -f "$VERIFIED_COMMIT_FILE"' EXIT
chmod 600 "$VERIFIED_COMMIT_FILE"
echo "==> Verifying signed update package: $SHAM_UPDATE_PACKAGE"
if ! VERIFY_OUTPUT="$(env -u SHAM_TRUSTED_UPDATE_KEY -u SHAM_REQUIRE_SIGNED_UPDATES -u SHAM_VERIFY_TEST_MODE \
      bash "$VERIFIER" --package "$SHAM_UPDATE_PACKAGE" \
        --installed-version "$INSTALLED_VERSION" \
        --verified-commit-out "$VERIFIED_COMMIT_FILE" 2>&1)"; then
  echo "$VERIFY_OUTPUT" >&2
  echo "Signed update package verification FAILED. Refusing to update; nothing was fetched or pulled." >&2
  exit 1
fi
echo "$VERIFY_OUTPUT"
case "$VERIFY_OUTPUT" in
  *"TEST MODE"*)
    echo "Refusing to update: the verification ran in test mode, which must never reach an install." >&2
    exit 1 ;;
esac
PACKAGE_COMMIT="$(tr -d ' \r\n' < "$VERIFIED_COMMIT_FILE")"
rm -f "$VERIFIED_COMMIT_FILE"; trap - EXIT
[[ "$PACKAGE_COMMIT" =~ ^[0-9a-f]{40}$ ]] || { echo "ERROR: the verifier did not hand back a valid verified commit. Refusing to update; nothing was fetched." >&2; exit 1; }
echo "==> Signed update package verified (commit $PACKAGE_COMMIT)."

PREV_HEAD="$(git rev-parse HEAD)"
# Bind the installed tree to the signed package: fetch the branch, then
# fast-forward to the verified commit only — never to whatever the branch
# tip happens to be, and never with a reset that could discard local
# changes. A package commit that is not on the fetched branch, or not a
# fast-forward from here, is refused with the tree untouched.
echo "==> Fetching $BRANCH for signed package commit $PACKAGE_COMMIT"
git fetch origin "$BRANCH"
git cat-file -e "$PACKAGE_COMMIT^{commit}" 2>/dev/null || { echo "ERROR: signed package commit $PACKAGE_COMMIT was not fetched from origin/$BRANCH. Refusing to update; tree untouched at $PREV_HEAD." >&2; exit 1; }
git merge-base --is-ancestor "$PACKAGE_COMMIT" "origin/$BRANCH" || { echo "ERROR: signed package commit $PACKAGE_COMMIT is not on origin/$BRANCH. Refusing to update; tree untouched at $PREV_HEAD." >&2; exit 1; }
git merge-base --is-ancestor "$PREV_HEAD" "$PACKAGE_COMMIT" || { echo "ERROR: signed package commit $PACKAGE_COMMIT is not a fast-forward from $PREV_HEAD. Refusing to update; tree untouched." >&2; exit 1; }
git merge --ff-only "$PACKAGE_COMMIT"
[[ "$(git rev-parse HEAD)" == "$PACKAGE_COMMIT" ]] || { echo "ERROR: HEAD is not the signed package commit $PACKAGE_COMMIT after fast-forward. Refusing to continue." >&2; exit 1; }
echo "==> Installed tree is the signed package commit $PACKAGE_COMMIT."
git log --oneline -1
# An installation is brought to the current layout before anything else reads a path. Nothing happens on
# a new server or one already at the current layout. The installer below runs it again.
bash "$REPO/pmis/tools/install/migrate-layout.sh"
# The saved answers must survive the layout migration. migrate-layout.sh
# relocates the legacy tree; if it left the legacy install.conf behind
# without a current-layout copy, carry the answers over here — verified
# byte for byte, mode/owner preserved, the legacy file left untouched, and
# an existing current-layout file never overwritten. If both files exist
# with different contents, both are kept and the current one is used.
ensure_install_conf_migrated() {
  local tmp legacy_hash
  if [[ -r "$INSTALL_CONF" ]]; then
    if [[ -r "$LEGACY_INSTALL_CONF" && ! "$LEGACY_INSTALL_CONF" -ef "$INSTALL_CONF" ]] \
       && ! cmp -s "$LEGACY_INSTALL_CONF" "$INSTALL_CONF"; then
      echo "WARNING: both $INSTALL_CONF and legacy $LEGACY_INSTALL_CONF exist and differ; using $INSTALL_CONF and leaving the legacy file untouched (nothing overwritten, nothing lost)." >&2
    fi
    return 0
  fi
  if [[ -r "$LEGACY_INSTALL_CONF" ]]; then
    legacy_hash="$(sha256sum -- "$LEGACY_INSTALL_CONF" | awk '{print $1}')"
    mkdir -p "$(dirname "$INSTALL_CONF")"
    tmp="$(mktemp "$(dirname "$INSTALL_CONF")/.install.conf.migrating.XXXXXX")"
    cp -p -- "$LEGACY_INSTALL_CONF" "$tmp"
    if [[ "$(sha256sum -- "$tmp" | awk '{print $1}')" != "$legacy_hash" ]]; then
      rm -f "$tmp"
      echo "ERROR: copying legacy $LEGACY_INSTALL_CONF to $INSTALL_CONF did not verify byte for byte; refusing to continue with possibly lost answers. The legacy file is untouched." >&2
      exit 1
    fi
    # Hard-link into place: fails rather than overwriting if the target
    # appeared in the meantime.
    if ! ln -- "$tmp" "$INSTALL_CONF" 2>/dev/null; then
      rm -f "$tmp"
      [[ -r "$INSTALL_CONF" ]] || { echo "ERROR: could not place $INSTALL_CONF from legacy $LEGACY_INSTALL_CONF; refusing to continue. The legacy file is untouched." >&2; exit 1; }
      echo "WARNING: $INSTALL_CONF appeared during migration; using it and leaving legacy $LEGACY_INSTALL_CONF untouched." >&2
      return 0
    fi
    rm -f "$tmp"
    [[ "$(sha256sum -- "$INSTALL_CONF" | awk '{print $1}')" == "$legacy_hash" ]] \
      || { echo "ERROR: $INSTALL_CONF does not match legacy $LEGACY_INSTALL_CONF after migration; refusing to continue. The legacy file is untouched." >&2; exit 1; }
    echo "==> Saved answers carried from legacy $LEGACY_INSTALL_CONF to $INSTALL_CONF (verified identical; legacy file kept)."
    return 0
  fi
  echo "ERROR: neither $INSTALL_CONF nor legacy $LEGACY_INSTALL_CONF exists after the layout migration; the saved answers would be lost. Refusing to continue." >&2
  exit 1
}
ensure_install_conf_migrated
# 0074 (CHANGELOG 106): raise proxy_read_timeout of PMO/PMIS site to at least 300 s, also when the installer below stops early. Only that directive, only
# when it is lower; the file is put back when nginx -t refuses the result, and nginx is reloaded only after a good test. Running it again changes nothing.
patch_nginx_timeout() {
  local site=$SYSTEM_SITE_FILE want=300 backup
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
  local env=$SYSTEM_ENV_FILE dir user=$SYSTEM_USER n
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
# systemd hardening, then verifies them. Idempotent.
if [[ -r "$REPO/pmis/tools/install/lib-permissions.sh" ]]; then
  # shellcheck source=lib-permissions.sh
  source "$REPO/pmis/tools/install/lib-permissions.sh"
  sham_harden_dir "$SYSTEM_CONF_DIR" 750 root "$SYSTEM_USER"
  sham_harden_secret_file "$SYSTEM_ENV_FILE" 640 root "$SYSTEM_USER"
  sham_harden_secret_file "$SYSTEM_CONF_DIR/install.conf" 600 root root
  sham_harden_secret_file "$SYSTEM_CONF_DIR/backup.env" 640 root "$SYSTEM_USER"
  sham_harden_secret_file "$SYSTEM_CONF_DIR/restic.password" 640 root "$SYSTEM_USER"
  sham_harden_secret_file "$SYSTEM_CONF_DIR/minio.env" 640 root "$SYSTEM_MINIO_USER"
  echo "==> permissions: config/secrets re-applied (600/640); code and systemd verified by the installer below"
fi

# The installer may have changed in the signed commit: run the new copy.
# install-ubuntu.sh runs health-gate.sh after the API restarts and fails when the installation is not healthy.
unset SHAM_UPDATE_PACKAGE SHAM_INSTALLED_VERSION
exec bash "$REPO/pmis/tools/install/install-ubuntu.sh" --update
