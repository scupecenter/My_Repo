## 2026-12-08: تقوية العمليات المتقدمة (الترحيل 9420)

### أمان
- `incident_capa_save` تقرأ صف التحقيق بقفل `FOR UPDATE` فلا يمكن أن يلتصق إجراء CAPA بتحقيق أُغلق أثناء الحفظ.
- `document_review_stamp` تتطلب صلاحية التعديل على `sites.documents` في منطقة خانة الملف إضافة إلى صلاحية العرض، فلا يستطيع مستخدم العرض فقط وضع ختم. مدير النظام والمحررون العموميون دون تغيير.
- `vendor_sla_assess` تقبل القيم المقاسة من العميل فقط لمقاييس القواعد النشطة للطرف، وكل قيمة رقم بين 0 و1000000؛ المقياس غير المعروف أو القيمة خارج النطاق مرفوضان. `late_tasks` يبقى محسوباً في الخادم.
- لا جدول ولا منح ولا مفتاح صلاحية جديد.

## Advanced operations review hardening (migration 9420)

- CAPA save locks the investigation row; document review stamp needs the sites.documents edit right (view alone is not enough); vendor SLA assess takes client measured values only for the party's active rule metrics, 0 to 1000000, late_tasks stays server-side. Tighten only, no grant or permission key.
