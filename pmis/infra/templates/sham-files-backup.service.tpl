[Unit]
Description=GSDN Workspace nightly backup of the stored files (restic)
After=network-online.target sham-api.service
Wants=network-online.target

[Service]
Type=oneshot
User=@@SERVICE_USER@@
Group=@@SERVICE_USER@@
EnvironmentFile=@@CONF@@
EnvironmentFile=@@BACKUP_ENV@@
ExecStart=/bin/bash /usr/local/lib/sham/files-backup.sh
PrivateTmp=true
Nice=10
IOSchedulingClass=idle
