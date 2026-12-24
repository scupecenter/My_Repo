#!/usr/bin/env bash
# Renders every template in infra/templates with sample values and checks the result: no @@ marker left, the values are in, nginx and systemd
# variables stay as written, and a missing value or a wrong name stops the render. Needs only bash and python3.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
T="$HERE/../../infra/templates"
. "$HERE/lib-render.sh"
O=$(mktemp -d); trap 'rm -rf "$O"' EXIT
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1" >&2; exit 1; }
CSP="add_header Content-Security-Policy-Report-Only \"default-src 'self'\" always;"

render_template "$T/nginx-site.conf.tpl" "$O/site" HTTP_PORT=80 HTTPS_PORT=8443 SERVER_NAME=ws.example.test ACME_ROOT=/var/www/letsencrypt REDIRECT_HOST='$host:8443' \
  CERT_PATH=/c/full.pem KEY_PATH=/c/key.pem WEB_ROOT=/var/www/example SYSTEM_NGINX_SSL_CACHE=EXAMPLESSL SYSTEM_NGINX_API_ZONE=example_api SYSTEM_NGINX_AUTH_ZONE=example_auth SYSTEM_NGINX_CONN_ZONE=example_conn API_HOST=127.0.0.1 API_PORT=3000 CSP_DIRECTIVE="$CSP" HSTS_VALUE=max-age=1 HSTS_VALUE="max-age=1" STAPLING= TILES_LOCATION="$(render_template "$T/nginx-tiles.location.tpl" - TILES_DIR=/srv/tiles CSP_DIRECTIVE="$CSP" HSTS_VALUE="max-age=1")" LIVEKIT_LOCATION="  location /livekit/ { proxy_pass http://127.0.0.1:7880/; }"
! grep -q '@@' "$O/site" && ok "nginx site: no marker left" || bad "nginx site: marker left"
grep -q 'zone=example_auth' "$O/site" && grep -q 'shared:EXAMPLESSL:' "$O/site" && ok "nginx zones derived" || bad "nginx zones"
grep -q 'listen 8443 ssl;' "$O/site" && grep -q 'proxy_pass http://127.0.0.1:3000;' "$O/site" && grep -q 'return 301 https://$host:8443$request_uri;' "$O/site" && ok "nginx site: values and nginx variables" || bad "nginx site values"
grep -q 'location /tiles/' "$O/site" && grep -q 'alias /srv/tiles/;' "$O/site" && ok "nginx site: map tiles location is included" || bad "tiles location missing"
grep -q 'location /livekit/' "$O/site" && grep -q 'proxy_pass http://127.0.0.1:7880/;' "$O/site" && ok "nginx site: embedded LiveKit signaling location is included" || bad "livekit location missing"
render_template "$T/nginx-site.conf.tpl" "$O/site2" HTTP_PORT=80 HTTPS_PORT=443 SERVER_NAME=a REDIRECT_HOST='$host' CERT_PATH=c KEY_PATH=k WEB_ROOT=/w API_HOST=api API_PORT=1 CSP_DIRECTIVE= HSTS_VALUE=x TILES_LOCATION= LIVEKIT_LOCATION= ACME_ROOT=/a STAPLING= SYSTEM_NGINX_SSL_CACHE=XSSL SYSTEM_NGINX_API_ZONE=x_api SYSTEM_NGINX_AUTH_ZONE=x_auth SYSTEM_NGINX_CONN_ZONE=x_conn
grep -q 'proxy_pass http://api:1;' "$O/site2" && ok "nginx site: the API host is a value (a container name works)" || bad "api host"
! grep -q 'location /tiles/' "$O/site2" && ok "nginx site: no tiles location without TILES_DIR" || bad "tiles location without TILES_DIR"
render_template "$T/nginx-acme.conf.tpl" "$O/acme" HTTP_PORT=80 SERVER_NAME=a ACME_ROOT=/a && ! grep -q '@@' "$O/acme" && ok "nginx ACME site" || bad "acme"
render_template "$T/api.service.tpl" "$O/api" CONF_DIR=/etc/example SERVICE_USER=example SYSTEM_DESCRIPTION=PMO/PMIS SYSTEM_ENV_FILE_NAME=example.env API_AFTER=" x.service" API_ROOT=/opt/a STORAGE_DIR=/s ANCHOR_DIR=/an
grep -q '^Description=PMO/PMIS API$' "$O/api" && grep -q '^EnvironmentFile=/etc/example/example.env$' "$O/api" && grep -q '^After=network.target postgresql@16-main.service x.service$' "$O/api" && grep -q '^ExecStart=/usr/bin/node /opt/a/dist/main.js$' "$O/api" && ok "api unit" || bad "api unit"
render_template "$T/minio.service.tpl" "$O/minio" CONF_DIR=/etc/example SYSTEM_DESCRIPTION=PMO/PMIS SYSTEM_MINIO_USER=example-minio MINIO_BIN=/usr/local/bin/minio MINIO_DIR=/m
grep -q 'ExecStart=/usr/local/bin/minio server $MINIO_OPTS $MINIO_VOLUMES' "$O/minio" && ok "minio unit keeps systemd variables" || bad "minio unit"
render_template "$T/livekit.service.tpl" "$O/livekit" CONF_DIR=/etc/example SYSTEM_DESCRIPTION=PMO/PMIS SYSTEM_LIVEKIT_USER=example-livekit LIVEKIT_BIN=/usr/local/bin/livekit-server
grep -q '^ExecStart=/usr/local/bin/livekit-server --config /etc/example/livekit.yaml$' "$O/livekit" && grep -q '^EnvironmentFile=/etc/example/livekit.env$' "$O/livekit" && ok "livekit unit" || bad "livekit unit"
render_template "$T/coturn.service.tpl" "$O/coturn" CONF_DIR=/etc/example SYSTEM_DESCRIPTION=PMO/PMIS COTURN_BIN=/usr/bin/turnserver
grep -q '^ExecStart=/usr/bin/turnserver -c /etc/example/coturn.conf$' "$O/coturn" && ok "coturn unit" || bad "coturn unit"
render_template "$T/files-backup.service.tpl" "$O/fb" SERVICE_USER=u CONF=/c BACKUP_ENV=/b SYSTEM_DESCRIPTION=PMO/PMIS SYSTEM_API_UNIT=example-api SYSTEM_LIB_DIR=/usr/local/lib/example SYSTEM_CONF_DIR=/etc/example SYSTEM_STAGING_DIR=/var/tmp/example-files-staging SYSTEM_STATE_DIR=/var/lib/example && render_template "$T/files-backup.timer.tpl" "$O/fbt" SYSTEM_DESCRIPTION=PMO/PMIS && grep -q '^ReadOnlyPaths=/usr/local/lib/example /etc/example$' "$O/fb" && grep -q '^ReadWritePaths=-/var/tmp/example-files-staging -/var/lib/example$' "$O/fb" && ok "file backup units" || bad "file backup units"
render_template "$T/db-job.service.tpl" "$O/dj" DESCRIPTION=x PG_VER=16 PG_CLUSTER=main ENV_FILE=/e LIB=/l EXEC="db-backup.sh full" SYSTEM_DESCRIPTION=PMO/PMIS
grep -q '^After=postgresql@16-main.service$' "$O/dj" && grep -q '^ExecStart=/bin/bash /l/db-backup.sh full$' "$O/dj" && ok "db job service" || bad "db job service"
render_template "$T/db-job.timer.tpl" "$O/djt" DESCRIPTION=x ONCALENDAR='*:0/15' && grep -q '^OnCalendar=\*:0/15$' "$O/djt" && ok "db job timer" || bad "db job timer"
{ render_template "$T/pgbackrest-global.conf.tpl" - DATE=now; render_template "$T/pgbackrest-stanza.conf.tpl" - STANZA=example PG_VER=16 PG_CLUSTER=main DB_PORT=5432; } > "$O/pgbr"
grep -q '^\[example\]$' "$O/pgbr" && grep -q '^pg1-port=5432$' "$O/pgbr" && ok "pgBackRest config" || bad "pgbackrest"

echo keep > "$O/keep"
if render_template "$T/nginx-acme.conf.tpl" "$O/keep" HTTP_PORT=80 SERVER_NAME=a 2>/dev/null; then bad "missing value accepted"; else [[ $(cat "$O/keep") == keep ]] && ok "a missing value stops the render and leaves the destination alone" || bad "destination changed"; fi
echo "templates: all checks passed"
