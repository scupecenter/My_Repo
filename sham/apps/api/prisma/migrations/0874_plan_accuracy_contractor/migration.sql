-- 0874_plan_accuracy_contractor: the plan-freeze variance report (0621) gains the split by contractor (N-102, contract 0.15.874).
-- Additive. Mirror: db/sql/874_plan_accuracy_contractor.sql (kept identical to prisma/migrations/0874_plan_accuracy_contractor/migration.sql).
--
-- WHAT. plan_freeze_report now also aggregates the same variance rows by contractor. The contractor is the Site Master column AJ
-- "Contractor Name": the party of the first active CW order of the site (0107, corrected by 0119: a scope of CW, Tower Erection
-- or Site Adaption, the order neither cancelled nor rejected, the register version not voided) - the civil works contractor in
-- the normal case, which is what the plan-accuracy evaluation needs (owner decision 2026-11-29). No new field and no new table.
-- The report is SECURITY DEFINER and the site_master_values view is security_invoker (the definer has no rights on it), so the
-- function reads the same rule from the source tables (procurement_records + external_parties), which the definer already reads;
-- the view's own rule is quoted in the LATERAL below. The report output names the field it used (contractor_source). A Settings
-- switch does not fit: the value is a derivation rule over two tables, not one readable setting, so the source is fixed to
-- column AJ and named in the output.
-- WHO. Unchanged: the report keeps the 0621 rights (dashboard view, the caller's regions). No permission or security logic
-- changes; the aggregate only groups rows the report already returns.
CREATE OR REPLACE FUNCTION public.plan_freeze_report(p_id uuid, p_region integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; f public.plan_freezes%ROWTYPE; today date := public.cal_today(); res jsonb;
BEGIN
  regs := public.plan_freeze_scope(false);
  SELECT * INTO f FROM public.plan_freezes WHERE id = p_id AND removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  WITH _pfr AS MATERIALIZED (
    SELECT r.site_id, r.region_id, r.milestone_code AS code, r.baseline_date AS base, act.d AS actual, ctr.name AS contractor
      FROM public.plan_freeze_rows r
      LEFT JOIN LATERAL (
        SELECT min(coalesce(t.actual_date, t.approved_date)) AS d
          FROM public.sites s
          JOIN public.stage_definitions sd ON sd.workflow_id = s.workflow_version_id AND sd.code = r.milestone_code
          JOIN public.task_definitions td ON td.stage_id = sd.id AND td.is_milestone_task
          JOIN public.task_instances t ON t.site_id = s.id AND t.task_def_id = td.id AND t.state = 'approved'
         WHERE s.id = r.site_id) act ON true
      LEFT JOIN LATERAL (
        -- N-102: Site Master column AJ "Contractor Name" (the 0107/0119 rule, read on the source tables): the party of the
        -- site's first order of a CW scope, the order neither cancelled nor rejected, the register version not voided.
        SELECT ep.name
          FROM public.procurement_records pr
          JOIN public.external_parties ep ON ep.id = pr.party_id
         WHERE pr.site_id = r.site_id
           AND pr.scope IN ('CW', 'Tower Erection', 'Site Adaption')
           AND NOT coalesce(public.proc_order_cancelled(pr.order_status), false)
           AND coalesce(pr.order_status, '') !~* '^\s*reject'
           AND NOT EXISTS (SELECT 1 FROM public.register_records rr WHERE rr.id = pr.register_record_id AND (rr.state = 'voided' OR rr.voided_at IS NOT NULL))
         ORDER BY coalesce(pr.po_wo_date, pr.pr_date) NULLS LAST, pr.id
         LIMIT 1) ctr ON true
     WHERE r.freeze_id = p_id AND (regs IS NULL OR r.region_id = ANY (regs)) AND (p_region IS NULL OR r.region_id = p_region))
  SELECT jsonb_build_object(
    'freeze', jsonb_build_object('id', f.id, 'label', f.label, 'note', f.note, 'frozen_at', f.frozen_at),
    'as_of', today,
    'contractor_source', jsonb_build_object('field', 'Site Master column AJ (Contractor Name): the party of the first active CW order of the site',
                 'source', 'procurement_records + external_parties, the 0107/0119 rule of column AJ'),
    'totals', (SELECT jsonb_build_object('rows', count(*), 'done', count(*) FILTER (WHERE actual IS NOT NULL),
                 'done_late', count(*) FILTER (WHERE actual > base), 'open_overdue', count(*) FILTER (WHERE actual IS NULL AND base < today),
                 'avg_days', round(avg(actual - base) FILTER (WHERE actual IS NOT NULL), 1)) FROM _pfr),
    'stages', coalesce((SELECT jsonb_agg(jsonb_build_object('code', p.code,
                 'name_en', (SELECT sd.name_en FROM public.stage_definitions sd WHERE sd.code = p.code AND sd.is_active ORDER BY sd.workflow_id LIMIT 1),
                 'name_ar', (SELECT sd.name_ar FROM public.stage_definitions sd WHERE sd.code = p.code AND sd.is_active ORDER BY sd.workflow_id LIMIT 1),
                 'rows', p.n, 'done', p.done, 'done_late', p.late, 'open_overdue', p.overdue, 'avg_days', p.avg_d, 'worst_days', p.worst) ORDER BY p.code)
               FROM (SELECT code, count(*) AS n, count(*) FILTER (WHERE actual IS NOT NULL) AS done, count(*) FILTER (WHERE actual > base) AS late,
                            count(*) FILTER (WHERE actual IS NULL AND base < today) AS overdue,
                            round(avg(actual - base) FILTER (WHERE actual IS NOT NULL), 1) AS avg_d, max(actual - base) AS worst FROM _pfr GROUP BY code) p), '[]'::jsonb),
    'regions', coalesce((SELECT jsonb_agg(jsonb_build_object('region_id', q.region_id, 'rows', q.n, 'done', q.done, 'done_late', q.late, 'open_overdue', q.overdue, 'avg_days', q.avg_d) ORDER BY q.region_id)
               FROM (SELECT region_id, count(*) AS n, count(*) FILTER (WHERE actual IS NOT NULL) AS done, count(*) FILTER (WHERE actual > base) AS late,
                            count(*) FILTER (WHERE actual IS NULL AND base < today) AS overdue, round(avg(actual - base) FILTER (WHERE actual IS NOT NULL), 1) AS avg_d
                       FROM _pfr GROUP BY region_id) q), '[]'::jsonb),
    'contractors', coalesce((SELECT jsonb_agg(jsonb_build_object('contractor', c.name, 'rows', c.n, 'done', c.done, 'done_late', c.late,
                 'open_overdue', c.overdue, 'avg_days', c.avg_d, 'worst_days', c.worst) ORDER BY c.name NULLS LAST)
               FROM (SELECT contractor AS name, count(*) AS n, count(*) FILTER (WHERE actual IS NOT NULL) AS done, count(*) FILTER (WHERE actual > base) AS late,
                            count(*) FILTER (WHERE actual IS NULL AND base < today) AS overdue,
                            round(avg(actual - base) FILTER (WHERE actual IS NOT NULL), 1) AS avg_d, max(actual - base) AS worst FROM _pfr GROUP BY contractor) c), '[]'::jsonb),
    'worst', coalesce((SELECT jsonb_agg(jsonb_build_object('site_id', w.site_id, 'site_code', w.site_code, 'region_id', w.region_id, 'code', w.code, 'base', w.base,
                 'actual', w.actual, 'days', w.days, 'open', w.actual IS NULL) ORDER BY w.days DESC, w.site_code, w.code)
               FROM (SELECT x.site_id, s.site_code, x.region_id, x.code, x.base, x.actual, (coalesce(x.actual, today) - x.base) AS days
                       FROM _pfr x JOIN public.sites s ON s.id = x.site_id WHERE coalesce(x.actual, today) > x.base
                      ORDER BY (coalesce(x.actual, today) - x.base) DESC, s.site_code, x.code LIMIT 50) w), '[]'::jsonb)) INTO res;
  RETURN res;
END $$;

-- Rights: the function keeps the 0621 rights (re-asserted, idempotent; a fresh replay runs 0621 first). The definer already
-- reads procurement_records, external_parties and register_records (checked against the 0621 grants), so no new table grant.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.plan_freeze_report(uuid, integer) OWNER TO pmis_definer;
    REVOKE ALL ON FUNCTION public.plan_freeze_report(uuid, integer) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.plan_freeze_report(uuid, integer) TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.plan_freeze_report(uuid, integer) TO pmis_app;
  END IF;
END $$;
