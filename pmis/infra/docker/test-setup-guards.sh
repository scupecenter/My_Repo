#!/usr/bin/env bash
# Guards of the Docker option that need no docker daemon: what setup.sh refuses and keeps, and how compose orders and protects its services.
# Complements test-compose-config.sh. Run: bash infra/docker/test-setup-guards.sh
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1" >&2; exit 1; }
run_setup() { rm -rf "$TMP/s"; mkdir "$TMP/s"; cp "$HERE/setup.sh" "$TMP/s/setup.sh"; (cd "$TMP/s" && env "$@" bash setup.sh >/dev/null 2>&1); }

# setup.sh refuses a port that is not a number and a server name with odd characters, and writes no .env then.
for bad_in in "HTTPS_PORT=44x" "HTTP_PORT=-1" "SERVER_NAME=a;b" "SERVER_NAME=a b" 'SERVER_NAME=$(id)'; do
  if run_setup "$bad_in"; then bad "setup.sh accepted $bad_in"; fi
  [[ ! -e $TMP/s/.env ]] || bad "setup.sh wrote .env for $bad_in"
done
ok "setup.sh refuses bad ports and server names and writes nothing"

# An existing .env is never overwritten: keys in use must not change.
run_setup SERVER_NAME=first.example
cp "$TMP/s/.env" "$TMP/before"
(cd "$TMP/s" && SERVER_NAME=second.example bash setup.sh >/dev/null)
cmp -s "$TMP/before" "$TMP/s/.env" || bad "setup.sh changed an existing .env"
ok "an existing .env is kept unchanged"

# A non-default HTTPS port goes into APP_URL_PORT; port 443 leaves it empty.
run_setup HTTPS_PORT=8443; grep -q '^APP_URL_PORT=:8443$' "$TMP/s/.env" || bad "APP_URL_PORT missing for 8443"
run_setup HTTPS_PORT=443;  grep -q '^APP_URL_PORT=$' "$TMP/s/.env" || bad "APP_URL_PORT not empty for 443"
ok "APP_URL_PORT follows the HTTPS port"

C="$HERE/docker-compose.yml"
# Start order: migrate waits for a healthy db, api waits for a finished migrate, web waits for a healthy api.
grep -qE 'db: \{condition: service_healthy\}' "$C" || bad "migrate does not wait for a healthy db"
grep -qE 'migrate: \{condition: service_completed_successfully\}' "$C" || bad "api does not wait for migrate"
grep -qE 'api: \{condition: service_healthy\}' "$C" || bad "web does not wait for a healthy api"
ok "start order: db, then migrate, then api, then web"
# Every key is required from the environment (no default value), and no secret is written into the compose file.
for k in DB_SUPER_PASSWORD DB_APP_PASSWORD LOG_HMAC_KEY TOTP_ENC_KEY FILE_ENC_KEY PMIS_CONTEXT_KEY; do
  grep -qE "\\$\\{$k:\\?" "$C" || bad "$k is not required with an error message"
  if grep -E "^ *$k: *[^\$ ]" "$C" >/dev/null; then bad "$k has a literal value in compose"; fi
done
ok "secrets are required from .env and never written in compose"
# The admin password is passed from the shell only: setup.sh never writes it and .env.example-style files do not carry it.
if grep -q 'ADMIN_PASSWORD' "$HERE/setup.sh" && grep -E '^ADMIN_PASSWORD=' "$HERE/setup.sh" >/dev/null; then bad "setup.sh writes ADMIN_PASSWORD"; fi
ok "setup.sh does not write the admin password"
# .env stays out of git and out of the image.
grep -rqE '(^|/)\.env' "$HERE/../../.dockerignore" || bad ".env is not in .dockerignore"
ok ".env is in .dockerignore"
echo "docker guards: all checks passed"
