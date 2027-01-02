-- 202701021549_volume_limits_removable (architecture item 20, 2026-12-21): every
-- data-volume limit can be raised without a code ceiling or removed entirely
-- from Settings > Security > Limits. Mirror:
-- apps/api/prisma/migrations/202701021549_volume_limits_removable/migration.sql
-- (byte-identical). Sorts after 99991 and before 9999_site_health_card in
-- lexicographic migration order, so it wraps the accumulated
-- ops_limits_catalogue() (0402 + every in-place patcher) as final.
--
-- Volume keys: assignments.max_rows, import.max_rows, master_import.max_rows,
-- register_import.max_rows, prefill.max_rows, prefill.max_sites,
-- export.max_rows, idempotency.max_entries, registers.custom_max.
-- For exactly these: min 0 (0 = no limit / removed), max 1000000000 (raisable
-- far past any real count), removable=true for the Settings screen. Defaults
-- are unchanged, so nothing changes until a System Admin saves a value
-- (admin_set_ops_limits: reason, step-up at the API, If-Match, audited
-- ops_limits_update with before/after). Safety limits (sessions, step-up,
-- sign-in attempts/windows, per-minute rates, lookbacks) keep their ranges:
-- they are protection, not volume. ops_limit() translates a stored 0 for a
-- volume key to the PostgreSQL integer maximum, so every SQL consumer
-- (custom-register cap included) sees "unbounded" with no overflow; the API
-- limit() does the same. No feature is removed and no stored value is
-- rewritten: a value an admin already set keeps working, and resetting a
-- field to its default restores the old cap.
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF to_regprocedure('public.ops_limits_catalogue_base()') IS NULL THEN
    ALTER FUNCTION public.ops_limits_catalogue() RENAME TO ops_limits_catalogue_base;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ops_limits_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(
    CASE WHEN c ->> 'key' IN ('assignments.max_rows', 'import.max_rows',
             'master_import.max_rows', 'register_import.max_rows',
             'prefill.max_rows', 'prefill.max_sites', 'export.max_rows',
             'idempotency.max_entries', 'registers.custom_max')
         THEN c || '{"min": 0, "max": 1000000000, "removable": true}'::jsonb
         ELSE c END
    ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements(public.ops_limits_catalogue_base()) WITH ORDINALITY AS t(c, ord)
$$;

CREATE OR REPLACE FUNCTION public.ops_limit(p_key text) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e jsonb := public.ops_limits_effective(); v integer;
BEGIN
  IF p_key IS NULL OR NOT (e ? p_key) THEN RAISE EXCEPTION 'unknown limit key' USING ERRCODE = 'invalid_parameter_value'; END IF;
  v := (e ->> p_key)::int;
  IF v = 0 AND p_key IN ('assignments.max_rows', 'import.max_rows',
       'master_import.max_rows', 'register_import.max_rows',
       'prefill.max_rows', 'prefill.max_sites', 'export.max_rows',
       'idempotency.max_entries', 'registers.custom_max') THEN
    RETURN 2147483647;
  END IF;
  RETURN v;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ops_limits_catalogue()', 'ops_limits_catalogue_base()', 'ops_limit(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.ops_limit(text) TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('volume_limits_removable_applied', 'workflow', NULL,
  jsonb_build_object('migration', 99993, 'item', 'ARCH46-20261221-20', 'note', 'Volume limits raisable to 1000000000 or removed with 0 in Settings > Security > Limits; defaults and safety limits unchanged.'),
  'Volume limits removable (architecture item 20, migration 99993 on carrier #3682).');
