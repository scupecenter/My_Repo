## Automation record actions: application role cannot call the function (P-H4)

## العربية

### أمان
- سُحب EXECUTE على automation_run_record_actions من دور التطبيق (الترحيل 9129 و app_grants.sql). تعمل الدالة فقط من داخل alert_rule_notify (مالكها pmis_definer) في مهمة الأتمتة الموقّعة.
- إجراء الانتقال (transition) يصل فقط إلى حالات المسار (entry و in_review)، ولا يصل أبداً إلى approved أو rejected أو closed.
