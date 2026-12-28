-- 999605_settings_pmo_enforce_scopes: SET-03 + SET-12 tail.
-- SET-12: pmo.gate_assurance, pmo.value_control and pmo.telecom_metrics were
-- saved but nothing enforced them. pmo_setting_enforce_json is the one
-- enforcement door: gate assurance refuses an expired, hash-less or
-- self-assured evidence pack; value control and telecom metrics return the
-- weighted score from the weights in the setting itself, so changing the
-- setting changes the tested output. Disabled means pass-through, named.
-- SET-03: settings_scope_consumers_json is the scope-choice truth: a key
-- offers project/user/device scope only when a declared consumer carries
-- that context; every other key is global/system only.
-- Mirror: db/sql/999605_settings_pmo_enforce_scopes.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);
SELECT set_config('app.settings_migration', 'on', true);

CREATE OR REPLACE FUNCTION public.pmo_setting_enforce_json(p_kind text, p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb;
  reasons text[] := '{}';
  score numeric := 0;
  weight_total numeric := 0;
  k text;
  w numeric;
BEGIN
  IF p_kind NOT IN ('gate_assurance', 'value_control', 'telecom_metrics') THEN
    RAISE EXCEPTION 'unknown pmo setting kind %', p_kind USING ERRCODE = '22023';
  END IF;
  cfg := public.settings_effective('pmo.' || p_kind, NULL, NULL, NULL);
  IF cfg IS NULL OR coalesce((cfg ->> 'enabled')::boolean, false) = false THEN
    RETURN jsonb_build_object('kind', p_kind, 'enabled', false, 'ok', true,
      'reasons', '[]'::jsonb, 'score', NULL);
  END IF;
  IF p_kind = 'gate_assurance' THEN
    IF coalesce(p_input ->> 'evidence_hash', '') = '' THEN
      reasons := reasons || 'evidence_hash is required';
    END IF;
    IF coalesce(p_input ->> 'assurer', '') = ''
       OR (p_input ->> 'assurer') = coalesce(p_input ->> 'submitter', '') THEN
      reasons := reasons || 'assurer must be independent of the submitter';
    END IF;
    IF (p_input ->> 'assured_at') IS NULL
       OR (p_input ->> 'assured_at')::timestamptz
          + make_interval(days => coalesce((cfg ->> 'validity_days')::int, 90)) < now() THEN
      reasons := reasons || 'assurance is expired or undated';
    END IF;
    RETURN jsonb_build_object('kind', p_kind, 'enabled', true,
      'ok', cardinality(reasons) = 0, 'reasons', to_jsonb(reasons), 'score', NULL);
  END IF;
  -- value_control / telecom_metrics: weighted score from the setting weights.
  FOR k, w IN SELECT key, value::numeric
                FROM jsonb_each_text(coalesce(cfg -> 'weights', '{}'::jsonb))
               WHERE value ~ '^-?[0-9]+(\.[0-9]+)?$'
  LOOP
    IF (p_input ->> k) ~ '^-?[0-9]+(\.[0-9]+)?$' THEN
      score := score + w * (p_input ->> k)::numeric;
      weight_total := weight_total + abs(w);
    ELSE
      reasons := reasons || ('missing metric ' || k);
    END IF;
  END LOOP;
  IF weight_total = 0 THEN
    reasons := reasons || 'no weights configured';
  END IF;
  RETURN jsonb_build_object('kind', p_kind, 'enabled', true,
    'ok', cardinality(reasons) = 0, 'reasons', to_jsonb(reasons),
    'score', CASE WHEN weight_total > 0 THEN round(score / weight_total, 4) END);
END $$;

CREATE OR REPLACE FUNCTION public.settings_scope_consumers_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
             'key', r.key,
             'scopes', CASE WHEN EXISTS (
                 SELECT 1 FROM jsonb_array_elements(coalesce(r.consumers, '[]'::jsonb)) c
                  WHERE c ->> 'context' IN ('project', 'user', 'device'))
               THEN jsonb_build_array('global', 'system', 'project', 'user', 'device')
               ELSE jsonb_build_array('global', 'system') END)
             ORDER BY r.key)
      FROM public.settings_registry r), '[]'::jsonb));
END $$;

-- Declare the enforcement consumer on the three keys (SET-12 fix 5: a
-- registry row needs a consumer that resolves in code; this door is it).
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry r
       SET consumers = coalesce(r.consumers, '[]'::jsonb)
             || jsonb_build_array(jsonb_build_object(
                  'name', 'pmo_setting_enforce_json', 'context', 'global',
                  'migration', 999605))
     WHERE r.key IN ('pmo.gate_assurance', 'pmo.value_control', 'pmo.telecom_metrics')
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(r.consumers, '[]'::jsonb)) c
                        WHERE c ->> 'name' = 'pmo_setting_enforce_json');
  END IF;
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_setting_enforce_json(text,jsonb)',
                           'settings_scope_consumers_json()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','pmis_definer','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- data_reset classification (union repair): every table this carrier creates
-- has a decision in data_reset_plan() and docs/ops/data-reset.md, patched in
-- place (0361/99965 pattern), never redefined from an old base. Delete tables
-- take the first places in data_reset_core's delete order (children first).
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['settings_transfer_log'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''automation_flow_fires''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_flow_fires anchor was not found'; END IF;
      def := replace(def, '''automation_flow_fires''', '''automation_flow_fires'', ''' || t || '''');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.settings_transfer_log TO sham_reset_owner'; END IF; END $$;
