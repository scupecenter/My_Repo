## Grid cell extras: undo/redo, cell comments and history, changed-since highlight, dependent lists in the form (migration 9529)

### إضافة
- جدول سجل المواقع: تراجع وإعادة عن تعديلات الجلسة (زرّا الشريط وCtrl+Z وCtrl+Y؛ اللصق أو التعبئة للأسفل خطوة واحدة)، وتعليقات الخلية مع الإشارات وسجلّ كل خلية (من، متى، القيمة السابقة) من لوحة الخلية، وتظليل الخلايا التي تغيّرت منذ آخر زيارة لي للعرض.
- القوائم المتسلسلة في نموذج السجل: القائمة التابعة تعرض فقط قيم الأب المختار في السجل نفسه (`parent_field` و`parent` في تعريف الحقل؛ فحص الحفظ `list_parent_mismatch` قائم كما هو).
- مسارات جديدة: `GET /site-master/visits` و`POST /site-master/visits` و`GET /site-master/changes-since` (جدول `grid_visits` بأمان صفّي لكل مستخدم؛ لا تغيير في الصلاحيات ولا في مفاتيح الأذونات).

### Addition
- Site Master grid: undo/redo of the session's edits (toolbar buttons and Ctrl+Z / Ctrl+Y; a paste or a fill-down is one step), cell comments with mentions and the per-cell history from the cell panel, and a highlight of the cells changed since my last visit of the view.
- Dependent lists in the record form: a child list offers only the children of the parent value held by the record (`parent_field` and `parent` on the field definition; the save check `list_parent_mismatch` is unchanged).
- New paths: `GET`/`POST /site-master/visits` and `GET /site-master/changes-since` (`grid_visits` table, row security per user; no permission or grant change).
