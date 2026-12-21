[Unit]
Description=Sham PMIS API
After=network.target postgresql@16-main.service@@API_AFTER@@
Requires=postgresql@16-main.service

[Service]
User=@@SERVICE_USER@@
Group=@@SERVICE_USER@@
WorkingDirectory=@@API_ROOT@@
EnvironmentFile=@@CONF_DIR@@/sham.env
ExecStart=/usr/bin/node @@API_ROOT@@/dist/main.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=-@@STORAGE_DIR@@ -@@ANCHOR_DIR@@ -@@CSP_STATE@@ -@@HTTP_STATE@@

[Install]
WantedBy=multi-user.target
