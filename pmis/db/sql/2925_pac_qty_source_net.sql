-- 2925_pac_qty_source_net (Q33 correction of 2912): the CW PAC prints the net DN minus RN by default; the As-Built quantity only warns.
-- Mirror: db/sql/2925_pac_qty_source_net.sql (kept identical to prisma/migrations/2925_pac_qty_source_net/migration.sql).
-- Number: the number of the pull request that carries it.
--
-- Decision Q33 (open-questions.md): "Print net DN - RN. The prepare screen shows a non-blocking per-item warning when the As-Built register quantity for the same item differs."
--   1. The default of forms.pac_qty_source becomes 'net' (the exact behavior of 0712). A setting row nobody has changed (updated_by IS NULL) is moved to 'net'; a row an administrator saved is kept.
--      'as_built' stays available as a choice in Settings.
--   2. lib_cw_boq, pac_qty_source_json and admin_save_pac_qty_source are replaced in place (same signatures, owners and grants) with the new default; nothing else in them changes.
--   3. lib_cw_pac_asb_warnings(template, site): for the CW PAC form only, one line per Warehouse item whose approved CW As-Built quantity (above 0) differs from the net DN minus RN. The API adds the
--      lines to the warnings of the preview and of the generation; they never block. New function, same audited definer pattern and grants as lib_cw_boq-style helpers.
UPDATE public.settings SET value = '"net"'::jsonb, updated_at = now() WHERE key = 'forms.pac_qty_source' AND updated_by IS NULL;
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('forms.pac_qty_source', '"net"', 'Where the CW PAC form takes its quantities: net (the net DN minus RN, the default, decision Q33) or as_built (the As-Built quantity of the site when it has one, else the net).', now())
ON CONFLICT (key) DO NOTHING;
UPDATE public.settings SET description = 'Where the CW PAC form takes its quantities: net (the net DN minus RN, the default, decision Q33) or as_built (the As-Built quantity of the site when it has one, else the net).' WHERE key = 'forms.pac_qty_source';

CREATE OR REPLACE FUNCTION lib_cw_boq(p_site uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH agg AS (
    SELECT l.item_id,
           sum(CASE WHEN m.record_type = 'cw_dn' THEN coalesce(l.qty_approved, l.qty) ELSE 0 END) AS dn,
           sum(CASE WHEN m.record_type = 'cw_rn' THEN coalesce(l.qty_approved, l.qty) ELSE 0 END) AS rn
    FROM public.wh_movements m JOIN public.wh_movement_lines l ON l.movement_id = m.id
    WHERE m.site_id = p_site AND m.status = 'posted' AND m.record_type IN ('cw_dn', 'cw_rn')
    GROUP BY l.item_id),
  src AS (SELECT coalesce(public.calc_setting('forms.pac_qty_source', '"net"'::jsonb) #>> '{}', 'net') AS v),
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

CREATE OR REPLACE FUNCTION pac_qty_source_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v text := 'net';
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
  VALUES ('forms.pac_qty_source', '"net"', 'Where the CW PAC form takes its quantities: net (the net DN minus RN, the default, decision Q33) or as_built (the As-Built quantity of the site when it has one, else the net).', now())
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

CREATE OR REPLACE FUNCTION lib_cw_pac_asb_warnings(p_template uuid, p_site uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH net AS (
    SELECT l.item_id,
           sum(CASE WHEN m.record_type = 'cw_dn' THEN coalesce(l.qty_approved, l.qty) ELSE 0 END)
         - sum(CASE WHEN m.record_type = 'cw_rn' THEN coalesce(l.qty_approved, l.qty) ELSE 0 END) AS qty
    FROM public.wh_movements m JOIN public.wh_movement_lines l ON l.movement_id = m.id
    WHERE m.site_id = p_site AND m.status = 'posted' AND m.record_type IN ('cw_dn', 'cw_rn')
    GROUP BY l.item_id),
  asb AS (
    SELECT i.warehouse_item_id AS item_id, max((r.data ->> ('q_' || lower(i.code)))::numeric) AS qty
    FROM public.as_built_items i
    JOIN public.register_records r ON r.register_key = 'as_built' AND r.record_type = 'cw_part' AND r.site_id = p_site AND r.is_current AND r.state = 'approved'
    WHERE i.section = 'cw' AND i.is_active AND i.warehouse_item_id IS NOT NULL AND jsonb_typeof(r.data -> ('q_' || lower(i.code))) = 'number'
    GROUP BY i.warehouse_item_id)
  SELECT CASE WHEN public.lib_cw_form_kind(p_template) = 'pac' THEN coalesce((
      SELECT jsonb_agg(format('%s: As-Built %s, net DN - RN %s', wi.item_code, trim_scale(a.qty)::text, trim_scale(coalesce(n.qty, 0))::text) ORDER BY wi.item_code)
      FROM asb a JOIN public.warehouse_items wi ON wi.id = a.item_id LEFT JOIN net n ON n.item_id = a.item_id
      WHERE a.qty > 0 AND a.qty IS DISTINCT FROM coalesce(n.qty, 0)), '[]'::jsonb)
    ELSE '[]'::jsonb END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['lib_cw_pac_asb_warnings(uuid,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
