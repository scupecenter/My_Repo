  location /tiles/ {
    alias @@TILES_DIR@@/;
    expires 7d;
    add_header Cache-Control "public";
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
