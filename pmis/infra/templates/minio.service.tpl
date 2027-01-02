[Unit]
Description=@@SYSTEM_DESCRIPTION@@ MinIO object storage
After=network.target

[Service]
User=@@SYSTEM_MINIO_USER@@
Group=@@SYSTEM_MINIO_USER@@
EnvironmentFile=@@CONF_DIR@@/minio.env
ExecStart=@@MINIO_BIN@@ server $MINIO_OPTS $MINIO_VOLUMES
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
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=@@MINIO_DIR@@

[Install]
WantedBy=multi-user.target
