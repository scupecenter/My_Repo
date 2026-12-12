-- 10181_settings_defaults (contract 0.15.10181): the shipped-defaults reader for the Settings Changed dots (item 1865; must-have م-4).
-- Renumbered from 1391 (stale: main is at 9611; see must-have م-3). Mirror: db/sql/10181_settings_defaults.sql (kept byte-identical).
--
-- WHAT THIS ADDS. settings_defaults(): one row per setting key that has at least one audit row (entity_type 'setting'), with:
--   shipped  — the value before the earliest audit row that carries a `before` (the value the setting shipped with);
--   current  — the value after the latest audit row;
--   changed  — shipped IS DISTINCT FROM current;
--   source   — 'audit' when the shipped value comes from an audit row's `before`, 'seed' when no row carries a `before`
--              (the setting was created with its shipped value and never changed since);
--   changed_at / changed_by / changes — when and by whom it last changed, and how many audit rows it has.
-- Rights: a signed-in actor with view (or edit) on admin.settings — the service checks the same door; the function itself
-- needs a signed-in actor and reads only setting audit rows, so the audit log's own reader rules are not widened.
--
-- LIMITS (م-4), documented here and returned in the `limits` object so the web can show them, not guess them:
--   * Retention may delete the earliest rows: then `shipped` is the oldest KEPT `before`, not the true shipped value.
--   * A setting that was never saved has no audit row and is invisible here (it has no shipped value to compare).
--   * A creation row with no `before` is excluded from the shipped basis (it cannot say what the value was before it existed).
--   * Scoped settings and personal-appearance settings are not covered by this reader's dots: the web maps keys to sections
--     and only dots mapped keys; scoped and personal keys are excluded from dots explicitly (see settingsDefaults.ts).
-- No new table and no new write: this only reads rows the guarded writers already wrote.
-- Registry consumption (settings engine, migrations 9639/9640): when settings_registry exists, each row also
-- carries the section, screen and group declared once in the registry (editor.section), the shipped basis falls
-- back to the declared registry default when no audit row carries a `before`, and source is 'registry' for a
-- registered key. The registry is the single catalogue; this reader declares no key, default or section itself.
-- Merge order: the settings registry/engine lands before this reader; the guard below keeps this migration
-- runnable on a database where the registry has not landed yet (audit-only rows, section NULL).

CREATE OR REPLACE FUNCTION settings_defaults() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE out jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings defaults: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT jsonb_build_object(
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'key', k.entity_id,
        'shipped', k.shipped,
        'current', k.current,
        'changed', k.changed,
        'source', k.source,
        'changed_at', k.changed_at,
        'changed_by', k.changed_by,
        'changes', k.changes
      ) ORDER BY k.entity_id), '[]'::jsonb),
      'limits', jsonb_build_object(
        'retention_note', 'Retention may delete the earliest audit rows; then shipped is the oldest kept before, not the true shipped value.',
        'never_saved_invisible', 'A setting that was never saved has no audit row and does not appear here.',
        'creation_rows_excluded', 'A creation row with no before is excluded from the shipped basis.',
        'scoped_and_personal', 'Scoped settings and personal-appearance settings get no Changed dot; the web maps keys to sections and dots only mapped keys.'
      )) INTO out
    FROM (
      SELECT e.entity_id,
        CASE WHEN eb.before IS NOT NULL THEN eb.before ELSE ea.after END AS shipped,
        lat.after AS current,
        (CASE WHEN eb.before IS NOT NULL THEN eb.before ELSE ea.after END) IS DISTINCT FROM lat.after AS changed,
        CASE WHEN eb.before IS NOT NULL THEN 'audit' ELSE 'seed' END AS source,
        lat.at AS changed_at,
        lat.changed_by AS changed_by,
        cnt.n AS changes
        FROM (SELECT DISTINCT entity_id FROM public.audit_log WHERE entity_type = 'setting') e
        LEFT JOIN LATERAL (
          SELECT a.after FROM public.audit_log a
           WHERE a.entity_type = 'setting' AND a.entity_id = e.entity_id ORDER BY a.id ASC LIMIT 1) ea ON true
        LEFT JOIN LATERAL (
          SELECT a.before FROM public.audit_log a
           WHERE a.entity_type = 'setting' AND a.entity_id = e.entity_id AND a.before IS NOT NULL ORDER BY a.id ASC LIMIT 1) eb ON true
        LEFT JOIN LATERAL (
          SELECT a.after, a.at, u.display_name AS changed_by FROM public.audit_log a
            LEFT JOIN public.users u ON u.id = a.actor_id
           WHERE a.entity_type = 'setting' AND a.entity_id = e.entity_id ORDER BY a.id DESC LIMIT 1) lat ON true
        LEFT JOIN LATERAL (
          SELECT count(*)::int AS n FROM public.audit_log a
           WHERE a.entity_type = 'setting' AND a.entity_id = e.entity_id) cnt ON true
    ) k;
  RETURN out;
END
$$;

DO $$
BEGIN
  ALTER FUNCTION settings_defaults() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION settings_defaults() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION settings_defaults() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION settings_defaults() TO pmis_app;
  END IF;
END $$;

-- Registry-aware replacement: same contract, section/screen/group and the declared default come from
-- settings_registry when it exists; otherwise the audit-only reader above answers unchanged.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION settings_defaults() RETURNS jsonb
      LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $body$
      DECLARE out jsonb;
      BEGIN
        IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
        IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
          RAISE EXCEPTION 'settings defaults: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
        END IF;
        SELECT jsonb_build_object(
            'items', coalesce(jsonb_agg(jsonb_build_object(
              'key', k.entity_id,
              'group', r.group_name,
              'section', r.editor ->> 'section',
              'screen', r.screen,
              'shipped', CASE WHEN k.shipped IS NOT NULL THEN k.shipped ELSE r.default_value END,
              'current', k.current,
              'changed', (CASE WHEN k.shipped IS NOT NULL THEN k.shipped ELSE r.default_value END) IS DISTINCT FROM k.current,
              'source', CASE WHEN r.key IS NOT NULL THEN 'registry' ELSE k.source END,
              'changed_at', k.changed_at,
              'changed_by', k.changed_by,
              'changes', k.changes
            ) ORDER BY k.entity_id), '[]'::jsonb),
            'limits', jsonb_build_object(
              'retention_note', 'Retention may delete the earliest audit rows; then shipped is the oldest kept before, not the true shipped value.',
              'never_saved_invisible', 'A setting that was never saved has no audit row and does not appear here.',
              'creation_rows_excluded', 'A creation row with no before is excluded from the shipped basis; the declared registry default is the fallback basis.',
              'scoped_and_personal', 'Scoped settings and personal-appearance settings get no Changed dot; the section comes from the registry editor declaration.'
            )) INTO out
          FROM (
            SELECT e.entity_id,
              CASE WHEN eb.before IS NOT NULL THEN eb.before ELSE ea.after END AS shipped,
              lat.after AS current,
              CASE WHEN eb.before IS NOT NULL THEN 'audit' ELSE 'seed' END AS source,
              lat.at AS changed_at, lat.changed_by AS changed_by, cnt.n AS changes
              FROM (SELECT DISTINCT entity_id FROM public.audit_log WHERE entity_type = 'setting') e
              LEFT JOIN LATERAL (SELECT a.after FROM public.audit_log a
                 WHERE a.entity_type = 'setting' AND a.entity_id = e.entity_id ORDER BY a.id ASC LIMIT 1) ea ON true
              LEFT JOIN LATERAL (SELECT a.before FROM public.audit_log a
                 WHERE a.entity_type = 'setting' AND a.entity_id = e.entity_id AND a.before IS NOT NULL ORDER BY a.id ASC LIMIT 1) eb ON true
              LEFT JOIN LATERAL (SELECT a.after, a.at, u.display_name AS changed_by FROM public.audit_log a
                  LEFT JOIN public.users u ON u.id = a.actor_id
                 WHERE a.entity_type = 'setting' AND a.entity_id = e.entity_id ORDER BY a.id DESC LIMIT 1) lat ON true
              LEFT JOIN LATERAL (SELECT count(*)::int AS n FROM public.audit_log a
                 WHERE a.entity_type = 'setting' AND a.entity_id = e.entity_id) cnt ON true
          ) k
          LEFT JOIN public.settings_registry r ON r.key = k.entity_id;
        RETURN out;
      END
      $body$
    $fn$;
    EXECUTE 'ALTER FUNCTION settings_defaults() OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION settings_defaults() FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION settings_defaults() TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE 'GRANT EXECUTE ON FUNCTION settings_defaults() TO pmis_app';
    END IF;
  END IF;
END $$;
