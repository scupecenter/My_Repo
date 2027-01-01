-- 202612312220_link10_chain_packs_run (LINK-10): the six shipped chain
-- packs can run. Depends LINK-02 (register origin, automation drafts
-- land in every register) and LINK-05 (every write emits, chains
-- advance by hop depth), both pushed in their own carriers.
--   1. Missing fields/links the packs name are declared:
--      permits_hse.acquisition_record_id -> acquisition,
--      field_assignments.readiness_record_id -> readiness_handover,
--      readiness_handover.acceptance_record_id -> acceptance_tests,
--      risks.issue_record_id -> issues, issues.severity,
--      issues.decision.
--   2. automation_chain_pack_readiness checks fields and links, not
--      only switches/registers/roles: every create field must be a
--      declared active field of the target register, every link_field
--      a declared register_link to the source register, and every
--      condition field a declared field of the source register.
--   3. demand_accepted / gate_decided events carry project_id and
--      site_id; the create action takes the site from the event
--      subject when there is no source record, so the demand target
--      (a site-scoped register) receives its site.
-- Activation: Automation flows > Chain packs > Preview > Activate.
-- Mirror byte-identical.
SELECT set_config('app.region_ids', '*', true);

-- 1. Declared fields (only where the register itself is installed).
INSERT INTO public.register_fields
  (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT v.* FROM (VALUES
  ('permits_hse', 'acquisition_record_id', 'Acquisition Record', 'سجل الاستحواذ', 'text', false, false, false, NULL::jsonb, false, 'Links', 900, NULL::text),
  ('field_assignments', 'readiness_record_id', 'Readiness Record', 'سجل الجاهزية', 'text', false, false, false, NULL::jsonb, false, 'Links', 900, NULL::text),
  ('readiness_handover', 'acceptance_record_id', 'Acceptance Record', 'سجل القبول', 'text', false, false, false, NULL::jsonb, false, 'Links', 900, NULL::text),
  ('risks', 'issue_record_id', 'Issue Record', 'سجل المشكلة', 'text', false, false, false, NULL::jsonb, true, 'Links', 900, NULL::text),
  ('issues', 'severity', 'Severity', 'الخطورة', 'list_code', false, false, false, NULL::jsonb, true, 'Issue', 17, 'Severity'::text),
  ('issues', 'decision', 'Gate Decision', 'قرار البوابة', 'text', false, false, false, NULL::jsonb, true, 'Issue', 55, NULL::text)
) v
WHERE EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.column1)
ON CONFLICT (register_key, code) DO NOTHING;

-- Declared links (enforce = false, like the older links, until the
-- orphan check; the create action requires the declaration itself).
INSERT INTO public.register_links
  (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('permits_hse', 'acquisition_record_id', 'acquisition', NULL::text, true, ARRAY['candidate', 'address']::text[], false, 910),
  ('field_assignments', 'readiness_record_id', 'readiness_handover', NULL::text, true, ARRAY['om_acceptance_date']::text[], false, 911),
  ('readiness_handover', 'acceptance_record_id', 'acceptance_tests', NULL::text, true, ARRAY['test_no', 'test_type']::text[], false, 912),
  ('risks', 'issue_record_id', 'issues', NULL::text, false, ARRAY['pending_issue', 'severity']::text[], false, 913)
) v
WHERE EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.column1)
  AND EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.column3)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- 2. Readiness checks fields and links too.
CREATE OR REPLACE FUNCTION public.automation_chain_pack_readiness(p_pack jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE missing jsonb := '[]'::jsonb; item text; orch jsonb;
  rule jsonb; act jsonb; src text; tgt text; fld text; cond jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT value INTO orch FROM public.settings WHERE key = 'automation.orchestration';
  FOR item IN SELECT e #>> '{}' FROM jsonb_array_elements(coalesce(p_pack -> 'required_switches', '[]'::jsonb)) e LOOP
    IF coalesce((orch ->> item)::boolean, false) IS NOT TRUE THEN
      missing := missing || jsonb_build_object('kind', 'switch', 'key', item);
    END IF;
  END LOOP;
  FOR item IN SELECT e #>> '{}' FROM jsonb_array_elements(coalesce(p_pack -> 'registers', '[]'::jsonb)) e LOOP
    IF NOT EXISTS (SELECT 1 FROM public.register_definitions d
                    WHERE d.register_key = item AND d.is_active AND d.enabled) THEN
      missing := missing || jsonb_build_object('kind', 'register', 'key', item);
    END IF;
  END LOOP;
  FOR item IN SELECT e #>> '{}' FROM jsonb_array_elements(coalesce(p_pack -> 'roles', '[]'::jsonb)) e LOOP
    IF NOT EXISTS (SELECT 1 FROM public.user_role_assignments a
                    JOIN public.roles ro ON ro.id = a.role_id AND ro.code = item AND ro.is_active
                    JOIN public.users u ON u.id = a.user_id AND u.status = 'active' AND u.deleted_at IS NULL
                   WHERE a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())) THEN
      missing := missing || jsonb_build_object('kind', 'role_holder', 'key', item);
    END IF;
  END LOOP;
  -- LINK-10: fields and links, against the pack's proven defaults.
  FOR rule IN SELECT e FROM jsonb_array_elements(coalesce(p_pack -> 'rules', '[]'::jsonb)) e LOOP
    src := coalesce(rule -> 'trigger' ->> 'register_key', p_pack ->> 'default_source');
    FOR cond IN SELECT e FROM jsonb_array_elements(
        coalesce(rule -> 'conditions' -> 'items', '[]'::jsonb)) e LOOP
      fld := cond ->> 'field';
      IF src IS NOT NULL AND fld IS NOT NULL AND fld NOT LIKE 'subject.%'
         AND NOT EXISTS (SELECT 1 FROM public.register_fields f
                          WHERE f.register_key = src AND f.code = fld AND f.is_active) THEN
        missing := missing || jsonb_build_object('kind', 'condition_field', 'key', src || '.' || fld);
      END IF;
    END LOOP;
    FOR act IN SELECT e FROM jsonb_array_elements(coalesce(rule -> 'actions', '[]'::jsonb)) e LOOP
      IF act ->> 'type' <> 'create' THEN CONTINUE; END IF;
      tgt := coalesce(act ->> 'register_key', p_pack ->> 'default_target');
      IF tgt IS NULL THEN
        missing := missing || jsonb_build_object('kind', 'target_register', 'key', p_pack ->> 'id');
        CONTINUE;
      END IF;
      FOR fld IN SELECT key FROM jsonb_each(coalesce(act -> 'fields', '{}'::jsonb)) LOOP
        IF NOT EXISTS (SELECT 1 FROM public.register_fields f
                        WHERE f.register_key = tgt AND f.code = fld
                          AND f.is_active AND NOT f.derived) THEN
          missing := missing || jsonb_build_object('kind', 'field', 'key', tgt || '.' || fld);
        END IF;
      END LOOP;
      fld := coalesce(act ->> 'link_field', rule -> 'link_rule' ->> 'link_field');
      IF fld IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.register_fields f
                        WHERE f.register_key = tgt AND f.code = fld AND f.is_active) THEN
          missing := missing || jsonb_build_object('kind', 'field', 'key', tgt || '.' || fld);
        END IF;
        IF src IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_links l
                        WHERE l.register_key = tgt AND l.field_code = fld
                          AND l.target_register = src AND l.is_active) THEN
          missing := missing || jsonb_build_object('kind', 'link', 'key', tgt || '.' || fld || '->' || src);
        END IF;
      END IF;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('pack', p_pack ->> 'id', 'ready', jsonb_array_length(missing) = 0, 'missing', missing);
END $$;

-- 3a. demand_accepted carries site_id (project_id already carried).
DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_functiondef('public.pmo_demand_accept_trg()'::regprocedure) INTO def;
  IF def IS NOT NULL AND position('''site_id''' in def) = 0 THEN
    IF position('''recipient_ids''' in def) = 0 THEN
      RAISE EXCEPTION 'pmo_demand_accept_trg anchor not found';
    END IF;
    EXECUTE replace(def, '''recipient_ids''',
      '''site_id'', NEW.site_id, ''recipient_ids''');
  END IF;
END $$;

-- 3b. gate_decided carries project_id and site_id from its subject.
DO $$
DECLARE def text; fn regprocedure;
BEGIN
  fn := to_regprocedure('public.pmo_gate_decision_notify(uuid)');
  IF fn IS NOT NULL THEN
    SELECT pg_get_functiondef(fn) INTO def;
    IF position('''project_id''' in def) = 0 THEN
      IF position('''recipient_ids''' in def) = 0 THEN
        RAISE EXCEPTION 'gate_decided emitter anchor not found in %', fn;
      END IF;
      EXECUTE replace(def, '''recipient_ids''',
        '''project_id'', CASE WHEN r.subject_kind = ''project'' THEN r.subject_id END, '
        || '''site_id'', CASE WHEN r.subject_kind = ''site'' THEN r.subject_id END, '
        || '''recipient_ids''');
    END IF;
  END IF;
END $$;

-- 3c. The create action takes the site from the event subject when
-- there is no source record (demand/gate packs), so a site-scoped
-- target receives its site instead of failing on the first event.
DO $$
DECLARE def text;
  anchor text := 'rec.site_id, coalesce(rec.region_id, region), fields,';
  repl text := 'coalesce(rec.site_id, CASE WHEN (subj ->> ''site_id'') ~ ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' THEN (subj ->> ''site_id'')::uuid END), coalesce(rec.region_id, region), fields,';
BEGIN
  SELECT pg_get_functiondef(
    'public.automation_core_execute(uuid,text,text,uuid,jsonb)'::regprocedure) INTO def;
  IF def IS NULL THEN RAISE EXCEPTION 'automation_core_execute not found'; END IF;
  IF position('subj ->> ''site_id''' in def) = 0 THEN
    IF position(anchor in def) = 0 THEN
      RAISE EXCEPTION 'automation_core_execute create anchor not found';
    END IF;
    EXECUTE replace(def, anchor, repl);
  END IF;
END $$;

DO $$
DECLARE r text;
BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.automation_chain_pack_readiness(jsonb) FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['sham_app','sham_definer','pmis_definer','pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.automation_chain_pack_readiness(jsonb) TO %I', r);
    END IF;
  END LOOP;
END $$;
