-- 9925_negative_benefits: negative benefits (disbenefits) and net benefit on the benefits register.
-- Mirror: db/sql/9925_negative_benefits.sql (byte-identical). Additive only, stacked on 9628.
-- A benefit now carries a direction: positive benefits keep the existing non-negative values; a negative
-- benefit (disbenefit) records its magnitude in the same value fields with benefit_direction = 'Negative',
-- the affected group and the mitigation plan, and the net position subtracts it. Settings default off:
-- pmo.negative_benefits_enabled gates the direction field in the rules trigger below.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('BenefitDirection', 'Benefit direction', 'اتجاه المنفعة', false, 'pending', false, 'Positive benefit or negative benefit (disbenefit).')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('BenefitDirection', 'Positive', 'Positive', 'إيجابية', 10),
  ('BenefitDirection', 'Negative', 'Negative (disbenefit)', 'سلبية (ضرر)', 20)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('benefits_realization', 'benefit_direction', 'Benefit Direction', 'اتجاه المنفعة', 'list_code', false, false, false, NULL, true, 'Benefit', 45, 'BenefitDirection'),
  ('benefits_realization', 'disbenefit_description', 'Disbenefit Description', 'وصف الضرر', 'text', false, false, false, NULL, false, 'Benefit', 46, NULL),
  ('benefits_realization', 'affected_group', 'Affected Group', 'المجموعة المتأثرة', 'text', false, false, false, NULL, true, 'Benefit', 47, NULL),
  ('benefits_realization', 'mitigation_plan', 'Mitigation Plan', 'خطة التخفيف', 'text', false, false, false, NULL, false, 'Realization', 112, NULL),
  ('benefits_realization', 'net_benefit_value', 'Net Benefit Value', 'صافي قيمة المنفعة', 'number', false, true, false, NULL, true, 'Realization', 135, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- Settings in the existing pmo system-values group (9628 pattern): off by default.
DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('pmo.negative_benefits_enabled' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "pmo", "key": "pmo.negative_benefits_enabled", "kind": "bool", "default": false},
    {"group": "pmo", "key": "pmo.negative_benefit_mitigation_required", "kind": "bool", "default": false}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

-- The direction rules, beside the 9628 trigger: a negative benefit needs the setting on, its description
-- and affected group; with the mitigation setting on it also needs a mitigation plan before leaving entry.
CREATE OR REPLACE FUNCTION public.negative_benefits_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d jsonb := NEW.data; errs jsonb := '[]'::jsonb;
  live boolean := NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided');
  leaving boolean := TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state NOT IN ('entry', 'voided');
  enabled boolean; mitigation_required boolean;
BEGIN
  IF NOT live THEN RETURN NEW; END IF;
  IF coalesce(d ->> 'benefit_direction', 'Positive') <> 'Negative' THEN RETURN NEW; END IF;
  enabled := coalesce((SELECT x.value = 'true'::jsonb FROM public.settings x
                        WHERE x.key = 'pmo.negative_benefits_enabled'), false);
  IF NOT enabled THEN
    errs := errs || public.reg_err_item('/data/benefit_direction', 'invalid',
      'Negative benefits are switched off (pmo.negative_benefits_enabled).');
  END IF;
  IF char_length(btrim(coalesce(d ->> 'disbenefit_description', ''))) = 0 THEN
    errs := errs || public.reg_err_item('/data/disbenefit_description', 'required',
      'A negative benefit describes the disbenefit.');
  END IF;
  IF char_length(btrim(coalesce(d ->> 'affected_group', ''))) = 0 THEN
    errs := errs || public.reg_err_item('/data/affected_group', 'required',
      'A negative benefit names the affected group.');
  END IF;
  mitigation_required := coalesce((SELECT x.value = 'true'::jsonb FROM public.settings x
                                    WHERE x.key = 'pmo.negative_benefit_mitigation_required'), false);
  IF leaving AND mitigation_required AND char_length(btrim(coalesce(d ->> 'mitigation_plan', ''))) = 0 THEN
    errs := errs || public.reg_err_item('/data/mitigation_plan', 'required',
      'The mitigation setting is on: a negative benefit needs its mitigation plan.');
  END IF;
  -- The net value is signed by direction: a disbenefit subtracts its realized (else target) magnitude.
  IF coalesce(d ->> 'realized_value', '') ~ '^[0-9]+(\.[0-9]+)?$' THEN
    NEW.data := jsonb_set(NEW.data, '{net_benefit_value}',
      to_jsonb(-(d ->> 'realized_value')::numeric));
  ELSIF coalesce(d ->> 'target_value', '') ~ '^[0-9]+(\.[0-9]+)?$' THEN
    NEW.data := jsonb_set(NEW.data, '{net_benefit_value}',
      to_jsonb(-(d ->> 'target_value')::numeric));
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS c_negative_benefits_rules ON public.register_records;
CREATE TRIGGER c_negative_benefits_rules BEFORE INSERT OR UPDATE OF data, state ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'benefits_realization') EXECUTE FUNCTION public.negative_benefits_rules();

-- The net position of one site (or every site): positive realized/target minus negative magnitudes.
CREATE OR REPLACE FUNCTION public.benefits_net_json(p_site uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object(
    'site_id', p_site,
    'positive_count', count(*) FILTER (WHERE coalesce(data ->> 'benefit_direction', 'Positive') <> 'Negative'),
    'negative_count', count(*) FILTER (WHERE data ->> 'benefit_direction' = 'Negative'),
    'positive_realized', coalesce(sum((data ->> 'realized_value')::numeric)
      FILTER (WHERE coalesce(data ->> 'benefit_direction', 'Positive') <> 'Negative'
              AND coalesce(data ->> 'realized_value', '') ~ '^-?[0-9]+(\.[0-9]+)?$'), 0),
    'negative_realized', coalesce(sum((data ->> 'realized_value')::numeric)
      FILTER (WHERE data ->> 'benefit_direction' = 'Negative'
              AND coalesce(data ->> 'realized_value', '') ~ '^-?[0-9]+(\.[0-9]+)?$'), 0),
    'net_realized',
      coalesce(sum((data ->> 'realized_value')::numeric)
        FILTER (WHERE coalesce(data ->> 'benefit_direction', 'Positive') <> 'Negative'
                AND coalesce(data ->> 'realized_value', '') ~ '^-?[0-9]+(\.[0-9]+)?$'), 0)
      - coalesce(sum((data ->> 'realized_value')::numeric)
        FILTER (WHERE data ->> 'benefit_direction' = 'Negative'
                AND coalesce(data ->> 'realized_value', '') ~ '^-?[0-9]+(\.[0-9]+)?$'), 0),
    'net_target',
      coalesce(sum((data ->> 'target_value')::numeric)
        FILTER (WHERE coalesce(data ->> 'benefit_direction', 'Positive') <> 'Negative'
                AND coalesce(data ->> 'target_value', '') ~ '^-?[0-9]+(\.[0-9]+)?$'), 0)
      - coalesce(sum((data ->> 'target_value')::numeric)
        FILTER (WHERE data ->> 'benefit_direction' = 'Negative'
                AND coalesce(data ->> 'target_value', '') ~ '^-?[0-9]+(\.[0-9]+)?$'), 0))
  FROM public.register_records
  WHERE register_key = 'benefits_realization' AND is_current AND state <> 'voided'
    AND (p_site IS NULL OR site_id = p_site));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['negative_benefits_rules()', 'benefits_net_json(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.benefits_net_json(uuid) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('negative_benefits_applied', 'workflow', NULL, jsonb_build_object('migration', 9925, 'note', 'Negative benefits (disbenefits) with direction, affected group, mitigation and net benefit, off by default.'),
        'Global-comparison gaps (migration 9925): Negative benefits (disbenefits) with direction, affected group, mitigation and net benefit, off by default.');

