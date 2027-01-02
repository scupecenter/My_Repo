-- FT-28/FT-29/FT-30 (4285): sprints, agile reports and cumulative flow.
-- A sprint is a time-boxed wave over existing workflow tasks of one region: a backlog (open tasks in no sprint),
-- sprint planning (add tasks with points), scope-change tracking (every add/remove/status/points change is an event),
-- a sprint report (committed/done/carried, scope added/removed), burndown/burnup series, a cumulative-flow series
-- (items and points per status per day, rebuilt from the events) and per-sprint velocity over completed sprints.
-- The sprint item carries its own board status (todo/in_progress/in_review/blocked/done), seeded from the task state;
-- it never writes the workflow task itself. Tables are closed to the app role; every read/write is a definer door.
-- Reading needs the sites view right in the sprint region; writing needs the sites edit right there.
-- Setting agile.sprints (enabled, default/max length, scope change after start, velocity window) is changed only
-- through admin_set_agile_settings. Mirror: apps/api/prisma/migrations/202701021423_agile_sprints/migration.sql (identical).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.agile_sprints (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  goal            TEXT CHECK (goal IS NULL OR char_length(goal) <= 1000),
  region_id       INTEGER NOT NULL REFERENCES public.regions(id),
  starts_on       DATE NOT NULL,
  ends_on         DATE NOT NULL CHECK (ends_on >= starts_on),
  status          TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','active','completed','cancelled')),
  capacity_points INTEGER CHECK (capacity_points IS NULL OR capacity_points BETWEEN 1 AND 100000),
  created_by      UUID NOT NULL,
  started_at      TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  version         INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX agile_sprints_region_status_idx ON public.agile_sprints (region_id, status, starts_on DESC);
CREATE UNIQUE INDEX agile_sprints_one_active_idx ON public.agile_sprints (region_id) WHERE status = 'active';

CREATE TABLE public.agile_sprint_items (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sprint_id  UUID NOT NULL REFERENCES public.agile_sprints(id) ON DELETE CASCADE,
  task_id    UUID NOT NULL REFERENCES public.task_instances(id) ON DELETE CASCADE,
  points     INTEGER NOT NULL CHECK (points BETWEEN 1 AND 100),
  status     TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','in_review','blocked','done')),
  added_by   UUID NOT NULL,
  added_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  version    INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX agile_sprint_items_task_live_idx ON public.agile_sprint_items (task_id) WHERE removed_at IS NULL;
CREATE INDEX agile_sprint_items_sprint_idx ON public.agile_sprint_items (sprint_id, status) WHERE removed_at IS NULL;

CREATE TABLE public.agile_sprint_events (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sprint_id     UUID NOT NULL REFERENCES public.agile_sprints(id) ON DELETE CASCADE,
  item_id       UUID NOT NULL REFERENCES public.agile_sprint_items(id) ON DELETE CASCADE,
  task_id       UUID NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('added','removed','status','points')),
  status_after  TEXT NOT NULL,
  points_after  INTEGER NOT NULL,
  present_after BOOLEAN NOT NULL,
  actor_id      UUID,
  at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX agile_sprint_events_sprint_at_idx ON public.agile_sprint_events (sprint_id, at, id);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('agile.sprints', '{"enabled":true,"default_length_days":14,"max_length_days":30,"allow_scope_change_after_start":true,"velocity_window":6}'::jsonb,
        'FT-28 (4285): sprints, agile reports and cumulative flow. Changed only through admin_set_agile_settings.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_agile_sprints ON public.settings;
DROP TRIGGER IF EXISTS b_settings_agile_sprints_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_agile_sprints_delete ON public.settings;
CREATE TRIGGER b_settings_agile_sprints BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'agile.sprints') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_agile_sprints_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'agile.sprints' OR NEW.key = 'agile.sprints') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_agile_sprints_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'agile.sprints') EXECUTE FUNCTION public.settings_guarded_keys();

CREATE OR REPLACE FUNCTION public.agile_settings_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'agile.sprints';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce(jsonb_typeof(v -> 'enabled') <> 'boolean' OR (v ->> 'enabled')::boolean, true),
    'default_length_days', CASE WHEN (v ->> 'default_length_days') ~ '^[0-9]+$' THEN least(60, greatest(1, (v ->> 'default_length_days')::int)) ELSE 14 END,
    'max_length_days', CASE WHEN (v ->> 'max_length_days') ~ '^[0-9]+$' THEN least(90, greatest(1, (v ->> 'max_length_days')::int)) ELSE 30 END,
    'allow_scope_change_after_start', coalesce(jsonb_typeof(v -> 'allow_scope_change_after_start') <> 'boolean' OR (v ->> 'allow_scope_change_after_start')::boolean, true),
    'velocity_window', CASE WHEN (v ->> 'velocity_window') ~ '^[0-9]+$' THEN least(24, greatest(1, (v ->> 'velocity_window')::int)) ELSE 6 END);
END $$;

CREATE OR REPLACE FUNCTION public.agile_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'agile.sprints';
  RETURN public.agile_settings_value() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('agile.sprints'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_agile_settings(p_json jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; clean jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_json) <> 'object'
     OR jsonb_typeof(p_json -> 'enabled') <> 'boolean'
     OR jsonb_typeof(p_json -> 'allow_scope_change_after_start') <> 'boolean'
     OR (p_json ->> 'default_length_days') !~ '^[0-9]+$' OR (p_json ->> 'default_length_days')::int NOT BETWEEN 1 AND 60
     OR (p_json ->> 'max_length_days') !~ '^[0-9]+$' OR (p_json ->> 'max_length_days')::int NOT BETWEEN 1 AND 90
     OR (p_json ->> 'velocity_window') !~ '^[0-9]+$' OR (p_json ->> 'velocity_window')::int NOT BETWEEN 1 AND 24
     OR (p_json ->> 'default_length_days')::int > (p_json ->> 'max_length_days')::int THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Sprint settings are out of range.'));
  END IF;
  clean := jsonb_build_object('enabled', (p_json ->> 'enabled')::boolean,
    'default_length_days', (p_json ->> 'default_length_days')::int,
    'max_length_days', (p_json ->> 'max_length_days')::int,
    'allow_scope_change_after_start', (p_json ->> 'allow_scope_change_after_start')::boolean,
    'velocity_window', (p_json ->> 'velocity_window')::int);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('agile.sprints', clean, 'FT-28 (4285): sprints. Changed only through admin_set_agile_settings.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'agile.sprints' FOR UPDATE;
  cur := public.agile_settings_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.agile_settings_value();
  IF before = clean THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the sprint settings in force.')); END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'agile.sprints';
  res := public.agile_settings_state();
  PERFORM public.log_audit_write('agile_settings_update', 'setting', 'agile.sprints', before, clean, btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION public.agile_require_region(p_region integer, p_action text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  v_regs := public.wf_actor_regions('sites', p_action::"PermissionAction");
  IF v_regs IS NOT NULL AND NOT (p_region = ANY(v_regs)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The region is outside the caller''s scope.'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.agile_sprint_json(p public.agile_sprints) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'name', p.name, 'goal', p.goal, 'region_id', p.region_id,
    'starts_on', p.starts_on, 'ends_on', p.ends_on, 'status', p.status, 'capacity_points', p.capacity_points,
    'created_by', p.created_by, 'started_at', p.started_at, 'completed_at', p.completed_at,
    'created_at', p.created_at, 'updated_at', p.updated_at, 'version', p.version,
    'items', (SELECT count(*) FROM public.agile_sprint_items i WHERE i.sprint_id = p.id AND i.removed_at IS NULL),
    'scope_points', coalesce((SELECT sum(i.points) FROM public.agile_sprint_items i WHERE i.sprint_id = p.id AND i.removed_at IS NULL), 0),
    'done_points', coalesce((SELECT sum(i.points) FROM public.agile_sprint_items i WHERE i.sprint_id = p.id AND i.removed_at IS NULL AND i.status = 'done'), 0))
$$;

CREATE OR REPLACE FUNCTION public.agile_sprints_list(p_region integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_regs integer[] := public.wf_actor_regions('sites', 'view');
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.agile_settings_value(), 'items', coalesce((
    SELECT jsonb_agg(public.agile_sprint_json(s) ORDER BY s.starts_on DESC, s.created_at DESC)
    FROM public.agile_sprints s
    WHERE (p_region IS NULL OR s.region_id = p_region) AND (v_regs IS NULL OR s.region_id = ANY(v_regs))), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.agile_sprint_create(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.agile_settings_value(); v_row public.agile_sprints;
  v_region integer := (p_json ->> 'region_id')::integer;
  v_start date := (p_json ->> 'starts_on')::date; v_end date := (p_json ->> 'ends_on')::date;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Sprints are switched off in Settings.'));
  END IF;
  PERFORM public.agile_require_region(v_region, 'edit');
  IF v_end < v_start OR (v_end - v_start + 1) > (cfg ->> 'max_length_days')::int THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The sprint length is outside the settings limit.'));
  END IF;
  INSERT INTO public.agile_sprints (name, goal, region_id, starts_on, ends_on, capacity_points, created_by)
  VALUES (btrim(p_json ->> 'name'), nullif(btrim(coalesce(p_json ->> 'goal', '')), ''), v_region, v_start, v_end,
          nullif(p_json ->> 'capacity_points', '')::integer, public.app_actor())
  RETURNING * INTO v_row;
  PERFORM public.log_audit_write('agile_sprint_created', 'agile_sprint', v_row.id::text, NULL, public.agile_sprint_json(v_row), btrim(p_reason));
  RETURN public.agile_sprint_json(v_row);
END $$;

CREATE OR REPLACE FUNCTION public.agile_sprint_get(p_id uuid, p_action text DEFAULT 'view') RETURNS public.agile_sprints
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.agile_sprints;
BEGIN
  SELECT * INTO v_row FROM public.agile_sprints WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.agile_require_region(v_row.region_id, p_action);
  RETURN v_row;
END $$;

CREATE OR REPLACE FUNCTION public.agile_sprint_update(p_id uuid, p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.agile_sprints; before jsonb; cfg jsonb := public.agile_settings_value();
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  v_row := public.agile_sprint_get(p_id, 'edit');
  IF v_row.status IN ('completed','cancelled') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A finished sprint cannot be edited.'));
  END IF;
  before := public.agile_sprint_json(v_row);
  UPDATE public.agile_sprints SET
    name = coalesce(nullif(btrim(coalesce(p_json ->> 'name', '')), ''), name),
    goal = CASE WHEN p_json ? 'goal' THEN nullif(btrim(coalesce(p_json ->> 'goal', '')), '') ELSE goal END,
    starts_on = CASE WHEN status = 'planned' AND p_json ? 'starts_on' THEN (p_json ->> 'starts_on')::date ELSE starts_on END,
    ends_on = CASE WHEN status = 'planned' AND p_json ? 'ends_on' THEN (p_json ->> 'ends_on')::date ELSE ends_on END,
    capacity_points = CASE WHEN p_json ? 'capacity_points' THEN nullif(p_json ->> 'capacity_points', '')::integer ELSE capacity_points END,
    updated_at = now(), version = version + 1
  WHERE id = p_id RETURNING * INTO v_row;
  IF v_row.ends_on < v_row.starts_on OR (v_row.ends_on - v_row.starts_on + 1) > (cfg ->> 'max_length_days')::int THEN
    RAISE EXCEPTION 'wf:validation_failed:{"detail":"The sprint length is outside the settings limit."}';
  END IF;
  PERFORM public.log_audit_write('agile_sprint_updated', 'agile_sprint', p_id::text, before, public.agile_sprint_json(v_row), btrim(p_reason));
  RETURN public.agile_sprint_json(v_row);
END $$;

CREATE OR REPLACE FUNCTION public.agile_sprint_transition(p_id uuid, p_to text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_row public.agile_sprints; before jsonb;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  v_row := public.agile_sprint_get(p_id, 'edit');
  before := public.agile_sprint_json(v_row);
  IF NOT ((v_row.status = 'planned' AND p_to IN ('active','cancelled'))
       OR (v_row.status = 'active' AND p_to IN ('completed','cancelled'))) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'That sprint move is not allowed.'));
  END IF;
  IF p_to = 'active' AND EXISTS (SELECT 1 FROM public.agile_sprints s WHERE s.region_id = v_row.region_id AND s.status = 'active' AND s.id <> p_id) THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Another sprint is already active in this region.'));
  END IF;
  UPDATE public.agile_sprints SET status = p_to,
    started_at = CASE WHEN p_to = 'active' THEN now() ELSE started_at END,
    completed_at = CASE WHEN p_to = 'completed' THEN now() ELSE completed_at END,
    updated_at = now(), version = version + 1
  WHERE id = p_id RETURNING * INTO v_row;
  PERFORM public.log_audit_write('agile_sprint_' || p_to, 'agile_sprint', p_id::text, before, public.agile_sprint_json(v_row), btrim(p_reason));
  RETURN public.agile_sprint_json(v_row);
END $$;

CREATE OR REPLACE FUNCTION public.agile_backlog(p_region integer, p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.agile_require_region(p_region, 'view');
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(x ORDER BY x ->> 'due_date' NULLS LAST, x ->> 'site_code')
    FROM (SELECT jsonb_build_object('task_id', t.id, 'site_id', s.id, 'site_code', s.site_code, 'site_name', s.name,
            'task_code', d.code, 'task_name', d.name_en, 'task_name_ar', d.name_ar, 'state', t.state,
            'due_date', t.due_date, 'planned_date', t.planned_date, 'holder_id', t.ball_in_court_user_id) AS x
          FROM public.task_instances t
          JOIN public.sites s ON s.id = t.site_id
          JOIN public.task_definitions d ON d.id = t.task_def_id
          WHERE t.region_id = p_region AND t.state IN ('open','entry','in_review','in_approval') AND NOT t.is_na
            AND NOT EXISTS (SELECT 1 FROM public.agile_sprint_items i WHERE i.task_id = t.id AND i.removed_at IS NULL)
          ORDER BY t.due_date NULLS LAST, s.site_code LIMIT least(500, greatest(1, coalesce(p_limit, 100)))) q), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.agile_sprint_add_item(p_sprint uuid, p_task uuid, p_points integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_sprint public.agile_sprints; v_task public.task_instances%ROWTYPE; v_item public.agile_sprint_items;
  cfg jsonb := public.agile_settings_value(); v_status text;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  v_sprint := public.agile_sprint_get(p_sprint, 'edit');
  IF v_sprint.status NOT IN ('planned','active') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Items join a planned or active sprint only.'));
  END IF;
  IF v_sprint.status = 'active' AND NOT (cfg ->> 'allow_scope_change_after_start')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Scope changes after the start are switched off in Settings.'));
  END IF;
  SELECT * INTO v_task FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF v_task.region_id <> v_sprint.region_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The task is in another region than the sprint.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.agile_sprint_items i WHERE i.task_id = p_task AND i.removed_at IS NULL) THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'The task is already in a sprint.'));
  END IF;
  v_status := CASE WHEN v_task.state = 'approved' THEN 'done'
                   WHEN v_task.state IN ('in_review','in_approval') THEN 'in_review' ELSE 'todo' END;
  INSERT INTO public.agile_sprint_items (sprint_id, task_id, points, status, added_by)
  VALUES (p_sprint, p_task, p_points, v_status, public.app_actor()) RETURNING * INTO v_item;
  INSERT INTO public.agile_sprint_events (sprint_id, item_id, task_id, kind, status_after, points_after, present_after, actor_id)
  VALUES (p_sprint, v_item.id, p_task, 'added', v_item.status, v_item.points, true, public.app_actor());
  PERFORM public.log_audit_write('agile_sprint_item_added', 'agile_sprint', p_sprint::text, NULL,
    jsonb_build_object('item_id', v_item.id, 'task_id', p_task, 'points', p_points, 'status', v_status), btrim(p_reason));
  RETURN jsonb_build_object('id', v_item.id, 'sprint_id', p_sprint, 'task_id', p_task, 'points', v_item.points, 'status', v_item.status);
END $$;

CREATE OR REPLACE FUNCTION public.agile_sprint_item_get(p_item uuid) RETURNS public.agile_sprint_items
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_item public.agile_sprint_items; v_sprint public.agile_sprints;
BEGIN
  SELECT * INTO v_item FROM public.agile_sprint_items WHERE id = p_item AND removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  v_sprint := public.agile_sprint_get(v_item.sprint_id, 'edit');
  IF v_sprint.status NOT IN ('planned','active') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A finished sprint is read only.'));
  END IF;
  RETURN v_item;
END $$;

CREATE OR REPLACE FUNCTION public.agile_sprint_set_item(p_item uuid, p_status text, p_points integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_item public.agile_sprint_items; v_kind text;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  v_item := public.agile_sprint_item_get(p_item);
  IF p_status IS NOT NULL AND p_status NOT IN ('todo','in_progress','in_review','blocked','done') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown sprint item status.'));
  END IF;
  IF p_points IS NOT NULL AND p_points NOT BETWEEN 1 AND 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Points are 1 to 100.'));
  END IF;
  v_kind := CASE WHEN p_status IS NOT NULL AND p_status <> v_item.status THEN 'status' ELSE 'points' END;
  UPDATE public.agile_sprint_items SET status = coalesce(p_status, status), points = coalesce(p_points, points),
    updated_at = now(), version = version + 1 WHERE id = p_item RETURNING * INTO v_item;
  INSERT INTO public.agile_sprint_events (sprint_id, item_id, task_id, kind, status_after, points_after, present_after, actor_id)
  VALUES (v_item.sprint_id, v_item.id, v_item.task_id, v_kind, v_item.status, v_item.points, true, public.app_actor());
  PERFORM public.log_audit_write('agile_sprint_item_' || v_kind, 'agile_sprint', v_item.sprint_id::text, NULL,
    jsonb_build_object('item_id', v_item.id, 'task_id', v_item.task_id, 'points', v_item.points, 'status', v_item.status), btrim(p_reason));
  RETURN jsonb_build_object('id', v_item.id, 'sprint_id', v_item.sprint_id, 'task_id', v_item.task_id, 'points', v_item.points, 'status', v_item.status);
END $$;

CREATE OR REPLACE FUNCTION public.agile_sprint_remove_item(p_item uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_item public.agile_sprint_items; cfg jsonb := public.agile_settings_value(); v_sprint public.agile_sprints;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  v_item := public.agile_sprint_item_get(p_item);
  SELECT * INTO v_sprint FROM public.agile_sprints WHERE id = v_item.sprint_id;
  IF v_sprint.status = 'active' AND NOT (cfg ->> 'allow_scope_change_after_start')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Scope changes after the start are switched off in Settings.'));
  END IF;
  UPDATE public.agile_sprint_items SET removed_at = now(), updated_at = now(), version = version + 1
  WHERE id = p_item RETURNING * INTO v_item;
  INSERT INTO public.agile_sprint_events (sprint_id, item_id, task_id, kind, status_after, points_after, present_after, actor_id)
  VALUES (v_item.sprint_id, v_item.id, v_item.task_id, 'removed', v_item.status, v_item.points, false, public.app_actor());
  PERFORM public.log_audit_write('agile_sprint_item_removed', 'agile_sprint', v_item.sprint_id::text, NULL,
    jsonb_build_object('item_id', v_item.id, 'task_id', v_item.task_id, 'points', v_item.points), btrim(p_reason));
  RETURN jsonb_build_object('id', v_item.id, 'removed', true);
END $$;

CREATE OR REPLACE FUNCTION public.agile_sprint_detail(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_sprint public.agile_sprints;
BEGIN
  v_sprint := public.agile_sprint_get(p_id, 'view');
  RETURN jsonb_build_object('sprint', public.agile_sprint_json(v_sprint), 'items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', i.id, 'task_id', i.task_id, 'points', i.points, 'status', i.status,
        'site_id', s.id, 'site_code', s.site_code, 'site_name', s.name, 'task_code', d.code,
        'task_name', d.name_en, 'task_name_ar', d.name_ar, 'task_state', t.state, 'due_date', t.due_date,
        'holder_id', t.ball_in_court_user_id, 'added_at', i.added_at)
      ORDER BY i.status, s.site_code, d.code)
    FROM public.agile_sprint_items i
    JOIN public.task_instances t ON t.id = i.task_id
    JOIN public.sites s ON s.id = t.site_id
    JOIN public.task_definitions d ON d.id = t.task_def_id
    WHERE i.sprint_id = p_id AND i.removed_at IS NULL), '[]'::jsonb));
END $$;

-- FT-29: the sprint report. Committed = scope present when the sprint started (or now, while planned);
-- scope added/removed counts the events after the start; carried over = unfinished items of a completed sprint.
CREATE OR REPLACE FUNCTION public.agile_sprint_report(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_sprint public.agile_sprints; v_start timestamptz;
BEGIN
  v_sprint := public.agile_sprint_get(p_id, 'view');
  v_start := coalesce(v_sprint.started_at, now());
  RETURN jsonb_build_object(
    'sprint', public.agile_sprint_json(v_sprint),
    'committed_points', coalesce((SELECT sum(e.points_after) FROM (
        SELECT DISTINCT ON (e.item_id) e.points_after, e.present_after FROM public.agile_sprint_events e
        WHERE e.sprint_id = p_id AND e.at <= v_start ORDER BY e.item_id, e.at DESC, e.id DESC) e WHERE e.present_after), 0),
    'scope_points', coalesce((SELECT sum(points) FROM public.agile_sprint_items WHERE sprint_id = p_id AND removed_at IS NULL), 0),
    'done_points', coalesce((SELECT sum(points) FROM public.agile_sprint_items WHERE sprint_id = p_id AND removed_at IS NULL AND status = 'done'), 0),
    'done_items', (SELECT count(*) FROM public.agile_sprint_items WHERE sprint_id = p_id AND removed_at IS NULL AND status = 'done'),
    'carried_over_items', CASE WHEN v_sprint.status = 'completed'
      THEN (SELECT count(*) FROM public.agile_sprint_items WHERE sprint_id = p_id AND removed_at IS NULL AND status <> 'done') ELSE 0 END,
    'scope_added_points', coalesce((SELECT sum(points_after) FROM public.agile_sprint_events
      WHERE sprint_id = p_id AND kind = 'added' AND v_sprint.started_at IS NOT NULL AND at > v_sprint.started_at), 0),
    'scope_removed_points', coalesce((SELECT sum(points_after) FROM public.agile_sprint_events
      WHERE sprint_id = p_id AND kind = 'removed' AND v_sprint.started_at IS NOT NULL AND at > v_sprint.started_at), 0),
    'by_status', coalesce((SELECT jsonb_object_agg(status, jsonb_build_object('items', n, 'points', pts)) FROM (
        SELECT status, count(*) AS n, sum(points) AS pts FROM public.agile_sprint_items
        WHERE sprint_id = p_id AND removed_at IS NULL GROUP BY status) q), '{}'::jsonb));
END $$;

-- FT-29/FT-30: one row per day of the sprint window. Burndown = remaining points, burnup = done vs scope,
-- cumulative flow = items/points per status; all rebuilt from the last event of each item up to that day.
CREATE OR REPLACE FUNCTION public.agile_sprint_series(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_sprint public.agile_sprints; v_last date;
BEGIN
  v_sprint := public.agile_sprint_get(p_id, 'view');
  v_last := least(v_sprint.ends_on, greatest(v_sprint.starts_on, coalesce(v_sprint.completed_at::date, CURRENT_DATE)));
  RETURN jsonb_build_object('sprint_id', p_id, 'days', coalesce((
    SELECT jsonb_agg(day_row ORDER BY day_row ->> 'date') FROM (
      SELECT jsonb_build_object('date', d::date,
        'scope_points', coalesce(sum(e.points_after) FILTER (WHERE e.present_after), 0),
        'done_points', coalesce(sum(e.points_after) FILTER (WHERE e.present_after AND e.status_after = 'done'), 0),
        'remaining_points', coalesce(sum(e.points_after) FILTER (WHERE e.present_after AND e.status_after <> 'done'), 0),
        'todo', count(*) FILTER (WHERE e.present_after AND e.status_after = 'todo'),
        'in_progress', count(*) FILTER (WHERE e.present_after AND e.status_after = 'in_progress'),
        'in_review', count(*) FILTER (WHERE e.present_after AND e.status_after = 'in_review'),
        'blocked', count(*) FILTER (WHERE e.present_after AND e.status_after = 'blocked'),
        'done', count(*) FILTER (WHERE e.present_after AND e.status_after = 'done')) AS day_row
      FROM generate_series(v_sprint.starts_on, v_last, interval '1 day') d
      LEFT JOIN LATERAL (
        SELECT DISTINCT ON (ev.item_id) ev.points_after, ev.status_after, ev.present_after
        FROM public.agile_sprint_events ev
        WHERE ev.sprint_id = p_id AND ev.at < (d::date + 1)::timestamp
        ORDER BY ev.item_id, ev.at DESC, ev.id DESC) e ON true
      GROUP BY d) q), '[]'::jsonb));
END $$;

-- FT-29: velocity = done points/items of the last completed sprints of the region (settings window) and the average.
CREATE OR REPLACE FUNCTION public.agile_velocity(p_region integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_window integer := (public.agile_settings_value() ->> 'velocity_window')::int;
BEGIN
  PERFORM public.agile_require_region(p_region, 'view');
  RETURN jsonb_build_object('region_id', p_region, 'window', v_window, 'sprints', coalesce((
    SELECT jsonb_agg(x ORDER BY x ->> 'ends_on') FROM (
      SELECT jsonb_build_object('sprint_id', s.id, 'name', s.name, 'starts_on', s.starts_on, 'ends_on', s.ends_on,
        'done_points', coalesce(sum(i.points) FILTER (WHERE i.status = 'done'), 0),
        'done_items', count(i.id) FILTER (WHERE i.status = 'done'),
        'scope_points', coalesce(sum(i.points), 0)) AS x
      FROM public.agile_sprints s
      LEFT JOIN public.agile_sprint_items i ON i.sprint_id = s.id AND i.removed_at IS NULL
      WHERE s.region_id = p_region AND s.status = 'completed'
      GROUP BY s.id, s.name, s.starts_on, s.ends_on
      ORDER BY s.ends_on DESC LIMIT v_window) q), '[]'::jsonb));
END $$;

-- Sprint shells survive a data reset; their items cascade away with the deleted tasks (KEEP, like saved views).
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021423_agile_sprints).
SELECT public.cat_reset_table_upsert('agile_sprints', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021423_agile_sprints)');
SELECT public.cat_reset_table_upsert('agile_sprint_items', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021423_agile_sprints)');
SELECT public.cat_reset_table_upsert('agile_sprint_events', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021423_agile_sprints)');
GRANT SELECT, UPDATE ON public.agile_sprints, public.agile_sprint_items, public.agile_sprint_events TO sham_reset_owner;

ALTER TABLE public.agile_sprints OWNER TO sham_definer;
ALTER TABLE public.agile_sprint_items OWNER TO sham_definer;
ALTER TABLE public.agile_sprint_events OWNER TO sham_definer;
REVOKE ALL ON public.agile_sprints, public.agile_sprint_items, public.agile_sprint_events FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.agile_sprints, public.agile_sprint_items, public.agile_sprint_events TO sham_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'agile_settings_value()', 'agile_settings_state()', 'admin_set_agile_settings(jsonb,text,integer)',
    'agile_require_region(integer,text)', 'agile_sprint_json(agile_sprints)', 'agile_sprints_list(integer)',
    'agile_sprint_create(jsonb,text)', 'agile_sprint_get(uuid,text)', 'agile_sprint_update(uuid,jsonb,text)',
    'agile_sprint_transition(uuid,text,text)', 'agile_backlog(integer,integer)',
    'agile_sprint_add_item(uuid,uuid,integer,text)', 'agile_sprint_item_get(uuid)',
    'agile_sprint_set_item(uuid,text,integer,text)', 'agile_sprint_remove_item(uuid,text)',
    'agile_sprint_detail(uuid)', 'agile_sprint_report(uuid)', 'agile_sprint_series(uuid)', 'agile_velocity(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.agile_settings_state(), public.admin_set_agile_settings(jsonb,text,integer),
      public.agile_sprints_list(integer), public.agile_sprint_create(jsonb,text), public.agile_sprint_update(uuid,jsonb,text),
      public.agile_sprint_transition(uuid,text,text), public.agile_backlog(integer,integer),
      public.agile_sprint_add_item(uuid,uuid,integer,text), public.agile_sprint_set_item(uuid,text,integer,text),
      public.agile_sprint_remove_item(uuid,text), public.agile_sprint_detail(uuid), public.agile_sprint_report(uuid),
      public.agile_sprint_series(uuid), public.agile_velocity(integer) TO sham_app;
  END IF;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('agile_sprints_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'agile.sprints', 'tables', jsonb_build_array('agile_sprints','agile_sprint_items','agile_sprint_events')),
        'FT-28/FT-29/FT-30: sprints, agile reports and cumulative flow (migration 4285).');

-- ARC-08: row-level security on the new table(s) in the same migration (202701021423_agile_sprints); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.agile_sprints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agile_sprints FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.agile_sprints FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.agile_sprint_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agile_sprint_items FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.agile_sprint_items FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.agile_sprint_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agile_sprint_events FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.agile_sprint_events FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
