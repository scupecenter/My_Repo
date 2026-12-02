-- 3911_notify_resolvers (U-03 step 2, one writer for notifications): recipient resolvers and a module-aware writer next to notify() (db/sql/1097).
-- Mirror: db/sql/3911_notify_resolvers.sql (kept byte-identical).
--
-- Reused, not rebuilt: notify() (1097) and the trigger layers on notifications (policy 0530, personal 0583, scope 0040). Added, all additive functions:
--   1. notif_admin_ids(): the active System Admins, same rule as p4b_admins() (active, not deleted, not break-glass).
--   2. notify_admins(event, entity, entity_id, title, body, link): notify() to those people.
--   3. notify_module(event, entity, entity_id, recipients, title, body, link, module_key): notify() that also sets module_key (the security and
--      system alert notices set it today with a direct insert).
-- No table, no RLS, no permission key. EXECUTE only (listed in the pull request). A caller never sees a row it could not see before: the rows go
-- through the same insert and the same triggers as notify().
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION notif_admin_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT gm.user_id FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
  JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass
$$;

CREATE OR REPLACE FUNCTION notify_admins(p_event text, p_entity text, p_entity_id uuid, p_title text, p_body text DEFAULT NULL, p_link text DEFAULT NULL) RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.notify(p_event, p_entity, p_entity_id, ARRAY(SELECT public.notif_admin_ids()), p_title, p_body, p_link)
$$;

CREATE OR REPLACE FUNCTION notify_module(p_event text, p_entity text, p_entity_id uuid, p_recipients uuid[], p_title text, p_body text, p_link text, p_module_key text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int := 0; u uuid; tid uuid;
BEGIN
  IF p_event IS NULL OR p_event !~ '^[a-z][a-z0-9_]{1,60}$' THEN RAISE EXCEPTION 'bad event kind' USING ERRCODE = 'raise_exception'; END IF;
  IF p_title IS NULL OR btrim(p_title) = '' THEN RAISE EXCEPTION 'a title is required' USING ERRCODE = 'raise_exception'; END IF;
  tid := CASE WHEN p_entity = 'task' THEN p_entity_id ELSE NULL END;
  FOREACH u IN ARRAY coalesce(p_recipients, ARRAY[]::uuid[]) LOOP
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, module_key)
    VALUES (u, 'in_app', p_event, btrim(p_title), p_body, tid, p_link, p_module_key)
    ON CONFLICT DO NOTHING;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['notif_admin_ids()', 'notify_admins(text,text,uuid,text,text,text)', 'notify_module(text,text,uuid,uuid[],text,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notif_admin_ids(), notify_admins(text,text,uuid,text,text,text), notify_module(text,text,uuid,uuid[],text,text,text,text) TO pmis_app;
  END IF;
END $$;
