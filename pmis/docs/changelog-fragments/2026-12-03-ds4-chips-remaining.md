## DS-4: the remaining status chips use StatusChip (no migration)

About 190 span chips in 82 files (boards, drawers, dialogs, register panels, settings, library, warehouse, dashboards) are now the DS-4 `StatusChip`, with the tone chosen from the exact palette classes; extra classes stay in `className`, and test ids and data attributes are unchanged. The library archive keeps its own exported lifecycle chip (built on TableKit `StateChip`), and the converted chips there import the DS-4 chip as `UiStatusChip`. Chips on elements other than spans, toneless chips, dynamic tone maps, style-coloured chips and the TableKit screens stay as they are. No data or permission change.

### قرارات
- بقايا شرائح الحالة (نحو 190 شريحة في 82 ملفًا) تستخدم مكوّن StatusChip بنفس الألوان ومعرّفات الاختبار.

### تعديل
- أرشيف المكتبة يُبقي شريحة دورة الحياة الخاصة به وتستخدم الشرائح المحوّلة استيرادًا باسم مستعار؛ الشرائح على عناصر غير span والشرائح بلا لون وخرائط الألوان الديناميكية والشرائح الملوّنة بالأنماط وشاشات TableKit تُركت كما هي؛ لا تغيير في البيانات أو الصلاحيات.
