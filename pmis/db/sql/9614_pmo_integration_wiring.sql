-- 9614_pmo_integration_wiring (PMO-15, 2026-12-11): the integration and consistency wiring of the PMO.
-- Mirror: db/sql/9614_pmo_integration_wiring.sql (kept byte-identical).
--
-- Additive only: two new tables, two new functions, no existing table, function, grant, permission or
-- setting is changed, and nothing is deleted. The PMO type is a setting owned by PMO-13; nothing here
-- reads, gates on, or hard-codes a type, and every feature stays available in every type.
--
--   1. pmo_connectors: the registry of the external connectors the PMO depends on (ERP, Dashboard
--      screens, Connect, mobile, OData/BI feed). One row per connector: its key, its source PR, its
--      state (pending while the source PR is open and unmerged, active once it is live, paused, down,
--      not_configured), its health (ok, degraded, down, unknown) and its current error state
--      (error_code, error_message, error_since). The seed below is the state verified live on
--      2026-12-11: every source PR is open and unmerged, so every connector starts pending/unknown
--      with error_code unmerged_dependency. A connector never reports ok until its source is merged
--      and its health is confirmed; the registry records the fact, it does not invent it.
--   2. pmo_wiring_checks: the journal of wiring verification runs. POST /pmo-integration/wiring/verify
--      writes one row per module and per cross-module link, so every verification has evidence that
--      can be read back; the journal is append-only from the API (no update door).
--   3. pmo_connectors_json(): the registry as JSON, for the admin page and the wiring status.
--   4. pmo_connector_update_state(p_key, p_state, p_health, p_error_code, p_error_message, p_reason):
--      the guarded write (admin.settings edit for all regions, reason, audited pmo_connector_update).
--      The state, health and error code are validated against their allowed sets; clearing an error
--      clears error_since, setting one stamps it. The API, not the database, decides when a connector
--      is down: this function only records the decision with its reason.
--
-- The wiring status itself (which PMO module is live, which cross-module link is verified, which error
-- state each module and connector is in) is computed by the API from this registry plus live probes
-- (to_regclass / to_regproc against the tables and functions of PMO-01..PMO-13, see the spec
-- docs/specs/pmo-15-integration-wiring.md): a link is verified only when both of its ends exist in
-- the database. On a database with none of the sibling PRs merged every link reports pending with
-- the missing probe as evidence; nothing is ever reported verified on a promise.
--
-- Migration-number note (renumbered 2026-12-12, see the spec §5): 9612 stays with PMO-02 #3863
-- (PMO-04 #3868 is 9647, PMO-10 #3866 is 9630, PMO-11 #3864 is 9628, PMO-12 #3867 is 9636, PMO-13 #3865
-- is 9629); 9613 stays with PMO-07 #3872 (PMO-06 #3873 is 9648); 9794 stays with PMO-05 #3869
-- (PMO-09 #3874 is 9649). 9614 is free on main (highest migration on main is 9611) and in every
-- sibling tree checked 2026-12-11, so this PR keeps 9614.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.pmo_connectors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  kind text NOT NULL,
  display_name_en text NOT NULL,
  display_name_ar text NOT NULL,
  source_pr integer,
  source_ref text,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'active', 'paused', 'down', 'not_configured')),
  health text NOT NULL DEFAULT 'unknown' CHECK (health IN ('ok', 'degraded', 'down', 'unknown')),
  error_code text CHECK (error_code IS NULL OR error_code IN ('unmerged_dependency', 'connector_down', 'missing_erp_contract', 'data_unavailable', 'not_configured')),
  error_message text,
  error_since timestamptz,
  last_seen_at timestamptz,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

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

ALTER TABLE public.pmo_connectors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_connectors FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_connectors FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_connectors FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.pmo_wiring_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_wiring_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_wiring_checks FOR SELECT USING (true);
-- pmo_wiring_checks is written directly by the API (verify inserts one row per module and link), so it carries
-- no backstop trigger; the INSERT policy lets the app append, and with no UPDATE/DELETE policy the journal stays
-- append-only for the app role. pmo_connectors keeps its trigger: it is written only through the definer door.
CREATE POLICY rls_insert ON public.pmo_wiring_checks FOR INSERT TO sham_app WITH CHECK (true);

-- The seed: verified live 2026-12-11. Every source PR is open and unmerged, so every connector is
-- pending with health unknown and error unmerged_dependency. States change only through the guarded
-- writer below, with a reason and an audit row.
INSERT INTO public.pmo_connectors (key, kind, display_name_en, display_name_ar, source_pr, source_ref, state, health, error_code, error_message, sort_order) VALUES
  ('erp', 'erp', 'ERP', 'نظام تخطيط الموارد', 3781, 'PR-A #3781 head 4995bbdd48a8; gaps #3854 head 1057c67fe0', 'pending', 'unknown', 'unmerged_dependency', 'ERP backend PR #3781 is open and unmerged; ERP data is not live yet.', 10),
  ('dashboard', 'erp_screens', 'Dashboard (ERP screens)', 'لوحة التحكم (شاشات النظام)', 3784, 'PR-B #3784 head 691d3cb5d619, mergeable false, needs rebase', 'pending', 'unknown', 'unmerged_dependency', 'ERP screens PR #3784 is open, unmerged and needs a rebase; the inbound binding shows data-unavailable until it lands.', 20),
  ('connect', 'connect', 'Connect', 'الاتصال', 3813, 'PRs #3812, #3813 (head c18f69d84b2e), #3814', 'pending', 'unknown', 'unmerged_dependency', 'Connect PRs #3812/#3813/#3814 are open and unmerged; Connect data is not live yet.', 30),
  ('mobile', 'mobile', 'Mobile', 'الجوال', 3856, 'PR #3856 (Mobile Connect, Capacitor conversion)', 'pending', 'unknown', 'unmerged_dependency', 'Mobile PR #3856 is open and unmerged; mobile data is not live yet.', 40),
  ('odata_bi', 'odata', 'OData / BI feed', 'تغذية البيانات', 3849, 'PR #3849 (9789, odata.datasets); BI feed #1751 over the Report Center', 'pending', 'unknown', 'unmerged_dependency', 'OData setting PR #3849 is open and unmerged; the BI feed is not live yet.', 50)
ON CONFLICT (key) DO NOTHING;

-- One integration engine (#3862): connector identity, config, secret and enablement live ONLY in
-- the integration_connectors registry; pmo_connectors is PMO wiring health/state for its
-- dependencies and never duplicates connector config or secrets. registry_kind links a PMO
-- dependency to its registry kind where one exists (erp); dashboard/connect/mobile/odata_bi are
-- PMO dependencies, not external connectors, so they carry no registry kind.
-- The wiring status as JSON, for the admin page and the wiring status.
CREATE OR REPLACE FUNCTION public.pmo_connectors_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'key', c.key, 'kind', c.kind, 'display_name_en', c.display_name_en, 'display_name_ar', c.display_name_ar,
    'source_pr', c.source_pr, 'source_ref', c.source_ref, 'state', c.state, 'health', c.health,
    'error_code', c.error_code, 'error_message', c.error_message, 'error_since', c.error_since,
    'last_seen_at', c.last_seen_at, 'sort_order', c.sort_order, 'updated_at', c.updated_at,
    'registry_kind', CASE WHEN c.key = 'erp' THEN 'erp' ELSE NULL END,
    'registry_owner', CASE WHEN c.key = 'erp' THEN 'integration' ELSE NULL END)
    ORDER BY c.sort_order), '[]'::jsonb)
  FROM public.pmo_connectors c
$$;

-- Guarded write: change one connector state (admin.settings edit for all regions, reason, audited
-- pmo_connector_update). Returns the updated row as JSON.
CREATE OR REPLACE FUNCTION public.pmo_connector_update_state(p_key text, p_state text, p_health text, p_error_code text, p_error_message text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.pmo_connectors%ROWTYPE; res jsonb;
BEGIN
  IF p_state NOT IN ('pending', 'active', 'paused', 'down', 'not_configured') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown connector state.'));
  END IF;
  IF p_health NOT IN ('ok', 'degraded', 'down', 'unknown') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown connector health.'));
  END IF;
  IF p_error_code IS NOT NULL AND p_error_code NOT IN ('unmerged_dependency', 'connector_down', 'missing_erp_contract', 'data_unavailable', 'not_configured') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown connector error code.'));
  END IF;
  IF p_state = 'active' AND p_health = 'ok' AND p_error_code IS NOT NULL THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'An active and healthy connector carries no error.'));
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('settings', true);
  SELECT * INTO cur FROM public.pmo_connectors WHERE key = p_key FOR UPDATE;
  IF cur.id IS NULL THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown connector.'));
  END IF;
  UPDATE public.pmo_connectors SET
    state = p_state,
    health = p_health,
    error_code = p_error_code,
    error_message = CASE WHEN p_error_code IS NULL THEN NULL ELSE btrim(coalesce(p_error_message, '')) END,
    error_since = CASE WHEN p_error_code IS NULL THEN NULL WHEN cur.error_code IS DISTINCT FROM p_error_code THEN now() ELSE cur.error_since END,
    last_seen_at = CASE WHEN p_state = 'active' AND p_health = 'ok' THEN now() ELSE last_seen_at END,
    updated_at = clock_timestamp()
  WHERE key = p_key;
  SELECT * INTO cur FROM public.pmo_connectors WHERE key = p_key;
  res := jsonb_build_object(
    'key', cur.key, 'kind', cur.kind, 'display_name_en', cur.display_name_en, 'display_name_ar', cur.display_name_ar,
    'source_pr', cur.source_pr, 'source_ref', cur.source_ref, 'state', cur.state, 'health', cur.health,
    'error_code', cur.error_code, 'error_message', cur.error_message, 'error_since', cur.error_since,
    'last_seen_at', cur.last_seen_at, 'sort_order', cur.sort_order, 'updated_at', cur.updated_at);
  PERFORM public.log_audit_write('pmo_connector_update', 'connector', p_key, NULL, res, btrim(p_reason));
  RETURN res;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_connectors, public.pmo_wiring_checks TO pmis_definer;
GRANT SELECT, UPDATE ON public.pmo_connectors TO pmis_reset_owner;
GRANT SELECT, DELETE ON public.pmo_wiring_checks TO pmis_reset_owner;
GRANT SELECT ON public.settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_connectors_json()', 'pmo_connector_update_state(text,text,text,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION public.pmo_connectors_json() TO pmis_app;
  GRANT EXECUTE ON FUNCTION public.pmo_connector_update_state(text, text, text, text, text, text) TO pmis_app;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The data reset (fix: the migration added the tables with no classification, so the plan errored and every
-- settings-data-reset test failed). The doc already states the decisions (docs/ops/data-reset.md): pmo_connectors is
-- configuration, KEEP; pmo_wiring_checks is deleted with the sites part. The journal has no site link and no
-- foreign key, so it goes last in the delete order.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text;
  marker text := '(''document_site_overrides'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_wiring_checks''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the document_site_overrides row was not found';
    END IF;
    def := replace(def, marker, marker
      || ' (''pmo_wiring_checks'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
  END IF;
  IF position('''pmo_connectors''' IN def) = 0 THEN
    IF position('''sla_rules''' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the sla_rules row was not found';
    END IF;
    def := replace(def, '''sla_rules''', '''sla_rules'', ''pmo_connectors''');
  END IF;
  EXECUTE def;
END $$;

DO $$
DECLARE r record; def text; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''pmo_wiring_checks''' IN def) > 0 THEN
      found := true;
    ELSIF position('''stored_object_meta''];' IN def) > 0 THEN
      def := replace(def, '''stored_object_meta''];', '''stored_object_meta'', ''pmo_wiring_checks''];');
      EXECUTE def;
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found';
  END IF;
END $$;
