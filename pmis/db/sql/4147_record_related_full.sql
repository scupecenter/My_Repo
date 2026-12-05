-- record_related(): the full link surface (records review 2026-12-05, gap G-B16; docs/plans/2026-12-05-record-related-full.md).
-- The Related panel now also lists the table links (register_table_links: cluster, company contact, document slot) and the optical-fiber
-- purchase-request set (hlc_pr_links). register_table_links is a definer table, so the table-link groups are read through the new door
-- record_related_table_links(); hlc_pr_links is already readable by the app role (0062). No table, no grant change on any table.
-- Mirror: apps/api/prisma/migrations/4147_record_related_full/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- door: the table-link groups of one record (region rule for clusters and document slots; the Contractors view for contacts, as table_link_options does)
CREATE OR REPLACE FUNCTION record_related_table_links(p_register text, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  tl public.register_table_links%ROWTYPE; v text; j jsonb; out jsonb := '[]'::jsonb; regs int[];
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
  RETURN out;
END $$;

-- the reader, whole: the hand-coded pairs plus every declared register link (the 0408 patch, now written in), the table links, the HLC PR set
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
    -- this record points to another one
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
    -- other records point to this one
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

  -- the table links (cluster, company contact, document slot) through the definer door
  out := out || public.record_related_table_links(p_register, src.data);

  -- the optical-fiber purchase-request set (0062/0063): both directions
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
  ALTER FUNCTION record_related_table_links(text, jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION record_related_table_links(text, jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION record_related_table_links(text, jsonb) TO pmis_definer;
  ALTER FUNCTION record_related(text, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION record_related(text, uuid) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION record_related_table_links(text, jsonb), record_related(text, uuid) TO pmis_app;
  END IF;
END $$;

SELECT tpl_sync_all();
