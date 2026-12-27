[Unit]
Description=@@SYSTEM_DESCRIPTION@@ backup provisioning from Settings (pgBackRest)
After=postgresql@16-main.service

[Service]
Type=oneshot
User=root
ExecStart=/usr/bin/python3 @@SYSTEM_LIB_DIR@@/backup-provision.py --request-dir @@SYSTEM_STATE_DIR@@/backup-provision --lib-dir @@SYSTEM_LIB_DIR@@ --check-state @@SYSTEM_STATE_DIR@@/db-backup/db-backup-check.state --stanza @@SYSTEM_STANZA@@ --db-port @@DB_PORT@@ --db-name @@DB_NAME@@ --service-user @@SERVICE_USER@@
UMask=0027
ProtectHome=true
PrivateTmp=true
Nice=10
IOSchedulingClass=idle
