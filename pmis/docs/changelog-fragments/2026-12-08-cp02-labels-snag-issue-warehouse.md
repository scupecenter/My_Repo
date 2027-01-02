## وسوم شخصية على الملاحظات والمشاكل ومواد المخزن (CP-02)

### إضافة
- الوسوم الشخصية تعمل الآن على ملاحظات الجودة (snag) وسجلات سجل المشاكل (issue) ومواد المخزن (warehouse_item)، إضافة إلى المواقع وسجلات السجلات والمهام وخانات الوثائق (الترحيل 4129، المرآة `db/sql/4129_labels_snag_issue_warehouse.sql`، العقد 0.15.4129).
- نفس الجدول ونفس المكوّن: اتسع فحص النوع في `user_label_links.kind`، ورُقّيت قوائم الأنواع داخل `label_assign` و`label_links` في مكانها. لا جدول أو دالة أو منحة جديدة.
- قاعدة السياق بلا تغيير: السياق (مفتاح السجل) يخص `register_record` وحده، فلا يقبل النوع الجديد سياقاً (422).
- منتقي الوسوم على بطاقة الملاحظة وعلى كل صف مشكلة محققة في درج المخاطر وكعمود وسوم في جدول مواد المخزن؛ «وسومي» تجمّع الأنواع الثلاثة الجديدة كغيرها.
- بيانات شخصية فقط: الوسم وروابطه ملك لمن صنعها، لا يراها ولا يستعملها غيره؛ لا تغيير في منحة أو دور أو صلاحية أو ظهور. الإسناد مقيَّد في التدقيق.

## Personal labels on snags, issues and warehouse items (CP-02)

### Added
- Personal labels now work on QC snags, Issue Log records and warehouse items, in addition to sites, register records, tasks and document slots (migration 4129, mirror `db/sql/4129_labels_snag_issue_warehouse.sql`, contract 0.15.4129).
- Same table, same component: the kind CHECK on `user_label_links.kind` widened, and the kind lists inside `label_assign` and `label_links` were patched in place. No new table, routine or grant.
- The context rule is unchanged: a context (register key) belongs to `register_record` only, so the new kinds take none (422).
- The LabelPicker sits on the snag card, on each realised-issue row of the risk drawer, and as a Labels column of the warehouse items table; My Labels groups the three new kinds like the others.
- Personal data only: a label and its links belong to the person who made them; nobody else sees or uses them; no grant, role, permission or visibility change. Assigning is audited.
