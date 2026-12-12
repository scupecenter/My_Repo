-- 1455_pm_auto_generate: optional hourly timer for recurring schedules (ENG-4, parts B and C). Contract 0.15.1455.
-- Mirror: db/sql/1455_pm_auto_generate.sql (kept identical to prisma/migrations/1455_pm_auto_generate/migration.sql).
--
--   Recurring schedules (0261) work for any active register, the Issues register included, and create DRAFTS when a person presses "Create draft". This adds
--   an optional timer on top, OFF by default:
--     * system switch `pm.auto` (Settings > Screens > Recurring schedules, System Admin, reason, audit), default OFF: nothing runs while it is off;
--     * an optional per-schedule `owner_id`: the person the timer creates the draft as. The API opens a transaction as that person (via = job, no session), so
--       the register's rights, region rules and field rules are derived live from that person exactly as for their own request. If the owner is no longer
--       allowed, the run is skipped and logged on the schedule (last_skipped_at), the next due date moves on, nothing falls back to another person;
--     * one draft per schedule per run, drafts only, never an approval.
--   Functions: pm_auto_json() and admin_save_pm_auto(enabled, reason, version) (the settings-door pattern); admin_save_pm_schedules accepts and checks
--   `owner_id` (patched in place); pm_schedule_mark_generated with a NULL record marks a skipped run (replaced in place, same signature).
--   Additive: no table, no right, no policy. pmis_app only executes the two new functions.

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('pm.auto', '{"version":0,"enabled":false}'::jsonb, 'Whether recurring schedules with an owner may create their drafts by the hourly timer (migration 1455).', NULL, now())
  ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION pm_auto_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx() ->> 'via', '') <> 'job' THEN
    RAISE EXCEPTION 'pm_auto_json: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object(
    'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'pm.auto'), 0),
    'enabled', coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'pm.auto'), false),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'pm.auto'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'pm.auto')));
END
$$;

CREATE OR REPLACE FUNCTION admin_save_pm_auto(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'true or false.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES ('pm.auto', '{"version":0,"enabled":false}'::jsonb, 'Whether recurring schedules with an owner may create their drafts by the hourly timer (migration 1455).', NULL, now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pm.auto' FOR UPDATE;
  cur := public.pm_auto_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::int THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', (cur ->> 'version')::int + 1, 'enabled', p_enabled), updated_by = public.app_actor(), updated_at = now() WHERE key = 'pm.auto';
  after := public.pm_auto_json();
  PERFORM public.log_audit_write('pm_auto_update', 'setting', 'pm.auto', cur - 'updated_at' - 'updated_by', after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- admin_save_pm_schedules: the optional owner (an active person), patched in place; each patch is applied once
DO $$
DECLARE def text; a text; b text; c text;
BEGIN
  def := pg_get_functiondef('public.admin_save_pm_schedules(jsonb,text,integer)'::regprocedure);
  IF position('owner_id' IN def) = 0 THEN
    a := '''next_due'', ''active'') THEN';
    b := '- ''next_due'' - ''active''';
    c := '''/active'', ''invalid'', ''true or false.''); END IF;';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'admin_save_pm_schedules: the key list was not found'; END IF;
    IF (length(def) - length(replace(def, b, ''))) / length(b) <> 1 THEN RAISE EXCEPTION 'admin_save_pm_schedules: the history list was not found'; END IF;
    IF (length(def) - length(replace(def, c, ''))) / length(c) <> 1 THEN RAISE EXCEPTION 'admin_save_pm_schedules: the active check was not found'; END IF;
    def := replace(def, a, '''next_due'', ''active'', ''owner_id'') THEN');
    def := replace(def, b, '- ''next_due'' - ''active'' - ''owner_id''');
    def := replace(def, c, c || E'\n    IF jsonb_typeof(g -> ''owner_id'') = ''string'' AND g ->> ''owner_id'' <> '''' AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = g ->> ''owner_id'' AND u.status = ''active'' AND u.deleted_at IS NULL) THEN errs := errs || public.reg_err_item(p || ''/owner_id'', ''unknown_user'', ''Not an active person.''); END IF;\n    IF g ? ''owner_id'' AND jsonb_typeof(g -> ''owner_id'') NOT IN (''null'', ''string'') THEN errs := errs || public.reg_err_item(p || ''/owner_id'', ''invalid'', ''A person id or empty.''); END IF;');
    EXECUTE def;
  END IF;
END $$;

-- A NULL record marks a run the timer skipped (the owner may no longer create in the register): the next due date moves on and the schedule says so.
CREATE OR REPLACE FUNCTION pm_schedule_mark_generated(p_id text, p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cur jsonb; sched jsonb; nxt date; step interval; today date := public.cal_today(); out jsonb := '[]'::jsonb; e jsonb; after jsonb; before jsonb;
BEGIN
  PERFORM 1 FROM public.settings WHERE key = 'pm.schedules' FOR UPDATE;
  cur := public.pm_schedules_json();
  SELECT o INTO sched FROM jsonb_array_elements(cur -> 'schedules') o WHERE o ->> 'id' = p_id;
  IF sched IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  step := CASE sched ->> 'unit' WHEN 'week' THEN make_interval(weeks => (sched ->> 'every')::int) ELSE make_interval(months => (sched ->> 'every')::int) END;
  nxt := (sched ->> 'next_due')::date;
  WHILE nxt <= today LOOP nxt := (nxt + step)::date; END LOOP;
  FOR e IN SELECT x FROM jsonb_array_elements(cur -> 'schedules') x LOOP
    IF e ->> 'id' = p_id THEN
      IF p_record IS NULL THEN
        e := e || jsonb_build_object('next_due', nxt, 'last_skipped_at', now());
      ELSE
        e := (e - 'last_skipped_at') || jsonb_build_object('next_due', nxt, 'last_generated_at', now(), 'last_record_id', p_record);
      END IF;
    END IF;
    out := out || e;
  END LOOP;
  before := cur - 'catalogue' - 'updated_at' - 'updated_by' - 'today';
  UPDATE public.settings SET value = jsonb_build_object('version', (cur ->> 'version')::int + 1, 'schedules', out), updated_by = public.app_actor(), updated_at = now() WHERE key = 'pm.schedules';
  after := public.pm_schedules_json();
  PERFORM public.log_audit_write(CASE WHEN p_record IS NULL THEN 'pm_schedule_skipped' ELSE 'pm_schedule_generated' END, 'setting', 'pm.schedules', before, after - 'catalogue' - 'updated_at' - 'updated_by' - 'today',
    CASE WHEN p_record IS NULL THEN 'skipped: the owner may not create in this register' ELSE 'draft ' || p_record::text END);
  RETURN after;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pm_auto_json()', 'admin_save_pm_auto(boolean,text,integer)', 'pm_schedule_mark_generated(text,uuid)', 'admin_save_pm_schedules(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pm_auto_json()', 'admin_save_pm_auto(boolean,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
