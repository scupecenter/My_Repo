#!/usr/bin/env bash
# Writes infra/docker/.env with new random keys. Never overwrites an existing file: a key in use must never change (stored files and
# two-factor secrets could not be read again). Answers can be given on the command line:
#   SERVER_NAME=ws.example.org HTTPS_PORT=443 HTTP_PORT=80 bash infra/docker/setup.sh
#   COLLECTOR_BIND_ADDR=192.0.2.10 bash infra/docker/setup.sh   # SNMP/syslog bind (default 127.0.0.1)
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$HERE/.env"
[[ ! -e $ENV_FILE ]] || { echo "$ENV_FILE exists and was kept (keys in use never change)."; exit 0; }
SERVER_NAME=${SERVER_NAME:-localhost}
# V14-13A: host address the SNMP/syslog collector ports (514/162) bind to. Loopback by
# default so an idle collector is unreachable from the network; set it to the management
# interface address only when devices must send traps/syslog to this host.
COLLECTOR_BIND_ADDR=${COLLECTOR_BIND_ADDR:-127.0.0.1}
HTTPS_PORT=${HTTPS_PORT:-443}
HTTP_PORT=${HTTP_PORT:-80}
[[ $HTTPS_PORT =~ ^[0-9]+$ && $HTTP_PORT =~ ^[0-9]+$ ]] || { echo "HTTPS_PORT and HTTP_PORT are numbers." >&2; exit 1; }
[[ $SERVER_NAME =~ ^[A-Za-z0-9.-]+$ ]] || { echo "SERVER_NAME is a host name or an IPv4 address." >&2; exit 1; }
# One literal IP address (IPv4 or IPv6), never a host name: the bind must name exactly one
# interface. 0.0.0.0 / :: stay possible only as an explicit operator choice.
if [[ $COLLECTOR_BIND_ADDR =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
  IFS=. read -r _a _b _c _d <<<"$COLLECTOR_BIND_ADDR"
  for _o in $_a $_b $_c $_d; do (( 10#$_o <= 255 )) || { echo "COLLECTOR_BIND_ADDR is not a valid IPv4 address." >&2; exit 1; }; done
elif [[ ! $COLLECTOR_BIND_ADDR =~ ^[0-9A-Fa-f:]+$ || $COLLECTOR_BIND_ADDR != *:* ]]; then
  echo "COLLECTOR_BIND_ADDR must be one IPv4 or IPv6 address (default 127.0.0.1)." >&2; exit 1
fi
if [[ $COLLECTOR_BIND_ADDR == 0.0.0.0 || $COLLECTOR_BIND_ADDR == :: ]]; then
  echo "Warning: COLLECTOR_BIND_ADDR=$COLLECTOR_BIND_ADDR publishes the collector ports 514/162 on every interface; firewall them to trusted device sources only." >&2
fi
if [[ $HTTPS_PORT == 443 ]]; then APP_URL_PORT=''; else APP_URL_PORT=":$HTTPS_PORT"; fi
umask 077
cat > "$ENV_FILE" <<EOT
# PMO/PMIS (Docker). Written by setup.sh. Keep this file private; back it up with the data volumes.
SERVER_NAME=$SERVER_NAME
HTTPS_PORT=$HTTPS_PORT
HTTP_PORT=$HTTP_PORT
APP_URL_PORT=$APP_URL_PORT
CSP_MODE=enforce
# SNMP/syslog collector bind address (V14-13A): 127.0.0.1 = loopback only. Change to the
# management-interface address to receive from devices, then recreate the collector service.
COLLECTOR_BIND_ADDR=$COLLECTOR_BIND_ADDR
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
MALWARE_SCAN=clamd
CLAMD_HOST=clamav
CLAMD_PORT=3310
SCAN_FAILURE=fail_closed
EOT
echo "Wrote $ENV_FILE. Next: ADMIN_NAME=... ADMIN_EMAIL=... ADMIN_PASSWORD=... docker compose -f $HERE/docker-compose.yml up -d --build"
