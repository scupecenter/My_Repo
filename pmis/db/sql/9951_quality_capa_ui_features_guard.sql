-- 9951_quality_capa_ui_features_guard (contract 0.15.9951): ui.features gains
-- ONE section (quality_capa, 0.15.11990).
-- Mirror: db/sql/9951_quality_capa_ui_features_guard.sql (kept byte-identical).
--
-- The web seed and the contract already carry the section, but
-- ui_features_seed()/ui_features_validate() did not, so every admin save of
-- /settings/ui-features carrying the section was refused unknown_key (and the
-- web mock refused it too, breaking the settings screens). The patch cannot
-- live in 12223 itself: migration folders run in name order, so a 1xxxx
-- number replays before the 8xxx/9xxx section patches (8903 cpm expects
-- finance_hub to be the section list tail). The number 9951 is free and keeps
-- lexical order after 9636. Patched in place like 9636 (contract_lifecycle):
-- seed row, section list entry and a validation block with the contract
-- ranges. No table, grant, permission or role change.

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  qc_seed text := '"quality_capa": {"enabled": true, "ncr_severities": ["Critical", "Major"], "sla_days": {"Critical": 7, "Major": 14, "Minor": 30}, "critical_blocks_acceptance": true, "independent_reviewer": true, "effectiveness_days": 30, "recheck_required": true, "overdue_escalation_days": 7, "recurrence_escalation_count": 3, "ai_draft_enabled": false, "initiation": {"enabled": true, "plan_required": true, "min_acceptance_criteria": 1, "min_qc_checkpoints": 1, "require_measurable_criteria": true, "require_independent_effectiveness_reviewer": true, "ai_draft_enabled": false, "notify_on_blocked": true}}, ';
  list_marker text := ''') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')';
  block_marker text := '  s := p_sections -> ''panel'';';
  qc_block text := $blk$  s := p_sections -> 'quality_capa';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/quality_capa', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'ncr_severities', 'sla_days', 'critical_blocks_acceptance', 'independent_reviewer', 'effectiveness_days', 'recheck_required', 'overdue_escalation_days', 'recurrence_escalation_count', 'ai_draft_enabled', 'initiation') THEN errs := errs || public.reg_err_item('/sections/quality_capa/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      FOREACH kk IN ARRAY ARRAY['enabled', 'critical_blocks_acceptance', 'independent_reviewer', 'recheck_required', 'ai_draft_enabled'] LOOP
        IF s -> kk IS NOT NULL AND jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN
          errs := errs || public.reg_err_item('/sections/quality_capa/' || kk, 'invalid', 'A boolean.');
        END IF;
      END LOOP;
      IF s -> 'ncr_severities' IS NOT NULL AND (jsonb_typeof(s -> 'ncr_severities') IS DISTINCT FROM 'array' OR EXISTS (SELECT 1 FROM jsonb_array_elements(s -> 'ncr_severities') e WHERE jsonb_typeof(e) IS DISTINCT FROM 'string' OR btrim(e #>> '{}') = '')) THEN
        errs := errs || public.reg_err_item('/sections/quality_capa/ncr_severities', 'invalid', 'A list of severity names.');
      END IF;
      IF s -> 'sla_days' IS NOT NULL AND (jsonb_typeof(s -> 'sla_days') IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_each(s -> 'sla_days') e WHERE jsonb_typeof(e.value) IS DISTINCT FROM 'number' OR CASE WHEN (e.value #>> '{}') ~ '^[0-9]{1,4}$' THEN (e.value #>> '{}')::int NOT BETWEEN 0 AND 3650 ELSE true END)) THEN
        errs := errs || public.reg_err_item('/sections/quality_capa/sla_days', 'invalid', 'Whole days from 0 to 3650 per severity.');
      END IF;
      FOREACH kk IN ARRAY ARRAY['effectiveness_days', 'overdue_escalation_days'] LOOP
        IF s -> kk IS NOT NULL AND (jsonb_typeof(s -> kk) IS DISTINCT FROM 'number' OR CASE WHEN (s ->> kk) ~ '^[0-9]{1,4}$' THEN (s ->> kk)::int NOT BETWEEN 0 AND 3650 ELSE true END) THEN
          errs := errs || public.reg_err_item('/sections/quality_capa/' || kk, 'out_of_range', 'A whole number from 0 to 3650.');
        END IF;
      END LOOP;
      IF s -> 'recurrence_escalation_count' IS NOT NULL AND (jsonb_typeof(s -> 'recurrence_escalation_count') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'recurrence_escalation_count') ~ '^[0-9]{1,3}$' THEN (s ->> 'recurrence_escalation_count')::int NOT BETWEEN 1 AND 100 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/quality_capa/recurrence_escalation_count', 'out_of_range', 'A whole number from 1 to 100.');
      END IF;
      IF s -> 'initiation' IS NOT NULL THEN
        IF jsonb_typeof(s -> 'initiation') <> 'object' THEN
          errs := errs || public.reg_err_item('/sections/quality_capa/initiation', 'invalid', 'An object.');
        ELSE
          FOR kk IN SELECT jsonb_object_keys(s -> 'initiation') LOOP
            IF kk NOT IN ('enabled', 'plan_required', 'min_acceptance_criteria', 'min_qc_checkpoints', 'require_measurable_criteria', 'require_independent_effectiveness_reviewer', 'ai_draft_enabled', 'notify_on_blocked') THEN errs := errs || public.reg_err_item('/sections/quality_capa/initiation/' || kk, 'unknown_key', 'Unknown key.'); END IF;
          END LOOP;
          FOREACH kk IN ARRAY ARRAY['enabled', 'plan_required', 'require_measurable_criteria', 'require_independent_effectiveness_reviewer', 'ai_draft_enabled', 'notify_on_blocked'] LOOP
            IF s -> 'initiation' -> kk IS NOT NULL AND jsonb_typeof(s -> 'initiation' -> kk) IS DISTINCT FROM 'boolean' THEN
              errs := errs || public.reg_err_item('/sections/quality_capa/initiation/' || kk, 'invalid', 'A boolean.');
            END IF;
          END LOOP;
          FOREACH kk IN ARRAY ARRAY['min_acceptance_criteria', 'min_qc_checkpoints'] LOOP
            IF s -> 'initiation' -> kk IS NOT NULL AND (jsonb_typeof(s -> 'initiation' -> kk) IS DISTINCT FROM 'number' OR CASE WHEN (s -> 'initiation' ->> kk) ~ '^[0-9]{1,3}$' THEN (s -> 'initiation' ->> kk)::int NOT BETWEEN 0 AND 100 ELSE true END) THEN
              errs := errs || public.reg_err_item('/sections/quality_capa/initiation/' || kk, 'out_of_range', 'A whole number from 0 to 100.');
            END IF;
          END LOOP;
        END IF;
      END IF;
    END IF;
  END IF;

$blk$;
  n int;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"quality_capa"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, qc_seed || seed_marker);
    def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/quality_capa' IN def) = 0 THEN
    n := (length(def) - length(replace(def, list_marker, ''))) / length(list_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the section list tail was found % times', n; END IF;
    EXECUTE replace(def, list_marker, ''', ''quality_capa'') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')');
    def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  END IF;
  IF position('p_sections -> ''quality_capa''' IN def) = 0 THEN
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(def, block_marker, qc_block || block_marker);
    def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  END IF;
END $$;
