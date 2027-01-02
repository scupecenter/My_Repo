## 2026-11-29 (S-10): نظافة الأسرار في المثبّت والتوثيق

**إضافة**
- في نهاية التثبيت تُطبع قائمة بالمفاتيح المولّدة (أسماؤها لا قيمها) لنسخها على ورقة أو ذاكرة USB خارج الخادم: DB_PASSWORD وFILE_ENC_KEY وLOG_HMAC_KEY وTOTP_ENC_KEY وPMIS_CONTEXT_KEY، ومفاتيح تشفير النسخ الاحتياطي عند تشغيل install-db-backup.sh.
- سكربت `tools/install/check-secrets.sh` يفحص صلاحيات وملكية pmis.env وinstall.conf وملف أسرار pgBackRest وصيغة المفاتيح، ويفشل عند أي انحراف.
- صفحة `docs/ops/key-rotation.md`: تدوير LOG_HMAC_KEY خطوة بخطوة، وإحالة إلى إجراءَي PMIS_CONTEXT_KEY وFILE_ENC_KEY القائمين في RUNBOOK، وبيان أن TOTP_ENC_KEY لا يُدوَّر (إعادة إلتحاق كل مستخدم).

**مفتوح**
- إخراج مجلد `.claude/` وملف `.mcp.json` من المستودع العام: يتعارض مع قرار سابق موثق بإبقاء محتوى `.claude`، وينتظر قرار المالك.
