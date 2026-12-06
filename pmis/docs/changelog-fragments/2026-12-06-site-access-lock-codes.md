# Site Access lock-code ciphertext (8101)

Lock codes are stored only as ciphertext in `site_access_secrets`, written and read through SECURITY DEFINER doors from the record drawer. Plaintext never reaches the server. Register grant, step-up, reason and audit apply; the `site_access.lock_codes` setting is off by default (Settings > Security > Locks). No external channel.

## العربية
رموز القفل تُحفظ نصا مشفرا فقط عبر أبواب مدققة، والنص الصريح لا يصل إلى الخادم أبدا. الإعداد مطفأ افتراضيا.
