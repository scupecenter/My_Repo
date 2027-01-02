-- 202701021722_acceptance_followups: G-2 follow-ups of the Acceptance Tests register (migration 1131), each one a switch, all off by default (Tech-lead decision by Instinct, labelled as such in PR #967):
--   1. ui.features gains the section `acceptance`: {fail_opens_snag, snag_type_id, snag_severity, snag_scope, gate_requires_pass, gate_codes, pass_rate_in_report, pass_rate_amber, pass_rate_red}.
--      The sections are patched IN PLACE and idempotently (ui_features_seed() and ui_features_validate(jsonb)), so every section added by other migrations stays.
--   2. gate_eval(uuid, text) is patched IN PLACE: when acceptance.gate_requires_pass is true and the gate is in acceptance.gate_codes, the gate stays blocked (reason condition_not_met,
--      ref acceptance_tests) until the site has an approved, current acceptance test with result Pass. With the switch off (the default) the function returns exactly what it returned before.
--      Same signature, same owner, same rights: CREATE OR REPLACE keeps them. No new function, no new grant, no trigger (register_records is at its trigger budget).
--      A task locked by a gate opens at the next site calculation (calc_refresh_site: any task, permit or Change Control change); the gate shown on the site page is read live.
--   3. The snag that a failed test opens (API, under the rights of the person who saves, through the existing qc_raise_snag) and the first-time pass rate of the contractor report (API,
--      read only) need no database object.
-- Additive; no permission change.
-- Mirror: apps/api/prisma/migrations/202701021722_acceptance_followups/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"acceptance": {"fail_opens_snag": false, "snag_type_id": "", "snag_severity": "", "snag_scope": "TE", "gate_requires_pass": false, "gate_codes": [], "pass_rate_in_report": false, "pass_rate_amber": 90, "pass_rate_red": 75}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''acceptance'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'acceptance';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/acceptance', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('fail_opens_snag', 'snag_type_id', 'snag_severity', 'snag_scope', 'gate_requires_pass', 'gate_codes', 'pass_rate_in_report', 'pass_rate_amber', 'pass_rate_red') THEN
          errs := errs || public.reg_err_item('/sections/acceptance/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF kk IN ('fail_opens_snag', 'gate_requires_pass', 'pass_rate_in_report') THEN
          IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/sections/acceptance/' || kk, 'invalid', 'true or false.'); END IF;
        ELSIF kk = 'snag_type_id' THEN
          IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'string' OR (s ->> kk) !~ '^([0-9a-fA-F-]{36})?$' THEN errs := errs || public.reg_err_item('/sections/acceptance/' || kk, 'invalid', 'The id of a snag type, or empty.'); END IF;
        ELSIF kk = 'snag_severity' THEN
          IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'string' OR (s ->> kk) !~ '^([A-Z][A-Z0-9_]{1,30})?$' THEN errs := errs || public.reg_err_item('/sections/acceptance/' || kk, 'invalid', 'A severity code, or empty.'); END IF;
        ELSIF kk = 'snag_scope' THEN
          IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'string' OR (s ->> kk) NOT IN ('CW', 'TE') THEN errs := errs || public.reg_err_item('/sections/acceptance/' || kk, 'invalid', 'CW or TE.'); END IF;
        ELSIF kk = 'gate_codes' THEN
          IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'array' THEN errs := errs || public.reg_err_item('/sections/acceptance/' || kk, 'invalid', 'A list of up to 20 gate codes.');
          ELSIF jsonb_array_length(s -> kk) > 20 OR EXISTS (SELECT 1 FROM jsonb_array_elements(s -> kk) c WHERE jsonb_typeof(c) IS DISTINCT FROM 'string' OR (c #>> '{}') !~ '^[A-Za-z0-9_.-]{1,30}$') THEN
            errs := errs || public.reg_err_item('/sections/acceptance/' || kk, 'invalid', 'A list of up to 20 gate codes.');
          END IF;
        ELSE
          IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'number' OR (s ->> kk) !~ '^[0-9]+$' THEN errs := errs || public.reg_err_item('/sections/acceptance/' || kk, 'invalid', 'A whole number from 0 to 100.');
          ELSIF (s ->> kk)::integer > 100 THEN errs := errs || public.reg_err_item('/sections/acceptance/' || kk, 'out_of_range', 'From 0 to 100.'); END IF;
        END IF;
      END LOOP;
      IF (s ->> 'pass_rate_amber') ~ '^[0-9]+$' AND (s ->> 'pass_rate_red') ~ '^[0-9]+$' AND (s ->> 'pass_rate_red')::integer > (s ->> 'pass_rate_amber')::integer THEN
        errs := errs || public.reg_err_item('/sections/acceptance/pass_rate_red', 'out_of_range', 'The red limit cannot be above the amber limit.');
      END IF;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"acceptance"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/acceptance' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

DO $$
DECLARE
  def text;
  anchor text := E'  reasons := rs;\n';
  add text := $blk$  -- 1421 (G-2): a gate named in ui.features acceptance.gate_codes stays blocked until the site has an approved acceptance test with result Pass (off by default)
  DECLARE acc jsonb := public.calc_setting('ui.features', '{}'::jsonb) #> '{sections,acceptance}';
  BEGIN
    IF acc IS NOT NULL AND acc ->> 'gate_requires_pass' = 'true' AND jsonb_typeof(acc -> 'gate_codes') = 'array' AND jsonb_exists(acc -> 'gate_codes', p_gate)
       AND NOT EXISTS (SELECT 1 FROM public.register_records rr WHERE rr.register_key = 'acceptance_tests' AND rr.site_id = p_site AND rr.is_current AND rr.state = 'approved'
                       AND rr.data ->> 'result' = 'Pass') THEN
      blocked := true;
      rs := rs || jsonb_build_array(jsonb_build_object('kind', 'condition_not_met', 'ref_code', 'acceptance_tests',
        'message', 'An approved acceptance test with result Pass is needed for this gate.', 'count', NULL));
    END IF;
  END;
$blk$;
BEGIN
  def := pg_get_functiondef('public.gate_eval(uuid, text)'::regprocedure);
  IF position('acceptance_tests' IN def) = 0 THEN
    IF (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN RAISE EXCEPTION 'gate_eval() does not have exactly one reasons := rs line to patch'; END IF;
    EXECUTE replace(def, anchor, add || anchor);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
END $$;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('acceptance_followups_applied', 'workflow', NULL,
        jsonb_build_object('ui_features', 'section acceptance added to ui.features', 'gate_eval', 'optional acceptance_tests pass condition, off by default'),
        'G-2 follow-ups (migration 1421): failed test opens a snag, passed test releases the named gates, first-time pass rate in the contractor report. All switches, default off. (migration 1421, contract 0.15.1421).');
