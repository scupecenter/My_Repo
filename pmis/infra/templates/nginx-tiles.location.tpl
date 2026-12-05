  location /tiles/ {
    alias @@TILES_DIR@@/;
    expires 7d;
    add_header Cache-Control "public";
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy same-origin always;
    add_header Strict-Transport-Security "max-age=31536000" always;
    @@CSP_DIRECTIVE@@
    try_files $uri =404;
  }
