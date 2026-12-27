[Unit]
Description=@@SYSTEM_DESCRIPTION@@ backup provisioning request from Settings

[Path]
PathExists=@@SYSTEM_STATE_DIR@@/backup-provision/request.json
Unit=@@SYSTEM_SLUG@@-backup-provision.service

[Install]
WantedBy=multi-user.target
