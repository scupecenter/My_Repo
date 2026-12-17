[Unit]
Description=@@SYSTEM_DESCRIPTION@@ nightly backup of the stored files (restic)
After=network-online.target @@SYSTEM_API_UNIT@@.service
Wants=network-online.target

[Service]
Type=oneshot
User=@@SERVICE_USER@@
Group=@@SERVICE_USER@@
EnvironmentFile=@@CONF@@
EnvironmentFile=@@BACKUP_ENV@@
ExecStart=/bin/bash @@SYSTEM_LIB_DIR@@/files-backup.sh
PrivateTmp=true
Nice=10
IOSchedulingClass=idle
