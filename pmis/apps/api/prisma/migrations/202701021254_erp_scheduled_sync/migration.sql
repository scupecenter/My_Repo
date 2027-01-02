-- 202701021254_erp_scheduled_sync: the ERP scheduled sync (FT-34 audit gap #2).
-- Mirror: db/sql/202701021254_erp_scheduled_sync.sql (kept identical to prisma/migrations/202701021254_erp_scheduled_sync/migration.sql).
--
-- WHAT THIS CHANGES.
--   1. The scheduled sync tick is a signed job, ext_sync_tick (API: ExternalIntegrationsService, every minute).
--      It reads the integration setting (with the encrypted secret) and records its pushes through the same
--      doors a System Admin uses. The proof for each door is the exact signed job name, the way ext_verify
--      proves the public SCIM/webhook reads and sync_inbound proves the inbound webhook; a missing or
--      different job name is still refused. The checks stay NULL-safe (IS DISTINCT FROM): a context with
--      no job name is distinct from every name, so it is refused.
--   2. sync_links_due(p_system, p_interval_minutes): the links a scheduled pass may push -- two-way or
--      outbound, not paused, never pushed or last pushed longer ago than the interval, and with no push
--      attempt (sent or failed) inside the interval, so a dead provider is tried once per interval, not
--      every minute (at most 50, oldest first). A NULL interval means "due now" (the manual run-now door);
--      the tick itself only runs when an interval is configured. A disabled integration returns no links.
-- The three existing doors are patched in place from pg_get_functiondef() (never rebuilt from an old copy)
-- by exact text replacement; a definition that no longer holds the old text raises, and a second run finds
-- nothing to change. Owner, signature and ACL stay (CREATE OR REPLACE is not used on them).
-- No table, role or permission change. The company_code gate itself is API-side validation (saveSetting):
-- enabling ERP without a company code is refused, the way enabling Jira without a project key already is.

DO $$
DECLARE
  patches text[][] := ARRAY[
    ARRAY['public.ext_setting_for(text)',
      $q$    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN$q$,
      $q$    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify'
      AND public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_sync_tick' THEN$q$],
    ARRAY['public.sync_event_outbound(uuid,text,jsonb,text)',
      $q$  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);$q$,
      $q$  -- 9626: the scheduled sync tick (signed job ext_sync_tick, no person) records its pushes here; anyone
  -- else still needs the signed-in System Admin proof.
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_sync_tick' THEN
      RAISE EXCEPTION 'permission denied: this door runs only as the signed ext_sync_tick job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  PERFORM public.calc_require_reason(p_reason);$q$],
    ARRAY['public.sync_event_mark(uuid,text,text)',
      $q$  PERFORM public.ext_require_write(); $q$ || ' -- in-DB proof: the signed-in actor may write integrations (admin check inside the database)',
      $q$  -- 9626: the scheduled sync tick (signed job ext_sync_tick, no person) marks its pushes here; anyone
  -- else still needs the signed-in integration write right.
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_sync_tick' THEN
      RAISE EXCEPTION 'permission denied: this door runs only as the signed ext_sync_tick job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.ext_require_write();
  END IF;$q$]
  ];
  i int; fn text; o text; n text; d text;
BEGIN
  FOR i IN 1 .. array_length(patches, 1) LOOP
    fn := patches[i][1]; o := patches[i][2]; n := patches[i][3];
    IF to_regprocedure(fn) IS NULL THEN RAISE EXCEPTION 'erp_scheduled_sync: % does not exist', fn; END IF;
    d := pg_get_functiondef(to_regprocedure(fn));
    IF position(o IN d) > 0 THEN
      d := replace(d, o, n);
      IF position(n IN d) = 0 THEN RAISE EXCEPTION 'erp_scheduled_sync: the patch of % did not land', fn; END IF;
      EXECUTE d;
    ELSIF position(n IN d) = 0 THEN
      RAISE EXCEPTION 'erp_scheduled_sync: the text of % changed, patch not applied', fn;
    END IF;
  END LOOP;
END $$;

-- The links a scheduled pass may push (see the header). A signed-in caller needs the integration read
-- right; the scheduled tick runs only as its signed job.
CREATE OR REPLACE FUNCTION public.sync_links_due(p_system text, p_interval_minutes integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_items jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_sync_tick' THEN
      RAISE EXCEPTION 'permission denied: this door runs only as the signed ext_sync_tick job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.ext_require_read();
  END IF;
  IF p_system NOT IN ('erp', 'jira') THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_interval_minutes IS NOT NULL AND (p_interval_minutes < 1 OR p_interval_minutes > 1440) THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'sync_interval_minutes must be between 1 and 1440.'));
  END IF;
  IF NOT public.ext_enabled(p_system) THEN
    RETURN jsonb_build_object('items', '[]'::jsonb);
  END IF;
  -- The 50 cap applies before the aggregation (an aggregate returns one row, so a LIMIT after it is meaningless).
  WITH due AS (
    SELECT l.id FROM public.sync_links l
    WHERE l.system = p_system
      AND l.direction IN ('two_way', 'outbound')
      AND l.status <> 'paused'
      AND (p_interval_minutes IS NULL
           OR l.last_synced_at IS NULL
           OR l.last_synced_at < now() - make_interval(mins => p_interval_minutes))
      AND (p_interval_minutes IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.sync_events e
        WHERE e.link_id = l.id AND e.direction = 'outbound'
          AND e.received_at >= now() - make_interval(mins => p_interval_minutes)))
    ORDER BY l.last_synced_at ASC NULLS FIRST, l.created_at ASC
    LIMIT 50
  )
  SELECT COALESCE(jsonb_agg(public.sync_link_json(l) ORDER BY l.last_synced_at ASC NULLS FIRST, l.created_at ASC), '[]'::jsonb)
    INTO v_items
    FROM public.sync_links l JOIN due ON due.id = l.id;
  RETURN jsonb_build_object('items', v_items);
END $$;

ALTER FUNCTION public.sync_links_due(text, integer) OWNER TO sham_definer;
REVOKE ALL ON FUNCTION public.sync_links_due(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_links_due(text, integer) TO sham_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.sync_links_due(text, integer) TO sham_app;
  END IF;
END $$;
