-- 3640_warehouse_handover_close: warehouse stock follows the site handover (G-16). Reads the same handover task as the handover package work (G-14, 3620-3639); nothing of G-14 is required to run.
-- Mirror: db/sql/3640_warehouse_handover_close.sql (kept identical to apps/api/prisma/migrations/3640_warehouse_handover_close/migration.sql).
--
-- WHAT. Setting warehouse.handover_close {enabled (false), task ("D17", the launch / material reconciliation / HOTO task), tolerance (0)}. OFF by default: nothing is derived while it is off.
-- With it on, warehouse_handover_close() gives, per site whose handover task is approved and per Warehouse item with stock at the site, the closing of issued against used:
--   issued   posted issues (DN) of the site, qty approved else qty;   returned  posted returns (RN) of the site;   adjusted  posted manual adjustments (ADJ) of the site, signed (manual adjustment kept);
--   used     the approved As-Built quantity of the site for the As-Built item linked to the Warehouse item (as_built_items.warehouse_item_id, Q74);
--   variance net - used, with net = issued - returned + adjusted. Positive = surplus at the site, negative = shortfall.
--   state    closed (|variance| <= tolerance), surplus, shortfall, or no_usage (no As-Built quantity for the item yet: the line stays open, nothing is guessed).
-- Nothing is written to a register, a movement or warehouse_site_qty: the closing is a derived reader, so it cannot drift from the movements or the As-Built record. A manual correction is an
-- ordinary adjustment movement of the site (it moves `adjusted` and so the variance) or a corrected As-Built record.
-- No table, no permission key, no role. EXECUTE to pmis_app on the reader and the writer (admin_save_* convention). The writer is System Admin (admin.settings edit), reason, If-Match, audited.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.handover_close', '{"enabled": false, "task": "D17", "tolerance": 0}'::jsonb,
        'G-16: stock issued to a site is closed against what was used when its handover task is approved (off by default). Changed only through admin_save_warehouse_handover_close.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION warehouse_handover_close_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'warehouse_handover_close_cfg: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'enabled') = 'boolean' THEN (s.value ->> 'enabled')::boolean END FROM public.settings s WHERE s.key = 'warehouse.handover_close'), false),
    'task', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'task') = 'string' AND length(s.value ->> 'task') BETWEEN 1 AND 41 THEN s.value ->> 'task' END FROM public.settings s WHERE s.key = 'warehouse.handover_close'), 'D17'),
    'tolerance', coalesce((SELECT CASE WHEN jsonb_typeof(s.value -> 'tolerance') = 'number' AND (s.value ->> 'tolerance') ~ '^[0-9]{1,6}(\.[0-9]{1,3})?$' THEN (s.value ->> 'tolerance')::numeric END FROM public.settings s WHERE s.key = 'warehouse.handover_close'), 0))
  );
END $$;

CREATE OR REPLACE FUNCTION warehouse_handover_close_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warehouse.handover_close';
  RETURN public.warehouse_handover_close_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('warehouse.handover_close'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Body: {enabled, task (a task code), tolerance 0..999999.999}.
CREATE OR REPLACE FUNCTION admin_save_warehouse_handover_close(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The body must be an object.')); END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'task', 'tolerance') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown field: ' || left(k, 40))); END IF;
  END LOOP;
  IF jsonb_typeof(p_body -> 'enabled') IS DISTINCT FROM 'boolean' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'enabled is true or false.')); END IF;
  IF jsonb_typeof(p_body -> 'task') IS DISTINCT FROM 'string' OR NOT EXISTS (SELECT 1 FROM public.task_definitions td WHERE td.code = p_body ->> 'task') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'task is a task code.'));
  END IF;
  IF jsonb_typeof(p_body -> 'tolerance') IS DISTINCT FROM 'number' OR (p_body ->> 'tolerance') !~ '^[0-9]{1,6}(\.[0-9]{1,3})?$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'tolerance is a quantity from 0 to 999999.999.'));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.handover_close', '{"enabled": false, "task": "D17", "tolerance": 0}'::jsonb, 'G-16 stock follows handover.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.handover_close' FOR UPDATE;
  cur := public.warehouse_handover_close_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('warehouse.handover_close') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := jsonb_build_object('enabled', (p_body ->> 'enabled')::boolean, 'task', p_body ->> 'task', 'tolerance', (p_body ->> 'tolerance')::numeric);
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.handover_close';
  PERFORM public.log_audit_write('warehouse_handover_close_update', 'setting', 'warehouse.handover_close', cur, nxt, btrim(p_reason));
  RETURN public.warehouse_handover_close_state();
END $$;

-- The closing (invoker rights: the region rules on sites, movements and records apply). p_site NULL = all visible sites (at most p_limit rows, biggest variance first).
CREATE OR REPLACE FUNCTION warehouse_handover_close(p_site uuid DEFAULT NULL, p_limit integer DEFAULT 500) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.warehouse_handover_close_cfg(); tol numeric := (cfg ->> 'tolerance')::numeric; items jsonb := '[]'::jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN p_limit := 500; END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('enabled', false, 'task', cfg ->> 'task', 'tolerance', tol, 'items', items);
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('site_id', z.site_id, 'site_code', z.site_code, 'item_id', z.item_id, 'item_code', z.item_code, 'item_name', z.item_name,
           'unit', z.unit, 'handover_date', z.hdate, 'issued', z.issued, 'returned', z.returned, 'adjusted', z.adjusted, 'net', z.net, 'used', z.used, 'variance', z.variance, 'state', z.state))
           ORDER BY abs(z.variance) DESC NULLS LAST, z.site_code, z.item_code), '[]'::jsonb)
    INTO items
  FROM (
    SELECT y.*, y.net - y.used AS variance,
           CASE WHEN y.used IS NULL THEN 'no_usage' WHEN abs(y.net - y.used) <= tol THEN 'closed' WHEN y.net - y.used > 0 THEN 'surplus' ELSE 'shortfall' END AS state
    FROM (
      SELECT s.id AS site_id, s.site_code, wi.id AS item_id, wi.item_code, wi.name AS item_name, coalesce(wi.unit, '') AS unit, h.hdate,
             m.issued, m.returned, m.adjusted, m.issued - m.returned + m.adjusted AS net,
             (SELECT CASE WHEN (r.data ->> ('q_' || lower(ab.code))) ~ '^-?[0-9]{1,12}(\.[0-9]{1,6})?$' THEN (r.data ->> ('q_' || lower(ab.code)))::numeric END
                FROM public.as_built_items ab
                JOIN public.register_records r ON r.register_key = 'as_built' AND r.is_current AND r.state = 'approved' AND r.site_id = s.id
               WHERE ab.warehouse_item_id = wi.id ORDER BY r.created_at DESC LIMIT 1) AS used
      FROM public.sites s
      JOIN LATERAL (SELECT max(coalesce(t.actual_date, t.approved_date)) AS hdate
                      FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id
                     WHERE t.site_id = s.id AND td.workflow_id = s.workflow_version_id AND td.code = cfg ->> 'task' AND t.state = 'approved') h ON h.hdate IS NOT NULL
      JOIN LATERAL (SELECT l.item_id,
                           coalesce(sum(coalesce(l.qty_approved, l.qty)) FILTER (WHERE wm.kind = 'issue'), 0) AS issued,
                           coalesce(sum(coalesce(l.qty_approved, l.qty)) FILTER (WHERE wm.kind = 'return'), 0) AS returned,
                           coalesce(sum(l.qty) FILTER (WHERE wm.kind = 'adjustment'), 0) AS adjusted
                      FROM public.wh_movements wm JOIN public.wh_movement_lines l ON l.movement_id = wm.id
                     WHERE wm.site_id = s.id AND wm.status = 'posted' GROUP BY l.item_id) m ON true
      JOIN public.warehouse_items wi ON wi.id = m.item_id
      WHERE s.is_active AND s.overall_status IS DISTINCT FROM 'cancelled' AND (p_site IS NULL OR s.id = p_site)
    ) y
    LIMIT p_limit
  ) z;
  RETURN jsonb_build_object('enabled', true, 'task', cfg ->> 'task', 'tolerance', tol, 'items', items);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['warehouse_handover_close_cfg()', 'warehouse_handover_close_state()', 'admin_save_warehouse_handover_close(jsonb, text, integer)', 'warehouse_handover_close(uuid, integer)'] LOOP
    IF f <> 'warehouse_handover_close(uuid, integer)' THEN EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION warehouse_handover_close_cfg(), warehouse_handover_close_state(), admin_save_warehouse_handover_close(jsonb, text, integer), warehouse_handover_close(uuid, integer) TO pmis_app;
  END IF;
END $$;
