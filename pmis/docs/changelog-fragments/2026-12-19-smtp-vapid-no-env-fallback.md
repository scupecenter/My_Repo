# SMTP and VAPID: Settings only, no environment fallback

Outbound mail and Web Push now activate only from the values a System Admin enters and switches on in
Settings > Alerts (sealed secret, migration 12412). The `SMTP_*` and `VAPID_*` server-environment
values are no longer read: with the Settings switch off, mail is recorded as `logged` and web push
stays dormant (fail closed), and readiness reports the Settings switch. Installs that kept credentials
only in the server environment must enter them once in Settings.
