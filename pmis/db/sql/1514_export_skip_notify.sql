-- 1514_export_skip_notify: notices of skipped scheduled exports (WH-29, item 3; contract 0.15.1514).
-- Mirror: db/sql/1514_export_skip_notify.sql (kept identical to prisma/migrations/1514_export_skip_notify/migration.sql).
--
--   1. Setting export.skip_notify {version, enabled}, OFF by default. New settings-door function
--      admin_save_export_skip_notify(boolean, text, integer): System Admin, reason, If-Match, audit (same shape as
--      admin_save_pm_auto_notify of 1472). export_unattended_json() also returns `notify` and `notify_version`.
--   2. export_schedule_mark (replaced in place, same signature, same grants): when export.skip_notify is on and the
--      mark records an error (a skipped run: the disable_export lock, or a failed or empty start), the schedule owner
--      and every active System Admin are notified (kind export_skipped). A failure to notify never fails the run.
-- notifications.kind is free text: no kind list to widen. No new table, column, RLS or role. Grants: EXECUTE to pmis_app
-- on admin_save_export_skip_notify only (settings-door rule, Ahmed 2026-12-01 17:06:09).

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('export.skip_notify', '{"version":0,"enabled":false}'::jsonb, 'Whether a skipped scheduled export notifies the schedule owner and the System Admins (migration 1514).', NULL, now())
  ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION export_unattended_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'export.unattended';
  RETURN jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('export.unattended'),
    'notify', coalesce((SELECT (x.value ->> 'enabled')::boolean FROM public.settings x WHERE x.key = 'export.skip_notify'), false),
    'notify_version', coalesce((SELECT (x.value ->> 'version')::int FROM public.settings x WHERE x.key = 'export.skip_notify'), 0),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_save_export_skip_notify(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'true or false.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES ('export.skip_notify', '{"version":0,"enabled":false}'::jsonb, 'Whether a skipped scheduled export notifies the schedule owner and the System Admins (migration 1514).', NULL, now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'export.skip_notify' FOR UPDATE;
  cur := public.export_unattended_json();
  v := (cur ->> 'notify_version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'enabled', p_enabled), updated_by = public.app_actor(), updated_at = now() WHERE key = 'export.skip_notify';
  after := public.export_unattended_json();
  PERFORM public.log_audit_write('export_skip_notify_update', 'setting', 'export.skip_notify', jsonb_build_object('enabled', cur -> 'notify'), jsonb_build_object('enabled', after -> 'notify'), btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION export_schedule_mark(p_id uuid, p_job uuid, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); sched jsonb; do_notify boolean; adm uuid; nm text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM 1 FROM public.settings WHERE key = 'master_export.schedules' FOR UPDATE;
  SELECT x INTO sched FROM public.settings s, jsonb_array_elements(s.value -> 'items') x
    WHERE s.key = 'master_export.schedules' AND x ->> 'id' = p_id::text AND x ->> 'owner_id' = me::text;
  UPDATE public.settings SET value = jsonb_build_object('items', (SELECT coalesce(jsonb_agg(
      CASE WHEN x ->> 'id' = p_id::text AND x ->> 'owner_id' = me::text
           THEN x || jsonb_build_object('last_started_at', clock_timestamp()::text, 'last_job_id', p_job, 'last_error', left(p_error, 300)) ELSE x END), '[]'::jsonb)
      FROM jsonb_array_elements(value -> 'items') x)),
    updated_by = me, updated_at = clock_timestamp() WHERE key = 'master_export.schedules';
  -- notices of a skipped run (off by default); a failure here never fails the run
  BEGIN
    do_notify := p_error IS NOT NULL AND btrim(p_error) <> ''
      AND coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'export.skip_notify'), false);
    IF do_notify AND sched IS NOT NULL THEN
      nm := left(coalesce(nullif(sched ->> 'name', ''), p_id::text), 120);
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
      VALUES (me, 'in_app', 'export_skipped', 'Scheduled export skipped', left('The scheduled export "' || nm || '" did not run: ' || btrim(p_error), 2000), '/admin/settings/data/export');
      FOR adm IN SELECT DISTINCT x.id FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
                 JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL WHERE x.id IS DISTINCT FROM me ORDER BY x.id LOOP
        INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
        VALUES (adm, 'in_app', 'export_skipped', 'Scheduled export skipped', left('The scheduled export "' || nm || '" of its owner did not run: ' || btrim(p_error), 2000), '/admin/settings/data/export');
      END LOOP;
    END IF;
  EXCEPTION WHEN others THEN
    PERFORM public.log_system_write('warn', 'exports', 'schedule notice not written', jsonb_build_object('schedule', p_id, 'error', left(SQLERRM, 200)), NULL, NULL);
  END;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['export_unattended_json()', 'admin_save_export_skip_notify(boolean,text,integer)', 'export_schedule_mark(uuid,uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION export_unattended_json() TO pmis_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION admin_save_export_skip_notify(boolean,text,integer) TO pmis_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION export_schedule_mark(uuid,uuid,text) TO pmis_app';
  END IF;
END $$;
