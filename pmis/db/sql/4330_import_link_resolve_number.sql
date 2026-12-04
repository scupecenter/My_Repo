-- 4330_import_link_resolve_number: the data upload resolves a link typed as the record number, not only as the id (links review gap 19).
-- Mirror: db/sql/4330_import_link_resolve_number.sql (kept identical to apps/api/prisma/migrations/4330_import_link_resolve_number/migration.sql).
--
-- Until now a link cell of an upload had to hold the id of the record it points to. A number (the PO / WO No. of an order, the plate number of a
-- vehicle, the issue number) either passed the staging without a word or, for the six links of 0642, was an error ("not an id"). Now the number is
-- resolved exactly where the picker would offer the record: the link's target register, record type, state and filters (register_links, 0408-0410),
-- the caller's regions, and the same site when the link asks for it and the row names a site. Exactly one match: the cell becomes the id and the row
-- goes on. No match or more than one: the row's error report names the column and the value is dropped, as for every cell error of the upload. A cell
-- that already holds an id keeps the old path untouched.
--   * imp_link_number_fields(label_fields): the plain data keys of a link's label fields (the `a|b` alternates count; `field>key` and `@party` do
--     not name a number on the record itself and are skipped). Read only.
--   * imp_link_resolve_data(register, data, site): the data with every resolvable number replaced by the id. Read only apart from the answer.
--   * imp_link_resolve_errors(register, data, site): one error (link_not_found or link_ambiguous) per link cell that is neither an id nor a number
--     that resolves. It is called AFTER imp_link_resolve_data, so a resolved number is not reported.
--   * imp_stage_register_row is patched in place (from the stored text, asserted, idempotent): resolve, report, then the 0642 id check runs on what
--     is left, so a resolved id is checked like a typed one and nothing is reported twice.
-- The vehicle link of the Car Dispatcher is the one checked link that is not declared in register_links; it resolves by the plate number, in the
-- same scope 0642 checks it (a current approved vehicle the caller's regions let them see). Nothing else changes for it.
-- Additive: three read-only functions and the in-place patch. No table, no column, no grant on a table, no permission change.

CREATE OR REPLACE FUNCTION imp_link_number_fields(p_lf text[]) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(DISTINCT f), '{}'::text[])
    FROM (SELECT btrim(alt) AS f FROM unnest(coalesce(p_lf, '{}'::text[])) t(tok), unnest(string_to_array(t.tok, '|')) a(alt)) z
   WHERE z.f ~ '^[a-z][a-z0-9_]{0,40}$'
$$;
COMMENT ON FUNCTION imp_link_number_fields(text[]) IS '4330: the plain data keys of a link label (the number a person can type); a|b alternates count, field>key and @party are skipped.';

CREATE OR REPLACE FUNCTION imp_link_resolve_data(p_key text, p_data jsonb, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record; v text; n int; ent uuid; regs int[]; flds text[];
  uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  FOR k IN SELECT x.field_code, x.target_register, x.target_record_type, x.target_state, x.same_site, x.label_fields, x.data_in, x.data_not_like
             FROM public.register_links x WHERE x.register_key = p_key AND x.is_active
           UNION ALL
           SELECT 'vehicle_id', 'car_dispatcher', 'vehicle', 'approved', false, ARRAY['plate_no']::text[], NULL::jsonb, NULL::jsonb
            WHERE p_key = 'car_dispatcher'
              AND NOT EXISTS (SELECT 1 FROM public.register_links y WHERE y.register_key = 'car_dispatcher' AND y.field_code = 'vehicle_id') LOOP
    v := nullif(btrim(p_data ->> k.field_code), '');
    CONTINUE WHEN v IS NULL OR v ~* uuid_re;
    flds := public.imp_link_number_fields(k.label_fields);
    CONTINUE WHEN cardinality(flds) = 0;
    regs := public.wf_actor_regions(k.target_register, 'view');
    SELECT count(*), min(z.entity_id::text)::uuid INTO n, ent FROM (
      SELECT x.entity_id FROM public.register_records x
       WHERE x.register_key = k.target_register AND x.is_current AND x.state = k.target_state
         AND (k.target_record_type IS NULL OR x.record_type = k.target_record_type)
         AND public.register_link_filter_ok(x.data, k.data_in, k.data_not_like)
         AND public.app_region_read(x.is_global, x.region_id)
         AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs))
         AND (NOT k.same_site OR p_site IS NULL OR x.site_id = p_site)
         AND EXISTS (SELECT 1 FROM unnest(flds) f WHERE lower(btrim(coalesce(x.data ->> f, ''))) = lower(v))
       LIMIT 2) z;
    IF n = 1 THEN p_data := p_data || jsonb_build_object(k.field_code, ent::text); END IF;
  END LOOP;
  RETURN p_data;
END $$;
COMMENT ON FUNCTION imp_link_resolve_data(text, jsonb, uuid) IS '4330: the upload data with every link cell that holds a resolvable record number replaced by the id (read only apart from the answer).';

CREATE OR REPLACE FUNCTION imp_link_resolve_errors(p_key text, p_data jsonb, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record; v text; n int; regs int[]; flds text[]; errs jsonb := '[]'::jsonb;
  uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  FOR k IN SELECT x.field_code, x.target_register, x.target_record_type, x.target_state, x.same_site, x.label_fields, x.data_in, x.data_not_like
             FROM public.register_links x WHERE x.register_key = p_key AND x.is_active
           UNION ALL
           SELECT 'vehicle_id', 'car_dispatcher', 'vehicle', 'approved', false, ARRAY['plate_no']::text[], NULL::jsonb, NULL::jsonb
            WHERE p_key = 'car_dispatcher'
              AND NOT EXISTS (SELECT 1 FROM public.register_links y WHERE y.register_key = 'car_dispatcher' AND y.field_code = 'vehicle_id') LOOP
    v := nullif(btrim(p_data ->> k.field_code), '');
    CONTINUE WHEN v IS NULL OR v ~* uuid_re;
    flds := public.imp_link_number_fields(k.label_fields);
    CONTINUE WHEN cardinality(flds) = 0;
    regs := public.wf_actor_regions(k.target_register, 'view');
    SELECT count(*) INTO n FROM (
      SELECT x.entity_id FROM public.register_records x
       WHERE x.register_key = k.target_register AND x.is_current AND x.state = k.target_state
         AND (k.target_record_type IS NULL OR x.record_type = k.target_record_type)
         AND public.register_link_filter_ok(x.data, k.data_in, k.data_not_like)
         AND public.app_region_read(x.is_global, x.region_id)
         AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs))
         AND (NOT k.same_site OR p_site IS NULL OR x.site_id = p_site)
         AND EXISTS (SELECT 1 FROM unnest(flds) f WHERE lower(btrim(coalesce(x.data ->> f, ''))) = lower(v))
       LIMIT 2) z;
    IF n = 0 THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/data/' || k.field_code, 'code', 'link_not_found',
                'message', 'No ' || k.target_register || ' record has this number, or it is outside your regions.'));
    ELSIF n > 1 THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/data/' || k.field_code, 'code', 'link_ambiguous',
                'message', 'More than one ' || k.target_register || ' record has this number: use the record id.'));
    END IF;
  END LOOP;
  RETURN errs;
END $$;
COMMENT ON FUNCTION imp_link_resolve_errors(text, jsonb, uuid) IS '4330: one error per upload link cell that is neither an id nor a number that resolves (call after imp_link_resolve_data).';

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['imp_link_number_fields(text[])', 'imp_link_resolve_data(text,jsonb,uuid)', 'imp_link_resolve_errors(text,jsonb,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;

DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.imp_stage_register_row(text,jsonb,jsonb,jsonb,uuid,text,integer[],integer[],integer[],integer[])'::regprocedure);
  IF position('imp_link_resolve' IN def) = 0 THEN
    n := E'  FOR item IN SELECT * FROM jsonb_array_elements(public.imp_link_errors(p_key, clean)) LOOP\n';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'imp_stage_register_row: the 0642 link check is there % times, expected 1', cnt; END IF;
    def := replace(def, n,
        E'  clean := public.imp_link_resolve_data(p_key, clean, s.id);\n'
      || E'  FOR item IN SELECT * FROM jsonb_array_elements(public.imp_link_resolve_errors(p_key, clean, s.id)) LOOP\n'
      || E'    errs := errs || public.imp_cell_err(p_cols, regexp_replace(item ->> ''path'', ''^/data/'', ''''), item ->> ''code'', item ->> ''message'');\n'
      || E'    clean := clean - regexp_replace(item ->> ''path'', ''^/data/'', '''');\n  END LOOP;\n'
      || n);
    EXECUTE def;
  END IF;
END $$;
