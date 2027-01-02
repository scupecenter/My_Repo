-- 9416_attendance (M4 Attendance, contract 0.15.9416): clock-in / clock-out with GPS at the site (the "بصمة" punch). Spec: docs/plans/specs/m4-attendance.md.
-- Mirror: db/sql/9416_attendance.sql (kept byte-identical).
--
-- WHAT. One punch pair per row in attendance_entries (NOT time_entries: that name is taken by the timesheet of ENG-12, migration 1452, PR #1168).
--   Clock-in: a person at a site where they hold an open task now (ball in court, or a pending voter) AND today is inside that task's plan (planned_start .. planned_date), inside the site radius, with a GPS reading no worse than the accuracy floor.
--   Beyond the radius the Settings choice decides: refuse, or record it as off-site (optionally waiting for an admin decision).
--   Clock-in from another place (no site_id) is its own Settings switch, off_site_clock_enabled (default false): when an admin
--   turns it on, the punch is recorded with no site and no distance, a reason is always required, and it always waits for an
--   admin decision (the approvals queue, the daily report, exceptions and payroll all show it to a System Admin; a
--   region-scoped reader does not see a punch that belongs to no region).
--   Clock-out: always recorded (never trapped); the on-site flag is computed, and is NULL when the reading is worse than the floor.
-- PUNCH EVENTS ONLY. No continuous tracking: the two readings are the only coordinates stored, and only when the person presses the button.
-- NO EDITS. The raw punch columns can never change (trigger). Only an admin adjustment (reason, audited, kept in attendance_adjustments) moves the effective times.
-- PERMISSION: one new key, attendance.read (module attendance, action view; approved by the owner 2026-12-02): reads the daily report and payroll figures of the regions of the grant.
--   Settings, off-site decisions and adjustments stay admin.settings. No role, no table grant to pmis_app. Every door is a SECURITY DEFINER function.
-- SETTING `attendance.config` (guarded by the same door as every setting): enabled (default false), clock_in_enabled, clock_out_enabled, radius_m,
--   site_radius {site_id: m}, beyond_radius refuse|mark_off_site, off_site_clock_enabled (default false), off_site_approval, off_site_reason_required, accuracy_floor_m,
--   offline_queue_enabled, offline_max_age_hours, captured_at_future_tolerance_min, notifications_enabled, notify_approver_on_off_site,
--   notify_employee_on_decision (central notifications unit: approval_due to approvers, system to the person), audit_enabled (always on; cannot be
--   weakened), shifts [{code,start,end,grace_min}]. An admin activates and tunes everything from Settings; no coding is needed.
-- PUNCH BODY: latitude, longitude, accuracy_m, optional reason (required off-site when off_site_reason_required), optional captured_at (the device
--   time of the reading; the effective punch time for an offline-queued punch, bounded by the offline settings) and optional client_action_id
--   (idempotency key: a replay by the same person returns the first punch, never a second one).

INSERT INTO settings (key, value, description, updated_at)
VALUES ('attendance.config',
        '{"version": 0, "enabled": false, "clock_in_enabled": true, "clock_out_enabled": true, "radius_m": 50, "site_radius": {}, "beyond_radius": "refuse", "off_site_clock_enabled": false, "off_site_approval": false, "off_site_reason_required": true, "accuracy_floor_m": 100, "offline_queue_enabled": true, "offline_max_age_hours": 72, "captured_at_future_tolerance_min": 5, "notifications_enabled": true, "notify_approver_on_off_site": true, "notify_employee_on_decision": true, "audit_enabled": true, "shifts": [{"code": "day", "start": "08:00", "end": "16:00", "grace_min": 15}]}'::jsonb,
        'M4 Attendance: clock-in and clock-out with GPS. Off by default.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.attendance_entries (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES public.users (id),
  site_id         uuid REFERENCES public.sites (id) ON DELETE CASCADE,
  task_id         uuid REFERENCES public.task_instances (id) ON DELETE SET NULL,
  shift_code      text,
  local_date      date NOT NULL,
  in_at           timestamptz NOT NULL DEFAULT now(),
  in_lat          numeric(9, 6) NOT NULL CHECK (in_lat BETWEEN -90 AND 90),
  in_lon          numeric(9, 6) NOT NULL CHECK (in_lon BETWEEN -180 AND 180),
  in_accuracy_m   numeric(8, 1) NOT NULL CHECK (in_accuracy_m >= 0),
  in_distance_m   integer CHECK (in_distance_m >= 0),
  in_radius_m     integer NOT NULL CHECK (in_radius_m > 0),
  in_on_site      boolean NOT NULL,
  in_reason       text CHECK (in_reason IS NULL OR char_length(btrim(in_reason)) BETWEEN 3 AND 500),
  in_captured_at  timestamptz,
  in_client_action_id text CHECK (in_client_action_id IS NULL OR in_client_action_id ~ '^[A-Za-z0-9._:-]{8,128}$'),
  out_at          timestamptz,
  out_lat         numeric(9, 6) CHECK (out_lat BETWEEN -90 AND 90),
  out_lon         numeric(9, 6) CHECK (out_lon BETWEEN -180 AND 180),
  out_accuracy_m  numeric(8, 1) CHECK (out_accuracy_m >= 0),
  out_distance_m  integer CHECK (out_distance_m >= 0),
  out_on_site     boolean,
  out_reason      text CHECK (out_reason IS NULL OR char_length(btrim(out_reason)) BETWEEN 3 AND 500),
  out_captured_at timestamptz,
  out_client_action_id text CHECK (out_client_action_id IS NULL OR out_client_action_id ~ '^[A-Za-z0-9._:-]{8,128}$'),
  approval        text NOT NULL DEFAULT 'none' CHECK (approval IN ('none', 'pending', 'approved', 'rejected')),
  decided_by      uuid REFERENCES public.users (id),
  decided_at      timestamptz,
  decision_note   text,
  adj_in_at       timestamptz,
  adj_out_at      timestamptz,
  adjusted        boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_out_after_in CHECK (out_at IS NULL OR out_at >= in_at),
  CONSTRAINT attendance_out_all_or_none CHECK ((out_at IS NULL) = (out_lat IS NULL) AND (out_at IS NULL) = (out_lon IS NULL) AND (out_distance_m IS NULL OR out_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_one_open_per_user ON public.attendance_entries (user_id) WHERE out_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS attendance_in_client_action ON public.attendance_entries (user_id, in_client_action_id) WHERE in_client_action_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS attendance_out_client_action ON public.attendance_entries (user_id, out_client_action_id) WHERE out_client_action_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS attendance_entries_day ON public.attendance_entries (local_date, site_id);
CREATE INDEX IF NOT EXISTS attendance_entries_user_day ON public.attendance_entries (user_id, local_date);

CREATE TABLE IF NOT EXISTS public.attendance_adjustments (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry_id    uuid NOT NULL REFERENCES public.attendance_entries (id) ON DELETE CASCADE,
  adjusted_by uuid NOT NULL REFERENCES public.users (id),
  reason      text NOT NULL,
  before_json jsonb NOT NULL,
  after_json  jsonb NOT NULL,
  adjusted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS attendance_adjustments_entry ON public.attendance_adjustments (entry_id);

ALTER TABLE public.attendance_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_entries FORCE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_adjustments FORCE ROW LEVEL SECURITY;

-- The punch is immutable: the raw columns never change; the clock-out columns are written once; only adjustment and decision columns move. No delete.
CREATE OR REPLACE FUNCTION attendance_entries_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'pmis_reset_owner' AND public.data_reset_deleting() THEN RETURN OLD; END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'attendance entries cannot be deleted' USING ERRCODE = 'check_violation'; END IF;
  IF (NEW.user_id, NEW.site_id, NEW.task_id, NEW.shift_code, NEW.local_date, NEW.in_at, NEW.in_lat, NEW.in_lon, NEW.in_accuracy_m, NEW.in_distance_m, NEW.in_radius_m, NEW.in_on_site, NEW.in_reason, NEW.in_captured_at, NEW.in_client_action_id, NEW.created_at)
     IS DISTINCT FROM (OLD.user_id, OLD.site_id, OLD.task_id, OLD.shift_code, OLD.local_date, OLD.in_at, OLD.in_lat, OLD.in_lon, OLD.in_accuracy_m, OLD.in_distance_m, OLD.in_radius_m, OLD.in_on_site, OLD.in_reason, OLD.in_captured_at, OLD.in_client_action_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a clock-in cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.out_at IS NOT NULL AND (NEW.out_at, NEW.out_lat, NEW.out_lon, NEW.out_accuracy_m, NEW.out_distance_m, NEW.out_on_site, NEW.out_reason, NEW.out_captured_at, NEW.out_client_action_id)
     IS DISTINCT FROM (OLD.out_at, OLD.out_lat, OLD.out_lon, OLD.out_accuracy_m, OLD.out_distance_m, OLD.out_on_site, OLD.out_reason, OLD.out_captured_at, OLD.out_client_action_id) THEN
    RAISE EXCEPTION 'a clock-out cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS attendance_entries_guard ON public.attendance_entries;
CREATE TRIGGER attendance_entries_guard BEFORE UPDATE OR DELETE ON public.attendance_entries FOR EACH ROW EXECUTE FUNCTION attendance_entries_guard();

-- Metres between two points (haversine): the same formula and earth radius as media/geo.ts distanceM.
CREATE OR REPLACE FUNCTION attendance_distance_m(p_lat1 numeric, p_lon1 numeric, p_lat2 numeric, p_lon2 numeric) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT round(6371000 * 2 * asin(least(1, sqrt(
    power(sin(radians((p_lat2 - p_lat1)::double precision) / 2), 2)
    + cos(radians(p_lat1::double precision)) * cos(radians(p_lat2::double precision)) * power(sin(radians((p_lon2 - p_lon1)::double precision) / 2), 2)))))::integer
$$;

CREATE OR REPLACE FUNCTION attendance_tz() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT coalesce(public.calc_setting('calc.timezone', '"Africa/Tripoli"'::jsonb) #>> '{}', 'Africa/Tripoli') $$;

-- The setting with its defaults filled in.
CREATE OR REPLACE FUNCTION attendance_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"version": 0, "enabled": false, "clock_in_enabled": true, "clock_out_enabled": true, "radius_m": 50, "site_radius": {}, "beyond_radius": "refuse", "off_site_clock_enabled": false, "off_site_approval": false, "off_site_reason_required": true, "accuracy_floor_m": 100, "offline_queue_enabled": true, "offline_max_age_hours": 72, "captured_at_future_tolerance_min": 5, "notifications_enabled": true, "notify_approver_on_off_site": true, "notify_employee_on_decision": true, "audit_enabled": true, "shifts": [{"code": "day", "start": "08:00", "end": "16:00", "grace_min": 15}]}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key = 'attendance.config'), '{}'::jsonb) $$;

CREATE OR REPLACE FUNCTION attendance_site_radius(p_site uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(CASE WHEN (c -> 'site_radius' ->> p_site::text) ~ '^[0-9]{1,4}$' THEN (c -> 'site_radius' ->> p_site::text)::integer END,
                  (c ->> 'radius_m')::integer, 50) FROM (SELECT public.attendance_cfg() AS c) x $$;

-- The settings door: readable by every signed-in person (the button needs on/off and the radius), changed by admin.settings with a reason.
CREATE OR REPLACE FUNCTION attendance_config_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN PERFORM public.wf_err('action_forbidden', '{}'::jsonb); END IF;
  RETURN public.attendance_cfg();
END $$;

CREATE OR REPLACE FUNCTION attendance_config_set(p_cfg jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bef jsonb; c jsonb; k text; v text; sh jsonb; shifts jsonb := '[]'::jsonb; sr jsonb := '{}'::jsonb; n integer; seen text[] := '{}';
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('attendance.config', '{"version": 0}'::jsonb, 'M4 Attendance', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'attendance.config' FOR UPDATE;
  bef := public.attendance_cfg();
  IF p_version IS NOT NULL AND p_version <> (bef ->> 'version')::integer THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  c := bef;
  IF jsonb_typeof(p_cfg) <> 'object' THEN RAISE EXCEPTION 'the setting must be an object' USING ERRCODE = 'check_violation'; END IF;
  IF p_cfg ? 'enabled' THEN
    IF jsonb_typeof(p_cfg -> 'enabled') <> 'boolean' THEN RAISE EXCEPTION 'enabled is true or false' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('enabled', p_cfg -> 'enabled');
  END IF;
  IF p_cfg ? 'off_site_approval' THEN
    IF jsonb_typeof(p_cfg -> 'off_site_approval') <> 'boolean' THEN RAISE EXCEPTION 'off_site_approval is true or false' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('off_site_approval', p_cfg -> 'off_site_approval');
  END IF;
  FOREACH k IN ARRAY ARRAY['clock_in_enabled', 'clock_out_enabled', 'off_site_clock_enabled', 'off_site_reason_required', 'offline_queue_enabled', 'notifications_enabled', 'notify_approver_on_off_site', 'notify_employee_on_decision'] LOOP
    IF p_cfg ? k THEN
      IF jsonb_typeof(p_cfg -> k) <> 'boolean' THEN RAISE EXCEPTION '% is true or false', k USING ERRCODE = 'check_violation'; END IF;
      c := c || jsonb_build_object(k, p_cfg -> k);
    END IF;
  END LOOP;
  IF p_cfg ? 'audit_enabled' AND (p_cfg -> 'audit_enabled') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'audit_enabled stays on' USING ERRCODE = 'check_violation';
  END IF;
  IF p_cfg ? 'offline_max_age_hours' THEN
    n := CASE WHEN (p_cfg ->> 'offline_max_age_hours') ~ '^[0-9]{1,3}$' THEN (p_cfg ->> 'offline_max_age_hours')::integer END;
    IF n IS NULL OR n NOT BETWEEN 1 AND 168 THEN RAISE EXCEPTION 'offline_max_age_hours is 1 to 168' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('offline_max_age_hours', n);
  END IF;
  IF p_cfg ? 'captured_at_future_tolerance_min' THEN
    n := CASE WHEN (p_cfg ->> 'captured_at_future_tolerance_min') ~ '^[0-9]{1,2}$' THEN (p_cfg ->> 'captured_at_future_tolerance_min')::integer END;
    IF n IS NULL OR n NOT BETWEEN 0 AND 60 THEN RAISE EXCEPTION 'captured_at_future_tolerance_min is 0 to 60' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('captured_at_future_tolerance_min', n);
  END IF;
  IF p_cfg ? 'radius_m' THEN
    n := CASE WHEN (p_cfg ->> 'radius_m') ~ '^[0-9]{1,4}$' THEN (p_cfg ->> 'radius_m')::integer END;
    IF n IS NULL OR n NOT BETWEEN 5 AND 5000 THEN RAISE EXCEPTION 'radius_m is 5 to 5000' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('radius_m', n);
  END IF;
  IF p_cfg ? 'accuracy_floor_m' THEN
    n := CASE WHEN (p_cfg ->> 'accuracy_floor_m') ~ '^[0-9]{1,4}$' THEN (p_cfg ->> 'accuracy_floor_m')::integer END;
    IF n IS NULL OR n NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'accuracy_floor_m is 5 to 1000' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('accuracy_floor_m', n);
  END IF;
  IF p_cfg ? 'beyond_radius' THEN
    IF (p_cfg ->> 'beyond_radius') NOT IN ('refuse', 'mark_off_site') THEN RAISE EXCEPTION 'beyond_radius is refuse or mark_off_site' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('beyond_radius', p_cfg ->> 'beyond_radius');
  END IF;
  IF p_cfg ? 'site_radius' THEN
    IF jsonb_typeof(p_cfg -> 'site_radius') <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(p_cfg -> 'site_radius')) > 2000 THEN RAISE EXCEPTION 'site_radius is a map of site to metres' USING ERRCODE = 'check_violation'; END IF;
    FOR k, v IN SELECT e.key, e.value #>> '{}' FROM jsonb_each(p_cfg -> 'site_radius') e LOOP
      IF k !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = k::uuid) THEN RAISE EXCEPTION 'unknown site in site_radius' USING ERRCODE = 'check_violation'; END IF;
      IF v IS NULL OR v !~ '^[0-9]{1,4}$' OR v::integer NOT BETWEEN 5 AND 5000 THEN RAISE EXCEPTION 'a site radius is 5 to 5000' USING ERRCODE = 'check_violation'; END IF;
      sr := sr || jsonb_build_object(k, v::integer);
    END LOOP;
    c := c || jsonb_build_object('site_radius', sr);
  END IF;
  IF p_cfg ? 'shifts' THEN
    IF jsonb_typeof(p_cfg -> 'shifts') <> 'array' OR jsonb_array_length(p_cfg -> 'shifts') NOT BETWEEN 1 AND 6 THEN RAISE EXCEPTION 'shifts is a list of 1 to 6' USING ERRCODE = 'check_violation'; END IF;
    FOR sh IN SELECT x FROM jsonb_array_elements(p_cfg -> 'shifts') x LOOP
      IF jsonb_typeof(sh) <> 'object' OR coalesce(sh ->> 'code', '') !~ '^[a-z][a-z0-9_]{0,23}$' OR (sh ->> 'code') = ANY (seen)
         OR coalesce(sh ->> 'start', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR coalesce(sh ->> 'end', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
        RAISE EXCEPTION 'a shift needs a unique code and start and end as HH:MM' USING ERRCODE = 'check_violation';
      END IF;
      n := CASE WHEN NOT (sh ? 'grace_min') THEN 15 WHEN (sh ->> 'grace_min') ~ '^[0-9]{1,3}$' THEN (sh ->> 'grace_min')::integer END;
      IF n IS NULL OR n NOT BETWEEN 0 AND 120 THEN RAISE EXCEPTION 'grace_min is 0 to 120' USING ERRCODE = 'check_violation'; END IF;
      seen := seen || (sh ->> 'code');
      shifts := shifts || jsonb_build_array(jsonb_build_object('code', sh ->> 'code', 'start', sh ->> 'start', 'end', sh ->> 'end', 'grace_min', n));
    END LOOP;
    c := c || jsonb_build_object('shifts', shifts);
  END IF;
  c := c || jsonb_build_object('version', (bef ->> 'version')::integer + 1);
  UPDATE public.settings SET value = c, updated_at = now() WHERE key = 'attendance.config';
  PERFORM public.log_audit_write('attendance_config_update', 'setting', 'attendance.config', bef, c, p_reason);
  RETURN c;
END $$;

-- Sites where the caller holds an open task now, with the radius that applies. The button lists these only.
CREATE OR REPLACE FUNCTION attendance_my_sites() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('action_forbidden', '{}'::jsonb); END IF;
  IF NOT coalesce((public.attendance_cfg() ->> 'enabled')::boolean, false) THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('site_id', s.id, 'site_code', s.site_code, 'latitude', s.latitude, 'longitude', s.longitude,
                                        'has_coords', s.latitude IS NOT NULL AND s.longitude IS NOT NULL, 'radius_m', public.attendance_site_radius(s.id), 'open_tasks', x.n,
                                        'can_clock', x.n_window > 0,
                                        'reason', CASE WHEN x.n_window > 0 THEN NULL WHEN x.n_planned = 0 THEN 'no_plan' ELSE 'outside_dates' END,
                                        'plan_start', x.min_start, 'plan_end', x.max_end) ORDER BY s.site_code)
    FROM (
      -- the plan of a task is its planned start and planned end (planned_start .. planned_date); a person may clock in only on a day inside it
      SELECT t.site_id, count(*)::integer AS n,
             count(*) FILTER (WHERE t.planned_start IS NOT NULL AND t.planned_date IS NOT NULL)::integer AS n_planned,
             count(*) FILTER (WHERE t.planned_start <= public.cal_today() AND t.planned_date >= public.cal_today())::integer AS n_window,
             min(t.planned_start) AS min_start, max(t.planned_date) AS max_end
      FROM public.task_instances t
      WHERE t.state IN ('open', 'entry', 'in_review', 'in_approval')
        AND (t.ball_in_court_user_id = me
             OR EXISTS (SELECT 1 FROM public.task_level_voters v WHERE v.task_id = t.id AND v.level = t.current_level AND v.round = t.level_round AND v.user_id = me AND v.voted_at IS NULL))
      GROUP BY t.site_id) x
    JOIN public.sites s ON s.id = x.site_id), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION attendance_entry_json(p public.attendance_entries) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', p.id, 'user_id', p.user_id, 'site_id', p.site_id, 'site_code', (SELECT s.site_code FROM public.sites s WHERE s.id = p.site_id),
    'task_id', p.task_id, 'shift_code', p.shift_code, 'local_date', p.local_date,
    'in_at', coalesce(p.adj_in_at, p.in_at), 'out_at', coalesce(p.adj_out_at, p.out_at), 'raw_in_at', p.in_at, 'raw_out_at', p.out_at,
    'in_distance_m', p.in_distance_m, 'in_radius_m', p.in_radius_m, 'in_on_site', p.in_on_site, 'in_accuracy_m', p.in_accuracy_m,
    'out_distance_m', p.out_distance_m, 'out_on_site', p.out_on_site, 'out_accuracy_m', p.out_accuracy_m,
    'in_reason', p.in_reason, 'in_captured_at', p.in_captured_at, 'in_client_action_id', p.in_client_action_id,
    'out_reason', p.out_reason, 'out_captured_at', p.out_captured_at, 'out_client_action_id', p.out_client_action_id,
    'decided_by', p.decided_by, 'decided_at', p.decided_at, 'decision_note', p.decision_note,
    'approval', p.approval, 'adjusted', p.adjusted, 'open', p.out_at IS NULL) $$;


-- Validate the optional punch extras (reason / captured_at / client_action_id) and return the effective punch time.
CREATE OR REPLACE FUNCTION attendance_punch_time(p_cfg jsonb, p_captured_at timestamptz, p_client_action_id text, p_reason text) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eff timestamptz := coalesce(p_captured_at, now()); max_age interval;
BEGIN
  IF p_client_action_id IS NOT NULL AND p_client_action_id !~ '^[A-Za-z0-9._:-]{8,128}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The client action id is not valid.', 'errors', jsonb_build_array(jsonb_build_object('path', '/client_action_id', 'code', 'invalid', 'message', 'Use 8 to 128 letters, digits, dot, underscore, colon or hyphen.'))));
  END IF;
  IF p_reason IS NOT NULL AND char_length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The reason is not valid.', 'errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason is 3 to 500 characters.'))));
  END IF;
  IF p_captured_at IS NOT NULL THEN
    IF p_captured_at > now() + make_interval(mins => coalesce((p_cfg ->> 'captured_at_future_tolerance_min')::integer, 5)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The captured time is in the future.', 'errors', jsonb_build_array(jsonb_build_object('path', '/captured_at', 'code', 'captured_in_future', 'message', 'Check the device clock and try again.'))));
    END IF;
    max_age := CASE WHEN coalesce((p_cfg ->> 'offline_queue_enabled')::boolean, true)
                    THEN make_interval(hours => coalesce((p_cfg ->> 'offline_max_age_hours')::integer, 72))
                    ELSE interval '15 minutes' END;
    IF p_captured_at < now() - max_age THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The captured time is too old.', 'errors', jsonb_build_array(jsonb_build_object('path', '/captured_at', 'code', 'captured_too_old', 'message', 'This punch waited too long to sync. Ask an admin to adjust it.'))));
    END IF;
  END IF;
  RETURN eff;
END $$;

-- Central notifications unit only (approval_due to approvers, system to the person); a notification failure never blocks a punch or a decision.
CREATE OR REPLACE FUNCTION attendance_notify(p_cfg jsonb, p_event text, p_entry uuid, p_recipients uuid[], p_title text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((p_cfg ->> 'notifications_enabled')::boolean, true) OR p_recipients IS NULL OR cardinality(p_recipients) = 0 THEN RETURN; END IF;
  BEGIN
    PERFORM public.notify(p_event, 'attendance_entry', p_entry, p_recipients, p_title, NULL, '/attendance');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
END $$;

CREATE OR REPLACE FUNCTION attendance_clock_in(p_site uuid, p_lat numeric, p_lon numeric, p_accuracy_m numeric, p_reason text DEFAULT NULL, p_captured_at timestamptz DEFAULT NULL, p_client_action_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cfg jsonb := public.attendance_cfg(); st record; rad integer; dist integer; ons boolean; task uuid; sh jsonb; best text; bestd integer := 100000; d integer;
        lt time; rec public.attendance_entries; eff timestamptz; eff_date date; rsn text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('action_forbidden', '{}'::jsonb); END IF;
  -- Idempotent replay (offline queue retry after a lost answer): return the first punch, never create a second one.
  IF p_client_action_id IS NOT NULL THEN
    SELECT * INTO rec FROM public.attendance_entries e WHERE e.user_id = me AND e.in_client_action_id = p_client_action_id;
    IF FOUND THEN
      IF rec.site_id IS DISTINCT FROM p_site THEN PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'This client action id was already used for another site.')); END IF;
      RETURN public.attendance_entry_json(rec);
    END IF;
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) OR NOT coalesce((cfg ->> 'clock_in_enabled')::boolean, true) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Attendance is switched off.')); END IF;
  eff := public.attendance_punch_time(cfg, p_captured_at, p_client_action_id, rsn);
  eff_date := (eff AT TIME ZONE public.attendance_tz())::date;
  IF p_lat IS NULL OR p_lon IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lon NOT BETWEEN -180 AND 180 OR p_accuracy_m IS NULL OR p_accuracy_m < 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The position is not valid.', 'errors', jsonb_build_array(jsonb_build_object('path', '/latitude', 'code', 'invalid', 'message', 'A latitude, longitude and accuracy are needed.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.attendance_entries e WHERE e.user_id = me AND e.out_at IS NULL) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'You are clocked in already. Clock out first.'));
  END IF;
  IF p_site IS NULL THEN
    -- Clock-in from another place: its own switch (default off), a reason always, and always an admin decision.
    IF NOT coalesce((cfg ->> 'off_site_clock_enabled')::boolean, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Clocking in from another place is switched off. Choose a site.',
        'errors', jsonb_build_array(jsonb_build_object('path', '/site_id', 'code', 'off_site_disabled', 'message', 'Choose a site, or ask an admin to turn on clock-in from another place.'))));
    END IF;
    IF rsn IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A reason is required to clock in from another place.', 'errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'reason_required', 'message', 'Say why you are clocking in from another place.'))));
    END IF;
    IF p_accuracy_m > (cfg ->> 'accuracy_floor_m')::numeric THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The GPS reading is not accurate enough.', 'errors', jsonb_build_array(jsonb_build_object('path', '/accuracy_m', 'code', 'accuracy_too_low', 'message', 'Move to open sky and try again. Needed: ' || (cfg ->> 'accuracy_floor_m') || ' m or better.'))));
    END IF;
    rad := coalesce((cfg ->> 'radius_m')::integer, 50);
    lt := (eff AT TIME ZONE public.attendance_tz())::time;
    FOR sh IN SELECT x FROM jsonb_array_elements(cfg -> 'shifts') x LOOP
      d := abs(extract(hour FROM (sh ->> 'start')::time)::integer * 60 + extract(minute FROM (sh ->> 'start')::time)::integer - (extract(hour FROM lt)::integer * 60 + extract(minute FROM lt)::integer));
      IF d < bestd THEN bestd := d; best := sh ->> 'code'; END IF;
    END LOOP;
    BEGIN
      INSERT INTO public.attendance_entries (user_id, site_id, task_id, shift_code, local_date, in_at, in_lat, in_lon, in_accuracy_m, in_distance_m, in_radius_m, in_on_site, in_reason, in_captured_at, in_client_action_id, approval)
      VALUES (me, NULL, NULL, best, eff_date, eff, p_lat, p_lon, p_accuracy_m, NULL, rad, false, rsn, p_captured_at, p_client_action_id, 'pending')
      RETURNING * INTO rec;
    EXCEPTION WHEN unique_violation THEN
      IF p_client_action_id IS NOT NULL THEN
        SELECT * INTO rec FROM public.attendance_entries e WHERE e.user_id = me AND e.in_client_action_id = p_client_action_id;
        IF FOUND THEN RETURN public.attendance_entry_json(rec); END IF;
      END IF;
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'You are clocked in already. Clock out first.'));
    END;
    PERFORM public.log_audit_write('attendance_clock_in', 'attendance_entry', rec.id::text, '{}'::jsonb, public.attendance_entry_json(rec), rsn);
    IF coalesce((cfg ->> 'notify_approver_on_off_site')::boolean, true) THEN
      PERFORM public.attendance_notify(cfg, 'approval_due', rec.id, ARRAY(SELECT public.notify_admin_ids()), 'Off-site attendance punch waiting for approval');
    END IF;
    RETURN public.attendance_entry_json(rec);
  END IF;
  SELECT s.id, s.latitude, s.longitude INTO st FROM public.sites s WHERE s.id = p_site;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist.')); END IF;
  SELECT t.id INTO task FROM public.task_instances t
   WHERE t.site_id = p_site AND t.state IN ('open', 'entry', 'in_review', 'in_approval')
     AND t.planned_start <= eff_date AND t.planned_date >= eff_date
     AND (t.ball_in_court_user_id = me
          OR EXISTS (SELECT 1 FROM public.task_level_voters v WHERE v.task_id = t.id AND v.level = t.current_level AND v.round = t.level_round AND v.user_id = me AND v.voted_at IS NULL))
   ORDER BY t.due_date NULLS LAST, t.id LIMIT 1;
  IF task IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'You can clock in only on a day inside the plan of an open task at this site.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/site_id', 'code', 'outside_plan', 'message', 'No open task of yours at this site is planned for today.'))));
  END IF;
  IF st.latitude IS NULL OR st.longitude IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The site has no coordinates yet.', 'errors', jsonb_build_array(jsonb_build_object('path', '/site_id', 'code', 'site_without_coordinates', 'message', 'Ask an admin to set the site position.'))));
  END IF;
  IF p_accuracy_m > (cfg ->> 'accuracy_floor_m')::numeric THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The GPS reading is not accurate enough.', 'errors', jsonb_build_array(jsonb_build_object('path', '/accuracy_m', 'code', 'accuracy_too_low', 'message', 'Move to open sky and try again. Needed: ' || (cfg ->> 'accuracy_floor_m') || ' m or better.'))));
  END IF;
  rad := public.attendance_site_radius(p_site);
  dist := public.attendance_distance_m(st.latitude, st.longitude, p_lat, p_lon);
  ons := dist <= rad;
  IF NOT ons AND coalesce((cfg ->> 'off_site_reason_required')::boolean, true) AND rsn IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A reason is required to clock away from the site.', 'errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'reason_required', 'message', 'Say why you are clocking away from the site.'))));
  END IF;
  IF NOT ons AND (cfg ->> 'beyond_radius') = 'refuse' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Out of range.', 'errors', jsonb_build_array(jsonb_build_object('path', '/latitude', 'code', 'outside_radius', 'message', 'Out of range: ' || dist || ' m from the site. Allowed: ' || rad || ' m.'))));
  END IF;
  lt := (eff AT TIME ZONE public.attendance_tz())::time;
  FOR sh IN SELECT x FROM jsonb_array_elements(cfg -> 'shifts') x LOOP
    d := abs(extract(hour FROM (sh ->> 'start')::time)::integer * 60 + extract(minute FROM (sh ->> 'start')::time)::integer - (extract(hour FROM lt)::integer * 60 + extract(minute FROM lt)::integer));
    IF d < bestd THEN bestd := d; best := sh ->> 'code'; END IF;
  END LOOP;
  BEGIN
    INSERT INTO public.attendance_entries (user_id, site_id, task_id, shift_code, local_date, in_at, in_lat, in_lon, in_accuracy_m, in_distance_m, in_radius_m, in_on_site, in_reason, in_captured_at, in_client_action_id, approval)
    VALUES (me, p_site, task, best, eff_date, eff, p_lat, p_lon, p_accuracy_m, dist, rad, ons, rsn, p_captured_at, p_client_action_id,
            CASE WHEN ons THEN 'none' WHEN coalesce((cfg ->> 'off_site_approval')::boolean, false) THEN 'pending' ELSE 'none' END)
    RETURNING * INTO rec;
  EXCEPTION WHEN unique_violation THEN
    -- A concurrent replay of the same client action wins the race; return its punch.
    IF p_client_action_id IS NOT NULL THEN
      SELECT * INTO rec FROM public.attendance_entries e WHERE e.user_id = me AND e.in_client_action_id = p_client_action_id;
      IF FOUND THEN RETURN public.attendance_entry_json(rec); END IF;
    END IF;
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'You are clocked in already. Clock out first.'));
  END;
  PERFORM public.log_audit_write('attendance_clock_in', 'attendance_entry', rec.id::text, '{}'::jsonb, public.attendance_entry_json(rec), coalesce(rsn, 'GPS clock-in'));
  IF rec.approval = 'pending' AND coalesce((cfg ->> 'notify_approver_on_off_site')::boolean, true) THEN
    PERFORM public.attendance_notify(cfg, 'approval_due', rec.id, ARRAY(SELECT public.notify_admin_ids()), 'Off-site attendance punch waiting for approval');
  END IF;
  RETURN public.attendance_entry_json(rec);
END $$;

CREATE OR REPLACE FUNCTION attendance_clock_out(p_lat numeric, p_lon numeric, p_accuracy_m numeric, p_reason text DEFAULT NULL, p_captured_at timestamptz DEFAULT NULL, p_client_action_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cfg jsonb := public.attendance_cfg(); e public.attendance_entries; st record; dist integer; ons boolean;
        eff timestamptz; rsn text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('action_forbidden', '{}'::jsonb); END IF;
  IF p_client_action_id IS NOT NULL THEN
    SELECT * INTO e FROM public.attendance_entries x WHERE x.user_id = me AND x.out_client_action_id = p_client_action_id;
    IF FOUND THEN RETURN public.attendance_entry_json(e); END IF;
  END IF;
  IF NOT coalesce((cfg ->> 'clock_out_enabled')::boolean, true) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Clock-out is switched off.')); END IF;
  eff := public.attendance_punch_time(cfg, p_captured_at, p_client_action_id, rsn);
  IF p_lat IS NULL OR p_lon IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lon NOT BETWEEN -180 AND 180 OR p_accuracy_m IS NULL OR p_accuracy_m < 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The position is not valid.', 'errors', jsonb_build_array(jsonb_build_object('path', '/latitude', 'code', 'invalid', 'message', 'A latitude, longitude and accuracy are needed.'))));
  END IF;
  SELECT * INTO e FROM public.attendance_entries x WHERE x.user_id = me AND x.out_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'You are not clocked in.')); END IF;
  SELECT s.latitude, s.longitude INTO st FROM public.sites s WHERE s.id = e.site_id;
  dist := CASE WHEN e.site_id IS NULL OR st.latitude IS NULL OR st.longitude IS NULL THEN NULL
               ELSE public.attendance_distance_m(st.latitude, st.longitude, p_lat, p_lon) END;
  -- never trapped: a clock-out is always recorded. The flag is NULL when the reading is worse than the floor,
  -- and false for a punch that was clocked in from another place (no site to be on).
  ons := CASE WHEN p_accuracy_m > (cfg ->> 'accuracy_floor_m')::numeric THEN NULL
              WHEN dist IS NULL THEN false ELSE dist <= e.in_radius_m END;
  IF eff < e.in_at THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The clock-out is before the clock-in.', 'errors', jsonb_build_array(jsonb_build_object('path', '/captured_at', 'code', 'out_before_in', 'message', 'Check the device clock and try again.'))));
  END IF;
  BEGIN
    UPDATE public.attendance_entries SET out_at = eff, out_lat = p_lat, out_lon = p_lon, out_accuracy_m = p_accuracy_m, out_distance_m = dist, out_on_site = ons,
      out_reason = rsn, out_captured_at = p_captured_at, out_client_action_id = p_client_action_id WHERE id = e.id RETURNING * INTO e;
  EXCEPTION WHEN unique_violation THEN
    IF p_client_action_id IS NOT NULL THEN
      SELECT * INTO e FROM public.attendance_entries x WHERE x.user_id = me AND x.out_client_action_id = p_client_action_id;
      IF FOUND THEN RETURN public.attendance_entry_json(e); END IF;
    END IF;
    RAISE;
  END;
  PERFORM public.log_audit_write('attendance_clock_out', 'attendance_entry', e.id::text, '{}'::jsonb, public.attendance_entry_json(e), coalesce(rsn, 'GPS clock-out'));
  RETURN public.attendance_entry_json(e);
END $$;

CREATE OR REPLACE FUNCTION attendance_today() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); o public.attendance_entries;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('action_forbidden', '{}'::jsonb); END IF;
  SELECT * INTO o FROM public.attendance_entries e WHERE e.user_id = me AND e.out_at IS NULL;
  RETURN jsonb_build_object('enabled', coalesce((public.attendance_cfg() ->> 'enabled')::boolean, false),
    'off_site_clock_enabled', coalesce((public.attendance_cfg() ->> 'off_site_clock_enabled')::boolean, false),
    'open', CASE WHEN o.id IS NULL THEN NULL ELSE public.attendance_entry_json(o) END,
    'recent', coalesce((SELECT jsonb_agg(public.attendance_entry_json(r) ORDER BY r.in_at DESC) FROM (SELECT * FROM public.attendance_entries e WHERE e.user_id = me ORDER BY e.in_at DESC LIMIT 14) r), '[]'::jsonb));
END $$;

-- Admin: decide an off-site punch that waits.
CREATE OR REPLACE FUNCTION attendance_decide(p_entry uuid, p_approve boolean, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e public.attendance_entries; bef jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  PERFORM public.calc_require_reason(p_note);
  SELECT * INTO e FROM public.attendance_entries x WHERE x.id = p_entry FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The entry does not exist.')); END IF;
  IF e.approval <> 'pending' THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'This entry is not waiting for a decision.')); END IF;
  bef := public.attendance_entry_json(e);
  UPDATE public.attendance_entries SET approval = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, decided_by = public.app_actor(), decided_at = now(), decision_note = p_note WHERE id = e.id RETURNING * INTO e;
  PERFORM public.log_audit_write('attendance_off_site_decided', 'attendance_entry', e.id::text, bef, public.attendance_entry_json(e), p_note);
  IF coalesce((public.attendance_cfg() ->> 'notify_employee_on_decision')::boolean, true) THEN
    PERFORM public.attendance_notify(public.attendance_cfg(), 'system', e.id, ARRAY[e.user_id],
      CASE WHEN p_approve THEN 'Your off-site attendance punch was approved' ELSE 'Your off-site attendance punch was rejected' END);
  END IF;
  RETURN public.attendance_entry_json(e);
END $$;

-- Admin: the one way to correct a time. Keeps the raw punch, writes the reason and both versions.
CREATE OR REPLACE FUNCTION attendance_adjust(p_entry uuid, p_in_at timestamptz, p_out_at timestamptz, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e public.attendance_entries; bef jsonb; ni timestamptz; no timestamptz;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO e FROM public.attendance_entries x WHERE x.id = p_entry FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The entry does not exist.')); END IF;
  IF e.out_at IS NULL THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The person is still clocked in. Adjust after the clock-out.')); END IF;
  ni := coalesce(p_in_at, e.adj_in_at, e.in_at);
  no := coalesce(p_out_at, e.adj_out_at, e.out_at);
  IF no <= ni THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The clock-out must be after the clock-in.', 'errors', jsonb_build_array(jsonb_build_object('path', '/out_at', 'code', 'invalid', 'message', 'Clock-out is not after clock-in.')))); END IF;
  IF no - ni > interval '24 hours' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A shift is at most 24 hours.', 'errors', jsonb_build_array(jsonb_build_object('path', '/out_at', 'code', 'invalid', 'message', 'More than 24 hours.')))); END IF;
  bef := public.attendance_entry_json(e);
  UPDATE public.attendance_entries SET adj_in_at = ni, adj_out_at = no, adjusted = true WHERE id = e.id RETURNING * INTO e;
  INSERT INTO public.attendance_adjustments (entry_id, adjusted_by, reason, before_json, after_json) VALUES (e.id, public.app_actor(), p_reason, bef, public.attendance_entry_json(e));
  PERFORM public.log_audit_write('attendance_adjusted', 'attendance_entry', e.id::text, bef, public.attendance_entry_json(e), p_reason);
  RETURN public.attendance_entry_json(e);
END $$;

-- Who reads the reports: a System Admin (admin.settings) reads every region; a holder of attendance.read (module attendance, action view) reads the regions of that grant.
-- Returns NULL for every region, the list of regions otherwise; raises action_forbidden for nobody.
CREATE OR REPLACE FUNCTION attendance_read_scope() RETURNS integer[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN PERFORM public.wf_err('action_forbidden', '{}'::jsonb); END IF;
  BEGIN
    PERFORM public.calc_require_admin('admin.settings', false);
    RETURN NULL;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  regs := public.wf_actor_regions('attendance', 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need attendance.read.')); END IF;
  RETURN regs;
END $$;


-- The off-site approval queue (admin.settings, or attendance.read for the regions of the grant): pending punches, oldest first, with the reason.
CREATE OR REPLACE FUNCTION attendance_approvals() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  regs := public.attendance_read_scope();
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.attendance_entry_json(e) || jsonb_build_object('display_name', u.display_name) ORDER BY e.in_at)
    FROM public.attendance_entries e JOIN public.users u ON u.id = e.user_id LEFT JOIN public.sites st ON st.id = e.site_id
    WHERE e.approval = 'pending' AND (regs IS NULL OR st.region_id = ANY (regs))), '[]'::jsonb));
END $$;

-- The daily report (admin.settings or attendance.read). Late minutes = after the shift start plus its grace, in the business time zone. Holiday and workday from the default work calendar.
CREATE OR REPLACE FUNCTION attendance_daily(p_date date, p_site uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.attendance_cfg(); tz text := public.attendance_tz(); hol text; rows jsonb; regs integer[];
BEGIN
  regs := public.attendance_read_scope();
  IF p_date IS NULL THEN RAISE EXCEPTION 'date is required' USING ERRCODE = 'check_violation'; END IF;
  SELECT h.name INTO hol FROM public.holidays h WHERE h.calendar_id = public.cal_default() AND h.date = p_date LIMIT 1;
  SELECT coalesce(jsonb_agg(r.j ORDER BY r.nm, r.ts), '[]'::jsonb) INTO rows FROM (
    SELECT u.display_name AS nm, e.in_at AS ts,
      public.attendance_entry_json(e) || jsonb_build_object('display_name', u.display_name,
        'minutes', CASE WHEN e.out_at IS NULL THEN NULL ELSE round(extract(epoch FROM coalesce(e.adj_out_at, e.out_at) - coalesce(e.adj_in_at, e.in_at)) / 60)::integer END,
        'late_min', coalesce((SELECT greatest(0, (extract(hour FROM (coalesce(e.adj_in_at, e.in_at) AT TIME ZONE tz)::time)::integer * 60 + extract(minute FROM (coalesce(e.adj_in_at, e.in_at) AT TIME ZONE tz)::time)::integer)
                              - (extract(hour FROM (sh ->> 'start')::time)::integer * 60 + extract(minute FROM (sh ->> 'start')::time)::integer) - (sh ->> 'grace_min')::integer)
                      FROM jsonb_array_elements(cfg -> 'shifts') sh WHERE sh ->> 'code' = e.shift_code), 0)) AS j
    FROM public.attendance_entries e JOIN public.users u ON u.id = e.user_id LEFT JOIN public.sites st ON st.id = e.site_id
    WHERE e.local_date = p_date AND (p_site IS NULL OR e.site_id = p_site) AND (regs IS NULL OR st.region_id = ANY (regs))) r;
  RETURN jsonb_build_object('date', p_date, 'is_workday', public.cal_is_workday(p_date), 'holiday', hol, 'rows', rows);
END $$;

-- The exceptions queue for managers (admin.settings or attendance.read, region-scoped): punches that need a look. Reasons: pending_decision (an out-of-range clock-in waits),
-- out_of_range (clock-in or clock-out outside the radius), missing_clock_out (still open on a later day), late (after shift start plus grace), on_absence (the person has a recorded
-- absence that day; only the fact is shown, never the kind). Read only: it changes nothing.
CREATE OR REPLACE FUNCTION attendance_exceptions(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[]; cfg jsonb := public.attendance_cfg(); tz text := public.attendance_tz(); today date := (now() AT TIME ZONE public.attendance_tz())::date;
BEGIN
  regs := public.attendance_read_scope();
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN RAISE EXCEPTION 'from and to are dates, at most 62 days apart' USING ERRCODE = 'check_violation'; END IF;
  RETURN jsonb_build_object('from', p_from, 'to', p_to, 'items', coalesce((
    SELECT jsonb_agg(public.attendance_entry_json(x.e) || jsonb_build_object('display_name', x.nm, 'late_min', x.late, 'reasons', x.reasons) ORDER BY (x.e).local_date DESC, x.nm)
    FROM (
      SELECT q.e, q.nm, q.late,
             array_remove(ARRAY[
               CASE WHEN (q.e).approval = 'pending' THEN 'pending_decision' END,
               CASE WHEN NOT (q.e).in_on_site OR (q.e).out_on_site IS FALSE THEN 'out_of_range' END,
               CASE WHEN (q.e).out_at IS NULL AND (q.e).local_date < today THEN 'missing_clock_out' END,
               CASE WHEN q.late > 0 THEN 'late' END,
               CASE WHEN q.absent THEN 'on_absence' END], NULL) AS reasons
      FROM (
        SELECT e, u.display_name AS nm,
          coalesce((SELECT greatest(0, (extract(hour FROM (coalesce(e.adj_in_at, e.in_at) AT TIME ZONE tz)::time)::integer * 60 + extract(minute FROM (coalesce(e.adj_in_at, e.in_at) AT TIME ZONE tz)::time)::integer)
                              - (extract(hour FROM (sh ->> 'start')::time)::integer * 60 + extract(minute FROM (sh ->> 'start')::time)::integer) - (sh ->> 'grace_min')::integer)
                    FROM jsonb_array_elements(cfg -> 'shifts') sh WHERE sh ->> 'code' = e.shift_code), 0) AS late,
          EXISTS (SELECT 1 FROM public.absences ab WHERE ab.user_id = e.user_id AND e.local_date BETWEEN ab.from_date AND ab.to_date) AS absent
        FROM public.attendance_entries e JOIN public.users u ON u.id = e.user_id LEFT JOIN public.sites st ON st.id = e.site_id
        WHERE e.local_date BETWEEN p_from AND p_to AND (regs IS NULL OR st.region_id = ANY (regs))
        LIMIT 5000) q
    ) x WHERE cardinality(x.reasons) > 0), '[]'::jsonb));
END $$;

-- The monthly payroll figures per person (admin.settings or attendance.read). Payable minutes: closed entries that are not waiting for or refused by the off-site decision.
CREATE OR REPLACE FUNCTION attendance_payroll(p_month text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a date; b date; regs integer[];
BEGIN
  regs := public.attendance_read_scope();
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'month is YYYY-MM' USING ERRCODE = 'check_violation'; END IF;
  a := (p_month || '-01')::date; b := (a + interval '1 month')::date - 1;
  RETURN jsonb_build_object('month', p_month, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('user_id', g.user_id, 'display_name', g.nm, 'email', g.em, 'days', g.days, 'payable_minutes', g.pay, 'holiday_minutes', g.hol,
                                        'off_site_entries', g.off, 'pending_entries', g.pend, 'rejected_entries', g.rej, 'open_entries', g.opn, 'adjusted_entries', g.adj) ORDER BY g.nm)
    FROM (
      SELECT e.user_id, u.display_name AS nm, u.email AS em,
        count(DISTINCT e.local_date) FILTER (WHERE e.out_at IS NOT NULL AND e.approval IN ('none', 'approved'))::integer AS days,
        coalesce(sum(round(extract(epoch FROM coalesce(e.adj_out_at, e.out_at) - coalesce(e.adj_in_at, e.in_at)) / 60)) FILTER (WHERE e.out_at IS NOT NULL AND e.approval IN ('none', 'approved')), 0)::integer AS pay,
        coalesce(sum(round(extract(epoch FROM coalesce(e.adj_out_at, e.out_at) - coalesce(e.adj_in_at, e.in_at)) / 60))
                   FILTER (WHERE e.out_at IS NOT NULL AND e.approval IN ('none', 'approved') AND NOT public.cal_is_workday(e.local_date)), 0)::integer AS hol,
        count(*) FILTER (WHERE NOT e.in_on_site)::integer AS off,
        count(*) FILTER (WHERE e.approval = 'pending')::integer AS pend,
        count(*) FILTER (WHERE e.approval = 'rejected')::integer AS rej,
        count(*) FILTER (WHERE e.out_at IS NULL)::integer AS opn,
        count(*) FILTER (WHERE e.adjusted)::integer AS adj
      FROM public.attendance_entries e JOIN public.users u ON u.id = e.user_id LEFT JOIN public.sites st ON st.id = e.site_id
      WHERE e.local_date BETWEEN a AND b AND (regs IS NULL OR st.region_id = ANY (regs)) GROUP BY e.user_id, u.display_name, u.email) g), '[]'::jsonb));
END $$;

-- Data reset coverage (0152 pattern, as task_checklist_items 0887): a punch belongs to a site, so it goes with its site in the sites part (ON DELETE CASCADE from sites; the adjustments cascade
-- from the entry). The immutable-punch guard lets the running reset through, and nothing else. data_reset_plan() and data_reset_core() are accumulating functions: patch the stored text
-- once, idempotently, and raise when the anchor is gone.
DO $$
DECLARE def text; anchor text := '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''attendance_entries''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_level_voters row was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ' (''attendance_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''attendance_adjustments'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''team_scope_checks'', ''comment_mentions'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''attendance_entries''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || '''attendance_entries'', ''attendance_adjustments'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  ALTER TABLE public.attendance_entries OWNER TO pmis_definer;
  ALTER TABLE public.attendance_adjustments OWNER TO pmis_definer;
  REVOKE ALL ON public.attendance_entries, public.attendance_adjustments FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE ON public.attendance_entries TO pmis_definer;
  GRANT SELECT, INSERT ON public.attendance_adjustments TO pmis_definer;
  GRANT SELECT ON settings, sites, users, task_instances, task_level_voters, holidays, absences TO pmis_definer;
  GRANT SELECT, DELETE ON public.attendance_entries, public.attendance_adjustments TO pmis_reset_owner;
  FOREACH f IN ARRAY ARRAY['attendance_cfg()', 'attendance_site_radius(uuid)', 'attendance_config_get()', 'attendance_config_set(jsonb,integer,text)', 'attendance_my_sites()',
                           'attendance_entry_json(public.attendance_entries)', 'attendance_punch_time(jsonb,timestamptz,text,text)', 'attendance_notify(jsonb,text,uuid,uuid[],text)', 'attendance_clock_in(uuid,numeric,numeric,numeric,text,timestamptz,text)', 'attendance_clock_out(numeric,numeric,numeric,text,timestamptz,text)', 'attendance_approvals()',
                           'attendance_today()', 'attendance_read_scope()', 'attendance_decide(uuid,boolean,text)', 'attendance_adjust(uuid,timestamptz,timestamptz,text)', 'attendance_daily(date,uuid)', 'attendance_exceptions(date,date)', 'attendance_payroll(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION attendance_config_get(), attendance_config_set(jsonb, integer, text), attendance_my_sites(),
      attendance_clock_in(uuid, numeric, numeric, numeric, text, timestamptz, text),
      attendance_clock_out(numeric, numeric, numeric, text, timestamptz, text), attendance_today(), attendance_approvals(), attendance_decide(uuid, boolean, text), attendance_adjust(uuid, timestamptz, timestamptz, text),
      attendance_daily(date, uuid), attendance_exceptions(date, date), attendance_payroll(text) TO pmis_app;
  END IF;
END $$;

-- Webhook event attendance_punched in the existing outbound engine (D8): no new queue, signing or log. Off unless the outbound switch is on AND a destination lists the event.
-- The list of kinds is read from the live function and one kind is added, so kinds added by other changes are kept.
DO $$
DECLARE k text[];
BEGIN
  k := public.outbound_event_kinds();
  IF NOT ('attendance_punched' = ANY (k)) THEN
    k := k || ARRAY['attendance_punched'];
    EXECUTE format('CREATE OR REPLACE FUNCTION public.outbound_event_kinds() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS %L',
                   'SELECT ARRAY[' || (SELECT string_agg(quote_literal(x), ', ' ORDER BY ord) FROM unnest(k) WITH ORDINALITY AS t(x, ord)) || ']::text[]');
  END IF;
END $$;

-- The payload carries ids, the punch side, the time and a link path only. No name, no coordinates. A failure here never blocks a punch.
CREATE OR REPLACE FUNCTION attendance_on_punch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE side text; d record; pl jsonb; did uuid;
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN side := 'in';
  ELSIF OLD.out_at IS NULL AND NEW.out_at IS NOT NULL THEN side := 'out';
  ELSE RETURN NEW; END IF;
  BEGIN
    pl := jsonb_build_object('event', 'attendance_punched', 'punch', side, 'entry_id', NEW.id, 'site_id', NEW.site_id, 'task_id', NEW.task_id,
                             'at', clock_timestamp(), 'link', '/attendance');
    FOR d IN SELECT * FROM public.outbound_destinations WHERE active AND archived_at IS NULL AND 'attendance_punched' = ANY (events) LOOP
      INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload) VALUES (d.id, 'attendance_punched', gen_random_uuid(), pl) RETURNING id INTO did;
      IF d.kind = 'email' THEN
        PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, 'attendance: ' || side, 'attendance: ' || side || E'\n/attendance',
          'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
        UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
      END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NEW;
END $$;
ALTER FUNCTION attendance_on_punch() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION attendance_on_punch() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION attendance_on_punch() TO pmis_definer;
DROP TRIGGER IF EXISTS z_outbound_attendance ON public.attendance_entries;
CREATE TRIGGER z_outbound_attendance AFTER INSERT OR UPDATE ON public.attendance_entries FOR EACH ROW EXECUTE FUNCTION attendance_on_punch();

-- Dashboard card "attendance" joins the card catalogue of Settings, Screens, Dashboard. The stored text of dashboard_settings_catalogue() is patched in place (never replaced),
-- only when the card is missing. No table, no permission, no data change. The card reads the daily attendance report and shows only after an admin adds it to a tab.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"attendance"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"attendance","label_en":"Attendance today: punches, on-site rate, open and waiting for a decision","label_ar":"الحضور اليوم: التسجيلات ونسبة الحضور في الموقع والمفتوح وبانتظار القرار"},' || chr(10) || '      {"code":"regions"');
    EXECUTE def;
  END IF;
END $$;
