#!/usr/bin/env bash
# PMO/PMIS: optional nightly backup of the stored files with restic (owner answer Q134). Called by install-ubuntu.sh when the owner chooses it,
# and runnable on its own:   sudo bash pmis/tools/install/install-file-backup.sh
#
# Why restic: it encrypts the repository, deduplicates, keeps snapshots with a retention policy in one command (14 daily, 8 weekly, 12 monthly)
# and sends to a local path, sftp or S3 alike. rsync would copy plaintext-looking trees without encryption or history. See infra/RUNBOOK.md.
#
# Asks (or reads FILES_BACKUP_REPO from the environment for a non-interactive run):
#   FILES_BACKUP_REPO   restic repository: an absolute path on another disk or share (/mnt/backup/gsdn-files),
#                       or sftp:user@host:/path for another building. The repository must not be on this server's data disk.
# Writes $SYSTEM_CONF_DIR/backup.env and $SYSTEM_CONF_DIR/restic.password (root and the service user only). The password is kept offline too:
# without it the backups cannot be read.
# Installs $SYSTEM_FILES_BACKUP_UNIT.service and .timer (every night at 02:30, server time).
set -euo pipefail
_install_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; . "$_install_dir/lib-system-identifier.sh"  # installation names derived from the one identifier registry

[[ $EUID -eq 0 ]] || { echo "Run as root: sudo bash $0" >&2; exit 1; }
CONF=$SYSTEM_ENV_FILE
BACKUP_ENV=$SYSTEM_CONF_DIR/backup.env
PASS_FILE=$SYSTEM_CONF_DIR/restic.password
SERVICE_USER=$SYSTEM_USER
SYSTEM_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SCRIPT="$SYSTEM_DIR/infra/backup/files-backup.sh"
STAGING=$SYSTEM_STAGING_DIR

[[ -r $CONF ]] || { echo "No installation found ($CONF missing). Run install-ubuntu.sh first." >&2; exit 1; }
[[ -r $SCRIPT ]] || { echo "Missing $SCRIPT" >&2; exit 1; }

REPO=${FILES_BACKUP_REPO:-}
if [[ -z $REPO ]]; then
  if [[ -r $BACKUP_ENV ]]; then REPO=$(sed -n 's/^RESTIC_REPOSITORY=//p' "$BACKUP_ENV"); fi
  REPO=${REPO:-$SYSTEM_BACKUP_DIR/restic}
  read -rp "Backup repository (absolute path on another disk, or sftp:user@host:/path) [$REPO]: " ans || true
  [[ -n ${ans:-} ]] && REPO=$ans
fi
[[ $REPO == /* || $REPO == sftp:* || $REPO == s3:* ]] || { echo "Use an absolute path, sftp:... or s3:..." >&2; exit 1; }

echo "==> Installing restic"
export DEBIAN_FRONTEND=noninteractive
# ARCH46-42: with OFFLINE_BUNDLE set (exported by install-ubuntu.sh) packages come from the
# verified bundle only (--no-download, named package proven present); no network fallback.
apt_install_offline() {
  if [[ -n ${OFFLINE_BUNDLE:-} ]]; then
    apt-get install -y -qq --no-download "$OFFLINE_BUNDLE"/apt/*.deb >/dev/null || { echo "Installing the bundled packages failed (a dependency is missing from $OFFLINE_BUNDLE/apt). Nothing was downloaded." >&2; exit 1; }
    local pkg
    for pkg in "$@"; do
      dpkg -s "$pkg" >/dev/null 2>&1 || { echo "The offline bundle does not provide the package $pkg. Rebuild the bundle including it, or run the online install." >&2; exit 1; }
    done
  else
    apt-get update -qq
    apt-get install -y -qq "$@" >/dev/null
  fi
}
apt_install_offline restic
id -u "$SERVICE_USER" >/dev/null 2>&1 || { echo "The service user $SERVICE_USER does not exist: run install-ubuntu.sh first." >&2; exit 1; }

echo "==> Password file (created once; never printed)"
install -d -m 750 -o root -g "$SERVICE_USER" $SYSTEM_CONF_DIR
if [[ ! -s $PASS_FILE ]]; then
  umask 077
  openssl rand -base64 36 >"$PASS_FILE"
  echo "   Created $PASS_FILE. Copy it to a safe place outside this server now."
fi
chown root:"$SERVICE_USER" "$PASS_FILE"
chmod 640 "$PASS_FILE"

if [[ $REPO != sftp:* && $REPO != s3:* ]]; then
  install -d -m 750 -o "$SERVICE_USER" -g "$SERVICE_USER" "$REPO"
fi

echo "==> Settings in $BACKUP_ENV"
cat >"$BACKUP_ENV" <<EOF
# Written by install-file-backup.sh on $(date -Is). Keep private (root and the service user).
RESTIC_REPOSITORY=$REPO
RESTIC_PASSWORD_FILE=$PASS_FILE
FILES_BACKUP_STAGING=$STAGING
EOF
chown root:"$SERVICE_USER" "$BACKUP_ENV"
chmod 640 "$BACKUP_ENV"

install -d -m 700 -o "$SERVICE_USER" -g "$SERVICE_USER" "$STAGING"
echo "==> Timer: every night at 02:30"
install -d -m 750 -o root -g "$SERVICE_USER" $SYSTEM_LIB_DIR
install -m 750 -o root -g "$SERVICE_USER" "$SCRIPT" $SYSTEM_LIB_DIR/files-backup.sh   # a copy, so the timer does not depend on the checkout
install -m 750 -o root -g "$SERVICE_USER" "$(dirname "$SCRIPT")/files-restore-test.sh" $SYSTEM_LIB_DIR/files-restore-test.sh
. "$SYSTEM_DIR/tools/install/lib-render.sh"
render_template "$SYSTEM_DIR/infra/templates/files-backup.service.tpl" /etc/systemd/system/$SYSTEM_FILES_BACKUP_UNIT.service \
  SERVICE_USER="$SERVICE_USER" CONF="$CONF" BACKUP_ENV="$BACKUP_ENV" SYSTEM_DESCRIPTION="$SYSTEM_DESCRIPTION" SYSTEM_API_UNIT="$SYSTEM_API_UNIT" SYSTEM_LIB_DIR="$SYSTEM_LIB_DIR" SYSTEM_CONF_DIR="$SYSTEM_CONF_DIR" SYSTEM_STAGING_DIR="$SYSTEM_STAGING_DIR" SYSTEM_STATE_DIR="$SYSTEM_STATE_DIR"
render_template "$SYSTEM_DIR/infra/templates/files-backup.timer.tpl" /etc/systemd/system/$SYSTEM_FILES_BACKUP_UNIT.timer SYSTEM_DESCRIPTION="$SYSTEM_DESCRIPTION"
# Weekly restore test (Sundays 05:00): newest snapshot is recent, the repository reads, a sample of files restores with the listed size.
cat >/etc/systemd/system/$SYSTEM_FILES_BACKUP_UNIT-restore-test.service <<EOF
[Unit]
Description=$SYSTEM_DESCRIPTION weekly restore test of the stored-files backup
After=network-online.target

[Service]
Type=oneshot
User=$SERVICE_USER
Group=$SERVICE_USER
EnvironmentFile=$CONF
EnvironmentFile=$BACKUP_ENV
ExecStart=/bin/bash $SYSTEM_LIB_DIR/files-restore-test.sh
PrivateTmp=false
Nice=10
IOSchedulingClass=idle
EOF
cat >/etc/systemd/system/$SYSTEM_FILES_BACKUP_UNIT-restore-test.timer <<EOF
[Unit]
Description=Weekly restore test of the $SYSTEM_DESCRIPTION stored-files backup

[Timer]
OnCalendar=Sun *-*-* 05:00:00
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable -q --now $SYSTEM_FILES_BACKUP_UNIT.timer $SYSTEM_FILES_BACKUP_UNIT-restore-test.timer
echo "Backup timer is on. Run once by hand: sudo systemctl start $SYSTEM_FILES_BACKUP_UNIT.service; logs: journalctl -u $SYSTEM_FILES_BACKUP_UNIT"
echo "Retention: 14 daily, 8 weekly, 12 monthly. Restore: infra/RUNBOOK.md (Restore drill)."
