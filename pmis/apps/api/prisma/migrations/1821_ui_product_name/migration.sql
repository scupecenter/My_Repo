-- 1821_ui_product_name: the product name as a setting (owner decision 2026-12-02, contract 0.15.1821). Mirror: db/sql/1821_ui_product_name.sql
-- (kept byte-identical).
--
-- The neutral product name (default PMIS) replaces the hardcoded name in user-visible text. It is a general setting (owner rule: settings live in
-- Administration > Settings): the guarded key ui.product_name. The plain reader ui_product_name() has no actor check so the public calendar feeds
-- (token links, no session) can name the calendar; the view ui_product_name_json() needs a signed-in actor like the other settings views; writes go
-- only through admin_set_ui_product_name: System Admin or a delegate of admin.settings edit for all regions, a reason, If-Match (the version), a
-- closed body with field errors (unknown_key, invalid), one audit row with before and after.
--
-- Every new function is SECURITY DEFINER with search_path = pg_catalog, public, pg_temp, owned by pmis_definer, PUBLIC revoked; pmis_app executes the
-- readers and the door only. No table is added.

SELECT set_config('app.region_ids', '*', true);

-- The seed default when nothing was saved.
CREATE OR REPLACE FUNCTION ui_product_name_seed() RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT 'PMIS'::text
$$;

-- The plain name for server-side rendering (calendar feeds, mails, generated files). No actor check: the public feed links carry no session.
CREATE OR REPLACE FUNCTION ui_product_name() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text;
BEGIN
  SELECT nullif(btrim(value ->> 'product_name'), '') INTO v FROM public.settings WHERE key = 'ui.product_name';
  RETURN coalesce(v, public.ui_product_name_seed());
END $$;

-- GET /settings/product-name: {product_name, version, updated_at?, updated_by?}
CREATE OR REPLACE FUNCTION ui_product_name_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'product name: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'ui.product_name';
  RETURN jsonb_build_object('product_name', public.ui_product_name(), 'version', coalesce((s.value ->> 'version')::integer, 0))
    || CASE WHEN s.key IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_at', s.updated_at) END
    || CASE WHEN s.updated_by IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_by', public.wfe_user_ref(s.updated_by)) END;
END $$;

-- PUT /settings/product-name. p_body = {product_name} (closed); the reason apart; p_version = If-Match (NULL = *).
CREATE OR REPLACE FUNCTION admin_set_ui_product_name(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; k text; n text; iv integer; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('ui.product_name', jsonb_build_object('product_name', public.ui_product_name_seed(), 'version', 0),
          'The product name in user-visible text (migration 1821).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'ui.product_name' FOR UPDATE;
  cur := public.ui_product_name_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with product_name.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k <> 'product_name' THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  n := btrim(coalesce(p_body ->> 'product_name', ''));
  IF n = '' OR char_length(n) > 60 OR n !~ '^[A-Za-z0-9][A-Za-z0-9 .&()-]*$' THEN
    errs := errs || public.reg_err_item('/product_name', 'invalid', 'One to 60 characters: letters, digits, spaces and . & ( ) -.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  SELECT coalesce((value ->> 'version')::integer, 0) INTO iv FROM public.settings WHERE key = 'ui.product_name';
  UPDATE public.settings SET value = jsonb_build_object('product_name', n, 'version', iv + 1), updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'ui.product_name';
  res := public.ui_product_name_json();
  PERFORM public.log_audit_write('ui_product_name_update', 'setting', 'ui.product_name', cur -> 'product_name', res -> 'product_name', btrim(p_reason));
  RETURN res;
END $$;

-- the key changes only through its audited door (as the other guarded settings, 0072 and 0145); an UPDATE is guarded on the old and the new key
CREATE TRIGGER b_settings_upname_insert BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_upname_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.product_name' OR NEW.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_upname_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ui_product_name_applied', 'workflow', NULL,
        jsonb_build_object('product_name', 'ui.product_name with admin_set_ui_product_name; plain reader for feeds and generated files'),
        'The product name as a setting (migration 1821, contract 0.15.1821).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_product_name_seed()', 'ui_product_name()', 'ui_product_name_json()', 'admin_set_ui_product_name(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['ui_product_name()', 'ui_product_name_json()', 'admin_set_ui_product_name(jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
