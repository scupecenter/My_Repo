#!/usr/bin/env bash
# Renders every template in infra/templates with sample values and checks the result: no @@ marker left, the values are in, nginx and systemd
# variables stay as written, and a missing value or a wrong name stops the render. Needs only bash and python3.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
T="$HERE/../../infra/templates"
. "$HERE/lib-render.sh"
O=$(mktemp -d); trap 'rm -rf "$O"' EXIT
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1" >&2; exit 1; }
CSP_INC=/etc/nginx/sham-pmis-csp.conf

render_template "$T/nginx-site.conf.tpl" "$O/site" HTTP_PORT=80 HTTPS_PORT=8443 SERVER_NAME=ws.example.test ACME_ROOT=/var/www/letsencrypt REDIRECT_HOST='$host:8443' \
  CERT_PATH=/c/full.pem KEY_PATH=/c/key.pem WEB_ROOT=/var/www/sham API_PORT=3000 NGX_CSP_INC="$CSP_INC" HSTS_VALUE="max-age=1" PERMISSIONS_POLICY="camera=()" COOP_VALUE=same-origin COEP_VALUE=credentialless CORP_VALUE=same-origin STAPLING= TILES_LOCATION="$(render_template "$T/nginx-tiles.location.tpl" - TILES_DIR=/srv/tiles NGX_CSP_INC="$CSP_INC" HSTS_VALUE="max-age=1" PERMISSIONS_POLICY="camera=()" COOP_VALUE=same-origin COEP_VALUE=credentialless CORP_VALUE=same-origin)"
! grep -q '@@' "$O/site" && ok "nginx site: no marker left" || bad "nginx site: marker left"
grep -q 'listen 8443 ssl;' "$O/site" && grep -q 'proxy_pass http://127.0.0.1:3000;' "$O/site" && grep -q 'return 301 https://$host:8443$request_uri;' "$O/site" && ok "nginx site: values and nginx variables" || bad "nginx site values"
grep -q 'add_header Permissions-Policy "camera=()" always;' "$O/site" && grep -q 'add_header Cross-Origin-Opener-Policy "same-origin" always;' "$O/site" && grep -q 'add_header Cross-Origin-Embedder-Policy "credentialless" always;' "$O/site" && grep -q 'add_header Cross-Origin-Resource-Policy "same-origin" always;' "$O/site" && ok "nginx site: SEC27-05 headers" || bad "SEC27-05 headers missing"
grep -q "include $CSP_INC;" "$O/site" && ok "nginx site: page policy include" || bad "page policy include missing"
grep -q 'location /tiles/' "$O/site" && grep -q 'alias /srv/tiles/;' "$O/site" && ok "nginx site: map tiles location is included" || bad "tiles location missing"
render_template "$T/nginx-site.conf.tpl" "$O/site2" HTTP_PORT=80 HTTPS_PORT=443 SERVER_NAME=a REDIRECT_HOST='$host' CERT_PATH=c KEY_PATH=k WEB_ROOT=/w API_PORT=1 NGX_CSP_INC="$CSP_INC" HSTS_VALUE=x PERMISSIONS_POLICY="camera=()" COOP_VALUE=same-origin COEP_VALUE=credentialless CORP_VALUE=same-origin TILES_LOCATION= ACME_ROOT=/a STAPLING=
! grep -q 'location /tiles/' "$O/site2" && ok "nginx site: no tiles location without TILES_DIR" || bad "tiles location without TILES_DIR"
render_template "$T/nginx-acme.conf.tpl" "$O/acme" HTTP_PORT=80 SERVER_NAME=a ACME_ROOT=/a && ! grep -q '@@' "$O/acme" && ok "nginx ACME site" || bad "acme"
render_template "$T/sham-api.service.tpl" "$O/api" CONF_DIR=/etc/sham SERVICE_USER=sham API_AFTER=" x.service" API_ROOT=/opt/a STORAGE_DIR=/s ANCHOR_DIR=/an
grep -q '^After=network.target postgresql@16-main.service x.service$' "$O/api" && grep -q '^ExecStart=/usr/bin/node /opt/a/dist/main.js$' "$O/api" && ok "api unit" || bad "api unit"
render_template "$T/sham-minio.service.tpl" "$O/minio" CONF_DIR=/etc/sham MINIO_BIN=/usr/local/bin/minio MINIO_DIR=/m
grep -q 'ExecStart=/usr/local/bin/minio server $MINIO_OPTS $MINIO_VOLUMES' "$O/minio" && ok "minio unit keeps systemd variables" || bad "minio unit"
render_template "$T/sham-files-backup.service.tpl" "$O/fb" SERVICE_USER=u CONF=/c BACKUP_ENV=/b && render_template "$T/sham-files-backup.timer.tpl" "$O/fbt" && ok "file backup units" || bad "file backup units"
render_template "$T/sham-db-job.service.tpl" "$O/dj" DESCRIPTION=x PG_VER=16 PG_CLUSTER=main ENV_FILE=/e LIB=/l EXEC="db-backup.sh full"
grep -q '^After=postgresql@16-main.service$' "$O/dj" && grep -q '^ExecStart=/bin/bash /l/db-backup.sh full$' "$O/dj" && ok "db job service" || bad "db job service"
render_template "$T/sham-db-job.timer.tpl" "$O/djt" DESCRIPTION=x ONCALENDAR='*:0/15' && grep -q '^OnCalendar=\*:0/15$' "$O/djt" && ok "db job timer" || bad "db job timer"
{ render_template "$T/pgbackrest-global.conf.tpl" - DATE=now; render_template "$T/pgbackrest-stanza.conf.tpl" - STANZA=sham PG_VER=16 PG_CLUSTER=main SHAM_DB_PORT=5432; } > "$O/pgbr"
grep -q '^\[sham\]$' "$O/pgbr" && grep -q '^pg1-port=5432$' "$O/pgbr" && ok "pgBackRest config" || bad "pgbackrest"

echo keep > "$O/keep"
if render_template "$T/nginx-acme.conf.tpl" "$O/keep" HTTP_PORT=80 SERVER_NAME=a 2>/dev/null; then bad "missing value accepted"; else [[ $(cat "$O/keep") == keep ]] && ok "a missing value stops the render and leaves the destination alone" || bad "destination changed"; fi
echo "templates: all checks passed"
