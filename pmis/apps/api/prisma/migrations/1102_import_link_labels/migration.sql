-- R3-31 (LH-16): the data upload takes a link column by what people read (the PO or PR number, the label of the picker), not only by record id.
-- imp_link_resolve(register, data): for every active declared link of the register (table register_links, Settings > Register links), a cell that is
-- not an id is looked up among the records the link's picker offers (register_link_options rules: current, in the target state and type, the link's
-- filters, the caller's regions) by its label or by one of the data fields the label is made of (case and spaces ignored). One match: the cell becomes that record's id.
-- None or several: a cell error on that column ('link_not_found' or 'link_ambiguous'), and the row is not imported with a guessed link. An id is left as it is.
-- imp_stage_register_row is patched in place (idempotent): the resolution runs before the values are cleaned, so the existing id checks and entry rules
-- (enforce, same site) still decide whether the link is accepted. Nothing is written by the resolution.
CREATE OR REPLACE FUNCTION imp_link_resolve(p_key text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record; d jsonb; v text; out jsonb := coalesce(p_data, '{}'::jsonb); errs jsonb := '[]'::jsonb; lf text[]; regs int[]; ids uuid[];
  uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  FOR k IN SELECT l.field_code, l.target_register FROM public.register_links l WHERE l.register_key = p_key AND l.is_active ORDER BY l.sort_order, l.field_code LOOP
    v := nullif(btrim(p_data ->> k.field_code), '');
    CONTINUE WHEN v IS NULL OR v ~* uuid_re;
    SELECT to_jsonb(x) INTO d FROM public.register_link_def(p_key, k.field_code) x;
    CONTINUE WHEN d IS NULL;
    SELECT array_agg(e) INTO lf FROM jsonb_array_elements_text(d -> 'label_fields') e;
    regs := public.wf_actor_regions(d ->> 'target_register', 'view');
    SELECT array_agg(DISTINCT r.entity_id) INTO ids FROM public.register_records r
     WHERE r.register_key = d ->> 'target_register' AND r.is_current AND r.state = d ->> 'target_state'
       AND (d ->> 'target_record_type' IS NULL OR r.record_type = d ->> 'target_record_type')
       AND public.register_link_filter_ok(r.data, d -> 'data_in', d -> 'data_not_like')
       AND public.app_region_read(r.is_global, r.region_id) AND (regs IS NULL OR r.is_global OR r.region_id = ANY (regs))
       AND (lower(btrim(coalesce(public.register_link_label(r, lf), ''))) = lower(v)
            OR EXISTS (SELECT 1 FROM unnest(string_to_array(array_to_string(lf, '|'), '|')) f WHERE f NOT LIKE '@%' AND lower(btrim(coalesce(r.data ->> f, ''))) = lower(v)));
    IF cardinality(ids) = 1 THEN
      out := jsonb_set(out, ARRAY[k.field_code], to_jsonb(ids[1]::text));
    ELSE
      out := out - k.field_code;
      errs := errs || jsonb_build_array(jsonb_build_object('field', k.field_code,
        'code', CASE WHEN cardinality(ids) > 1 THEN 'link_ambiguous' ELSE 'link_not_found' END,
        'message', CASE WHEN cardinality(ids) > 1 THEN 'More than one record has this value. Use the record id.' ELSE 'No record with this value that you can see.' END));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('data', out, 'errors', errs);
END $$;
COMMENT ON FUNCTION imp_link_resolve(text, jsonb) IS '1102: link columns of the data upload given by label: one match becomes the id, none or several a cell error (read only).';
REVOKE ALL ON FUNCTION imp_link_resolve(text, jsonb) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION imp_link_resolve(text, jsonb) OWNER TO pmis_definer;
    GRANT EXECUTE ON FUNCTION imp_link_resolve(text, jsonb) TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION imp_link_resolve(text, jsonb) TO pmis_app; END IF;
END $$;

DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.imp_stage_register_row(text,jsonb,jsonb,jsonb,uuid,text,integer[],integer[],integer[],integer[])'::regprocedure);
  IF position('imp_link_resolve' IN def) = 0 THEN
    n := E'  clean := jsonb_strip_nulls(clean);\n';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'imp_stage_register_row: the clean line is there % times, expected 1', cnt; END IF;
    def := replace(def, n, E'  FOR item IN SELECT * FROM jsonb_array_elements(public.imp_link_resolve(p_key, clean) -> ''errors'') LOOP\n'
      || E'    errs := errs || public.imp_cell_err(p_cols, item ->> ''field'', item ->> ''code'', item ->> ''message'');\n  END LOOP;\n'
      || E'  clean := public.imp_link_resolve(p_key, clean) -> ''data'';\n' || n);
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('import_link_labels_applied', 'workflow', NULL, jsonb_build_object('function', 'imp_link_resolve', 'patched', 'imp_stage_register_row'),
        'The data upload takes link columns by label (migration 1102).');
