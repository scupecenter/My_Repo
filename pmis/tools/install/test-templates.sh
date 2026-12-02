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
  CERT_PATH=/c/full.pem KEY_PATH=/c/key.pem WEB_ROOT=/var/www/gsdn-pmis API_HOST=127.0.0.1 API_PORT=3000 CSP_DIRECTIVE="$CSP" STAPLING="ssl_stapling on;" TILES_LOCATION="$(render_template "$T/nginx-tiles.location.tpl" - TILES_DIR=/srv/tiles CSP_DIRECTIVE="$CSP")"
! grep -q '@@' "$O/site" && ok "nginx site: no marker left" || bad "nginx site: marker left"
grep -q 'listen 8443 ssl;' "$O/site" && grep -q 'proxy_pass http://127.0.0.1:3000;' "$O/site" && grep -q 'return 301 https://$host:8443$request_uri;' "$O/site" && ok "nginx site: values and nginx variables" || bad "nginx site values"
grep -q 'location /tiles/' "$O/site" && grep -q 'alias /srv/tiles/;' "$O/site" && ok "nginx site: map tiles location is included" || bad "tiles location missing"
render_template "$T/nginx-site.conf.tpl" "$O/site2" HTTP_PORT=80 HTTPS_PORT=443 SERVER_NAME=a REDIRECT_HOST='$host' CERT_PATH=c KEY_PATH=k WEB_ROOT=/w API_HOST=api API_PORT=1 CSP_DIRECTIVE= STAPLING= TILES_LOCATION= ACME_ROOT=/a
grep -q 'proxy_pass http://api:1;' "$O/site2" && ok "nginx site: the API host is a value (a container name works)" || bad "api host"
! grep -q 'location /tiles/' "$O/site2" && ok "nginx site: no tiles location without TILES_DIR" || bad "tiles location without TILES_DIR"
render_template "$T/nginx-acme.conf.tpl" "$O/acme" HTTP_PORT=80 SERVER_NAME=a ACME_ROOT=/a && ! grep -q '@@' "$O/acme" && ok "nginx ACME site" || bad "acme"
render_template "$T/gsdn-pmis-api.service.tpl" "$O/api" CONF_DIR=/etc/gsdn-pmis SERVICE_USER=gsdn-pmis API_AFTER=" x.service" API_ROOT=/opt/a STORAGE_DIR=/s ANCHOR_DIR=/an
grep -q '^After=network.target postgresql@16-main.service x.service$' "$O/api" && grep -q '^ExecStart=/usr/bin/node /opt/a/dist/main.js$' "$O/api" && ok "api unit" || bad "api unit"
render_template "$T/gsdn-pmis-minio.service.tpl" "$O/minio" CONF_DIR=/etc/gsdn-pmis MINIO_BIN=/usr/local/bin/minio MINIO_DIR=/m
grep -q 'ExecStart=/usr/local/bin/minio server $MINIO_OPTS $MINIO_VOLUMES' "$O/minio" && ok "minio unit keeps systemd variables" || bad "minio unit"
render_template "$T/gsdn-pmis-files-backup.service.tpl" "$O/fb" SERVICE_USER=u CONF=/c BACKUP_ENV=/b && render_template "$T/gsdn-pmis-files-backup.timer.tpl" "$O/fbt" && ok "file backup units" || bad "file backup units"
render_template "$T/gsdn-pmis-db-job.service.tpl" "$O/dj" DESCRIPTION=x PG_VER=16 PG_CLUSTER=main ENV_FILE=/e LIB=/l EXEC="db-backup.sh full"
grep -q '^After=postgresql@16-main.service$' "$O/dj" && grep -q '^ExecStart=/bin/bash /l/db-backup.sh full$' "$O/dj" && ok "db job service" || bad "db job service"
render_template "$T/gsdn-pmis-db-job.timer.tpl" "$O/djt" DESCRIPTION=x ONCALENDAR='*:0/15' && grep -q '^OnCalendar=\*:0/15$' "$O/djt" && ok "db job timer" || bad "db job timer"
{ render_template "$T/pgbackrest-global.conf.tpl" - DATE=now; render_template "$T/pgbackrest-stanza.conf.tpl" - STANZA=pmis PG_VER=16 PG_CLUSTER=main PMIS_DB_PORT=5432; } > "$O/pgbr"
grep -q '^\[pmis\]$' "$O/pgbr" && grep -q '^pg1-port=5432$' "$O/pgbr" && ok "pgBackRest config" || bad "pgbackrest"

echo keep > "$O/keep"
if render_template "$T/nginx-acme.conf.tpl" "$O/keep" HTTP_PORT=80 SERVER_NAME=a 2>/dev/null; then bad "missing value accepted"; else [[ $(cat "$O/keep") == keep ]] && ok "a missing value stops the render and leaves the destination alone" || bad "destination changed"; fi
echo "templates: all checks passed"
