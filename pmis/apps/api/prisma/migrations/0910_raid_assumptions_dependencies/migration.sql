-- 0910_raid_assumptions_dependencies: RAID completion (gap 5), contract 0.15.910. Mirror: db/sql/910_raid_assumptions_dependencies.sql (byte-identical).
--
-- Two record types inside the existing registers, no new register and no new table:
--   * Risks register, record type `assumption`: something the plan takes for granted until it is validated (basis, owner, validate-by date, status, what happens if
--     it is wrong). The statement and the ID are the register's own Risk Statement and Risk ID fields.
--   * Issues register, record type `dependency`: an external dependency (customs, utility, landlord consent, permit authority, other) with the party, the dates
--     requested, needed by, expected and received. It may have no site (site_optional_types), because a customs clearance is not tied to one site. Its lifecycle is the
--     register's own Issue Status. The task it holds up is the existing Blocked Gate / Task field.
--   * Links by the register_links catalogue (the one picker, record_related() and the search already read it): an assumption names the issue it caused or
--     depends on (`linked_issue_entity_id`, risks -> issues), a dependency names the issue it blocks (`blocking_issue_entity_id`, issues -> issues). enforce stays false.
--   * The date fields join the expiry radar (setting expiry.radar), so the bell warns before a validate-by or needed-by date, as for permits.
-- Records without a type (every existing risk and issue) are unchanged; no grant, no permission, nothing deleted or hidden.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('AssumptionStatus', 'Assumption status', 'حالة الافتراض', false, 'pending', false, 'Where an assumption of the Risk Register stands: open, validated or found wrong.'),
  ('DependencyKind',   'Dependency kind',   'نوع الاعتماد',  false, 'pending', false, 'Who an external dependency of the Issues register waits on: customs, a utility, a landlord, a permit authority.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('AssumptionStatus', 'Open',        'Open',               'مفتوح',               10),
  ('AssumptionStatus', 'Validated',   'Validated',          'تم التحقق',           20),
  ('AssumptionStatus', 'Invalidated', 'Found wrong',        'ثبت خطؤه',            30),
  ('AssumptionStatus', 'Closed',      'Closed',             'مغلق',                40),
  ('DependencyKind',   'Customs',     'Customs',            'الجمارك',             10),
  ('DependencyKind',   'Utility',     'Utility (power, water, fibre)', 'مرافق (كهرباء، مياه، ألياف)', 20),
  ('DependencyKind',   'Landlord',    'Landlord consent',   'موافقة المالك',       30),
  ('DependencyKind',   'PermitAuthority', 'Permit authority', 'جهة التصاريح',      40),
  ('DependencyKind',   'Other',       'Other',              'أخرى',                50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

UPDATE register_definitions SET record_types = record_types || ARRAY['assumption']::text[]
 WHERE register_key = 'risks' AND NOT ('assumption' = ANY (record_types));
UPDATE register_definitions SET record_types = record_types || ARRAY['dependency']::text[]
 WHERE register_key = 'issues' AND NOT ('dependency' = ANY (record_types));
UPDATE register_definitions SET site_optional_types = site_optional_types || ARRAY['dependency']::text[]
 WHERE register_key = 'issues' AND NOT ('dependency' = ANY (site_optional_types));

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('risks',  'assumption_basis',        'Basis of the assumption',     'أساس الافتراض',            'text',      false, false, false, NULL, false, 'Assumption', 300, NULL),
  ('risks',  'assumption_owner',        'Assumption owner',            'مسؤول الافتراض',           'user',      false, false, false, NULL, true,  'Assumption', 310, NULL),
  ('risks',  'assumption_validate_by',  'Validate by',                 'موعد التحقق',              'date',      false, false, false, NULL, true,  'Assumption', 320, NULL),
  ('risks',  'assumption_status',       'Assumption status',           'حالة الافتراض',            'list_code', false, false, false, NULL, true,  'Assumption', 330, 'AssumptionStatus'),
  ('risks',  'assumption_if_wrong',     'If it is wrong',              'إذا ثبت خطؤه',             'text',      false, false, false, NULL, false, 'Assumption', 340, NULL),
  ('risks',  'linked_issue_entity_id',  'Linked issue',                'المشكلة المرتبطة',         'text',      false, false, false, NULL, false, 'Assumption', 350, NULL),
  ('issues', 'dependency_kind',         'Depends on',                  'يعتمد على',                'list_code', false, false, false, NULL, true,  'Dependency', 300, 'DependencyKind'),
  ('issues', 'dependency_party',        'Party or authority',          'الجهة',                    'text',      false, false, false, NULL, true,  'Dependency', 310, NULL),
  ('issues', 'dependency_ref',          'Reference (letter, file, claim)', 'المرجع (خطاب، ملف، مطالبة)', 'text', false, false, false, NULL, false, 'Dependency', 320, NULL),
  ('issues', 'dependency_requested',    'Requested on',                'تاريخ الطلب',              'date',      false, true,  false, NULL, false, 'Dependency', 330, NULL),
  ('issues', 'dependency_needed_by',    'Needed by',                   'مطلوب قبل',                'date',      false, false, false, NULL, true,  'Dependency', 340, NULL),
  ('issues', 'dependency_expected',     'Expected on',                 'التاريخ المتوقع',          'date',      false, false, false, NULL, false, 'Dependency', 350, NULL),
  ('issues', 'dependency_received',     'Received on',                 'تاريخ الاستلام',           'date',      false, true,  false, NULL, false, 'Dependency', 360, NULL),
  ('issues', 'blocking_issue_entity_id','Issue it blocks',             'المشكلة التي يعطلها',      'text',      false, false, false, NULL, false, 'Dependency', 370, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('risks',  'Assumption', 'الافتراض', 300),
    ('issues', 'Dependency', 'الاعتماد', 300)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
   AND NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('risks',  'linked_issue_entity_id',   'issues', NULL, false, ARRAY['pending_issue', 'issue_status'], false, 130),
  ('issues', 'blocking_issue_entity_id', 'issues', NULL, false, ARRAY['pending_issue', 'issue_status'], false, 140)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The expiry radar. A closed item must not warn: the radar function (0360) gets an optional "done" entry in its setting, {"field": <data key>, "values": [..]}; a
-- record whose field holds one of the values is skipped. Patched in place and idempotently; an entry without "done" behaves exactly as before.
DO $$
DECLARE def text;
  marker text := $m$        AND (r.data ->> (reg.v ->> 'field')) ~ '^\d{4}-\d{2}-\d{2}$'$m$;
  add text := $a$        AND NOT (jsonb_typeof(reg.v -> 'done') = 'object' AND jsonb_typeof(reg.v -> 'done' -> 'values') = 'array' AND (r.data ->> (reg.v -> 'done' ->> 'field')) IN (SELECT jsonb_array_elements_text(reg.v -> 'done' -> 'values')))
$a$;
BEGIN
  def := pg_get_functiondef('public.expiry_radar_notify(date)'::regprocedure);
  IF position($d$'done'$d$ IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'expiry_radar_notify() has no date filter to patch'; END IF;
    EXECUTE replace(def, marker, add || marker);
  END IF;
END $$;

-- The validate-by and needed-by dates, 14 and 7 days ahead, when the setting has no entry for the register; a closed item is skipped.
UPDATE settings
   SET value = jsonb_set(value, '{registers,risks}', '{"field": "assumption_validate_by", "lead_days": [14, 7], "done": {"field": "assumption_status", "values": ["Validated", "Invalidated", "Closed"]}}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'risks');
UPDATE settings
   SET value = jsonb_set(value, '{registers,issues}', '{"field": "dependency_needed_by", "lead_days": [14, 7], "done": {"field": "issue_status", "values": ["Closed"]}}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'issues');
