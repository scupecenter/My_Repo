-- 1462_capacity_by_person (LOCAL PLACEHOLDER NUMBER: renumber to the next free number at push time): ENG-16, capacity planning by person, in hours.
--   One additive change to the guarded setting `capacity.plan` (0666): two optional keys.
--     by_person {enabled bool (default false), hours_per_day 1..24 (default 8), default_weekly_hours 1..168 (default 40)}
--     people    up to 500 of {user_id uuid, weekly_hours 0..168}: the weekly hours of a person who differs from the default
--   Efforts stay in person-days; the by-person view converts them with hours_per_day. A stored value without the keys reads as the defaults.
--   No table, no new function, no permission or grant change: the stored text of capacity_plan_cfg() and admin_set_capacity_plan(jsonb,text,integer) is patched IN PLACE
--   and idempotently (never rebuilt from an old base); owner and grants of both functions are restored exactly as 0666 set them.
-- Mirror: db/sql/1462_capacity_by_person.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  d_old text := '"horizon_weeks": 8}''::jsonb';
  d_new text := '"horizon_weeks": 8, "by_person": {"enabled": false, "hours_per_day": 8, "default_weekly_hours": 40}, "people": []}''::jsonb';
  decl_old text := 'efforts jsonb := ''[]''::jsonb; k text;';
  decl_new text := 'efforts jsonb := ''[]''::jsonb; k text; bp jsonb; ppl jsonb := ''[]''::jsonb; seen uuid[] := ''{}'';';
  keys_old text := '''days_per_week'', ''utilization_pct'', ''horizon_weeks'');';
  keys_new text := '''days_per_week'', ''utilization_pct'', ''horizon_weeks'', ''by_person'', ''people'');';
  blk_marker text := E'  -- skills\n';
  blk_add text := $blk$  -- by_person and people (ENG-16): optional; absent keys take the defaults
  bp := coalesce(p_body -> 'by_person', '{"enabled": false, "hours_per_day": 8, "default_weekly_hours": 40}'::jsonb);
  IF jsonb_typeof(bp) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(bp) x WHERE x NOT IN ('enabled', 'hours_per_day', 'default_weekly_hours'))
     OR jsonb_typeof(bp -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wfe_err1('/by_person', 'invalid', 'By person is {enabled true or false, hours_per_day 1 to 24, default_weekly_hours 1 to 168}.');
  END IF;
  IF jsonb_typeof(bp -> 'hours_per_day') IS DISTINCT FROM 'number' OR (bp ->> 'hours_per_day')::numeric NOT BETWEEN 1 AND 24 THEN
    PERFORM public.wfe_err1('/by_person/hours_per_day', 'invalid', 'Hours per working day is a number from 1 to 24.');
  END IF;
  IF jsonb_typeof(bp -> 'default_weekly_hours') IS DISTINCT FROM 'number' OR (bp ->> 'default_weekly_hours')::numeric NOT BETWEEN 1 AND 168 THEN
    PERFORM public.wfe_err1('/by_person/default_weekly_hours', 'invalid', 'Default weekly hours is a number from 1 to 168.');
  END IF;
  bp := jsonb_build_object('enabled', (bp ->> 'enabled')::boolean, 'hours_per_day', round((bp ->> 'hours_per_day')::numeric, 2), 'default_weekly_hours', round((bp ->> 'default_weekly_hours')::numeric, 2));
  IF p_body ? 'people' THEN
    IF jsonb_typeof(p_body -> 'people') <> 'array' OR jsonb_array_length(p_body -> 'people') > 500 THEN
      PERFORM public.wfe_err1('/people', 'invalid', 'People are a list of at most 500.');
    END IF;
    FOR e IN SELECT value FROM jsonb_array_elements(p_body -> 'people') LOOP
      IF jsonb_typeof(e) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(e) x WHERE x NOT IN ('user_id', 'weekly_hours'))
         OR jsonb_typeof(e -> 'user_id') <> 'string' OR (e ->> 'user_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR jsonb_typeof(e -> 'weekly_hours') <> 'number' OR (e ->> 'weekly_hours')::numeric NOT BETWEEN 0 AND 168 THEN
        PERFORM public.wfe_err1('/people', 'invalid', 'Each person is {user_id, weekly_hours 0 to 168}.');
      END IF;
      IF (e ->> 'user_id')::uuid = ANY (seen) THEN PERFORM public.wfe_err1('/people', 'invalid', 'A person is listed once.'); END IF;
      seen := seen || (e ->> 'user_id')::uuid;
      ppl := ppl || jsonb_build_array(jsonb_build_object('user_id', lower(e ->> 'user_id'), 'weekly_hours', round((e ->> 'weekly_hours')::numeric, 2)));
    END LOOP;
  END IF;
$blk$;
  nxt_old text := '''horizon_weeks'', (p_body ->> ''horizon_weeks'')::int);';
  nxt_new text := '''horizon_weeks'', (p_body ->> ''horizon_weeks'')::int, ''by_person'', bp, ''people'', ppl);';
BEGIN
  def := pg_get_functiondef('public.capacity_plan_cfg()'::regprocedure);
  IF position('by_person' IN def) = 0 THEN
    IF position(d_old IN def) = 0 THEN RAISE EXCEPTION 'capacity_plan_cfg() has no default to patch'; END IF;
    EXECUTE replace(def, d_old, d_new);
  END IF;

  def := pg_get_functiondef('public.admin_set_capacity_plan(jsonb,text,integer)'::regprocedure);
  IF position('by_person' IN def) = 0 THEN
    IF position(decl_old IN def) = 0 THEN RAISE EXCEPTION 'admin_set_capacity_plan() has no declaration to patch'; END IF;
    IF position(keys_old IN def) = 0 THEN RAISE EXCEPTION 'admin_set_capacity_plan() has no key list to patch'; END IF;
    IF position(blk_marker IN def) = 0 THEN RAISE EXCEPTION 'admin_set_capacity_plan() has no skills block to patch'; END IF;
    IF position(nxt_old IN def) = 0 THEN RAISE EXCEPTION 'admin_set_capacity_plan() has no result object to patch'; END IF;
    EXECUTE replace(replace(replace(replace(def, decl_old, decl_new), keys_old, keys_new), blk_marker, blk_add || blk_marker), nxt_old, nxt_new);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('capacity_by_person_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'capacity.plan', 'keys', jsonb_build_array('by_person', 'people'), 'enabled', false),
        'Capacity planning by person in hours, off by default (migration 1462, ENG-16).');

-- CREATE OR REPLACE keeps owner and grants; they are set again exactly as 0666 set them, nothing added.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['capacity_plan_cfg()', 'admin_set_capacity_plan(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_set_capacity_plan(jsonb, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION capacity_plan_cfg() FROM pmis_app;
  END IF;
END $$;
