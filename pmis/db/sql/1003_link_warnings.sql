-- 1003_link_warnings (LH-4): a NON-BLOCKING warning for a link value that does not match its catalogue entry (table register_links).
-- register_link_warnings(register, data, site) returns one warning per active link whose value is not a current record of the target register in the declared
-- state (and type, filters, site rule) that the caller can see. It uses the same test as the check of migration 0410 (register_link_rules), but it only reports:
-- a field the database fills (register_fields.derived) is skipped, since nobody typed it; it never raises, never changes a row, and the `enforce` switch stays as it is (off unless an admin turns it on). SECURITY INVOKER, so it reads exactly what the
-- caller may read; it returns nothing about a record the caller cannot see beyond "not a linkable record". No table, no grant widening: new function, execute for pmis_app.
CREATE OR REPLACE FUNCTION register_link_warnings(p_register text, p_data jsonb, p_site uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  k public.register_links; v text; t public.register_records%ROWTYPE; regs int[]; out jsonb := '[]'::jsonb;
BEGIN
  IF p_data IS NULL THEN RETURN out; END IF;
  FOR k IN SELECT * FROM public.register_links x WHERE x.register_key = p_register AND x.is_active
       AND NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = x.register_key AND f.code = x.field_code AND f.derived) ORDER BY x.sort_order, x.field_code LOOP
    v := p_data ->> k.field_code;
    IF coalesce(v, '') = '' THEN CONTINUE; END IF;
    IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      out := out || jsonb_build_array(jsonb_build_object('path', '/data/' || k.field_code, 'code', 'link_not_found', 'message', 'Not a record id of ' || k.target_register || '.'));
      CONTINUE;
    END IF;
    regs := public.wf_actor_regions(k.target_register, 'view');
    SELECT * INTO t FROM public.register_records y
     WHERE y.register_key = k.target_register AND y.entity_id = v::uuid AND y.is_current AND y.state = k.target_state
       AND (k.target_record_type IS NULL OR y.record_type = k.target_record_type)
       AND public.register_link_filter_ok(y.data, k.data_in, k.data_not_like)
       AND public.app_region_read(y.is_global, y.region_id) AND (regs IS NULL OR y.is_global OR y.region_id = ANY (regs));
    IF NOT FOUND THEN
      out := out || jsonb_build_array(jsonb_build_object('path', '/data/' || k.field_code, 'code', 'link_not_found', 'message', 'Not a ' || k.target_state || ' record of ' || k.target_register || ' that you can see and may link.'));
    ELSIF k.same_site AND p_site IS NOT NULL AND t.site_id IS DISTINCT FROM p_site THEN
      out := out || jsonb_build_array(jsonb_build_object('path', '/data/' || k.field_code, 'code', 'link_other_site', 'message', 'The linked record belongs to another site.'));
    END IF;
  END LOOP;
  RETURN out;
END $$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION register_link_warnings(text, jsonb, uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION register_link_warnings(text, jsonb, uuid) TO pmis_app;
  END IF;
  -- the staging function of the data upload is SECURITY DEFINER (owner pmis_definer, as the other link functions of 0410): the internal owner role may call it, no user role gets more
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT EXECUTE ON FUNCTION register_link_warnings(text, jsonb, uuid) TO pmis_definer;
  END IF;
END $$;

-- The data upload (register sheets) reports the same warning on the staged row. Two in-place patches from the stored text (asserted, idempotent), as 0642 did:
--   1. imp_stage_register_row returns `warnings` = register_link_warnings(register, cleaned values, site) for a row that has no error; a warning never turns a row into
--      an error and never changes what is staged.
--   2. imp_stage_register_batch stores that list in import_batch_rows.warnings (an existing column; an empty list stays NULL as before).
-- Nothing is blocked, no table, no grant, no permission change; the `enforce` switch of register_links is not touched.
DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.imp_stage_register_row(text,jsonb,jsonb,jsonb,uuid,text,integer[],integer[],integer[],integer[])'::regprocedure);
  IF position('register_link_warnings' IN def) = 0 THEN
    n := E'\'sig\', sig);';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'imp_stage_register_row: the return line is there % times, expected 1', cnt; END IF;
    def := replace(def, n, E'\'sig\', sig,\n    \'warnings\', CASE WHEN jsonb_array_length(errs) = 0 THEN public.register_link_warnings(p_key, clean, s.id) ELSE \'[]\'::jsonb END);');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.imp_stage_register_batch(text,integer,text,text,text,uuid,jsonb)'::regprocedure);
  IF position('warnings' IN def) = 0 THEN
    n := 'base_record_id, hold_reason)';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'imp_stage_register_batch: the column line is there % times, expected 1', cnt; END IF;
    def := replace(def, n, 'base_record_id, hold_reason, warnings)');
    n := E'(t -> \'res\' ->> \'base_record_id\')::uuid, t -> \'res\' ->> \'hold_reason\'';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'imp_stage_register_batch: the select line is there % times, expected 1', cnt; END IF;
    def := replace(def, n, n || E', CASE WHEN jsonb_typeof(t -> \'res\' -> \'warnings\') = \'array\' AND jsonb_array_length(t -> \'res\' -> \'warnings\') > 0 THEN t -> \'res\' -> \'warnings\' END');
    EXECUTE def;
  END IF;
END $$;
