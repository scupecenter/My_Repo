-- 2912_asb_pac_boq (AUD-RG-ASB-D8-PAC-LINK): the As-Built quantities feed the quantities of the CW PAC form (stories RG-ASB: "they feed the CW PAC form quantities (BP section 05)").
-- Mirror: db/sql/2912_asb_pac_boq.sql (kept identical to prisma/migrations/2912_asb_pac_boq/migration.sql).
-- Number: the number of the pull request that carries it.
--
-- Before: the BoQ of the PAC (lib_cw_boq, 0712) was the net of the approved DN lines minus the approved RN lines, per item.
-- Now, per Warehouse item that an active CW As-Built item is linked to (Q74, as_built_items.warehouse_item_id):
--   * when the site has a current, approved CW As-Built record (record type cw_part) that holds a quantity above 0 for that item, the PAC row carries that As-Built quantity
--     and the remark "As-Built";
--   * otherwise the row is the net DN minus RN as before (only when above 0).
-- The rows are numbered 1.. by item code like before. The setting forms.pac_qty_source = 'as_built' (default) or 'net' switches the link off: 'net' gives the exact result of 0712.
-- Reuse: lib_cw_boq is replaced in place (same signature, owner and grants stay); the Settings door below follows the audited definer pattern. No table, no permission key, no reset-plan change.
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

-- The Settings door of forms.pac_qty_source (same audited definer pattern as admin_save_job_hours, 2772).
--   1. pac_qty_source_json(): {qty_source, version, updated_at, updated_by}; version = seconds of the last change, 0 when never changed.
--   2. admin_save_pac_qty_source(source, reason, version): warehouse_items edit for all regions, a reason, If-Match; audit row `pac_qty_source_update` with before and after.
CREATE OR REPLACE FUNCTION pac_qty_source_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v text := 'as_built';
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'forms.pac_qty_source';
  IF s.value IS NOT NULL AND jsonb_typeof(s.value) = 'string' AND (s.value #>> '{}') IN ('as_built', 'net') THEN v := s.value #>> '{}'; END IF;
  RETURN jsonb_build_object('qty_source', v,
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_pac_qty_source(p_source text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('forms.pac_qty_source', '"as_built"', 'Where the CW PAC form takes its quantities: as_built (the As-Built quantity of the site when it has one, else the net DN minus RN) or net (the net DN minus RN only).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'forms.pac_qty_source' FOR UPDATE;
  cur := public.pac_qty_source_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_source IS NULL OR p_source NOT IN ('as_built', 'net') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/qty_source', 'invalid', 'as_built or net.')));
  END IF;
  UPDATE public.settings SET value = to_jsonb(p_source), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'forms.pac_qty_source';
  after := public.pac_qty_source_json();
  PERFORM public.log_audit_write('pac_qty_source_update', 'setting', 'forms.pac_qty_source',
    jsonb_build_object('qty_source', cur -> 'qty_source'), jsonb_build_object('qty_source', after -> 'qty_source'), btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pac_qty_source_json()', 'admin_save_pac_qty_source(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
