# Connect Mobile server address and push placeholders

Admin-set production server URL (Settings > Connect > Mobile > Server,
https only, empty by default), build-time `CONNECT_SERVER_URL` variable /
`server_url` workflow input wired into both mobile workflows, and an
on-device runtime override behind its setting. FCM `google-services.json`
sealed-secret wiring and APNs entitlements/background mode added as
off-by-default placeholders with editable provider settings.
