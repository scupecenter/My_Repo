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
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=@@MINIO_DIR@@

[Install]
WantedBy=multi-user.target
