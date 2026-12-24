#!/usr/bin/env bash
# Web container start: make a self-signed certificate when none is mounted at /certs (fullchain.pem and privkey.pem), render the nginx site from the same
# template the installer uses, then start nginx. Values come from the environment (see docker-compose.yml).
set -euo pipefail
. /opt/sham/tools/install/lib-render.sh
. /opt/sham/tools/install/lib-csp.sh
SERVER_NAME=${SERVER_NAME:-localhost}
PUBLIC_HTTPS_PORT=${PUBLIC_HTTPS_PORT:-443}
CSP_MODE=${CSP_MODE:-report-only}
CERT_DIR=/certs
if [[ ! -s $CERT_DIR/fullchain.pem || ! -s $CERT_DIR/privkey.pem ]]; then
  echo "No certificate in $CERT_DIR: making a self-signed one for $SERVER_NAME (replace it with your own files in that folder)."
  install -d "$CERT_DIR"
  san="DNS:$SERVER_NAME"; [[ $SERVER_NAME =~ ^[0-9.]+$ ]] && san="IP:$SERVER_NAME"
  openssl req -x509 -newkey rsa:3072 -nodes -days 825 -subj "/CN=$SERVER_NAME" -addext "subjectAltName=$san" \
    -keyout "$CERT_DIR/privkey.pem" -out "$CERT_DIR/fullchain.pem" 2>/dev/null
  chmod 600 "$CERT_DIR/privkey.pem"
fi
if [[ $PUBLIC_HTTPS_PORT == 443 ]]; then REDIRECT_HOST='$host'; else REDIRECT_HOST="\$host:$PUBLIC_HTTPS_PORT"; fi
CSP_DIRECTIVE=$(csp_directive "$CSP_MODE")
# HSTS covers subdomains by default (HSTS_INCLUDE_SUBDOMAINS=off opts out), the same rule as the Ubuntu installer.
HSTS_VALUE="max-age=31536000"
[[ ${HSTS_INCLUDE_SUBDOMAINS:-on} == off ]] || HSTS_VALUE="$HSTS_VALUE; includeSubDomains"
# Stapling needs a public CA (the installer turns it on for Let's Encrypt); with a mounted public certificate set STAPLING as the installer does.
STAPLING=${STAPLING:-}
install -d /var/www/acme
# Rate-limit zones the site template references (same rates as the Ubuntu installer); conf.d is http context.
cat > /etc/nginx/conf.d/00-zones.conf <<'ZONES'
limit_req_zone $binary_remote_addr zone=sham_api:10m rate=30r/s;
limit_req_zone $binary_remote_addr zone=sham_auth:10m rate=10r/m;
limit_conn_zone $binary_remote_addr zone=sham_conn:10m;
ZONES
# Embedded LiveKit signaling (99953): browsers reach wss://<server>/livekit, proxied to the livekit service.
LIVEKIT_LOCATION='  location /livekit/ {
    proxy_pass http://livekit:7880/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_read_timeout 3600s;
    client_max_body_size 1m;
  }'
render_template /opt/sham/templates/nginx-site.conf.tpl /etc/nginx/conf.d/default.conf \
  HTTP_PORT=8080 HTTPS_PORT=8443 SERVER_NAME="$SERVER_NAME" ACME_ROOT=/var/www/acme REDIRECT_HOST="$REDIRECT_HOST" \
  CERT_PATH="$CERT_DIR/fullchain.pem" KEY_PATH="$CERT_DIR/privkey.pem" WEB_ROOT=/var/www/sham API_HOST="${API_HOST:-api}" API_PORT="${API_PORT:-3000}" \
  CSP_DIRECTIVE="$CSP_DIRECTIVE" HSTS_VALUE="$HSTS_VALUE" STAPLING="$STAPLING" TILES_LOCATION= LIVEKIT_LOCATION="$LIVEKIT_LOCATION" SYSTEM_NGINX_SSL_CACHE=SHAMSSL SYSTEM_NGINX_API_ZONE=sham_api SYSTEM_NGINX_AUTH_ZONE=sham_auth SYSTEM_NGINX_CONN_ZONE=sham_conn
nginx -t
exec "$@"
