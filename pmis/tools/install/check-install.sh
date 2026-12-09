#!/usr/bin/env bash
# Sham PMIS: check a finished installation (used by CI after a fresh install; also safe to run by hand on a server).
#   sudo bash pmis/tools/install/check-install.sh [https-port]
# Checks: services running, API answers behind nginx, web app served, every migration in the repository applied.
set -euo pipefail
HTTPS_PORT=${1:-443}
SHAM_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
fail=0
ok()  { printf 'ok   %s\n' "$*"; }
bad() { printf 'FAIL %s\n' "$*" >&2; fail=1; }

for u in postgresql@16-main sham-api nginx; do
  systemctl is-active -q "$u" && ok "service $u is running" || bad "service $u is not running"
done

code=$(curl -ks -o /dev/null -w '%{http_code}' "https://127.0.0.1:$HTTPS_PORT/api/v1/auth/session" || true)
[[ $code == 401 || $code == 200 ]] && ok "API answers through nginx ($code)" || bad "API through nginx returned '$code'"

code=$(curl -ks -o /dev/null -w '%{http_code}' "https://127.0.0.1:$HTTPS_PORT/" || true)
[[ $code == 200 ]] && ok "web app is served (200)" || bad "web app returned '$code'"
body=$(curl -ks "https://127.0.0.1:$HTTPS_PORT/" || true)
grep -qi '<div id="root"' <<<"$body" && ok "web app index has the root element" || bad "web app index has no root element"

port=$(sed -n 's/^DATABASE_URL=.*:\([0-9]\+\)\/[^/]*$/\1/p' /etc/sham/sham.env | tail -1)
db=$(sed -n 's/^DATABASE_URL=.*\/\([^/?]*\).*$/\1/p' /etc/sham/sham.env | tail -1)
want=$(find "$SHAM_DIR/apps/api/prisma/migrations" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*' | wc -l)
schema=$(sudo -u postgres psql -p "${port:-5432}" -d "${db:-pmis}" -qAt -c "SELECT CASE WHEN to_regclass('sham_admin.migrations') IS NOT NULL THEN 'sham_admin' ELSE 'pmis_admin' END")
have=$(sudo -u postgres psql -p "${port:-5432}" -d "${db:-pmis}" -qAt -c "SELECT count(*) FROM \"$schema\".migrations" || echo 0)
[[ $want == "$have" ]] && ok "migrations applied: $have of $want" || bad "migrations applied: $have of $want"

exit $fail
