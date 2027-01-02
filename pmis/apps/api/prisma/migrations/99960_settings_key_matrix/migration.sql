-- 99960_settings_key_matrix: the settings key matrix over the central registry (9639/9640).
-- Mirror: db/sql/99960_settings_key_matrix.sql (kept byte-identical).
--
-- Every registered key, in every domain (group_name), has exactly one definition (the registry
-- primary key), one owner door, one shipped default, its declared consumers and one declared
-- rollback: clearing the layer through the one delete door, which falls back to the next layer
-- and then to the registry default. This migration fills the two gaps that can be filled without
-- guessing (a missing owner door is the engine write door, as declared in 9642; a missing consumer
-- list is generated from the declared screen, as in 9640) and adds the generated matrix reader
-- settings_key_matrix_json(): per domain and per key the definition, owner, default (masked when
-- sensitive), screen, consumers, rollback declaration and completeness flags, plus the summary
-- counts of every gap. Nothing is hidden: a key still missing a screen or a consumer is named in
-- the summary, never silently dropped. No permission, role or grant change beyond the new function.

SELECT set_config('app.region_ids', '*', true);

UPDATE public.settings_registry SET owner_door = 'admin_save_setting' WHERE owner_door IS NULL;

UPDATE public.settings_registry SET consumers = jsonb_build_array(
  jsonb_build_object('surface', 'web', 'route', screen, 'en', description, 'ar', NULL))
WHERE coalesce(consumers, '[]'::jsonb) = '[]'::jsonb AND screen IS NOT NULL AND screen <> 'no screen';

CREATE OR REPLACE FUNCTION settings_key_matrix_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings key matrix: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'domains', coalesce((
      SELECT jsonb_agg(jsonb_build_object('domain', d.group_name, 'keys', d.n,
        'missing_owner', d.missing_owner, 'missing_consumers', d.missing_consumers,
        'missing_screen', d.missing_screen) ORDER BY d.group_name)
      FROM (SELECT group_name, count(*)::int AS n,
              count(*) FILTER (WHERE owner_door IS NULL)::int AS missing_owner,
              count(*) FILTER (WHERE coalesce(consumers, '[]'::jsonb) = '[]'::jsonb)::int AS missing_consumers,
              count(*) FILTER (WHERE screen IS NULL)::int AS missing_screen
            FROM public.settings_registry GROUP BY group_name) d), '[]'::jsonb),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'key', r.key, 'domain', r.group_name, 'kind', r.kind,
        'definition', 'settings_registry', 'definitions', 1,
        'owner_door', r.owner_door,
        'default', CASE WHEN coalesce(r.sensitive, false) THEN NULL ELSE r.default_value END,
        'sensitive', coalesce(r.sensitive, false),
        'screen', r.screen, 'section', r.editor ->> 'section',
        'scopes', to_jsonb(r.scopes), 'consumers', r.consumers,
        'rollback', jsonb_build_object('method', 'delete_layer', 'door', 'admin_delete_setting',
          'endpoint', 'POST /settings/engine/rollback',
          'falls_back_to', 'next_layer_then_registry_default'),
        'complete', r.owner_door IS NOT NULL AND coalesce(r.consumers, '[]'::jsonb) <> '[]'::jsonb
                    AND r.screen IS NOT NULL
      ) ORDER BY r.group_name, r.key)
      FROM public.settings_registry r), '[]'::jsonb),
    'summary', jsonb_build_object(
      'total', (SELECT count(*)::int FROM public.settings_registry),
      'domains', (SELECT count(DISTINCT group_name)::int FROM public.settings_registry),
      'missing_owner', coalesce((SELECT jsonb_agg(key ORDER BY key) FROM public.settings_registry WHERE owner_door IS NULL), '[]'::jsonb),
      'missing_consumers', coalesce((SELECT jsonb_agg(key ORDER BY key) FROM public.settings_registry WHERE coalesce(consumers, '[]'::jsonb) = '[]'::jsonb), '[]'::jsonb),
      'missing_screen', coalesce((SELECT jsonb_agg(key ORDER BY key) FROM public.settings_registry WHERE screen IS NULL), '[]'::jsonb),
      'complete', NOT EXISTS (SELECT 1 FROM public.settings_registry
        WHERE owner_door IS NULL OR coalesce(consumers, '[]'::jsonb) = '[]'::jsonb OR screen IS NULL)));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_key_matrix_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_key_matrix_applied', 'workflow', NULL,
        jsonb_build_object('migration', 99960, 'registry', 'settings_registry'),
        'The settings key matrix over the central registry (migration 99960).');
