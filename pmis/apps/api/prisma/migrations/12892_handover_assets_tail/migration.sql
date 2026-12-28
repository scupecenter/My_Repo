-- 12892_handover_assets_tail: AUTO-11/REL-11/12/23 tail closure on carrier #4481.
-- Byte order runs 12892 before the O&M carriers on a fresh install: the
-- whole body is one guarded EXECUTE, a no-op until the carrier tables
-- exist (the carrier source migration carries the same final doors
-- appended). Mirror: db/sql/12892_handover_assets_tail.sql (byte-identical).
DO $t12892$ BEGIN
  IF to_regclass('public.handover_batches') IS NULL OR to_regclass('public.handover_batch_items') IS NULL OR to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  EXECUTE $t12892body$
SELECT set_config('app.region_ids', '*', true);

-- AUTO-11 asset_type from the item type; acceptance draft current.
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
    -- AUTO-11: the asset type is the item's own type (item_type, e.g.
    -- the equipment class), not the generic entity category; templates
    -- match on it first, then the category, then '*'.
    asset_type := coalesce(nullif(btrim(i.item_type), ''),
                           nullif(i.entity_type, ''), 'ASSET');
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
                WHERE active AND asset_type IN (asset_type, i.item_type, i.entity_type, '*')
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
  -- AUTO-11: a new entity's first version is current by construction;
  -- it must not depend on a workflow backstop promoting it later.
  VALUES (eid, 'readiness_handover', p_site, region, false, true, 'entry',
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

-- REL-11/12: this carrier's keys keep their O&M tab screens in either
-- merge order; om.sla_policies is the one SLA source, om.handover the
-- one DLP/hypercare source.
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  UPDATE public.settings_registry r
     SET screen = '/admin/settings/om/' || m.section, group_name = 'om',
         editor = coalesce(r.editor, '{}'::jsonb)
           || jsonb_build_object('control', 'om', 'section', 'om/' || m.section),
         updated_at = now()
    FROM (VALUES
      ('om.handover','handover-dlp'), ('om.readiness','operations-sla'),
      ('om.sla_policies','operations-sla')
    ) AS m(key, section)
   WHERE r.key = m.key;
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['handover_assets_apply(uuid)',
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
END $$;

$t12892body$;
END $t12892$;
