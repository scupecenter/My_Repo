[Unit]
Description=@@SYSTEM_DESCRIPTION@@ coturn TURN relay for Connect calls
After=network.target

[Service]
User=turnserver
Group=turnserver
ExecStart=@@COTURN_BIN@@ -c @@CONF_DIR@@/coturn.conf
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

[Install]
WantedBy=multi-user.target
