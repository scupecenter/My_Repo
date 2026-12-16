-- 4331_export_link_labels: the register sheet of an export writes the label of a linked record next to the id (links review gap 21).
-- Mirror: db/sql/4331_export_link_labels.sql (kept identical to apps/api/prisma/migrations/4331_export_link_labels/migration.sql).
--
-- The register sheet writer (Master export, view export, site pack, archive of a reset) wrote `data[code]` as it is: a link column held the raw id
-- and nothing else, while `register_link_label` was used only by the pickers and the Linked records view. Now every link column gets a sibling
-- column "<header> (label)" with the label of the linked record, built with the link's own label fields (register_links, 0408-0410). The id column
-- is untouched, so a sheet still pastes back into the Master import; the label column is not a template column and the import ignores it with the
-- usual "extra column" note.
--   * export_link_defs(register): the active declared links of a register (field, target register), so the writer knows which columns are links.
--   * export_link_label_map(register, field, ids): id -> label for the ids a sheet page holds. SECURITY INVOKER, as the Linked records view (0650):
--     row-level security applies, the region read rule and the caller's view right of the target register decide; an id the caller may not read gets
--     no label (the id itself was already on the sheet). The label falls back to the short id, as the pickers do. The id may be the entity id or,
--     for the `hlc` register links, one of its version rows.
-- Additive: two read-only functions. No table, no column, no settings key, no permission change.

CREATE OR REPLACE FUNCTION export_link_defs(p_register text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('field', k.field_code, 'target_register', k.target_register) ORDER BY k.sort_order, k.field_code), '[]'::jsonb)
    FROM public.register_links k WHERE k.register_key = p_register AND k.is_active
$$;
COMMENT ON FUNCTION export_link_defs(text) IS '4331: the active declared links of a register (field, target register), for the export sheet writer.';

CREATE OR REPLACE FUNCTION export_link_label_map(p_register text, p_field text, p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d record; lf text[]; tregs int[];
BEGIN
  SELECT x.target_register, x.label_fields INTO d FROM public.register_link_def(p_register, p_field) x;
  IF d IS NULL OR p_ids IS NULL OR cardinality(p_ids) = 0 THEN RETURN '{}'::jsonb; END IF;
  SELECT array_agg(e) INTO lf FROM jsonb_array_elements_text(d.label_fields) e;
  tregs := public.wf_actor_regions(d.target_register, 'view');
  RETURN (SELECT coalesce(jsonb_object_agg(z.id, z.label), '{}'::jsonb) FROM (
    SELECT i.id::text AS id, coalesce(public.register_link_label(x, lf), left(i.id::text, 8)) AS label
      FROM unnest(p_ids) i(id)
      JOIN LATERAL (SELECT r.* FROM public.register_records r
                    WHERE r.register_key = d.target_register
                      AND r.entity_id = (SELECT e.entity_id FROM public.register_records e
                                         WHERE e.register_key = d.target_register AND (e.entity_id = i.id OR e.id = i.id)
                                         ORDER BY e.is_current DESC, e.version_no DESC LIMIT 1)
                    ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1) x ON true
     WHERE x.state <> 'voided' AND public.app_region_read(x.is_global, x.region_id)
       AND (tregs IS NULL OR x.is_global OR x.region_id = ANY (tregs))) z);
END $$;
COMMENT ON FUNCTION export_link_label_map(text, text, uuid[]) IS '4331: id -> label of the linked records a sheet page holds, under the caller''s own rights (SECURITY INVOKER, as 0650).';

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['export_link_defs(text)', 'export_link_label_map(text,text,uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;
