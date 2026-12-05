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

-- Site-optional registers (the second half of gap 5): the Issues register keeps its site, but a record may also be saved without one, as a global row
-- (a customs problem or a grid dependency is not tied to one site). register_definitions.site_optional marks such a register (default false: nothing
-- changes for any other register); reg_save_record (latest 0125) is re-created with the one extra clause, every other line unchanged. A record saved
-- this way is_global, held by the register's global Matrix cells (0020), exactly like a risk.
ALTER TABLE register_definitions ADD COLUMN IF NOT EXISTS site_optional boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN register_definitions.site_optional IS 'A record of this site-scoped register may also be saved without a site (a global row), for example an issue that is not tied to one site (0910).';
UPDATE register_definitions SET site_optional = true WHERE register_key = 'issues';

CREATE OR REPLACE FUNCTION public.reg_save_record(p_key text, p_id uuid, p_version integer, p_site uuid, p_record_type text, p_data jsonb, p_custom jsonb, p_party uuid, p_clear_party boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  actor uuid := public.app_actor(); d public.register_definitions%ROWTYPE; s public.sites%ROWTYPE; r public.register_records%ROWTYPE; rid uuid; before jsonb;
  clean jsonb; cnt int; pin uuid; ent uuid; existing uuid; regs int[]; no_site boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.register_definitions WHERE register_key = p_key AND is_active AND enabled;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This register is not available.')); END IF;
  IF p_party IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.external_parties x WHERE x.id = p_party AND x.is_active) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/external_party_id', 'unknown_party', 'Unknown or inactive external party.')));
  END IF;
  IF p_record_type IS NOT NULL AND NOT (p_record_type = ANY (d.record_types)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/record_type', 'not_in_list', 'Not a record type of this register.')));
  END IF;
  no_site := NOT d.site_scoped OR coalesce(p_record_type = ANY (d.site_optional_types), false) OR (d.site_optional AND p_site IS NULL);   -- 0910: a site-optional register (issues) also saves without a site

  IF p_id IS NULL THEN
    -- create
    IF NOT no_site THEN
      IF p_site IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/site_id', 'required', 'The site is required.'))); END IF;
      SELECT * INTO s FROM public.sites WHERE id = p_site AND public.app_region_check(region_id);
      IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.')); END IF;
      regs := public.wf_actor_regions(d.module_key, 'view');
      IF regs IS NOT NULL AND NOT (s.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.')); END IF;
      PERFORM public.reg_require_grant(p_key, s.region_id, 'create');
      IF NOT public.reg_scope_ok(p_key, s.id) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/site_id', 'scope_conflict', 'The site scope says N/A for this register (DQ07).')));
      END IF;
      IF NOT d.multiple_per_site THEN
        SELECT x.id INTO existing FROM public.register_records x WHERE x.register_key = p_key AND x.site_id = s.id AND x.version_no = 1 AND x.state <> 'voided';
        IF existing IS NOT NULL THEN PERFORM public.wf_err('duplicate', jsonb_build_object('existing_id', existing, 'detail', 'This site already has a ' || d.name_en || ' record: create a new version of it (Q55).')); END IF;
      END IF;
    ELSE
      IF p_site IS NOT NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/site_id', 'not_site_scoped', 'This register has no site.'))); END IF;
      PERFORM public.reg_require_grant(p_key, NULL, 'create');
    END IF;
    PERFORM public.reg_lock_check(p_key, NULL, p_data, p_custom);
    -- Q56 ownership: the entry holders of the register's own row (the System Admins when the row has nobody, B10)
    IF NOT (EXISTS (SELECT 1 FROM public.reg_entry_holders(p_key, s.region_id) h WHERE h.user_id = actor)
            OR (public.app_user_is_system_admin(actor) AND NOT EXISTS (SELECT 1 FROM public.reg_entry_holders(p_key, s.region_id)))
            OR public.hrf_override_ok(NULL, NULL, p_key)) THEN   -- 0125: the historical direct approval
      PERFORM public.wf_err('not_eligible_holder', jsonb_build_object('detail', 'You are not an entry holder of the ' || d.name_en || ' row of the Matrix.'));
    END IF;
    clean := public.reg_clean_data(p_key, p_data);
    ent := gen_random_uuid();
    SELECT count(*) INTO cnt FROM public.reg_entry_holders(p_key, s.region_id);
    INSERT INTO public.register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, custom, external_party_id, ball_in_court_user_id, created_by, level_opened_at)
    VALUES (ent, p_key, p_record_type, s.id, s.region_id, no_site, d.approval_levels, public.reg_merge_data('{}'::jsonb, clean), coalesce(p_custom, '{}'::jsonb), p_party,
            CASE WHEN cnt > 1 THEN actor END, actor, now())
    RETURNING id INTO rid;
    PERFORM public.reg_step(rid, 1, 'create', actor, NULL, NULL, 'entry', false, false);
    PERFORM public.reg_audit('register_record_create', rid, NULL, public.reg_snap(rid), NULL);
    RETURN rid;
  END IF;

  -- edit
  r := public.reg_lock(p_id, p_version);
  IF r.register_key <> p_key THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.')); END IF;
  IF r.state <> 'entry' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A record can be edited only while it is in entry (it is ' || r.state || '): create a new version to change an approved record.'));
  END IF;
  PERFORM public.reg_require_grant(p_key, r.region_id, 'edit');
  PERFORM public.reg_lock_check(p_key, p_id, p_data, p_custom);
  PERFORM public.reg_require_actor(p_id, 'entry', actor);
  clean := public.reg_clean_data(p_key, p_data);
  before := public.reg_snap(p_id);
  SELECT count(*) INTO cnt FROM public.reg_eligible(p_id, 'entry');
  pin := CASE WHEN r.ball_in_court_user_id IS NULL AND cnt > 1 THEN actor ELSE r.ball_in_court_user_id END;
  UPDATE public.register_records SET
    data = public.reg_merge_data(data, clean),
    custom = CASE WHEN p_custom IS NOT NULL THEN jsonb_strip_nulls(custom || p_custom) ELSE custom END,
    external_party_id = CASE WHEN p_clear_party THEN NULL WHEN p_party IS NOT NULL THEN p_party ELSE external_party_id END,
    ball_in_court_user_id = pin, version = version + 1, updated_at = now()
  WHERE id = p_id;
  PERFORM public.reg_step(p_id, 1, 'edit', actor, NULL, 'entry', 'entry', false, false);
  PERFORM public.reg_audit('register_record_update', p_id, before, public.reg_snap(p_id), NULL);
  RETURN p_id;
END $function$;

-- reg_new_version, 2 arguments (latest 0037)
CREATE OR REPLACE FUNCTION public.reg_new_version(p_record uuid, p_version integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE actor uuid := public.app_actor(); r public.register_records%ROWTYPE; rid uuid; d public.register_definitions%ROWTYPE; cnt int; derived text[];
BEGIN
  r := public.reg_lock(p_record, p_version);
  SELECT * INTO d FROM public.register_definitions WHERE register_key = r.register_key AND is_active AND enabled;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This register is not available.')); END IF;
  IF r.state <> 'approved' OR NOT r.is_current THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A new version is made from the approved version that is in force.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.register_records o WHERE o.entity_id = r.entity_id AND o.state IN ('entry', 'in_review', 'in_approval')) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'An open version of this record exists already.'));
  END IF;
  PERFORM public.reg_require_grant(r.register_key, r.region_id, 'edit');
  IF NOT (EXISTS (SELECT 1 FROM public.reg_entry_holders(r.register_key, r.region_id) h WHERE h.user_id = actor)
          OR (public.app_user_is_system_admin(actor) AND NOT EXISTS (SELECT 1 FROM public.reg_entry_holders(r.register_key, r.region_id)))
          OR public.hrf_override_ok(NULL, p_record, r.register_key)) THEN   -- 0125: the historical direct approval
    PERFORM public.wf_err('not_eligible_holder', jsonb_build_object('detail', 'You are not an entry holder of the ' || d.name_en || ' row of the Matrix.'));
  END IF;
  SELECT coalesce(array_agg(f.code), ARRAY[]::text[]) INTO derived FROM public.register_fields f WHERE f.register_key = r.register_key AND f.derived;
  SELECT count(*) INTO cnt FROM public.reg_entry_holders(r.register_key, r.region_id);
  INSERT INTO public.register_records (entity_id, version_no, supersedes_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, custom, external_party_id,
    ball_in_court_user_id, created_by, level_opened_at)
  VALUES (r.entity_id, (SELECT max(o.version_no) + 1 FROM public.register_records o WHERE o.entity_id = r.entity_id), r.id, r.register_key, r.record_type, r.site_id, r.region_id, r.is_global,
    d.approval_levels, r.data - derived, r.custom, r.external_party_id, CASE WHEN cnt > 1 THEN actor END, actor, now())
  RETURNING id INTO rid;
  PERFORM public.reg_step(rid, 1, 'new_version', actor, NULL, NULL, 'entry', false, false);
  PERFORM public.reg_audit('register_record_new_version', rid, public.reg_snap(p_record), public.reg_snap(rid), NULL);
  RETURN rid;
END $function$;

-- reg_list_value (latest 0057)
CREATE OR REPLACE FUNCTION public.reg_list_value(p_catalogue text, p_text text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT coalesce(public.list_pick(p_catalogue, p_text),
                  CASE WHEN (SELECT c.allow_other FROM public.list_catalogues c WHERE c.code = p_catalogue) AND char_length(btrim(p_text)) <= 200 THEN btrim(p_text) END,
                  -- 0125: a register row of the historical direct approval keeps a value outside the list as typed (as a list that allows other values)
                  CASE WHEN char_length(btrim(p_text)) BETWEEN 1 AND 200 AND public.hrf_override_ok(NULL, NULL, NULL) THEN btrim(p_text) END)
$function$;

