## 2026-12-12 (Settings): export/print of the general settings audit log (C2-5)

- Settings > Data > Configuration changes now exports the settings audit log as JSON or CSV and prints the page, with the full filters: actor, date, setting and section.
- One engine with the Audit Log export: the rows come from the same reader and counter, so the export never sees a row the reader may not see and never cuts a row. Above the export cap a large export runs as the existing audit_export job (202); with a section filter it is refused with 422 `too_many_rows` instead, because the shared job cannot narrow by section.
- The file header carries the filters, the row count and the retention (the audit log is append-only; no audit retention window is configured yet). Export is for a System Admin or the `export` grant on `audit` (migration 10360, mirror db/sql/10360_settings_audit_export.sql; GET /settings/audit/export).

## 2026-12-12 (الإعدادات): تصدير/طباعة سجل تدقيق الإعدادات العام (C2-5)

- صفحة الإعدادات > البيانات > تغييرات الإعدادات تصدّر الآن سجل تدقيق الإعدادات بصيغة JSON أو CSV وتطبع الصفحة، مع المرشحات الكاملة: الفاعل والتاريخ والإعداد والقسم.
- محرك واحد مع تصدير سجل التدقيق: الصفوف من القارئ والعدّاد نفسهما، فلا يرى التصدير صفًا لا يراه القارئ ولا يقطع صفًا. فوق حد التصدير يعمل التصدير الكبير كمهمة audit_export الحالية (202)؛ ومع مرشح قسم يُرفَض برمز 422 بدلًا من ذلك، لأن المهمة المشتركة لا تضيّق بالقسم.
- ترويسة الملف تحمل المرشحات وعدد الصفوف والاحتفاظ (سجل التدقيق إلحاقي فقط؛ ولا نافذة احتفاظ للتدقيق مضبوطة بعد). التصدير لمسؤول النظام أو لحامل منح التصدير على التدقيق (الترحيل 10360، المرآة db/sql/10360_settings_audit_export.sql؛ GET /settings/audit/export).
