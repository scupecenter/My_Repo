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
UMask=0027
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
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
ReadOnlyPaths=@@SYSTEM_LIB_DIR@@ @@SYSTEM_CONF_DIR@@
ReadWritePaths=-@@SYSTEM_STAGING_DIR@@ -@@SYSTEM_STATE_DIR@@
PrivateTmp=true
Nice=10
IOSchedulingClass=idle
