#!/usr/bin/env bash
# CI test of the Docker option on a clean runner: setup, build, start, check, start again, check, remove.
# Needs docker with the compose plugin, curl and openssl. Uses ports 8080/8443 and throwaway values.
#   bash infra/docker/test-docker.sh [--keep]     (--keep leaves the containers and volumes running)
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
C=(docker compose -f "$HERE/docker-compose.yml")
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1" >&2; "${C[@]}" logs --no-color --tail 60 >&2 || true; exit 1; }
cleanup() { [[ ${1:-} == --keep ]] || "${C[@]}" down -v --remove-orphans >/dev/null 2>&1 || true; }
trap 'cleanup "${1:-}"' EXIT
rm -f "$HERE/.env"
SERVER_NAME=127.0.0.1 HTTPS_PORT=8443 HTTP_PORT=8080 bash "$HERE/setup.sh" >/dev/null
export ADMIN_NAME="CI Admin" ADMIN_EMAIL=ci-admin@example.test ADMIN_PASSWORD=ci-only-admin-test-value-1   # throwaway values on a throwaway runner
BASE=https://127.0.0.1:8443

check() {
  local code
  code=$(curl -ks -o /dev/null -w '%{http_code}' "$BASE/") && [[ $code == 200 ]] && ok "$1: web answers 200" || bad "$1: web answered $code"
  code=$(curl -ks -o /dev/null -w '%{http_code}' "$BASE/api/v1/auth/session") && [[ $code == 401 ]] && ok "$1: API answers 401 without a session" || bad "$1: API answered $code"
  headers=$(curl -ksI "$BASE/")
  for h in strict-transport-security x-content-type-options x-frame-options referrer-policy \
           permissions-policy cross-origin-opener-policy cross-origin-embedder-policy \
           cross-origin-resource-policy content-security-policy; do
    grep -qi "^$h:" <<<"$headers" || bad "$1: missing $h header"
  done
  grep -qi '^cross-origin-embedder-policy: require-corp' <<<"$headers" || bad "$1: COEP is not require-corp"
  grep -qi '^permissions-policy:.*camera=()' <<<"$headers" || bad "$1: Permissions-Policy does not deny camera"
  ok "$1: security headers (HSTS, CSP, Permissions-Policy, COOP/COEP/CORP)"
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:8080/") && [[ $code == 301 ]] && ok "$1: http redirects to https" || bad "$1: http answered $code"
  code=$(curl -ks -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -X POST "$BASE/api/v1/auth/local/login" \
    --data "{\"identifier\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\"}") && [[ $code == 200 ]] && ok "$1: the first admin signs in" || bad "$1: sign-in answered $code"
}

# "up -d" returns when the web container has started; it waits for the migrate step to finish and the API to be healthy first.
"${C[@]}" up -d --build || bad "start"
for i in $(seq 1 30); do curl -ks -o /dev/null "$BASE/" && break; sleep 1; done
check "first start"
# V14-13A: with no COLLECTOR_BIND_ADDR given, the packet ports are published on loopback
# only, never on every interface.
for p in "1514 udp" "1514 tcp" "1162 udp"; do
  read -r port proto <<<"$p"
  bound=$("${C[@]}" port --protocol "$proto" collector "$port") || bad "collector port $port/$proto is not published"
  [[ $bound == 127.0.0.1:* ]] || bad "collector port $port/$proto bound to $bound, not loopback"
done
ok "collector packet ports bind to loopback by default"
"${C[@]}" logs migrate --no-color | grep -q 'Created. Two-factor is off' && ok "first start created the first admin" || bad "no admin was created"
# Second start: recreate every container. The admin exists, so nothing about the admin is passed. Data lives in the volumes.
( unset ADMIN_NAME ADMIN_EMAIL ADMIN_PASSWORD; "${C[@]}" up -d --force-recreate ) || bad "second start"
for i in $(seq 1 30); do curl -ks -o /dev/null "$BASE/" && break; sleep 1; done
check "second start"
"${C[@]}" logs migrate --no-color | grep -q 'Nothing new' && ok "second start: no migration was applied again" || bad "migrations ran again"
echo "docker: all checks passed"
