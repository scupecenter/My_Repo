-- 9929_benefit_owner_after_closure: the named benefit owner after project closure, with handover
-- acceptance and post-closure review horizon, on the benefits register. Mirror:
-- db/sql/9929_benefit_owner_after_closure.sql (byte-identical). Additive only, stacked on 9628 and 9925.
-- Settings in the existing pmo system-values group, off by default: while
-- pmo.benefit_owner_after_closure_required is on, a benefit with post-closure follow-up cannot leave
-- entry without its owner after closure, the handover date and the owner's acceptance.
SELECT set_config('app.region_ids', '*', true);
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('benefits_realization', 'owner_after_closure', 'Benefit Owner After Closure', 'مالك المنفعة بعد الإغلاق', 'user', false, false, false, NULL, true, 'Closure & Follow-up', 190, NULL),
  ('benefits_realization', 'closure_handover_date', 'Closure Handover Date', 'تاريخ تسليم الإغلاق', 'date', false, false, false, NULL, true, 'Closure & Follow-up', 200, NULL),
  ('benefits_realization', 'owner_accepted_handover', 'Owner Accepted Handover', 'قبل المالك التسليم', 'yes_no', false, false, false, NULL, true, 'Closure & Follow-up', 210, NULL),
  ('benefits_realization', 'post_closure_review_until', 'Post-Closure Review Until', 'المراجعة بعد الإغلاق حتى', 'date', false, false, false, NULL, true, 'Closure & Follow-up', 220, NULL)
ON CONFLICT (register_key, code) DO NOTHING;
DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('pmo.benefit_owner_after_closure_required' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "pmo", "key": "pmo.benefit_owner_after_closure_required", "kind": "bool", "default": false},
    {"group": "pmo", "key": "pmo.benefit_post_closure_review_months", "kind": "int", "default": 24, "min": 1, "max": 120}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;
CREATE OR REPLACE FUNCTION public.benefit_owner_after_closure_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d jsonb := NEW.data; errs jsonb := '[]'::jsonb;
  leaving boolean := TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state NOT IN ('entry', 'voided');
  required boolean; months int;
BEGIN
  IF coalesce(d ->> 'closure_handover_date', '') <> '' AND coalesce(d ->> 'closure_date', '') <> ''
     AND d ->> 'closure_handover_date' < d ->> 'closure_date' THEN
    errs := errs || public.reg_err_item('/data/closure_handover_date', 'date_error',
      'The closure handover date is before the project closure date.'); END IF;
  IF coalesce(d ->> 'post_closure_review_until', '') <> '' AND coalesce(d ->> 'closure_date', '') <> ''
     AND d ->> 'post_closure_review_until' < d ->> 'closure_date' THEN
    errs := errs || public.reg_err_item('/data/post_closure_review_until', 'date_error',
      'Post-closure review ends before the project closure date.'); END IF;
  required := coalesce((SELECT x.value = 'true'::jsonb FROM public.settings x
                         WHERE x.key = 'pmo.benefit_owner_after_closure_required'), false);
  IF leaving AND required AND (d ->> 'post_closure_followup') = 'true' THEN
    IF coalesce(d ->> 'owner_after_closure', '') = '' THEN
      errs := errs || public.reg_err_item('/data/owner_after_closure', 'required',
        'A benefit followed after closure needs its owner after closure.'); END IF;
    IF coalesce(d ->> 'closure_handover_date', '') = '' THEN
      errs := errs || public.reg_err_item('/data/closure_handover_date', 'required',
        'A benefit followed after closure needs its closure handover date.'); END IF;
    IF coalesce(d ->> 'owner_accepted_handover', '') <> 'true' THEN
      errs := errs || public.reg_err_item('/data/owner_accepted_handover', 'required',
        'The owner after closure must accept the handover.'); END IF;
    months := least(120, greatest(1, coalesce((SELECT (x.value #>> '{}')::int FROM public.settings x
      WHERE x.key = 'pmo.benefit_post_closure_review_months'), 24)));
    IF coalesce(d ->> 'post_closure_review_until', '') = '' AND coalesce(d ->> 'closure_date', '') <> '' THEN
      NEW.data := jsonb_set(NEW.data, '{post_closure_review_until}',
        to_jsonb(to_char((d ->> 'closure_date')::date + make_interval(months => months), 'YYYY-MM-DD'))); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS d_benefit_owner_after_closure_rules ON public.register_records;
CREATE TRIGGER d_benefit_owner_after_closure_rules BEFORE INSERT OR UPDATE OF data, state ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'benefits_realization') EXECUTE FUNCTION public.benefit_owner_after_closure_rules();
-- Post-closure ownership picture: benefits followed after closure, with and without an accepted owner,
-- and reviews still due inside the review horizon.
CREATE OR REPLACE FUNCTION public.benefits_post_closure_json(p_site uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object(
    'site_id', p_site,
    'followed_after_closure', count(*) FILTER (WHERE (data ->> 'post_closure_followup') = 'true'),
    'with_owner_after_closure', count(*) FILTER (WHERE (data ->> 'post_closure_followup') = 'true'
      AND coalesce(data ->> 'owner_after_closure', '') <> ''),
    'owner_accepted', count(*) FILTER (WHERE (data ->> 'post_closure_followup') = 'true'
      AND (data ->> 'owner_accepted_handover') = 'true'),
    'missing_owner', count(*) FILTER (WHERE (data ->> 'post_closure_followup') = 'true'
      AND coalesce(data ->> 'owner_after_closure', '') = ''),
    'review_horizon_open', count(*) FILTER (WHERE coalesce(data ->> 'post_closure_review_until', '') >= to_char(current_date, 'YYYY-MM-DD')))
  FROM public.register_records
  WHERE register_key = 'benefits_realization' AND is_current AND state <> 'voided'
    AND (p_site IS NULL OR site_id = p_site));
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['benefit_owner_after_closure_rules()', 'benefits_post_closure_json(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.benefits_post_closure_json(uuid) TO pmis_app;
  END IF;
END $$;
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('benefit_owner_after_closure_applied', 'workflow', NULL,
  jsonb_build_object('migration', 9929, 'note', 'Benefit owner after closure with handover acceptance and review horizon, off by default.'),
  'Global-comparison gaps (migration 9929): benefit owner after closure, off by default.');
