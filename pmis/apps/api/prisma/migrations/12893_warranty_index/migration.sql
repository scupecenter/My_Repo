-- 12893_warranty_index: AUTO-10 tail closure on carrier #4449 (index retry).
-- Byte order runs 12893 before the O&M carriers on a fresh install: the
-- whole body is one guarded EXECUTE, a no-op until the carrier tables
-- exist (the carrier source migration carries the same final doors
-- appended). Mirror: db/sql/12893_warranty_index.sql (byte-identical).
DO $t12893$ BEGIN
  IF to_regclass('public.register_records') IS NULL OR to_regclass('public.register_definitions') IS NULL THEN RETURN; END IF;
  EXECUTE $t12893body$
SELECT set_config('app.region_ids', '*', true);

-- AUTO-10: the one-SiteDlp-per-site unique index is retried by the
-- warranty door itself. 12841 created it only when no duplicates
-- existed at migration time; after an admin dedupes, the next
-- warranty_ensure call creates it -- no second migration, no manual
-- DDL. While duplicates remain it reports and changes nothing; user
-- data is never voided automatically.
CREATE OR REPLACE FUNCTION public.warranty_dlp_index_ensure() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE dup int;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relname = 'warranty_dlp_site_kind_uq'
                AND c.relkind = 'i') THEN
    RETURN jsonb_build_object('index', 'present', 'can_execute', false);
  END IF;
  SELECT count(*) INTO dup FROM (
    SELECT site_id FROM public.register_records
     WHERE register_key = 'warranty_dlp' AND is_current AND state <> 'voided'
       AND site_id IS NOT NULL
       AND coalesce(data ->> 'warranty_kind', 'SiteDlp') = 'SiteDlp'
     GROUP BY site_id HAVING count(*) > 1) x;
  IF dup > 0 THEN
    RETURN jsonb_build_object('index', 'skipped_duplicates',
      'duplicate_sites', dup, 'can_execute', false);
  END IF;
  CREATE UNIQUE INDEX IF NOT EXISTS warranty_dlp_site_kind_uq
    ON public.register_records (site_id, coalesce(data ->> 'warranty_kind', 'SiteDlp'))
    WHERE register_key = 'warranty_dlp' AND is_current AND state <> 'voided'
      AND site_id IS NOT NULL
      AND coalesce(data ->> 'warranty_kind', 'SiteDlp') = 'SiteDlp';
  RETURN jsonb_build_object('index', 'created', 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.warranty_ensure(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d public.register_definitions%ROWTYPE;
  kind text := coalesce(nullif(btrim(p ->> 'warranty_kind'), ''), 'SiteDlp');
  site uuid := nullif(p ->> 'site_id', '')::uuid;
  r public.register_records%ROWTYPE;
  eid uuid; rid uuid; who uuid; created boolean := false;
  months int := least(greatest(coalesce((p ->> 'months')::int, 12), 1), 240);
  start_d date := coalesce(nullif(p ->> 'start_date', '')::date, public.cal_today());
BEGIN
  -- grant-gate: internal door; granted to the app role only so the
  -- finalize trigger and chain handlers (definer) and an admin retry can
  -- call it; it creates no record outside warranty_dlp.
  SELECT * INTO d FROM public.register_definitions
   WHERE register_key = 'warranty_dlp' AND is_active AND enabled;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('entity_id', NULL, 'created', false,
      'reason', 'register_unavailable', 'can_execute', false);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(
    'warranty-ensure:' || coalesce(site::text, 'global') || ':' || kind));
  SELECT * INTO r FROM public.register_records x
   WHERE x.register_key = 'warranty_dlp' AND x.state <> 'voided' AND x.is_current
     AND coalesce(x.data ->> 'warranty_kind', 'SiteDlp') = kind
     AND ((nullif(p ->> 'handover_batch_id', '') IS NOT NULL
           AND x.data ->> 'handover_batch_id' = p ->> 'handover_batch_id')
       OR (nullif(p ->> 'as_built_record_id', '') IS NOT NULL
           AND x.data ->> 'as_built_record_id' = p ->> 'as_built_record_id')
       OR (site IS NOT NULL AND x.site_id = site))
   ORDER BY (nullif(p ->> 'handover_batch_id', '') IS NOT NULL
             AND x.data ->> 'handover_batch_id' = p ->> 'handover_batch_id') DESC,
            (nullif(p ->> 'as_built_record_id', '') IS NOT NULL
             AND x.data ->> 'as_built_record_id' = p ->> 'as_built_record_id') DESC,
            x.created_at, x.entity_id
   LIMIT 1 FOR UPDATE;
  IF r.id IS NOT NULL THEN
    UPDATE public.register_records
       SET data = coalesce(data, '{}'::jsonb)
             || jsonb_build_object('warranty_kind', kind)
             || CASE WHEN coalesce(data ->> 'handover_batch_id', '') = ''
                          AND nullif(p ->> 'handover_batch_id', '') IS NOT NULL
                     THEN jsonb_build_object('handover_batch_id', p ->> 'handover_batch_id')
                     ELSE '{}'::jsonb END
             || CASE WHEN coalesce(data ->> 'as_built_record_id', '') = ''
                          AND nullif(p ->> 'as_built_record_id', '') IS NOT NULL
                     THEN jsonb_build_object('as_built_record_id', p ->> 'as_built_record_id')
                     ELSE '{}'::jsonb END
             || CASE WHEN coalesce(data ->> 'readiness_record_id', '') = ''
                          AND nullif(p ->> 'readiness_record_id', '') IS NOT NULL
                     THEN jsonb_build_object('readiness_record_id', p ->> 'readiness_record_id')
                     ELSE '{}'::jsonb END
             || CASE WHEN coalesce(data ->> 'start_date', '') = ''
                     THEN jsonb_build_object('start_date', start_d::text,
                            'start_basis', coalesce(nullif(p ->> 'start_basis', ''), 'PAC'),
                            'months', months,
                            'end_date', coalesce(nullif(p ->> 'end_date', ''),
                              (start_d + make_interval(months => months))::date::text))
                     ELSE '{}'::jsonb END,
           updated_at = now()
     WHERE id = r.id RETURNING * INTO r;
    PERFORM public.warranty_dlp_index_ensure();
    RETURN jsonb_build_object('entity_id', r.entity_id, 'record_id', r.id,
      'created', false, 'linked', true, 'warranty_kind', kind,
      'can_execute', false);
  END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  eid := gen_random_uuid();
  INSERT INTO public.register_records
    (entity_id, register_key, site_id, region_id, is_global, is_current, state,
     current_level, levels_required, data, custom, created_by, approved_by,
     approved_at, level_opened_at, source)
  VALUES (eid, 'warranty_dlp', site, nullif(p ->> 'region_id', '')::int,
     site IS NULL, true,
     CASE WHEN p ->> 'state' = 'approved' THEN 'approved' ELSE 'entry' END,
     1, d.approval_levels,
     jsonb_build_object('warranty_kind', kind,
       'start_basis', coalesce(nullif(p ->> 'start_basis', ''), 'PAC'),
       'start_date', start_d::text, 'months', months,
       'end_date', coalesce(nullif(p ->> 'end_date', ''),
         (start_d + make_interval(months => months))::date::text),
       'claim_status', coalesce(nullif(p ->> 'claim_status', ''), 'None'),
       'handover_batch_id', nullif(p ->> 'handover_batch_id', ''),
       'as_built_record_id', nullif(p ->> 'as_built_record_id', ''),
       'readiness_record_id', nullif(p ->> 'readiness_record_id', ''),
       'remark', coalesce(p ->> 'remark', '')),
     jsonb_build_object('warranty_ensure', jsonb_build_object(
       'source', coalesce(p ->> 'source', 'warranty_ensure'),
       'generated_at', now())),
     who,
     CASE WHEN p ->> 'state' = 'approved' THEN who END,
     CASE WHEN p ->> 'state' = 'approved' THEN now() END,
     now(), 'automation')
  RETURNING id INTO rid;
  created := true;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, $3, false, false)'
      USING rid, who, CASE WHEN p ->> 'state' = 'approved' THEN 'approved' ELSE 'entry' END;
  END IF;
  IF to_regprocedure('public.reg_audit(text,uuid,jsonb,jsonb,text)') IS NOT NULL
     AND to_regprocedure('public.reg_snap(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_audit(''register_record_create'', $1, NULL, public.reg_snap($1), NULL)'
      USING rid;
  END IF;
  PERFORM public.warranty_dlp_index_ensure();
  RETURN jsonb_build_object('entity_id', eid, 'record_id', rid,
    'created', created, 'linked', false, 'warranty_kind', kind,
    'can_execute', false);
END $$;

SELECT public.warranty_dlp_index_ensure();

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['warranty_ensure(jsonb)',
      'warranty_dlp_index_ensure()'] LOOP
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

$t12893body$;
END $t12893$;
