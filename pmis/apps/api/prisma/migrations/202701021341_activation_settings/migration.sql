-- 202701021341_activation_settings (activation quota 4): signed-license vendor key, meeting
-- voice and added languages become Settings (license.vendor_key, voice.meeting, i18n.packs). Secrets are
-- sealed in the API and never returned by these doors. Changed only through
-- admin_save_activation_setting: admin.settings edit, reason, If-Match, audited as
-- activation_setting_update. The stored value carries a version counter incremented on every
-- save (never wall-clock seconds, so two saves inside one second still change If-Match).
-- The audit row never carries a secret: counts and flags only.
-- Mirror: db/sql/202701021341_activation_settings.sql (kept identical).

CREATE OR REPLACE FUNCTION activation_setting_json(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  IF p_key NOT IN ('license.vendor_key', 'i18n.packs', 'voice.meeting') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = p_key;
  RETURN jsonb_build_object(
    'value', coalesce(s.value, '{}'::jsonb),
    'version', coalesce((s.value ->> 'version')::int,
      CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END));
END
$$;

CREATE OR REPLACE FUNCTION admin_save_activation_setting(
  p_key text, p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_key NOT IN ('license.vendor_key', 'i18n.packs', 'voice.meeting') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES (p_key, '{}'::jsonb, 'Activation setting changed only through admin_save_activation_setting (secret sealed, never returned).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = p_key FOR UPDATE;
  cur := public.activation_setting_json(p_key);
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = p_value || jsonb_build_object('version', v + 1),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = p_key;
  after := public.activation_setting_json(p_key);
  PERFORM public.log_audit_write('activation_setting_update', 'setting', p_key,
    jsonb_build_object('enabled', coalesce((cur -> 'value' ->> 'enabled')::boolean, false)),
    jsonb_build_object('enabled', coalesce((after -> 'value' ->> 'enabled')::boolean, false)),
    btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['activation_setting_json(text)',
    'admin_save_activation_setting(text,jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
