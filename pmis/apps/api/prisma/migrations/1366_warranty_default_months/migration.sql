-- 1366_warranty_default_months (contract 0.15.1366, GR-4 follow-up): the Settings table of default warranty months by contractor and scope.
-- Mirror: db/sql/1366_warranty_default_months.sql (kept identical).
--
-- Decision 4 of GR-4 (agreed): "months by scope type and contractor from Settings". The scope is a scope flag of Settings > Workflow > Scope flags (LS-6, 1093) evaluated
-- on the site with site_flag(); the contractor is a record of the Contractors register. The table is the setting warranty.default_months = {"rows": [{contractor, scope, months}]}.
-- It only prefills the Months field of a new warranty_dlp record; the person can still change it. An empty table prefills nothing.
-- Precedence: contractor + scope, then scope only, then contractor only, then nothing. With several scope rows matching a site, the flag first in the Scope flags order wins.
-- Adds only a reader, a guarded writer and a lookup. No table, no grant on data, no permission change.
--   1. warranty_default_months_json(): rows, version (seconds of the last change, 0 when never changed), updated_at, updated_by.
--   2. admin_save_warranty_default_months(rows, reason, version): admin.settings edit for all regions, a reason, If-Match, at most 200 rows, months a whole number 1 to 240,
--      contractor a uuid or null, scope an active scope flag or null, one of them at least, no pair twice; one audit row `warranty_default_months_update`.
--   3. warranty_default_months_for(site, contractor): months and the rule that gave them (invoker rights, so the region rules on the site apply).

CREATE OR REPLACE FUNCTION warranty_default_months_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'warranty.default_months';
  RETURN jsonb_build_object(
    'rows', coalesce(s.value -> 'rows', '[]'::jsonb),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_warranty_default_months(p_rows jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; i int; r jsonb; seen text[] := ARRAY[]::text[]; k text; clean jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warranty.default_months', '{"rows": []}'::jsonb, 'GR-4: default warranty months by contractor and scope; prefills the Months field of a new Warranty / DLP record.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warranty.default_months' FOR UPDATE;
  cur := public.warranty_default_months_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 200 THEN
    errs := errs || public.reg_err_item('/rows', 'invalid', 'A list of at most 200 rows.');
  ELSE
    FOR i IN 0 .. jsonb_array_length(p_rows) - 1 LOOP
      r := p_rows -> i;
      IF jsonb_typeof(r) <> 'object' THEN
        errs := errs || public.reg_err_item('/rows/' || i, 'invalid', 'A row is an object.');
        CONTINUE;
      END IF;
      IF jsonb_typeof(r -> 'months') IS DISTINCT FROM 'number' OR (r ->> 'months') !~ '^[0-9]+$' OR (r ->> 'months')::int NOT BETWEEN 1 AND 240 THEN
        errs := errs || public.reg_err_item('/rows/' || i || '/months', 'invalid', 'A whole number of months from 1 to 240.');
      END IF;
      IF coalesce(jsonb_typeof(r -> 'contractor'), 'null') NOT IN ('null', 'string') OR (jsonb_typeof(r -> 'contractor') = 'string' AND (r ->> 'contractor') !~ '^[0-9a-fA-F-]{36}$') THEN
        errs := errs || public.reg_err_item('/rows/' || i || '/contractor', 'invalid', 'A record of the Contractors register, or empty.');
      END IF;
      IF coalesce(jsonb_typeof(r -> 'scope'), 'null') NOT IN ('null', 'string')
         OR (jsonb_typeof(r -> 'scope') = 'string' AND NOT EXISTS (SELECT 1 FROM public.scope_flags f WHERE f.code = r ->> 'scope' AND f.is_active)) THEN
        errs := errs || public.reg_err_item('/rows/' || i || '/scope', 'unknown_scope', 'An active scope flag, or empty.');
      END IF;
      IF coalesce(jsonb_typeof(r -> 'contractor'), 'null') = 'null' AND coalesce(jsonb_typeof(r -> 'scope'), 'null') = 'null' THEN
        errs := errs || public.reg_err_item('/rows/' || i, 'invalid', 'A row names a contractor, a scope or both.');
      END IF;
      k := lower(coalesce(r ->> 'contractor', '')) || '|' || coalesce(r ->> 'scope', '');
      IF k = ANY (seen) THEN
        errs := errs || public.reg_err_item('/rows/' || i, 'duplicate', 'This contractor and scope are listed twice.');
      END IF;
      seen := seen || k;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('contractor', lower(nullif(e ->> 'contractor', '')), 'scope', nullif(e ->> 'scope', ''), 'months', (e ->> 'months')::int)), '[]'::jsonb)
    INTO clean FROM jsonb_array_elements(p_rows) e;
  before := jsonb_build_object('rows', cur -> 'rows');
  UPDATE public.settings SET value = jsonb_build_object('rows', clean), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'warranty.default_months';
  after := public.warranty_default_months_json();
  PERFORM public.log_audit_write('warranty_default_months_update', 'setting', 'warranty.default_months', before, jsonb_build_object('rows', after -> 'rows'), btrim(p_reason));
  RETURN after;
END
$$;

CREATE OR REPLACE FUNCTION warranty_default_months_for(p_site uuid, p_contractor text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.warranty_default_months_json() -> 'rows'; c text := lower(nullif(btrim(coalesce(p_contractor, '')), '')); m int;
BEGIN
  -- contractor + scope
  IF c IS NOT NULL THEN
    SELECT (e ->> 'months')::int INTO m FROM jsonb_array_elements(cfg) WITH ORDINALITY t(e, n) LEFT JOIN public.scope_flags f ON f.code = e ->> 'scope'
     WHERE e ->> 'contractor' = c AND e ->> 'scope' IS NOT NULL AND coalesce(public.site_flag(p_site, e ->> 'scope'), false)
     ORDER BY coalesce(f.sort_order, 0), e ->> 'scope' LIMIT 1;
    IF m IS NOT NULL THEN RETURN jsonb_build_object('months', m, 'source', 'contractor_scope'); END IF;
  END IF;
  -- scope only
  SELECT (e ->> 'months')::int INTO m FROM jsonb_array_elements(cfg) WITH ORDINALITY t(e, n) LEFT JOIN public.scope_flags f ON f.code = e ->> 'scope'
   WHERE e ->> 'contractor' IS NULL AND e ->> 'scope' IS NOT NULL AND coalesce(public.site_flag(p_site, e ->> 'scope'), false)
   ORDER BY coalesce(f.sort_order, 0), e ->> 'scope' LIMIT 1;
  IF m IS NOT NULL THEN RETURN jsonb_build_object('months', m, 'source', 'scope'); END IF;
  -- contractor only
  IF c IS NOT NULL THEN
    SELECT (e ->> 'months')::int INTO m FROM jsonb_array_elements(cfg) e WHERE e ->> 'contractor' = c AND e ->> 'scope' IS NULL LIMIT 1;
    IF m IS NOT NULL THEN RETURN jsonb_build_object('months', m, 'source', 'contractor'); END IF;
  END IF;
  RETURN jsonb_build_object('months', NULL, 'source', NULL);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['warranty_default_months_json()', 'admin_save_warranty_default_months(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['warranty_default_months_json()', 'admin_save_warranty_default_months(jsonb,text,integer)', 'warranty_default_months_for(uuid,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
