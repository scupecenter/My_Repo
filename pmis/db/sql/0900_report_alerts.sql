-- 0900_report_alerts: report and PMO alerts on the general alert-rules engine (R1-3; items #672, #834; Path B).
-- Mirror: db/sql/0900_report_alerts.sql (kept identical to prisma/migrations/0900_report_alerts/migration.sql).
--
-- WHAT. The general alert-rules engine (0342, extended by 1477) gains the report and PMO kinds (m-19, P1-9), with the
-- pending period (m-20), the cooldown after a hit (m-21), the hit log (m-22) and the notification channel per alert
-- (m-23) built into the engine itself, so every kind gets them the same way:
--   * kinds: `report_threshold` (a register count crossing a threshold), `pmo_evm_variance`, `pmo_risk_threshold`,
--     `pmo_budget_overrun`, `pmo_capacity_crisis` (all four read one metric from the J-1/J-3 dictionary through
--     `pmo_metrics_get`), `pmo_gate_due` and `pmo_benefits_review_due` (a count of gates / benefit reviews due inside a
--     window). The kind CHECK is extended dynamically (the current list is read from the live constraint), so later
--     kinds added by other migrations are kept.
--   * params per kind (validated by `alert_rule_params_errs`): metric/op/value, pending_minutes 0..1440 (default 0,
--     fire at once), cooldown_hours 1..720 (default 24), channels in_app|mail|both (default in_app), scope for the
--     PMO metric kinds, source for report_threshold, window_days 1..365 (default 7) for the two due kinds.
--   * pending and cooldown: `report_alert_fire_check` starts the pending clock on the first true evaluation, fires only
--     once the condition has held for pending_minutes, records the hit in `report_alert_hits`, and blocks any re-fire
--     inside cooldown_hours. `report_alert_pending` is the clock; both tables are classified in the data reset
--     (hits are a log, pending rows are deleted).
--   * channels (m-23): the alert mode hint (in_app|mail|both) is recorded on the hit; actual delivery is
--     decided once by the notifications engine matrix (in-app/push/email/SMS/WhatsApp), quiet hours and
--     prefs, through notify_emit / alert_rule_notify. No second mail row is written here.
--   * report_threshold measurement: `report_threshold_measure` counts the source register when the source names a bare
--     register table that exists (`src_<key>` or `<key>`); a filtered view, an unknown source or any metric other than
--     `count` returns NULL and never fires — never a wrong number. A column metric is evaluated only by a caller that
--     hands the measured value in (`report_schedule_alert_evaluate`).
--   * PMO metric kinds evaluate through `pmo_metrics_get(scope, metric, today)` only when the dictionary exists and a
--     value exists for today; otherwise the rule is in the visible `awaiting_source` state and the skip is logged
--     (audit `alert_rule_skip`, once per rule, day and reason). Gate-due reads `pmo_gates` only when the table exists, using
--     the first due-date column it finds (due_date, gate_date, planned_date, target_date) and excluding completed gates
--     when a status column exists. Benefits-review-due reads `pmo_benefit_reviews.next_review_date` (J-1) when the table
--     exists. Until the J-1/J-3 objects land, every PMO kind is visibly `awaiting_source` (Settings > Alert rules,
--     `report_alert_source_state`) and each skipped run is logged — the rules can be created now and start
--     firing the day the content lands.
--   * the schedule alert slot (0896, m-19 fallback): `report_schedule_alert_evaluate(schedule_id, row_count)` evaluates
--     the slot stored on the schedule after a run and notifies the schedule owner; the notification kind is the
--     established `alert_rule` (no dedicated kind exists yet — R1-1's kinds may add one later).

-- The one report_alert_hits definition for every alert mode (instant, scheduled, condition):
-- this carrier (#3989, migration 0900) is its sole definition and merges before #3942 and #3927,
-- which only write/read it. Mode-specific columns stay
-- nullable; value is jsonb in every mode; delivery is through notify_emit, never a raw insert.
CREATE TABLE IF NOT EXISTS report_alert_hits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mode text NOT NULL DEFAULT 'instant' CHECK (mode IN ('instant', 'scheduled', 'condition')),
  alert_key text NULL,
  report_key text NULL,
  rule uuid NULL,
  target text NULL,
  condition_id uuid NULL,
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  previous_value numeric NULL,
  pct_change numeric NULL,
  matched jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'muted', 'throttled', 'rate_limited', 'fired')),
  channels text NULL,
  channel text NULL,
  recipients jsonb NOT NULL DEFAULT '[]'::jsonb,
  evaluated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  fired_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  muted_until timestamptz NULL,
  note text NULL
);
CREATE INDEX IF NOT EXISTS report_alert_hits_key_idx ON report_alert_hits (alert_key, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS report_alert_hits_report_idx ON report_alert_hits (report_key, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS report_alert_hits_rule_idx ON report_alert_hits (rule, target, fired_at DESC);
CREATE INDEX IF NOT EXISTS report_alert_hits_condition ON report_alert_hits (condition_id, created_at DESC);
ALTER TABLE report_alert_hits ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_alert_hits FORCE ROW LEVEL SECURITY;
ALTER TABLE report_alert_hits OWNER TO pmis_definer;
REVOKE ALL ON report_alert_hits FROM PUBLIC;
GRANT ALL ON report_alert_hits TO pmis_definer;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_alert_hits' AND policyname = 'report_alert_hits_door') THEN
    CREATE POLICY report_alert_hits_door ON report_alert_hits FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

CREATE TABLE public.report_alert_pending (
  rule uuid NOT NULL,
  target text NOT NULL,
  first_true_at timestamptz NOT NULL DEFAULT now(),
  last_value numeric,
  PRIMARY KEY (rule, target)
);
ALTER TABLE public.report_alert_pending ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_alert_pending FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_alert_pending' AND policyname = 'report_alert_pending_door') THEN
    CREATE POLICY report_alert_pending_door ON public.report_alert_pending FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- The shared param checks for the new kinds: op, value, pending, cooldown, channels.
CREATE OR REPLACE FUNCTION report_alert_common_errs(p_params jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb;
BEGIN
  IF NOT (p_params ->> 'op' IN ('gt', 'gte', 'lt', 'lte')) THEN
    errs := errs || jsonb_build_object('path', '/params/op', 'code', 'invalid', 'message', 'op is gt, gte, lt or lte.');
  END IF;
  IF jsonb_typeof(p_params -> 'value') <> 'number' THEN
    errs := errs || jsonb_build_object('path', '/params/value', 'code', 'invalid', 'message', 'value is a number.');
  END IF;
  IF (p_params ? 'pending_minutes') AND ((p_params ->> 'pending_minutes') !~ '^[0-9]+$' OR (p_params ->> 'pending_minutes')::int NOT BETWEEN 0 AND 1440) THEN
    errs := errs || jsonb_build_object('path', '/params/pending_minutes', 'code', 'invalid', 'message', 'pending_minutes is 0 to 1440.');
  END IF;
  IF (p_params ? 'cooldown_hours') AND ((p_params ->> 'cooldown_hours') !~ '^[0-9]+$' OR (p_params ->> 'cooldown_hours')::int NOT BETWEEN 1 AND 720) THEN
    errs := errs || jsonb_build_object('path', '/params/cooldown_hours', 'code', 'invalid', 'message', 'cooldown_hours is 1 to 720.');
  END IF;
  IF (p_params ? 'channels') AND NOT (p_params ->> 'channels' IN ('in_app', 'mail', 'both')) THEN
    errs := errs || jsonb_build_object('path', '/params/channels', 'code', 'invalid', 'message', 'channels is in_app, mail or both.');
  END IF;
  IF (p_params ? 'scope') AND (length(btrim(coalesce(p_params ->> 'scope', ''))) NOT BETWEEN 1 AND 200 OR (p_params ->> 'scope') !~ '^[a-zA-Z0-9_:/.-]{1,200}$') THEN
    errs := errs || jsonb_build_object('path', '/params/scope', 'code', 'invalid', 'message', 'scope is a scope key up to 200 chars.');
  END IF;
  RETURN errs;
END $$;

CREATE OR REPLACE FUNCTION report_alert_compare(p_op text, p_value numeric, p_threshold numeric) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_op WHEN 'gt' THEN p_value > p_threshold WHEN 'gte' THEN p_value >= p_threshold
    WHEN 'lt' THEN p_value < p_threshold WHEN 'lte' THEN p_value <= p_threshold ELSE false END;
$$;

-- Pending then cooldown, then the hit: true only when the condition has held for pending_minutes and no hit fired
-- inside cooldown_hours. For a schedule-slot alert, `rule` holds the schedule id (no alert_rules row exists).
CREATE OR REPLACE FUNCTION report_alert_fire_check(p_rule uuid, p_target text, p_value numeric, p_channels text, p_pending_minutes int, p_cooldown_hours int) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE first timestamptz; aud text; rcpt text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.report_alert_hits h WHERE h.rule = p_rule AND h.target = p_target
             AND h.fired_at > now() - make_interval(hours => coalesce(p_cooldown_hours, 24))) THEN
    RETURN false;
  END IF;
  INSERT INTO public.report_alert_pending (rule, target, first_true_at, last_value)
  VALUES (p_rule, p_target, now(), p_value) ON CONFLICT (rule, target) DO UPDATE SET last_value = EXCLUDED.last_value;
  SELECT first_true_at INTO first FROM public.report_alert_pending WHERE rule = p_rule AND target = p_target;
  IF first > now() - make_interval(mins => coalesce(p_pending_minutes, 0)) THEN RETURN false; END IF;
  DELETE FROM public.report_alert_pending WHERE rule = p_rule AND target = p_target;
  SELECT CASE WHEN r.audience ->> 'type' = 'system_admin' THEN 'system_admin' ELSE 'module:' || (r.audience ->> 'module') END
    INTO aud FROM public.alert_rules r WHERE r.id = p_rule;
  rcpt := coalesce(aud, 'schedule owner');
  INSERT INTO public.report_alert_hits (mode, rule, target, value, channels, recipients, status)
  VALUES ('scheduled', p_rule, p_target, to_jsonb(p_value), coalesce(p_channels, 'in_app'), jsonb_build_array(rcpt), 'fired');
  RETURN true;
END $$;

-- Delivery is through the one notifications engine only: alert_rule_notify emits in-app and the
-- type x method matrix (with quiet hours, prefs, digest and escalation) decides email/SMS/WhatsApp/push.
-- The channels parameter stays as the alert mode hint recorded on the hit; it never writes a second row.

-- Measure a report threshold: the count of the source register when the source names a bare table that exists;
-- NULL for a filtered view, an unknown source or any other metric — never a wrong number.
CREATE OR REPLACE FUNCTION report_threshold_measure(p_source text, p_metric text) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE tbl text; v bigint;
BEGIN
  IF p_metric <> 'count' OR p_source IS NULL OR btrim(p_source) = '' THEN RETURN NULL; END IF;
  tbl := regexp_replace(btrim(p_source), '^src_', '');
  IF tbl !~ '^[a-z][a-z0-9_]{0,59}$' OR to_regclass('public.' || tbl) IS NULL THEN RETURN NULL; END IF;
  EXECUTE format('SELECT count(*) FROM public.%I', tbl) INTO v;
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  -- any failure to measure means no fire, never a wrong number
  RETURN NULL;
END $$;

-- One report_threshold rule: measure, compare, pending/cooldown, notify (in-app, plus mail when the channels say so).
CREATE OR REPLACE FUNCTION report_threshold_run(p_rule public.alert_rules, p_day date) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE measured numeric; tgt text; fired int := 0; t_en text; t_ar text; b_en text; b_ar text; ch text;
BEGIN
  measured := public.report_threshold_measure(p_rule.params ->> 'source', coalesce(p_rule.params ->> 'metric', 'count'));
  IF measured IS NULL THEN
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END IF;
  tgt := coalesce(p_rule.params ->> 'source', 'report');
  IF NOT public.report_alert_compare(p_rule.params ->> 'op', measured, (p_rule.params ->> 'value')::numeric) THEN
    DELETE FROM public.report_alert_pending WHERE rule = p_rule.id AND target = tgt;
    RETURN 0;
  END IF;
  ch := coalesce(p_rule.params ->> 'channels', 'in_app');
  IF NOT public.report_alert_fire_check(p_rule.id, tgt, measured, ch,
      (p_rule.params ->> 'pending_minutes')::int, (p_rule.params ->> 'cooldown_hours')::int) THEN RETURN 0; END IF;
  t_en := replace(replace(replace(p_rule.title_en, '{{value}}', measured::text), '{{metric}}', coalesce(p_rule.params ->> 'metric', 'count')), '{{source}}', tgt);
  t_ar := replace(replace(replace(p_rule.title_ar, '{{value}}', measured::text), '{{metric}}', coalesce(p_rule.params ->> 'metric', 'count')), '{{source}}', tgt);
  b_en := replace(replace(replace(p_rule.body_en, '{{value}}', measured::text), '{{metric}}', coalesce(p_rule.params ->> 'metric', 'count')), '{{source}}', tgt);
  b_ar := replace(replace(replace(p_rule.body_ar, '{{value}}', measured::text), '{{metric}}', coalesce(p_rule.params ->> 'metric', 'count')), '{{source}}', tgt);
  fired := public.alert_rule_notify(p_rule.id, 'day:' || p_day::text, tgt, NULL,
    jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
    coalesce(p_rule.link, '/reports/library'), 'reports');
  RETURN fired;
END $$;

-- One PMO metric rule (EVM variance, risk threshold, budget overrun, capacity crisis): the value comes from the
-- dictionary for today; no dictionary or no value today means the visible awaiting_source state plus a skip log row.
CREATE OR REPLACE FUNCTION report_pmo_metric_run(p_rule public.alert_rules, p_day date) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE measured numeric; tgt text; fired int := 0; t_en text; t_ar text; b_en text; b_ar text; ch text;
BEGIN
  IF to_regclass('public.pmo_metric_definitions') IS NULL THEN
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END IF;
  BEGIN
    EXECUTE 'SELECT public.pmo_metrics_get($1, $2, $3)'
      INTO measured USING p_rule.params ->> 'scope', p_rule.params ->> 'metric', p_day;
  EXCEPTION WHEN OTHERS THEN
    -- the dictionary or the metric is absent or mismatched: log the skip, never abort the daily job
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END;
  IF measured IS NULL THEN
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'no_value_today');
    RETURN 0;
  END IF;
  tgt := coalesce(p_rule.params ->> 'scope', p_rule.params ->> 'metric');
  IF NOT public.report_alert_compare(p_rule.params ->> 'op', measured, (p_rule.params ->> 'value')::numeric) THEN
    DELETE FROM public.report_alert_pending WHERE rule = p_rule.id AND target = tgt;
    RETURN 0;
  END IF;
  ch := coalesce(p_rule.params ->> 'channels', 'in_app');
  IF NOT public.report_alert_fire_check(p_rule.id, tgt, measured, ch,
      (p_rule.params ->> 'pending_minutes')::int, (p_rule.params ->> 'cooldown_hours')::int) THEN RETURN 0; END IF;
  t_en := replace(replace(replace(p_rule.title_en, '{{value}}', measured::text), '{{metric}}', p_rule.params ->> 'metric'), '{{scope}}', coalesce(p_rule.params ->> 'scope', ''));
  t_ar := replace(replace(replace(p_rule.title_ar, '{{value}}', measured::text), '{{metric}}', p_rule.params ->> 'metric'), '{{scope}}', coalesce(p_rule.params ->> 'scope', ''));
  b_en := replace(replace(replace(p_rule.body_en, '{{value}}', measured::text), '{{metric}}', p_rule.params ->> 'metric'), '{{scope}}', coalesce(p_rule.params ->> 'scope', ''));
  b_ar := replace(replace(replace(p_rule.body_ar, '{{value}}', measured::text), '{{metric}}', p_rule.params ->> 'metric'), '{{scope}}', coalesce(p_rule.params ->> 'scope', ''));
  fired := public.alert_rule_notify(p_rule.id, 'day:' || p_day::text, tgt, NULL,
    jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
    coalesce(p_rule.link, '/reports/library'), 'reports');
  RETURN fired;
END $$;

-- One gate-due rule: the count of gates due inside window_days (default 7). Awaiting_source (logged) until pmo_gates lands
-- with a due-date column; the value is the count that fires.
CREATE OR REPLACE FUNCTION report_pmo_gate_run(p_rule public.alert_rules, p_day date) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE due_col text; cnt bigint := 0; win int; fired int := 0; t_en text; t_ar text; b_en text; b_ar text; ch text;
BEGIN
  IF to_regclass('public.pmo_gates') IS NULL THEN
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END IF;
  SELECT c.column_name INTO due_col FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.table_name = 'pmo_gates'
      AND c.column_name IN ('due_date', 'gate_date', 'planned_date', 'target_date')
    ORDER BY array_position(ARRAY['due_date', 'gate_date', 'planned_date', 'target_date'], c.column_name) LIMIT 1;
  IF due_col IS NULL THEN
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END IF;
  win := coalesce((p_rule.params ->> 'window_days')::int, 7);
  BEGIN
    EXECUTE format('SELECT count(*) FROM public.pmo_gates WHERE %I <= $1 AND %I IS NOT NULL'
      || CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'pmo_gates' AND column_name = 'status')
              THEN ' AND (status IS NULL OR status NOT IN (''completed'', ''passed'', ''done'', ''closed''))' ELSE '' END,
      due_col, due_col) INTO cnt USING p_day + make_interval(days => win);
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END;
  IF NOT public.report_alert_compare(p_rule.params ->> 'op', cnt, (p_rule.params ->> 'value')::numeric) THEN
    DELETE FROM public.report_alert_pending WHERE rule = p_rule.id AND target = 'gates';
    RETURN 0;
  END IF;
  ch := coalesce(p_rule.params ->> 'channels', 'in_app');
  IF NOT public.report_alert_fire_check(p_rule.id, 'gates', cnt, ch,
      (p_rule.params ->> 'pending_minutes')::int, (p_rule.params ->> 'cooldown_hours')::int) THEN RETURN 0; END IF;
  t_en := replace(replace(p_rule.title_en, '{{value}}', cnt::text), '{{days}}', win::text);
  t_ar := replace(replace(p_rule.title_ar, '{{value}}', cnt::text), '{{days}}', win::text);
  b_en := replace(replace(p_rule.body_en, '{{value}}', cnt::text), '{{days}}', win::text);
  b_ar := replace(replace(p_rule.body_ar, '{{value}}', cnt::text), '{{days}}', win::text);
  fired := public.alert_rule_notify(p_rule.id, 'day:' || p_day::text, 'gates', NULL,
    jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
    coalesce(p_rule.link, '/reports/library'), 'reports');
  RETURN fired;
END $$;

-- One benefits-review-due rule: the count of benefit reviews due inside window_days (default 7), on the J-1 table.
CREATE OR REPLACE FUNCTION report_pmo_benefits_run(p_rule public.alert_rules, p_day date) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cnt bigint := 0; win int; fired int := 0; t_en text; t_ar text; b_en text; b_ar text; ch text;
BEGIN
  IF to_regclass('public.pmo_benefit_reviews') IS NULL THEN
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'pmo_benefit_reviews' AND column_name = 'next_review_date') THEN
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END IF;
  win := coalesce((p_rule.params ->> 'window_days')::int, 7);
  BEGIN
    SELECT count(*) INTO cnt FROM public.pmo_benefit_reviews
      WHERE next_review_date IS NOT NULL AND next_review_date <= p_day + make_interval(days => win)
        AND (outcome IS NULL OR outcome NOT IN ('completed', 'closed'));
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END;
  IF NOT public.report_alert_compare(p_rule.params ->> 'op', cnt, (p_rule.params ->> 'value')::numeric) THEN
    DELETE FROM public.report_alert_pending WHERE rule = p_rule.id AND target = 'benefits';
    RETURN 0;
  END IF;
  ch := coalesce(p_rule.params ->> 'channels', 'in_app');
  IF NOT public.report_alert_fire_check(p_rule.id, 'benefits', cnt, ch,
      (p_rule.params ->> 'pending_minutes')::int, (p_rule.params ->> 'cooldown_hours')::int) THEN RETURN 0; END IF;
  t_en := replace(replace(p_rule.title_en, '{{value}}', cnt::text), '{{days}}', win::text);
  t_ar := replace(replace(p_rule.title_ar, '{{value}}', cnt::text), '{{days}}', win::text);
  b_en := replace(replace(p_rule.body_en, '{{value}}', cnt::text), '{{days}}', win::text);
  b_ar := replace(replace(p_rule.body_ar, '{{value}}', cnt::text), '{{days}}', win::text);
  fired := public.alert_rule_notify(p_rule.id, 'day:' || p_day::text, 'benefits', NULL,
    jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
    coalesce(p_rule.link, '/reports/library'), 'reports');
  RETURN fired;
END $$;

-- The schedule alert slot (0896, m-19 fallback): evaluate the slot stored on the schedule after a run, with the
-- row count the run produced. Notifies the schedule owner (kind alert_rule, the established kind); true when fired.
CREATE OR REPLACE FUNCTION report_schedule_alert_evaluate(p_schedule_id uuid, p_row_count bigint) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE x jsonb; al jsonb; owner uuid; nm text; ch text;
BEGIN
  SELECT y INTO x FROM public.settings s, jsonb_array_elements(s.value -> 'items') y
    WHERE s.key = 'master_export.schedules' AND y ->> 'id' = p_schedule_id::text;
  IF x IS NULL OR x -> 'alert' IS NULL THEN RETURN false; END IF;
  al := x -> 'alert';
  IF (al ->> 'metric') <> 'count' THEN RETURN false; END IF;
  IF p_row_count IS NULL OR NOT public.report_alert_compare(al ->> 'op', p_row_count, (al ->> 'value')::numeric) THEN
    DELETE FROM public.report_alert_pending WHERE rule = p_schedule_id AND target = 'schedule:' || p_schedule_id::text;
    RETURN false;
  END IF;
  ch := coalesce(al ->> 'channels', 'in_app');
  IF NOT public.report_alert_fire_check(p_schedule_id, 'schedule:' || p_schedule_id::text, p_row_count, ch,
      (al ->> 'pending_minutes')::int, (al ->> 'cooldown_hours')::int) THEN RETURN false; END IF;
  owner := (x ->> 'owner_id')::uuid; nm := x ->> 'name';
  BEGIN
    PERFORM public.notify_emit(ARRAY[owner], 'alert_rule',
      'Report alert: ' || coalesce(nm, p_schedule_id::text) || ' reached ' || p_row_count,
      'The scheduled report ' || coalesce(nm, p_schedule_id::text) || ' produced ' || p_row_count || ' rows, crossing the alert threshold of ' || (al ->> 'value') || '.',
      '/admin/settings/data/export', NULL, NULL, 'reports');
  EXCEPTION WHEN OTHERS THEN
    -- the hit is recorded; a failing notification never un-fires the alert
    NULL;
  END;
  RETURN true;
END $$;

-- The kind CHECK: extend the live list (whatever later migrations added is kept).
DO $$
DECLARE cname text; cdef text; n text;
BEGIN
  SELECT conname, pg_get_constraintdef(oid) INTO cname, cdef FROM pg_constraint
    WHERE conrelid = 'public.alert_rules'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%record_idle%' LIMIT 1;
  IF cname IS NULL THEN RAISE EXCEPTION 'alert_rules: the kind check was not found'; END IF;
  IF position('report_threshold' IN cdef) = 0 THEN
    IF position('''record_idle''' IN cdef) = 0 THEN RAISE EXCEPTION 'alert_rules: the kind list anchor was not found'; END IF;
    n := replace(cdef, '''record_idle''', '''record_idle'', ''report_threshold'', ''pmo_evm_variance'', ''pmo_risk_threshold'', ''pmo_gate_due'', ''pmo_benefits_review_due'', ''pmo_budget_overrun'', ''pmo_capacity_crisis''');
    EXECUTE format('ALTER TABLE public.alert_rules DROP CONSTRAINT %I', cname);
    EXECUTE format('ALTER TABLE public.alert_rules ADD CONSTRAINT %I %s', cname, n);
  END IF;
END $$;

-- alert_rule_params_errs: the new kinds, before the unknown-kind ELSE.
DO $$
DECLARE def text; a text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('report_threshold' IN def) = 0 THEN
    a := '  ELSE' || E'\n    errs := errs || jsonb_build_object(''path'', ''/kind'', ''code'', ''invalid'', ''message'', ''Unknown alert rule kind.'');';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN
      RAISE EXCEPTION 'alert_rule_params_errs: the unknown-kind else was not found';
    END IF;
    def := replace(def, a, $new$  ELSIF p_kind = 'report_threshold' THEN
    IF (p_params ? 'source') AND (coalesce(p_params ->> 'source', '') !~ '^(src_)?[a-z][a-z0-9_]{0,59}$') THEN
      errs := errs || jsonb_build_object('path', '/params/source', 'code', 'invalid', 'message', 'source is a register key, src_<key> or <key>.');
    END IF;
    IF coalesce(p_params ->> 'metric', 'count') !~ '^(count|[a-z][a-z0-9_]{0,39})$' THEN
      errs := errs || jsonb_build_object('path', '/params/metric', 'code', 'invalid', 'message', 'metric is count or a numeric column code.');
    END IF;
    errs := errs || public.report_alert_common_errs(p_params);
  ELSIF p_kind IN ('pmo_evm_variance', 'pmo_risk_threshold', 'pmo_budget_overrun', 'pmo_capacity_crisis') THEN
    IF coalesce(p_params ->> 'metric', '') !~ '^[a-z][a-z0-9_]{0,39}$' THEN
      errs := errs || jsonb_build_object('path', '/params/metric', 'code', 'invalid', 'message', 'metric is a dictionary metric key.');
    END IF;
    errs := errs || public.report_alert_common_errs(p_params);
  ELSIF p_kind IN ('pmo_gate_due', 'pmo_benefits_review_due') THEN
    IF (p_params ? 'window_days') AND ((p_params ->> 'window_days') !~ '^[0-9]+$' OR (p_params ->> 'window_days')::int NOT BETWEEN 1 AND 365) THEN
      errs := errs || jsonb_build_object('path', '/params/window_days', 'code', 'invalid', 'message', 'window_days is 1 to 365.');
    END IF;
    errs := errs || public.report_alert_common_errs(p_params);
$new$ || a);
    EXECUTE def;
  END IF;
END $$;

-- alert_rules_run: the new kinds, before the loop close.
DO $$
DECLARE def text; a text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('report_threshold_run' IN def) = 0 THEN
    a := '    END IF;' || E'\n  END LOOP;';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN
      RAISE EXCEPTION 'alert_rules_run: the loop close was not found';
    END IF;
    def := replace(def, a, $new$    ELSIF r.kind = 'report_threshold' THEN
      n := n + public.report_threshold_run(r, d);
    ELSIF r.kind IN ('pmo_evm_variance', 'pmo_risk_threshold', 'pmo_budget_overrun', 'pmo_capacity_crisis') THEN
      n := n + public.report_pmo_metric_run(r, d);
    ELSIF r.kind = 'pmo_gate_due' THEN
      n := n + public.report_pmo_gate_run(r, d);
    ELSIF r.kind = 'pmo_benefits_review_due' THEN
      n := n + public.report_pmo_benefits_run(r, d);
$new$ || a);
    EXECUTE def;
  END IF;
END $$;

-- Data reset: hits are a log, pending rows are deleted (0152 pattern).
DO $$
DECLARE def text; a text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('report_alert_hits' IN def) = 0 THEN
    a := '''job_runs'',';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN
      RAISE EXCEPTION 'data_reset_plan: the job_runs log anchor was not found';
    END IF;
    def := replace(def, a, a || E'\n    ''report_alert_hits'',');
    a := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN
      RAISE EXCEPTION 'data_reset_plan: the baseline_entries delete anchor was not found';
    END IF;
    def := replace(def, a, a || E'\n    (''report_alert_pending'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;

ALTER TABLE public.report_alert_hits OWNER TO pmis_definer;
ALTER TABLE public.report_alert_pending OWNER TO pmis_definer;
REVOKE ALL ON public.report_alert_hits FROM PUBLIC;
REVOKE ALL ON public.report_alert_pending FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON public.report_alert_hits, public.report_alert_pending TO pmis_definer;
GRANT SELECT, UPDATE, DELETE ON public.report_alert_hits, public.report_alert_pending TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_alert_common_errs(jsonb)', 'report_alert_compare(text,numeric,numeric)',
    'report_alert_fire_check(uuid,text,numeric,text,integer,integer)',
    'report_threshold_measure(text,text)', 'report_threshold_run(public.alert_rules,date)',
    'report_pmo_metric_run(public.alert_rules,date)', 'report_pmo_gate_run(public.alert_rules,date)',
    'report_pmo_benefits_run(public.alert_rules,date)', 'report_schedule_alert_evaluate(uuid,bigint)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_alert_common_errs(jsonb), report_alert_compare(text, numeric, numeric),
      report_alert_fire_check(uuid, text, numeric, text, integer, integer),
      report_threshold_measure(text, text), report_threshold_run(public.alert_rules, date),
      report_pmo_metric_run(public.alert_rules, date), report_pmo_gate_run(public.alert_rules, date),
      report_pmo_benefits_run(public.alert_rules, date), report_schedule_alert_evaluate(uuid, bigint) TO pmis_app;
  END IF;
END $$;
-- ISO-DEEP-E-PROB-03: a PMO kind whose source has not landed is a visible 'awaiting_source'
-- state (shown in Settings > Alert rules), never a silent skip the admin cannot see.
CREATE OR REPLACE FUNCTION report_alert_source_state(p_kind text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN p_kind IN ('pmo_evm_variance','pmo_risk_threshold','pmo_budget_overrun','pmo_capacity_crisis')
      THEN CASE WHEN to_regclass('public.pmo_metric_definitions') IS NULL THEN 'awaiting_source' ELSE 'ready' END
    WHEN p_kind = 'pmo_gate_due'
      THEN CASE WHEN to_regclass('public.pmo_gates') IS NULL THEN 'awaiting_source' ELSE 'ready' END
    WHEN p_kind = 'pmo_benefits_review_due'
      THEN CASE WHEN to_regclass('public.pmo_benefit_reviews') IS NULL THEN 'awaiting_source' ELSE 'ready' END
    ELSE 'ready' END
$$;
ALTER FUNCTION report_alert_source_state(text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION report_alert_source_state(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_alert_source_state(text) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_alert_source_state(text) TO pmis_app;
  END IF;
END $$;


-- ISO-DEEP-E-PROB-03 (skip log): every skipped evaluation of a rule whose source has not
-- landed (or has no value today) leaves one audit row per rule, day and reason — the
-- awaiting_source state is visible in Settings and provable in the audit log, never silent.
CREATE OR REPLACE FUNCTION report_alert_skip_log(p_rule uuid, p_day date, p_kind text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  SELECT 'alert_rule_skip', 'alert_rule', p_rule::text,
         jsonb_build_object('kind', p_kind, 'state', 'awaiting_source', 'reason', p_reason, 'day', p_day::text),
         NULL
   WHERE NOT EXISTS (SELECT 1 FROM public.audit_log a
                      WHERE a.action = 'alert_rule_skip' AND a.entity_id = p_rule::text
                        AND a.after ->> 'day' = p_day::text AND a.after ->> 'reason' = p_reason);
END $$;
ALTER FUNCTION report_alert_skip_log(uuid, date, text, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION report_alert_skip_log(uuid, date, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_alert_skip_log(uuid, date, text, text) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_alert_skip_log(uuid, date, text, text) TO pmis_app;
  END IF;
END $$;
