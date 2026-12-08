## 2026-12-08 (FT-23): نوعا عمود جديدان في السجلات: التقييم والمدة (هجرة 4254، إضافة فقط)
**إضافة.**
- يمكن إضافة عمود من نوع «تقييم» (عدد صحيح من 1 إلى 5) أو «مدة» (ساعات ودقائق) إلى أي سجل من حوار العمود. الهجرة 4254 تضيف النوعين إلى قائمة أنواع الأعمدة فقط، ولا تغيّر أي عمود قائم ولا تحذف شيئاً.
- العقد: `RegisterColumnType` يقبل `rating` و`duration`. لا مفتاح إذن جديد ولا جدول جديد ولا تغيير في الصلاحيات.
- لا يظهر النوعان إلا عند اختيارهما؛ لا تتغير الأعمدة الحالية.

## 2026-12-08 (FT-23): Two new register column types: rating and duration (migration 4254, additive)
**Added.**
- A register column can now be a rating (a whole number from 1 to 5) or a duration (hours and minutes), chosen in the column dialog. Migration 4254 only adds the two types to the list of column types. It changes no existing column and removes nothing.
- Contract: `RegisterColumnType` accepts `rating` and `duration`. No new permission key, no new table, no grants change.
- The types appear only when picked; existing columns are unchanged.
