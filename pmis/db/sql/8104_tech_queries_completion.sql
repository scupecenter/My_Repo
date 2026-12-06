-- 8104_tech_queries_completion: completes the Technical Queries & Submittals register (1132).
-- Mirror: db/sql/8104_tech_queries_completion.sql (byte-identical).
-- Additive only. No new table, no grant seeded, no permission widened, external activation off.
-- Settings: tech_queries.policy {enabled:false, review_sla_days, warn_days[], block_linked_task, expiry_lead_days[], open_statuses[]}.
-- Adds the review SLA clock, linked-task blocking check, revision-chain state and a deduped SLA scan
-- (in-app notices only). Contractor/site/task/issue links and the expiry radar entry already exist in 1132;
-- this migration reads those fields, it does not duplicate the register.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('tech_queries.policy',
  '{"enabled": false, "review_sla_days": 14, "warn_days": [3, 1], "block_linked_task": true, "expiry_lead_days": [14, 7, 3, 1], "open_statuses": ["Open", "Submitted", "Rejected"]}'::jsonb,
  'Technical Queries & Submittals policy (8104): review SLA clock, warnings, linked-task blocking and expiry lead days. Off by default.', now())
ON CONFLICT (key) DO NOTHING;

-- Keep the expiry radar lead days in step with the policy defaults without removing existing entries.
UPDATE settings
   SET value = jsonb_set(value, '{registers,tech_queries}', '{"field": "due_date", "lead_days": [14, 7, 3, 1]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object';

CREATE OR REPLACE FUNCTION tech_queries_policy() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'tech_queries.policy'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION tech_query_sla_state(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE; pol jsonb := public.tech_queries_policy();
  due date; submitted date; status text; sla_days integer; revisions integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO rec FROM public.register_records WHERE id = p_record AND register_key = 'tech_queries';
  IF NOT FOUND OR NOT public.app_region_check(rec.region_id) THEN
    RAISE EXCEPTION 'the record does not exist or is not visible to you' USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM public.reg_require_grant('tech_queries', rec.region_id, 'view');
  due := nullif(rec.data ->> 'due_date', '')::date;
  submitted := nullif(rec.data ->> 'submitted_date', '')::date;
  status := coalesce(rec.data ->> 'status', '');
  sla_days := coalesce(nullif(pol ->> 'review_sla_days', '')::integer, 14);
  SELECT count(*) INTO revisions FROM public.register_records r
   WHERE r.register_key = 'tech_queries' AND r.site_id IS NOT DISTINCT FROM rec.site_id
     AND r.data ->> 'tq_no' = rec.data ->> 'tq_no' AND r.state <> 'voided';
  RETURN jsonb_build_object(
    'record_id', rec.id, 'site_id', rec.site_id, 'region_id', rec.region_id,
    'tq_no', rec.data ->> 'tq_no', 'kind', rec.data ->> 'kind', 'status', status,
    'revision', rec.data ->> 'revision', 'revision_count', revisions,
    'contractor_record_id', rec.data ->> 'contractor_record_id',
    'task_code', rec.data ->> 'task_code', 'issue_record_id', rec.data ->> 'issue_record_id',
    'submitted_date', submitted, 'due_date', due,
    'sla_due_date', CASE WHEN submitted IS NULL THEN due ELSE least(coalesce(due, submitted + sla_days), submitted + sla_days) END,
    'days_left', CASE WHEN due IS NULL THEN NULL ELSE due - public.cal_today() END,
    'open', status = ANY (SELECT jsonb_array_elements_text(coalesce(pol -> 'open_statuses', '["Open","Submitted","Rejected"]'::jsonb))),
    'breached', due IS NOT NULL AND due < public.cal_today()
      AND status = ANY (SELECT jsonb_array_elements_text(coalesce(pol -> 'open_statuses', '["Open","Submitted","Rejected"]'::jsonb))),
    'blocks_linked_task', coalesce((pol ->> 'block_linked_task')::boolean, true)
      AND nullif(rec.data ->> 'task_code', '') IS NOT NULL
      AND status = ANY (SELECT jsonb_array_elements_text(coalesce(pol -> 'open_statuses', '["Open","Submitted","Rejected"]'::jsonb))),
    'labels', jsonb_build_object('en', 'Technical Queries & Submittals', 'ar', 'الاستفسارات الفنية والتسليمات'));
END $$;

CREATE OR REPLACE FUNCTION tech_query_task_blocked(p_site uuid, p_task_code text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pol jsonb := public.tech_queries_policy();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((pol ->> 'enabled')::boolean, false) OR NOT coalesce((pol ->> 'block_linked_task')::boolean, true) THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.register_records r
    WHERE r.register_key = 'tech_queries' AND r.site_id = p_site AND r.state <> 'voided' AND r.is_current
      AND r.data ->> 'task_code' = p_task_code
      AND coalesce(r.data ->> 'status', '') = ANY (SELECT jsonb_array_elements_text(coalesce(pol -> 'open_statuses', '["Open","Submitted","Rejected"]'::jsonb))));
END $$;

-- Deduped in-app SLA warnings/breach notices to the holder (else creator). Off unless the policy is enabled.
CREATE OR REPLACE FUNCTION tech_queries_sla_scan() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pol jsonb := public.tech_queries_policy(); n integer := 0; k integer;
BEGIN
  IF NOT coalesce((pol ->> 'enabled')::boolean, false) THEN RETURN 0; END IF;
  PERFORM set_config('app.region_ids', '*', true);
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
  SELECT DISTINCT coalesce(r.ball_in_court_user_id, r.created_by), 'in_app'::public."NotifyChannel", 'tech_query_sla',
    'Technical query / submittal due', coalesce(r.data ->> 'tq_no', 'Query') || ' (' || coalesce(r.data ->> 'status', '') || ') due ' || (r.data ->> 'due_date') || '.',
    '/registers/tech_queries#sla-' || r.id::text || '-' || (r.data ->> 'due_date') || '-' || ((r.data ->> 'due_date')::date - public.cal_today())::text,
    r.region_id, 'tech_queries'
  FROM public.register_records r
  JOIN public.users u ON u.id = coalesce(r.ball_in_court_user_id, r.created_by)
    AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  WHERE r.register_key = 'tech_queries' AND r.state <> 'voided' AND r.is_current
    AND nullif(r.data ->> 'due_date', '') IS NOT NULL
    AND coalesce(r.data ->> 'status', '') = ANY (SELECT jsonb_array_elements_text(coalesce(pol -> 'open_statuses', '["Open","Submitted","Rejected"]'::jsonb)))
    AND ((r.data ->> 'due_date')::date - public.cal_today()) = ANY (SELECT (jsonb_array_elements_text(coalesce(pol -> 'warn_days', '[3,1]'::jsonb)))::integer)
         OR (r.data ->> 'due_date')::date < public.cal_today())
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt
      WHERE nt.user_id = coalesce(r.ball_in_court_user_id, r.created_by) AND nt.kind = 'tech_query_sla'
        AND nt.link = '/registers/tech_queries#sla-' || r.id::text || '-' || (r.data ->> 'due_date') || '-' || ((r.data ->> 'due_date')::date - public.cal_today())::text);
  GET DIAGNOSTICS k = ROW_COUNT; n := k;
  RETURN n;
END $$;

GRANT SELECT ON public.register_records, public.settings, public.users TO pmis_definer;
GRANT INSERT ON public.notifications TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['tech_queries_policy()', 'tech_query_sla_state(uuid)', 'tech_query_task_blocked(uuid,text)', 'tech_queries_sla_scan()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION tech_query_sla_state(uuid), tech_query_task_blocked(uuid, text) TO pmis_app;
    REVOKE ALL ON FUNCTION tech_queries_policy(), tech_queries_sla_scan() FROM pmis_app;
  END IF;
END $$;
