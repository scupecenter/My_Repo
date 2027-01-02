-- 202701021427_settings_defaults (contract 0.15.1391): a read-only reader that says which settings differ from what the system shipped with.
-- Mirror: apps/api/prisma/migrations/202701021427_settings_defaults/migration.sql (kept byte-identical).
--
-- No new table and no new write. Every save of a setting already writes an audit row (entity type setting, entity id = the setting key) with the value before and
-- after. The value before the FIRST saved change is the value the system shipped with (the seed row), and the value after the LAST saved change is what is set now.
-- So for each setting that has been saved at least once:
--   default = the value before the first audit row, changed = (value after the last audit row) differs from it.
-- A setting never saved is at its default and is not listed (the client treats a missing key as "not changed"). A setting whose first audit row carries no value
-- before (a create) is not listed either: its default is not known from the audit rows. The version counter and the catalogue are left out of the comparison.
-- Limit: it reads the audit log, so a first row removed by the audit-log retention rule makes the default the oldest value that is still kept.
-- Rights: the API requires the Settings screen (admin.settings view), the same right as the screens. The function reads only audit rows of entity type setting, so the
-- audit log's own reader rules are not widened (the same shape as settings_change_log, 575).

CREATE OR REPLACE FUNCTION settings_defaults() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE out jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', f.entity_id, 'default', f.v, 'changed', l.v IS DISTINCT FROM f.v) ORDER BY f.entity_id), '[]'::jsonb) INTO out
    FROM (SELECT DISTINCT ON (a.entity_id) a.entity_id,
                 CASE WHEN jsonb_typeof(a.before) = 'object' THEN a.before - 'version' - 'catalogue' ELSE a.before END AS v
            FROM public.audit_log a WHERE a.entity_type = 'setting' AND a.entity_id IS NOT NULL ORDER BY a.entity_id, a.id ASC) f
    JOIN (SELECT DISTINCT ON (a.entity_id) a.entity_id,
                 CASE WHEN jsonb_typeof(a.after) = 'object' THEN a.after - 'version' - 'catalogue' ELSE a.after END AS v
            FROM public.audit_log a WHERE a.entity_type = 'setting' AND a.entity_id IS NOT NULL ORDER BY a.entity_id, a.id DESC) l ON l.entity_id = f.entity_id
   WHERE f.v IS NOT NULL;
  RETURN out;
END
$$;

DO $$
BEGIN
  ALTER FUNCTION settings_defaults() OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION settings_defaults() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION settings_defaults() TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION settings_defaults() TO sham_app;
  END IF;
END $$;
