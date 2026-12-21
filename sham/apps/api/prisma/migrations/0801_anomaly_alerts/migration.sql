-- 0801_anomaly_alerts: three anomaly kinds for the generic alert rules (0342), notifications only (dashboard item 6 of the 20-item list, contract 0.15.801).
-- Mirror: db/sql/800_anomaly_alerts.sql (kept identical to prisma/migrations/0801_anomaly_alerts/migration.sql).
--
--   region_progress_drop        {points 0.1..100 default 2, days 1..90 default 7}  fires for every region whose latest regional progress snapshot
--                               (progress_snapshots, same weight set) is at least `points` percentage points below the snapshot `days` days earlier.
--                               The latest snapshot must be at most `days` days old. period: the working week (Sunday), target: the region id.
--                               Placeholders: {{region}}, {{from}} (earlier %), {{to}} (latest %), {{drop}} (points lost), {{days}}.
--   stuck_site                  {days 1..365 default 14}  fires for every active In Progress site that still has open tasks and whose own row and
--                               tasks have not changed for `days` days. period: the working week, target: the site id (a reminder each week while it stays stuck).
--                               Placeholders: {{site}} (code and name), {{region}}, {{days}} (days without a change).
--   contractor_rejection_spike  {days 1..90 default 7, min_rejections 1..1000 default 3, factor 1..100 default 2}  fires for every company whose tasks
--                               were returned (audit action task_reject) at least `min_rejections` times in the last `days` days and at least `factor` times
--                               as often as in the `days` days before. period: the working week, target: the company id.
--                               Placeholders: {{contractor}}, {{count}} (returns in the window), {{previous}} (returns in the window before), {{days}}.
--
-- The kind list of the table, alert_rule_params_errs() and alert_rules_run() are accumulating objects: each is patched in place and idempotently (the
-- stored text is extended at anchors that do not assume indentation), so kinds added by other migrations stay. Audience, templates, the journal
-- (alert_rule_fires) and the mail rule are those of 0342. Nothing new is stored: no table, no reset-plan change, no role grant widened.

-- 1. the closed kind list of the table
DO $$
DECLARE cname text; def text;
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO cname, def FROM pg_constraint c
   WHERE c.conrelid = 'public.alert_rules'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%record_idle%' LIMIT 1;
  IF cname IS NULL THEN RAISE EXCEPTION 'alert_rules: the kind check was not found'; END IF;
  IF position('region_progress_drop' IN def) = 0 THEN
    IF position('''record_idle''' IN def) = 0 THEN RAISE EXCEPTION 'alert_rules: the kind list anchor was not found'; END IF;
    EXECUTE format('ALTER TABLE public.alert_rules DROP CONSTRAINT %I', cname);
    EXECUTE format('ALTER TABLE public.alert_rules ADD CONSTRAINT %I %s', cname,
                   replace(def, '''record_idle''', '''record_idle'', ''region_progress_drop'', ''stuck_site'', ''contractor_rejection_spike'''));
  END IF;
END $$;

-- 2. the params check
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('region_progress_drop' IN def) = 0 THEN
    ins := $ins$ELSIF p_kind = 'region_progress_drop' THEN
    IF p_params - 'points' - 'days' <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'This kind takes only points and days.');
    END IF;
    IF p_params ? 'points' AND (jsonb_typeof(p_params -> 'points') <> 'number' OR NOT ((p_params ->> 'points')::numeric BETWEEN 0.1 AND 100)) THEN
      errs := errs || jsonb_build_object('path', '/params/points', 'code', 'invalid', 'message', 'points is 0.1 to 100.');
    END IF;
    IF p_params ? 'days' AND (coalesce(p_params ->> 'days', '') !~ '^[0-9]+$' OR NOT ((p_params ->> 'days')::numeric BETWEEN 1 AND 90)) THEN
      errs := errs || jsonb_build_object('path', '/params/days', 'code', 'invalid', 'message', 'days is 1 to 90.');
    END IF;
  ELSIF p_kind = 'stuck_site' THEN
    IF p_params - 'days' <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'This kind takes only days.');
    END IF;
    IF p_params ? 'days' AND (coalesce(p_params ->> 'days', '') !~ '^[0-9]+$' OR NOT ((p_params ->> 'days')::numeric BETWEEN 1 AND 365)) THEN
      errs := errs || jsonb_build_object('path', '/params/days', 'code', 'invalid', 'message', 'days is 1 to 365.');
    END IF;
  ELSIF p_kind = 'contractor_rejection_spike' THEN
    IF p_params - 'days' - 'min_rejections' - 'factor' <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'This kind takes only days, min_rejections and factor.');
    END IF;
    IF p_params ? 'days' AND (coalesce(p_params ->> 'days', '') !~ '^[0-9]+$' OR NOT ((p_params ->> 'days')::numeric BETWEEN 1 AND 90)) THEN
      errs := errs || jsonb_build_object('path', '/params/days', 'code', 'invalid', 'message', 'days is 1 to 90.');
    END IF;
    IF p_params ? 'min_rejections' AND (coalesce(p_params ->> 'min_rejections', '') !~ '^[0-9]+$' OR NOT ((p_params ->> 'min_rejections')::numeric BETWEEN 1 AND 1000)) THEN
      errs := errs || jsonb_build_object('path', '/params/min_rejections', 'code', 'invalid', 'message', 'min_rejections is 1 to 1000.');
    END IF;
    IF p_params ? 'factor' AND (jsonb_typeof(p_params -> 'factor') <> 'number' OR NOT ((p_params ->> 'factor')::numeric BETWEEN 1 AND 100)) THEN
      errs := errs || jsonb_build_object('path', '/params/factor', 'code', 'invalid', 'message', 'factor is 1 to 100.');
    END IF;
  $ins$;
    IF regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rule_params_errs: the unknown-kind anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', ins || 'ELSE\1');
  END IF;
END $$;

-- 3. the daily evaluation
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('region_progress_drop' IN def) = 0 THEN
    ins := $ins$ELSIF r.kind = 'region_progress_drop' THEN
      FOR c IN SELECT rg.id AS rid, rg.name_en AS nen, coalesce(rg.name_ar, rg.name_en) AS nar,
                      cur.actual_pct AS now_pct, prev.actual_pct AS before_pct, prev.actual_pct - cur.actual_pct AS lost
               FROM public.regions rg
               JOIN LATERAL (SELECT ps.actual_pct, ps.weight_set_id, ps.snapshot_date FROM public.progress_snapshots ps
                              WHERE ps.region_id = rg.id AND NOT ps.is_global AND ps.snapshot_date <= d
                              ORDER BY ps.snapshot_date DESC LIMIT 1) cur
                 ON cur.snapshot_date > d - coalesce(nullif(r.params ->> 'days', '')::int, 7)
               JOIN LATERAL (SELECT ps.actual_pct FROM public.progress_snapshots ps
                              WHERE ps.region_id = rg.id AND NOT ps.is_global AND ps.weight_set_id IS NOT DISTINCT FROM cur.weight_set_id
                                AND ps.snapshot_date <= cur.snapshot_date - coalesce(nullif(r.params ->> 'days', '')::int, 7)
                              ORDER BY ps.snapshot_date DESC LIMIT 1) prev ON true
               WHERE prev.actual_pct - cur.actual_pct >= coalesce(nullif(r.params ->> 'points', '')::numeric, 2)
               ORDER BY rg.id LOOP
        t_en := replace(replace(replace(replace(replace(r.title_en, '{{region}}', c.nen), '{{from}}', round(c.before_pct, 1)::text), '{{to}}', round(c.now_pct, 1)::text), '{{drop}}', round(c.lost, 1)::text), '{{days}}', coalesce(nullif(r.params ->> 'days', ''), '7'));
        t_ar := replace(replace(replace(replace(replace(r.title_ar, '{{region}}', c.nar), '{{from}}', round(c.before_pct, 1)::text), '{{to}}', round(c.now_pct, 1)::text), '{{drop}}', round(c.lost, 1)::text), '{{days}}', coalesce(nullif(r.params ->> 'days', ''), '7'));
        b_en := replace(replace(replace(replace(replace(r.body_en, '{{region}}', c.nen), '{{from}}', round(c.before_pct, 1)::text), '{{to}}', round(c.now_pct, 1)::text), '{{drop}}', round(c.lost, 1)::text), '{{days}}', coalesce(nullif(r.params ->> 'days', ''), '7'));
        b_ar := replace(replace(replace(replace(replace(r.body_ar, '{{region}}', c.nar), '{{from}}', round(c.before_pct, 1)::text), '{{to}}', round(c.now_pct, 1)::text), '{{drop}}', round(c.lost, 1)::text), '{{days}}', coalesce(nullif(r.params ->> 'days', ''), '7'));
        n := n + public.alert_rule_notify(r.id, 'week:' || wk::text, c.rid::text, c.rid,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/dashboard'), 'dashboard');
      END LOOP;
    ELSIF r.kind = 'stuck_site' THEN
      FOR c IN SELECT s.id AS sid, s.region_id AS rid, s.site_code || ' ' || coalesce(s.name, '') AS label,
                      rg.name_en AS nen, coalesce(rg.name_ar, rg.name_en) AS nar, (d - x.last_change::date) AS idle
               FROM public.sites s
               JOIN public.regions rg ON rg.id = s.region_id
               CROSS JOIN LATERAL (SELECT greatest(s.updated_at, coalesce((SELECT max(t.updated_at) FROM public.task_instances t WHERE t.site_id = s.id), s.updated_at)) AS last_change) x
               WHERE s.is_active AND s.overall_status::text = 'in_progress'
                 AND EXISTS (SELECT 1 FROM public.task_instances t2 WHERE t2.site_id = s.id AND t2.state::text NOT IN ('approved', 'na', 'skipped'))
                 AND x.last_change::date <= d - coalesce(nullif(r.params ->> 'days', '')::int, 14)
               ORDER BY s.site_code LOOP
        t_en := replace(replace(replace(r.title_en, '{{site}}', btrim(c.label)), '{{region}}', c.nen), '{{days}}', c.idle::text);
        t_ar := replace(replace(replace(r.title_ar, '{{site}}', btrim(c.label)), '{{region}}', c.nar), '{{days}}', c.idle::text);
        b_en := replace(replace(replace(r.body_en, '{{site}}', btrim(c.label)), '{{region}}', c.nen), '{{days}}', c.idle::text);
        b_ar := replace(replace(replace(r.body_ar, '{{site}}', btrim(c.label)), '{{region}}', c.nar), '{{days}}', c.idle::text);
        n := n + public.alert_rule_notify(r.id, 'week:' || wk::text, c.sid::text, c.rid,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/sites/' || c.sid::text), 'sites');
      END LOOP;
    ELSIF r.kind = 'contractor_rejection_spike' THEN
      FOR c IN SELECT p.id AS pid, p.name AS pname, w.recent, w.prior
               FROM public.external_parties p
               CROSS JOIN LATERAL (
                 SELECT count(*) FILTER (WHERE a.at >= d - coalesce(nullif(r.params ->> 'days', '')::int, 7))::int AS recent,
                        count(*) FILTER (WHERE a.at < d - coalesce(nullif(r.params ->> 'days', '')::int, 7))::int AS prior
                 FROM public.audit_log a
                 JOIN public.task_instances ti ON a.entity_type = 'task' AND ti.id::text = a.entity_id
                 WHERE a.action = 'task_reject' AND ti.external_party_id = p.id
                   AND a.at >= d - 2 * coalesce(nullif(r.params ->> 'days', '')::int, 7)) w
               WHERE p.is_active
                 AND w.recent >= coalesce(nullif(r.params ->> 'min_rejections', '')::int, 3)
                 AND w.recent >= coalesce(nullif(r.params ->> 'factor', '')::numeric, 2) * w.prior
               ORDER BY p.name LOOP
        t_en := replace(replace(replace(replace(r.title_en, '{{contractor}}', coalesce(c.pname, '')), '{{count}}', c.recent::text), '{{previous}}', c.prior::text), '{{days}}', coalesce(nullif(r.params ->> 'days', ''), '7'));
        t_ar := replace(replace(replace(replace(r.title_ar, '{{contractor}}', coalesce(c.pname, '')), '{{count}}', c.recent::text), '{{previous}}', c.prior::text), '{{days}}', coalesce(nullif(r.params ->> 'days', ''), '7'));
        b_en := replace(replace(replace(replace(r.body_en, '{{contractor}}', coalesce(c.pname, '')), '{{count}}', c.recent::text), '{{previous}}', c.prior::text), '{{days}}', coalesce(nullif(r.params ->> 'days', ''), '7'));
        b_ar := replace(replace(replace(replace(r.body_ar, '{{contractor}}', coalesce(c.pname, '')), '{{count}}', c.recent::text), '{{previous}}', c.prior::text), '{{days}}', coalesce(nullif(r.params ->> 'days', ''), '7'));
        n := n + public.alert_rule_notify(r.id, 'week:' || wk::text, c.pid::text, NULL,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/registers/contractors'), 'contractors');
      END LOOP;
    $ins$;
    IF regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rules_run: the loop end anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', ins || '\1');
  END IF;
END $$;
