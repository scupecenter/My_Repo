#!/usr/bin/env bash
# PMO/PMIS: base backups of PMO/PMIS database with pgBackRest (owner answer Q196; RPO 15 minutes and RTO 4 hours, owner-answers-2026-11-04.md).
# PostgreSQL archives the WAL continuously (archive_command = pgbackrest archive-push, set by the
# provisioning helper from Settings > Backup).
# A point-in-time restore needs one base backup and the WAL after it. This script takes the base backups.
#
# Usage: db-backup.sh full | diff | weekly | monthly
#   full     nightly full backup to every repository in DB_BACKUP_REPOS (default: repository 1)
#   diff     differential backup to the same repositories (optional, between two full backups)
#   weekly   full backup to DB_BACKUP_WEEKLY_REPO (the weekly copy, 8 kept)
#   monthly  full backup to DB_BACKUP_MONTHLY_REPO (the monthly copy, 12 kept)
# Every repository is tried even when another one fails. The exit status is 1 when any of them failed.
# Each run writes one job_runs row (name db_basebackup), shown in Logs > Job runs, and a successful one a System Log row (source backup, event backup_ok).
#
# Run as postgres by the provisioning helper when the one API scheduler
# requests the screen-scheduled backup. There is no timer and no manual run.
set -euo pipefail
# Zero environment inheritance from the first command (db-common.sh
# repeats the full scrub before reading the provisioned record): a fixed
# PATH and no loader/CDPATH redirection for the dirname/cd below.
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export PATH
IFS=$' \t\n'
umask 027
unset CDPATH ENV BASH_ENV LD_PRELOAD LD_LIBRARY_PATH LD_AUDIT
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=db-common.sh
. "$HERE/db-common.sh"
db_require PGBACKREST_CONFIG PGBACKREST_INCLUDE DB_BACKUP_STANZA DB_PORT DB_NAME || exit 2
DB_BACKUP_REPOS=${DB_BACKUP_REPOS:-}
DB_BACKUP_WEEKLY_REPO=${DB_BACKUP_WEEKLY_REPO:-}
DB_BACKUP_MONTHLY_REPO=${DB_BACKUP_MONTHLY_REPO:-}

MODE=${1:-}
case $MODE in
  full)    REPOS=$DB_BACKUP_REPOS;        TYPE=full ;;
  diff)    REPOS=$DB_BACKUP_REPOS;        TYPE=diff ;;
  weekly)  REPOS=$DB_BACKUP_WEEKLY_REPO;  TYPE=full ;;
  monthly) REPOS=$DB_BACKUP_MONTHLY_REPO; TYPE=full ;;
  *) echo "usage: db-backup.sh full | diff | weekly | monthly" >&2; exit 2 ;;
esac
[[ -n $REPOS ]] || { echo "db-backup: no repository is configured for '$MODE' in Settings > Backup" >&2; exit 2; }
[[ -r $PGBACKREST_CONFIG ]] || { echo "db-backup: cannot read $PGBACKREST_CONFIG" >&2; exit 2; }
command -v pgbackrest >/dev/null || { echo "db-backup: pgbackrest is not installed on this server" >&2; exit 2; }

RUN_ID=$(db_job_start db_basebackup)
OK=''
FAILED=''
for r in $REPOS; do
  if ! [[ $r =~ ^[1-9][0-9]?$ ]]; then
    echo "db-backup: '$r' is not a repository number" >&2
    FAILED+=" $r"
    continue
  fi
  if err=$(db_pgbackrest --repo="$r" --type="$TYPE" backup 2>&1); then
    echo "db-backup: $MODE ($TYPE) to repository $r: ok"
    OK+=" $r"
  else
    echo "db-backup: $MODE ($TYPE) to repository $r FAILED: $(printf '%s' "$err" | tail -n 3)" >&2
    FAILED+=" $r"
  fi
done

DETAIL="{\"mode\":\"$MODE\",\"ok\":\"${OK# }\",\"failed\":\"${FAILED# }\"}"
# A successful backup (to at least one repository) is also written to the System Log: source backup, level info, context script db-backup,
# event backup_ok, type full or diff. The project data reset in Settings (migration 0146) runs only after such a row within its window.
if [[ -n $OK ]]; then
  CTX="{\"script\":\"db-backup\",\"event\":\"backup_ok\",\"mode\":\"$MODE\",\"type\":\"$TYPE\",\"repos\":\"${OK# }\",\"failed\":\"${FAILED# }\",\"stanza\":\"$DB_BACKUP_STANZA\"}"
  db_psql -v msg="Database backup completed ($MODE, $TYPE) to repository ${OK# }" -v ctx="$CTX" >/dev/null 2>&1 <<'SQL' || echo "db-backup: could not write the System Log row" >&2
SELECT log_system_write('info'::text, 'backup', :'msg'::text, :'ctx'::jsonb, NULL, NULL);
SQL
fi
if [[ -z $FAILED ]]; then
  db_job_finish "$RUN_ID" ok "" "" "$DETAIL"
  exit 0
fi
db_job_finish "$RUN_ID" failed "" "backup failed for repository${FAILED}" "$DETAIL"
exit 1
