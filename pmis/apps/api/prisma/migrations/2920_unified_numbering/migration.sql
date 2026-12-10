-- ENG-20 (2920): one numbering service behind doc_sequence, record_code and site_code.
-- Mirror: db/sql/2920_unified_numbering.sql (kept identical to prisma/migrations/2920_unified_numbering/migration.sql).
--
--   * Setting numbering.module = {"version": 0, "enabled": false}, guarded like every guarded key; changed only through
--     admin_set_numbering_module (System Admin, reason, step-up, If-Match, audit). OFF by default; while OFF every
--     current path behaves exactly as before (warehouse/form documents number over doc_next_number, a Site ID and a
--     record code are typed by hand), and the new doors refuse with numbering_off.
--   * The service is the existing doc_sequences store, widened: record_type gains 'site' (Site IDs), 'record'
--     (register record codes) and 'transmittal' (the coming transmittals). A sequence of one of these kinds may be
--     global (region_id NULL) or regional. Patterns, resets, counters and the issued-number registry (doc_number_issues)
--     are the existing ones; existing formats carry over unchanged.
--   * Doors: numbering_module_json, admin_set_numbering_module, numbering_json (list), numbering_issue (mint one number,
--     kind-aware collision probes), numbering_core (the shared head+suffix arithmetic, byte-identical with the register
--     auto_number of 0955: head || lpad(greatest(max+1, start), pad, '0')). admin_save_doc_sequence is re-emitted with
--     the widened kind list.
--   * Lock rule (published for every consumer): pg_advisory_xact_lock(hashtext('numbering:' || <scope>)) with scope
--     'seq:' || seq_key for sequence issues and 'reg:' || register || ':' || code for register auto_number.
--   * Site consumption: site_draft_create and site_draft_save are patched in place (same owner, same rights): with the
--     module ON and no Site ID typed, the door mints one from the active global 'site' sequence before validating.
--   * The register auto_number delegation (record_code) is the stacked migration 2945 (Registers agent): it re-implements
--     reg_autonum_next over numbering_core and the shared lock rule, byte-identical, with an old-vs-new equality test.
--   * No new table: doc_sequences/doc_sequence_counters/doc_number_issues keep their existing roles and grants.

SELECT set_config('app.region_ids', '*', true);

-- 1. the module switch
INSERT INTO settings (key, value, description, updated_at)
VALUES ('numbering.module', '{"version": 0, "enabled": false}'::jsonb,
        'Unified numbering (2920): one numbering service for documents, record codes and Site IDs, off by default. Changed only through admin_set_numbering_module.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_numbering_module ON settings;
DROP TRIGGER IF EXISTS b_settings_numbering_module_update ON settings;
DROP TRIGGER IF EXISTS b_settings_numbering_module_delete ON settings;
CREATE TRIGGER b_settings_numbering_module BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'numbering.module') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_numbering_module_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'numbering.module' OR NEW.key = 'numbering.module') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_numbering_module_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'numbering.module') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION numbering_module_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((value ->> 'enabled')::boolean, false) FROM public.settings WHERE key = 'numbering.module'
$$;

CREATE OR REPLACE FUNCTION numbering_module_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'version', coalesce((s.value ->> 'version')::int, 0),
                            'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'numbering.module');
END $$;

CREATE OR REPLACE FUNCTION admin_set_numbering_module(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'numbering module: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'numbering.module' FOR UPDATE;
  v := coalesce(((SELECT value FROM public.settings WHERE key = 'numbering.module') ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(to_jsonb(p_enabled)) IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'true or false.')));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'enabled', p_enabled), updated_by = public.app_actor(), updated_at = now()
  WHERE key = 'numbering.module';
  PERFORM public.log_audit_write('numbering_module_update', 'setting', 'numbering.module', jsonb_build_object('enabled', NOT p_enabled), jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN public.numbering_module_json();
END $$;

-- 2. the store widens to the unified kinds
ALTER TABLE doc_sequences DROP CONSTRAINT IF EXISTS doc_sequences_record_type_check;
ALTER TABLE doc_sequences ADD CONSTRAINT doc_sequences_record_type_check
  CHECK (record_type IN ('te_dn', 'cw_dn', 'te_rn', 'cw_rn', 'pl', 'open', 'adj', 'sup_dn', 'site', 'record', 'transmittal'));
ALTER TABLE doc_sequences DROP CONSTRAINT IF EXISTS doc_sequences_site_types;
-- site-scoped warehouse types need a region, region-less warehouse types forbid it; the unified kinds allow either.
ALTER TABLE doc_sequences ADD CONSTRAINT doc_sequences_site_types
  CHECK (record_type IS NULL OR record_type IN ('site', 'record', 'transmittal')
         OR (record_type IN ('pl', 'open', 'adj', 'sup_dn')) = (region_id IS NULL));

-- 4. the shared core arithmetic (byte-identical with the register auto_number of 0955): head || lpad(greatest(max+1, start), pad, '0')
CREATE OR REPLACE FUNCTION numbering_core(p_head text, p_pad integer, p_start bigint, p_max_suffix bigint) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE n bigint;
BEGIN
  n := greatest(coalesce(p_max_suffix, 0) + 1, coalesce(p_start, 1));
  RETURN coalesce(p_head, '') || lpad(n::text, coalesce(p_pad, 4), '0');
END $$;

-- 5. list every sequence (the existing per-row shape of doc_sequence_json)
CREATE OR REPLACE FUNCTION numbering_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN coalesce((SELECT jsonb_agg(public.doc_sequence_json(s.key) ORDER BY s.key COLLATE "C") FROM public.doc_sequences s), '[]'::jsonb);
END $$;

-- 6. mint one number of a sequence, with kind-aware collision probes. Internal: called by the doors of this migration and
--    by consumers (sites now, transmittals later); never by pmis_app directly (the definer doors call it).
CREATE OR REPLACE FUNCTION numbering_issue(p_key text, p_date date, p_target_kind text, p_target uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.doc_sequences%ROWTYPE; per int; n int; num text; tries int := 0; d date := coalesce(p_date, public.doc_today()); taken boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('numbering:' || 'seq:' || p_key));
  SELECT * INTO s FROM public.doc_sequences WHERE key = p_key AND is_active FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  per := public.doc_period(s.reset, d);
  INSERT INTO public.doc_sequence_counters (seq_key, period, next_value) VALUES (p_key, per, 1) ON CONFLICT (seq_key, period) DO NOTHING;
  SELECT c.next_value INTO n FROM public.doc_sequence_counters c WHERE c.seq_key = p_key AND c.period = per FOR UPDATE;
  LOOP
    num := public.doc_format_number(s.pattern, s.region_code, extract(year FROM d)::int, n);
    taken := EXISTS (SELECT 1 FROM public.doc_number_issues x WHERE lower(x.number) = lower(num))
      OR (s.record_type IN ('te_dn', 'cw_dn', 'te_rn', 'cw_rn', 'pl', 'open', 'adj', 'sup_dn')
          AND EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = 'warehouse' AND lower(x.data ->> 'doc_no') = lower(num)))
      OR (s.record_type = 'site'
          AND (EXISTS (SELECT 1 FROM public.sites x WHERE lower(x.site_code) = lower(num))
               OR EXISTS (SELECT 1 FROM public.site_drafts x WHERE lower(x.site_code) = lower(num) AND x.status IN ('entry', 'in_approval'))))
      OR (s.record_type = 'record'
          AND EXISTS (SELECT 1 FROM public.register_records x WHERE lower(x.data ->> 'record_code') = lower(num)));
    EXIT WHEN NOT taken;
    n := n + 1; tries := tries + 1;
    IF tries > 10000 THEN RAISE EXCEPTION 'numbering_issue: no free number in sequence %', p_key; END IF;
  END LOOP;
  UPDATE public.doc_sequence_counters SET next_value = n + 1 WHERE seq_key = p_key AND period = per;
  INSERT INTO public.doc_number_issues (number, seq_key, target_kind, target_id, issued_by) VALUES (num, p_key, p_target_kind, p_target, public.app_actor());
  UPDATE public.doc_sequences SET last_issued = num, last_issued_at = now() WHERE key = p_key;
  RETURN num;
END $$;

-- Mint the Site ID of a draft from the active global 'site' sequence (module ON; NULL when none is configured, the
-- validator then asks for a typed Site ID exactly as before).
CREATE OR REPLACE FUNCTION numbering_issue_site_code(p_target_kind text, p_target uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k text;
BEGIN
  IF NOT public.numbering_module_enabled() THEN RETURN NULL; END IF;
  SELECT s.key INTO k FROM public.doc_sequences s WHERE s.record_type = 'site' AND s.region_id IS NULL AND s.is_active LIMIT 1;
  IF k IS NULL THEN RETURN NULL; END IF;
  RETURN public.numbering_issue(k, NULL, p_target_kind, p_target);
END $$;

-- 7. admin_save_doc_sequence re-emitted: the kind list widens; the rest is the 0053 body unchanged.
CREATE OR REPLACE FUNCTION admin_save_doc_sequence(p_key text, p_create boolean, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  s public.doc_sequences%ROWTYPE; before jsonb; errs jsonb := '[]'::jsonb; k text; per int; cur int; nv int;
  allowed text[] := CASE WHEN p_create THEN ARRAY['key', 'form_kind', 'record_type', 'region_id', 'region_code', 'pattern', 'reset', 'next_value', 'is_active']
                         ELSE ARRAY['region_code', 'pattern', 'reset', 'next_value', 'is_active'] END;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN p_patch := '{}'::jsonb; END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF NOT (k = ANY (allowed)) THEN errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'This field cannot be set here.'); END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  IF p_create THEN
    IF coalesce(p_key, '') !~ '^[A-Z0-9][A-Z0-9-]{1,40}$' THEN errs := errs || public.reg_err_item('/key', 'invalid', 'Upper-case letters, digits and hyphens.'); END IF;
    IF p_patch ? 'form_kind' AND NOT (p_patch ->> 'form_kind' = ANY (ARRAY['dn', 'rn', 'pac', 'fac', 'snag_list'])) THEN errs := errs || public.reg_err_item('/form_kind', 'not_in_list', 'dn, rn, pac, fac or snag_list.'); END IF;
    IF p_patch ? 'record_type' AND NOT (p_patch ->> 'record_type' = ANY (ARRAY['te_dn', 'cw_dn', 'te_rn', 'cw_rn', 'pl', 'open', 'adj', 'sup_dn', 'site', 'record', 'transmittal'])) THEN errs := errs || public.reg_err_item('/record_type', 'not_in_list', 'A warehouse document type, site, record or transmittal.'); END IF;
    IF p_patch ->> 'form_kind' IS NULL AND p_patch ->> 'record_type' IS NULL THEN errs := errs || public.reg_err_item('/record_type', 'required', 'A sequence numbers a form kind, a document type, or a unified kind (site, record, transmittal).'); END IF;
    IF p_patch ->> 'form_kind' IS NOT NULL AND p_patch ->> 'record_type' IS NOT NULL
       AND (p_patch ->> 'form_kind', p_patch ->> 'record_type') NOT IN (('dn', 'cw_dn'), ('rn', 'cw_rn')) THEN
      errs := errs || public.reg_err_item('/record_type', 'mismatch', 'Only the CW DN and RN forms share their sequence with a warehouse document type.');
    END IF;
    IF p_patch ? 'region_id' AND jsonb_typeof(p_patch -> 'region_id') <> 'null' AND NOT EXISTS (SELECT 1 FROM public.regions r WHERE r.id::text = p_patch ->> 'region_id') THEN
      errs := errs || public.reg_err_item('/region_id', 'unknown_region', 'Unknown region.');
    END IF;
    IF p_patch ->> 'record_type' IN ('pl', 'open', 'adj', 'sup_dn') AND p_patch ->> 'region_id' IS NOT NULL THEN errs := errs || public.reg_err_item('/region_id', 'not_site_scoped', 'PL, OPEN, ADJ and the supplier DN have no site and no region.'); END IF;
    IF p_patch ->> 'record_type' IN ('te_dn', 'cw_dn', 'te_rn', 'cw_rn') AND p_patch ->> 'region_id' IS NULL THEN errs := errs || public.reg_err_item('/region_id', 'required', 'A DN or RN sequence belongs to a region.'); END IF;
    IF EXISTS (SELECT 1 FROM public.doc_sequences x WHERE x.key = p_key) THEN PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A sequence with this key exists already.')); END IF;
  ELSE
    SELECT * INTO s FROM public.doc_sequences WHERE key = p_key FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The sequence does not exist.')); END IF;
    IF p_version IS NOT NULL AND p_version <> s.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := public.doc_sequence_json(p_key);
  END IF;
  IF p_patch ? 'region_code' AND jsonb_typeof(p_patch -> 'region_code') <> 'null' AND p_patch ->> 'region_code' !~ '^[A-Z]{1,6}$' THEN errs := errs || public.reg_err_item('/region_code', 'invalid', '1 to 6 upper-case letters.'); END IF;
  IF p_patch ? 'reset' AND NOT (p_patch ->> 'reset' = ANY (ARRAY['never', 'yearly'])) THEN errs := errs || public.reg_err_item('/reset', 'not_in_list', 'never or yearly.'); END IF;
  IF p_patch ? 'next_value' AND coalesce(p_patch ->> 'next_value', '') !~ '^[0-9]{1,9}$' THEN errs := errs || public.reg_err_item('/next_value', 'invalid', 'A whole number from 1.'); END IF;
  IF p_patch ? 'is_active' AND jsonb_typeof(p_patch -> 'is_active') <> 'boolean' THEN errs := errs || public.reg_err_item('/is_active', 'invalid', 'true or false.'); END IF;
  IF p_create AND NOT (p_patch ? 'pattern') THEN errs := errs || public.reg_err_item('/pattern', 'required', 'The pattern is required.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  errs := public.doc_pattern_errors(coalesce(p_patch ->> 'pattern', s.pattern), coalesce(p_patch ->> 'reset', s.reset, 'yearly'),
    CASE WHEN p_patch ? 'region_code' THEN p_patch ->> 'region_code' ELSE s.region_code END);
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  BEGIN
    IF p_create THEN
      INSERT INTO public.doc_sequences (key, form_kind, record_type, region_id, region_code, pattern, reset, is_active, updated_by)
      VALUES (p_key, p_patch ->> 'form_kind', p_patch ->> 'record_type', (p_patch ->> 'region_id')::int, p_patch ->> 'region_code', p_patch ->> 'pattern',
              coalesce(p_patch ->> 'reset', 'yearly'), coalesce((p_patch ->> 'is_active')::boolean, true), public.app_actor())
      RETURNING * INTO s;
    ELSE
      UPDATE public.doc_sequences SET
        region_code = CASE WHEN p_patch ? 'region_code' THEN p_patch ->> 'region_code' ELSE region_code END,
        pattern = coalesce(p_patch ->> 'pattern', pattern), reset = coalesce(p_patch ->> 'reset', reset),
        is_active = coalesce((p_patch ->> 'is_active')::boolean, is_active),
        version = version + 1, updated_at = now(), updated_by = public.app_actor()
      WHERE key = p_key RETURNING * INTO s;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'Another active sequence already numbers this type in this region.'));
  END;
  IF p_patch ? 'next_value' THEN
    nv := (p_patch ->> 'next_value')::int;
    per := public.doc_period(s.reset, public.doc_today());
    INSERT INTO public.doc_sequence_counters (seq_key, period, next_value) VALUES (s.key, per, 1) ON CONFLICT (seq_key, period) DO NOTHING;
    SELECT c.next_value INTO cur FROM public.doc_sequence_counters c WHERE c.seq_key = s.key AND c.period = per FOR UPDATE;
    IF nv < cur THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/next_value', 'only_up', 'The next number can only go up (it is ' || cur || '): numbers are never reused.')));
    END IF;
    UPDATE public.doc_sequence_counters SET next_value = nv WHERE seq_key = s.key AND period = per;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_create THEN 'doc_sequence_create' ELSE 'doc_sequence_update' END, 'doc_sequence', s.key, before, public.doc_sequence_json(s.key), p_reason);
  RETURN public.doc_sequence_json(s.key);
END $$;

-- 8. site consumption (in-place patches, same owner and rights; the anchor line is unique in each function):
--    with the module ON and no Site ID typed, the door mints one before validating. Module OFF: nothing changes.
DO $$
DECLARE def text; anchor text; patched int := 0;
BEGIN
  def := pg_get_functiondef('public.site_draft_create(jsonb)'::regprocedure);
  IF position('numbering_issue_site_code' IN def) = 0 THEN
    anchor := 'v := public.site_new_clean(p_data, NULL);';
    IF (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 THEN RAISE EXCEPTION 'site_draft_create: anchor not found once'; END IF;
    def := replace(def, anchor,
      E'IF nullif(btrim(coalesce(p_data ->> ''site_code'', '''')), '''') IS NULL THEN\n'
      || E'    p_data := p_data || jsonb_build_object(''site_code'', public.numbering_issue_site_code(''site_draft'', NULL));\n'
      || E'    IF p_data ->> ''site_code'' IS NULL THEN p_data := p_data - ''site_code''; END IF;\n  END IF;\n  ' || anchor);
    EXECUTE def; patched := patched + 1;
  END IF;
  def := pg_get_functiondef('public.site_draft_save(uuid, integer, jsonb)'::regprocedure);
  IF position('numbering_issue_site_code' IN def) = 0 THEN
    anchor := 'v := public.site_new_clean(p_data, d.id);';
    IF (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 THEN RAISE EXCEPTION 'site_draft_save: anchor not found once'; END IF;
    def := replace(def, anchor,
      E'IF nullif(btrim(coalesce(p_data ->> ''site_code'', '''')), '''') IS NULL THEN\n'
      || E'    p_data := p_data || jsonb_build_object(''site_code'', public.numbering_issue_site_code(''site_draft'', d.id));\n'
      || E'    IF p_data ->> ''site_code'' IS NULL THEN p_data := p_data - ''site_code''; END IF;\n  END IF;\n  ' || anchor);
    EXECUTE def; patched := patched + 1;
  END IF;
END $$;

-- 9. grants: the door convention, nothing wider
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['numbering_module_enabled()', 'numbering_module_json()', 'admin_set_numbering_module(boolean,text,integer)',
    'numbering_core(text,integer,bigint,bigint)', 'numbering_json()', 'numbering_issue(text,date,text,uuid)', 'numbering_issue_site_code(text,uuid)',
    'admin_save_doc_sequence(text,boolean,jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION numbering_module_json(), admin_set_numbering_module(boolean,text,integer), numbering_json() TO pmis_app;
  END IF;
END $$;
