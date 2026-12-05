-- 1063 (G-7): delay damages of a contractor, a calculated column of the contractor performance report. Derived only: the delay days the report already counts times a
-- percent of the contract price per delayed day (key delay_damage_pct_per_day, optional cap delay_damage_cap_pct), or a flat rate per day (delay_damage_per_day) when no
-- percent is set; all thresholds of `contractors.performance` (absent or 0 = off). Additive: no table, no new door,
-- no permission change. Only admin_set_contractor_perf_thresholds() is patched in place (idempotent, anchor checked): it accepts and validates the new key.
-- Mirror: db/sql/1063_delay_damages_rate.sql (kept byte-identical).
DO $$
DECLARE src text; blk text := $blk$
  IF p_thresholds ? 'delay_damage_per_day' THEN
    IF jsonb_typeof(p_thresholds -> 'delay_damage_per_day') IS DISTINCT FROM 'number' OR (p_thresholds ->> 'delay_damage_per_day')::numeric < 0
       OR (p_thresholds ->> 'delay_damage_per_day')::numeric > 1000000000 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/thresholds/delay_damage_per_day', 'out_of_range', 'A rate per day from 0 to 1,000,000,000 (0 turns the flat rate off).')));
    END IF;
    IF (p_thresholds ->> 'delay_damage_per_day')::numeric > 0 THEN
      clean := clean || jsonb_build_object('delay_damage_per_day', round((p_thresholds ->> 'delay_damage_per_day')::numeric, 2));
    END IF;
  END IF;
  IF p_thresholds ? 'delay_damage_pct_per_day' THEN
    IF jsonb_typeof(p_thresholds -> 'delay_damage_pct_per_day') IS DISTINCT FROM 'number' OR (p_thresholds ->> 'delay_damage_pct_per_day')::numeric < 0
       OR (p_thresholds ->> 'delay_damage_pct_per_day')::numeric > 100 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/thresholds/delay_damage_pct_per_day', 'out_of_range', 'A percent of the contract price per delayed day, from 0 to 100 (0 turns it off).')));
    END IF;
    IF (p_thresholds ->> 'delay_damage_pct_per_day')::numeric > 0 THEN
      clean := clean || jsonb_build_object('delay_damage_pct_per_day', round((p_thresholds ->> 'delay_damage_pct_per_day')::numeric, 3));
    END IF;
  END IF;
  IF p_thresholds ? 'delay_damage_cap_pct' THEN
    IF jsonb_typeof(p_thresholds -> 'delay_damage_cap_pct') IS DISTINCT FROM 'number' OR (p_thresholds ->> 'delay_damage_cap_pct')::numeric < 0
       OR (p_thresholds ->> 'delay_damage_cap_pct')::numeric > 100 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/thresholds/delay_damage_cap_pct', 'out_of_range', 'A cap as a percent of the contract price, from 0 to 100 (0 = no cap).')));
    END IF;
    IF (p_thresholds ->> 'delay_damage_cap_pct')::numeric > 0 THEN
      clean := clean || jsonb_build_object('delay_damage_cap_pct', round((p_thresholds ->> 'delay_damage_cap_pct')::numeric, 3));
    END IF;
  END IF;
$blk$;
BEGIN
  src := pg_get_functiondef('public.admin_set_contractor_perf_thresholds(jsonb,text,integer)'::regprocedure);
  IF position('delay_damage_per_day' IN src) = 0 THEN
    IF position('''quality_fail_pct'', ''contract_expiry_days'') THEN' IN src) = 0 OR position(E'\n  INSERT INTO public.settings (key, value, description, updated_at)' IN src) = 0 THEN
      RAISE EXCEPTION 'admin_set_contractor_perf_thresholds(): the anchors are missing';
    END IF;
    src := replace(src, '''quality_fail_pct'', ''contract_expiry_days'') THEN', '''quality_fail_pct'', ''contract_expiry_days'', ''delay_damage_per_day'', ''delay_damage_pct_per_day'', ''delay_damage_cap_pct'') THEN');
    src := replace(src, E'\n  INSERT INTO public.settings (key, value, description, updated_at)', E'\n' || blk || E'  INSERT INTO public.settings (key, value, description, updated_at)');
    EXECUTE src;
  END IF;
END $$;
DO $$
BEGIN
  ALTER FUNCTION admin_set_contractor_perf_thresholds(jsonb,text,integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION admin_set_contractor_perf_thresholds(jsonb,text,integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION admin_set_contractor_perf_thresholds(jsonb,text,integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION admin_set_contractor_perf_thresholds(jsonb,text,integer) TO pmis_app; END IF;
END $$;
