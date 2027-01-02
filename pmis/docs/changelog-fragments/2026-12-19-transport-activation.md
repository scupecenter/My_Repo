# SMTP and Web Push activate from Settings (12412)

Enter the SMTP values or the VAPID keys in Settings, switch the channel on and save: mail and device
alerts work at once, with no server file and no restart. Secrets stay sealed write-only.
Switching a channel off or clearing its secret fails closed: no server-environment fallback revives it.
With TLS none and a username, mail stays off unless the admin explicitly allows plain authentication
in Settings, so the sealed password is never sent unencrypted without consent.
