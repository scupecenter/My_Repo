[Unit]
Description=@@SYSTEM_DESCRIPTION@@ Worker (background jobs, no HTTP port)
After=network.target postgresql@16-main.service@@API_AFTER@@
Requires=postgresql@16-main.service

[Service]
User=@@SERVICE_USER@@
Group=@@SERVICE_USER@@
WorkingDirectory=@@API_ROOT@@
EnvironmentFile=@@CONF_DIR@@/@@SYSTEM_ENV_FILE_NAME@@
Environment=PROCESS_ROLE=worker
MemoryMax=3G
ExecStart=/usr/bin/node @@API_ROOT@@/dist/main.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
UMask=0027
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectKernelLogs=true
ProtectControlGroups=true
ProtectClock=true
ProtectHostname=true
RestrictSUIDSGID=true
RestrictRealtime=true
LockPersonality=true
RemoveIPC=true
CapabilityBoundingSet=
AmbientCapabilities=
SystemCallArchitectures=native
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
ReadOnlyPaths=@@API_ROOT@@ @@CONF_DIR@@
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=-@@STORAGE_DIR@@ -@@ANCHOR_DIR@@

[Install]
WantedBy=multi-user.target
