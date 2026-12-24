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
for k in SERVER_NAME HTTPS_PORT HTTP_PORT DB_NAME DB_SUPER_PASSWORD DB_APP_PASSWORD LOG_HMAC_KEY TOTP_ENC_KEY FILE_ENC_KEY FILE_ENC_KEY_ID SHAM_CONTEXT_KEY LIVEKIT_API_KEY LIVEKIT_API_SECRET TURN_SECRET; do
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
for s in db migrate api web livekit coturn; do grep -qE "^  $s:" "$C" || bad "compose has no $s service"; done
ok "compose declares db, migrate, api, web, livekit and coturn"
# Only web and the embedded call services publish ports: the database and the API stay internal. LiveKit
# media (7881/tcp, 50000-50100/udp) and coturn TURN (3478, relay range) must be reachable by browsers;
# signaling itself goes through web at /livekit.
pub=$(awk '/^  [a-z]+:/{svc=$1} /^    ports:/{print svc}' "$C" | tr -d ':' | sort -u | tr '\n' ' ')
[[ $pub == "coturn livekit web " ]] && ok "only web, livekit and coturn publish ports" || bad "services publishing ports: $pub"
grep -q 'livekit/livekit-server:v1.9.1@sha256:' "$C" && grep -q 'coturn/coturn:4.6.3@sha256:' "$C" || bad "call images are not digest-pinned"
ok "livekit and coturn images are digest-pinned"
for v in pgdata storage anchors certs; do grep -qE "^  $v:" "$C" || bad "compose has no $v volume"; done
ok "compose keeps data in named volumes"
grep -q 'image: pgvector/pgvector:pg16' "$C" && ok "db image carries pgvector (migration 9735)" || bad "db image has no pgvector"
grep -q 'migration-checksums.sh' "$HERE/Dockerfile.api" && ok "api image carries migration-checksums.sh for lib-migrate.sh" || bad "Dockerfile.api misses migration-checksums.sh"
for v in SYSTEM_NGINX_SSL_CACHE SYSTEM_NGINX_API_ZONE SYSTEM_NGINX_AUTH_ZONE SYSTEM_NGINX_CONN_ZONE; do
  grep -q "$v=" "$HERE/web-entrypoint.sh" || bad "web-entrypoint.sh does not pass $v"
done
ok "web entrypoint passes every nginx template value"
grep -q 'limit_req_zone' "$HERE/web-entrypoint.sh" && grep -q 'limit_conn_zone' "$HERE/web-entrypoint.sh" && ok "web entrypoint defines the rate-limit zones" || bad "web entrypoint defines no zones"
for p in '"7881:7881"' '"50000-50100:50000-50100/udp"' '"3478:3478"' '"3478:3478/udp"' '"49152-49252:49152-49252/udp"'; do
  grep -qF "$p" "$C" || bad "compose does not publish call port $p"
done
ok "compose publishes LiveKit media and coturn TURN ports (7881, 50000-50100/udp, 3478, 49152-49252/udp)"
grep -q '^TURN_EXTERNAL_IP=' "$ENV" || bad ".env has no TURN_EXTERNAL_IP line"
ok ".env carries TURN_EXTERNAL_IP (empty unless the host is behind NAT)"
echo "docker config: all checks passed"
