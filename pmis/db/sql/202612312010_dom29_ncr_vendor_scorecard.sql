-- 202612312010_dom29_ncr_vendor_scorecard (DOM-29): repeat NCRs feed the
-- vendor scorecard. vendor_scorecard_generate (9120, unchanged since)
-- now also counts the party's NCRs in the period from the Quality
-- register (register_records quality/ncr, external_party_id = party),
-- groups repeats by site + severity (the same grouping the NCR report
-- uses), and deducts for repeat groups beyond the first record of each
-- group. The figures land in vendor_scorecards.metrics
-- (ncr_total, ncr_repeat_groups, ncr_repeat_records, ncr_penalty) so
-- the scorecard screen and the Report Center show them. Activation:
-- Settings > Advanced operations > Vendor SLA (existing switch); no
-- new table, no manual step. Mirror byte-identical.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.vendor_scorecard_ncr_feed(p_party uuid, p_start date, p_end date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE total_n integer; groups_n integer; repeat_n integer;
BEGIN
  WITH ncr AS (
    SELECT r.id, coalesce(r.site_id::text, '') AS site_key,
           lower(coalesce(r.data ->> 'severity', '')) AS severity
      FROM public.register_records r
     WHERE r.register_key = 'quality' AND r.record_type = 'ncr'
       AND r.external_party_id = p_party AND r.state <> 'voided'
       AND r.is_current
       AND coalesce(nullif(r.data ->> 'raised_date', '')::date, r.created_at::date)
             BETWEEN p_start AND p_end
  ), grouped AS (
    SELECT site_key, severity, count(*)::integer AS n FROM ncr
     GROUP BY site_key, severity
  )
  SELECT (SELECT count(*)::integer FROM ncr),
         (SELECT count(*)::integer FROM grouped WHERE n >= 2),
         (SELECT coalesce(sum(n - 1), 0)::integer FROM grouped WHERE n >= 2)
    INTO total_n, groups_n, repeat_n;
  RETURN jsonb_build_object(
    'ncr_total', coalesce(total_n, 0),
    'ncr_repeat_groups', coalesce(groups_n, 0),
    'ncr_repeat_records', coalesce(repeat_n, 0),
    -- one repeat record costs 2 points, capped like the breach term
    'ncr_penalty', least(20, coalesce(repeat_n, 0) * 2));
END $$;

CREATE OR REPLACE FUNCTION public.vendor_scorecard_generate(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE party uuid := (p_body ->> 'party_id')::uuid;
  p_start date := (p_body ->> 'period_start')::date; p_end date := (p_body ->> 'period_end')::date;
  ded numeric; breaches numeric; tasks_n int; late_n int; score numeric; r record; ncr jsonb;
BEGIN
  PERFORM public.advanced_ops_require('vendor_sla');
  IF NOT (public.app_actor_is_system_admin() OR public.app_actor_is_admin('contractors', 'edit')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(sum(amount), 0), coalesce(sum(breach_units), 0) INTO ded, breaches
    FROM public.vendor_sla_deductions
   WHERE party_id = party AND period_start = p_start AND period_end = p_end AND status <> 'waived';
  SELECT count(*), count(*) FILTER (WHERE coalesce(sla_end_date, CURRENT_DATE)
      > coalesce(due_date, sla_target_date)) INTO tasks_n, late_n
    FROM public.task_instances
   WHERE external_party_id = party AND coalesce(due_date, sla_target_date) BETWEEN p_start AND p_end;
  -- DOM-29: repeat NCRs of this party in the period feed the score.
  ncr := public.vendor_scorecard_ncr_feed(party, p_start, p_end);
  score := greatest(0, least(100, 100 - least(60, breaches * 2)
    - CASE WHEN tasks_n > 0 THEN round(40.0 * late_n / tasks_n) ELSE 0 END
    - (ncr ->> 'ncr_penalty')::numeric));
  INSERT INTO public.vendor_scorecards AS x
    (party_id, period_start, period_end, period_type, score, grade, deductions_total, currency,
     metrics, generated_by)
  VALUES (party, p_start, p_end,
    coalesce(nullif(p_body ->> 'period_type', ''),
      public.advanced_ops_cfg() -> 'vendor_sla' ->> 'scorecard_period', 'monthly'),
    score, CASE WHEN score >= 90 THEN 'A' WHEN score >= 75 THEN 'B' WHEN score >= 60 THEN 'C' ELSE 'D' END,
    ded, coalesce(nullif(p_body ->> 'currency', ''), 'LYD'),
    jsonb_build_object('tasks', tasks_n, 'late_tasks', late_n, 'breach_units', breaches,
      'deductions_total', ded) || ncr, public.app_actor())
  ON CONFLICT (party_id, period_start, period_end) DO UPDATE
    SET score = EXCLUDED.score, grade = EXCLUDED.grade, deductions_total = EXCLUDED.deductions_total,
        metrics = EXCLUDED.metrics, generated_by = EXCLUDED.generated_by, generated_at = clock_timestamp()
  RETURNING x.* INTO r;
  PERFORM public.log_audit_write('vendor_scorecard_generate', 'vendor_scorecard', r.id::text,
    NULL, to_jsonb(r), nullif(p_body ->> 'reason', ''));
  RETURN to_jsonb(r);
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['vendor_scorecard_ncr_feed(uuid,date,date)',
                           'vendor_scorecard_generate(jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer','pmis_definer','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- DOM-29 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['vendor_scorecard_generate','vendor_scorecard_ncr_feed'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['vendor_scorecard_generate'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
