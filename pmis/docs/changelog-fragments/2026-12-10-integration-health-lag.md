## ERP-FM-38 (partial): confirmed outbound delivery age on the integration health read (migration 9788)

### إضافة
- `integration_link_health_json` يعيد الآن `outbound_lag_seconds`: عدد الثواني منذ آخر تسليم صادر مؤكد للربط (آخر `sent_at` من integration_deliveries)، وتكون فارغة عندما لا يوجد تسليم سابق. هذا ليس تأخر مزامنة شاملًا: الاتجاه الوارد غير مشمول حاليًا، ويبقى ERP-FM-38 جزئيًا. تظهر القيمة أيضًا في القراءة المجمّعة `integration_health_json` دون تغيير آخر. القراءات الحية المخوّلة فقط تحمل المفتاح (فارغ = لا تسليم سابق)؛ نتيجة مهمة integration_health الموقّعة تحذفه، فتبقى اللقطة المخزّنة integration_links.health وشاشتا Links على شكلهما الحالي.
- لا تغيير في بوابة القراءة أو في سجل التدقيق لكل قراءة أو في أي حقل قائم.

### Rollout
- Applies to the integration health reads. The OpenAPI contract includes the optional `outbound_lag_seconds` field for both health operations. Unknown well-formed link IDs still return HTTP 200 with an empty body and no Content-Type. No grant, permission, settings, or CI workflow change.
