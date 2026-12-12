-- 2000_alert_date_overdue: the date_approaching alert (L5, 0700) can also fire for dates that are already past (m048, F4 follow-up 2: overdue notifications).
-- Mirror: db/sql/2000_alert_date_overdue.sql (kept identical to prisma/migrations/2000_alert_date_overdue/migration.sql).
--
--   date_approaching gains one optional param overdue_days 0..365 (default 0 = today's behaviour, nothing changes for saved rules). With it the rule fires
--   for every current approved record of the register whose date field falls from overdue_days days ago up to days_before days ahead. The journal is the one
--   of 0342 (once per record and date), so an overdue record notifies once, not every day. {{days}} is the days left, negative when the date is past.
--   Same mechanism and same table as L5: no new kind, no new table, no grant, no role, no permission change.
--
-- alert_rule_params_errs() and alert_rules_run() are accumulating objects: patched in place and idempotently, with an explicit error when an anchor is missing.

-- 1. the params check: overdue_days is allowed and validated (0..365)
DO $$
DECLARE def text; a1 text; a2 text; new_def text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('overdue_days' IN def) = 0 THEN
    a1 := 'p_params - ''register_key'' - ''date_field'' - ''days_before'' <> ''{}''::jsonb';
    IF position(a1 IN def) = 0 THEN RAISE EXCEPTION 'alert_rule_params_errs: the date_approaching params anchor was not found'; END IF;
    new_def := replace(def, a1, 'p_params - ''register_key'' - ''date_field'' - ''days_before'' - ''overdue_days'' <> ''{}''::jsonb');
    a2 := 'IF coalesce(p_params ->> ''days_before'', '''') !~';
    IF position(a2 IN new_def) = 0 THEN RAISE EXCEPTION 'alert_rule_params_errs: the days_before anchor was not found'; END IF;
    new_def := replace(new_def, a2, 'IF p_params ? ''overdue_days'' AND (coalesce(p_params ->> ''overdue_days'', '''') !~ ''^[0-9]+$'' OR NOT ((p_params ->> ''overdue_days'')::int BETWEEN 0 AND 365)) THEN
      errs := errs || jsonb_build_object(''path'', ''/params/overdue_days'', ''code'', ''invalid'', ''message'', ''overdue_days is 0 to 365.'');
    END IF;
    ' || a2);
    EXECUTE new_def;
  END IF;
END $$;

-- 2. the daily evaluation: the window starts overdue_days days back (0 when absent)
DO $$
DECLARE def text; a text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('overdue_days' IN def) = 0 THEN
    a := '::date BETWEEN d AND d + (r.params ->> ''days_before'')::int ELSE false END';
    IF position(a IN def) = 0 THEN RAISE EXCEPTION 'alert_rules_run: the date_approaching window anchor was not found'; END IF;
    EXECUTE replace(def, a, '::date BETWEEN d - coalesce(nullif(r.params ->> ''overdue_days'', '''')::int, 0) AND d + (r.params ->> ''days_before'')::int ELSE false END');
  END IF;
END $$;
