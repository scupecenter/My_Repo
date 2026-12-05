-- Column and party links on the link surface (records review 2026-12-05, gap G-B17; docs/plans/2026-12-05-column-links-surface.md).
-- contract_boq.warehouse_item_id becomes a declared link (warehouse); the Related panel shows the company a record names
-- (record column external_party_id, or a supplier_party_id data field) with a link to the company page. The party groups are read in the
-- definer door (the app role does not read external_parties everywhere); visible only with the Contractors or Procurement view, as the
-- company page itself. Stacked on 4147 (record_related_table_links gains the party phase and the record's party column).
-- Mirror: apps/api/prisma/migrations/4204_column_links_surface/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- G-B17(a): the warehouse link of a BOQ line is declared, so the picker, the orphan report and the Related panel all see it
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('contract_boq', 'warehouse_item_id', 'warehouse', NULL::text, false, ARRAY['rn_no', 'dn_no']::text[], false, 1440)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- the door gains the party phase (the company this record names); 2-arg form replaced (4147, same build batch)
DROP FUNCTION IF EXISTS record_related_table_links(text, jsonb);
CREATE OR REPLACE FUNCTION record_related_table_links(p_register text, p_data jsonb, p_party uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  tl public.register_table_links%ROWTYPE; v text; j jsonb; out jsonb := '[]'::jsonb; regs int[]; regs2 int[];
  can_company boolean; pv text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  FOR tl IN SELECT * FROM public.register_table_links t WHERE t.register_key = p_register AND t.is_active ORDER BY t.sort_order, t.field_code LOOP
    v := p_data ->> tl.field_code;
    IF coalesce(v, '') = '' OR v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN CONTINUE; END IF;
    j := NULL;
    IF tl.source_key = 'cluster' THEN
      SELECT jsonb_build_object('entity_id', c.id, 'record_id', c.id, 'state', '', 'href', NULL, 'title', c.cluster_code || coalesce(' · ' || nullif(c.name, ''), '')) INTO j
        FROM public.clusters c WHERE c.id = v::uuid AND public.app_region_read(c.is_global, c.region_id);
    ELSIF tl.source_key = 'company_contact' THEN
      regs := public.wf_actor_regions('contractors', 'view');
      IF regs IS NOT NULL AND coalesce(array_length(regs, 1), 0) = 0 THEN CONTINUE; END IF;
      SELECT jsonb_build_object('entity_id', k.id, 'record_id', k.id, 'state', '', 'href', NULL, 'title', k.name || ' · ' || ep.name || coalesce(' · ' || nullif(k.role, ''), '')) INTO j
        FROM public.company_contacts k JOIN public.external_parties ep ON ep.id = k.party_id WHERE k.id = v::uuid AND k.is_active AND ep.is_active;
    ELSIF tl.source_key = 'document_slot' THEN
      SELECT jsonb_build_object('entity_id', s.id, 'record_id', s.id, 'state', '', 'title', t.code || ' · ' || t.name_en || coalesce(' · ' || nullif(s.candidate_label, ''), ''),
               'href', '/sites/' || s.site_id::text || '?doc=' || s.id::text) INTO j
        FROM public.document_slots s JOIN public.document_types t ON t.id = s.doc_type_id
       WHERE s.id = v::uuid AND public.app_region_read(false, s.region_id);
    END IF;
    IF j IS NOT NULL THEN
      out := out || jsonb_build_array(jsonb_build_object('direction', 'to', 'register_key', tl.source_key, 'field', tl.field_code, 'items', jsonb_build_array(j)));
    END IF;
  END LOOP;

  -- G-B17(b): the company this record names (record column or a supplier_party_id field), with a link to the company page
  regs := public.wf_actor_regions('contractors', 'view');
  regs2 := public.wf_actor_regions('procurement', 'view');
  can_company := regs IS NULL OR coalesce(array_length(regs, 1), 0) > 0 OR regs2 IS NULL OR coalesce(array_length(regs2, 1), 0) > 0;
  IF can_company THEN
    FOREACH pv IN ARRAY ARRAY[p_party::text, nullif(p_data ->> 'supplier_party_id', '')] LOOP
      IF pv IS NULL OR pv !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN CONTINUE; END IF;
      SELECT jsonb_build_object('entity_id', ep.id, 'record_id', ep.id, 'state', '', 'title', ep.name, 'href', '/companies/' || ep.id::text) INTO j
        FROM public.external_parties ep WHERE ep.id = pv::uuid AND ep.is_active;
      IF j IS NOT NULL THEN
        out := out || jsonb_build_array(jsonb_build_object('direction', 'to', 'register_key', 'company', 'field', CASE WHEN pv = p_party::text THEN 'external_party_id' ELSE 'supplier_party_id' END, 'items', jsonb_build_array(j)));
      END IF;
    END LOOP;
  END IF;
  RETURN out;
END $$;

-- the reader, whole (4147 text with the party column passed to the door)
CREATE OR REPLACE FUNCTION record_related(p_register text, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  src public.register_records;
  src_regs int[];
  out jsonb := '[]'::jsonb;
  l record;
  items jsonb;
  regs int[];
BEGIN
  SELECT * INTO src FROM public.register_records r
   WHERE r.register_key = p_register AND r.entity_id = p_entity AND r.is_current AND r.state <> 'voided';
  IF NOT FOUND THEN RETURN out; END IF;
  src_regs := public.wf_actor_regions(p_register, 'view');
  IF src_regs IS NOT NULL AND NOT (src.is_global OR src.region_id = ANY (src_regs)) THEN RETURN out; END IF;

  FOR l IN
    SELECT * FROM (VALUES
      ('warehouse',          'procurement_order_id', 'procurement'),
      ('dismantle',          'procurement_order_id', 'procurement'),
      ('issues',             'procurement_order_id', 'procurement'),
      ('quality',            'procurement_order_id', 'procurement'),
      ('car_dispatcher',     'procurement_record_id', 'procurement'),
      ('financial_advances', 'procurement_record_id', 'procurement'),
      ('issues',             'risk_entity_id',        'risks'),
      ('dismantle',          'closing_rn_id',         'warehouse'),
      ('change_control',     'procurement_order_id',  'procurement')
    ) v(from_register, field, to_register)
    UNION SELECT p.register_key, p.field_code, p.target_register FROM public.register_link_pairs() p
  LOOP
    IF l.from_register = p_register AND coalesce(src.data ->> l.field, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      regs := public.wf_actor_regions(l.to_register, 'view');
      SELECT coalesce(jsonb_agg(public.related_item(x) ORDER BY x.created_at DESC, x.id), '[]'::jsonb) INTO items
        FROM public.register_records x
       WHERE x.register_key = l.to_register AND x.entity_id = (src.data ->> l.field)::uuid AND x.is_current AND x.state <> 'voided'
         AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs));
      IF jsonb_array_length(items) > 0 THEN
        out := out || jsonb_build_array(jsonb_build_object('direction', 'to', 'register_key', l.to_register, 'field', l.field, 'items', items));
      END IF;
    END IF;
    IF l.to_register = p_register THEN
      regs := public.wf_actor_regions(l.from_register, 'view');
      SELECT coalesce(jsonb_agg(public.related_item(x) ORDER BY x.created_at DESC, x.id), '[]'::jsonb) INTO items
        FROM public.register_records x
       WHERE x.id IN (SELECT y.id FROM public.register_records y
               WHERE y.register_key = l.from_register AND y.is_current AND y.state <> 'voided' AND y.data ->> l.field = p_entity::text
                 AND (regs IS NULL OR y.is_global OR y.region_id = ANY (regs))
               ORDER BY y.created_at DESC, y.id LIMIT 200);
      IF jsonb_array_length(items) > 0 THEN
        out := out || jsonb_build_array(jsonb_build_object('direction', 'from', 'register_key', l.from_register, 'field', l.field, 'items', items));
      END IF;
    END IF;
  END LOOP;

  out := out || public.record_related_table_links(p_register, src.data, src.external_party_id);

  IF p_register = 'hlc' THEN
    regs := public.wf_actor_regions('procurement', 'view');
    SELECT coalesce(jsonb_agg(public.related_item(x) ORDER BY x.created_at DESC, x.id), '[]'::jsonb) INTO items
      FROM public.register_records x
     WHERE x.register_key = 'procurement' AND x.is_current AND x.state <> 'voided'
       AND x.entity_id IN (SELECT h.procurement_entity_id FROM public.hlc_pr_links h WHERE h.hlc_record_id = src.id)
       AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs));
    IF jsonb_array_length(items) > 0 THEN
      out := out || jsonb_build_array(jsonb_build_object('direction', 'to', 'register_key', 'procurement', 'field', 'hlc_pr_links', 'items', items));
    END IF;
  ELSIF p_register = 'procurement' THEN
    regs := public.wf_actor_regions('hlc', 'view');
    SELECT coalesce(jsonb_agg(public.related_item(x) ORDER BY x.created_at DESC, x.id), '[]'::jsonb) INTO items
      FROM public.register_records x
     WHERE x.register_key = 'hlc' AND x.is_current AND x.state <> 'voided'
       AND x.entity_id IN (SELECT hc.entity_id FROM public.hlc_pr_links h JOIN public.register_records hc ON hc.id = h.hlc_record_id
                            WHERE h.procurement_entity_id = p_entity)
       AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs));
    IF jsonb_array_length(items) > 0 THEN
      out := out || jsonb_build_array(jsonb_build_object('direction', 'from', 'register_key', 'hlc', 'field', 'hlc_pr_links', 'items', items));
    END IF;
  END IF;
  RETURN out;
END $$;

DO $$
BEGIN
  ALTER FUNCTION record_related_table_links(text, jsonb, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION record_related_table_links(text, jsonb, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION record_related_table_links(text, jsonb, uuid) TO pmis_definer;
  ALTER FUNCTION record_related(text, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION record_related(text, uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION record_related_table_links(text, jsonb, uuid), record_related(text, uuid) TO pmis_app;
  END IF;
END $$;

SELECT tpl_sync_all();
