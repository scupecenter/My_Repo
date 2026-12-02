-- 3730_table_link_warehouse_item: a table link source for the warehouse item master (links-guard follow-up; no contract change). Additive; no grant to a role changes,
-- no permission or visibility change, nothing is deleted. The link row is configuration: switched on in Settings > Registers > Links like the others, and this migration's merge waits for the owner's yes.
-- Mirror: db/sql/3730_table_link_warehouse_item.sql (kept identical to prisma/migrations/3730_table_link_warehouse_item/migration.sql).
--
-- Reuses the table link picker of 1088/1089 (same field, list, picker and route). New source: warehouse_item (the item master; the value is the item id, which is what the
-- warehouse receipt lines and the finance match already compare). contract_boq.warehouse_item_id (1130) is a text field today; it becomes a typed picker, the stored text is unchanged.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.register_table_links DROP CONSTRAINT IF EXISTS register_table_links_source_key_check;
ALTER TABLE public.register_table_links ADD CONSTRAINT register_table_links_source_key_check CHECK (source_key IN ('cluster', 'company_contact', 'document_slot', 'task_definition', 'phase_gate', 'warehouse_item'));

CREATE OR REPLACE FUNCTION table_link_options(p_source text, p_site uuid DEFAULT NULL, p_same_site boolean DEFAULT false, p_q text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE out jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_source = 'cluster' THEN
    SELECT coalesce(jsonb_agg(z.j ORDER BY z.l, z.id), '[]'::jsonb) INTO out FROM (
      SELECT c.id, c.cluster_code AS l, jsonb_build_object('entity_id', c.id, 'record_id', c.id, 'label', c.cluster_code || coalesce(' · ' || nullif(c.name, ''), '')) AS j
        FROM public.clusters c
       WHERE public.app_region_read(c.is_global, c.region_id)
         AND (coalesce(p_q, '') = '' OR (c.cluster_code || ' ' || coalesce(c.name, '')) ILIKE '%' || p_q || '%')
       ORDER BY c.cluster_code LIMIT 500) z;
  ELSIF p_source = 'company_contact' THEN
    SELECT coalesce(jsonb_agg(z.j ORDER BY z.l, z.id), '[]'::jsonb) INTO out FROM (
      SELECT k.id, ep.name || k.name AS l, jsonb_build_object('entity_id', k.id, 'record_id', k.id, 'label', k.name || ' · ' || ep.name || coalesce(' · ' || nullif(k.role, ''), '')) AS j
        FROM public.company_contacts k JOIN public.external_parties ep ON ep.id = k.party_id
       WHERE k.is_active AND ep.is_active
         AND (coalesce(p_q, '') = '' OR (k.name || ' ' || ep.name || ' ' || coalesce(k.role, '')) ILIKE '%' || p_q || '%')
       ORDER BY ep.name, k.name LIMIT 500) z;
  ELSIF p_source = 'document_slot' THEN
    SELECT coalesce(jsonb_agg(z.j ORDER BY z.l, z.id), '[]'::jsonb) INTO out FROM (
      SELECT s.id, t.code || s.id::text AS l, jsonb_strip_nulls(jsonb_build_object('entity_id', s.id, 'record_id', s.id, 'site_id', s.site_id,
               'label', t.code || ' · ' || t.name_en || coalesce(' · ' || nullif(s.candidate_label, ''), '') || ' (' || s.status::text || ')')) AS j
        FROM public.document_slots s JOIN public.document_types t ON t.id = s.doc_type_id
       WHERE public.app_region_read(false, s.region_id)
         AND (NOT p_same_site OR p_site IS NULL OR s.site_id = p_site)
         AND (coalesce(p_q, '') = '' OR (t.code || ' ' || t.name_en || ' ' || coalesce(s.candidate_label, '')) ILIKE '%' || p_q || '%')
       ORDER BY t.code, s.id LIMIT 500) z;
  ELSIF p_source = 'task_definition' THEN
    -- the value is the task code (the deliverables register stores the code, not an id)
    SELECT coalesce(jsonb_agg(z.j ORDER BY z.code), '[]'::jsonb) INTO out FROM (
      SELECT DISTINCT ON (d.code) d.code, jsonb_build_object('entity_id', d.code, 'record_id', d.code, 'label', d.code || ' · ' || d.name_en) AS j
        FROM public.task_definitions d
       WHERE d.is_active AND (coalesce(p_q, '') = '' OR (d.code || ' ' || d.name_en) ILIKE '%' || p_q || '%')
       ORDER BY d.code, d.version DESC LIMIT 500) z;
  ELSIF p_source = 'phase_gate' THEN
    -- the value is the gate code (G2..G10)
    SELECT coalesce(jsonb_agg(z.j ORDER BY z.code), '[]'::jsonb) INTO out FROM (
      SELECT DISTINCT ON (g.link_code) g.link_code AS code, jsonb_build_object('entity_id', g.link_code, 'record_id', g.link_code, 'label', g.link_code || ' · ' || g.name_en) AS j
        FROM public.phase_gate_rules g
       WHERE g.is_active AND (coalesce(p_q, '') = '' OR (g.link_code || ' ' || g.name_en) ILIKE '%' || p_q || '%')
       ORDER BY g.link_code LIMIT 500) z;
  ELSIF p_source = 'warehouse_item' THEN
    -- the value is the item id (the warehouse receipt lines and the finance match read the item as its id)
    SELECT coalesce(jsonb_agg(z.j ORDER BY z.code), '[]'::jsonb) INTO out FROM (
      SELECT w.item_code AS code, jsonb_build_object('entity_id', w.id, 'record_id', w.id, 'label', w.item_code || ' · ' || w.name) AS j
        FROM public.warehouse_items w
       WHERE w.is_active AND (coalesce(p_q, '') = '' OR (w.item_code || ' ' || w.name) ILIKE '%' || p_q || '%')
       ORDER BY w.item_code LIMIT 500) z;
  ELSE
    RETURN '[]'::jsonb;
  END IF;
  RETURN out;
END $$;

INSERT INTO register_table_links (register_key, field_code, source_key, same_site, sort_order)
SELECT v.* FROM (VALUES
  ('contract_boq', 'warehouse_item_id', 'warehouse_item', false, 90)
) v(register_key, field_code, source_key, same_site, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();
