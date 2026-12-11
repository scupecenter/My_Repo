-- 9612_tracker_sync_alias: the tracker sync integration (FT-42) used to be addressed as `jira`.
-- Mirror: db/sql/9612_tracker_sync_alias.sql (kept identical).
--
-- WHAT THIS CHANGES. The stored kind/system value `jira` becomes the generic `tracker` (the name
-- the code already used for FT-42: "two-way tracker sync"). The applied migration 4296 is history
-- and is NOT edited; this forward migration renames what it created.
--   1. Stored rows: ext_integration_settings.kind, sync_links.system and sync_events.system
--      move from `jira` to `tracker` (no row is created or deleted).
--   2. The CHECK constraints that enumerate the old name are replaced with ones that enumerate
--      `tracker` (same tables, same constraint names).
--   3. ext_settings_json() lists `tracker` (same position, 4th) and ext_setting_save() accepts
--      `tracker` instead of `jira`. Owner, signature and ACL stay (CREATE OR REPLACE).
-- The API keeps accepting `jira` as an input alias only (normalized to `tracker` before any
-- call reaches the database), so existing webhook configurations keep working. Audit rows keep
-- the value they were written with (history). No table, grant, role or permission change.
-- SAFE TO REPEAT: a second run drops nothing (no `jira` CHECK is left), updates zero rows and
-- skips the CHECKs and the audit row it already added.

-- 1. Drop the CHECK constraints that enumerate the old name (found by their definition, not by
-- a guessed name: the 4296 CHECKs are inline, so Postgres named them).
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname, conrelid FROM pg_constraint
    WHERE conrelid IN ('public.ext_integration_settings'::regclass,
        'public.sync_links'::regclass, 'public.sync_events'::regclass)
      AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%jira%' LOOP
    EXECUTE 'ALTER TABLE ' || c.conrelid::regclass::text || ' DROP CONSTRAINT ' || quote_ident(c.conname);
  END LOOP;
END $$;

-- 2. Migrate the stored rows to the generic name.
UPDATE public.ext_integration_settings SET kind = 'tracker' WHERE kind = 'jira';
UPDATE public.sync_links SET system = 'tracker' WHERE system = 'jira';
UPDATE public.sync_events SET system = 'tracker' WHERE system = 'jira';

-- 3. Re-add the CHECK constraints with the generic name (skipped when already present).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.ext_integration_settings'::regclass
      AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%tracker%') THEN
    ALTER TABLE public.ext_integration_settings
      ADD CONSTRAINT ext_integration_settings_kind_check
      CHECK (kind IN ('scim', 'esign', 'erp', 'tracker', 'release'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.sync_links'::regclass
      AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%tracker%') THEN
    ALTER TABLE public.sync_links
      ADD CONSTRAINT sync_links_system_check CHECK (system IN ('erp', 'tracker'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.sync_events'::regclass
      AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%tracker%') THEN
    ALTER TABLE public.sync_events
      ADD CONSTRAINT sync_events_system_check CHECK (system IN ('erp', 'tracker'));
  END IF;
END $$;

-- 4. The two settings doors enumerate the kinds; replace the old name with the generic one.
CREATE OR REPLACE FUNCTION public.ext_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object('items', (
    SELECT jsonb_agg(jsonb_build_object(
      'kind', k.kind,
      'enabled', COALESCE(s.enabled, k.kind = 'release'),
      'config', COALESCE(s.config, '{}'::jsonb),
      'has_secret', s.secret_enc IS NOT NULL,
      'version', COALESCE(s.version, 0),
      'updated_at', s.updated_at) ORDER BY k.ord)
    FROM (VALUES ('scim', 1), ('esign', 2), ('erp', 3), ('tracker', 4), ('release', 5)) AS k(kind, ord)
    LEFT JOIN public.ext_integration_settings s ON s.kind = k.kind));
END $$;

CREATE OR REPLACE FUNCTION public.ext_setting_save(p_kind text, p_enabled boolean, p_config jsonb,
  p_secret_enc text, p_clear_secret boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.ext_integration_settings%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_kind NOT IN ('scim', 'esign', 'erp', 'tracker', 'release') THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_enabled IS NULL OR p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled and a config object are required.'));
  END IF;
  SELECT * INTO cur FROM public.ext_integration_settings WHERE kind = p_kind FOR UPDATE;
  before := CASE WHEN cur.kind IS NULL THEN NULL ELSE
    jsonb_build_object('enabled', cur.enabled, 'config', cur.config, 'has_secret', cur.secret_enc IS NOT NULL) END;
  IF p_enabled AND p_kind <> 'release'
     AND COALESCE(p_secret_enc, CASE WHEN p_clear_secret THEN NULL ELSE cur.secret_enc END) IS NULL THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'A secret is required before this integration can be enabled.'));
  END IF;
  INSERT INTO public.ext_integration_settings (kind, enabled, config, secret_enc, updated_by)
  VALUES (p_kind, p_enabled, p_config,
          CASE WHEN p_clear_secret THEN NULL ELSE p_secret_enc END, public.app_actor())
  ON CONFLICT (kind) DO UPDATE SET enabled = EXCLUDED.enabled, config = EXCLUDED.config,
    secret_enc = CASE WHEN p_clear_secret THEN NULL
                      WHEN p_secret_enc IS NOT NULL THEN p_secret_enc
                      ELSE public.ext_integration_settings.secret_enc END,
    version = public.ext_integration_settings.version + 1,
    updated_by = public.app_actor(), updated_at = now()
  RETURNING * INTO cur;
  PERFORM public.ext_audit('ext_integration_setting_save', 'ext_integration_setting', p_kind, before,
    jsonb_build_object('enabled', cur.enabled, 'config', cur.config, 'has_secret', cur.secret_enc IS NOT NULL),
    btrim(p_reason));
  RETURN jsonb_build_object('kind', cur.kind, 'enabled', cur.enabled, 'config', cur.config,
    'has_secret', cur.secret_enc IS NOT NULL, 'version', cur.version, 'updated_at', cur.updated_at);
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'tracker_sync_alias_applied', 'workflow', NULL,
       jsonb_build_object('setting', 'tracker_sync_alias',
         'tables', jsonb_build_array('ext_integration_settings', 'sync_links', 'sync_events')),
       'FT-42: tracker sync kind renamed from the legacy `jira` value (migration 9612).'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'tracker_sync_alias_applied');
