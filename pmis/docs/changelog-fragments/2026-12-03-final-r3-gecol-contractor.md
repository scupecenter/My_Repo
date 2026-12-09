## 2026-12-03 (تعديل): جيكول: المقاول يُقرأ من أمر الشراء المربوط (FINAL-R3)
**تعديل**
- في سجل جيكول يُقرأ المقاول من أمر الشراء المربوط ويصبح للقراءة فقط (إدخال قيمة يدوياً يُرفض)، فلا يُدخل مرتين. رقم طلب جيكول يبقى مُدخلاً كما كان لأنه رقم مختلف عن رقم طلب الأمر. الصفوف غير المربوطة تعمل كما كانت.
**أمان**
- الهجرة 1090 ومرآتها في db/sql مطابقة بايتاً؛ لا جدول ولا صلاحية جديدة.
**مفتوح**
- اختبار الواجهة البرمجية يعمل أول مرة في CI.

## 2026-12-03 (change): GECOL contractor is read from the linked order (FINAL-R3)
**Changed**
- In the GECOL register the contractor is read from the linked procurement order and is read-only (a typed value is refused), so it is never entered twice. The GECOL PR number stays the request's own typed number; the order's PR number shows beside it, read-only.
**Safety**
- Migration 1090 and its db/sql mirror are byte-identical; no new table, no new permission.
