-- 3300_mat_recon_computed: computed material reconciliation per site, with a per-site BOQ breakdown switch (B2; contract 0.15.3300).
-- Mirror: db/sql/3300_mat_recon_computed.sql (kept identical to prisma/migrations/3300_mat_recon_computed/migration.sql). Stacked on #980 (GR-5, migration 1144).
--
-- Additive: one setting and four functions. No table, column, policy, role or permission key.
--   Setting warehouse.reconciliation: computed (ON by default) and per_site_boq (OFF by default: the Contract Quantities stay at package x site type x contractor; ON adds the site's own lines).
--   mat_recon_computed(site): supplied / issued / returned / installed / remaining per item, derived from posted movements and as-built, never typed. Each figure follows the caller's own register view.
--   mat_recon_override_log: a typed physical count over the computed figure is kept and logged with a reason (audit mat_recon_override).
--   Changed through admin_set_mat_recon (System Admin or a delegate of settings edit for all regions, reason, If-Match, audit mat_recon_update); read by mat_recon_state().

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.reconciliation', '{"computed": true, "per_site_boq": false}'::jsonb,
        'Material reconciliation (3300): computed figures ON by default, per-site BOQ breakdown OFF by default. Changed only through admin_set_mat_recon.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_mat_recon ON settings;
DROP TRIGGER IF EXISTS b_settings_mat_recon_update ON settings;
DROP TRIGGER IF EXISTS b_settings_mat_recon_delete ON settings;
CREATE TRIGGER b_settings_mat_recon BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'warehouse.reconciliation') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_mat_recon_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.reconciliation' OR NEW.key = 'warehouse.reconciliation') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_mat_recon_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.reconciliation') EXECUTE FUNCTION settings_guarded_keys();


CREATE OR REPLACE FUNCTION mat_recon_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'computed', coalesce((SELECT (value ->> 'computed') <> 'false' FROM public.settings WHERE key = 'warehouse.reconciliation'), true),
    'per_site_boq', coalesce((SELECT (value ->> 'per_site_boq') = 'true' FROM public.settings WHERE key = 'warehouse.reconciliation'), false))
$$;

CREATE OR REPLACE FUNCTION mat_recon_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warehouse.reconciliation';
  RETURN public.mat_recon_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('warehouse.reconciliation'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_mat_recon(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb; bad text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN PERFORM public.wfe_err1('/', 'invalid', 'The reconciliation settings must be an object.'); END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_body) key WHERE key NOT IN ('computed', 'per_site_boq');
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  IF jsonb_typeof(p_body -> 'computed') IS DISTINCT FROM 'boolean' THEN PERFORM public.wfe_err1('/computed', 'invalid', 'computed is true or false.'); END IF;
  IF jsonb_typeof(p_body -> 'per_site_boq') IS DISTINCT FROM 'boolean' THEN PERFORM public.wfe_err1('/per_site_boq', 'invalid', 'per_site_boq is true or false.'); END IF;
  nxt := jsonb_build_object('computed', p_body -> 'computed', 'per_site_boq', p_body -> 'per_site_boq');
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.reconciliation', '{"computed": true, "per_site_boq": false}'::jsonb, 'Material reconciliation (3300): computed figures ON by default, per-site BOQ breakdown OFF by default. Changed only through admin_set_mat_recon.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.reconciliation' FOR UPDATE;
  cur := public.mat_recon_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('warehouse.reconciliation') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the reconciliation settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.reconciliation';
  res := public.mat_recon_state();
  PERFORM public.log_audit_write('mat_recon_update', 'setting', 'warehouse.reconciliation', cur, public.mat_recon_cfg(), btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION mat_recon_override_log(p_site uuid, p_item uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.log_audit_write('mat_recon_override', 'site', p_site::text, NULL, jsonb_build_object('item_id', p_item, 'typed_over_computed', true), btrim(p_reason));
  RETURN jsonb_build_object('logged', true);
END $$;

-- The computed reconciliation of one site (Q7: from the DN and receipts, never typed). One row per item that has any movement or as-built quantity at the site.
--   supplied  = posted receipts of the item into the warehouse (all sites; the stock the site draws on)
--   issued    = posted issues (DN) to the site;  returned = posted returns (RN) from the site
--   installed = the as-built quantity of the item at the site (current approved as_built record, field q_<code> of the item's as_built_items row)
--   remaining = issued - returned - installed
--   contract  = the contract quantity of the item: the Contract Quantities lines (current, approved) of the site when per_site_boq is ON and the site has lines, else of the whole item
-- Every figure follows the caller's own view: a warehouse the caller cannot see gives no issued / returned / supplied; no as_built view gives no installed.
CREATE OR REPLACE FUNCTION mat_recon_computed(p_site uuid) RETURNS TABLE (item_id uuid, code text, name_en text, unit text, supplied numeric, issued numeric, returned numeric, installed numeric, remaining numeric, contract_qty numeric, contract_scope text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE fw int[]; fa int[]; fb int[]; per_site boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (public.mat_recon_cfg() ->> 'computed') <> 'true' THEN RETURN; END IF;
  per_site := (public.mat_recon_cfg() ->> 'per_site_boq') = 'true';
  fw := public.wf_actor_regions('warehouse', 'view');
  fa := public.wf_actor_regions('as_built', 'view');
  fb := public.wf_actor_regions('contract_boq', 'view');
  RETURN QUERY
  WITH mv AS (
    SELECT li.item_id AS iid,
      sum(CASE WHEN m.kind = 'receipt' THEN li.qty ELSE 0 END) AS sup,
      sum(CASE WHEN m.kind = 'issue' AND m.site_id = p_site THEN li.qty ELSE 0 END) AS iss,
      sum(CASE WHEN m.kind = 'return' AND m.site_id = p_site THEN li.qty ELSE 0 END) AS ret
    FROM public.wh_movement_lines li JOIN public.wh_movements m ON m.id = li.movement_id
    WHERE m.status = 'posted' AND (fw IS NULL OR cardinality(fw) > 0) AND (fw IS NULL OR m.is_global OR m.region_id = ANY (fw))
    GROUP BY li.item_id
  ), ab AS (
    SELECT a.warehouse_item_id AS iid, sum(nullif(r.data ->> ('q_' || lower(a.code)), '')::numeric) AS ins
    FROM public.register_records r JOIN public.as_built_items a ON a.warehouse_item_id IS NOT NULL
    WHERE r.register_key = 'as_built' AND r.is_current AND r.state = 'approved' AND r.site_id = p_site
      AND (fa IS NULL OR cardinality(fa) > 0) AND (fa IS NULL OR r.region_id = ANY (fa))
    GROUP BY a.warehouse_item_id
  ), bq AS (
    SELECT r.data ->> 'warehouse_item_id' AS iid,
      sum(nullif(r.data ->> 'contract_qty', '')::numeric) FILTER (WHERE r.site_id = p_site) AS site_q,
      sum(nullif(r.data ->> 'contract_qty', '')::numeric) AS all_q
    FROM public.register_records r
    WHERE r.register_key = 'contract_boq' AND r.is_current AND r.state = 'approved' AND (fb IS NULL OR cardinality(fb) > 0)
      AND (fb IS NULL OR r.is_global OR r.region_id = ANY (fb))
    GROUP BY r.data ->> 'warehouse_item_id'
  )
  SELECT i.id, i.item_code AS code, i.name AS name_en, i.unit, coalesce(mv.sup, 0), coalesce(mv.iss, 0), coalesce(mv.ret, 0), coalesce(ab.ins, 0),
         coalesce(mv.iss, 0) - coalesce(mv.ret, 0) - coalesce(ab.ins, 0),
         CASE WHEN per_site AND bq.site_q IS NOT NULL THEN bq.site_q ELSE bq.all_q END,
         CASE WHEN bq.all_q IS NULL THEN NULL WHEN per_site AND bq.site_q IS NOT NULL THEN 'site' ELSE 'package' END
  FROM public.warehouse_items i
  LEFT JOIN mv ON mv.iid = i.id LEFT JOIN ab ON ab.iid = i.id LEFT JOIN bq ON bq.iid = i.id::text
  WHERE mv.iid IS NOT NULL OR ab.iid IS NOT NULL
  ORDER BY i.item_code;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mat_recon_cfg()', 'mat_recon_state()', 'admin_set_mat_recon(jsonb,text,integer)', 'mat_recon_override_log(uuid,uuid,text)', 'mat_recon_computed(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION mat_recon_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_mat_recon(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION mat_recon_override_log(uuid, uuid, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION mat_recon_computed(uuid) TO pmis_app;
    REVOKE ALL ON FUNCTION mat_recon_cfg() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('mat_recon_applied', 'warehouse', NULL,
        jsonb_build_object('setting', 'warehouse.reconciliation', 'read', 'mat_recon_state', 'write', 'admin_set_mat_recon', 'audit', jsonb_build_array('mat_recon_update')),
        'Material reconciliation switches (migration 3300).');
