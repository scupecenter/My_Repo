-- 1472_pm_auto_notify: notices of the hourly schedule timer (ENG-4 follow-up, item 29; contract 0.15.1472).
-- Mirror: db/sql/1472_pm_auto_notify.sql (kept identical to prisma/migrations/1472_pm_auto_notify/migration.sql).
--
--   1. Setting pm.auto_notify {version, enabled}, OFF by default. New settings-door function admin_save_pm_auto_notify(boolean, text, integer): System Admin,
--      reason, If-Match, audit (same shape as admin_save_pm_auto). pm_auto_json() also returns `notify`.
--   2. pm_schedule_mark_generated (replaced in place, same signature, same grants): when pm.auto_notify is on, a skipped run notifies the schedule owner and
--      every active System Admin (kind pm_skipped), and a created draft notifies the owner (kind pm_draft). A failure to notify never fails the run.
-- notifications.kind is free text: no kind list to widen. No new table, column, RLS or role. Grants: EXECUTE to pmis_app on admin_save_pm_auto_notify only
-- (settings-door rule, Ahmed 2026-12-01 17:06:09).

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('pm.auto_notify', '{"version":0,"enabled":false}'::jsonb, 'Whether the schedule timer notifies the owner and the System Admins of a skipped run and the owner of a created draft (migration 1472).', NULL, now())
  ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION pm_auto_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT jsonb_build_object(
    'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'pm.auto'), 0),
    'enabled', coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'pm.auto'), false),
    'notify', coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'pm.auto_notify'), false),
    'notify_version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'pm.auto_notify'), 0),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'pm.auto'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'pm.auto')));
END $$;

CREATE OR REPLACE FUNCTION admin_save_pm_auto_notify(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'true or false.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES ('pm.auto_notify', '{"version":0,"enabled":false}'::jsonb, 'Whether the schedule timer notifies the owner and the System Admins (migration 1472).', NULL, now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pm.auto_notify' FOR UPDATE;
  cur := public.pm_auto_json();
  v := (cur ->> 'notify_version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'enabled', p_enabled), updated_by = public.app_actor(), updated_at = now() WHERE key = 'pm.auto_notify';
  after := public.pm_auto_json();
  PERFORM public.log_audit_write('pm_auto_notify_update', 'setting', 'pm.auto_notify', jsonb_build_object('enabled', cur -> 'notify'), jsonb_build_object('enabled', after -> 'notify'), btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION pm_schedule_mark_generated(p_id text, p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cur jsonb; sched jsonb; nxt date; step interval; today date := public.cal_today(); out jsonb := '[]'::jsonb; e jsonb; after jsonb; before jsonb;
  notify boolean; own_id uuid; adm uuid; nm text;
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
  -- notices (off by default); a failure here never fails the run
  BEGIN
    notify := coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'pm.auto_notify'), false);
    IF notify THEN
      own_id := nullif(sched ->> 'owner_id', '')::uuid;
      nm := left(coalesce(nullif(sched ->> 'name_en', ''), p_id), 120);
      IF p_record IS NULL THEN
        IF own_id IS NOT NULL THEN
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
          VALUES (own_id, 'in_app', 'pm_skipped', 'Scheduled draft skipped', left('The timer did not create the draft of "' || nm || '": you may not create records in that register.', 2000), '/settings/pm-schedules');
        END IF;
        FOR adm IN SELECT DISTINCT x.id FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
                   JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL WHERE x.id IS DISTINCT FROM own_id ORDER BY x.id LOOP
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
          VALUES (adm, 'in_app', 'pm_skipped', 'Scheduled draft skipped', left('The timer did not create the draft of "' || nm || '": the owner may not create records in that register.', 2000), '/settings/pm-schedules');
        END LOOP;
      ELSIF own_id IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
        VALUES (own_id, 'in_app', 'pm_draft', 'Scheduled draft created', left('The timer created a draft for "' || nm || '" in your name.', 2000), '/registers/' || (sched ->> 'register_key') || '/records/' || p_record::text);
      END IF;
    END IF;
  EXCEPTION WHEN others THEN
    PERFORM public.log_system_write('warn', 'pm', 'schedule notice not written', jsonb_build_object('schedule', p_id, 'error', left(SQLERRM, 200)), NULL, NULL);
  END;
  RETURN after;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pm_auto_json()', 'admin_save_pm_auto_notify(boolean,text,integer)', 'pm_schedule_mark_generated(text,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION admin_save_pm_auto_notify(boolean,text,integer) TO pmis_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION pm_auto_json() TO pmis_app';
  END IF;
END $$;

-- The two kinds written above join mail_kind_catalogue() (patched in place after 824 and 1070; idempotent, anchor checked).
DO $$
DECLARE def text; k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['pm_skipped', 'pm_draft'] LOOP
    def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
    IF position(quote_literal(k) IN def) = 0 THEN
      IF def !~ E'\\n\\s*\\]\\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
      def := regexp_replace(def, E'(\\n\\s*)\\]\\) WITH ORDINALITY', E',\\1  ' || quote_literal(k) || E'\\1]) WITH ORDINALITY');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;
