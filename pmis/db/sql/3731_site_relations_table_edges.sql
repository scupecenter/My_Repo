-- 3731_site_relations_table_edges: the relations map of a site also draws table links and warehouse item fields (review gap 9, approved 2026-12-02). Read only, additive:
-- one new function, one replaced function, no table, no new key, no permission or visibility change.
-- Mirror: db/sql/3731_site_relations_table_edges.sql (kept identical to prisma/migrations/3731_site_relations_table_edges/migration.sql).
--
-- site_relations_map (0859) drew the declared register links only. Each edge now also carries `kind` ('register'). New edges, kind 'table' (register_table_links of 1088/1089: cluster,
-- company_contact, document_slot, task_definition, phase_gate) and kind 'item' (fields of type warehouse_item): `to` is the source key, with `to_name_en` / `to_name_ar`; `rows`, `resolved` and
-- `broken` are counted like a register link (a value the source does not hold, an inactive row or a row the caller cannot see is broken). Edges with no row at the site are left out.
-- The counts of the new edges come from site_relations_table_edges(site), SECURITY DEFINER because the sources are read by the definer as in table_link_options; it needs a signed-in actor,
-- applies the register view and the region rule of the caller to the source records, and is listed with its EXECUTE grant to pmis_app below.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION site_relations_table_edges(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  t record; regs int[]; rws integer; res integer; out jsonb := '[]'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- table links (register_table_links, 1088/1089) and warehouse item fields: the register view and the region rule of the caller apply to the source records
  FOR t IN
    SELECT l.register_key, l.field_code, l.source_key, 'table'::text AS kind
      FROM public.register_table_links l JOIN public.register_definitions d ON d.register_key = l.register_key AND d.is_active AND d.enabled AND d.site_scoped
     WHERE l.is_active
    UNION ALL
    SELECT f.register_key, f.code, 'warehouse_item', 'item'
      FROM public.register_fields f JOIN public.register_definitions d ON d.register_key = f.register_key AND d.is_active AND d.enabled AND d.site_scoped
     WHERE f.is_active AND NOT f.derived AND f.field_type = 'warehouse_item'
    ORDER BY 1, 2 LOOP
    regs := public.wf_actor_regions(t.register_key, 'view');
    SELECT count(*) FILTER (WHERE v <> ''),
           count(*) FILTER (WHERE v <> '' AND CASE t.source_key
             WHEN 'cluster' THEN EXISTS (SELECT 1 FROM public.clusters c WHERE c.id::text = v AND public.app_region_read(c.is_global, c.region_id))
             WHEN 'company_contact' THEN EXISTS (SELECT 1 FROM public.company_contacts k JOIN public.external_parties ep ON ep.id = k.party_id WHERE k.id::text = v AND k.is_active AND ep.is_active)
             WHEN 'document_slot' THEN EXISTS (SELECT 1 FROM public.document_slots s WHERE s.id::text = v AND public.app_region_read(false, s.region_id))
             WHEN 'task_definition' THEN EXISTS (SELECT 1 FROM public.task_definitions x WHERE x.code = v AND x.is_active)
             WHEN 'phase_gate' THEN EXISTS (SELECT 1 FROM public.phase_gate_rules g WHERE g.link_code = v AND g.is_active)
             WHEN 'warehouse_item' THEN EXISTS (SELECT 1 FROM public.warehouse_items w WHERE w.id::text = v)
             ELSE false END)
      INTO rws, res
      FROM (SELECT coalesce(r.data ->> t.field_code, '') AS v FROM public.register_records r
             WHERE r.register_key = t.register_key AND r.site_id = p_site AND r.is_current AND r.state <> 'voided'
               AND public.app_region_read(r.is_global, r.region_id) AND (regs IS NULL OR r.is_global OR r.region_id = ANY (regs))) z;
    CONTINUE WHEN rws = 0;
    out := out || jsonb_build_array(jsonb_build_object('kind', t.kind, 'from', t.register_key, 'field', t.field_code, 'to', t.source_key,
      'to_name_en', CASE t.source_key WHEN 'cluster' THEN 'Clusters' WHEN 'company_contact' THEN 'Company contacts' WHEN 'document_slot' THEN 'Site documents'
                    WHEN 'task_definition' THEN 'Task catalogue' WHEN 'phase_gate' THEN 'Gate rules' ELSE 'Warehouse items' END,
      'to_name_ar', CASE t.source_key WHEN 'cluster' THEN 'المجموعات' WHEN 'company_contact' THEN 'جهات اتصال الشركات' WHEN 'document_slot' THEN 'وثائق الموقع'
                    WHEN 'task_definition' THEN 'كتالوج المهام' WHEN 'phase_gate' THEN 'قواعد البوابات' ELSE 'أصناف المخزن' END,
      'rows', rws, 'resolved', res, 'broken', rws - res));
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION site_relations_map(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  d record; p record; regs int[]; tregs int[]; n integer; rws integer; res integer; linked boolean;
  nodes jsonb := '[]'::jsonb; edges jsonb := '[]'::jsonb;
BEGIN
  FOR d IN SELECT g.register_key, g.name_en, g.name_ar FROM public.register_definitions g
            WHERE g.is_active AND g.enabled AND g.site_scoped ORDER BY g.sort_order, g.register_key LOOP
    regs := public.wf_actor_regions(d.register_key, 'view');
    SELECT count(*) INTO n FROM public.register_records r
     WHERE r.register_key = d.register_key AND r.site_id = p_site AND r.is_current AND r.state <> 'voided'
       AND public.app_region_read(r.is_global, r.region_id) AND (regs IS NULL OR r.is_global OR r.region_id = ANY (regs));
    IF n = 0 THEN CONTINUE; END IF;
    SELECT EXISTS (SELECT 1 FROM public.register_link_pairs() k WHERE k.register_key = d.register_key OR k.target_register = d.register_key) INTO linked;
    nodes := nodes || jsonb_build_array(jsonb_build_object('register_key', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar, 'count', n, 'linked', linked));
  END LOOP;
  FOR p IN SELECT k.register_key, k.field_code, k.target_register FROM public.register_link_pairs() k
            WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(nodes) e WHERE e ->> 'register_key' = k.register_key)
            ORDER BY k.register_key, k.field_code LOOP
    regs := public.wf_actor_regions(p.register_key, 'view');
    tregs := public.wf_actor_regions(p.target_register, 'view');
    SELECT count(*) FILTER (WHERE coalesce(r.data ->> p.field_code, '') <> ''),
           count(*) FILTER (WHERE coalesce(r.data ->> p.field_code, '') <> '' AND EXISTS (
             SELECT 1 FROM public.register_records y
              WHERE y.register_key = p.target_register AND y.entity_id::text = r.data ->> p.field_code AND y.is_current AND y.state <> 'voided'
                AND public.app_region_read(y.is_global, y.region_id) AND (tregs IS NULL OR y.is_global OR y.region_id = ANY (tregs))))
      INTO rws, res
      FROM public.register_records r
     WHERE r.register_key = p.register_key AND r.site_id = p_site AND r.is_current AND r.state <> 'voided'
       AND public.app_region_read(r.is_global, r.region_id) AND (regs IS NULL OR r.is_global OR r.region_id = ANY (regs));
    edges := edges || jsonb_build_array(jsonb_build_object('kind', 'register', 'from', p.register_key, 'field', p.field_code, 'to', p.target_register, 'rows', rws, 'resolved', res, 'broken', rws - res));
  END LOOP;
  edges := edges || public.site_relations_table_edges(p_site);
  RETURN jsonb_build_object('nodes', nodes, 'edges', edges);
END $$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION site_relations_table_edges(uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION site_relations_map(uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION site_relations_table_edges(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION site_relations_map(uuid) TO pmis_app;
  END IF;
END $$;
