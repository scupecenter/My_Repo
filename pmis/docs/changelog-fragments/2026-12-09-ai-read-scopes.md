## 9592 — نطاقات قراءة الذكاء الاصطناعي / AI read scopes

### إضافة
- حق قراءة لكل نوع بيانات: `ai_read.sites` و`tasks` و`registers` و`documents` و`companies` و`warehouse` و`reports` و`dashboards` (عرض فقط، لا يملكه أي دور افتراضياً). يقرأ الذكاء الاصطناعي نوعاً من البيانات فقط عندما يكون الوضع غير مغلق ويملك المستخدم حق `ai` وحق النطاق. أمن الصفوف وإخفاء الحقول يبقيان كما هما. الدالتان `ai_read_scopes()` و`ai_can_read(scope)`. بلا جدول جديد.

## 9592 — AI read scopes

### Added
- One read right per kind of data: `ai_read.sites`, `tasks`, `registers`, `documents`, `companies`, `warehouse`, `reports`, `dashboards` (view only, held by no role by default). The AI reads a kind of data only while the mode is not off and the person holds the `ai` right and the scope right. Row security and field masks are unchanged. Functions `ai_read_scopes()` and `ai_can_read(scope)`. No new table.
