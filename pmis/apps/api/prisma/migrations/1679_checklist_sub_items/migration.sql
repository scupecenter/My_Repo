-- 1679 (UX-6 step 2): the sub-items of a record's checklist come from the record links of FR-2 (922). ONE mechanism: the records linked to this one by the link types
-- listed in the Settings section `checklists.sub_item_link_types` (Settings > Screens) count as items of the roll-up; one counts as done when its state is listed in
-- `checklists.done_states`. Nothing is typed twice: the link and the state are the ones the records already have. No table, no function of its own, no permission
-- rule and no lock: the API reads the linked records with the same rule as the related panel (view right of the other end's module in its region; a hidden end is
-- never counted or described).
-- Only ui_features_seed() and ui_features_validate(jsonb) are patched in place (idempotent, anchor checked). Additive; SAFE TO REPEAT.
-- Mirror: db/sql/1679_checklist_sub_items.sql (kept byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE src text; blk text := $blk$
  s := p_sections -> 'checklists';
  IF s IS NOT NULL AND jsonb_typeof(s) = 'object' THEN
    IF s ? 'sub_item_link_types' THEN
      IF jsonb_typeof(s -> 'sub_item_link_types') IS DISTINCT FROM 'array' OR jsonb_array_length(s -> 'sub_item_link_types') > 50 THEN
        errs := errs || public.reg_err_item('/sections/checklists/sub_item_link_types', 'invalid', 'A list of link type codes (at most 50).');
      ELSE
        FOR el IN SELECT jsonb_array_elements(s -> 'sub_item_link_types') LOOP
          IF jsonb_typeof(el) IS DISTINCT FROM 'string' OR NOT EXISTS (SELECT 1 FROM public.link_types t WHERE t.code = (el #>> '{}')) THEN
            errs := errs || public.reg_err_item('/sections/checklists/sub_item_link_types', 'invalid', 'Each value is the code of a link type.');
          END IF;
        END LOOP;
      END IF;
    END IF;
    IF s ? 'done_states' THEN
      IF jsonb_typeof(s -> 'done_states') IS DISTINCT FROM 'array' OR jsonb_array_length(s -> 'done_states') > 20 THEN
        errs := errs || public.reg_err_item('/sections/checklists/done_states', 'invalid', 'A list of states (at most 20).');
      ELSE
        FOR el IN SELECT jsonb_array_elements(s -> 'done_states') LOOP
          IF jsonb_typeof(el) IS DISTINCT FROM 'string' OR length(el #>> '{}') NOT BETWEEN 1 AND 40 THEN
            errs := errs || public.reg_err_item('/sections/checklists/done_states', 'invalid', 'Each state is 1 to 40 characters.');
          END IF;
        END LOOP;
      END IF;
    END IF;
  END IF;
$blk$;
BEGIN
  src := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('sub_item_link_types' IN src) = 0 THEN
    IF position('"checklists": {"weighted_kinds": []}' IN src) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no checklists section to patch (apply 1066 first)'; END IF;
    EXECUTE replace(src, '"checklists": {"weighted_kinds": []}',
      '"checklists": {"weighted_kinds": [], "sub_item_link_types": [], "done_states": ["approved", "closed", "completed", "done"]}');
  END IF;
  src := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('sub_item_link_types' IN src) = 0 THEN
    IF position('IF kk NOT IN (''weighted_kinds'')' IN src) = 0 OR position(E'\n  RETURN errs;' IN src) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no checklists section to patch (apply 1066 first)'; END IF;
    src := replace(src, 'IF kk NOT IN (''weighted_kinds'')', 'IF kk NOT IN (''weighted_kinds'', ''sub_item_link_types'', ''done_states'')');
    EXECUTE replace(src, E'\n  RETURN errs;', E'\n' || blk || '  RETURN errs;');
  END IF;
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
