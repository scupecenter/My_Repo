# SMTP and Web Push activate from Settings (12412)

Enter the SMTP values or the VAPID keys in Settings, switch the channel on and save: mail and device
alerts work at once, with no server file and no restart. Secrets stay sealed write-only. Switching SMTP
off or clearing its secret fails closed: mail never falls back to server-environment SMTP values.
