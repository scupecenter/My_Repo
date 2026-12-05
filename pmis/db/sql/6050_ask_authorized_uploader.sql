-- 2773_ask_authorized_uploader: the fourth upload policy of the imports, ask an authorized uploader (owner request relayed 2026-12-04; spec
-- pmis/docs/plans/specs/upload-policy-settings.md). Additive. Stacked on 1410_valid_rows_only (the allowed list below is its list plus the new value).
-- Mirror: db/sql/2773_ask_authorized_uploader.sql (kept identical to prisma/migrations/2773_ask_authorized_uploader/migration.sql).
--
-- WHY. The owner asked for three upload choices: accept as is (accept_incomplete), enforce (default) and ask an authorized uploader. This migration only
-- lets the setting imports.upload_policy hold the value 'ask_authorized_uploader'. Who may read or set the policy, the reason, the If-Match and the audit
-- row are exactly those of 0492: no right, role, permission key, grant or table access changes. No new table.
-- The behaviour is in the API (master-import.service.ts): under this value an apply that would leave sites locked asks the applier to confirm; the sites
-- are then opened through the existing door site_workflow_locks_set (the unlock right of each region, a reason, a step-up, an audit row per site), so only
-- an authorized uploader can accept; anyone else gets 403 and is told to ask one. mi_apply_run is not touched.

UPDATE settings SET description = 'D49 part 3 (0492), m005 (1410) and 2773: what the Master import apply does with incomplete or invalid data: enforce, accept_incomplete, valid_rows_only or ask_authorized_uploader. Changed only through admin_set_imports_upload_policy.'
  WHERE key = 'imports.upload_policy';

-- The policy in force; a missing or unknown value reads as enforce.
CREATE OR REPLACE FUNCTION imports_upload_policy_cfg() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(s.value) = 'string' AND (s.value #>> '{}') IN ('enforce', 'accept_incomplete', 'valid_rows_only', 'ask_authorized_uploader') THEN s.value #>> '{}' END
                   FROM public.settings s WHERE s.key = 'imports.upload_policy'), 'enforce')
$$;

CREATE OR REPLACE FUNCTION imports_upload_policy_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'imports.upload_policy';
  RETURN jsonb_build_object('policy', public.imports_upload_policy_cfg(), 'default_policy', 'enforce', 'policies', jsonb_build_array('enforce', 'accept_incomplete', 'valid_rows_only', 'ask_authorized_uploader'),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('imports.upload_policy'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_imports_upload_policy(p_policy text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_policy IS NULL OR p_policy NOT IN ('enforce', 'accept_incomplete', 'valid_rows_only', 'ask_authorized_uploader') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/policy', 'invalid', 'The upload policy is enforce, accept_incomplete, valid_rows_only or ask_authorized_uploader.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('imports.upload_policy', '"enforce"'::jsonb, 'D49 part 3 (0492): the upload policy of the Master import apply.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'imports.upload_policy' FOR UPDATE;
  cur := public.imports_upload_policy_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur ->> 'policy' = p_policy THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The upload policy is already ' || p_policy || '.'));
  END IF;
  UPDATE public.settings SET value = to_jsonb(p_policy), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'imports.upload_policy';
  res := public.imports_upload_policy_json();
  PERFORM public.log_audit_write('imports_upload_policy_update', 'setting', 'imports.upload_policy',
    jsonb_build_object('policy', cur -> 'policy', 'updated_at', cur -> 'updated_at', 'updated_by', cur -> 'updated_by'),
    jsonb_build_object('policy', res -> 'policy', 'updated_at', res -> 'updated_at', 'updated_by', res -> 'updated_by'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['imports_upload_policy_cfg()', 'imports_upload_policy_json()', 'admin_set_imports_upload_policy(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION imports_upload_policy_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_imports_upload_policy(text, text, integer) TO pmis_app;
  END IF;
END $$;
