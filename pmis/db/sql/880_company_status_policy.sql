-- 0880 (Q294, owner choice): what happens to a Suspended or Blacklisted company on new purchase requests and orders.
--   'block' (the default, and what the system does today): the company is deactivated as an external party, so it is not offered on new orders and an order that
--           names it is refused (party_inactive).
--   'warn'  : the company stays selectable; the status warning of K2b is shown with its reason. Terminated, Inactive, Expired and Closed still deactivate.
-- Additive only: one single-row table, three functions, and the deactivation rule of catalog_on_approved() patched in place (anchored on its Q294 line; the migration
-- stops loudly when the anchor is missing). The table is read and written only through the functions (definer). Changing the choice is audited with a reason and
-- applies at once to the companies that already have one of the two statuses. No permission, role or grant change. The table is in data_reset_plan() as KEEP.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE company_status_policy (
  id           integer PRIMARY KEY CHECK (id = 1),
  status_block text NOT NULL DEFAULT 'block' CHECK (status_block IN ('warn', 'block')),
  version      integer NOT NULL DEFAULT 1,
  updated_by   uuid REFERENCES users (id),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
INSERT INTO company_status_policy (id, status_block) VALUES (1, 'block');

REVOKE ALL ON company_status_policy FROM PUBLIC;
GRANT SELECT, UPDATE ON company_status_policy TO pmis_definer;
GRANT SELECT, UPDATE ON external_parties TO pmis_definer;
GRANT SELECT ON register_records TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON company_status_policy FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON company_status_policy FROM pmis_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION company_status_blocks() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT p.status_block = 'block' FROM public.company_status_policy p WHERE p.id = 1), true)
$$;

CREATE OR REPLACE FUNCTION company_status_policy_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  RETURN (SELECT jsonb_build_object('status_block', p.status_block, 'version', p.version, 'updated_at', p.updated_at,
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL))
  FROM public.company_status_policy p WHERE p.id = 1);
END $$;

CREATE OR REPLACE FUNCTION admin_set_company_status_policy(p_mode text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.company_status_policy%ROWTYPE; n integer; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_mode IS NULL OR p_mode NOT IN ('warn', 'block') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status_block', 'invalid', 'warn or block.')));
  END IF;
  SELECT * INTO cur FROM public.company_status_policy WHERE id = 1 FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.company_status_policy SET status_block = p_mode, version = cur.version + 1, updated_by = public.app_actor(), updated_at = now() WHERE id = 1;
  -- the companies that have one of the two statuses now: their party follows the choice (the current approved version decides)
  UPDATE public.external_parties p SET is_active = (p_mode = 'warn')
  FROM public.register_records r
  WHERE r.entity_id = p.id AND r.is_current AND r.register_key = 'contractors' AND r.record_type = 'company' AND r.state = 'approved'
    AND lower(coalesce(r.data ->> 'company_status', 'active')) IN ('suspended', 'blacklisted') AND p.is_active IS DISTINCT FROM (p_mode = 'warn');
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public.log_audit_write('company_status_policy', 'company_status_policy', '1', jsonb_build_object('status_block', cur.status_block),
    jsonb_build_object('status_block', p_mode, 'companies_changed', n), btrim(p_reason));
  res := public.company_status_policy_json();
  RETURN res;
END $$;

-- The deactivation rule of an approved company (Q294, 0066), patched in place: Suspended and Blacklisted deactivate only under 'block'.
DO $$
DECLARE def text;
  old text := '''inactive'', ''terminated'', ''expired'', ''closed'', ''suspended'', ''blacklisted'');';
  new text := '''inactive'', ''terminated'', ''expired'', ''closed'')'
    || E'\n        AND (lower(coalesce(d ->> ''company_status'', ''active'')) NOT IN (''suspended'', ''blacklisted'') OR NOT public.company_status_blocks());';
BEGIN
  def := pg_get_functiondef('public.catalog_on_approved()'::regprocedure);
  IF position('company_status_blocks' IN def) = 0 THEN
    IF position(old IN def) = 0 THEN RAISE EXCEPTION 'catalog_on_approved(): the Q294 line was not found'; END IF;
    def := replace(def, old, new);
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['company_status_blocks()', 'company_status_policy_json()', 'admin_set_company_status_policy(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION company_status_policy_json(), admin_set_company_status_policy(text, text, integer) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): a setting with the master data (KEEP). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''company_status_policy''' IN def) = 0 THEN
    IF position('''register_links''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor register_links was not found'; END IF;
    def := replace(def, '''register_links''', '''register_links'', ''company_status_policy''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.company_status_policy TO pmis_reset_owner;
