-- 12934_warranty_dlp_dedupe: AUTO-10 tail. Existing duplicate current
-- SiteDlp warranties per site blocked the unique index; the advisory lock
-- only stopped new duplicates. This admin door closes the existing ones:
-- the earliest current record stays, later duplicates are voided (never
-- deleted) with the keeper named, audited, then the index retry runs.
-- Guarded whole-body EXECUTE like 12893: byte order runs 12934 before the
-- O&M carriers on a fresh install, so it is a no-op until tables exist.
-- Mirror: db/sql/12934_warranty_dlp_dedupe.sql (byte-identical).
DO $t12934$ BEGIN
  IF to_regclass('public.register_records') IS NULL THEN RETURN; END IF;
  EXECUTE $t12934body$
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.warranty_dlp_dedupe_json(p_site uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  keeper public.register_records%ROWTYPE;
  dup public.register_records%ROWTYPE;
  voided int := 0;
  sites int := 0;
  site_row record;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'a reason is required to void duplicate warranties'
      USING ERRCODE = '22023';
  END IF;
  FOR site_row IN
    SELECT site_id FROM public.register_records
     WHERE register_key = 'warranty_dlp' AND is_current AND state <> 'voided'
       AND site_id IS NOT NULL
       AND coalesce(data ->> 'warranty_kind', 'SiteDlp') = 'SiteDlp'
       AND (p_site IS NULL OR site_id = p_site)
     GROUP BY site_id HAVING count(*) > 1
  LOOP
    sites := sites + 1;
    PERFORM pg_advisory_xact_lock(hashtext(
      'warranty-ensure:' || site_row.site_id::text || ':SiteDlp'));
    SELECT * INTO keeper FROM public.register_records
     WHERE register_key = 'warranty_dlp' AND is_current AND state <> 'voided'
       AND site_id = site_row.site_id
       AND coalesce(data ->> 'warranty_kind', 'SiteDlp') = 'SiteDlp'
     ORDER BY created_at, entity_id LIMIT 1 FOR UPDATE;
    FOR dup IN
      SELECT * FROM public.register_records
       WHERE register_key = 'warranty_dlp' AND is_current AND state <> 'voided'
         AND site_id = site_row.site_id
         AND coalesce(data ->> 'warranty_kind', 'SiteDlp') = 'SiteDlp'
         AND id <> keeper.id
       ORDER BY created_at, entity_id FOR UPDATE
    LOOP
      -- Link any source ids the duplicate carries onto the keeper first.
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb)
           || CASE WHEN coalesce(data ->> 'handover_batch_id', '') = ''
                        AND coalesce(dup.data ->> 'handover_batch_id', '') <> ''
                   THEN jsonb_build_object('handover_batch_id', dup.data ->> 'handover_batch_id')
                   ELSE '{}'::jsonb END
           || CASE WHEN coalesce(data ->> 'as_built_record_id', '') = ''
                        AND coalesce(dup.data ->> 'as_built_record_id', '') <> ''
                   THEN jsonb_build_object('as_built_record_id', dup.data ->> 'as_built_record_id')
                   ELSE '{}'::jsonb END,
             updated_at = now()
       WHERE id = keeper.id;
      UPDATE public.register_records
         SET state = 'voided', is_current = false, updated_at = now(),
             data = coalesce(data, '{}'::jsonb) || jsonb_build_object(
               'void_reason', btrim(p_reason),
               'deduped_into_entity_id', keeper.entity_id::text,
               'deduped_at', now())
       WHERE id = dup.id;
      voided := voided + 1;
    END LOOP;
  END LOOP;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('warranty_dlp_deduped', 'register_record', NULL,
    jsonb_build_object('sites', sites, 'voided', voided, 'can_execute', false),
    btrim(p_reason));
  RETURN jsonb_build_object('sites', sites, 'voided', voided,
    'index', CASE WHEN to_regprocedure('public.warranty_dlp_index_ensure()') IS NOT NULL
                  THEN public.warranty_dlp_index_ensure() END,
    'can_execute', false);
END $$;

DO $$ BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.warranty_dlp_dedupe_json(uuid,text) FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER FUNCTION public.warranty_dlp_dedupe_json(uuid,text) OWNER TO sham_definer';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.warranty_dlp_dedupe_json(uuid,text) TO sham_app';
  END IF;
END $$;
$t12934body$;
END $t12934$;
