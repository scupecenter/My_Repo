-- LINK-13: asset replacement proposals no longer crash.
-- asset_disposal_candidate appended to a text[] with
-- reasons || 'age' (six lines), which Postgres reads as an array
-- literal: malformed array literal "age". The nightly
-- asset_decommission job, the disposal list and the proposal all
-- call this one function, so all three failed on the first old,
-- poor-condition or out-of-warranty asset. Every append is now
-- array_append(reasons, ...); the body is otherwise the 999611 body
-- unchanged. A lint rule (tools/checks/check-array-concat-literal.mjs,
-- wired by LINK-15) refuses text[] || 'literal' in new migrations.
-- Activation: Settings > Assets > Decommission (assets.decommission,
-- ships OFF). Mirror: db/sql/202612312331_link13_asset_disposal_array.sql
-- (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.asset_disposal_candidate(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.asset_lifecycle%ROWTYPE; st jsonb := public.asset_settings('assets.decommission');
        age_years numeric; failures int; repair numeric; ratio numeric; reasons text[] := '{}';
BEGIN
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('candidate', false, 'reasons', '[]'::jsonb); END IF;
  age_years := CASE WHEN coalesce(a.commissioned_at, a.installed_date) IS NOT NULL
    THEN round((current_date - coalesce(a.commissioned_at, a.installed_date)) / 365.25, 2) END;
  SELECT count(*) INTO failures FROM public.register_records r
   WHERE r.register_key = 'corrective_work_orders' AND r.is_current
     AND (r.data ->> 'asset_id' = a.id::text OR r.data ->> 'asset_ref' = a.code);
  repair := coalesce(nullif(a.custom ->> 'repair_cost_total', '')::numeric, 0);
  ratio := CASE WHEN a.purchase_cost IS NOT NULL AND a.purchase_cost > 0
                THEN round(repair / a.purchase_cost, 3) END;
  IF age_years IS NOT NULL AND age_years >= coalesce((st ->> 'min_age_years')::numeric, 10)
    THEN reasons := array_append(reasons, 'age'); END IF;
  IF a.condition IN ('poor','failed') THEN reasons := array_append(reasons, 'condition'); END IF;
  IF a.warranty_end IS NOT NULL AND a.warranty_end < current_date
    THEN reasons := array_append(reasons, 'warranty_ended'); END IF;
  IF failures >= 3 THEN reasons := array_append(reasons, 'repeated_failures'); END IF;
  IF ratio IS NOT NULL AND ratio >= coalesce((st ->> 'cost_ratio')::numeric, 0.6)
    THEN reasons := array_append(reasons, 'repair_cost'); END IF;
  IF a.replacement_due IS NOT NULL AND a.replacement_due <= current_date
    THEN reasons := array_append(reasons, 'replacement_due'); END IF;
  RETURN jsonb_build_object('age_years', age_years, 'condition', a.condition,
    'warranty_end', a.warranty_end, 'failures', failures,
    'repair_cost_total', repair, 'repair_cost_ratio', ratio,
    'reasons', to_jsonb(reasons), 'candidate', cardinality(reasons) > 0);
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.asset_disposal_candidate(uuid) OWNER TO sham_definer;
    GRANT EXECUTE ON FUNCTION public.asset_disposal_candidate(uuid) TO sham_definer;
  END IF;
  REVOKE ALL ON FUNCTION public.asset_disposal_candidate(uuid) FROM PUBLIC;
  -- The API and the nightly job connect as sham_app; without this grant
  -- every real call is refused (the superuser test masked it).
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.asset_disposal_candidate(uuid) TO sham_app;
  END IF;
END $$;
