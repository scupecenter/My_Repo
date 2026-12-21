#!/usr/bin/env bash
# Decides which heavy CI jobs a pull request needs, from the changed file
# list on stdin (one path per line). Prints "api=<bool>" and "web=<bool>".
# Fail-open: an empty list, or any file this table does not know, runs both.
# API is skipped only when every changed file is under sham/apps/web or
# sham/docs (docs/ops stays: an API test reads it). Web is skipped only
# when every changed file is under sham/apps/api/test, sham/db, sham/infra
# or sham/docs (the web tests read apps/api/src, the migrations and the
# contract, so those always run it). The table is covered by
# changed-areas.test.sh, run in the same job before this script is used.
set -u
api=false; web=false; seen=false
while IFS= read -r f; do
  [ -n "$f" ] || continue
  seen=true
  case "$f" in
    sham/apps/web/*) ;;
    sham/docs/ops/*) api=true ;;
    sham/docs/*) ;;
    *) api=true ;;
  esac
  case "$f" in
    sham/apps/api/test/*|sham/db/*|sham/infra/*|sham/docs/*) ;;
    *) web=true ;;
  esac
done
if [ "$seen" = false ]; then api=true; web=true; fi
echo "api=$api"
echo "web=$web"
