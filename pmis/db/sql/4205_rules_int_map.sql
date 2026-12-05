-- Register Rules screen: map-valued rules, first key permits_hse.levels_by_kind (records review 2026-12-05, gap G-C11; docs/plans/2026-12-05-rules-int-map.md).
-- The catalogue (429, 642) offered only boolean and text keys, so the approval path per request kind (rules.levels_by_kind, read by fa_new_draft, 825:59)
-- could be changed only by SQL. This adds the type int_map: a JSON object of code -> whole number. admin_register_rules validates it strictly:
-- every code is an active value of the key's catalogue (SiteRequestKind), every value is a whole number from 1 to the register's approval_levels,
-- the map is not empty. The gate is unchanged (admin 'fields' edit, reason, ETag, audit with before and after). Seeded values stay
-- {access_permit 2, assignment_letter 1, exploratory_visit 1}. A change applies to NEW requests only: fa_new_draft reads the map when a draft is created,
-- so in-flight approvals keep the level they were created with. No table, no permission key, no role, no grant change.
-- Mirror: apps/api/prisma/migrations/4205_rules_int_map/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- 1. The catalogue gains the key (the old list stays; new list = old || the new entry; idempotent).
DO $$
BEGIN
  IF position('levels_by_kind' IN pg_get_functiondef('public.register_rule_catalogue()'::regprocedure)) = 0 THEN
    ALTER FUNCTION register_rule_catalogue() RENAME TO register_rule_catalogue_pre_4205;
    CREATE FUNCTION register_rule_catalogue() RETURNS jsonb
    LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $f$
      SELECT public.register_rule_catalogue_pre_4205() || jsonb_build_array(
        jsonb_build_object('register_key', 'permits_hse', 'key', 'levels_by_kind', 'type', 'int_map', 'catalogue', 'SiteRequestKind',
          'default', '{"access_permit": 2, "assignment_letter": 1, "exploratory_visit": 1}'::jsonb,
          'label_en', 'Approval levels per request kind (applies to new requests only)',
          'label_ar', 'مستويات الموافقة لكل نوع طلب (تسري على الطلبات الجديدة فقط)'))
    $f$;
  END IF;
END $$;

-- 2. The writer validates int_map (the function text is patched in place; idempotent).
DO $$
DECLARE def text; n text; cnt int; blk text;
BEGIN
  def := pg_get_functiondef('public.admin_register_rules(text,jsonb,text,integer)'::regprocedure);
  IF position('int_map' IN def) = 0 THEN
    n := E'    merged := merged || jsonb_build_object(k, v);';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'admin_register_rules: the merge line is there % times, expected 1', cnt; END IF;
    blk := $b$
    IF spec ->> 'type' = 'int_map' THEN
      IF jsonb_typeof(v) <> 'object' OR v = '{}'::jsonb THEN
        PERFORM public.rcol_err('/rules/' || k, 'invalid', 'A map of kind to approval level.');
      END IF;
      DECLARE mk text; mv jsonb;
      BEGIN
        FOR mk, mv IN SELECT * FROM jsonb_each(v) LOOP
          IF NOT EXISTS (SELECT 1 FROM public.list_values lv WHERE lv.catalogue_code = spec ->> 'catalogue' AND lv.code = mk AND lv.is_active) THEN
            PERFORM public.rcol_err('/rules/' || k || '/' || mk, 'unknown_kind', 'Not an active value of the list.');
          END IF;
          IF jsonb_typeof(mv) <> 'number' OR (mv #>> '{}') !~ '^[0-9]{1,2}$' OR (mv #>> '{}')::int < 1 OR (mv #>> '{}')::int > old_d.approval_levels THEN
            PERFORM public.rcol_err('/rules/' || k || '/' || mk, 'invalid', 'A whole number from 1 to the approval levels of the register.');
          END IF;
        END LOOP;
      END;
    END IF;
$b$;
    def := replace(def, n, blk || n);
    EXECUTE def;
  END IF;
END $$;

-- 3. Owners and rights re-asserted (CREATE OR REPLACE and the rename keep the door convention).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['register_rule_catalogue()', 'register_rule_catalogue_pre_4205()', 'reg_rules_json()', 'admin_register_rules(text,jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION register_rule_catalogue(), reg_rules_json(), admin_register_rules(text, jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
