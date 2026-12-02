#!/usr/bin/env bash
# U-03 (one notification writer): a migration may not INSERT INTO notifications directly. It calls notify(...) (db/sql/1097), so the policy gate,
# quiet time, dedupe and the personal layer are never skipped by accident. Files that already wrote directly when this check was added are listed
# in notify-writer-baseline.txt and shrink as they are converted; a new file may not be added to that list.
# A deliberate direct insert in a new migration carries the line  -- notify-direct-ok: <reason>  and is reviewed by hand.
# Run from the repository root:  bash pmis/tools/checks/check-notify-writer.sh
set -euo pipefail
base=pmis/tools/checks/notify-writer-baseline.txt
fail=0
for f in pmis/db/sql/*.sql; do
  name=$(basename "$f")
  grep -qiE 'INSERT[[:space:]]+INTO[[:space:]]+(public\.)?notifications([[:space:]]|\()' "$f" || continue
  grep -qxF "$name" "$base" && continue
  grep -q -- '-- notify-direct-ok:' "$f" && continue
  echo "direct insert into notifications: $name (use notify(), db/sql/1097_notify_pipeline.sql)"; fail=1
done
# the baseline only shrinks: every listed file must still exist and still insert directly
while read -r name; do
  [ -n "$name" ] || continue
  if [ ! -f "pmis/db/sql/$name" ] || ! grep -qiE 'INSERT[[:space:]]+INTO[[:space:]]+(public\.)?notifications([[:space:]]|\()' "pmis/db/sql/$name"; then
    echo "baseline entry no longer needed, remove it: $name"; fail=1
  fi
done < "$base"
[ "$fail" -eq 0 ] && echo "notify writer ok"
exit "$fail"
