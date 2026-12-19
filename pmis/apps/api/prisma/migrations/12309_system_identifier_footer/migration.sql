-- 12309: the footer identifier is read from the one internal code identifier source
-- (apps/api/src/settings/system-identifier.ts, mirrored byte-identical for web in
-- packages/contracts). The database no longer carries the identifier literal: the state and
-- public reads return no identifier and the API fills it from that one source on every read.
-- It is not stored, not a setting, and cannot be changed through Settings, the API, or the
-- database; write attempts carrying an identifier field stay refused by system_footer_clean.
-- The year stays derived at read/render time. Links, pages, and settings shape are unchanged.
-- Mirror: db/sql/12309_system_identifier_footer.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- Signed-in settings read: every link (including hidden ones) for the settings screen.
CREATE OR REPLACE FUNCTION system_footer_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.settings WHERE key = 'system.footer';
  RETURN public.system_footer_value() || jsonb_build_object(
    'year', extract(year FROM current_date)::integer,
    'updated_at', CASE WHEN r.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(r.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(r.updated_by), 'null'::jsonb),
    'version', public.settings_etag('system.footer'),
    'can_edit', coalesce(public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL, false));
END $$;

-- Public read for sign-in and the built-in legal pages: visible links only, no internal detail.
CREATE OR REPLACE FUNCTION system_footer_public() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.system_footer_value(); visible_links jsonb := '{}'::jsonb; k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['terms','privacy','security','support','documentation','status','cookies','do_not_share'] LOOP
    IF coalesce((v -> 'links' -> k ->> 'visible')::boolean, true) THEN
      visible_links := visible_links || jsonb_build_object(k, v -> 'links' -> k);
    END IF;
  END LOOP;
  RETURN (v - 'links') || jsonb_build_object(
    'year', extract(year FROM current_date)::integer,
    'links', visible_links,
    'version', public.settings_etag('system.footer'));
END $$;

UPDATE settings
SET description = '12309: standard system footer of Settings > Client Setup. The identifier is read from the one code source and the year is derived; neither is stored here. Changed only through admin_set_system_footer.'
WHERE key = 'system.footer';

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry
    SET description = 'Standard system footer: identifier notice with the current year, legal/support/status links, built-in pages, and bilingual custom text. The identifier and the year are not settings.'
    WHERE key = 'system.footer';
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['system_footer_state()', 'system_footer_public()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION system_footer_state(), system_footer_public() TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('system_identifier_footer_applied', 'workflow', NULL,
        jsonb_build_object('migration', 12309, 'setting', 'system.footer',
          'links', jsonb_build_array('terms','privacy','security','support','documentation','status','cookies','do_not_share')),
        'Footer identifier read from the one internal code identifier source; database carries no identifier literal (migration 12309).');
