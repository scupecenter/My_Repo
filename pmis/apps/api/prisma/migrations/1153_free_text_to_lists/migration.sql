-- 1153 (FINAL-S3): free text fields become Settings lists. Four fields held typed text where the values are a short, known set. Each now points to a list
-- catalogue (Settings > Registers > Lists), so the values are edited in Settings and offered as a picker:
--   warehouse.exit_kind          list QuarantineExitKind (repaired, written off, returned to supplier): the three values the quarantine exit already accepts
--   hlc.internal_fiber_team      list FiberTeam           (starts empty; the owner adds the teams; "other" allowed so existing text stays valid)
--   lessons_learned.applied_to   list LessonAppliedTo     (CW, TE, Both, All programme; "other" allowed so existing text stays valid)
--   deliverables.gate_code       list DeliverableGate     (starts empty; "other" allowed)
-- Existing values are kept as typed: the lists allow other values, except QuarantineExitKind, which is the closed set the stock postings read.
-- Not changed here: car_dispatcher vehicle_id (a register link to the vehicle records, 1088) and site_id (the site picker, #2187), meetings attendees
-- (attendee_users is already a user picker), deliverables.task_code (the task_definition table link of 1089).
-- Cleanup: gate_code becomes a list here, so the phase_gate table-link row of 1089 for the same field is removed (a field cannot be both).
-- Additive: three list catalogues, four field rows updated (idempotent), one stale table-link row removed, no table, no grant, no permission change.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('QuarantineExitKind', 'Quarantine exit kind', 'نوع الخروج من الحجر', true,  'pending', false, 'Drives the stock postings of a quarantine exit; the three values are the ones the database accepts.'),
  ('FiberTeam',          'Internal fiber team',  'فريق الألياف الداخلي', false, 'pending', true,  'Teams offered on the HLC register. Add the team names here.'),
  ('LessonAppliedTo',    'Lesson applied to',    'ينطبق الدرس على',      false, 'pending', true,  NULL),
  ('DeliverableGate',    'Deliverable gate',     'بوابة المخرج',         false, 'pending', true,  'Gates offered on the Deliverables register. Add the gate names here.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('QuarantineExitKind', 'repaired',             'Repaired',             'تم الإصلاح',        10),
  ('QuarantineExitKind', 'written_off',          'Written off',          'شطب',               20),
  ('QuarantineExitKind', 'returned_to_supplier', 'Returned to supplier', 'إرجاع إلى المورّد', 30),
  ('LessonAppliedTo',    'CW',                   'CW',                   'الأعمال المدنية',   10),
  ('LessonAppliedTo',    'TE',                   'TE',                   'معدات الاتصالات',   20),
  ('LessonAppliedTo',    'Both',                 'Both',                 'كلاهما',            30),
  ('LessonAppliedTo',    'All programme',        'All programme',        'كل البرنامج',       40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

DO $$
DECLARE r record; n int;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('warehouse', 'exit_kind', 'QuarantineExitKind'), ('hlc', 'internal_fiber_team', 'FiberTeam'),
                                 ('lessons_learned', 'applied_to', 'LessonAppliedTo'), ('deliverables', 'gate_code', 'DeliverableGate')) AS v(rk, fc, cat) LOOP
    UPDATE register_fields SET field_type = 'list', list_catalogue = r.cat
     WHERE register_key = r.rk AND code = r.fc AND (field_type <> 'list' OR list_catalogue IS DISTINCT FROM r.cat);
    IF r.rk = 'deliverables' AND r.fc = 'gate_code' THEN
      DELETE FROM register_table_links WHERE register_key = 'deliverables' AND field_code = 'gate_code';
    END IF;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 AND NOT EXISTS (SELECT 1 FROM register_fields WHERE register_key = r.rk AND code = r.fc AND field_type = 'list' AND list_catalogue = r.cat) THEN
      RAISE EXCEPTION 'register field %.% not found', r.rk, r.fc;
    END IF;
  END LOOP;
END $$;
