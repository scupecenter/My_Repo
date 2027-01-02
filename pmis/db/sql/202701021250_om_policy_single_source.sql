-- 202701021250_om_policy_single_source: REL-12 tail. Duplicates outside this
-- carrier (om.operations resolution copy, DLP/hypercare copies in
-- om.workspace / om.default_dlp_months, alert-day copies) are reported by
-- the status door and converged by the admin door: om.sla_policies wins for
-- SLA, om.handover wins for DLP/hypercare/alert days. Deprecated copies are
-- overwritten with the winning value and marked, never silently divergent.
-- Guarded whole-body EXECUTE like 12894 (byte order before O&M carriers).
-- Mirror: db/sql/202701021250_om_policy_single_source.sql (byte-identical).
DO $t12938$ BEGIN
  IF to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  EXECUTE $t12938body$
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.om_policy_single_source_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sla jsonb; ops jsonb; hand jsonb; work jsonb; def jsonb;
BEGIN
  SELECT value INTO sla FROM public.settings WHERE key = 'om.sla_policies';
  SELECT value INTO ops FROM public.settings WHERE key = 'om.operations';
  SELECT value INTO hand FROM public.settings WHERE key = 'om.handover';
  SELECT value INTO work FROM public.settings WHERE key = 'om.workspace';
  SELECT value INTO def FROM public.settings WHERE key = 'om.default_dlp_months';
  RETURN jsonb_build_object(
    'sla_source', 'om.sla_policies',
    'sla_copy_divergent', coalesce(ops -> 'resolution_minutes', '{}'::jsonb)
      <> coalesce((SELECT jsonb_object_agg(k, sla -> k -> 'resolution_minutes')
                     FROM jsonb_object_keys(coalesce(sla, '{}'::jsonb)) k
                    WHERE jsonb_typeof(sla -> k) = 'object'
                      AND (sla -> k ->> 'resolution_minutes') IS NOT NULL), '{}'::jsonb),
    'dlp_source', 'om.handover',
    'dlp_months', jsonb_build_object(
      'om.handover', hand -> 'dlp_months',
      'om.workspace', work -> 'dlp_months',
      'om.default_dlp_months', def),
    'hypercare_days', jsonb_build_object(
      'om.handover', hand -> 'hypercare_days',
      'om.workspace', work -> 'hypercare_days'),
    'dlp_alert_days', jsonb_build_object(
      'om.handover', hand -> 'dlp_alert_days',
      'om.dlp_expiry_alert_days',
        (SELECT value FROM public.settings WHERE key = 'om.dlp_expiry_alert_days')),
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_policy_converge_json(p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE sla jsonb; hand jsonb; resolution jsonb; changed text[] := '{}';
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'a reason is required to converge O&M policy copies'
      USING ERRCODE = '22023';
  END IF;
  SELECT value INTO sla FROM public.settings WHERE key = 'om.sla_policies';
  SELECT value INTO hand FROM public.settings WHERE key = 'om.handover';
  SELECT jsonb_object_agg(k, sla -> k -> 'resolution_minutes') INTO resolution
    FROM jsonb_object_keys(coalesce(sla, '{}'::jsonb)) k
   WHERE jsonb_typeof(sla -> k) = 'object'
     AND (sla -> k ->> 'resolution_minutes') IS NOT NULL;
  IF resolution IS NOT NULL THEN
    UPDATE public.settings
       SET value = coalesce(value, '{}'::jsonb)
             || jsonb_build_object('resolution_minutes', resolution,
                  'resolution_minutes_deprecated', true),
           updated_at = now()
     WHERE key = 'om.operations';
    IF FOUND THEN changed := changed || 'om.operations.resolution_minutes'; END IF;
  END IF;
  IF hand IS NOT NULL THEN
    UPDATE public.settings
       SET value = coalesce(value, '{}'::jsonb) || jsonb_build_object(
             'dlp_months', hand -> 'dlp_months',
             'hypercare_days', hand -> 'hypercare_days',
             'dlp_alert_days', hand -> 'dlp_alert_days',
             'policy_deprecated_copy', true),
           updated_at = now()
     WHERE key = 'om.workspace';
    IF FOUND THEN changed := changed || 'om.workspace'; END IF;
    INSERT INTO public.settings (key, value, description, updated_at)
    VALUES ('om.default_dlp_months', coalesce(hand -> 'dlp_months', 'null'::jsonb),
      'Deprecated copy of om.handover.dlp_months (REL-12, 12938).', now())
    ON CONFLICT (key) DO UPDATE
      SET value = EXCLUDED.value, updated_at = now();
    changed := changed || 'om.default_dlp_months';
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('om_policy_converged', 'setting', NULL,
    jsonb_build_object('changed', to_jsonb(changed), 'can_execute', false),
    btrim(p_reason));
  RETURN jsonb_build_object('changed', to_jsonb(changed),
    'status', public.om_policy_single_source_json(), 'can_execute', false);
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_policy_single_source_json()',
      'om_policy_converge_json(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
$t12938body$;
END $t12938$;
