-- 99999980_ext_integration_kinds (INT-01, Wave 0): one kinds table governs external integrations.
-- `jira` stays the stored kind. Any `tracker` rows written by the superseded 9612 rename are
-- mapped back to `jira` in ext_integration_settings, sync_links and sync_events. The kind CHECK
-- becomes a foreign key to ext_integration_kinds, and ext_settings_json()/ext_setting_save()
-- read that table, so a future kind is one INSERT, never a text patch of the two doors.
-- Last-ordered (sorts after the 9998x/9999x kind migrations): on an upgraded database every
-- kind those migrations added is seeded here; on a fresh database the same seed applies.
-- Owners/grants name sham_definer.

CREATE TABLE IF NOT EXISTS public.ext_integration_kinds (
  kind text PRIMARY KEY CHECK (kind ~ '^[a-z][a-z0-9_]{1,39}$'),
  sort_order integer NOT NULL
);
INSERT INTO public.ext_integration_kinds (kind, sort_order) VALUES
  ('scim', 1), ('esign', 2), ('erp', 3), ('jira', 4), ('release', 5),
  ('teams', 6), ('slack', 7), ('zoom', 8), ('google_meet', 9),
  ('sharepoint', 10), ('onedrive', 11)
ON CONFLICT (kind) DO UPDATE SET sort_order = EXCLUDED.sort_order;

DO $$
DECLARE t text; c record;
BEGIN
  -- Map tracker rows back to jira (guarded: tables exist on every supported database,
  -- but a partial restore must not stop the migration).
  IF to_regclass('public.ext_integration_settings') IS NOT NULL THEN
    UPDATE public.ext_integration_settings SET kind = 'jira' WHERE kind = 'tracker'
      AND NOT EXISTS (SELECT 1 FROM public.ext_integration_settings WHERE kind = 'jira');
    DELETE FROM public.ext_integration_settings WHERE kind = 'tracker';
  END IF;
  IF to_regclass('public.sync_links') IS NOT NULL THEN
    UPDATE public.sync_links SET system = 'jira' WHERE system = 'tracker';
  END IF;
  IF to_regclass('public.sync_events') IS NOT NULL THEN
    UPDATE public.sync_events SET system = 'jira' WHERE system = 'tracker';
  END IF;
  -- Replace the enumerated kind CHECK with the foreign key.
  FOR c IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.ext_integration_settings'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%scim%' LOOP
    EXECUTE format('ALTER TABLE public.ext_integration_settings DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF to_regclass('public.ext_integration_settings') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint
                      WHERE conrelid = 'public.ext_integration_settings'::regclass
                        AND conname = 'ext_integration_settings_kind_fk') THEN
    ALTER TABLE public.ext_integration_settings
      ADD CONSTRAINT ext_integration_settings_kind_fk
      FOREIGN KEY (kind) REFERENCES public.ext_integration_kinds(kind);
  END IF;
  -- sync system CHECKs name jira again (erp + jira only).
  FOREACH t IN ARRAY ARRAY['sync_links', 'sync_events'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      FOR c IN SELECT conname FROM pg_constraint
        WHERE conrelid = ('public.' || t)::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%tracker%' LOOP
        EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', t, c.conname);
      END LOOP;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint
                      WHERE conrelid = ('public.' || t)::regclass
                        AND conname = t || '_system_check') THEN
        EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (system IN (''erp'', ''jira''))',
                       t, t || '_system_check');
      END IF;
    END IF;
  END LOOP;
END $$;

ALTER TABLE public.ext_integration_kinds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ext_integration_kinds FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_definer ON public.ext_integration_kinds;
CREATE POLICY rls_definer ON public.ext_integration_kinds
  TO sham_definer, sham_identity_owner, sham_reset_owner USING (true) WITH CHECK (true);
REVOKE ALL ON public.ext_integration_kinds FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.ext_integration_kinds TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.ext_integration_kinds TO sham_reset_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    EXECUTE format('REVOKE ALL ON public.ext_integration_kinds FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles
        WHERE rolname IN ('sham_app', 'pmis_app')));
  END IF;
END $$;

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
      'updated_at', s.updated_at) ORDER BY k.sort_order)
    FROM public.ext_integration_kinds k
    LEFT JOIN public.ext_integration_settings s ON s.kind = k.kind));
END $$;

CREATE OR REPLACE FUNCTION public.ext_setting_save(p_kind text, p_enabled boolean, p_config jsonb,
  p_secret_enc text, p_clear_secret boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.ext_integration_settings%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.ext_integration_kinds WHERE kind = p_kind) THEN
    PERFORM public.wf_err('not_found');
  END IF;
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

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ext_settings_json()',
    'ext_setting_save(text,boolean,jsonb,text,boolean,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset: ext_integration_kinds is organisation configuration (the kind
-- catalogue), KEEP like ext_integration_settings; classify in data_reset_plan().
DO $$
DECLARE def text; marker text := '''api_tokens'', '; changed boolean := false;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  -- INT-02: the replacement for this one signature applies to one text
  -- and EXECUTEs once; no intermediate body is ever recompiled.
  IF position('ext_integration_kinds' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    def := replace(def, marker, marker || '''ext_integration_kinds'', ');
    changed := true;
  END IF;
  IF changed THEN EXECUTE def; END IF;
END $$;
