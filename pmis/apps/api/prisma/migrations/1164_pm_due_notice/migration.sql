-- 1164_pm_due_notice: an optional automatic "schedule due" notice for the recurring records of 0261. Additive, notifications only.
-- Mirror: db/sql/1164_pm_due_notice.sql (kept identical to prisma/migrations/1164_pm_due_notice/migration.sql).
--
--   Manual stays the default: a person presses "Create draft" on a due schedule (0261). This adds ONE switch, notify_due (default OFF), kept in the value of
--   the existing settings key 'pm.schedules' (no new table). When an admin switches it on, the daily job calls pm_due_notice_run(): for each active schedule
--   whose next_due has come it writes ONE in-app notice per person whose current assignment covers the module of the schedule's register. The notice links
--   to the register screen, where the existing panel offers "Create draft". The timer never creates a record, never acts as a person and changes no right,
--   approval or date. One notice per person per schedule per due date (the title carries both). Mail only if an admin adds the kind pm_schedule_due to
--   mail.notification_kinds. The reader, the writer and pm_schedule_mark_generated are patched in place (anchor checks raise when missing).

CREATE OR REPLACE FUNCTION pm_schedules_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'pm.schedules'), 0),
    'schedules', coalesce((SELECT s.value -> 'schedules' FROM public.settings s WHERE s.key = 'pm.schedules'), '[]'::jsonb),
    'notify_due', coalesce((SELECT (s.value ->> 'notify_due')::boolean FROM public.settings s WHERE s.key = 'pm.schedules'), false),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'pm.schedules'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'pm.schedules'),
    'today', public.cal_today(),
    'catalogue', public.pm_schedules_catalogue())
$$;

DO $$
DECLARE def text; a1 text := 'IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err(''validation_failed'''; a2 text := 'jsonb_build_object(''version'', v + 1, ''schedules'', out)';
BEGIN
  def := pg_get_functiondef('public.admin_save_pm_schedules(jsonb,text,integer)'::regprocedure);
  IF position('notify_due' IN def) = 0 THEN
    IF position(a1 IN def) = 0 OR position(a2 IN def) = 0 THEN RAISE EXCEPTION 'admin_save_pm_schedules: an anchor was not found'; END IF;
    def := replace(def, a1, 'IF p_config ? ''notify_due'' AND jsonb_typeof(p_config -> ''notify_due'') <> ''boolean'' THEN errs := errs || public.reg_err_item(''/notify_due'', ''invalid'', ''true or false.''); END IF;' || chr(10) || '  ' || a1);
    def := replace(def, a2, 'jsonb_build_object(''version'', v + 1, ''schedules'', out, ''notify_due'', coalesce((p_config ->> ''notify_due'')::boolean, (cur ->> ''notify_due'')::boolean, false))');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.pm_schedule_mark_generated(text,uuid)'::regprocedure);
  a2 := 'jsonb_build_object(''version'', (cur ->> ''version'')::int + 1, ''schedules'', out)';
  IF position('notify_due' IN def) = 0 THEN
    IF position(a2 IN def) = 0 THEN RAISE EXCEPTION 'pm_schedule_mark_generated: the anchor was not found'; END IF;
    EXECUTE replace(def, a2, 'jsonb_build_object(''version'', (cur ->> ''version'')::int + 1, ''schedules'', out, ''notify_due'', coalesce((cur ->> ''notify_due'')::boolean, false))');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pm_due_notice_run(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d date := coalesce(p_day, public.cal_today()); cur jsonb; s jsonb; n integer := 0; k integer; m text; ttl text;
BEGIN
  -- grant-gate: signed job context. The daily job is the only caller: app_ctx() (signed, set by app_begin) must name job_name pm_due_notice.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'pm_due_notice' THEN RAISE EXCEPTION 'pm_due_notice_run: runs only as the pm_due_notice background job' USING ERRCODE = 'insufficient_privilege'; END IF;
  cur := public.pm_schedules_json();
  IF NOT (cur ->> 'notify_due')::boolean THEN RETURN 0; END IF;
  FOR s IN SELECT e FROM jsonb_array_elements(cur -> 'schedules') e
           WHERE coalesce((e ->> 'active')::boolean, true) AND (e ->> 'next_due')::date <= d LOOP
    SELECT rd.module_key INTO m FROM public.register_definitions rd WHERE rd.register_key = s ->> 'register_key' AND rd.is_active AND rd.enabled;
    CONTINUE WHEN m IS NULL;
    ttl := 'Recurring record due: ' || (s ->> 'name_en') || ' (' || (s ->> 'next_due') || ')';
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
    SELECT u.user_id, 'in_app', 'pm_schedule_due', ttl,
           'A recurring record is due. Open the register and press Create draft.', '/registers/' || (s ->> 'register_key'), m
    FROM (
      SELECT DISTINCT a.user_id FROM public.user_role_assignments a
        JOIN public.users ux ON ux.id = a.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
      WHERE a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
        AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules x WHERE x.assignment_id = a.id AND x.module_key = m))
    ) u
    WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = u.user_id AND nt.kind = 'pm_schedule_due' AND nt.title = ttl);
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END LOOP;
  RETURN n;
END $$;

GRANT SELECT ON register_definitions, user_role_assignments, user_role_assignment_modules, users, settings, notifications TO pmis_definer;
GRANT INSERT ON notifications TO pmis_definer;

DO $$
BEGIN
  ALTER FUNCTION pm_due_notice_run(date) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION pm_due_notice_run(date) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION pm_due_notice_run(date) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pm_due_notice_run(date) TO pmis_app;
  END IF;
END $$;
