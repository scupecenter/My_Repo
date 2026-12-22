[Unit]
Description=@@SYSTEM_DESCRIPTION@@ embedded LiveKit call server
After=network.target

[Service]
User=@@SYSTEM_LIVEKIT_USER@@
Group=@@SYSTEM_LIVEKIT_USER@@
EnvironmentFile=@@CONF_DIR@@/livekit.env
ExecStart=@@LIVEKIT_BIN@@ --config @@CONF_DIR@@/livekit.yaml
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
