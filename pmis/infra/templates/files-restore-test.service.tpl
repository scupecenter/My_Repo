[Unit]
Description=@@SYSTEM_DESCRIPTION@@ weekly restore test of the stored-files backup
After=network-online.target

[Service]
Type=oneshot
User=@@SERVICE_USER@@
Group=@@SERVICE_USER@@
EnvironmentFile=@@CONF@@
EnvironmentFile=@@BACKUP_ENV@@
ExecStart=/bin/bash @@SYSTEM_LIB_DIR@@/files-restore-test.sh
PrivateTmp=false
Nice=10
IOSchedulingClass=idle
