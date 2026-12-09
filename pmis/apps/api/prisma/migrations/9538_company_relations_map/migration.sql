-- 9538_company_relations_map: the relations map of a company (L8, the company side; the site side is 0859). Read only, additive: one function, no table, no grant of a role changes.
-- Mirror: db/sql/9538_company_relations_map.sql (kept identical to prisma/migrations/9538_company_relations_map/migration.sql).
--
-- company_relations_map(party): the same picture as site_relations_map (0859), drawn for a company instead of a site. The records of the company are
-- the current records that name it: the party of the record (external_party_id), the company's own record of the Companies register (its entity id is
-- the party id, 0025), or a declared link to the Companies register holding it. `nodes` are the enabled registers with such records that the caller may
-- see (the register view and the region rule): the count and whether the register takes part in a declared link. `edges` are the active declared links
-- whose source register is a node: `rows` = the company's records with a value in the link field, `resolved` = those whose value is a current record of
-- the target the caller can see, `broken` = rows - resolved (a dangling id, a voided target or a target the caller cannot see). Exact counts over all
-- records, not the latest ten. SECURITY INVOKER: row-level security applies as for the lists.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION company_relations_map(p_party uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  d record; p record; regs int[]; tregs int[]; n integer; rws integer; res integer; linked boolean;
  nodes jsonb := '[]'::jsonb; edges jsonb := '[]'::jsonb;
BEGIN
  FOR d IN SELECT g.register_key, g.name_en, g.name_ar FROM public.register_definitions g
            WHERE g.is_active AND g.enabled ORDER BY g.sort_order, g.register_key LOOP
    regs := public.wf_actor_regions(d.register_key, 'view');
    SELECT count(*) INTO n FROM public.register_records r
     WHERE r.register_key = d.register_key AND r.is_current AND r.state <> 'voided'
       AND (r.external_party_id = p_party
            OR (d.register_key = 'contractors' AND r.entity_id = p_party)
            OR EXISTS (SELECT 1 FROM public.register_link_pairs() k
                        WHERE k.register_key = d.register_key AND k.target_register = 'contractors' AND r.data ->> k.field_code = p_party::text))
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
     WHERE r.register_key = p.register_key AND r.is_current AND r.state <> 'voided'
       AND (r.external_party_id = p_party
            OR (r.register_key = 'contractors' AND r.entity_id = p_party)
            OR EXISTS (SELECT 1 FROM public.register_link_pairs() k2
                        WHERE k2.register_key = p.register_key AND k2.target_register = 'contractors' AND r.data ->> k2.field_code = p_party::text))
       AND public.app_region_read(r.is_global, r.region_id) AND (regs IS NULL OR r.is_global OR r.region_id = ANY (regs));
    edges := edges || jsonb_build_array(jsonb_build_object('from', p.register_key, 'field', p.field_code, 'to', p.target_register, 'rows', rws, 'resolved', res, 'broken', rws - res));
  END LOOP;
  RETURN jsonb_build_object('nodes', nodes, 'edges', edges);
END $$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION company_relations_map(uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION company_relations_map(uuid) TO pmis_app;
  END IF;
END $$;
