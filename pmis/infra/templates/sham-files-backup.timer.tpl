[Unit]
Description=Nightly backup of the Sham PMIS stored files

[Timer]
OnCalendar=*-*-* 02:30:00
Persistent=true

[Install]
WantedBy=timers.target
