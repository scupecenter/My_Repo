-- 9499_definer_doors_b (tighten only): the door rule on four definer functions the application role can execute with no caller check.
--   1. outbound_claim (0613, latest body 5066): claims deliveries and returns secret_enc. Only the signed outbound_send job (OutboundService.drain applies jobContext('outbound_send')).
--   2. company_score_manual_json and 3. company_score_assign_dates (0878): the signed job, or a signed-in person with contractors view (the API requires the module first).
--      Both move from LANGUAGE sql to plpgsql so they can raise; results unchanged. assign_dates reads audit_log with the definer's RLS bypass.
--   4. wiki_page_history (8066): the signed job, or a signed-in person with sites view (the wiki reads are scoped by the Sites view regions, WikiService.visibleSites). LANGUAGE sql moves to plpgsql.
-- Same signatures, owners and results. EXECUTE is explicit in app_grants.sql (REVOKE FROM PUBLIC, GRANT to sham_app).
-- Mirror: db/sql/9499_definer_doors_b.sql (byte-identical to prisma/migrations/9499_definer_doors_b/migration.sql).

CREATE OR REPLACE FUNCTION outbound_claim(p_limit integer) RETURNS TABLE (id uuid, destination_id uuid, url text, secret_enc text, payload jsonb, attempts integer, kind text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- door rule (9499, tighten only): only the signed outbound_send job (the worker in OutboundService) may claim deliveries; the function returns secret_enc.
  IF public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'outbound_send' THEN
    RAISE EXCEPTION 'outbound_claim: runs only as the outbound_send background job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.outbound_enabled_now() THEN RETURN; END IF;
  RETURN QUERY
  WITH due AS (
    SELECT l.id FROM public.outbound_deliveries l JOIN public.outbound_destinations d ON d.id = l.destination_id
     WHERE l.status = 'queued' AND l.next_attempt_at <= now() AND d.kind IN ('webhook', 'chat') AND d.active AND d.archived_at IS NULL
     ORDER BY l.next_attempt_at LIMIT least(greatest(coalesce(p_limit, 10), 1), 50) FOR UPDATE OF l SKIP LOCKED)
  UPDATE public.outbound_deliveries l SET attempts = l.attempts + 1, next_attempt_at = now() + interval '2 minutes'
    FROM due, public.outbound_destinations d
   WHERE l.id = due.id AND d.id = l.destination_id
  RETURNING l.id, l.destination_id, d.target, d.secret_enc, l.payload, l.attempts, d.kind;
END
$$;

CREATE OR REPLACE FUNCTION company_score_manual_json(p_party uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[];
BEGIN
  -- door rule (9499, tighten only): the signed job, or a signed-in person who holds contractors view in at least one region (the API checks the module first); a bare session is refused.
  IF NOT (public.app_ctx_get('via') IS NOT DISTINCT FROM 'job' AND public.app_ctx_get('job_name') IS NOT NULL) THEN
    regs := public.wf_actor_regions('contractors', 'view');
    IF public.app_actor() IS NULL OR (regs IS NOT NULL AND cardinality(regs) = 0) THEN
      RAISE EXCEPTION 'company_score_manual_json: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN (
  SELECT jsonb_build_object('adjustments', coalesce((SELECT jsonb_agg(jsonb_build_object('party_id', a.party_id, 'points', a.points, 'reason', a.reason,
               'entered_at', a.entered_at, 'entered_by', u.display_name))
             FROM (SELECT DISTINCT ON (party_id) * FROM public.company_score_adjustments WHERE p_party IS NULL OR party_id = p_party ORDER BY party_id, entered_at DESC, id) a
             LEFT JOIN public.users u ON u.id = a.entered_by WHERE a.points <> 0), '[]'::jsonb))
  );
END $$;

CREATE OR REPLACE FUNCTION company_score_assign_dates() RETURNS TABLE (task_id uuid, assigned_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[];
BEGIN
  -- door rule (9499, tighten only): the signed job, or a signed-in person who holds contractors view in at least one region (the API checks the module first); a bare session is refused.
  IF NOT (public.app_ctx_get('via') IS NOT DISTINCT FROM 'job' AND public.app_ctx_get('job_name') IS NOT NULL) THEN
    regs := public.wf_actor_regions('contractors', 'view');
    IF public.app_actor() IS NULL OR (regs IS NOT NULL AND cardinality(regs) = 0) THEN
      RAISE EXCEPTION 'company_score_assign_dates: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN QUERY
  SELECT a.entity_id::uuid, min(a.at) FROM public.audit_log a
   WHERE a.entity_type IN ('task', 'task_instance') AND a.entity_id ~ '^[0-9a-f-]{36}$' AND (a.after ->> 'external_party_id') IS NOT NULL
   GROUP BY a.entity_id;
END $$;

CREATE OR REPLACE FUNCTION public.wiki_page_history(p uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[];
BEGIN
  -- door rule (9499, tighten only): the signed job, or a signed-in person who holds sites view in at least one region (the API checks the module first); a bare session is refused.
  IF NOT (public.app_ctx_get('via') IS NOT DISTINCT FROM 'job' AND public.app_ctx_get('job_name') IS NOT NULL) THEN
    regs := public.wf_actor_regions('sites', 'view');
    IF public.app_actor() IS NULL OR (regs IS NOT NULL AND cardinality(regs) = 0) THEN
      RAISE EXCEPTION 'wiki_page_history: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN (
  SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('version', v.version, 'title', v.title,
      'changed_by', public.wfe_user_ref(v.changed_by),
      'changed_at', to_char(v.changed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) ORDER BY v.version DESC)
    FROM public.wiki_page_versions v WHERE v.page_id = p), '[]'::jsonb)
  );
END $$;
