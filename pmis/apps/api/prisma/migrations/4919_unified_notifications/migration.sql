-- ENG-24 (3030): one shared notification engine behind every producer, default OFF.
-- Mirror: db/sql/3030_unified_notifications.sql (kept identical to prisma/migrations/3030_unified_notifications/migration.sql).
--
--   * Setting notifications.module = {"version": 0, "enabled": false}, guarded like every guarded key; changed only through
--     admin_set_notifications_module (System Admin, reason, step-up, If-Match, audit). OFF by default; while OFF every
--     current path behaves exactly as before.
--   * The engine (audit: docs/spec/4919-unified-notifications.md): notify_emit (multi-recipient write with the five dedupe
--     modes the producers use today: none, title, title_window, task, module), notify_one (single recipient, returns the
--     notification id or NULL when the user gate blocks the row, for the mail dedupe key of me_notify_admins) and
--     notify_admin_ids (the one canonical system-admin set: active, not break-glass, not deleted). notify() (1097) is
--     re-implemented over notify_emit so exactly one engine remains; its validation and grants are unchanged.
--   * The row triggers keep their role untouched: z_notifications_user_gate (personal prefs, mandatory kinds, dedupe,
--     decision log), z_mail_on_notification (governed mail), notifications_outbound (webhooks, off by default).
--   * Module ON adds exactly one rule, and it never drops a message: a kind missing from notif_catalogue() is logged
--     loudly (System Log, level error) AND still delivered. The catalogue is completed for the existing kinds in the
--     producer waves (W2-W4).
--   * Producer waves W2-W4 re-emit each producer with its INSERT parameter-mapped onto notify_emit, with old-vs-new SQL
--     equality tests. No new table, no new permission key, no grant widening: the engine functions are internal
--     (pmis_definer), the setting doors follow the guarded-key convention.

SELECT set_config('app.region_ids', '*', true);

-- 1. the module switch
INSERT INTO settings (key, value, description, updated_at)
VALUES ('notifications.module', '{"version": 0, "enabled": false}'::jsonb,
        'Unified notifications (3030): one shared engine behind every notification producer, off by default. Changed only through admin_set_notifications_module.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_notifications_module ON settings;
DROP TRIGGER IF EXISTS b_settings_notifications_module_update ON settings;
DROP TRIGGER IF EXISTS b_settings_notifications_module_delete ON settings;
CREATE TRIGGER b_settings_notifications_module BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'notifications.module') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_notifications_module_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'notifications.module' OR NEW.key = 'notifications.module') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_notifications_module_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'notifications.module') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION notifications_module_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((value ->> 'enabled')::boolean, false) FROM public.settings WHERE key = 'notifications.module'
$$;

CREATE OR REPLACE FUNCTION notifications_module_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  -- who may read it: the same rule as the notification policy (0145): view or edit on admin.settings
  PERFORM public.notif_require_reader();
  SELECT * INTO s FROM public.settings WHERE settings.key = 'notifications.module';
  RETURN jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'version', coalesce((s.value ->> 'version')::int, 0),
                            'updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION admin_set_notifications_module(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'notifications module: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'notifications.module' FOR UPDATE;
  v := coalesce(((SELECT value FROM public.settings WHERE key = 'notifications.module') ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(to_jsonb(p_enabled)) IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'true or false.')));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'enabled', p_enabled), updated_by = public.app_actor(), updated_at = now()
  WHERE key = 'notifications.module';
  PERFORM public.log_audit_write('notifications_module_update', 'setting', 'notifications.module', jsonb_build_object('enabled', NOT p_enabled), jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN public.notifications_module_json();
END $$;

-- 2. the engine
-- The one canonical system-admin set: active, not break-glass, not deleted, in the active System Admins group.
CREATE OR REPLACE FUNCTION notify_admin_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT gm.user_id FROM public.group_members gm
    JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
    JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass
$$;

-- Loud catalogue check (module ON): an unknown kind is logged at level error and STILL delivered (a producer typo never
-- drops a message). Returns the kind unchanged so callers can wrap their kind argument.
CREATE OR REPLACE FUNCTION notify_kind_checked(p_kind text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.notifications_module_enabled()
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.notif_catalogue()) t WHERE t ->> 'kind' = p_kind) THEN
    PERFORM public.log_system_write('error', 'notifications', 'notification kind not in the catalogue (delivered anyway)',
      jsonb_build_object('kind', p_kind), public.app_actor(), NULL);
  END IF;
  RETURN p_kind;
END $$;

-- The one write path. Dedupe modes replicate every variant the producers use today:
--   none         plain insert (most producers);
--   title        skip when the same user has the same kind+title already (expiry radar, template change, digests);
--   title_window as title, but only rows newer than now() - p_dedupe_window count (media minimum photos);
--   task         skip when the same user has the same kind for the same task (SLA escalation);
--   module       skip when the same user has the same kind for the same module_key (module without grants).
CREATE OR REPLACE FUNCTION notify_emit(p_recipients uuid[], p_kind text, p_title text, p_body text DEFAULT NULL, p_link text DEFAULT NULL,
                                       p_task uuid DEFAULT NULL, p_region integer DEFAULT NULL, p_module text DEFAULT NULL,
                                       p_dedupe text DEFAULT 'none', p_dedupe_window interval DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer := 0;
BEGIN
  IF p_dedupe NOT IN ('none', 'title', 'title_window', 'task', 'module') THEN
    RAISE EXCEPTION 'notify_emit: bad dedupe mode %', p_dedupe USING ERRCODE = 'raise_exception';
  END IF;
  -- the catalogue check runs once per real emit: the policy fan-out re-emits the same kind with no recipients when nobody else is added, which must not log twice
  IF coalesce(cardinality(p_recipients), 0) > 0 THEN PERFORM public.notify_kind_checked(p_kind); END IF;
  IF p_dedupe = 'none' THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
    SELECT u, 'in_app', p_kind, p_title, p_body, p_task, p_link, p_region, p_module FROM unnest(p_recipients) u WHERE u IS NOT NULL;
  ELSIF p_dedupe = 'title' THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
    SELECT u, 'in_app', p_kind, p_title, p_body, p_task, p_link, p_region, p_module FROM unnest(p_recipients) u WHERE u IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = u AND x.kind = p_kind AND x.title = p_title);
  ELSIF p_dedupe = 'title_window' THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
    SELECT u, 'in_app', p_kind, p_title, p_body, p_task, p_link, p_region, p_module FROM unnest(p_recipients) u WHERE u IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = u AND x.kind = p_kind AND x.title = p_title
                      AND x.created_at > now() - coalesce(p_dedupe_window, interval '7 days'));
  ELSIF p_dedupe = 'task' THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
    SELECT u, 'in_app', p_kind, p_title, p_body, p_task, p_link, p_region, p_module FROM unnest(p_recipients) u WHERE u IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = u AND x.kind = p_kind AND x.task_id = p_task);
  ELSE
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
    SELECT u, 'in_app', p_kind, p_title, p_body, p_task, p_link, p_region, p_module FROM unnest(p_recipients) u WHERE u IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = u AND x.kind = p_kind AND x.module_key = p_module);
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- The single-recipient form: returns the notification id, NULL when the user gate blocks the row (the mail dedupe key of
-- me_notify_admins needs the id; every other producer uses notify_emit).
CREATE OR REPLACE FUNCTION notify_one(p_recipient uuid, p_kind text, p_title text, p_body text DEFAULT NULL, p_link text DEFAULT NULL,
                                      p_task uuid DEFAULT NULL, p_region integer DEFAULT NULL, p_module text DEFAULT NULL,
                                      p_dedupe text DEFAULT 'none', p_dedupe_window interval DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid;
BEGIN
  IF p_recipient IS NULL THEN RETURN NULL; END IF;
  PERFORM public.notify_kind_checked(p_kind);
  IF p_dedupe = 'title' AND EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = p_recipient AND x.kind = p_kind AND x.title = p_title) THEN RETURN NULL; END IF;
  IF p_dedupe = 'title_window' AND EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = p_recipient AND x.kind = p_kind AND x.title = p_title
                                           AND x.created_at > now() - coalesce(p_dedupe_window, interval '7 days')) THEN RETURN NULL; END IF;
  IF p_dedupe = 'task' AND EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = p_recipient AND x.kind = p_kind AND x.task_id = p_task) THEN RETURN NULL; END IF;
  IF p_dedupe = 'module' AND EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = p_recipient AND x.kind = p_kind AND x.module_key = p_module) THEN RETURN NULL; END IF;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
  VALUES (p_recipient, 'in_app', p_kind, p_title, p_body, p_task, p_link, p_region, p_module)
  RETURNING id INTO nid;
  RETURN nid;
END $$;

-- 3. notify() (1097) re-implemented over the engine: same validation, same rows, same grants (kept by CREATE OR REPLACE).
CREATE OR REPLACE FUNCTION notify(p_event text, p_entity text, p_entity_id uuid, p_recipients uuid[], p_title text, p_body text DEFAULT NULL, p_link text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_event IS NULL OR p_event !~ '^[a-z][a-z0-9_]{1,60}$' THEN RAISE EXCEPTION 'bad event kind' USING ERRCODE = 'raise_exception'; END IF;
  IF p_title IS NULL OR btrim(p_title) = '' THEN RAISE EXCEPTION 'a title is required' USING ERRCODE = 'raise_exception'; END IF;
  RETURN public.notify_emit(p_recipients, p_event, btrim(p_title), p_body, p_link, CASE WHEN p_entity = 'task' THEN p_entity_id ELSE NULL END, NULL, NULL, 'none', NULL);
END $$;

-- 4. grants: the door convention, nothing wider
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notifications_module_enabled()', 'notifications_module_json()', 'admin_set_notifications_module(boolean,text,integer)',
    'notify_admin_ids()', 'notify_kind_checked(text)',
    'notify_emit(uuid[],text,text,text,text,uuid,integer,text,text,interval)', 'notify_one(uuid,text,text,text,text,uuid,integer,text,text,interval)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  -- the identity writers (idm_*, owner pmis_identity_owner) emit their notices through the engine since W4; they get the two emit
  -- functions and nothing else (the 044 / 054 precedent), pmis_app gets neither
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_identity_owner') THEN
    GRANT EXECUTE ON FUNCTION notify_emit(uuid[],text,text,text,text,uuid,integer,text,text,interval),
      notify_one(uuid,text,text,text,text,uuid,integer,text,text,interval) TO pmis_identity_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notifications_module_json(), admin_set_notifications_module(boolean,text,integer) TO pmis_app;
  END IF;
END $$;
