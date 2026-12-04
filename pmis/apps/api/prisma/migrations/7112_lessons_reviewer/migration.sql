-- 7112_lessons_reviewer: GR-10 part 4, "who reviews" a lesson, as a Settings-controlled field. Additive and safe to repeat. No table, route, grant, role, permission key or
-- sign-in change; nothing is deleted. Mirror: db/sql/7112_lessons_reviewer.sql (kept identical).
--
-- One optional field on the Lessons Learned register, lessons_learned.reviewer_user_id, of the existing `user` field type (it only checks that the user exists): the person
-- the lesson is put to for review. It is information. It grants nothing: who can view, edit, approve or see the record stays with the register's approval levels, the Matrix
-- and the region rule (0184), unchanged. The person shown can be named, hidden, made required or given a default for new lessons in Settings > Register columns (the
-- existing column screen), like every other column.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.* FROM (VALUES
  ('lessons_learned', 'reviewer_user_id', 'Reviewer (asked to review)', 'المراجع (مطلوب منه المراجعة)', 'user', false, false, false, NULL::jsonb, true, 'Follow-up', 85)
) v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

-- the upload / download templates read the register fields
SELECT tpl_sync_all();
