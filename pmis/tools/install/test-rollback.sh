#!/usr/bin/env bash
# Tests the code-only path of rollback.sh with temporary folders and a fake systemctl (no root, no database): the API and the web app swap to the
# previous release, a second run swaps back, a missing previous release stops it, --with-db refuses without a dump. Run: tools/install/test-rollback.sh
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1" >&2; exit 1; }
printf '#!/usr/bin/env bash\necho "$*" >> "%s/calls"\n' "$T" > "$T/fakectl"; chmod +x "$T/fakectl"
mkdir -p "$T/api" "$T/api.old" "$T/web" "$T/web.old"; echo new > "$T/api/v"; echo old > "$T/api.old/v"; echo new > "$T/web/v"; echo old > "$T/web.old/v"
run() { ROLLBACK_TEST=1 API_ROOT="$T/api" WEB_ROOT="$T/web" SYSTEMCTL="$T/fakectl" BACKUP_DIR="$T/none" CONF="$T/none.conf" bash "$HERE/rollback.sh" "$@"; }
run >/dev/null
[[ $(cat "$T/api/v") == old && $(cat "$T/api.old/v") == new && $(cat "$T/web/v") == old && $(cat "$T/web.old/v") == new ]] && ok "API and web app go back to the previous release" || bad "swap"
grep -q '^stop gsdn-pmis-api$' "$T/calls" && grep -q '^start gsdn-pmis-api$' "$T/calls" && ok "API stopped and started" || bad "service calls"
run >/dev/null
[[ $(cat "$T/api/v") == new && $(cat "$T/web/v") == new ]] && ok "a second run returns to the newer release" || bad "swap back"
rm -rf "$T/api.old"
if run >/dev/null 2>&1; then bad "no previous release accepted"; else ok "no previous API release stops it"; fi
mkdir -p "$T/api.old"
if run --with-db >/dev/null 2>&1; then bad "--with-db without a dump accepted"; else ok "--with-db without install.conf or dump stops before anything changes"; fi
[[ $(cat "$T/api/v") == new ]] && ok "nothing was swapped by the refused run" || bad "refused run changed files"
if run --bogus >/dev/null 2>&1; then bad "unknown option accepted"; else ok "unknown option refused"; fi
echo "rollback: all checks passed"
