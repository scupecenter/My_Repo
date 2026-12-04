-- NNNN_asb_pac_boq (AUD-RG-ASB-D8-PAC-LINK): the As-Built quantities feed the quantities of the CW PAC form (stories RG-ASB: "they feed the CW PAC form quantities (BP section 05)").
-- Mirror: db/sql/NNNN_asb_pac_boq.sql (kept identical to prisma/migrations/NNNN_asb_pac_boq/migration.sql).
-- Number: the number of the pull request that carries it.
--
-- Before: the BoQ of the PAC (lib_cw_boq, 0712) was the net of the approved DN lines minus the approved RN lines, per item.
-- Now, per Warehouse item that an active CW As-Built item is linked to (Q74, as_built_items.warehouse_item_id):
--   * when the site has a current, approved CW As-Built record (record type cw_part) that holds a quantity above 0 for that item, the PAC row carries that As-Built quantity
--     and the remark "As-Built";
--   * otherwise the row is the net DN minus RN as before (only when above 0).
-- The rows are numbered 1.. by item code like before. The setting forms.pac_qty_source = 'as_built' (default) or 'net' switches the link off: 'net' gives the exact result of 0712.
-- Reuse: lib_cw_boq is replaced in place (same signature, owner and grants stay); no table, no role grant, no permission key, no reset-plan change.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('forms.pac_qty_source', '"as_built"', 'Where the CW PAC form takes its quantities: as_built (the As-Built quantity of the site when it has one, else the net DN minus RN) or net (the net DN minus RN only).', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION lib_cw_boq(p_site uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH agg AS (
    SELECT l.item_id,
           sum(CASE WHEN m.record_type = 'cw_dn' THEN coalesce(l.qty_approved, l.qty) ELSE 0 END) AS dn,
           sum(CASE WHEN m.record_type = 'cw_rn' THEN coalesce(l.qty_approved, l.qty) ELSE 0 END) AS rn
    FROM public.wh_movements m JOIN public.wh_movement_lines l ON l.movement_id = m.id
    WHERE m.site_id = p_site AND m.status = 'posted' AND m.record_type IN ('cw_dn', 'cw_rn')
    GROUP BY l.item_id),
  src AS (SELECT coalesce(public.calc_setting('forms.pac_qty_source', '"as_built"'::jsonb) #>> '{}', 'as_built') AS v),
  asb AS (
    SELECT i.warehouse_item_id AS item_id,
           max((r.data ->> ('q_' || lower(i.code)))::numeric) AS qty
    FROM public.as_built_items i
    JOIN public.register_records r ON r.register_key = 'as_built' AND r.record_type = 'cw_part' AND r.site_id = p_site AND r.is_current AND r.state = 'approved'
    WHERE (SELECT v FROM src) = 'as_built' AND i.section = 'cw' AND i.is_active AND i.warehouse_item_id IS NOT NULL
      AND jsonb_typeof(r.data -> ('q_' || lower(i.code))) = 'number'
    GROUP BY i.warehouse_item_id),
  pick AS (
    SELECT coalesce(a.item_id, s.item_id) AS item_id,
           CASE WHEN coalesce(a.qty, 0) > 0 THEN a.qty ELSE s.dn - s.rn END AS qty,
           coalesce(a.qty, 0) > 0 AS from_as_built
    FROM asb a FULL JOIN agg s ON s.item_id = a.item_id)
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'no', x.no, 'item_code', x.item_code, 'description', x.description, 'uom', x.uom, 'qty', x.qty,
    'remark', CASE WHEN x.from_as_built THEN 'As-Built' ELSE '' END) ORDER BY x.no), '[]'::jsonb)
  FROM (SELECT row_number() OVER (ORDER BY wi.item_code) AS no, wi.item_code, wi.name AS description, coalesce(wi.unit, '') AS uom,
          trim_scale(p.qty)::text AS qty, p.from_as_built
        FROM pick p JOIN public.warehouse_items wi ON wi.id = p.item_id
        WHERE p.qty > 0) x
$$;
