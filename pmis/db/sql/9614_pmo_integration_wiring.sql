-- 9614_pmo_integration_wiring (PMO-15): integration wiring and the connector registry.
-- Mirror: db/sql/9614_pmo_integration_wiring.sql (kept byte-identical).
-- pmo_connectors is the registry of the five external connectors the PMO depends on. Its
-- catalogue is never a static claim about a pull request: every connector carries a live
-- probe (a table or function that must exist in this database), and pmo_connectors_json()
-- derives the effective state from that probe on every read. A capability that is not in
-- this database reports pending/unmerged_dependency; once it lands, the same read reports
-- active/ok with no code change, so the wiring gap count can reach zero. The dashboard
-- (ERP screens) capability is web-only with no database object, so its probe is manual:
-- its stored state is set by a settings admin through the audited writer when the screens
-- land. An admin-set state (updated_by set) is respected once the probe is present; while
-- the capability is absent from this database the effective state stays pending whatever
-- was stored, so the catalogue can never claim a capability the database does not have.
-- Connector state changes only through pmo_connector_update_state (admin.settings edit for
-- all regions, reason, one audit row pmo_connector_update). The only other table owned
-- here is the append-only wiring-check journal. PMO type is owned by PMO-13; nothing here
-- reads or writes it.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.pmo_connectors (
  key text PRIMARY KEY CHECK (char_length(key) BETWEEN 1 AND 64),
  kind text NOT NULL,
  display_name_en text NOT NULL,
  display_name_ar text NOT NULL,
  source_pr integer,
  source_ref text,
  probe_kind text NOT NULL CHECK (probe_kind IN ('table', 'function', 'manual')),
  probe_name text,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'active', 'paused', 'down', 'not_configured')),
  health text NOT NULL DEFAULT 'unknown' CHECK (health IN ('ok', 'degraded', 'down', 'unknown')),
  error_code text CHECK (error_code IS NULL OR error_code IN ('unmerged_dependency', 'connector_down', 'missing_erp_contract', 'data_unavailable', 'not_configured')),
  error_message text,
  error_since timestamptz,
  last_seen_at timestamptz,
  sort_order integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  CHECK ((probe_kind = 'manual') = (probe_name IS NULL))
);
ALTER TABLE public.pmo_connectors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_connectors FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_connectors FOR SELECT USING (true);
CREATE POLICY rls_insert ON public.pmo_connectors FOR INSERT TO pmis_definer WITH CHECK (true);
CREATE POLICY rls_update ON public.pmo_connectors FOR UPDATE TO pmis_definer USING (true) WITH CHECK (true);
CREATE POLICY rls_delete ON public.pmo_connectors FOR DELETE TO pmis_definer USING (true);

CREATE TABLE public.pmo_wiring_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checked_at timestamptz NOT NULL DEFAULT now(),
  checked_by text,
  kind text NOT NULL CHECK (kind IN ('module', 'link')),
  item_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('verified', 'pending', 'missing', 'error')),
  detail text,
  evidence text
);
ALTER TABLE public.pmo_wiring_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_wiring_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_wiring_checks FOR SELECT USING (true);
CREATE POLICY rls_insert ON public.pmo_wiring_checks FOR INSERT TO sham_app WITH CHECK (true);

-- The five registry rows. Seeding is idempotent and also runs on read/write, so a data
-- reset that deletes the registry restores the catalogue instead of emptying it. The
-- seeded state is only the starting point: the effective state is probe-derived (below)
-- until an admin sets one explicitly.
CREATE OR REPLACE FUNCTION public.pmo_connectors_seed() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.pmo_connectors
    (key, kind, display_name_en, display_name_ar, source_pr, source_ref, probe_kind, probe_name,
     state, health, error_code, error_message, error_since, sort_order)
  VALUES
    ('erp', 'erp', 'ERP', 'نظام تخطيط الموارد', 3862, 'integration_links (#3862)',
     'function', 'integration_links_json()', 'pending', 'unknown', 'unmerged_dependency',
     'The ERP integration capability is not present in this database yet.', now(), 10),
    ('dashboard', 'erp_screens', 'Dashboard (ERP screens)', 'لوحة التحكم (شاشات النظام)', 3784,
     'ERP screens (#3784), web-only; state set by a settings admin', 'manual', NULL,
     'pending', 'unknown', 'unmerged_dependency',
     'The ERP screens are not confirmed present yet; a settings admin confirms them here.', now(), 20),
    ('connect', 'connect', 'Connect', 'الاتصال', 3813, 'Connect (#3812, #3813, #3814)',
     'function', 'channels_features()', 'pending', 'unknown', 'unmerged_dependency',
     'The Connect capability is not present in this database yet.', now(), 30),
    ('mobile', 'mobile', 'Mobile', 'الجوال', 3856, 'Mobile (#3856); connect-mobile devices/push/sync',
     'function', 'mobile_features()', 'pending', 'unknown', 'unmerged_dependency',
     'The mobile capability is not present in this database yet.', now(), 40),
    ('odata_bi', 'odata', 'OData / BI feed', 'تغذية البيانات', 3849, 'OData/BI feed (#3849)',
     'function', 'bi_odata_state()', 'pending', 'unknown', 'unmerged_dependency',
     'The OData/BI feed capability is not present in this database yet.', now(), 50)
  ON CONFLICT (key) DO NOTHING;
END $$;

-- One connector as the API returns it: the stored row with its effective state derived
-- from the live probe. updated_at is the stored row timestamp and is never null.
CREATE OR REPLACE FUNCTION public.pmo_connector_effective(c public.pmo_connectors) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  probe_present boolean;
  eff_state text := c.state;
  eff_health text := c.health;
  eff_error text := c.error_code;
  eff_message text := c.error_message;
  eff_since timestamptz := c.error_since;
  eff_seen timestamptz := c.last_seen_at;
  erp_links jsonb;
BEGIN
  probe_present := CASE c.probe_kind
    WHEN 'table' THEN to_regclass('public.' || c.probe_name) IS NOT NULL
    WHEN 'function' THEN to_regprocedure('public.' || c.probe_name) IS NOT NULL
    ELSE false
  END;
  -- A manual probe has no derivation. An absent capability stays pending whatever was
  -- stored; a present one follows the admin-set state, or the derivation when unset.
  IF c.probe_kind <> 'manual' AND (NOT probe_present OR c.updated_by IS NULL) THEN
    IF NOT probe_present THEN
      eff_state := 'pending'; eff_health := 'unknown'; eff_error := 'unmerged_dependency';
      eff_message := 'The ' || c.display_name_en || ' capability is not present in this database yet.';
      eff_since := coalesce(c.error_since, c.updated_at);
    ELSIF c.key = 'erp' THEN
      EXECUTE 'SELECT public.integration_links_json()' INTO erp_links;
      IF erp_links IS NOT NULL AND jsonb_typeof(erp_links) = 'array' AND jsonb_array_length(erp_links) > 0 THEN
        eff_state := 'active'; eff_health := 'ok'; eff_error := NULL; eff_message := NULL;
        eff_since := NULL; eff_seen := now();
      ELSE
        eff_state := 'not_configured'; eff_health := 'unknown'; eff_error := 'not_configured';
        eff_message := 'ERP integration is present but no integration link is configured.';
        eff_since := coalesce(c.error_since, c.updated_at);
      END IF;
    ELSE
      eff_state := 'active'; eff_health := 'ok'; eff_error := NULL; eff_message := NULL;
      eff_since := NULL; eff_seen := now();
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'key', c.key, 'kind', c.kind,
    'display_name_en', c.display_name_en, 'display_name_ar', c.display_name_ar,
    'source_pr', c.source_pr, 'source_ref', c.source_ref,
    'state', eff_state, 'health', eff_health,
    'error_code', eff_error, 'error_message', eff_message,
    'error_since', eff_since, 'last_seen_at', eff_seen,
    'sort_order', c.sort_order, 'updated_at', c.updated_at,
    'probe_present', probe_present);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_connectors_json() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  PERFORM public.pmo_connectors_seed();
  SELECT coalesce(jsonb_agg(public.pmo_connector_effective(c) ORDER BY c.sort_order), '[]'::jsonb)
    INTO result FROM public.pmo_connectors c;
  RETURN result;
END $$;

-- The guarded, audited writer: admin.settings edit for all regions (System Admin or an
-- all-regions delegate), a reason, validated state/health/error sets, one audit row.
CREATE OR REPLACE FUNCTION public.pmo_connector_update_state(
  p_key text, p_state text, p_health text, p_error_code text, p_error_message text, p_reason text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cur public.pmo_connectors%ROWTYPE;
  before jsonb;
  after jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (coalesce(public.app_actor_is_admin('admin.settings', 'edit'), false)
          AND (public.app_actor_is_system_admin() OR public.app_actor_region_filter('admin.settings', 'edit') IS NULL)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'Only a System Admin or an all-regions delegate of admin.settings changes a connector state.'));
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 OR char_length(p_reason) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/reason', 'required', 'A reason of 3 to 500 characters is required.'))));
  END IF;
  IF p_state NOT IN ('pending', 'active', 'paused', 'down', 'not_configured') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/state', 'invalid', 'Unknown connector state.'))));
  END IF;
  IF p_health NOT IN ('ok', 'degraded', 'down', 'unknown') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/health', 'invalid', 'Unknown connector health.'))));
  END IF;
  IF p_error_code IS NOT NULL AND p_error_code NOT IN
      ('unmerged_dependency', 'connector_down', 'missing_erp_contract', 'data_unavailable', 'not_configured') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/error_code', 'invalid', 'Unknown connector error code.'))));
  END IF;
  IF p_state = 'active' AND p_health = 'ok' AND p_error_code IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/error_code', 'invalid', 'An active and healthy connector carries no error.'))));
  END IF;
  IF p_error_code IS NOT NULL AND (p_error_message IS NULL OR btrim(p_error_message) = '') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/error_message', 'required', 'An error message is required with an error code.'))));
  END IF;
  PERFORM public.pmo_connectors_seed();
  SELECT * INTO cur FROM public.pmo_connectors WHERE key = p_key FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown connector.'));
  END IF;
  before := public.pmo_connector_effective(cur);
  UPDATE public.pmo_connectors SET
    state = p_state,
    health = p_health,
    error_code = p_error_code,
    error_message = CASE WHEN p_error_code IS NULL THEN NULL ELSE btrim(p_error_message) END,
    error_since = CASE
      WHEN p_error_code IS NULL THEN NULL
      WHEN p_error_code IS DISTINCT FROM cur.error_code THEN now()
      ELSE coalesce(cur.error_since, now()) END,
    last_seen_at = CASE WHEN p_state = 'active' THEN now() ELSE cur.last_seen_at END,
    updated_at = now(),
    updated_by = public.app_actor()::text
  WHERE key = p_key
  RETURNING * INTO cur;
  after := public.pmo_connector_effective(cur);
  PERFORM public.log_audit_write('pmo_connector_update', 'pmo_connector', p_key, before, after, btrim(p_reason));
  RETURN after;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_connectors TO pmis_definer;
GRANT SELECT, DELETE ON public.pmo_connectors TO pmis_reset_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_wiring_checks TO pmis_definer;
GRANT SELECT, DELETE ON public.pmo_wiring_checks TO pmis_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_connectors_seed()', 'pmo_connector_effective(public.pmo_connectors)',
      'pmo_connectors_json()', 'pmo_connector_update_state(text,text,text,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['pmo_connectors_json()', 'pmo_connector_update_state(text,text,text,text,text,text)'] LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
  END LOOP;
END $$;

-- Data reset: the registry and the wiring journal are deleted with the sites part; the
-- registry reseeds itself on the next read or write (pmo_connectors_seed).
DO $$
DECLARE def text; t text;
  marker text := '(''document_site_overrides'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  FOREACH t IN ARRAY ARRAY['pmo_connectors', 'pmo_wiring_checks'] LOOP
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: anchor not found'; END IF;
      def := replace(def, marker, marker || ' (''' || t || ''', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    END IF;
  END LOOP;
  EXECUTE def;
END $$;
DO $$
DECLARE r record; def text; found boolean := false; t text;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    FOREACH t IN ARRAY ARRAY['pmo_connectors', 'pmo_wiring_checks'] LOOP
      IF position('''' || t || '''' IN def) = 0 THEN
        -- Append at the end of the delete-order array, wherever earlier
        -- migrations (9613 finance, import batches) left its tail.
        IF position('''pmo_ledger_matches''];' IN def) > 0 THEN
          def := replace(def, '''pmo_ledger_matches''];', '''pmo_ledger_matches'', ''' || t || '''];');
        ELSIF position('''import_batch_rows''];' IN def) > 0 THEN
          def := replace(def, '''import_batch_rows''];', '''import_batch_rows'', ''' || t || '''];');
        ELSIF position('''stored_object_meta''];' IN def) > 0 THEN
          def := replace(def, '''stored_object_meta''];', '''stored_object_meta'', ''' || t || '''];');
        ELSE
          RAISE EXCEPTION 'data_reset_core: delete-order anchor not found';
        END IF;
      END IF;
    END LOOP;
    EXECUTE def;
    found := true;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: delete-order anchor not found'; END IF;
END $$;
