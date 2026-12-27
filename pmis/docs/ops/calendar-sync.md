# Calendar sync with Google and Outlook (FT-17, contracts 0.15.4252 and 0.15.9993, migrations 4252 and 9993)

Profile > Sync my calendar (each person). An administrator turns the sync on from the single Calendar card in Settings > Integrations (off by default) and enters the provider client there. A provider with no client shows "Not set up by your administrator yet".

- Settings (0.15.9993): the Calendar catalog card holds the switch, direction, conflict policy, sync interval, pull days, field mapping and the Google/Outlook client ids; every secret (service-account key, client secrets) lives only in the sealed envelope, is write-only and is never returned. Zero environment clients. Enabling or changing the connection requires a successful draft connection test whose fingerprint matches the saved draft. The redirect address to register with the provider is the public address of the workspace plus `/api/v1/me/calendar-sync/callback`. Nothing is synced while the export lock is on.
