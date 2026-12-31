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
n=$(grep -E '^(DB_SUPER_PASSWORD|DB_APP_PASSWORD|LOG_HMAC_KEY|TOTP_ENC_KEY|FILE_ENC_KEY|SHAM_CONTEXT_KEY)=' "$ENV" | cut -d= -f2- | sort -u | wc -l)
[[ $n -eq 6 ]] || bad "generated secrets are not all different ($n of 6)"
ok "the six generated secrets are all different"
[[ $(stat -c '%a' "$ENV") == 600 ]] && ok ".env is readable by its owner only" || bad ".env is not mode 600"

C="$HERE/docker-compose.yml"
for s in db migrate api web; do grep -qE "^  $s:" "$C" || bad "compose has no $s service"; done
ok "compose declares db, migrate, api and web"
# Only the web service and the SNMP/syslog collector publish ports: the database and the API stay on the internal network.
pub=$(awk '/^  [a-z]+:/{svc=$1} /^    ports:/{print svc}' "$C" | tr -d ':' | sort -u | tr '\n' ' ')
[[ $pub == "collector web " ]] && ok "only web and the collector publish ports" || bad "services publishing ports: $pub"
[[ $(grep -cE '^      - "(514:1514/(udp|tcp)|162:1162/udp)"$' "$C") == 3 ]] && ok "the collector publishes syslog and SNMP traps only" || bad "unexpected collector ports"
for v in pgdata storage anchors certs; do grep -qE "^  $v:" "$C" || bad "compose has no $v volume"; done
ok "compose keeps data in named volumes"
grep -q 'image: pgvector/pgvector:pg16' "$C" && ok "db image carries pgvector (migration 9735)" || bad "db image has no pgvector"
grep -q 'migration-checksums.sh' "$HERE/Dockerfile.api" && ok "api image carries migration-checksums.sh for lib-migrate.sh" || bad "Dockerfile.api misses migration-checksums.sh"
grep -q 'CREATE ROLE pmis_app NOLOGIN' "$HERE/migrate.sh" && ok "migrate.sh creates the pmis_app alias the migrations grant to" || bad "migrate.sh does not create pmis_app"
grep -q 'TRUST_BUNDLE_PATH: ' "$C" && grep -q 'tools/install/trust-bundle.json' "$HERE/Dockerfile.api" && ok "the vendor trust bundle reaches the API" || bad "the API gets no TRUST_BUNDLE_PATH or no bundle"
for v in SYSTEM_NGINX_SSL_CACHE SYSTEM_NGINX_API_ZONE SYSTEM_NGINX_AUTH_ZONE SYSTEM_NGINX_CONN_ZONE; do
  grep -q "$v=" "$HERE/web-entrypoint.sh" || bad "web-entrypoint.sh does not pass $v"
done
ok "web entrypoint passes every nginx template value"
grep -q 'limit_req_zone' "$HERE/web-entrypoint.sh" && grep -q 'limit_conn_zone' "$HERE/web-entrypoint.sh" && ok "web entrypoint defines the rate-limit zones" || bad "web entrypoint defines no zones"
echo "docker config: all checks passed"
