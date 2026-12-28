-- 999603_settings_effective_scopes: SET-03 scoped resolution door + SET-19 registry-default fallback.
-- Mirror: apps/api/prisma/migrations/999603_settings_effective_scopes/migration.sql (byte-identical).
-- settings_effective(key, project, user, device) is the one value reader: user, device, project,
-- global, system, then the registry default. settings_eff is the global effective view. Scope
-- choices are trimmed to global/system for keys with no declared consumer beyond the registry.
SELECT set_config('app.region_ids', '*', true);
SELECT set_config('app.settings_migration', 'on', true);

CREATE OR REPLACE FUNCTION settings_effective(p_key text, p_project text DEFAULT NULL,
  p_user uuid DEFAULT NULL, p_device text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb;
BEGIN
  IF p_user IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped
     WHERE key = p_key AND scope = 'user' AND scope_user = p_user;
    IF v IS NOT NULL THEN RETURN v; END IF;
  END IF;
  IF p_device IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped
     WHERE key = p_key AND scope = 'device' AND scope_device = p_device;
    IF v IS NOT NULL THEN RETURN v; END IF;
  END IF;
  IF p_project IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped
     WHERE key = p_key AND scope = 'project' AND scope_project = p_project;
    IF v IS NOT NULL THEN RETURN v; END IF;
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = p_key;
  IF v IS NOT NULL THEN RETURN v; END IF;
  SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'system';
  IF v IS NOT NULL THEN RETURN v; END IF;
  SELECT default_value INTO v FROM public.settings_registry WHERE key = p_key;
  RETURN v;
END $$;

CREATE OR REPLACE VIEW public.settings_eff AS
SELECT r.key, coalesce(s.value, r.default_value) AS value,
       CASE WHEN s.key IS NOT NULL THEN 'global' ELSE 'default' END AS scope,
       r.group_name, r.kind, r.sensitive
FROM public.settings_registry r
LEFT JOIN public.settings s ON s.key = r.key;
COMMENT ON VIEW public.settings_eff IS '999603: global effective setting value (stored row, else registry default) per registered key.';

-- Direct-reader inventory for the rewire programme: functions still naming the settings table,
-- so the remaining count is measured, never guessed (relkind r/p tables only in the table list).
CREATE OR REPLACE FUNCTION settings_direct_readers_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object(
    'functions_reading_settings_directly', (
      SELECT count(*)::int FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.prokind = 'f'
        AND p.prosrc ~* '(from|join)[[:space:]]+(public\.)?settings([^_a-z]|$)'
        AND p.proname NOT LIKE 'settings\_%'
        AND p.proname NOT LIKE 'admin\_%setting%'),
    'tables', coalesce((
      SELECT jsonb_agg(c.relname ORDER BY c.relname) FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
        AND c.relname IN ('settings','settings_scoped','settings_registry')), '[]'::jsonb));
END $$;

-- Hide scope choices with no project/user/device consumer context (SET-03 fix 4).
UPDATE public.settings_registry
SET scopes = ARRAY['system','global']
WHERE scopes && ARRAY['project','user','device']
  AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(consumers) c
    WHERE c ->> 'surface' IN ('project','user','device','mobile','connect'));

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_effective(text,text,uuid,text)','settings_direct_readers_json()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_effective_applied', 'workflow', NULL, jsonb_build_object('migration', 999603),
        'Scoped settings resolution door and effective view (migration 999603).');
