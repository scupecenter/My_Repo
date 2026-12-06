-- 8601_schedule_risk_values (contract 0.15.8601, FT2-14): the settings of the Monte Carlo schedule risk panel as a new group `schedule_risk`
-- of the Settings > Data > System values screen. Mirror: apps/api/prisma/migrations/8601_schedule_risk_values/migration.sql (kept identical).
--
-- Adds six rows to system_values_catalogue() and nothing else. The function is patched in place from its own live body (the rows already there,
-- including those of other groups, stay as they are) and is skipped when the group is already in it. Same owner and grants (CREATE OR REPLACE keeps them).
-- No table, no RLS change, no role, no permission key, no grant. The reader (system_values_json) and the guarded writer (admin_save_system_values) are the generic ones.
--   schedule_risk.enabled               bool, default false (the panel and the endpoint stay off until an admin turns them on)
--   schedule_risk.iterations            int 200 to 20000, default 2000
--   schedule_risk.optimistic_pct        int 1 to 100, default 80   (best case duration, percent of the planned duration)
--   schedule_risk.pessimistic_pct       int 100 to 500, default 150 (worst case duration, percent of the planned duration)
--   schedule_risk.default_duration_days int 0 to 365, default 5    (working days for a task whose definition has no planned duration)
--   schedule_risk.confidence_pct        int 50 to 99, default 80   (the headline percentile: "finish by this date with this confidence")

DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"group": "schedule_risk"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "schedule_risk", "key": "schedule_risk.enabled", "kind": "bool", "default": false},
    {"group": "schedule_risk", "key": "schedule_risk.iterations", "kind": "int", "min": 200, "max": 20000, "default": 2000},
    {"group": "schedule_risk", "key": "schedule_risk.optimistic_pct", "kind": "int", "min": 1, "max": 100, "default": 80},
    {"group": "schedule_risk", "key": "schedule_risk.pessimistic_pct", "kind": "int", "min": 100, "max": 500, "default": 150},
    {"group": "schedule_risk", "key": "schedule_risk.default_duration_days", "kind": "int", "min": 0, "max": 365, "default": 5},
    {"group": "schedule_risk", "key": "schedule_risk.confidence_pct", "kind": "int", "min": 50, "max": 99, "default": 80}
  ]';
  -- the last element of the array gets a comma, then the new rows close the array
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;
