#!/usr/bin/env bash
# Static smoke test of the Docker option. Needs no docker daemon: it checks what setup.sh writes and what the compose file declares.
# The full run (build, start, restart) is test-docker.sh. Run: bash infra/docker/test-compose-config.sh
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1" >&2; exit 1; }

# setup.sh writes .env next to itself: run a copy so the real folder stays untouched.
cp "$HERE/setup.sh" "$TMP/setup.sh"
SERVER_NAME=test.example HTTPS_PORT=8443 HTTP_PORT=8080 bash "$TMP/setup.sh" >/dev/null
ENV="$TMP/.env"; [[ -f $ENV ]] || bad "setup.sh wrote no .env"
for k in SERVER_NAME HTTPS_PORT HTTP_PORT DB_NAME DB_SUPER_PASSWORD DB_APP_PASSWORD LOG_HMAC_KEY TOTP_ENC_KEY FILE_ENC_KEY FILE_ENC_KEY_ID SHAM_CONTEXT_KEY; do
  v=$(grep -E "^$k=" "$ENV" | head -1 | cut -d= -f2-); [[ -n $v ]] || bad ".env has no value for $k"
done
ok ".env carries every required key with a value"
grep -q '^SERVER_NAME=test.example$' "$ENV" && grep -q '^HTTPS_PORT=8443$' "$ENV" || bad "setup.sh ignored SERVER_NAME or HTTPS_PORT"
ok "setup.sh keeps the server name and ports it was given"
# V14-13A: the collector bind defaults to loopback in the written .env, an explicit
# management-interface address is kept, and anything that is not one literal IP is refused.
grep -q '^COLLECTOR_BIND_ADDR=127.0.0.1$' "$ENV" || bad "setup.sh does not default COLLECTOR_BIND_ADDR to loopback"
mkdir "$TMP/explicit" "$TMP/bad"
cp "$HERE/setup.sh" "$TMP/explicit/setup.sh"; cp "$HERE/setup.sh" "$TMP/bad/setup.sh"
COLLECTOR_BIND_ADDR=192.0.2.10 bash "$TMP/explicit/setup.sh" >/dev/null
grep -q '^COLLECTOR_BIND_ADDR=192.0.2.10$' "$TMP/explicit/.env" || bad "setup.sh ignored an explicit COLLECTOR_BIND_ADDR"
if COLLECTOR_BIND_ADDR=collector.example bash "$TMP/bad/setup.sh" >/dev/null 2>&1; then bad "setup.sh accepted a host name as COLLECTOR_BIND_ADDR"; fi
[[ ! -e $TMP/bad/.env ]] || bad "setup.sh wrote .env for an invalid COLLECTOR_BIND_ADDR"
ok "collector bind defaults to loopback, explicit address kept, host name refused"
n=$(grep -E '^(DB_SUPER_PASSWORD|DB_APP_PASSWORD|LOG_HMAC_KEY|TOTP_ENC_KEY|FILE_ENC_KEY|SHAM_CONTEXT_KEY)=' "$ENV" | cut -d= -f2- | sort -u | wc -l)
[[ $n -eq 6 ]] || bad "generated secrets are not all different ($n of 6)"
ok "the six generated secrets are all different"
[[ $(stat -c '%a' "$ENV") == 600 ]] && ok ".env is readable by its owner only" || bad ".env is not mode 600"

C="$HERE/docker-compose.yml"
for s in db migrate api worker collector web; do grep -qE "^  $s:" "$C" || bad "compose has no $s service"; done
ok "compose declares db, migrate, api, worker, collector and web"
# Only web and the packet collector publish ports. The database and API stay
# internal; collector host ports bind to loopback unless COLLECTOR_BIND_ADDR names one
# management interface (V14-13A), and must be firewalled to trusted sources.
pub=$(awk '/^  [a-z]+:/{svc=$1} /^    ports:/{print svc}' "$C" | tr -d ':' | sort -u | tr '\n' ' ')
[[ $pub == "collector web " ]] && ok "only collector and web publish ports" || bad "services publishing ports: $pub"
# V14-13A: exactly the three packet ports, each bound through COLLECTOR_BIND_ADDR with a
# loopback default; no short-syntax mapping (which would publish on every interface).
[[ $(grep -cF 'host_ip: "${COLLECTOR_BIND_ADDR:-127.0.0.1}"' "$C") -eq 3 ]] || bad "collector ports do not all default to a loopback bind"
for p in 'published: "514"' 'published: "162"'; do
  grep -qF -- "$p" "$C" || bad "collector misses published port $p"
done
[[ $(awk '/^  collector:/{f=1;next} /^  [a-z]+:/{f=0} f && /published:/{n++} END{print n+0}' "$C") -eq 3 ]] || bad "collector publishes an unexpected extra port"
if grep -qE '^      - "[0-9]+:[0-9]+/(udp|tcp)"' "$C"; then bad "collector still publishes a port on every interface"; fi
grep -A8 '^  collector:' "$C" >/dev/null
awk '/^  collector:/{f=1;next} /^  [a-z]+:/{f=0} f' "$C" | grep -q 'JOBS_ENABLED: "false"' || bad "collector must not run background jobs"
ok "collector publishes exactly syslog/SNMP ports on loopback by default and runs no jobs"
for v in pgdata storage anchors certs; do grep -qE "^  $v:" "$C" || bad "compose has no $v volume"; done
ok "compose keeps data in named volumes"
grep -q 'image: pgvector/pgvector:pg16' "$C" && ok "db image carries pgvector (migration 9735)" || bad "db image has no pgvector"
grep -q 'migration-checksums.sh' "$HERE/Dockerfile.api" && ok "api image carries migration-checksums.sh for lib-migrate.sh" || bad "Dockerfile.api misses migration-checksums.sh"
for v in SYSTEM_NGINX_SSL_CACHE SYSTEM_NGINX_API_ZONE SYSTEM_NGINX_AUTH_ZONE SYSTEM_NGINX_CONN_ZONE; do
  grep -q "$v=" "$HERE/web-entrypoint.sh" || bad "web-entrypoint.sh does not pass $v"
done
ok "web entrypoint passes every nginx template value"
grep -q 'limit_req_zone' "$HERE/web-entrypoint.sh" && grep -q 'limit_conn_zone' "$HERE/web-entrypoint.sh" && ok "web entrypoint defines the rate-limit zones" || bad "web entrypoint defines no zones"
echo "docker config: all checks passed"
