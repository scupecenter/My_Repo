## 2026-12-05: عبء العمل وتتبّع الوقت على السجلات (I-4)
**إضافة**
- تقدير وقت لكل سجل (بالدقائق) وتسجيل الوقت الفعلي عليه لكل شخص ويوم، مع المتبقي؛ وملخص عبء عمل لكل شخص: سعته من إعداد `capacity.plan`، والسجلات والمهام المفتوحة المسندة إليه، والوقت المسجل، ونسبة الحمل (مقبول حتى 85%، مشدود حتى 100%، زائد فوق ذلك).
- تتبّع الوقت على المهام (1452) وتخطيط السعة حسب المنطقة والمهارة (0666) باقيان كما هما؛ هذه الإضافة تكملهما لا تستبدلهما.

**أمان**
- دالتا ملخص الوقت وعبء العمل ترفضان أي جلسة بلا مستخدم مسجّل أو سياق مهمة موقّع.

## 2026-12-05: workload and time tracking on records (I-4)
**Added**
- Per-record time estimate, logged time per person and day, remaining time, and a per-person workload summary.

**Security**
- The record time summary and workload summary functions refuse any session without a signed-in actor or a signed job context.
