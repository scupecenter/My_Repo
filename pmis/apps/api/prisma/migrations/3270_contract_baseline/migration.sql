-- 3270_contract_baseline: one contract baseline, the BOQ register wins (B1; contract 0.15.3270).
-- Mirror: db/sql/3270_contract_baseline.sql (kept identical to prisma/migrations/3270_contract_baseline/migration.sql).
--
-- Additive: one setting and functions. No new table, column, policy, role or permission key. No data is changed or deleted.
--   warehouse_items.contract_qty (0026) stays as typed. It is the fallback and the record of what was typed; it is never overwritten by this migration.
--   Setting warehouse.contract_baseline: boq_wins (ON by default). ON: wh_contract_qty(item) is the total of the item's
--     Contract Quantities lines (register contract_boq, approved and current, whose warehouse_item_id is the item) when it has any, source 'boq'; otherwise the
--     typed quantity, source 'item'. A user who cannot view contract_boq (wf_actor_regions(contract_boq, view) empty) always gets the typed quantity: no widening.
--     OFF: the typed quantity, as before.
--   One primary item code per stock: a BOQ line links the primary item; variant codes are aliases of that item and share its quantity.
--   Changed only through admin_set_contract_baseline (System Admin or a delegate of settings edit for all regions, a reason, If-Match, audit contract_baseline_update).

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('warehouse.contract_baseline', '{"boq_wins": true}'::jsonb,
        'Contract baseline (3270): the BOQ register is the contract baseline. On by default. Changed only through admin_set_contract_baseline.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_contract_baseline ON settings;
DROP TRIGGER IF EXISTS b_settings_contract_baseline_update ON settings;
DROP TRIGGER IF EXISTS b_settings_contract_baseline_delete ON settings;
CREATE TRIGGER b_settings_contract_baseline BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'warehouse.contract_baseline') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_contract_baseline_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.contract_baseline' OR NEW.key = 'warehouse.contract_baseline') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_contract_baseline_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'warehouse.contract_baseline') EXECUTE FUNCTION settings_guarded_keys();


CREATE OR REPLACE FUNCTION contract_baseline_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('boq_wins', coalesce((SELECT (value ->> 'boq_wins') <> 'false' FROM public.settings WHERE key = 'warehouse.contract_baseline'), true))
$$;

-- The contract quantity of a warehouse item and where it comes from.
CREATE OR REPLACE FUNCTION wh_contract_qty(p_item uuid) RETURNS TABLE (qty numeric, source text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE own numeric; f int[]; total numeric; n integer; wh int[];
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else. The typed quantity goes to an actor only if they may view the Warehouse (the job path keeps its own gate above); the BOQ branch below keeps its own contract_boq region check.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'wh_contract_qty: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.app_actor() IS NULL THEN
    SELECT i.contract_qty INTO own FROM public.warehouse_items i WHERE i.id = p_item;
  ELSE
    wh := public.wf_actor_regions('warehouse', 'view');
    IF wh IS NULL OR cardinality(wh) > 0 THEN
      SELECT i.contract_qty INTO own FROM public.warehouse_items i WHERE i.id = p_item;
    END IF;
  END IF;
  IF (public.contract_baseline_cfg() ->> 'boq_wins') = 'true' THEN
    f := public.wf_actor_regions('contract_boq', 'view');
    IF f IS NULL OR cardinality(f) > 0 THEN
      SELECT sum(nullif(r.data ->> 'contract_qty', '')::numeric), count(*)::integer INTO total, n
      FROM public.register_records r
      WHERE r.register_key = 'contract_boq' AND r.is_current AND r.state = 'approved'
        AND r.data ->> 'warehouse_item_id' = p_item::text
        AND (f IS NULL OR r.is_global OR r.region_id = ANY (f));
      IF n > 0 THEN RETURN QUERY SELECT coalesce(total, 0), 'boq'::text; RETURN; END IF;
    END IF;
  END IF;
  RETURN QUERY SELECT own, CASE WHEN own IS NULL THEN NULL::text ELSE 'item' END;
END $$;

CREATE OR REPLACE FUNCTION contract_baseline_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'warehouse.contract_baseline';
  RETURN public.contract_baseline_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('warehouse.contract_baseline'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_contract_baseline(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb; bad text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN PERFORM public.wfe_err1('/', 'invalid', 'The contract baseline settings must be an object.'); END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_body) key WHERE key NOT IN ('boq_wins');
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  IF jsonb_typeof(p_body -> 'boq_wins') IS DISTINCT FROM 'boolean' THEN PERFORM public.wfe_err1('/boq_wins', 'invalid', 'boq_wins is true or false.'); END IF;
  nxt := jsonb_build_object('boq_wins', p_body -> 'boq_wins');
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.contract_baseline', '{"boq_wins": true}'::jsonb, 'Contract baseline (3270). Changed only through admin_set_contract_baseline.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.contract_baseline' FOR UPDATE;
  cur := public.contract_baseline_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('warehouse.contract_baseline') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the contract baseline settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.contract_baseline';
  res := public.contract_baseline_state();
  PERFORM public.log_audit_write('contract_baseline_update', 'setting', 'warehouse.contract_baseline', cur, public.contract_baseline_cfg(), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['contract_baseline_cfg()', 'wh_contract_qty(uuid)', 'contract_baseline_state()', 'admin_set_contract_baseline(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION wh_contract_qty(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION contract_baseline_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_contract_baseline(jsonb, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION contract_baseline_cfg() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('contract_baseline_applied', 'warehouse', NULL,
        jsonb_build_object('setting', 'warehouse.contract_baseline', 'read', 'contract_baseline_state', 'write', 'admin_set_contract_baseline', 'audit', jsonb_build_array('contract_baseline_update')),
        'Contract baseline switch (migration 3270).');
