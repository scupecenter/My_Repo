[Unit]
Description=@@SYSTEM_DESCRIPTION@@: @@DESCRIPTION@@
After=postgresql@@@PG_VER@@-@@PG_CLUSTER@@.service

[Service]
Type=oneshot
User=postgres
Group=postgres
EnvironmentFile=@@ENV_FILE@@
ExecStart=/bin/bash @@LIB@@/@@EXEC@@
Nice=10
IOSchedulingClass=idle
