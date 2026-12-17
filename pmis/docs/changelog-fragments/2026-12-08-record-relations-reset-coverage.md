## 2026-12-08 (إعادة ضبط البيانات): تغطية جدولي العلاقات بين السجلات (بلا جدول جديد وبلا تغيير في الصلاحيات)
**إضافة.** هجرة 9475 تضيف `record_relations` (يُحذف مع سجله المصدر) و`relation_shift_proposals` (سجل يبقى كما هو) إلى خطة إعادة ضبط البيانات، مع ترتيب الحذف في `data_reset_core`، وصفَّي المستند `docs/ops/data-reset.md`، وسحب الصلاحية من الدورين `sham_app` و`pmis_app`. تعمل كل خطوة عند وجود جدولها فقط وبتعديل مكرَّر آمن.

## 2026-12-08 (data reset): coverage of the two record relation tables (no new table, no permission change)
**Added.** Migration 9475 puts `record_relations` (deleted with its from record) and `relation_shift_proposals` (a journal, kept) into the data reset plan, with the delete order of `data_reset_core`, the two rows of `docs/ops/data-reset.md`, and the REVOKE for both `sham_app` and `pmis_app`. Each step runs only when its table exists and every patch is idempotent, exactly-one-hit.
