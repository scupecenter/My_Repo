-- 3290_invoice_match_rule: the switch that refuses approving an over-billed invoice (I2; contract 0.15.3290).
-- Mirror: db/sql/3290_invoice_match_rule.sql (kept identical to prisma/migrations/3290_invoice_match_rule/migration.sql).
--
-- Additive: one setting and four functions (the fourth logs a manual override of the block: System Admin or settings delegate, a reason, audit invoice_match_override).
-- Additive: one setting and four functions. No new table, column, policy, role or permission key. No data is changed.
--   Setting finance.invoice_match: block_approval (OFF by default). OFF: the invoice-receipt match (I1) only warns. ON: approving an invoice is refused by the API
--   (422 approval_blocked) while its match says over_billed beyond the tolerance. The tolerance is the existing finance_hub.match_tolerance_pct of ui.features and the
--   Paid block stays finance_hub.block_payment; this migration does not touch ui.features.
--   Changed only through admin_set_invoice_match_rule (System Admin or a delegate of settings edit for all regions, a reason, If-Match, audit invoice_match_rule_update);
--   read by invoice_match_rule_state() (any signed-in user) and invoice_match_rule_cfg() (internal).

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('finance.invoice_match', '{"block_approval": false}'::jsonb,
        'Invoice match rule (3290): an over-billed invoice is refused at approval. Off by default. Changed only through admin_set_invoice_match_rule.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_invoice_match_rule ON settings;
DROP TRIGGER IF EXISTS b_settings_invoice_match_rule_update ON settings;
DROP TRIGGER IF EXISTS b_settings_invoice_match_rule_delete ON settings;
CREATE TRIGGER b_settings_invoice_match_rule BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'finance.invoice_match') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_invoice_match_rule_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'finance.invoice_match' OR NEW.key = 'finance.invoice_match') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_invoice_match_rule_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'finance.invoice_match') EXECUTE FUNCTION settings_guarded_keys();


CREATE OR REPLACE FUNCTION invoice_match_rule_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('block_approval', coalesce((SELECT (value ->> 'block_approval') = 'true' FROM public.settings WHERE key = 'finance.invoice_match'), false))
$$;

CREATE OR REPLACE FUNCTION invoice_match_rule_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'finance.invoice_match';
  RETURN public.invoice_match_rule_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('finance.invoice_match'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_invoice_match_rule(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb; bad text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN PERFORM public.wfe_err1('/', 'invalid', 'The invoice match rule settings must be an object.'); END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_body) key WHERE key NOT IN ('block_approval');
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  IF jsonb_typeof(p_body -> 'block_approval') IS DISTINCT FROM 'boolean' THEN PERFORM public.wfe_err1('/block_approval', 'invalid', 'block_approval is true or false.'); END IF;
  nxt := jsonb_build_object('block_approval', p_body -> 'block_approval');
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('finance.invoice_match', '{"block_approval": false}'::jsonb, 'Invoice match rule (3290). Changed only through admin_set_invoice_match_rule.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'finance.invoice_match' FOR UPDATE;
  cur := public.invoice_match_rule_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('finance.invoice_match') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the invoice match rule settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'finance.invoice_match';
  res := public.invoice_match_rule_state();
  PERFORM public.log_audit_write('invoice_match_rule_update', 'setting', 'finance.invoice_match', cur, public.invoice_match_rule_cfg(), btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION invoice_match_override_log(p_invoice uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.log_audit_write('invoice_match_override', 'invoice', p_invoice::text, NULL, jsonb_build_object('approved_over_billed', true), btrim(p_reason));
  RETURN jsonb_build_object('logged', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['invoice_match_rule_cfg()', 'invoice_match_rule_state()', 'admin_set_invoice_match_rule(jsonb,text,integer)', 'invoice_match_override_log(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION invoice_match_rule_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_invoice_match_rule(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION invoice_match_override_log(uuid, text) TO pmis_app;
    REVOKE ALL ON FUNCTION invoice_match_rule_cfg() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('invoice_match_rule_applied', 'finance', NULL,
        jsonb_build_object('setting', 'finance.invoice_match', 'read', 'invoice_match_rule_state', 'write', 'admin_set_invoice_match_rule', 'audit', jsonb_build_array('invoice_match_rule_update')),
        'Invoice match rule switch (migration 3290).');
