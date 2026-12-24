#!/usr/bin/env bash
# Writes infra/docker/.env with new random keys. Never overwrites an existing file: a key in use must never change (stored files and
# two-factor secrets could not be read again). Answers can be given on the command line:
#   SERVER_NAME=ws.example.org HTTPS_PORT=443 HTTP_PORT=80 bash infra/docker/setup.sh
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$HERE/.env"
if [[ -e $ENV_FILE ]]; then
  # Keys in use never change; only the embedded-call keys (99953) are appended when an older .env lacks them.
  added=0
  grep -q '^LIVEKIT_API_KEY=' "$ENV_FILE" || { echo "LIVEKIT_API_KEY=sham-$(openssl rand -hex 6)" >> "$ENV_FILE"; added=1; }
  grep -q '^LIVEKIT_API_SECRET=' "$ENV_FILE" || { echo "LIVEKIT_API_SECRET=$(openssl rand -hex 32)" >> "$ENV_FILE"; added=1; }
  grep -q '^TURN_SECRET=' "$ENV_FILE" || { echo "TURN_SECRET=$(openssl rand -hex 32)" >> "$ENV_FILE"; added=1; }
  grep -q '^TURN_EXTERNAL_IP=' "$ENV_FILE" || { echo 'TURN_EXTERNAL_IP=' >> "$ENV_FILE"; added=1; }
  [[ $added == 1 ]] && echo "Appended the embedded LiveKit/TURN keys to $ENV_FILE (existing keys kept)."
  echo "$ENV_FILE exists and was kept (keys in use never change)."
  exit 0
fi
TURN_EXTERNAL_IP=${TURN_EXTERNAL_IP:-}
SERVER_NAME=${SERVER_NAME:-localhost}
HTTPS_PORT=${HTTPS_PORT:-443}
HTTP_PORT=${HTTP_PORT:-80}
[[ $HTTPS_PORT =~ ^[0-9]+$ && $HTTP_PORT =~ ^[0-9]+$ ]] || { echo "HTTPS_PORT and HTTP_PORT are numbers." >&2; exit 1; }
[[ -z $TURN_EXTERNAL_IP || $TURN_EXTERNAL_IP =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || { echo "TURN_EXTERNAL_IP is a public IPv4 address or empty." >&2; exit 1; }
[[ $SERVER_NAME =~ ^[A-Za-z0-9.-]+$ ]] || { echo "SERVER_NAME is a host name or an IPv4 address." >&2; exit 1; }
if [[ $HTTPS_PORT == 443 ]]; then APP_URL_PORT=''; else APP_URL_PORT=":$HTTPS_PORT"; fi
umask 077
cat > "$ENV_FILE" <<EOT
# PMO/PMIS (Docker). Written by setup.sh. Keep this file private; back it up with the data volumes.
SERVER_NAME=$SERVER_NAME
HTTPS_PORT=$HTTPS_PORT
HTTP_PORT=$HTTP_PORT
APP_URL_PORT=$APP_URL_PORT
CSP_MODE=report-only
DB_NAME=sham
DB_SUPER_PASSWORD=$(openssl rand -hex 24)
DB_APP_PASSWORD=$(openssl rand -hex 24)
LOG_HMAC_KEY=$(openssl rand -hex 32)
TOTP_ENC_KEY=$(openssl rand -hex 32)
INTEGRATION_ENC_KEY=$(openssl rand -hex 32)
FILE_ENC_KEY=$(openssl rand -hex 32)
FILE_ENC_KEY_ID=k1
SHAM_CONTEXT_KEY=$(openssl rand -hex 32)
# Optional: outbound mail (empty SMTP_HOST means mail is recorded, not sent). Virus scan is ON by default
# (clamav service in docker-compose.yml, fail_closed like the Ubuntu installer; Strix 2026-12-18).
SMTP_HOST=
SMTP_PORT=587
SMTP_TLS=starttls
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
# Embedded Connect calls (99953): LiveKit + coturn keys, generated once; enabling calls in Settings is enough.
LIVEKIT_API_KEY=sham-$(openssl rand -hex 6)
LIVEKIT_API_SECRET=$(openssl rand -hex 32)
TURN_SECRET=$(openssl rand -hex 32)
# Optional public IPv4 for coturn relay candidates behind NAT; empty on a direct public host.
TURN_EXTERNAL_IP=$TURN_EXTERNAL_IP
MALWARE_SCAN=clamd
CLAMD_HOST=clamav
CLAMD_PORT=3310
SCAN_FAILURE=fail_closed
EOT
echo "Wrote $ENV_FILE. Next: ADMIN_NAME=... ADMIN_EMAIL=... ADMIN_PASSWORD=... docker compose -f $HERE/docker-compose.yml up -d --build"
