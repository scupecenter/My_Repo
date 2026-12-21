-- 12232_perf_ui_persisted (above main 12226): persisted completion for PERF-20261213-08/09/10.
-- Stored hierarchical settings (global -> tenant -> project -> role -> user)
-- for duplicate-request prevention + stale-search cancellation + debounce,
-- fixed-dimension skeletons, and modern images with lazy load + fallback.
-- Reuses the one existing settings store (ai48_settings, migration 12231 on
-- this carrier) under the key 'perf.ui'; no new table and no parallel engine.
-- Scope is always server-derived: app_actor(), role assignments. The user
-- layer id is forced to the actor; shared layers need edit on admin.settings
-- in the real permission grid. Every save is versioned, history-kept and
-- audited. Idempotent: CREATE OR REPLACE / ON CONFLICT DO NOTHING only.

CREATE OR REPLACE FUNCTION public.perf_settings_resolve(p_project text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); layers jsonb := '[]'::jsonb; r record; roles text[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'perf: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(array_agg(DISTINCT ro.code), '{}') INTO roles FROM public.user_role_assignments a
    JOIN public.roles ro ON ro.id = a.role_id
    WHERE a.user_id = actor AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now());
  FOR r IN SELECT * FROM public.ai48_settings s WHERE s.key = 'perf.ui' AND (
      s.scope IN ('global','tenant')
      OR (s.scope = 'project' AND p_project IS NOT NULL AND s.scope_id = p_project)
      OR (s.scope = 'role' AND s.scope_id = ANY (roles))
      OR (s.scope = 'user' AND s.scope_id = actor::text))
    ORDER BY CASE s.scope WHEN 'global' THEN 1 WHEN 'tenant' THEN 2 WHEN 'project' THEN 3 WHEN 'role' THEN 4 ELSE 5 END
  LOOP layers := layers || jsonb_build_object('scope', r.scope, 'scope_id', r.scope_id, 'value', r.value, 'version', r.version, 'updated_at', r.updated_at); END LOOP;
  RETURN jsonb_build_object('key', 'perf.ui', 'project', p_project, 'layers', layers,
    'found', jsonb_array_length(layers) > 0);
END $$;

CREATE OR REPLACE FUNCTION public.perf_settings_save(p_scope text, p_scope_id text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); sid text := coalesce(p_scope_id, ''); old record; v int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'perf: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope NOT IN ('global','tenant','project','role','user') THEN RAISE EXCEPTION 'perf: bad scope' USING ERRCODE = 'raise_exception'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN RAISE EXCEPTION 'perf: reason required' USING ERRCODE = 'raise_exception'; END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN RAISE EXCEPTION 'perf: value must be an object' USING ERRCODE = 'raise_exception'; END IF;
  IF p_scope = 'user' THEN
    sid := actor::text; -- server-derived, body scope_id is ignored for the user layer
  ELSIF NOT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction") THEN
    RAISE EXCEPTION 'perf: edit on admin.settings required for shared layers' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_scope IN ('global','tenant') THEN sid := ''; END IF;
  SELECT * INTO old FROM public.ai48_settings WHERE scope = p_scope AND scope_id = sid AND key = 'perf.ui' FOR UPDATE;
  v := coalesce(old.version, 0) + 1;
  INSERT INTO public.ai48_settings (scope, scope_id, key, value, version, reason, updated_by, updated_at)
  VALUES (p_scope, sid, 'perf.ui', p_value, v, p_reason, actor, now())
  ON CONFLICT (scope, scope_id, key) DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version,
    reason = EXCLUDED.reason, updated_by = EXCLUDED.updated_by, updated_at = now();
  INSERT INTO public.ai48_settings_history (scope, scope_id, key, value, version, reason, changed_by)
  VALUES (p_scope, sid, 'perf.ui', p_value, v, p_reason, actor);
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, before, after, reason, module_key, via)
  VALUES ('perf_settings_save', 'perf_setting', p_scope || ':' || sid || ':perf.ui', actor,
          CASE WHEN old IS NULL THEN NULL ELSE old.value END, p_value, p_reason, 'admin.settings', 'api');
  RETURN jsonb_build_object('scope', p_scope, 'scope_id', sid, 'key', 'perf.ui', 'value', p_value, 'version', v);
END $$;

CREATE OR REPLACE FUNCTION public.perf_settings_rollback(p_scope text, p_scope_id text, p_to_version int, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); sid text := coalesce(p_scope_id, ''); h record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'perf: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope = 'user' THEN sid := actor::text; END IF;
  IF p_scope IN ('global','tenant') THEN sid := ''; END IF;
  SELECT * INTO h FROM public.ai48_settings_history
   WHERE scope = p_scope AND scope_id = sid AND key = 'perf.ui' AND version = p_to_version
   ORDER BY id DESC LIMIT 1;
  IF h IS NULL THEN RAISE EXCEPTION 'perf: no such settings version' USING ERRCODE = 'raise_exception'; END IF;
  RETURN public.perf_settings_save(p_scope, sid, h.value, p_reason);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.perf_settings_resolve(text)',
    'public.perf_settings_save(text,text,jsonb,text)',
    'public.perf_settings_rollback(text,text,int,text)']
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Seed the global layer with the safe defaults (stored, editable, audited thereafter).
INSERT INTO public.ai48_settings (scope, scope_id, key, value, version, reason)
VALUES ('global', '', 'perf.ui',
  '{"dedupeGet": true, "searchDebounceMs": 250, "filterDebounceMs": 300, "skeletonRows": 5, "skeletonCards": 4, "skeletonRowHeightPx": 48, "skeletonCardHeightPx": 96, "imageFormats": ["avif", "webp"], "imageWidths": [320, 640, 960, 1280], "imageSizes": "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw", "lazyNonCriticalImages": true}'::jsonb,
  1, 'perf ui global seed')
ON CONFLICT (scope, scope_id, key) DO NOTHING;
INSERT INTO public.ai48_settings_history (scope, scope_id, key, value, version, reason)
SELECT scope, scope_id, key, value, version, reason FROM public.ai48_settings
WHERE scope='global' AND scope_id='' AND key='perf.ui'
  AND NOT EXISTS (SELECT 1 FROM public.ai48_settings_history h WHERE h.key='perf.ui' AND h.version=1);
