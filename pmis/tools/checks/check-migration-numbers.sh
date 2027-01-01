#!/usr/bin/env bash
# ARC-05 migration naming gate. Run from the repository root:
#   bash pmis/tools/checks/check-migration-numbers.sh [migrations-dir]
#
# Accepted folder names, and nothing else:
#   000000_baseline            the frozen baseline (loads only into an empty database)
#   YYYYMMDDHHMM_name          every migration after the baseline; fixed width, so
#                              lexicographic order is chronological order
#   <4-8 digits>_name          legacy folders already shipped; the range is closed,
#                              a new legacy number must sort after the last legacy
#                              folder on main (9999_site_health_card) in byte order,
#                              which no 4-8 digit name does, so in practice new work
#                              takes a timestamp name. The 9999999x sweep folders of
#                              Wave 1A predate this gate and are named in the
#                              exceptions list below.
# A timestamp must be a real date/time, not twelve arbitrary digits.
set -uo pipefail
dir=${1:-pmis/apps/api/prisma/migrations}
fail=0
# ARC-05: legacy folders already on main are grandfathered by name; any other
# legacy folder is a new migration sorting before the last main migration
# (9999_site_health_card) in byte order and is refused. The 12850-12859
# batch-1A tail reservation is the one named exception range.
grandfather="$(dirname "$0")/migration-grandfather.txt"
exceptions=" 99999991_catalogue_tables 99999992_rls_closure_arc08 99999993_definer_owner_arc19 97033_multi_methodology_agile 99999994_multi_methodology_agile_guard 99999996_applied_sql_swallow_log "
for path in "$dir"/*/; do
  name=$(basename "$path")
  [[ $name == migration_lock.toml ]] && continue
  case " $exceptions " in *" $name "*) continue ;; esac
  if [[ $name == 000000_baseline ]]; then
    continue
  elif [[ $name =~ ^([0-9]{4})([0-9]{2})([0-9]{2})([0-9]{2})([0-9]{2})_[a-z0-9_]+$ ]]; then
    mo=${BASH_REMATCH[2]}; dy=${BASH_REMATCH[3]}; hh=${BASH_REMATCH[4]}; mi=${BASH_REMATCH[5]}
    if (( 10#$mo < 1 || 10#$mo > 12 || 10#$dy < 1 || 10#$dy > 31 || 10#$hh > 23 || 10#$mi > 59 )); then
      echo "migration number check: $name is not a real YYYYMMDDHHMM timestamp" >&2; fail=1
    fi
  elif [[ $name =~ ^1285[0-9]_[a-z0-9_]+$ ]]; then
    : # batch 1A tail reservation 12850-12859
  elif [[ $name =~ ^1288[0-4]_[a-z0-9_]+$ ]]; then
    : # T1 tail reservation 12880-12884 (verified free on main and carriers)
  elif [[ $name =~ ^[0-9]{4,8}_[a-z0-9_]+$ ]]; then
    if [[ -f $grandfather ]] && grep -qx "$name" "$grandfather"; then
      : # legacy folder, already on main
    else
      echo "migration number check: $name is a new legacy migration sorting before the last main migration; use a YYYYMMDDHHMM_name timestamp (ARC-05)" >&2; fail=1
    fi
  else
    echo "migration number check: $name is neither 000000_baseline, YYYYMMDDHHMM_name nor a legacy <digits>_name" >&2
    fail=1
  fi
done
[ "$fail" -eq 0 ] && echo "migration numbers ok"
exit "$fail"
