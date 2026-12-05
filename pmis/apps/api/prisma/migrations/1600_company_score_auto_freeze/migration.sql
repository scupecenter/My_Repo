-- 1600 (spec: docs/plans/specs/k7b-automatic-month-end-company-score-freeze.md, option 1): automatic month-end freeze of the company score (K7b, on top of K7 1181).
-- Mirror: db/sql/1600_company_score_auto_freeze.sql (kept byte-identical). Additive: three functions and one job registry row, and a re-land of company_score_freeze_write (1181) whose audit row uses the job pattern (0614: no actor, via/job_name) when there is no signed-in actor - the job context has no person. No table, grant, RLS policy, role or context change.
--   company_score_job_inputs(period)  STABLE, SECURITY DEFINER, read only. Answers only inside the job context (via = job, job_name = company_score_freeze, read from the verified session context by app_ctx_get). Returns the
--                                     measures the K5 engine reads, per company (and per company and site for the flow), plus the row counts it read. No task, issue or snag rows leave it.
--   company_score_job_counts()        the same counts read again, for the row-count probe.
--   company_score_freeze_job(period, rows)  the only writer of the job: job context only, the month that just ended only, writes through company_score_freeze_write (1181), once.
-- EXECUTE: the definer role and the app role (the API runs the job through the app role); revoked from PUBLIC. The function itself refuses every other context.

CREATE OR REPLACE FUNCTION company_score_job_guard() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(public.app_ctx_get('via'), '') <> 'job' OR coalesce(public.app_ctx_get('job_name'), '') <> 'company_score_freeze' THEN
    RAISE EXCEPTION 'only the company score freeze job may use this function' USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION company_score_job_counts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.company_score_job_guard();
  RETURN jsonb_build_object(
    'task_instances', (SELECT count(*) FROM public.task_instances WHERE external_party_id IS NOT NULL),
    'issues', (SELECT count(*) FROM public.issues WHERE party_id IS NOT NULL),
    'snags', (SELECT count(*) FROM public.snags WHERE responsible_party_id IS NOT NULL),
    'quality_inspections', (SELECT count(*) FROM public.quality_inspections WHERE party_id IS NOT NULL),
    'procurement_records', (SELECT count(*) FROM public.procurement_records WHERE party_id IS NOT NULL),
    'permit_records', (SELECT count(*) FROM public.permit_records));
END $$;

-- p_period: the first day of the month to freeze. Returns {frozen: true} when any company already has a row for it (nothing else is read).
CREATE OR REPLACE FUNCTION company_score_job_inputs(p_period date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE perf jsonb; sites jsonb; po jsonb := '[]'::jsonb; th jsonb;
BEGIN
  PERFORM public.company_score_job_guard();
  IF p_period IS NULL OR p_period <> date_trunc('month', p_period)::date OR p_period > date_trunc('month', CURRENT_DATE)::date THEN
    RAISE EXCEPTION 'p_period must be the first day of a month, not in the future';
  END IF;
  IF EXISTS (SELECT 1 FROM public.company_score_history h WHERE h.period = p_period) THEN RETURN jsonb_build_object('frozen', true); END IF;
  SELECT coalesce(s.value, '{}'::jsonb) INTO th FROM (SELECT 1) x LEFT JOIN public.settings s ON s.key = 'contractors.performance';

  -- Same measures as the contractor performance report (ContractorPerformanceService.reportData), without the phase filter.
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.name), '[]'::jsonb) INTO perf FROM (
    WITH cfg AS (SELECT closed_order_statuses AS cl FROM public.contractor_rules LIMIT 1),
    iss AS (SELECT party_id, count(*)::int AS total, (count(*) FILTER (WHERE status::text <> 'closed'))::int AS open, coalesce(sum(delay_days), 0)::int AS delay
            FROM public.issues WHERE party_id IS NOT NULL GROUP BY party_id),
    sn AS (SELECT responsible_party_id AS party_id, count(*)::int AS total,
                  (count(*) FILTER (WHERE status::text NOT IN ('closed', 'cancelled')))::int AS open,
                  (count(*) FILTER (WHERE target_date IS NOT NULL AND ((status::text NOT IN ('closed', 'cancelled') AND target_date < CURRENT_DATE)
                                                                      OR (status::text = 'closed' AND closed_at::date > target_date))))::int AS overdue,
                  (count(*) FILTER (WHERE return_count > 0))::int AS returned
           FROM public.snags WHERE responsible_party_id IS NOT NULL AND status::text <> 'cancelled' GROUP BY responsible_party_id),
    q AS (SELECT party_id, count(*)::int AS total, (count(*) FILTER (WHERE lower(btrim(result)) = 'fail'))::int AS failed
          FROM public.quality_inspections WHERE party_id IS NOT NULL AND lower(btrim(result)) IN ('pass', 'fail') GROUP BY party_id),
    o AS (SELECT pr.party_id, count(*)::int AS total,
                 (count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM cfg, unnest(cfg.cl) x WHERE public.p4b_norm(x) = public.p4b_norm(pr.order_status))))::int AS open
          FROM public.procurement_records pr WHERE pr.party_id IS NOT NULL GROUP BY pr.party_id),
    c AS (SELECT party_id, (count(*))::int AS active, min(end_date) FILTER (WHERE end_date IS NOT NULL) AS end_date
          FROM public.external_party_contracts WHERE status = 'active' GROUP BY party_id)
    SELECT p.id::text AS party_id, p.name, p.type::text AS type, p.is_active,
      coalesce(iss.total, 0) AS issues_total, coalesce(iss.open, 0) AS issues_open, coalesce(iss.delay, 0) AS delay_days,
      coalesce(sn.total, 0) AS snags_total, coalesce(sn.open, 0) AS snags_open, coalesce(sn.overdue, 0) AS snags_overdue, coalesce(sn.returned, 0) AS snags_returned,
      coalesce(q.total, 0) AS quality_total, coalesce(q.failed, 0) AS quality_failed,
      coalesce(o.total, 0) AS orders_total, coalesce(o.open, 0) AS orders_open,
      coalesce(c.active, 0) AS contracts_active,
      to_char(coalesce(c.end_date, p.contract_end), 'YYYY-MM-DD') AS contract_end,
      (coalesce(c.end_date, p.contract_end) - CURRENT_DATE)::int AS days_left
    FROM public.external_parties p LEFT JOIN iss ON iss.party_id = p.id LEFT JOIN sn ON sn.party_id = p.id LEFT JOIN q ON q.party_id = p.id
      LEFT JOIN o ON o.party_id = p.id LEFT JOIN c ON c.party_id = p.id
    WHERE p.is_active) r;

  -- The flow inputs, one aggregate per company and site (the API reads the same task rows one by one and groups them the same way).
  SELECT coalesce(jsonb_agg(jsonb_build_object('party_id', g.party_id, 'site_id', g.site_id, 'tasks', g.tasks, 'late_tasks', g.late_tasks, 'late_days', g.late_days,
            'start', g.start_min, 'assigned', g.assigned_min, 'access', ac.d)), '[]'::jsonb) INTO sites
    FROM (
      SELECT t.external_party_id::text AS party_id, t.site_id::text AS site_id, count(*)::int AS tasks,
             (count(*) FILTER (WHERE late > 0))::int AS late_tasks, coalesce(sum(late), 0)::int AS late_days,
             min(t.actual_start)::text AS start_min, min(ad.assigned_at) AS assigned_min
        FROM (SELECT t0.*, CASE WHEN t0.sla_end_date IS NOT NULL THEN greatest(0, t0.sla_end_date - coalesce(t0.due_date, t0.sla_target_date))
                                ELSE greatest(0, CURRENT_DATE - coalesce(t0.due_date, t0.sla_target_date)) END::int AS late
                FROM public.task_instances t0 LEFT JOIN public.sla_rules r ON r.id = t0.sla_rule_id
               WHERE t0.external_party_id IS NOT NULL AND NOT t0.is_na AND coalesce(r.pending_confirmation, false) = false
                 AND coalesce(t0.due_date, t0.sla_target_date) IS NOT NULL) t
        LEFT JOIN public.company_score_assign_dates() ad ON ad.task_id = t.id
       GROUP BY t.external_party_id, t.site_id) g
    LEFT JOIN (SELECT p.site_id::text AS site_id, min(p.valid_from)::text AS d FROM public.permit_records p JOIN public.permit_types pt ON pt.code = p.permit_type
                WHERE pt.kind = 'access' AND lower(coalesce(p.status, '')) = 'approved' AND p.valid_from IS NOT NULL GROUP BY p.site_id) ac ON ac.site_id = g.site_id;

  -- The PO value of the orders, when the column exists (added by K2b).
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'procurement_records' AND column_name = 'po_value') THEN
    EXECUTE 'SELECT coalesce(jsonb_agg(jsonb_build_object(''party_id'', x.party_id, ''v'', x.v)), ''[]''::jsonb) FROM (SELECT party_id::text AS party_id, sum(po_value)::text AS v FROM public.procurement_records WHERE party_id IS NOT NULL AND po_value IS NOT NULL GROUP BY party_id) x' INTO po;
  END IF;

  RETURN jsonb_build_object('frozen', false, 'period', to_char(p_period, 'YYYY-MM-DD'), 'thresholds', th, 'perf', perf, 'sites', sites, 'po', po, 'counts', public.company_score_job_counts());
END $$;

-- The writer of the job. Job context only; only the month that has just ended; one write per month (a month with any frozen company is skipped).
CREATE OR REPLACE FUNCTION company_score_freeze_job(p_period date, p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.company_score_job_guard();
  IF p_period IS NULL OR p_period <> (date_trunc('month', CURRENT_DATE) - interval '1 month')::date THEN
    RAISE EXCEPTION 'the job freezes only the month that has just ended';
  END IF;
  IF EXISTS (SELECT 1 FROM public.company_score_history h WHERE h.period = p_period) THEN
    RETURN jsonb_build_object('period', to_char(p_period, 'YYYY-MM'), 'written', 0, 'skipped', 0, 'already_frozen', true);
  END IF;
  RETURN public.company_score_freeze_write(p_period, p_rows, 'Automatic month-end freeze');
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['company_score_job_guard()', 'company_score_job_counts()', 'company_score_job_inputs(date)', 'company_score_freeze_job(date,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION company_score_job_counts(), company_score_job_inputs(date), company_score_freeze_job(date, jsonb) TO pmis_app;
  END IF;
END $$;

-- The scheduler registry (1097, FR-8): a System Admin can switch the automatic freeze off; a missing row means on.
INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('company_score_freeze', 'Company score month-end freeze', 'تجميد درجة الشركات في نهاية الشهر', 'daily')
ON CONFLICT (code) DO NOTHING;

-- Re-land of company_score_freeze_write (1181, on main): the only change is the audit row. The month-end job runs without a person, and
-- log_audit_write requires a signed-in actor; with no actor the write now records the same audit row in the job pattern of 0614 (via, job_name,
-- no actor). Reachable without an actor only through company_score_freeze_job above (job-guarded); the manual door still has an actor and keeps
-- log_audit_write. Grants are unchanged (CREATE OR REPLACE keeps them; the function is not granted to the app role).
CREATE OR REPLACE FUNCTION company_score_freeze_write(p_period date, p_rows jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e jsonb; w int := 0; n int := 0; got int;
BEGIN
  IF p_period IS NULL OR p_period <> date_trunc('month', p_period)::date OR p_period > date_trunc('month', CURRENT_DATE)::date OR p_period < DATE '2020-01-01' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/period', 'invalid', 'The first day of a month, not in the future.')));
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 5000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows', 'invalid', 'A list of at most 5000 rows.')));
  END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    n := n + 1;
    IF coalesce(e ->> 'party_id', '') !~* '^[0-9a-f-]{36}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || n || '/party_id', 'invalid', 'A company id.')));
    END IF;
    INSERT INTO public.company_score_history (party_id, period, total, base, rank, rank_of, factors, adjustment, frozen_by)
    SELECT (e ->> 'party_id')::uuid, p_period, (e ->> 'total')::int, (e ->> 'base')::int, (e ->> 'rank')::int, (e ->> 'rank_of')::int,
           coalesce(e -> 'factors', '[]'::jsonb), CASE WHEN jsonb_typeof(e -> 'adjustment') = 'object' THEN e -> 'adjustment' END, public.app_actor()
     WHERE EXISTS (SELECT 1 FROM public.external_parties x WHERE x.id = (e ->> 'party_id')::uuid)
    ON CONFLICT (party_id, period) DO NOTHING;
    GET DIAGNOSTICS got = ROW_COUNT;
    w := w + got;
  END LOOP;
  IF public.app_actor() IS NULL THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
    VALUES ('company_score_freeze', 'company_score', to_char(p_period, 'YYYY-MM'), jsonb_build_object('period', p_period, 'written', w, 'skipped', n - w), btrim(p_reason), 'job', 'company_score_freeze');
  ELSE
    PERFORM public.log_audit_write('company_score_freeze', 'company_score', to_char(p_period, 'YYYY-MM'), NULL, jsonb_build_object('period', p_period, 'written', w, 'skipped', n - w), btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('period', to_char(p_period, 'YYYY-MM'), 'written', w, 'skipped', n - w);
END $$;
