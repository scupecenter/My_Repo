## 2026-12-08: إزالة ثلاثة أسطر قديمة من خط الأساس لفحص صلاحيات قاعدة البيانات (stale lines removed from the db grants baseline)
**أمان**
- أُزيلت من `tools/checks/db-grants-baseline.txt` الأسطر `table:inbound_keys` و`table:inbound_requests` و`table:inbound_sources`: أُصلحت هذه الجداول سابقًا بـ REVOKE ALL في `app_grants.sql` (الترحيل 4084)، فلم يعد لها وجود كنتيجة معروفة. الفحص يمرّ بدونها.
- EN: the lines table:inbound_keys, table:inbound_requests and table:inbound_sources are removed from tools/checks/db-grants-baseline.txt. They were already fixed by REVOKE ALL in app_grants.sql (migration 4084), so they are no longer known findings. check-db-grants.mjs passes without them. No database change.
