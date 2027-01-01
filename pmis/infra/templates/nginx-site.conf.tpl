server {
  listen @@HTTP_PORT@@;
  server_name @@SERVER_NAME@@;
  location /.well-known/acme-challenge/ { root @@ACME_ROOT@@; }
  location / { return 301 https://@@REDIRECT_HOST@@$request_uri; }
}

server {
  listen @@HTTPS_PORT@@ ssl;
  http2 on;
  server_name @@SERVER_NAME@@;

  ssl_certificate     @@CERT_PATH@@;
  ssl_certificate_key @@KEY_PATH@@;
  ssl_protocols TLSv1.2 TLSv1.3;
  # S-4: modern ciphers only, no session tickets, stapling when the certificate is public (below), and no version in error pages/headers.
  ssl_ciphers 'ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-RSA-CHACHA20-POLY1305';
  ssl_prefer_server_ciphers off;
  ssl_session_timeout 1d;
  ssl_session_cache shared:@@SYSTEM_NGINX_SSL_CACHE@@:10m;
  ssl_session_tickets off;
  server_tokens off;
  @@STAPLING@@
  root @@WEB_ROOT@@;
  index index.html;

  # SKILLS-FIX-20261218-18 (LCP): the built JS/CSS/JSON must travel compressed; without this the
  # entry chunk and the language catalogue were served raw and /login alone cost ~1.77MB on the wire.
  gzip on;
  gzip_comp_level 6;
  gzip_min_length 1024;
  gzip_vary on;
  gzip_proxied any;
  gzip_types text/css application/javascript application/json image/svg+xml application/manifest+json;

  # V14-13B: Permissions-Policy denies every device/payment feature the app never uses
  # (clipboard-write, fullscreen, picture-in-picture and WebAuthn stay same-origin), and
  # COOP/COEP/CORP isolate the origin. The CSP above already limits scripts, styles,
  # images, fonts, connections, workers and frames to 'self' (data:/blob: where needed),
  # so require-corp/same-origin break no subresource the app is allowed to load; top-level
  # SSO redirects are navigations, not subresources, and are unaffected.
  add_header X-Content-Type-Options nosniff always;
  add_header X-Frame-Options DENY always;
  add_header Referrer-Policy same-origin always;
  add_header Permissions-Policy "accelerometer=(), autoplay=(), camera=(), clipboard-read=(), display-capture=(), encrypted-media=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), screen-wake-lock=(), usb=(), xr-spatial-tracking=(), clipboard-write=(self), fullscreen=(self), picture-in-picture=(self), publickey-credentials-get=(self)" always;
  add_header Cross-Origin-Opener-Policy same-origin always;
  add_header Cross-Origin-Embedder-Policy require-corp always;
  add_header Cross-Origin-Resource-Policy same-origin always;
  add_header Strict-Transport-Security "@@HSTS_VALUE@@" always;
  @@CSP_DIRECTIVE@@

  # S-3: sign-in, token and intake routes get the strict per-address limit (10/minute, burst 20); the API's own progressive
  # sign-in limiter still applies inside. These locations set no add_header, so they inherit the server security headers.
  location /api/v1/auth/ {
    limit_req zone=@@SYSTEM_NGINX_AUTH_ZONE@@ burst=20 nodelay;
    proxy_pass http://@@API_HOST@@:@@API_PORT@@;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_read_timeout 300s;
    client_max_body_size 1m;
  }
  location /api/v1/email-in {
    limit_req zone=@@SYSTEM_NGINX_AUTH_ZONE@@ burst=20 nodelay;
    proxy_pass http://@@API_HOST@@:@@API_PORT@@;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_read_timeout 300s;
    client_max_body_size 25m;
  }
  location /api/v1/public/ {
    limit_req zone=@@SYSTEM_NGINX_AUTH_ZONE@@ burst=20 nodelay;
    proxy_pass http://@@API_HOST@@:@@API_PORT@@;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_read_timeout 300s;
    client_max_body_size 25m;
  }
  # L-2: the personal calendar feed carries its secret in the URL path, so nginx writes no access log line for it (the app log already masks it).
  location ^~ /api/v1/me/calendar-feed/ {
    access_log off;
    limit_req zone=@@SYSTEM_NGINX_API_ZONE@@ burst=60 nodelay;
    limit_conn @@SYSTEM_NGINX_CONN_ZONE@@ 50;
    proxy_pass http://127.0.0.1:@@API_PORT@@;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_read_timeout 300s;
    client_max_body_size 1m;
  }
  # TEST2-20261218-03: upload/visual paths whose API limits exceed 25 MB (messages 100 MB,
  # snag photos 200 MB, documents HARD_MAX, visual-inspection 56 MB JSON) get a matching
  # body cap with a stricter request limit; every other API path keeps 25m below.
  location ~ ^/api/v1/(messages|snags|snag-types|documents|tasks|ai/visual-inspection|ai/doc-reading)(/|$) {
    limit_req zone=@@SYSTEM_NGINX_API_ZONE@@ burst=10 nodelay;
    limit_conn @@SYSTEM_NGINX_CONN_ZONE@@ 50;
    proxy_pass http://127.0.0.1:@@API_PORT@@;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_read_timeout 300s;
    client_max_body_size 210m;
  }
  location /api/ {
    limit_req zone=@@SYSTEM_NGINX_API_ZONE@@ burst=60 nodelay;
    limit_conn @@SYSTEM_NGINX_CONN_ZONE@@ 50;
    proxy_pass http://@@API_HOST@@:@@API_PORT@@;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_read_timeout 300s;   # 0074: long requests are not needed (big batches run in the background); the API ends a request transaction after 30 s
    client_max_body_size 25m;
  }
  # SEC-5/V14-13B: nginx drops every server-level add_header in a location that sets its own add_header, so these locations repeat the security headers
  # (above). Without this the main document (index.html) and the assets went out without Strict-Transport-Security.
  location /assets/ {
    expires 1y;
    add_header Cache-Control "public, immutable";
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy same-origin always;
  add_header Permissions-Policy "accelerometer=(), autoplay=(), camera=(), clipboard-read=(), display-capture=(), encrypted-media=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), screen-wake-lock=(), usb=(), xr-spatial-tracking=(), clipboard-write=(self), fullscreen=(self), picture-in-picture=(self), publickey-credentials-get=(self)" always;
  add_header Cross-Origin-Opener-Policy same-origin always;
  add_header Cross-Origin-Embedder-Policy require-corp always;
  add_header Cross-Origin-Resource-Policy same-origin always;
    add_header Strict-Transport-Security "@@HSTS_VALUE@@" always;
    @@CSP_DIRECTIVE@@
    try_files $uri =404;
  }
  location = /sw.js {
    add_header Cache-Control "no-cache";
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy same-origin always;
  add_header Permissions-Policy "accelerometer=(), autoplay=(), camera=(), clipboard-read=(), display-capture=(), encrypted-media=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), screen-wake-lock=(), usb=(), xr-spatial-tracking=(), clipboard-write=(self), fullscreen=(self), picture-in-picture=(self), publickey-credentials-get=(self)" always;
  add_header Cross-Origin-Opener-Policy same-origin always;
  add_header Cross-Origin-Embedder-Policy require-corp always;
  add_header Cross-Origin-Resource-Policy same-origin always;
    add_header Strict-Transport-Security "@@HSTS_VALUE@@" always;
    @@CSP_DIRECTIVE@@
    try_files $uri =404;
  }
  location = /manifest.webmanifest {
    add_header Cache-Control "no-cache";
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy same-origin always;
  add_header Permissions-Policy "accelerometer=(), autoplay=(), camera=(), clipboard-read=(), display-capture=(), encrypted-media=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), screen-wake-lock=(), usb=(), xr-spatial-tracking=(), clipboard-write=(self), fullscreen=(self), picture-in-picture=(self), publickey-credentials-get=(self)" always;
  add_header Cross-Origin-Opener-Policy same-origin always;
  add_header Cross-Origin-Embedder-Policy require-corp always;
  add_header Cross-Origin-Resource-Policy same-origin always;
    add_header Strict-Transport-Security "@@HSTS_VALUE@@" always;
    @@CSP_DIRECTIVE@@
    try_files $uri =404;
  }
  location = /mockServiceWorker.js {
    add_header Cache-Control "no-cache";
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy same-origin always;
  add_header Permissions-Policy "accelerometer=(), autoplay=(), camera=(), clipboard-read=(), display-capture=(), encrypted-media=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), screen-wake-lock=(), usb=(), xr-spatial-tracking=(), clipboard-write=(self), fullscreen=(self), picture-in-picture=(self), publickey-credentials-get=(self)" always;
  add_header Cross-Origin-Opener-Policy same-origin always;
  add_header Cross-Origin-Embedder-Policy require-corp always;
  add_header Cross-Origin-Resource-Policy same-origin always;
    add_header Strict-Transport-Security "@@HSTS_VALUE@@" always;
    @@CSP_DIRECTIVE@@
    try_files $uri =404;
  }
  location = /index.html {
    add_header Cache-Control "no-cache";
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy same-origin always;
  add_header Permissions-Policy "accelerometer=(), autoplay=(), camera=(), clipboard-read=(), display-capture=(), encrypted-media=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), screen-wake-lock=(), usb=(), xr-spatial-tracking=(), clipboard-write=(self), fullscreen=(self), picture-in-picture=(self), publickey-credentials-get=(self)" always;
  add_header Cross-Origin-Opener-Policy same-origin always;
  add_header Cross-Origin-Embedder-Policy require-corp always;
  add_header Cross-Origin-Resource-Policy same-origin always;
    add_header Strict-Transport-Security "@@HSTS_VALUE@@" always;
    @@CSP_DIRECTIVE@@
  }
@@TILES_LOCATION@@
  location / { try_files $uri /index.html; }
}
