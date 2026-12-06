-- 1064 (GR-11): data governance on top of the Data quality report. Derived and read-only: no new table.
-- The setting data_quality.report (changed only through admin_set_data_quality) gains three optional keys:
--   stale_days (0 to 3650, 0 = off, default 90): a site with no change for that many days is stale (new check stale_sites),
--   register_owners (register key -> a name or role text, up to 100 characters): the data owner shown in the data dictionary,
--   stage_rules (list of register_key, field_code, stage): the field is required once a record reaches the stage (entry, in_review, in_approval, approved);
--     the completeness report counts the records that reach the stage and have the field filled.
-- data_quality_normalize() is patched in place (idempotent, anchors checked). Mirror: db/sql/1064_data_governance.sql (kept byte-identical).
DO $$
DECLARE src text; blk text := $blk$
  IF jsonb_typeof(p -> 'stale_days') = 'number' AND (p ->> 'stale_days')::numeric = trunc((p ->> 'stale_days')::numeric) AND (p ->> 'stale_days')::numeric BETWEEN 0 AND 3650 THEN
    out := out || jsonb_build_object('stale_days', (p ->> 'stale_days')::int);
  ELSIF p_strict AND p ? 'stale_days' THEN PERFORM public.wfe_err1('/stale_days', 'invalid', 'stale_days is a whole number of days from 0 to 3650 (0 = off).');
  ELSE out := out || jsonb_build_object('stale_days', 90); END IF;
  arr := '{}'::jsonb;
  IF jsonb_typeof(p -> 'register_owners') = 'object' THEN
    FOR k, el IN SELECT key, value FROM jsonb_each(p -> 'register_owners') LOOP
      IF jsonb_typeof(el) = 'string' AND char_length(btrim(el #>> '{}')) BETWEEN 1 AND 100 AND EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = k) AND (SELECT count(*) FROM jsonb_object_keys(arr)) < 60 THEN
        arr := arr || jsonb_build_object(k, btrim(el #>> '{}'));
      ELSIF p_strict THEN PERFORM public.wfe_err1('/register_owners', 'invalid', 'Each owner is a register key with a name or role of 1 to 100 characters.'); END IF;
    END LOOP;
  ELSIF p_strict AND p ? 'register_owners' THEN PERFORM public.wfe_err1('/register_owners', 'invalid', 'register_owners is an object.');
  END IF;
  out := out || jsonb_build_object('register_owners', arr);
  arr := '[]'::jsonb;
  IF jsonb_typeof(p -> 'stage_rules') = 'array' AND jsonb_array_length(p -> 'stage_rules') <= 100 THEN
    FOR el IN SELECT value FROM jsonb_array_elements(p -> 'stage_rules') LOOP
      IF jsonb_typeof(el) = 'object' AND (SELECT count(*) FROM jsonb_object_keys(el)) = 3 AND el ?& ARRAY['register_key', 'field_code', 'stage']
         AND (el ->> 'stage') = ANY (ARRAY['entry', 'in_review', 'in_approval', 'approved'])
         AND EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = el ->> 'register_key' AND f.code = el ->> 'field_code' AND f.is_active)
         AND NOT arr @> jsonb_build_array(el) THEN
        arr := arr || jsonb_build_array(el);
      ELSIF p_strict THEN PERFORM public.wfe_err1('/stage_rules', 'invalid', 'Each rule is a register key, one of its fields and a stage (entry, in_review, in_approval or approved), once.'); END IF;
    END LOOP;
  ELSIF p_strict AND p ? 'stage_rules' THEN PERFORM public.wfe_err1('/stage_rules', 'invalid', 'stage_rules is a list of up to 100 rules.');
  END IF;
  out := out || jsonb_build_object('stage_rules', arr);
$blk$;
BEGIN
  src := pg_get_functiondef('public.data_quality_normalize(jsonb,boolean)'::regprocedure);
  IF position('stale_days' IN src) = 0 THEN
    IF position('''orphan_ids'', ''missing_photos''];' IN src) = 0
       OR position('NOT IN (''enabled'', ''checks'', ''required_site_fields'', ''max_rows'');' IN src) = 0
       OR position(E'\n  RETURN out;' IN src) = 0 THEN
      RAISE EXCEPTION 'data_quality_normalize(): the anchors are missing';
    END IF;
    src := replace(src, '''orphan_ids'', ''missing_photos''];', '''orphan_ids'', ''missing_photos'', ''stale_sites''];');
    src := replace(src, 'NOT IN (''enabled'', ''checks'', ''required_site_fields'', ''max_rows'');', 'NOT IN (''enabled'', ''checks'', ''required_site_fields'', ''max_rows'', ''stale_days'', ''register_owners'', ''stage_rules'');');
    src := replace(src, E'\n  RETURN out;', E'\n' || blk || E'  RETURN out;');
    EXECUTE src;
  END IF;
END $$;
DO $$
BEGIN
  ALTER FUNCTION data_quality_normalize(jsonb,boolean) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION data_quality_normalize(jsonb,boolean) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION data_quality_normalize(jsonb,boolean) TO pmis_definer;
END $$;
