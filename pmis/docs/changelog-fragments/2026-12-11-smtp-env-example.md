## 2026-12-11: متغيرات SMTP في مثال البيئة

**توثيق**
- مثال بيئة الواجهة البرمجية (`pmis/apps/api/.env.example`) يوثق الآن كل متغيرات SMTP الأحد عشر (`SMTP_HOST` و`SMTP_PORT` و`SMTP_TLS` و`SMTP_USER` و`SMTP_PASS` و`SMTP_FROM` و`SMTP_TLS_REJECT_UNAUTHORIZED` و`SMTP_CA_FILE` و`SMTP_ALLOW_PLAIN_AUTH` و`SMTP_TIMEOUT_MS` و`SMTP_HELO_NAME`)، كلها معلّقة: البريد خارج ما دام `SMTP_HOST` فارغاً، والقيم تعيش في ملف البيئة على الخادم فقط.
