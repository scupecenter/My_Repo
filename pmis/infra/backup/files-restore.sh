#!/usr/bin/env bash
# PMO/PMIS: EMERGENCY restore of the stored files from the restic repository (owner answer Q134).
# A recovery door only: it never activates, prepares or schedules a backup; that happens only in
# Settings > Backup. Part of the restore drill (infra/RUNBOOK.md, section "Restore drill").
#
# Usage:   files-restore.sh <repository> <snapshot-id|latest> <empty-target-directory>
# Example: files-restore.sh /mnt/backup/files latest /var/restore/restored-files
# The repository is the one entered in Settings > Backup; its password is
# read from standard input (the sealed screen password, supplied by the
# admin at restore time) and never stored in a server file.
#
# It restores into the target directory, which must be empty or absent. It never writes to STORAGE_DIR or the bucket: after the restore,
# copy the tree back (or mount it) under the API's control, then run the verification in the runbook:
#   node dist/documents/storage-cli.js verify      (with the database restored from its dump, the same FILE_ENC_KEY)
# A restore is complete only when verify reports bad=0.
set -euo pipefail

REPO=${1:-}
SNAP=${2:-}
TARGET=${3:-}
[[ -n $REPO && -n $SNAP && -n $TARGET ]] || { echo "usage: files-restore.sh <repository> <snapshot-id|latest> <empty-target-directory>" >&2; exit 2; }
command -v restic >/dev/null || { echo "files-restore: restic is not installed" >&2; exit 1; }
IFS= read -r RESTIC_PASSWORD || true
[[ -n ${RESTIC_PASSWORD:-} ]] || { echo "files-restore: the repository password is read from standard input" >&2; exit 1; }
export RESTIC_REPOSITORY="$REPO" RESTIC_PASSWORD

if [[ -e $TARGET ]]; then
  [[ -d $TARGET ]] || { echo "files-restore: $TARGET is not a directory" >&2; exit 1; }
  if [[ -n $(ls -A "$TARGET") ]]; then
    echo "files-restore: $TARGET is not empty; choose an empty directory so nothing is overwritten" >&2
    exit 1
  fi
else
  mkdir -p "$TARGET"
fi

restic snapshots --tag files --json "$SNAP" >/dev/null 2>&1 || { echo "files-restore: snapshot $SNAP not found" >&2; exit 1; }
restic restore "$SNAP" --tag files --target "$TARGET"
FILES=$(find "$TARGET" -type f | wc -l)
BYTES=$(du -sb "$TARGET" | cut -f1)
echo "files-restore: restored $FILES files ($BYTES bytes) from snapshot $SNAP into $TARGET"
echo "files-restore: next, verify against the restored database (see infra/RUNBOOK.md, Restore drill)"
