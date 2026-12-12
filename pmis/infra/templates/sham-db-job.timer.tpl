[Unit]
Description=@@DESCRIPTION@@

[Timer]
OnCalendar=@@ONCALENDAR@@
Persistent=true

[Install]
WantedBy=timers.target
