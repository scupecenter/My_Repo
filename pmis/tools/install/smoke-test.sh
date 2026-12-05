#!/usr/bin/env bash
# GSDN Workspace: smoke test of a running installation, from the outside (what a browser and the web app would meet). Safe on a live server:
# it only reads, and it signs in as nobody.
#   bash pmis/tools/install/smoke-test.sh [base-url]        default https://127.0.0.1 (a self-signed certificate is accepted)
# Checks:
#   1. the main screens (/, /login, /sites, /dashboard, /settings, /library): served 200 with the web app's index page;
#   2. the script and style files the index names load (200, not empty), with the right content type;
#   3. the security headers of the index (nosniff, frame options, referrer policy);
#   4. GET /api/v1/health answers 200 and a status that is not "down";
#   5. the core API routes exist and are guarded: without a session each answers 401 (404 means the route is missing, 5xx means it is broken).
#   6. when SMOKE_IDENTIFIER and SMOKE_PASSWORD are set (environment only, never arguments): sign in with that local account, then every core
#      route answers 200 with the session (me, session, sites, regions, notifications, users, groups, roles, registers, dashboard), then sign out.
#      Use a System Admin without two-factor, such as the account the installer just created. Without them this part is skipped, and said so.
# Exit status 0: all passed. 1: something failed (every failure is printed).
set -uo pipefail
BASE=${1:-https://127.0.0.1}
BASE=${BASE%/}
fail=0
ok()  { printf 'ok   %s\n' "$*"; }
bad() { printf 'FAIL %s\n' "$*" >&2; fail=1; }
cu() { curl -ksS --max-time 20 "$@"; }

index=$(cu "$BASE/" 2>/dev/null) || index=''
[[ -n $index ]] || { bad "no answer from $BASE/"; exit 1; }

for path in / /login /sites /dashboard /settings /library; do
  code=$(cu -o /dev/null -w '%{http_code}' "$BASE$path" 2>/dev/null || true)
  code=${code:-000}
  if [[ $code != 200 ]]; then bad "screen $path returned $code"; continue; fi
  if grep -qi '<div id="root"' <<<"$(cu "$BASE$path" 2>/dev/null)"; then ok "screen $path (200, web app index)"; else bad "screen $path is not the web app index"; fi
done

# assets named by the index
mapfile -t assets < <(grep -oE '(src|href)="/assets/[^"]+\.(js|css)"' <<<"$index" | sed -E 's/^(src|href)="//; s/"$//' | sort -u)
(( ${#assets[@]} > 0 )) || bad "the index names no script or style file under /assets/"
for a in "${assets[@]}"; do
  hdr=$(cu -D - -o /dev/null -w 'CODE=%{http_code} SIZE=%{size_download}\n' "$BASE$a" 2>/dev/null | tr -d '\r')
  code=$(sed -n 's/.*CODE=\([0-9]*\).*/\1/p' <<<"$hdr"); size=$(sed -n 's/.*SIZE=\([0-9]*\).*/\1/p' <<<"$hdr")
  ctype=$(grep -i '^content-type:' <<<"$hdr" | head -1 | tr 'A-Z' 'a-z')
  case $a in
    *.js)  want='javascript' ;;
    *.css) want='text/css' ;;
  esac
  if [[ $code == 200 && ${size:-0} -gt 0 && $ctype == *"$want"* ]]; then ok "asset $a ($size bytes)"; else bad "asset $a: status ${code:-?}, size ${size:-0}, ${ctype:-no content type}"; fi
done

hdrs=$(cu -D - -o /dev/null "$BASE/" 2>/dev/null | tr -d '\r' | tr 'A-Z' 'a-z')
for h in x-content-type-options x-frame-options referrer-policy; do
  grep -q "^$h:" <<<"$hdrs" && ok "header $h" || bad "header $h missing on the index"
done

body=$(cu "$BASE/api/v1/health" 2>/dev/null || true)
st=$(python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get("status",""))' "$body" 2>/dev/null || true)
if [[ -n $st && $st != down ]]; then ok "health: $st"; else bad "health: no usable answer or status down"; fi

for r in me sites regions notifications dashboard users groups roles registers search; do
  code=$(cu -o /dev/null -w '%{http_code}' "$BASE/api/v1/$r" 2>/dev/null || true)
  if [[ $code == 401 ]]; then ok "API /$r needs a session (401)"; else bad "API /$r answered ${code:-none} without a session (expected 401)"; fi
done

# 6. signed in
if [[ -n ${SMOKE_IDENTIFIER:-} && -n ${SMOKE_PASSWORD:-} ]]; then
  JAR=$(mktemp); trap 'rm -f "$JAR"' EXIT
  login=$(python3 -c 'import json,os; print(json.dumps({"identifier": os.environ["SMOKE_IDENTIFIER"], "password": os.environ["SMOKE_PASSWORD"]}))' \
    | cu -c "$JAR" -H 'Content-Type: application/json' --data-binary @- -o /dev/null -w '%{http_code}' "$BASE/api/v1/auth/local/login" 2>/dev/null || true)
  if [[ $login != 200 ]]; then
    bad "sign-in answered ${login:-none} (the account must exist, be a local account and have no two-factor)"
  else
    sess=$(cu -b "$JAR" "$BASE/api/v1/auth/session" 2>/dev/null || true)
    auth=$(python3 -c 'import json,sys; d=json.loads(sys.argv[1]); print("yes" if d.get("authenticated") else "no")' "$sess" 2>/dev/null || echo no)
    if [[ $auth == yes ]]; then ok "signed in"; else bad "the sign-in did not give a session (two-factor or a forced password change?)"; fi
    if [[ $auth == yes ]]; then
      for r in me auth/session sites regions notifications users groups roles registers dashboard; do
        code=$(cu -b "$JAR" -o /dev/null -w '%{http_code}' "$BASE/api/v1/$r" 2>/dev/null || true)
        if [[ $code == 200 ]]; then ok "signed in: /$r (200)"; else bad "signed in: /$r answered ${code:-none} (expected 200)"; fi
      done
      csrf=$(python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get("csrf_token",""))' "$sess" 2>/dev/null || true)
      cu -b "$JAR" -X POST -H "X-CSRF-Token: $csrf" -o /dev/null "$BASE/api/v1/auth/logout" 2>/dev/null || true
    fi
  fi
else
  echo "skip signed-in checks (set SMOKE_IDENTIFIER and SMOKE_PASSWORD to run them)"
fi

(( fail == 0 )) && echo "smoke test: all checks passed" || echo "smoke test: FAILED" >&2
exit $fail
