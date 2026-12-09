-- 3621_handover_autogen (G-14): automatic handover package generation. Mirror: db/sql/3621_handover_autogen.sql (kept identical to
-- prisma/migrations/3621_handover_autogen/migration.sql). Spec: docs/spec/3620-handover-package.md.
--
-- WHAT. The Library forms engine (0151, 0712) stays the only engine. This adds:
--   1. Setting handover.autogen = {"enabled": false, "since": null, "rules": []}. OFF by default. Each rule = {template_code, on, streams, kinds?}:
--      on = task_close (a task of the template's trigger code reaches approved) or movement_posted (a warehouse movement of the site is posted:
--      kinds issue and receipt by default, so materials issued from the warehouse or received from a supplier direct both count); streams = CW and/or TE.
--      Changed through admin_set_handover_autogen (System Admin or all-regions settings delegate, reason, If-Match, audited). "since" is set when
--      the switch goes on: nothing that closed earlier is generated.
--   2. Columns on library_generated_docs: origin (manual | auto), edit_count, edited_by, edited_at, original_sha256. A manual edit (handover_doc_edit)
--      replaces the served html, keeps the first sha256, and is audited; the automatic run never writes a site/task/type that already has a document
--      (voided ones included), so an edit is never overwritten.
--   3. handover_autogen_candidates / handover_autogen_due / handover_autogen_one / handover_autogen_attach: the runner (the hourly policy tick) lists
--      due items and generates each in its own transaction with the existing numbering, context and guards (open CW snags for the PAC, printable lines
--      for DN/RN, an issued PAC and the DLP for the FAC). A guard that fails is a skip, retried at the next run. Only APPROVED templates generate.
-- No new table, no permission key, no RLS policy, and no new table grant to pmis_definer (every table the functions read or write is already granted to it on main: 0007, 0008, 0026, 0053, 0151). New: EXECUTE on the 8 functions and a column SELECT on the 4 new read-only columns for pmis_app. The generated copy is attributed to the template's approver with origin = auto.
SELECT set_config('app.region_ids', '*', true);

-- 1. Setting
INSERT INTO settings (key, value, description, updated_at)
VALUES ('handover.autogen', '{"enabled": false, "since": null, "rules": []}'::jsonb,
        'Handover package auto-generation (G-14): switch (default OFF) and rules per approved Library form template.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_handover_autogen ON settings;
DROP TRIGGER IF EXISTS b_settings_handover_autogen_update ON settings;
DROP TRIGGER IF EXISTS b_settings_handover_autogen_delete ON settings;
CREATE TRIGGER b_settings_handover_autogen BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'handover.autogen') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_handover_autogen_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'handover.autogen' OR NEW.key = 'handover.autogen') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_handover_autogen_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'handover.autogen') EXECUTE FUNCTION settings_guarded_keys();

-- 2. Columns
ALTER TABLE library_generated_docs
  ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS edit_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS edited_by uuid REFERENCES users (id),
  ADD COLUMN IF NOT EXISTS edited_at timestamptz,
  ADD COLUMN IF NOT EXISTS original_sha256 text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'library_generated_docs_origin_chk') THEN
    ALTER TABLE library_generated_docs ADD CONSTRAINT library_generated_docs_origin_chk CHECK (origin IN ('manual', 'auto'));
  END IF;
END $$;

-- 3. Reading the setting (with the state of each rule)
CREATE OR REPLACE FUNCTION handover_autogen_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT coalesce((SELECT value FROM public.settings WHERE key = 'handover.autogen'), '{"enabled": false, "since": null, "rules": []}'::jsonb));
END $$;

-- The due items: one row per (rule, site) whose approved template has no document yet for the site, task and type. Not limited by guards (those are
-- checked when generating).
CREATE OR REPLACE FUNCTION handover_autogen_candidates() RETURNS TABLE (template_id uuid, site_id uuid, task_id uuid, rule_on text, rule_code text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; since timestamptz; rl jsonb; t public.library_form_templates%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  cfg := public.handover_autogen_cfg();
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN RETURN; END IF;
  BEGIN since := nullif(cfg ->> 'since', '')::timestamptz; EXCEPTION WHEN others THEN since := NULL; END;
  IF since IS NULL THEN RETURN; END IF;
  FOR rl IN SELECT * FROM jsonb_array_elements(coalesce(cfg -> 'rules', '[]'::jsonb)) LOOP
    SELECT * INTO t FROM public.library_form_templates x WHERE x.code = rl ->> 'template_code' AND x.status = 'approved';
    IF NOT FOUND THEN CONTINUE; END IF;
    IF rl ->> 'on' = 'task_close' THEN
      RETURN QUERY
      SELECT t.id, ti.site_id, ti.id, 'task_close'::text, t.code
      FROM public.task_instances ti
      JOIN public.task_definitions td ON td.id = ti.task_def_id
      JOIN public.stage_definitions sd ON sd.id = td.stage_id
      WHERE td.code = t.trigger_task_code AND ti.state::text = 'approved' AND ti.approved_date IS NOT NULL AND ti.approved_date >= since::date
        AND sd.stream_code IN (SELECT jsonb_array_elements_text(coalesce(rl -> 'streams', '[]'::jsonb)))
        AND NOT EXISTS (SELECT 1 FROM public.library_generated_docs g WHERE g.site_id = ti.site_id AND g.task_id = ti.id AND g.doc_type_id = t.doc_type_id);
    ELSIF rl ->> 'on' = 'movement_posted' THEN
      RETURN QUERY
      SELECT DISTINCT t.id, ti.site_id, ti.id, 'movement_posted'::text, t.code
      FROM public.task_instances ti
      JOIN public.task_definitions td ON td.id = ti.task_def_id
      JOIN public.stage_definitions sd ON sd.id = td.stage_id
      WHERE td.code = t.trigger_task_code AND ti.id = public.lib_site_task(ti.site_id, t.trigger_task_code)
        AND sd.stream_code IN (SELECT jsonb_array_elements_text(coalesce(rl -> 'streams', '[]'::jsonb)))
        AND EXISTS (SELECT 1 FROM public.wh_movements m WHERE m.site_id = ti.site_id AND m.status = 'posted' AND m.posted_at >= since
                      AND m.kind IN (SELECT jsonb_array_elements_text(coalesce(rl -> 'kinds', '["issue","receipt"]'::jsonb))))
        AND NOT EXISTS (SELECT 1 FROM public.library_generated_docs g WHERE g.site_id = ti.site_id AND g.task_id = ti.id AND g.doc_type_id = t.doc_type_id);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION handover_autogen_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; cfg jsonb := public.handover_autogen_cfg(); rules jsonb := '[]'::jsonb; rl jsonb; ts text; pend integer; done_n integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'handover.autogen';
  FOR rl IN SELECT * FROM jsonb_array_elements(coalesce(cfg -> 'rules', '[]'::jsonb)) LOOP
    SELECT x.status INTO ts FROM public.library_form_templates x WHERE x.code = rl ->> 'template_code' ORDER BY (x.status = 'approved') DESC, x.version DESC LIMIT 1;
    SELECT count(*)::int INTO pend FROM public.handover_autogen_candidates() c WHERE c.rule_code = rl ->> 'template_code' AND c.rule_on = rl ->> 'on';
    SELECT count(*)::int INTO done_n FROM public.library_generated_docs g JOIN public.library_form_templates x ON x.id = g.template_id
      WHERE x.code = rl ->> 'template_code' AND g.origin = 'auto' AND g.status = 'generated';
    rules := rules || jsonb_build_array(rl || jsonb_build_object('template_status', coalesce(ts, 'missing'), 'pending', pend, 'generated', done_n));
  END LOOP;
  RETURN jsonb_build_object('enabled', coalesce((cfg ->> 'enabled')::boolean, false), 'since', cfg -> 'since', 'rules', rules,
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('handover.autogen'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_handover_autogen(p_enabled boolean, p_rules jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; old jsonb; r jsonb; seen text[] := '{}'; clean jsonb := '[]'::jsonb; since jsonb; st text; k text; i integer := 0;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'Yes or no.'))); END IF;
  IF p_rules IS NULL OR jsonb_typeof(p_rules) <> 'array' OR jsonb_array_length(p_rules) > 20 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rules', 'invalid', 'A list of at most 20 rules.')));
  END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_rules) LOOP
    IF jsonb_typeof(r) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(r) kk WHERE kk NOT IN ('template_code', 'on', 'streams', 'kinds')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rules/' || i, 'invalid', 'A rule has template_code, on, streams and kinds only.')));
    END IF;
    IF coalesce(r ->> 'template_code', '') !~ '^[A-Z0-9][A-Z0-9-]{1,40}$' OR NOT EXISTS (SELECT 1 FROM public.library_form_templates x WHERE x.code = r ->> 'template_code') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rules/' || i || '/template_code', 'invalid', 'Name a form template of the Library.')));
    END IF;
    IF (r ->> 'template_code') = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rules/' || i || '/template_code', 'duplicate', 'One rule per template.')));
    END IF;
    seen := seen || (r ->> 'template_code');
    IF coalesce(r ->> 'on', '') NOT IN ('task_close', 'movement_posted') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rules/' || i || '/on', 'invalid', 'task_close or movement_posted.')));
    END IF;
    IF jsonb_typeof(r -> 'streams') <> 'array' OR jsonb_array_length(r -> 'streams') = 0 OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(r -> 'streams') e WHERE e NOT IN ('CW', 'TE')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rules/' || i || '/streams', 'invalid', 'One or both of CW and TE.')));
    END IF;
    IF r ? 'kinds' AND (jsonb_typeof(r -> 'kinds') <> 'array' OR jsonb_array_length(r -> 'kinds') = 0 OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(r -> 'kinds') e WHERE e NOT IN ('issue', 'receipt', 'return'))) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rules/' || i || '/kinds', 'invalid', 'issue, receipt or return.')));
    END IF;
    clean := clean || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('template_code', r ->> 'template_code', 'on', r ->> 'on', 'streams', r -> 'streams', 'kinds', r -> 'kinds')));
    i := i + 1;
  END LOOP;
  PERFORM 1 FROM public.settings WHERE key = 'handover.autogen' FOR UPDATE;
  cur := public.handover_autogen_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  old := public.handover_autogen_cfg();
  IF (old ->> 'enabled')::boolean = p_enabled AND (old -> 'rules') = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These values are already set.'));
  END IF;
  -- turning it on starts the clock: only closures and postings from now on are generated
  since := CASE WHEN p_enabled AND coalesce((old ->> 'enabled')::boolean, false) IS NOT TRUE THEN to_jsonb(clock_timestamp()) WHEN p_enabled THEN old -> 'since' ELSE old -> 'since' END;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'since', since, 'rules', clean), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'handover.autogen';
  res := public.handover_autogen_json();
  PERFORM public.log_audit_write('handover_autogen_update', 'setting', 'handover.autogen', old, jsonb_build_object('enabled', p_enabled, 'since', since, 'rules', clean), btrim(p_reason));
  RETURN res;
END $$;

-- 4. The generation of one item (the runner calls it in its own transaction). Returns {skipped: reason} or the document to render.
CREATE OR REPLACE FUNCTION handover_autogen_one(p_template uuid, p_site uuid, p_task uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.library_form_templates%ROWTYPE; s public.sites%ROWTYPE; gid uuid := gen_random_uuid(); num text; ctx jsonb; fk text; mv uuid; n integer; pac jsonb; dlp date; gen_by uuid;
BEGIN
  -- grant-gate: signed job context. The handover auto-generation job is the only caller: app_ctx() (signed, set by app_begin) must name job_name handover_autogen.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'handover_autogen' THEN RAISE EXCEPTION '%: runs only as the handover_autogen background job', 'handover_autogen_one' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.library_form_templates WHERE id = p_template AND status = 'approved';
  IF NOT FOUND THEN RETURN jsonb_build_object('skipped', 'template_not_approved'); END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN RETURN jsonb_build_object('skipped', 'site_missing'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.task_instances ti WHERE ti.id = p_task AND ti.site_id = p_site) THEN RETURN jsonb_build_object('skipped', 'task_missing'); END IF;
  IF EXISTS (SELECT 1 FROM public.library_generated_docs g WHERE g.site_id = p_site AND g.task_id = p_task AND g.doc_type_id = t.doc_type_id) THEN
    RETURN jsonb_build_object('skipped', 'already_generated');
  END IF;
  -- the same guards as a manual generation (0712)
  fk := public.lib_cw_form_kind(p_template);
  IF fk IN ('dn', 'rn') THEN
    mv := public.lib_cw_movement_id(p_site, 'cw_' || fk);
    IF mv IS NULL OR jsonb_array_length(public.lib_cw_movement_lines(mv)) = 0 THEN RETURN jsonb_build_object('skipped', 'no_printable_lines'); END IF;
  ELSIF fk = 'pac' THEN
    n := public.lib_cw_open_snags(p_site);
    IF n > 0 THEN RETURN jsonb_build_object('skipped', 'open_snags', 'count', n); END IF;
  ELSIF fk = 'fac' THEN
    pac := public.lib_cw_pac_ref(p_site);
    IF pac IS NULL THEN RETURN jsonb_build_object('skipped', 'no_pac'); END IF;
    dlp := nullif(pac ->> 'dlp_expiry', '')::date;
    IF dlp IS NOT NULL AND dlp > public.doc_today() THEN RETURN jsonb_build_object('skipped', 'dlp_not_ended'); END IF;
  END IF;
  gen_by := t.approved_by;
  IF gen_by IS NULL THEN RETURN jsonb_build_object('skipped', 'no_approver'); END IF;
  num := public.doc_next_number_region((SELECT key FROM public.doc_sequences WHERE form_code = t.code AND is_active),
    (SELECT r.code FROM public.regions r WHERE r.id = s.region_id), NULL, 'library_generated_doc', gid);
  IF num IS NULL THEN RETURN jsonb_build_object('skipped', 'no_sequence'); END IF;
  ctx := public.lib_form_context(p_template, p_site, p_task, num, NULL);
  INSERT INTO public.library_generated_docs (id, template_id, number, site_id, region_id, task_id, doc_type_id, status, remarks, data, generated_by, origin)
  VALUES (gid, t.id, num, p_site, s.region_id, p_task, t.doc_type_id, 'generated', 'Generated automatically (handover package).', ctx, gen_by, 'auto');
  IF fk IN ('dn', 'rn') THEN UPDATE public.wh_movements SET form_id = gid WHERE id = mv; END IF;
  PERFORM public.log_audit_write('handover_autogen_generate', 'library_generated_doc', gid::text, NULL,
    jsonb_build_object('number', num, 'template', t.code, 'template_version', t.version, 'task_id', p_task, 'doc_type_id', t.doc_type_id, 'form_kind', fk, 'movement_id', mv), NULL, p_site, s.region_id);
  RETURN jsonb_build_object('id', gid, 'number', num, 'data', ctx, 'html', t.html, 'bindings', t.bindings);
END $$;

CREATE OR REPLACE FUNCTION handover_autogen_attach(p_id uuid, p_html text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: signed job context. The handover auto-generation job is the only caller: app_ctx() (signed, set by app_begin) must name job_name handover_autogen.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'handover_autogen' THEN RAISE EXCEPTION '%: runs only as the handover_autogen background job', 'handover_autogen_attach' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_html IS NULL OR octet_length(p_html) > 8000000 THEN RAISE EXCEPTION 'handover: the rendered document is too large'; END IF;
  UPDATE public.library_generated_docs SET html = p_html, sha256 = encode(sha256(convert_to(p_html, 'UTF8')), 'hex')
  WHERE id = p_id AND html IS NULL AND origin = 'auto' AND created_txid = txid_current();
  IF NOT FOUND THEN RAISE EXCEPTION 'handover: the file of an automatic document is attached once, in the same transaction' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('id', p_id);
END $$;

-- 5. A manual edit of a generated copy (kept: the automatic run never rewrites it).
CREATE OR REPLACE FUNCTION handover_doc_edit(p_id uuid, p_html text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE g public.library_generated_docs%ROWTYPE; admin boolean; newsha text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_html IS NULL OR octet_length(p_html) < 1 OR octet_length(p_html) > 8000000 THEN
    PERFORM public.lib_err('validation_failed', 'The document is empty or too large.');
  END IF;
  SELECT * INTO g FROM public.library_generated_docs WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.app_region_check(g.region_id) OR g.html IS NULL THEN PERFORM public.lib_err('not_found', 'The document does not exist or is not visible to you.'); END IF;
  IF g.status <> 'generated' THEN PERFORM public.lib_err('invalid_transition', 'A voided document cannot be edited.'); END IF;
  admin := public.app_actor_is_admin('document_types', 'edit'::"PermissionAction") AND public.app_actor_region_filter('document_types', 'edit'::"PermissionAction") IS NULL;
  IF NOT (admin OR public.lib_can_generate(g.task_id)) THEN PERFORM public.lib_err('action_forbidden', 'Only a System Admin, a Document Library delegate or the L1 holder of the task edits this document.'); END IF;
  newsha := encode(sha256(convert_to(p_html, 'UTF8')), 'hex');
  UPDATE public.library_generated_docs SET html = p_html, sha256 = newsha, edit_count = edit_count + 1, edited_by = public.app_actor(), edited_at = clock_timestamp(),
    original_sha256 = coalesce(original_sha256, g.sha256) WHERE id = p_id;
  PERFORM public.log_audit_write('handover_doc_edit', 'library_generated_doc', p_id::text, jsonb_build_object('sha256', g.sha256), jsonb_build_object('sha256', newsha, 'edit_count', g.edit_count + 1), btrim(p_reason), g.site_id, g.region_id);
  RETURN jsonb_build_object('id', p_id, 'number', g.number, 'edit_count', g.edit_count + 1, 'sha256', newsha);
END $$;

-- The package of a site: its generated documents with origin and edit state (read door).
CREATE OR REPLACE FUNCTION handover_package_json(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.sites%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND OR NOT public.app_region_check(s.region_id) THEN PERFORM public.lib_err('not_found', 'The site does not exist or is not visible to you.'); END IF;
  RETURN jsonb_build_object('site_id', s.id, 'site_code', s.site_code, 'items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', g.id, 'number', g.number, 'template_code', x.code, 'name_en', x.name_en, 'name_ar', x.name_ar, 'status', g.status, 'origin', g.origin,
      'edit_count', g.edit_count, 'edited_at', g.edited_at, 'generated_at', g.generated_at, 'has_file', g.html IS NOT NULL) ORDER BY g.generated_at, g.number)
    FROM public.library_generated_docs g JOIN public.library_form_templates x ON x.id = g.template_id WHERE g.site_id = p_site), '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['handover_autogen_cfg()', 'handover_autogen_candidates()', 'handover_autogen_json()', 'admin_set_handover_autogen(boolean, jsonb, text, integer)',
                           'handover_autogen_one(uuid, uuid, uuid)', 'handover_autogen_attach(uuid, text)', 'handover_doc_edit(uuid, text, text)', 'handover_package_json(uuid)'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT (origin, edit_count, edited_by, edited_at) ON library_generated_docs TO pmis_app;
  END IF;
END $$;
