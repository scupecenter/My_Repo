-- 10320_report_alert_conditions: C1-13 advanced alert conditions for the Report Center
-- (combined proposal v2, wave 0; depends on R1-3 for the schedule runner).
--
-- Items: relative-change alert condition (% vs previous run); multiple alert
-- conditions (and/or groups); alert on a saved view (E8 — the Report Center
-- side of the link; the general alert engine E8 is a separate item and is NOT
-- merged into this one).
--
-- Contracts honoured (group-1 report-center research):
--   * Report schedules live in the settings key master_export.schedules (0251);
--     there is NO report_schedules table, so conditions are keyed by the
--     schedule item id (text) and owned by the schedule owner. The hourly
--     worker of R1-3 evaluates by calling report_alert_condition_record_run
--     (or the API below); this migration only stores, guards and logs.
--   * A saved view is a real row: saved_view_id REFERENCES saved_views(id).
--     Deleting the view pauses the alert (the door refuses evaluation and
--     notifies the owner) instead of silently following a stale copy.
--   * The single-condition form of R1-3 migrates automatically: a legacy
--     {op, value} object is wrapped into a one-condition group by
--     report_alert_condition_migrate_legacy.
--   * Settings live in reports.config when R1-2 lands; until then this key
--     (reports.alert_conditions) carries the same section, and the read door
--     prefers reports.config -> 'alert_conditions' when present, so the
--     merge is a key move, not a behaviour change.
--   * First run records the value with NO hit (spec). A hit writes one
--     in-app notification (kind report_alert_hit) to the schedule owner with
--     both values and the percentage, exactly like alert_rule_notify (0342).
-- Additive: one settings key, two tables, seven functions. No table is
-- dropped, no existing row is changed.
-- Mirror: db/sql/10320_report_alert_conditions.sql (kept identical).

-- The reports.alert action is new: extend the PermissionAction enum so the
-- doors below (and app_actor_is_admin) can check it. Guarded: a second run
-- is a no-op. (PG 12+: ADD VALUE runs in the migration transaction; the
-- value is only used by the doors at call time, after the commit.)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'PermissionAction' AND e.enumlabel = 'alert') THEN
    ALTER TYPE "PermissionAction" ADD VALUE 'alert';
  END IF;
END $$;

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.alert_conditions',
        '{"relative_threshold_pct": 10, "direction": "either", "min_absolute": 0, "max_conditions": 10, "max_depth": 3, "test_before_save": true}'::jsonb,
        'C1-13 (10320): advanced report alert conditions. Defaults for the relative-change condition and the multi-condition editor. Changed only through admin_set_report_alert_conditions; merged into reports.config (alert_conditions) when R1-2 lands.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_report_alert_conditions ON settings;
DROP TRIGGER IF EXISTS b_settings_report_alert_conditions_update ON settings;
DROP TRIGGER IF EXISTS b_settings_report_alert_conditions_delete ON settings;
CREATE TRIGGER b_settings_report_alert_conditions BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.alert_conditions') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_report_alert_conditions_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.alert_conditions' OR NEW.key = 'reports.alert_conditions') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_report_alert_conditions_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.alert_conditions') EXECUTE FUNCTION settings_guarded_keys();

-- strict = the write door (a bad value is a 422), lenient = the reader (a bad value reads as the default).
CREATE OR REPLACE FUNCTION report_alert_conditions_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"relative_threshold_pct": 10, "direction": "either", "min_absolute": 0, "max_conditions": 10, "max_depth": 3, "test_before_save": true}'::jsonb;
  bad text; out jsonb := '{}'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The alert condition settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('relative_threshold_pct', 'direction', 'min_absolute', 'max_conditions', 'max_depth', 'test_before_save');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  IF jsonb_typeof(p -> 'relative_threshold_pct') = 'number' AND (p ->> 'relative_threshold_pct')::numeric BETWEEN 0 AND 10000 THEN
    out := out || jsonb_build_object('relative_threshold_pct', (p ->> 'relative_threshold_pct')::numeric);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/relative_threshold_pct', 'invalid', 'relative_threshold_pct is a number from 0 to 10000.');
  ELSE out := out || jsonb_build_object('relative_threshold_pct', d -> 'relative_threshold_pct'); END IF;
  IF (p ->> 'direction') IN ('increase', 'decrease', 'either') THEN
    out := out || jsonb_build_object('direction', p ->> 'direction');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/direction', 'invalid', 'direction is increase, decrease or either.');
  ELSE out := out || jsonb_build_object('direction', d -> 'direction'); END IF;
  IF jsonb_typeof(p -> 'min_absolute') = 'number' AND (p ->> 'min_absolute')::numeric >= 0 THEN
    out := out || jsonb_build_object('min_absolute', (p ->> 'min_absolute')::numeric);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/min_absolute', 'invalid', 'min_absolute is a number of 0 or more.');
  ELSE out := out || jsonb_build_object('min_absolute', d -> 'min_absolute'); END IF;
  IF jsonb_typeof(p -> 'max_conditions') = 'number' AND (p ->> 'max_conditions')::numeric = trunc((p ->> 'max_conditions')::numeric) AND (p ->> 'max_conditions')::numeric BETWEEN 1 AND 10 THEN
    out := out || jsonb_build_object('max_conditions', (p ->> 'max_conditions')::int);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/max_conditions', 'invalid', 'max_conditions is a whole number from 1 to 10.');
  ELSE out := out || jsonb_build_object('max_conditions', d -> 'max_conditions'); END IF;
  IF jsonb_typeof(p -> 'max_depth') = 'number' AND (p ->> 'max_depth')::numeric = trunc((p ->> 'max_depth')::numeric) AND (p ->> 'max_depth')::numeric BETWEEN 1 AND 3 THEN
    out := out || jsonb_build_object('max_depth', (p ->> 'max_depth')::int);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/max_depth', 'invalid', 'max_depth is a whole number from 1 to 3.');
  ELSE out := out || jsonb_build_object('max_depth', d -> 'max_depth'); END IF;
  IF jsonb_typeof(p -> 'test_before_save') = 'boolean' THEN out := out || jsonb_build_object('test_before_save', p -> 'test_before_save');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/test_before_save', 'invalid', 'test_before_save is true or false.');
  ELSE out := out || jsonb_build_object('test_before_save', d -> 'test_before_save'); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION report_alert_conditions_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.report_alert_conditions_normalize(
    coalesce((SELECT value -> 'alert_conditions' FROM public.settings WHERE key = 'reports.config'),
             (SELECT value FROM public.settings WHERE key = 'reports.alert_conditions')), false)
$$;

CREATE OR REPLACE FUNCTION report_alert_conditions_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.alert_conditions';
  RETURN public.report_alert_conditions_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('reports.alert_conditions'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_report_alert_conditions(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.report_alert_conditions_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.alert_conditions', public.report_alert_conditions_normalize(NULL, false), 'C1-13 (10320): advanced report alert conditions.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.alert_conditions' FOR UPDATE;
  cur := public.report_alert_conditions_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.alert_conditions') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the alert condition settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.alert_conditions';
  res := public.report_alert_conditions_state();
  PERFORM public.log_audit_write('report_alert_conditions_update', 'setting', 'reports.alert_conditions', cur, public.report_alert_conditions_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- One condition set per schedule. schedule_id is the id of the schedule item
-- in master_export.schedules (0251) / the R1-3 schedule; schedules live in a
-- settings JSON, so no foreign key is possible — the owner is stored here
-- and every door re-checks it. saved_view_id is a real reference: deleting
-- the view pauses the alert (see report_alert_condition_record_run).
CREATE TABLE IF NOT EXISTS report_alert_conditions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id   text NOT NULL CHECK (char_length(btrim(schedule_id)) BETWEEN 1 AND 80),
  owner_id      uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  report_key    text NOT NULL CHECK (char_length(btrim(report_key)) BETWEEN 1 AND 120),
  saved_view_id uuid REFERENCES saved_views(id) ON UPDATE CASCADE ON DELETE SET NULL,
  conditions    jsonb NOT NULL CHECK (jsonb_typeof(conditions) = 'object' AND length(conditions::text) <= 16000),
  last_value    numeric,
  last_checked_at timestamptz,
  last_hit      boolean NOT NULL DEFAULT false,
  paused_notified_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (schedule_id)
);
CREATE INDEX IF NOT EXISTS report_alert_conditions_owner ON report_alert_conditions (owner_id);
CREATE INDEX IF NOT EXISTS report_alert_conditions_view ON report_alert_conditions (saved_view_id) WHERE saved_view_id IS NOT NULL;

-- The one report_alert_hits definition, identical in every alert mode (instant, scheduled, condition):
-- whichever mode lands first creates it, the others find the same table. Mode-specific columns stay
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
DROP POLICY IF EXISTS rls_select ON report_alert_hits;
CREATE POLICY rls_select ON report_alert_hits FOR SELECT USING (app_is_seeding() OR EXISTS (SELECT 1 FROM report_alert_conditions c WHERE c.id = condition_id AND c.owner_id = app_actor()));
DROP POLICY IF EXISTS rls_seed_write ON report_alert_hits;
CREATE POLICY rls_seed_write ON report_alert_hits FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
COMMENT ON TABLE report_alert_hits IS 'The one report alert hit log for every mode (instant, scheduled, condition); condition rows carry condition_id, both values, the percentage change and the conditions that fired.';

-- The condition tree shape, checked here so a bad tree is a 422, not a
-- silent never-fire: {kind:'group', op:'and'|'or', children:[...]} with at
-- most 10 leaf conditions and 3 levels; a leaf is
-- {kind:'condition', metric:'value', op:'gt'|'gte'|'lt'|'lte'|'eq'|'relative_increase'|'relative_decrease'|'relative_either', value:number}.
CREATE OR REPLACE FUNCTION report_alert_conditions_tree_ok(p jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE leaves int := 0;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' OR (p ->> 'kind') <> 'group' OR (p ->> 'op') NOT IN ('and', 'or') THEN RETURN false; END IF;
  IF jsonb_typeof(p -> 'children') <> 'array' OR jsonb_array_length(p -> 'children') < 1 OR jsonb_array_length(p -> 'children') > 10 THEN RETURN false; END IF;
  RETURN public.report_alert_conditions_walk(p, 1);
END $$;

CREATE OR REPLACE FUNCTION report_alert_conditions_walk(p jsonb, p_depth int) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE el jsonb; n int := 0;
BEGIN
  IF p_depth > 3 THEN RETURN false; END IF;
  FOR el IN SELECT value FROM jsonb_array_elements(p -> 'children') LOOP
    n := n + 1;
    IF n > 10 THEN RETURN false; END IF;
    IF (el ->> 'kind') = 'condition' THEN
      IF (el ->> 'metric') NOT IN ('value') THEN RETURN false; END IF;
      IF (el ->> 'op') NOT IN ('gt', 'gte', 'lt', 'lte', 'eq', 'relative_increase', 'relative_decrease', 'relative_either') THEN RETURN false; END IF;
      IF jsonb_typeof(el -> 'value') <> 'number' THEN RETURN false; END IF;
    ELSIF (el ->> 'kind') = 'group' THEN
      IF (el ->> 'op') NOT IN ('and', 'or') THEN RETURN false; END IF;
      IF jsonb_typeof(el -> 'children') <> 'array' OR jsonb_array_length(el -> 'children') < 1 THEN RETURN false; END IF;
      IF NOT public.report_alert_conditions_walk(el, p_depth + 1) THEN RETURN false; END IF;
    ELSE RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;

-- Save (create or replace) the condition set of one schedule. Owner only
-- (or a System Admin); the reason and the audit row are mandatory.
CREATE OR REPLACE FUNCTION report_alert_condition_save(p_schedule_id text, p_report_key text, p_saved_view_id uuid, p_conditions jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old jsonb; rid uuid;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_schedule_id IS NULL OR char_length(btrim(p_schedule_id)) < 1 OR char_length(btrim(p_schedule_id)) > 80 THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_report_key IS NULL OR char_length(btrim(p_report_key)) < 1 OR char_length(btrim(p_report_key)) > 120 THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF NOT public.report_alert_conditions_tree_ok(p_conditions) THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_saved_view_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM saved_views v WHERE v.id = p_saved_view_id AND v.is_active AND (v.owner_id = me OR v.share_everyone OR public.app_actor_is_system_admin())) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/saved_view_id', 'invalid', 'The saved view does not exist, is inactive, or is not visible to you.')));
    END IF;
  END IF;
  SELECT to_jsonb(c) INTO old FROM report_alert_conditions c WHERE c.schedule_id = btrim(p_schedule_id);
  IF old IS NOT NULL AND (old ->> 'owner_id')::uuid <> me AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'report alert: only the schedule owner sets its conditions' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO report_alert_conditions (schedule_id, owner_id, report_key, saved_view_id, conditions, updated_at)
  VALUES (btrim(p_schedule_id), coalesce((old ->> 'owner_id')::uuid, me), btrim(p_report_key), p_saved_view_id, p_conditions, now())
  ON CONFLICT (schedule_id) DO UPDATE SET report_key = EXCLUDED.report_key, saved_view_id = EXCLUDED.saved_view_id,
    conditions = EXCLUDED.conditions, updated_at = now()
  RETURNING id INTO rid;
  PERFORM public.log_audit_write('report_alert_condition_update', 'report_alert_condition', btrim(p_schedule_id), old,
    (SELECT to_jsonb(c) FROM report_alert_conditions c WHERE c.id = rid), btrim(p_reason));
  RETURN (SELECT jsonb_build_object('id', c.id, 'schedule_id', c.schedule_id, 'report_key', c.report_key,
    'saved_view_id', c.saved_view_id, 'conditions', c.conditions, 'last_value', c.last_value,
    'last_checked_at', c.last_checked_at, 'last_hit', c.last_hit) FROM report_alert_conditions c WHERE c.id = rid);
END $$;

-- Read one condition set (owner or System Admin). Unknown schedule is not_found.
CREATE OR REPLACE FUNCTION report_alert_condition_get(p_schedule_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); c report_alert_conditions%ROWTYPE;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  SELECT * INTO c FROM report_alert_conditions WHERE schedule_id = btrim(p_schedule_id);
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF c.owner_id <> me AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'report alert: only the schedule owner reads its conditions' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('id', c.id, 'schedule_id', c.schedule_id, 'report_key', c.report_key,
    'saved_view_id', c.saved_view_id, 'conditions', c.conditions, 'last_value', c.last_value,
    'last_checked_at', c.last_checked_at, 'last_hit', c.last_hit,
    'hits', (SELECT coalesce(jsonb_agg(jsonb_build_object('value', h.value, 'previous_value', h.previous_value,
      'pct_change', h.pct_change, 'matched', h.matched, 'channel', h.channel, 'created_at', h.created_at)
      ORDER BY h.created_at DESC), '[]'::jsonb) FROM report_alert_hits h WHERE h.condition_id = c.id));
END $$;

-- Delete a condition set. Owner only (or a System Admin); the hit log stays
-- for the audit trail (it references the schedule, not the row).
CREATE OR REPLACE FUNCTION report_alert_condition_delete(p_schedule_id text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old jsonb;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT to_jsonb(c) INTO old FROM report_alert_conditions c WHERE c.schedule_id = btrim(p_schedule_id);
  IF old IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF (old ->> 'owner_id')::uuid <> me AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'report alert: only the schedule owner clears its conditions' USING ERRCODE = 'insufficient_privilege';
  END IF;
  DELETE FROM report_alert_conditions WHERE schedule_id = btrim(p_schedule_id);
  PERFORM public.log_audit_write('report_alert_condition_delete', 'report_alert_condition', btrim(p_schedule_id), old, NULL, btrim(p_reason));
  RETURN jsonb_build_object('schedule_id', btrim(p_schedule_id), 'deleted', true);
END $$;

-- Wrap the legacy single condition {op, value} of R1-3 into a one-condition
-- group. No-op when a set already exists for the schedule (the set wins).
CREATE OR REPLACE FUNCTION report_alert_condition_migrate_legacy(p_schedule_id text, p_report_key text, p_legacy jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  IF EXISTS (SELECT 1 FROM report_alert_conditions WHERE schedule_id = btrim(p_schedule_id)) THEN
    RETURN public.report_alert_condition_get(p_schedule_id);
  END IF;
  IF p_legacy IS NULL OR jsonb_typeof(p_legacy) <> 'object' OR (p_legacy ->> 'op') NOT IN ('gt', 'gte', 'lt', 'lte', 'eq') OR jsonb_typeof(p_legacy -> 'value') <> 'number' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  RETURN public.report_alert_condition_save(p_schedule_id, p_report_key, NULL,
    jsonb_build_object('kind', 'group', 'op', 'and', 'children', jsonb_build_array(
      jsonb_build_object('kind', 'condition', 'metric', 'value', 'op', p_legacy ->> 'op', 'value', p_legacy -> 'value'))),
    'Migrated from the single alert condition.');
END $$;

-- Record one evaluation (called by the R1-3 hourly worker, running as the
-- job, and by the API test endpoint). The FIRST run records the value with
-- NO hit, even when the condition would fire. A later hit inserts a hit row
-- and one in-app notification to the owner with both values and the
-- percentage. A deleted saved view pauses evaluation: the value is recorded
-- but no hit fires, and the owner is notified once per pause.
CREATE OR REPLACE FUNCTION report_alert_condition_record_run(p_schedule_id text, p_value numeric, p_hit boolean, p_matched jsonb, p_channel text DEFAULT 'in_app') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c report_alert_conditions%ROWTYPE; prev numeric; pct numeric; first_run boolean; paused boolean; hid uuid;
BEGIN
  SELECT * INTO c FROM report_alert_conditions WHERE schedule_id = btrim(p_schedule_id) FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_value IS NULL THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_channel NOT IN ('in_app', 'email', 'both') THEN PERFORM public.wf_err('validation_failed'); END IF;
  prev := c.last_value;
  first_run := prev IS NULL;
  paused := c.saved_view_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM saved_views v WHERE v.id = c.saved_view_id AND v.is_active);
  IF prev IS NOT NULL AND prev <> 0 THEN pct := (p_value - prev) / abs(prev) * 100; ELSE pct := NULL; END IF;
  UPDATE report_alert_conditions SET last_value = p_value, last_checked_at = now(),
    last_hit = (p_hit AND NOT first_run AND NOT paused), updated_at = now() WHERE id = c.id;
  IF p_hit AND NOT first_run AND NOT paused THEN
    INSERT INTO report_alert_hits (mode, report_key, condition_id, value, previous_value, pct_change, matched, channel, status, recipients)
    VALUES ('condition', c.report_key, c.id, to_jsonb(p_value), prev, pct, coalesce(p_matched, '[]'::jsonb), p_channel, 'fired', jsonb_build_array(c.owner_id)) RETURNING id INTO hid;
    PERFORM public.notify_emit(ARRAY[c.owner_id], 'report_alert_hit',
      CASE WHEN coalesce((SELECT u.locale FROM users u WHERE u.id = c.owner_id), 'en') = 'ar' THEN 'تنبيه تقرير: ' || c.report_key ELSE 'Report alert: ' || c.report_key END,
      CASE WHEN coalesce((SELECT u.locale FROM users u WHERE u.id = c.owner_id), 'en') = 'ar'
        THEN format('القيمة %s بعد أن كانت %s (%s%%).', p_value::text, prev::text, coalesce(pct::text, '—'))
        ELSE format('Value %s, was %s (%s%%).', p_value::text, prev::text, coalesce(pct::text, '—')) END,
      '/reports?schedule=' || c.schedule_id, NULL, NULL, 'reports');
  END IF;
  IF paused AND (c.paused_notified_at IS NULL OR c.paused_notified_at < now() - interval '7 days') THEN
    UPDATE report_alert_conditions SET paused_notified_at = now() WHERE id = c.id;
    PERFORM public.notify_emit(ARRAY[c.owner_id], 'report_alert_hit',
      CASE WHEN coalesce((SELECT u.locale FROM users u WHERE u.id = c.owner_id), 'en') = 'ar' THEN 'تنبيه تقرير متوقف مؤقتًا' ELSE 'Report alert paused' END,
      CASE WHEN coalesce((SELECT u.locale FROM users u WHERE u.id = c.owner_id), 'en') = 'ar' THEN 'العرض المحفوظ المرتبط بالتنبيه حُذف أو أُلغي؛ التنبيه متوقف حتى يُربط عرض آخر.'
        ELSE 'The saved view linked to the alert was deleted or deactivated; the alert is paused until another view is linked.' END,
      '/reports?schedule=' || c.schedule_id, NULL, NULL, 'reports');
  END IF;
  RETURN jsonb_build_object('schedule_id', c.schedule_id, 'value', p_value, 'previous_value', prev,
    'pct_change', pct, 'hit', (p_hit AND NOT first_run AND NOT paused), 'first_run', first_run, 'paused', paused, 'hit_id', hid);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'report_alert_conditions_normalize(jsonb,boolean)', 'report_alert_conditions_cfg()', 'report_alert_conditions_state()',
    'admin_set_report_alert_conditions(jsonb,text,integer)',
    'report_alert_conditions_tree_ok(jsonb)', 'report_alert_conditions_walk(jsonb,integer)',
    'report_alert_condition_save(text,text,uuid,jsonb,text)', 'report_alert_condition_get(text)',
    'report_alert_condition_delete(text,text)', 'report_alert_condition_migrate_legacy(text,text,jsonb)',
    'report_alert_condition_record_run(text,numeric,boolean,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_alert_conditions_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_report_alert_conditions(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_alert_condition_save(text, text, uuid, jsonb, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_alert_condition_get(text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_alert_condition_delete(text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_alert_condition_migrate_legacy(text, text, jsonb) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_alert_condition_record_run(text, numeric, boolean, jsonb, text) TO pmis_app;
    REVOKE ALL ON FUNCTION report_alert_conditions_normalize(jsonb, boolean) FROM pmis_app;
    REVOKE ALL ON FUNCTION report_alert_conditions_cfg() FROM pmis_app;
    REVOKE ALL ON FUNCTION report_alert_conditions_tree_ok(jsonb) FROM pmis_app;
    REVOKE ALL ON FUNCTION report_alert_conditions_walk(jsonb, integer) FROM pmis_app;
  END IF;
END $$;

GRANT SELECT ON report_alert_conditions, report_alert_hits TO pmis_definer;
GRANT SELECT ON report_alert_conditions, report_alert_hits TO pmis_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON report_alert_conditions, report_alert_hits FROM pmis_app;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_alert_conditions_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'reports.alert_conditions', 'tables', jsonb_build_array('report_alert_conditions', 'report_alert_hits'),
          'read', 'report_alert_conditions_state', 'write', 'admin_set_report_alert_conditions',
          'audit', jsonb_build_array('report_alert_conditions_update', 'report_alert_condition_update', 'report_alert_condition_delete')),
        'C1-13: advanced report alert conditions (relative change, and/or groups, alert on a saved view) — migration 10320.');

-- The kind joins the governed catalogue, so the type x method matrix governs it like every other type.
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''report_alert_hit''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (91, ''report_alert_hit'', ''reports'', ''Report alert condition hit'', ''تحقق شرط تنبيه التقرير'', ''report_alert_hit'', ARRAY[''holder''], false, false, true, false)' || anchor);
  END IF;
END $$;
