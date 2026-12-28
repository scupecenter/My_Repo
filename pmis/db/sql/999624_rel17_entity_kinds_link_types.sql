-- 999624_rel17_entity_kinds_link_types (REL-17): assets, serials, O&M tickets,
-- PM plans, contracts, portfolios, programmes, handover batches and meetings
-- join the entity catalogue; seven typed links; QR labels accept 'asset';
-- entity_graph(kind,id) is the one RelatedPanel read over record_links.
-- Mirror: db/sql/999624_rel17_entity_kinds_link_types.sql (byte-identical).
-- Additive and idempotent. Source tables that land with the O&M carriers are
-- named in the catalogue now; entity_graph checks existence before reading,
-- so a kind whose table has not landed yet answers an empty graph, never an
-- error. Union note: #4530 (9999992/9999999) touches neither table seeded
-- here; merge order with it does not matter.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.entity_kinds
  (kind, name_en, name_ar, source_table, id_column, where_extra, label_expr,
   state_expr, site_expr, region_expr, module_key, href_template, has_related, sort_order)
VALUES
  ('asset',          'Asset',          'أصل',          'assets',            'id', NULL,
   'coalesce(to_jsonb(t) ->> ''name'', to_jsonb(t) ->> ''asset_code'', to_jsonb(t) ->> ''code'', t.id::text)',
   'coalesce(to_jsonb(t) ->> ''status'', to_jsonb(t) ->> ''state'')',
   'to_jsonb(t) ->> ''site_id''', '(to_jsonb(t) ->> ''region_id'')::int',
   'sites', '/assets/{id}', true, 90),
  ('warehouse_serial','Warehouse serial','رقم تسلسلي مخزني','warehouse_serials','id', NULL,
   'coalesce(to_jsonb(t) ->> ''serial_no'', to_jsonb(t) ->> ''serial'', t.id::text)',
   'coalesce(to_jsonb(t) ->> ''status'', to_jsonb(t) ->> ''state'')',
   'to_jsonb(t) ->> ''site_id''', '(to_jsonb(t) ->> ''region_id'')::int',
   'warehouse', '/warehouse/serials/{id}', true, 100),
  ('om_ticket',      'O&M ticket',     'تذكرة تشغيل وصيانة', 'om_tickets',  'id', NULL,
   'coalesce(to_jsonb(t) ->> ''title'', to_jsonb(t) ->> ''ticket_no'', t.id::text)',
   'coalesce(to_jsonb(t) ->> ''status'', to_jsonb(t) ->> ''state'')',
   'to_jsonb(t) ->> ''site_id''', '(to_jsonb(t) ->> ''region_id'')::int',
   'sites', '/om/tickets/{id}', true, 110),
  ('pm_plan',        'PM plan',        'خطة صيانة وقائية', 'pm_plans',       'id', NULL,
   'coalesce(to_jsonb(t) ->> ''name'', to_jsonb(t) ->> ''title'', t.id::text)',
   'coalesce(to_jsonb(t) ->> ''status'', to_jsonb(t) ->> ''state'')',
   'to_jsonb(t) ->> ''site_id''', '(to_jsonb(t) ->> ''region_id'')::int',
   'sites', '/om/pm-plans/{id}', true, 120),
  ('contract',       'Contract',       'عقد',          'pmo_contracts',     'id', NULL,
   'coalesce(to_jsonb(t) ->> ''name'', to_jsonb(t) ->> ''title'', to_jsonb(t) ->> ''contract_no'', t.id::text)',
   'coalesce(to_jsonb(t) ->> ''status'', to_jsonb(t) ->> ''state'')',
   'NULL::text', 'NULL::int',
   'contractors', '/contracts/{id}', true, 130),
  ('portfolio',      'Portfolio',      'محفظة',        'pmo_portfolios',    'id', NULL,
   'coalesce(to_jsonb(t) ->> ''name'', to_jsonb(t) ->> ''title'', t.id::text)',
   'coalesce(to_jsonb(t) ->> ''status'', to_jsonb(t) ->> ''state'')',
   'NULL::text', 'NULL::int',
   'registers', '/portfolios/{id}', true, 140),
  ('programme',      'Programme',      'برنامج',       'pmo_programmes',    'id', NULL,
   'coalesce(to_jsonb(t) ->> ''name'', to_jsonb(t) ->> ''title'', t.id::text)',
   'coalesce(to_jsonb(t) ->> ''status'', to_jsonb(t) ->> ''state'')',
   'NULL::text', 'NULL::int',
   'registers', '/programmes/{id}', true, 150),
  ('handover_batch', 'Handover batch', 'دفعة تسليم',   'handover_batches',  'id', NULL,
   'coalesce(to_jsonb(t) ->> ''name'', to_jsonb(t) ->> ''batch_no'', t.id::text)',
   'coalesce(to_jsonb(t) ->> ''status'', to_jsonb(t) ->> ''state'')',
   'to_jsonb(t) ->> ''site_id''', '(to_jsonb(t) ->> ''region_id'')::int',
   'sites', '/handover/batches/{id}', true, 160),
  ('meeting',        'Meeting',        'اجتماع',       'connect_meetings',  'id', NULL,
   'coalesce(to_jsonb(t) ->> ''title'', to_jsonb(t) ->> ''name'', t.id::text)',
   'coalesce(to_jsonb(t) ->> ''status'', to_jsonb(t) ->> ''state'')',
   'NULL::text', 'NULL::int',
   'registers', '/meetings/{id}', true, 170)
ON CONFLICT (kind) DO UPDATE SET
  name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar,
  source_table = EXCLUDED.source_table, label_expr = EXCLUDED.label_expr,
  state_expr = EXCLUDED.state_expr, site_expr = EXCLUDED.site_expr,
  region_expr = EXCLUDED.region_expr, module_key = EXCLUDED.module_key,
  href_template = EXCLUDED.href_template, has_related = true, is_active = true;

INSERT INTO public.link_types (code, name_en, name_ar, from_kind, to_kind, source, sort_order) VALUES
  ('installed_at',  'Installed at',   'مثبّت في',      'asset',            'site',     'manual', 110),
  ('component_of',  'Component of',   'مكوّن من',      'asset',            'asset',    'manual', 120),
  ('covered_by',    'Covered by',     'مشمول بـ',      'asset',            'contract', 'manual', 130),
  ('supplied_under','Supplied under', 'مورّد بموجب',   'warehouse_serial', 'contract', 'manual', 140),
  ('replaced_by',   'Replaced by',    'استُبدل بـ',    'asset',            'asset',    'manual', 150),
  ('caused_by',     'Caused by',      'ناتج عن',       'om_ticket',        'asset',    'manual', 160),
  ('evidence_of',   'Evidence of',    'دليل على',      'document',         'om_ticket','manual', 170)
ON CONFLICT (code) DO UPDATE SET
  name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar,
  from_kind = EXCLUDED.from_kind, to_kind = EXCLUDED.to_kind, is_active = true;

-- QR labels: 'asset' becomes a printable/scannable entity type.
DO $$
DECLARE c text;
BEGIN
  IF to_regclass('public.qr_labels') IS NULL THEN RETURN; END IF;
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.qr_labels'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%entity_type%'
       AND pg_get_constraintdef(oid) NOT LIKE '%''asset''%'
  LOOP
    EXECUTE format('ALTER TABLE public.qr_labels DROP CONSTRAINT %I', c);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.qr_labels'::regclass
                    AND conname = 'qr_labels_entity_type_check') THEN
    ALTER TABLE public.qr_labels ADD CONSTRAINT qr_labels_entity_type_check
      CHECK (entity_type IN ('site','warehouse_lot','warehouse_serial','tools_equipment',
                             'vehicle','as_built','deliverables','asset'));
  END IF;
END $$;

-- One RelatedPanel read: anchor + typed edges both directions over
-- record_links. SECURITY INVOKER: row-level security of both ends applies
-- through the record_links policy; a kind whose source table has not landed
-- yet returns present=false instead of raising.
CREATE OR REPLACE FUNCTION public.entity_graph(p_kind text, p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, public AS $$
DECLARE k public.entity_kinds%ROWTYPE; anchor jsonb; edges jsonb;
BEGIN
  SELECT * INTO k FROM public.entity_kinds e WHERE e.kind = p_kind AND e.is_active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'known', false, 'edges', '[]'::jsonb);
  END IF;
  IF to_regclass('public.' || k.source_table) IS NOT NULL THEN
    SELECT to_jsonb(r) INTO anchor FROM public.entity_ref(p_kind, p_id) r;
  END IF;
  SELECT coalesce(jsonb_agg(e ORDER BY e ->> 'link_type', e ->> 'direction'), '[]'::jsonb) INTO edges
    FROM (
      SELECT jsonb_build_object(
               'link_type', l.link_type, 'name_en', t.name_en, 'name_ar', t.name_ar,
               'direction', CASE WHEN l.from_kind = p_kind AND l.from_id = p_id THEN 'out' ELSE 'in' END,
               'from_kind', l.from_kind, 'from_id', l.from_id,
               'to_kind', l.to_kind, 'to_id', l.to_id, 'source_ref', l.source_ref) AS e
        FROM public.record_links l
        JOIN public.link_types t ON t.code = l.link_type
       WHERE (l.from_kind = p_kind AND l.from_id = p_id)
          OR (l.to_kind = p_kind AND l.to_id = p_id)
    ) s;
  RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'known', true,
                            'present', anchor IS NOT NULL, 'anchor', anchor, 'edges', edges);
END $$;
REVOKE ALL ON FUNCTION public.entity_graph(text, uuid) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.entity_graph(text, uuid) TO %I', r);
    END IF;
  END LOOP;
END $$;

-- Self-check: fail the migration if any seeded kind or link type is missing.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.entity_kinds
   WHERE kind IN ('asset','warehouse_serial','om_ticket','pm_plan','contract',
                  'portfolio','programme','handover_batch','meeting') AND is_active;
  IF n <> 9 THEN RAISE EXCEPTION 'REL-17: % of 9 entity kinds present', n; END IF;
  SELECT count(*) INTO n FROM public.link_types
   WHERE code IN ('installed_at','component_of','covered_by','supplied_under',
                  'replaced_by','caused_by','evidence_of') AND is_active;
  IF n <> 7 THEN RAISE EXCEPTION 'REL-17: % of 7 link types present', n; END IF;
END $$;
