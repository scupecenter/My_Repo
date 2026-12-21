# ARCH46-21 external monitoring heartbeat (12433)

Settings-activated outbound heartbeat, OFF by default: an admin enters an
https URL (no embedded credentials), interval and timeout in
Settings > System health and activates it; the worker sends
status/version/uptime only through the one job gate (external_monitor,
seeded OFF), never secrets or record data, and the URL is never logged.
GET/PUT /settings/external-monitor (admin, reason, audited).
