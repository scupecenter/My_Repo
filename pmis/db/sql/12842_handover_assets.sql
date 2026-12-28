-- 12842_handover_assets: AUTO-11 on carrier #4481 (+ AUTO-10 finalize link).
-- om_pm_templates: PM templates by asset_type with CRUD doors and a
-- section on the handover screen. handover_assets_apply(batch) runs
-- synchronously from the finalize transition (PAC/HOTO) and from the
-- manual retry door: it emits the deduped handover_assets Outbox event,
-- upserts one asset_lifecycle row per accepted item (reusing
-- asset_upsert_from_serial when that carrier landed), stamps warranty
-- end from the batch DLP, links the item back, and creates one
-- om_pm_plans row per matching template (first due PAC + interval,
-- dedupe asset+template) when om_pm_plans exists in either known shape;
-- without that table the planned rows are recorded in the result/audit
-- instead of inventing a parallel plan table. Settings
-- om.handover.create_assets / create_pm_plans ship OFF.
-- acceptance_readiness: readiness_handover.acceptance_record_id link to
-- acceptance_tests; when every current approved test of a site passes,
-- one readiness draft opens (deduped site + acceptance set).
-- AUTO-10: the finalize transition also calls warranty_ensure when
-- #4449 landed, stamping the approved as-built id, so finalize and the
-- chain converge on one warranty record.
-- Byte order runs 12842 before 999722 on a fresh install: guarded body,
-- same final doors appended to 999730.
-- Mirror: db/sql/12842_handover_assets.sql (byte-identical).
DO $b12842$ BEGIN
  IF to_regclass('public.handover_batches') IS NULL OR to_regclass('public.handover_batch_items') IS NULL OR to_regclass('public.settings') IS NULL OR to_regclass('public.register_records') IS NULL THEN RETURN; END IF;
  EXECUTE $b12842body$
SELECT set_config('app.region_ids', '*', true);

-- Settings: create_assets / create_pm_plans, OFF by default.
CREATE OR REPLACE FUNCTION public.om_handover_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.handover';
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'dlp_alert_days', coalesce(v -> 'dlp_alert_days', '[60,30,7]'::jsonb),
    'dlp_months', coalesce((v ->> 'dlp_months')::int, 12),
    'readiness_threshold', coalesce((v ->> 'readiness_threshold')::int, 80),
    'hypercare_days', coalesce((v ->> 'hypercare_days')::int, 30),
    'require_go_no_go', coalesce((v ->> 'require_go_no_go')::boolean, true),
    'require_dossier', coalesce((v ->> 'require_dossier')::boolean, true),
    'create_assets', coalesce((v ->> 'create_assets')::boolean, false),
    'create_pm_plans', coalesce((v ->> 'create_pm_plans')::boolean, false),
    'version', coalesce((v ->> 'version')::int, 0));
END $$;

-- Admin save replacement: same door, two more boolean keys.
CREATE OR REPLACE FUNCTION public.admin_save_om_handover(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; d jsonb; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'om handover: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'om.handover' FOR UPDATE;
  cur := public.om_handover_cfg();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'dlp_alert_days', 'dlp_months', 'hypercare_days', 'readiness_threshold', 'require_go_no_go', 'require_dossier', 'create_assets', 'create_pm_plans') THEN
      errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'require_go_no_go') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/require_go_no_go', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'require_dossier') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/require_dossier', 'required', 'true or false.'); END IF;
  IF p_config ? 'create_assets' AND jsonb_typeof(p_config -> 'create_assets') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/create_assets', 'invalid', 'true or false.');
  END IF;
  IF p_config ? 'create_pm_plans' AND jsonb_typeof(p_config -> 'create_pm_plans') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/create_pm_plans', 'invalid', 'true or false.');
  END IF;
  IF coalesce((p_config ->> 'dlp_months')::int, -1) NOT BETWEEN 1 AND 120 THEN
    errs := errs || public.reg_err_item('/dlp_months', 'invalid', '1 to 120 months.');
  END IF;
  IF coalesce((p_config ->> 'readiness_threshold')::int, -1) NOT BETWEEN 0 AND 100 THEN
    errs := errs || public.reg_err_item('/readiness_threshold', 'invalid', '0 to 100.');
  END IF;
  IF coalesce((p_config ->> 'hypercare_days')::int, -1) NOT BETWEEN 0 AND 365 THEN
    errs := errs || public.reg_err_item('/hypercare_days', 'invalid', '0 to 365 days.');
  END IF;
  IF jsonb_typeof(p_config -> 'dlp_alert_days') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_config -> 'dlp_alert_days') NOT BETWEEN 1 AND 10 THEN
    errs := errs || public.reg_err_item('/dlp_alert_days', 'invalid', 'A list of alert days, e.g. [60,30,7].');
  ELSE
    FOR d IN SELECT * FROM jsonb_array_elements(p_config -> 'dlp_alert_days') LOOP
      IF jsonb_typeof(d) <> 'number' OR (d #>> '{}')::int NOT BETWEEN 1 AND 365 THEN
        errs := errs || public.reg_err_item('/dlp_alert_days', 'invalid', 'Each alert day is 1 to 365.');
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('om.handover', jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled',
          'dlp_alert_days', p_config -> 'dlp_alert_days', 'dlp_months', p_config -> 'dlp_months',
          'hypercare_days', p_config -> 'hypercare_days', 'readiness_threshold', p_config -> 'readiness_threshold',
          'require_go_no_go', p_config -> 'require_go_no_go', 'require_dossier', p_config -> 'require_dossier',
          'create_assets', coalesce(p_config -> 'create_assets', 'false'::jsonb),
          'create_pm_plans', coalesce(p_config -> 'create_pm_plans', 'false'::jsonb)),
          'O&M PAC/DLP/FAC handover (999722): switch (off by default), DLP alert days, hypercare days, Go/No-Go and dossier gates. Changed only through admin_save_om_handover.',
          public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.om_handover_json();
  PERFORM public.log_audit_write('om_handover_settings_update', 'setting', 'om.handover', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- ---------------------------------------------------------- PM templates
CREATE TABLE IF NOT EXISTS public.om_pm_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_type text NOT NULL CHECK (char_length(btrim(asset_type)) BETWEEN 1 AND 120),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 200),
  interval_days int NOT NULL CHECK (interval_days BETWEEN 1 AND 3650),
  priority text NOT NULL DEFAULT 'P3' CHECK (priority IN ('P1', 'P2', 'P3', 'P4')),
  skills text[] NOT NULL DEFAULT '{}',
  checklist jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(checklist) = 'array'),
  active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS om_pm_templates_type_idx
  ON public.om_pm_templates (asset_type) WHERE active;
ALTER TABLE public.om_pm_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_pm_templates FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                  AND tablename = 'om_pm_templates' AND policyname = 'om_pm_templates_door') THEN
    CREATE POLICY om_pm_templates_door ON public.om_pm_templates
      FOR ALL USING (public.app_actor() IS NOT NULL OR coalesce(public.app_ctx_get('job_name'), '') <> '')
      WITH CHECK (public.app_actor() IS NOT NULL OR coalesce(public.app_ctx_get('job_name'), '') <> '');
  END IF;
END $$;
REVOKE ALL ON public.om_pm_templates FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.om_pm_template_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_pm_templates%ROWTYPE; cfg jsonb := public.om_handover_require_enabled();
BEGIN
  IF NOT public.app_actor_is_system_admin()
     AND NOT public.app_has_permission(public.app_actor(), 'readiness', 'edit'::"PermissionAction") THEN
    RAISE EXCEPTION 'om pm templates: readiness edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF nullif(p ->> 'id', '') IS NOT NULL THEN
    UPDATE public.om_pm_templates SET
      asset_type = btrim(p ->> 'asset_type'), title = btrim(p ->> 'title'),
      interval_days = (p ->> 'interval_days')::int,
      priority = coalesce(nullif(p ->> 'priority', ''), 'P3'),
      skills = coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p -> 'skills', '[]'::jsonb))), '{}'),
      checklist = coalesce(p -> 'checklist', '[]'::jsonb),
      active = coalesce((p ->> 'active')::boolean, true),
      version = version + 1, updated_by = public.app_actor(), updated_at = now()
     WHERE id = (p ->> 'id')::uuid RETURNING * INTO r;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    INSERT INTO public.om_pm_templates
      (asset_type, title, interval_days, priority, skills, checklist, active, created_by, updated_by)
    VALUES (btrim(p ->> 'asset_type'), btrim(p ->> 'title'),
      (p ->> 'interval_days')::int, coalesce(nullif(p ->> 'priority', ''), 'P3'),
      coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p -> 'skills', '[]'::jsonb))), '{}'),
      coalesce(p -> 'checklist', '[]'::jsonb),
      coalesce((p ->> 'active')::boolean, true), public.app_actor(), public.app_actor())
    RETURNING * INTO r;
  END IF;
  RETURN to_jsonb(r) || jsonb_build_object('can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_pm_template_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(t) ORDER BY t.asset_type, t.title)
      FROM public.om_pm_templates t), '[]'::jsonb), 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_pm_template_delete(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_handover_require_enabled();
BEGIN
  IF NOT public.app_actor_is_system_admin()
     AND NOT public.app_has_permission(public.app_actor(), 'readiness', 'edit'::"PermissionAction") THEN
    RAISE EXCEPTION 'om pm templates: readiness edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.om_pm_templates
     SET active = false, version = version + 1,
         updated_by = public.app_actor(), updated_at = now()
   WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', p_id, 'active', false, 'can_execute', false);
END $$;

-- ---------------------------------------------------------- handover assets
-- Dynamic PM-plan insert: om_pm_plans has two known shapes (#4463
-- name_en/active, #4538 title_en/status/asset_id). Column presence is
-- read with the relkind guard; no parallel plan table is invented.
CREATE OR REPLACE FUNCTION public.handover_pm_plan_ensure(
  p_batch public.handover_batches, p_asset uuid, p_asset_type text,
  p_template public.om_pm_templates) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cols text[]; code text; due timestamptz; sql text; vals text; n int;
BEGIN
  IF to_regclass('public.om_pm_plans') IS NULL THEN RETURN 'pm_plans_absent'; END IF;
  SELECT array_agg(c.column_name) INTO cols
    FROM information_schema.columns c
    JOIN pg_class pc ON pc.relname = c.table_name
    JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
   WHERE c.table_schema = 'public' AND c.table_name = 'om_pm_plans'
     AND pc.relkind IN ('r', 'p');
  code := left('ho-' || substr(md5(p_asset::text || ':' || p_template.id::text), 1, 24), 60);
  due := coalesce(p_batch.pac_date, p_batch.hoto_date, public.cal_today())
         + make_interval(days => p_template.interval_days);
  EXECUTE 'SELECT count(*) FROM public.om_pm_plans WHERE code = $1' INTO n USING code;
  IF n > 0 THEN RETURN 'existing'; END IF;
  sql := 'INSERT INTO public.om_pm_plans (code'; vals := 'VALUES ($1';
  IF 'region_id' = ANY (cols) THEN sql := sql || ', region_id'; vals := vals || ', $2'; END IF;
  IF 'project_id' = ANY (cols) THEN sql := sql || ', project_id'; vals := vals || ', $3'; END IF;
  IF 'site_id' = ANY (cols) THEN sql := sql || ', site_id'; vals := vals || ', $4'; END IF;
  IF 'asset_id' = ANY (cols) THEN sql := sql || ', asset_id'; vals := vals || ', $5'; END IF;
  IF 'asset_class' = ANY (cols) THEN sql := sql || ', asset_class'; vals := vals || ', $6'; END IF;
  IF 'name_en' = ANY (cols) THEN sql := sql || ', name_en'; vals := vals || ', $7'; END IF;
  IF 'title_en' = ANY (cols) THEN sql := sql || ', title_en'; vals := vals || ', $7'; END IF;
  IF 'job_title' = ANY (cols) THEN sql := sql || ', job_title'; vals := vals || ', $7'; END IF;
  IF 'priority' = ANY (cols) THEN sql := sql || ', priority'; vals := vals || ', $8'; END IF;
  IF 'interval_days' = ANY (cols) THEN sql := sql || ', interval_days'; vals := vals || ', $9'; END IF;
  IF 'first_due_at' = ANY (cols) THEN sql := sql || ', first_due_at'; vals := vals || ', $10'; END IF;
  IF 'next_due_at' = ANY (cols) THEN
    sql := sql || ', next_due_at';
    vals := vals || CASE WHEN EXISTS (
      SELECT 1 FROM information_schema.columns c
       JOIN pg_class pc ON pc.relname = c.table_name
       JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
      WHERE c.table_schema = 'public' AND c.table_name = 'om_pm_plans'
        AND c.column_name = 'next_due_at' AND c.data_type = 'date'
        AND pc.relkind IN ('r', 'p')) THEN ', $10::date' ELSE ', $10' END;
  END IF;
  IF 'required_skills' = ANY (cols) THEN sql := sql || ', required_skills'; vals := vals || ', $11'; END IF;
  IF 'active' = ANY (cols) THEN sql := sql || ', active'; vals := vals || ', true'; END IF;
  IF 'status' = ANY (cols) THEN sql := sql || ', status'; vals := vals || ', ''active'''; END IF;
  IF 'is_template' = ANY (cols) THEN sql := sql || ', is_template'; vals := vals || ', false'; END IF;
  IF 'created_by' = ANY (cols) THEN sql := sql || ', created_by'; vals := vals || ', $12'; END IF;
  IF 'updated_by' = ANY (cols) THEN sql := vals || ''; sql := sql || ', updated_by'; vals := vals || ', $12'; END IF;
  EXECUTE sql || ') ' || vals || ')'
    USING code, p_batch.region_id, p_batch.project_id, p_batch.site_id, p_asset,
          p_asset_type, p_template.title, p_template.priority,
          p_template.interval_days, due, p_template.skills, public.app_actor();
  RETURN 'created';
END $$;

CREATE OR REPLACE FUNCTION public.handover_assets_apply(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_handover_cfg();
  b public.handover_batches%ROWTYPE;
  i public.handover_batch_items%ROWTYPE;
  t public.om_pm_templates%ROWTYPE;
  asset uuid; serial uuid; code text; who uuid; subj jsonb; dedupe text;
  assets int := 0; plans int := 0; planned int := 0; skipped int := 0;
  asset_type text; plan_state text; cols text[];
BEGIN
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('applied', false, 'skipped', 'handover_off',
      'can_execute', false);
  END IF;
  IF b.status NOT IN ('DECIDED', 'CLOSED') OR b.trigger_type NOT IN ('PAC', 'HOTO') THEN
    RETURN jsonb_build_object('applied', false, 'skipped', 'not_finalized_pac_hoto',
      'can_execute', false);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('handover-assets:' || b.id::text));
  dedupe := 'om_handover:handover_assets:' || b.id::text;
  subj := jsonb_build_object('batch_id', b.id, 'project_id', b.project_id,
    'site_id', b.site_id, 'trigger_type', b.trigger_type,
    'pac_date', b.pac_date, 'dlp_end', b.dlp_end,
    'occurrence_key', dedupe, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (dedupe, 'om_handover', 'handover_assets', subj,
          public.automation_event_subject_key(subj, dedupe))
  ON CONFLICT (dedupe_key) DO NOTHING;
  IF NOT coalesce((cfg ->> 'create_assets')::boolean, false) THEN
    RETURN jsonb_build_object('applied', false, 'skipped', 'create_assets_off',
      'event', 'handover_assets', 'can_execute', false);
  END IF;
  IF to_regclass('public.asset_lifecycle') IS NULL THEN
    RETURN jsonb_build_object('applied', false, 'skipped', 'asset_table_absent',
      'can_execute', false);
  END IF;
  SELECT array_agg(c.column_name) INTO cols
    FROM information_schema.columns c
    JOIN pg_class pc ON pc.relname = c.table_name
    JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
   WHERE c.table_schema = 'public' AND c.table_name = 'asset_lifecycle'
     AND pc.relkind IN ('r', 'p');
  who := public.app_actor();
  IF who IS NULL THEN
    SELECT id INTO who FROM public.users ORDER BY created_at LIMIT 1;
  END IF;
  FOR i IN SELECT * FROM public.handover_batch_items
            WHERE batch_id = b.id AND decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')
            ORDER BY created_at, id LOOP
    IF i.entity_type = 'SITE' AND i.asset_lifecycle_id IS NULL
       AND i.spare_ref IS NULL THEN
      skipped := skipped + 1; CONTINUE;
    END IF;
    asset := i.asset_lifecycle_id;
    asset_type := coalesce(nullif(i.entity_type, ''), 'ASSET');
    IF asset IS NULL AND i.spare_ref IS NOT NULL
       AND to_regclass('public.warehouse_serials') IS NOT NULL
       AND to_regprocedure('public.asset_upsert_from_serial(uuid,uuid,text,text,jsonb)') IS NOT NULL THEN
      SELECT id INTO serial FROM public.warehouse_serials
       WHERE serial_no = i.spare_ref ORDER BY created_at LIMIT 1;
      IF serial IS NOT NULL THEN
        EXECUTE 'SELECT public.asset_upsert_from_serial($1, $2, ''handover'', ''in_service'', $3)'
          INTO asset USING serial, coalesce(i.site_id, b.site_id),
            jsonb_build_object('installed_date', coalesce(b.pac_date, b.hoto_date),
              'warranty_start', coalesce(b.pac_date, b.hoto_date),
              'warranty_end', b.dlp_end, 'custody', 'om');
      END IF;
    END IF;
    IF asset IS NULL THEN
      code := left('HO-' || upper(substr(md5(b.id::text || ':' || i.id::text), 1, 24)), 64);
      INSERT INTO public.asset_lifecycle
        (code, asset_ref, site_ref, asset_kind, title_en, installed_date,
         warranty_start, warranty_end, status, created_by, updated_by)
      VALUES (code, coalesce(i.spare_ref, i.entity_ref, i.entity_id, code),
        (SELECT site_code FROM public.sites WHERE id = coalesce(i.site_id, b.site_id)),
        asset_type, coalesce(i.name, i.entity_ref, 'Handover asset'),
        coalesce(b.pac_date, b.hoto_date), coalesce(b.pac_date, b.hoto_date),
        b.dlp_end, 'in_service', who, who)
      ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE
         SET status = 'in_service', warranty_end = coalesce(EXCLUDED.warranty_end, public.asset_lifecycle.warranty_end),
             updated_at = now()
      RETURNING id INTO asset;
    ELSE
      UPDATE public.asset_lifecycle
         SET status = CASE WHEN status IN ('retired', 'disposed') THEN status ELSE 'in_service' END,
             installed_date = coalesce(installed_date, b.pac_date, b.hoto_date),
             warranty_start = coalesce(warranty_start, b.pac_date, b.hoto_date),
             warranty_end = coalesce(warranty_end, b.dlp_end),
             updated_at = now()
       WHERE id = asset;
    END IF;
    IF 'site_id' = ANY (cols) THEN
      EXECUTE 'UPDATE public.asset_lifecycle SET site_id = coalesce(site_id, $2) WHERE id = $1'
        USING asset, coalesce(i.site_id, b.site_id);
    END IF;
    IF 'project_id' = ANY (cols) THEN
      EXECUTE 'UPDATE public.asset_lifecycle SET project_id = coalesce(project_id, $2) WHERE id = $1'
        USING asset, b.project_id;
    END IF;
    IF 'custom' = ANY (cols) THEN
      EXECUTE 'UPDATE public.asset_lifecycle SET custom = coalesce(custom, ''{}''::jsonb) || $2 WHERE id = $1'
        USING asset, jsonb_build_object('handover_batch_id', b.id::text,
          'handover_item_id', i.id::text, 'source', 'handover_assets');
    END IF;
    UPDATE public.handover_batch_items
       SET asset_lifecycle_id = asset, updated_at = now() WHERE id = i.id;
    assets := assets + 1;
    IF coalesce((cfg ->> 'create_pm_plans')::boolean, false) THEN
      FOR t IN SELECT * FROM public.om_pm_templates
                WHERE active AND asset_type IN (asset_type, i.entity_type, i.item_type, '*')
                ORDER BY asset_type, title LOOP
        plan_state := public.handover_pm_plan_ensure(b, asset, asset_type, t);
        IF plan_state = 'created' THEN plans := plans + 1;
        ELSIF plan_state = 'pm_plans_absent' THEN planned := planned + 1;
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('handover_assets_applied', 'handover_batch', b.id::text,
    jsonb_build_object('assets', assets, 'pm_plans', plans,
      'pm_plans_pending_table', planned, 'skipped_site_items', skipped,
      'can_execute', false),
    'AUTO-11 (12842): handover assets applied for finalized batch.');
  RETURN jsonb_build_object('applied', true, 'assets', assets,
    'pm_plans', plans, 'pm_plans_pending_table', planned,
    'skipped_site_items', skipped, 'event', 'handover_assets',
    'can_execute', false);
END $$;

-- Finalize transition: assets + AUTO-10 warranty link, same transaction.
CREATE OR REPLACE FUNCTION public.handover_assets_finalize_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE as_built uuid; cfg jsonb := public.om_handover_cfg();
BEGIN
  IF OLD.status = 'OPEN' AND NEW.status IN ('DECIDED', 'CLOSED')
     AND NEW.trigger_type IN ('PAC', 'HOTO') THEN
    IF to_regprocedure('public.warranty_ensure(jsonb)') IS NOT NULL
       AND NEW.trigger_type = 'PAC' THEN
      SELECT r.entity_id INTO as_built FROM public.register_records r
       WHERE r.register_key = 'as_built' AND r.site_id = NEW.site_id
         AND r.is_current AND r.state = 'approved'
       ORDER BY r.approved_at DESC NULLS LAST, r.created_at LIMIT 1;
      EXECUTE 'SELECT public.warranty_ensure($1)' USING jsonb_build_object(
        'site_id', NEW.site_id, 'region_id', NEW.region_id,
        'warranty_kind', 'SiteDlp', 'handover_batch_id', NEW.id::text,
        'as_built_record_id', as_built::text,
        'readiness_record_id', NEW.readiness_record_id::text,
        'start_basis', 'PAC', 'start_date', NEW.pac_date::text,
        'months', NEW.dlp_months, 'end_date', NEW.dlp_end::text,
        'claim_status', 'None', 'state', 'approved',
        'source', 'handover_finalize');
      UPDATE public.handover_batch_items i SET dlp_entity_id = r.entity_id,
             updated_at = now()
        FROM public.register_records r
       WHERE i.batch_id = NEW.id AND i.decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')
         AND r.register_key = 'warranty_dlp' AND r.is_current
         AND r.data ->> 'handover_batch_id' = NEW.id::text;
    END IF;
    IF coalesce((cfg ->> 'create_assets')::boolean, false) THEN
      PERFORM public.handover_assets_apply(NEW.id);
    END IF;
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'handover_assets_finalize_trg' AND NOT tgisinternal) THEN
    CREATE TRIGGER handover_assets_finalize_trg
      AFTER UPDATE OF status ON public.handover_batches
      FOR EACH ROW EXECUTE FUNCTION public.handover_assets_finalize_trg();
  END IF;
END $$;

-- ---------------------------------------------- acceptance -> readiness
DO $$ DECLARE sec text; ord int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = 'readiness_handover')
     AND EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = 'acceptance_tests')
     AND NOT EXISTS (SELECT 1 FROM public.register_fields
                      WHERE register_key = 'readiness_handover' AND code = 'acceptance_record_id') THEN
    SELECT section, coalesce(max(sort_order), 0) + 5 INTO sec, ord
      FROM public.register_fields WHERE register_key = 'readiness_handover'
     GROUP BY section ORDER BY max(sort_order) DESC LIMIT 1;
    INSERT INTO public.register_fields
      (register_key, code, label_en, label_ar, field_type, required, is_actual,
       derived, options, in_list, section, sort_order, list_catalogue)
    VALUES ('readiness_handover', 'acceptance_record_id', 'Acceptance test',
      'اختبار القبول', 'text', false, false, false, NULL, true,
      coalesce(sec, 'Links'), coalesce(ord, 900), NULL)
    ON CONFLICT DO NOTHING;
  END IF;
END $$;
DO $$ BEGIN
  IF to_regclass('public.register_links') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.register_fields
                  WHERE register_key = 'readiness_handover' AND code = 'acceptance_record_id') THEN
    INSERT INTO public.register_links
      (register_key, field_code, target_register, target_record_type, same_site,
       label_fields, enforce, sort_order)
    VALUES ('readiness_handover', 'acceptance_record_id', 'acceptance_tests',
      NULL, true, ARRAY['test_no']::text[], false, 1313)
    ON CONFLICT DO NOTHING;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.acceptance_readiness_apply(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_handover_cfg();
  total int; passed int; failed int; ids text; latest uuid; region int;
  d public.register_definitions%ROWTYPE; eid uuid; rid uuid; who uuid; marker text;
BEGIN
  IF p_site IS NULL OR NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('opened', false, 'skipped', 'handover_off_or_no_site',
      'can_execute', false);
  END IF;
  SELECT count(*), count(*) FILTER (WHERE lower(coalesce(data ->> 'result', '')) = 'pass'),
         count(*) FILTER (WHERE lower(coalesce(data ->> 'result', '')) IN ('fail', 'retest')),
         string_agg(entity_id::text, ',' ORDER BY entity_id::text)
    INTO total, passed, failed, ids
    FROM public.register_records
   WHERE register_key = 'acceptance_tests' AND site_id = p_site
     AND is_current AND state = 'approved';
  IF total = 0 OR passed <> total OR failed > 0 THEN
    RETURN jsonb_build_object('opened', false, 'tests', total, 'passed', passed,
      'can_execute', false);
  END IF;
  marker := 'acceptance:' || p_site::text || ':' || md5(ids);
  SELECT entity_id INTO eid FROM public.register_records
   WHERE register_key = 'readiness_handover' AND state <> 'voided'
     AND custom -> 'acceptance_readiness' ->> 'dedupe' = marker
   ORDER BY version_no DESC LIMIT 1;
  IF eid IS NOT NULL THEN
    RETURN jsonb_build_object('opened', false, 'existing', eid, 'can_execute', false);
  END IF;
  SELECT entity_id, region_id INTO latest, region FROM public.register_records
   WHERE register_key = 'acceptance_tests' AND site_id = p_site
     AND is_current AND state = 'approved'
   ORDER BY approved_at DESC NULLS LAST, created_at DESC LIMIT 1;
  SELECT * INTO d FROM public.register_definitions
   WHERE register_key = 'readiness_handover' AND is_active AND enabled;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('opened', false, 'skipped', 'register_unavailable',
      'can_execute', false);
  END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  eid := gen_random_uuid();
  INSERT INTO public.register_records
    (entity_id, register_key, site_id, region_id, is_global, is_current, state,
     levels_required, data, custom, created_by, level_opened_at, source)
  VALUES (eid, 'readiness_handover', p_site, region, false, false, 'entry',
     d.approval_levels,
     jsonb_build_object('acceptance_record_id', latest::text,
       'remark', 'Opened when all approved acceptance tests passed (AUTO-11).'),
     jsonb_build_object('acceptance_readiness', jsonb_build_object(
       'dedupe', marker, 'acceptance_entity_ids', ids, 'generated_at', now())),
     who, now(), 'automation')
  RETURNING id INTO rid;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, ''entry'', false, false)'
      USING rid, who;
  END IF;
  RETURN jsonb_build_object('opened', true, 'readiness_entity_id', eid,
    'tests', total, 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.acceptance_readiness_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.register_key = 'acceptance_tests' AND NEW.state = 'approved'
     AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'approved'
          OR OLD.data ->> 'result' IS DISTINCT FROM NEW.data ->> 'result') THEN
    PERFORM public.acceptance_readiness_apply(NEW.site_id);
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.register_records') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger
                      WHERE tgname = 'acceptance_readiness_trg' AND NOT tgisinternal) THEN
    CREATE TRIGGER acceptance_readiness_trg
      AFTER INSERT OR UPDATE OF state, data ON public.register_records
      FOR EACH ROW EXECUTE FUNCTION public.acceptance_readiness_trg();
  END IF;
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_handover_cfg()',
      'admin_save_om_handover(jsonb,text,integer)',
      'om_pm_template_save(jsonb)', 'om_pm_template_list()',
      'om_pm_template_delete(uuid)', 'handover_assets_apply(uuid)',
      'acceptance_readiness_apply(uuid)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['handover_pm_plan_ensure(public.handover_batches,uuid,text,public.om_pm_templates)',
      'handover_assets_finalize_trg()', 'acceptance_readiness_trg()'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.om_pm_templates TO sham_definer';
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                    AND tablename = 'om_pm_templates'
                    AND policyname = 'om_pm_templates_door_sham') THEN
      EXECUTE 'CREATE POLICY om_pm_templates_door_sham ON public.om_pm_templates FOR ALL TO sham_definer USING (true) WITH CHECK (true)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON public.om_pm_templates TO sham_app';
  END IF;
END $$;

$b12842body$;
END $b12842$;
