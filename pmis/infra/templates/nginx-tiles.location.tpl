  location /tiles/ {
    alias @@TILES_DIR@@/;
    expires 7d;
    add_header Cache-Control "public";
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy same-origin always;
    add_header Strict-Transport-Security "@@HSTS_VALUE@@" always;
    include @@NGX_HTTP_INC@@;
    include @@NGX_CSP_INC@@;
    try_files $uri =404;
  }
