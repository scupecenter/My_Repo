## 2026-12-08 (AH-70): المفاتيح الطبيعية لتسعة قوالب سجلات (الهجرة 9407)
**إصلاح**
- تسعة سجلات كان لقالبها مفاتيح مطابقة فارغة، فلم يستطع الرفع التمييز بين صف موجود وصف جديد (كل رفع ثانٍ يضيف مكررات). السبب: `tpl_sync_all()` الأولى أنشأت القالب بمفاتيح فارغة قبل إدراج الهجرة، وإدراج الهجرة `ON CONFLICT DO NOTHING` أسقط المفاتيح.
- المفاتيح المختارة، وهي المعرّفات الطبيعية الموجودة في حقول كل سجل أصلًا (كما قصدتها هجرات إنشائها): incidents: site_code + incident_date + incident_type. lessons_learned: site_code + lesson_date + title. invoices: site_code + invoice_no. deliverables: site_code + deliverable_no. tools_equipment: site_code + equipment_no. contract_boq: boq_no (بلا موقع). warranty_dlp: site_code + warranty_kind + serial_no. car_dispatcher: record_type + plate_no (بلا موقع). financial_advances: site_code + record_type + payment_ref.
- لا تُستبدل مفاتيح عدّلها مدير؛ يُحدَّث الفارغ فقط، ثم تصدر نسخ القوالب. اختبار التغطية صار صارمًا بلا قائمة استثناء.
**الأثر:** لا تغيير في أي صلاحية.

## 2026-12-08 (AH-70): natural match keys for nine register templates (migration 9407)
**Fixed**
- Nine registers had a template with EMPTY match keys, so an upload could not tell an existing row from a new one (each second upload added duplicates). Cause: the first `tpl_sync_all()` created the template with no keys before the migration's own insert, and that insert is `ON CONFLICT DO NOTHING`, so the keys were dropped.
- Keys chosen, each the natural identifier already in that register's fields (as the creating migration meant): incidents: site_code + incident_date + incident_type. lessons_learned: site_code + lesson_date + title. invoices: site_code + invoice_no. deliverables: site_code + deliverable_no. tools_equipment: site_code + equipment_no. contract_boq: boq_no (not site-scoped). warranty_dlp: site_code + warranty_kind + serial_no. car_dispatcher: record_type + plate_no (not site-scoped). financial_advances: site_code + record_type + payment_ref.
- Keys an admin edited are never replaced; only empty ones are set, then the template versions are issued. The coverage test is strict now, with no exception list.
**Impact:** no permission changes.
