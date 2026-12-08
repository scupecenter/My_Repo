## security: the scheduled-job doors check the signed job name

### أمان
- أبواب المهام المجدولة في قاعدة البيانات (قواعد التنبيه، تصعيد الإشعارات، الملخص اليومي، لقطة لوحة المتابعة، إغلاق إعفاء التحميل التاريخي، فشل تصدير المستندات المعلّق، الطقس) تتحقق الآن من اسم المهمة الموقّع قبل التنفيذ. لا تغيير في منطق الدوال.

### Security
- The database doors of the scheduled jobs (alert rules, notification escalation, daily digest, dashboard snapshot, historical-waiver expiry, stale document-export failing, weather) now check the signed job name before running. Function bodies are unchanged.
