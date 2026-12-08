-- 1503_free_text_to_lists: three free-text register fields become Settings lists (FINAL-S3). Additive: three list catalogues with seeded values, three fields
-- switched from text to the existing list picker in place; no table, no grant, no permission or visibility change; nothing is deleted.
-- Mirror: db/sql/1503_free_text_to_lists.sql (kept identical to prisma/migrations/1503_free_text_to_lists/migration.sql).
--
-- Reuses the list framework of 0056 (list_catalogues, list_values, the list_code field type, Settings > Lists). Old values stay valid:
--   lessons_learned.applied_to      -> LessonAppliedTo (open list: another value is still accepted as typed, with the list_other warning); seeded with the values
--                                      already typed in records, plus six suggestions.
--   warehouse.exit_reason           -> WarehouseExitReason (open list, same rule); seeded with the values already typed, plus four suggestions.
--   warehouse.exit_kind             -> WarehouseExitKind (open list seeded with the three kinds the quarantine exit knows: repaired, written_off, returned_to_supplier).
--                                      The register record keeps the wording the exit document writes (Q270: "Repaired back to stock" and its two siblings) and the
--                                      submit guard compares that wording (0066), so the list stays open; the kinds themselves stay closed at the endpoint and in
--                                      wh_movements.exit_kind (the API enum and the stock rules are unchanged). Settings can rename the labels (EN/AR); a label must
--                                      not repeat the document's wording, or the picker would rewrite the record's value to the code.
-- Deliverables task_code and gate_code are already pickers (1089); hlc team (1111), meetings attendees (0056) and the car booking vehicle (1088) are done elsewhere.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('LessonAppliedTo', 'Lesson applied to', 'طُبّق الدرس على', false, 'pending', true, 'Where a lesson was applied (FINAL-S3). Another value can still be typed.'),
  ('WarehouseExitReason', 'Quarantine exit reason', 'سبب الخروج من الحجر', false, 'pending', true, 'Why stock leaves quarantine (FINAL-S3). Another value can still be typed.'),
  ('WarehouseExitKind', 'Quarantine exit kind', 'نوع الخروج من الحجر', false, 'pending', true, 'The three exits the warehouse knows, seeded as choices (FINAL-S3). The exit document keeps its own wording in the record, so another value is still accepted as typed.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('LessonAppliedTo', 'Design', 'Design', 'التصميم', 10),
  ('LessonAppliedTo', 'Procurement', 'Procurement', 'المشتريات', 20),
  ('LessonAppliedTo', 'CivilWorks', 'Civil works', 'الأعمال المدنية', 30),
  ('LessonAppliedTo', 'Installation', 'Installation', 'التركيب', 40),
  ('LessonAppliedTo', 'Commissioning', 'Commissioning', 'التشغيل التجريبي', 50),
  ('LessonAppliedTo', 'Operations', 'Operations', 'التشغيل', 60),
  ('WarehouseExitReason', 'RepairedAndTested', 'Repaired and tested', 'تم الإصلاح والفحص', 10),
  ('WarehouseExitReason', 'BeyondRepair', 'Damaged beyond repair', 'تالف ولا يمكن إصلاحه', 20),
  ('WarehouseExitReason', 'SupplierWarranty', 'Returned to the supplier (warranty)', 'مرتجع للمورد (ضمان)', 30),
  ('WarehouseExitReason', 'Obsolete', 'Obsolete', 'متقادم', 40),
  ('WarehouseExitKind', 'repaired', 'Repaired', 'تم الإصلاح', 10),
  ('WarehouseExitKind', 'written_off', 'Written off (gone)', 'شطب', 20),
  ('WarehouseExitKind', 'returned_to_supplier', 'Returned to the supplier', 'إرجاع للمورد', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- the values already typed in records stay valid choices (same rule as 0056 step e)
INSERT INTO list_values (catalogue_code, code, label_en, sort_order)
SELECT x.cat, x.v, x.v, 1000 + (row_number() OVER (PARTITION BY x.cat ORDER BY x.v))::int
FROM (
  SELECT DISTINCT 'LessonAppliedTo'::text AS cat, btrim(r.data ->> 'applied_to') AS v FROM register_records r
   WHERE r.register_key = 'lessons_learned' AND jsonb_typeof(r.data -> 'applied_to') = 'string'
  UNION
  SELECT DISTINCT 'WarehouseExitReason', btrim(r.data ->> 'exit_reason') FROM register_records r
   WHERE r.register_key = 'warehouse' AND jsonb_typeof(r.data -> 'exit_reason') = 'string'
) x
WHERE x.v <> '' AND char_length(x.v) <= 80 AND x.v !~ '[[:cntrl:];]'
  AND NOT EXISTS (SELECT 1 FROM list_values y WHERE y.catalogue_code = x.cat AND lower(y.code) = lower(x.v))
ON CONFLICT (catalogue_code, code) DO NOTHING;

UPDATE register_fields f SET field_type = 'list_code', options = NULL, list_catalogue = v.cat
FROM (VALUES ('lessons_learned', 'applied_to', 'LessonAppliedTo'), ('warehouse', 'exit_reason', 'WarehouseExitReason'), ('warehouse', 'exit_kind', 'WarehouseExitKind')) v(rk, code, cat)
WHERE f.register_key = v.rk AND f.code = v.code AND f.field_type = 'text' AND f.list_catalogue IS NULL;

SELECT tpl_sync_all();
