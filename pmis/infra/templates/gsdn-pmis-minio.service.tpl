[Unit]
Description=GSDN Workspace MinIO object storage
After=network.target

[Service]
User=gsdn-minio
Group=gsdn-minio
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
