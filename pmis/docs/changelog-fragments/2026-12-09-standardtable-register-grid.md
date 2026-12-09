## القائمة في السجلات على StandardTable / Register list on StandardTable

### تعديل
- قائمة السجل (الصفوف وعمود التحديد ورأس الجدول وقائمة الأعمدة وتنسيق الصفوف والخلايا ومعاينة المسافة وفتح السجل) تُرسم الآن عبر `StandardTable` في وضع القائمة بدل شيفرة خاصة بالصفحة. لا تغيير في السلوك ولا في المعرّفات ولا في الواجهة. لا ترحيل ولا تغيير في العقد.

## Register list on StandardTable

### Changed
- The register list (rows, select column, header row, column menu, row and cell formats, Space preview, open record, loading/empty/error states) now renders through `StandardTable` in a new list mode instead of page-specific markup. No behaviour, test id or contract change. No migration.
