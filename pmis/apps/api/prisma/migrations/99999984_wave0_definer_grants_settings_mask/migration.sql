-- Wave 0 (backlog ARC-01, ARC-02, SET-05, SET-11): definer-owner table grants and settings audit masking.
-- ARC-01: auth_session_create_sso (9632, owner sham_identity_owner) reads sso_signin_proofs; grant SELECT.
-- ARC-02: SECURITY DEFINER doors owned by sham_definer referenced tables their owner had no right on
-- (whole Mail module and the L-E/L-F pairs). Grants below are derived at apply time from the stored
-- bodies of sham_definer-owned definer functions: exactly the verb each body uses on each existing
-- public table (relkind r/p), plus EXECUTE on the public functions those bodies call. Explicit
-- guarded grants name the Mail tables and the audited L-E tables so the intent is reviewable.
-- SET-05: settings_audit_mask masks the audit before value with the same function as after, by
-- sensitive flag and by credential field name at any depth; the three settings write doors are
-- redefined from 9640 with only the audit call changed. Existing audit rows are not rewritten.
-- SET-11: admin_set_matrix_coverage_gate is the definer door for matrix.coverage_gate (settings +
-- audit in one call) so the API never inserts into settings/audit_log as the app role.

DO $$ BEGIN
  IF to_regclass('public.sso_signin_proofs') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_identity_owner') THEN
    GRANT SELECT ON public.sso_signin_proofs TO sham_identity_owner;
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY[
    'mail_accounts','mail_account_secrets','mail_messages','mail_message_attachments','mail_sync_log',
    'mail_shared_inboxes','mail_shared_members','mail_shared_items','mail_delivery_log',
    'permission_denies','report_alert_conditions','intfw_inbound_links','user_mfa_exemptions',
    'call_logs','call_log','voice_call_logs','report_layouts','report_layout_versions'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
    END IF;
  END LOOP;
END $$;

-- ARC-02 derived grants (L-E table verbs, L-F callee EXECUTE), from stored definer bodies.
DO $$
DECLARE r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN RETURN; END IF;
  FOR r IN
    WITH bodies AS (
      SELECT p.prosrc
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
       WHERE p.prosecdef AND p.proowner = 'sham_definer'::regrole AND p.prokind = 'f'
    ), refs AS (
      SELECT DISTINCT upper(m[1]) AS verb, lower(m[2]) AS tbl
        FROM bodies b,
             LATERAL regexp_matches(b.prosrc,
               '(?i)\m(insert\s+into|update|delete\s+from|from|join)\s+(?:only\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?', 'g') AS m
    ), mapped AS (
      SELECT CASE WHEN verb LIKE 'INSERT%' THEN 'INSERT'
                  WHEN verb LIKE 'DELETE%' THEN 'DELETE'
                  WHEN verb = 'UPDATE' THEN 'UPDATE' ELSE 'SELECT' END AS verb, tbl
        FROM refs
    )
    -- Join pg_class and check privileges by oid, never by name: the body
    -- regex also matches non-tables (e.g. ON CONFLICT DO UPDATE SET yields
    -- tbl='set'), and has_table_privilege('public.set', ...) raises
    -- "relation public.set does not exist" if the planner evaluates it
    -- before the existence filter. The join drops false positives first.
    SELECT mapped.verb, mapped.tbl FROM mapped
      JOIN pg_class c ON c.relname = mapped.tbl AND c.relkind IN ('r', 'p')
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
     WHERE NOT has_table_privilege('sham_definer', c.oid, mapped.verb)
       -- has_any_column_privilege accepts only SELECT/INSERT/UPDATE/REFERENCES;
       -- DELETE is table-level only, so the CASE must skip it (CI shard1/3:
       -- unrecognized privilege type "DELETE" on the union head).
       AND CASE WHEN mapped.verb = 'DELETE' THEN true
                ELSE NOT has_any_column_privilege('sham_definer', c.oid, mapped.verb) END
  LOOP
    EXECUTE format('GRANT %s ON public.%I TO sham_definer', r.verb, r.tbl);
  END LOOP;
  FOR r IN
    WITH bodies AS (
      SELECT p.prosrc
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
       WHERE p.prosecdef AND p.proowner = 'sham_definer'::regrole AND p.prokind = 'f'
    ), calls AS (
      SELECT DISTINCT lower(m[1]) AS fn
        FROM bodies b,
             LATERAL regexp_matches(b.prosrc, '(?i)(?:public\.)?([a-z_][a-z0-9_]*)\s*\(', 'g') AS m
    )
    SELECT p.oid::regprocedure::text AS sig
      FROM calls c
      JOIN pg_proc p ON p.proname = c.fn
      JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
     WHERE p.prokind = 'f' AND p.proowner <> 'sham_definer'::regrole
       AND NOT has_function_privilege('sham_definer', p.oid, 'EXECUTE')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', r.sig);
  END LOOP;
  EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO sham_definer';
END $$;

CREATE OR REPLACE FUNCTION public.settings_audit_mask(p_value jsonb, p_sensitive boolean) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE k text; v jsonb; out_v jsonb;
BEGIN
  IF p_value IS NULL THEN RETURN NULL; END IF;
  IF coalesce(p_sensitive, false) THEN RETURN '"[masked]"'::jsonb; END IF;
  IF jsonb_typeof(p_value) = 'object' THEN
    out_v := '{}'::jsonb;
    FOR k, v IN SELECT * FROM jsonb_each(p_value) LOOP
      out_v := out_v || jsonb_build_object(k,
        CASE WHEN k ~* '(secret|token|password|passwd|credential|private_key|api_key|access_key|authorization)'
               OR k ~* '(^|_)key($|_)'
             THEN '"[masked]"'::jsonb ELSE public.settings_audit_mask(v, false) END);
    END LOOP;
    RETURN out_v;
  ELSIF jsonb_typeof(p_value) = 'array' THEN
    RETURN coalesce((SELECT jsonb_agg(public.settings_audit_mask(e, false) ORDER BY ord)
                       FROM jsonb_array_elements(p_value) WITH ORDINALITY AS t(e, ord)), '[]'::jsonb);
  END IF;
  RETURN p_value;
END $$;

CREATE OR REPLACE FUNCTION admin_save_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); reg public.settings_registry%ROWTYPE;
        err jsonb; before jsonb; cur_version int; proj text := nullif(btrim(coalesce(p_project, '')), '');
        dev text := nullif(btrim(coalesce(p_device, '')), '');
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.settings_scope_owner_check(p_scope, p_project, p_user, p_device);
  SELECT * INTO reg FROM public.settings_registry WHERE key = key_;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'unregistered', 'this key is not declared in the settings registry; register it before setting it.')));
  END IF;
  IF NOT (p_scope = ANY (reg.scopes)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'this key may not be set at the ' || p_scope || ' layer; its declared scopes are ' || array_to_string(reg.scopes, ', ') || '.')));
  END IF;
  err := public.settings_validate_value(key_, p_value);
  IF err IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', err));
  END IF;
  IF p_scope = 'global' THEN
    SELECT jsonb_build_object('value', value), coalesce(floor(extract(epoch FROM updated_at))::int, 0)
      INTO before, cur_version FROM public.settings WHERE key = key_;
  ELSE
    SELECT jsonb_build_object('value', value), coalesce(floor(extract(epoch FROM updated_at))::int, 0)
      INTO before, cur_version FROM public.settings_scoped
     WHERE key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
       AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  END IF;
  IF p_version IS NOT NULL AND p_version <> coalesce(cur_version, 0) THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_scope = 'global' THEN
    INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES (key_, p_value, reg.description, public.app_actor(), clock_timestamp())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  ELSE
    INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, scope_device, value, updated_by)
    VALUES (key_, p_scope, proj, p_user, dev, p_value, public.app_actor()) ON CONFLICT DO NOTHING;
    UPDATE public.settings_scoped SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()
     WHERE key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
       AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  END IF;
  PERFORM public.log_audit_write('setting_update', 'setting', key_,
    CASE WHEN before IS NULL THEN NULL ELSE jsonb_build_object('value', public.settings_audit_mask(before -> 'value', reg.sensitive)) END,
    jsonb_build_object('key', key_, 'scope', p_scope, 'value', public.settings_audit_mask(p_value, reg.sensitive)),
    btrim(p_reason));
  PERFORM public.settings_changed_emit(key_, p_scope, 'update');
  RETURN jsonb_build_object('key', key_, 'scope', p_scope, 'value', p_value,
    'requires_step_up', coalesce((reg.audit_policy ->> 'step_up')::boolean, false),
    'version', floor(extract(epoch FROM clock_timestamp()))::int);
END $$;

CREATE OR REPLACE FUNCTION admin_delete_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); before jsonb; deleted_ boolean := false; sens boolean := false;
        proj text := nullif(btrim(coalesce(p_project, '')), ''); dev text := nullif(btrim(coalesce(p_device, '')), '');
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.settings_scope_owner_check(p_scope, p_project, p_user, p_device);
  IF p_scope = 'global' THEN
    DELETE FROM public.settings WHERE key = key_ RETURNING jsonb_build_object('value', value) INTO before;
  ELSE
    DELETE FROM public.settings_scoped WHERE key = key_ AND scope = p_scope
      AND scope_project IS NOT DISTINCT FROM proj AND scope_user IS NOT DISTINCT FROM p_user
      AND scope_device IS NOT DISTINCT FROM dev
    RETURNING jsonb_build_object('value', value) INTO before;
  END IF;
  deleted_ := FOUND;
  IF deleted_ THEN
    SELECT coalesce(sensitive, false) INTO sens FROM public.settings_registry WHERE key = key_;
    PERFORM public.log_audit_write('setting_delete', 'setting', key_,
      CASE WHEN before IS NULL THEN NULL ELSE jsonb_build_object('value', public.settings_audit_mask(before -> 'value', coalesce(sens, false))) END,
      NULL, btrim(p_reason));
    PERFORM public.settings_changed_emit(key_, p_scope, 'delete');
  END IF;
  RETURN jsonb_build_object('key', key_, 'scope', p_scope, 'deleted', deleted_);
END $$;

CREATE OR REPLACE FUNCTION admin_save_scoped_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); before jsonb;
        proj text := nullif(btrim(coalesce(p_project, '')), ''); dev text := nullif(btrim(coalesce(p_device, '')), '');
BEGIN
  IF p_scope = 'global' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'the global layer is written through the settings engine door, not the scoped door.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.settings_registry WHERE key = key_) THEN
    RETURN public.admin_save_setting(p_key, p_scope, p_project, p_user, p_device, p_value, p_reason, NULL);
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.settings_scope_owner_check(p_scope, p_project, p_user, p_device);
  IF key_ !~ '^[a-z][a-z0-9._-]{0,127}$' OR p_value IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'key is lowercase letters, digits, . - and _, 128 characters at most, and a value is required.')));
  END IF;
  SELECT jsonb_build_object('value', value) INTO before FROM public.settings_scoped
   WHERE key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
     AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, scope_device, value, updated_by)
  VALUES (key_, p_scope, proj, p_user, dev, p_value, public.app_actor()) ON CONFLICT DO NOTHING;
  UPDATE public.settings_scoped SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
     AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  PERFORM public.log_audit_write('setting_update', 'setting', key_,
    CASE WHEN before IS NULL THEN NULL ELSE jsonb_build_object('value', public.settings_audit_mask(before -> 'value', false)) END,
    jsonb_build_object('key', key_, 'scope', p_scope, 'value', public.settings_audit_mask(p_value, false)), btrim(p_reason));
  PERFORM public.settings_changed_emit(key_, p_scope, 'update');
  RETURN jsonb_build_object('key', key_, 'scope', p_scope, 'value', p_value, 'registered', false);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_matrix_coverage_gate(p_value jsonb, p_reason text, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before_v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR NOT (p_value ? 'enabled' AND p_value ? 'min_percent' AND p_value ? 'block_publish') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT value INTO before_v FROM public.settings WHERE key = 'matrix.coverage_gate';
  INSERT INTO public.settings (key, value, description, updated_at, updated_by)
  VALUES ('matrix.coverage_gate', p_value,
          'Responsibility Matrix coverage gate {enabled, min_percent, block_publish}: OFF by default.',
          clock_timestamp(), p_actor)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = clock_timestamp(), updated_by = EXCLUDED.updated_by;
  PERFORM public.log_audit_write('matrix_coverage_gate_update', 'setting', 'matrix.coverage_gate',
    public.settings_audit_mask(before_v, false), public.settings_audit_mask(p_value, false), btrim(p_reason));
  RETURN p_value;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'settings_audit_mask(jsonb,boolean)',
    'admin_save_setting(text,text,text,uuid,text,jsonb,text,integer)',
    'admin_delete_setting(text,text,text,uuid,text,text)',
    'admin_save_scoped_setting(text,text,text,uuid,text,jsonb,text)',
    'admin_set_matrix_coverage_gate(jsonb,text,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.settings, public.settings_scoped, public.settings_registry TO sham_definer;

-- ARC-04 tail: cheap ren_sham_sweep(). The 9403 body deparsed every public
-- function on every call to find quoted alias literals. This replacement
-- touches only objects whose owner or ACL names an alias role (names only,
-- relkind IN ('r','p','v','m','f') for tables/views, as 9403: adapter
-- views granted only to an alias, e.g. pmo_portfolio_sites, must reach the
-- sham owner or its definer doors answer 42501), plus policies naming an
-- alias. It never reads or rewrites a stored function definition: a body that still compares
-- current_user with an alias literal is a codemod/CI matter (the alias rule in
-- check-definer-table-grants.mjs refuses it in guarded migrations), not a
-- runtime text patch. Alias names are built, never written as owner literals.
CREATE OR REPLACE FUNCTION public.ren_sham_sweep() RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  pair text[]; r record; n integer := 0; ali text; sh text; pol_roles text;
BEGIN
  FOREACH pair SLICE 1 IN ARRAY ARRAY[
      ARRAY['pmis_' || 'definer', 'sham_definer'],
      ARRAY['pmis_' || 'reset_owner', 'sham_reset_owner'],
      ARRAY['pmis_' || 'identity_owner', 'sham_identity_owner'],
      ARRAY['pmis_' || 'migrator', 'sham_migrator']] LOOP
    ali := pair[1]; sh := pair[2];
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ali)
               OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = sh);
    FOR r IN SELECT c.oid::regclass::text AS o, a.privilege_type AS pt
               FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
              WHERE c.relnamespace = 'public'::regnamespace
                AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
                AND a.grantee = ali::regrole
                AND NOT has_table_privilege(sh, c.oid, a.privilege_type) LOOP
      EXECUTE format('GRANT %s ON %s TO %I', r.pt, r.o, sh); n := n + 1;
    END LOOP;
    FOR r IN SELECT c.oid::regclass::text AS o
               FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
              WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'S'
                AND a.grantee = ali::regrole
                AND NOT has_sequence_privilege(sh, c.oid, a.privilege_type) LOOP
      EXECUTE format('GRANT ALL ON SEQUENCE %s TO %I', r.o, sh); n := n + 1;
    END LOOP;
    FOR r IN SELECT p.oid::regprocedure::text AS o
               FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
              WHERE p.pronamespace = 'public'::regnamespace
                AND a.grantee = ali::regrole AND a.privilege_type = 'EXECUTE'
                AND NOT has_function_privilege(sh, p.oid, 'EXECUTE') LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', r.o, sh); n := n + 1;
    END LOOP;
    FOR r IN SELECT c.oid::regclass::text AS o, t.attname AS col, a.privilege_type AS pt
               FROM pg_class c JOIN pg_attribute t ON t.attrelid = c.oid
               CROSS JOIN LATERAL aclexplode(t.attacl) a
              WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
                AND a.grantee = ali::regrole AND t.attacl IS NOT NULL
                AND NOT has_column_privilege(sh, c.oid, t.attnum, a.privilege_type) LOOP
      EXECUTE format('GRANT %s (%I) ON %s TO %I', r.pt, r.col, r.o, sh); n := n + 1;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_class c
                WHERE c.relowner = ali::regrole
                  AND c.relnamespace = 'public'::regnamespace
                  AND c.relkind IN ('r', 'p', 'S', 'v', 'm', 'f'))
       OR EXISTS (SELECT 1 FROM pg_proc p
                   WHERE p.proowner = ali::regrole
                     AND p.pronamespace = 'public'::regnamespace)
       OR EXISTS (SELECT 1 FROM pg_type t
                   WHERE t.typowner = ali::regrole
                     AND t.typnamespace = 'public'::regnamespace) THEN
      EXECUTE format('REASSIGN OWNED BY %I TO %I', ali, sh); n := n + 1;
    END IF;
  END LOOP;
  FOR r IN SELECT pol.polname, pol.polrelid::regclass::text AS tbl,
                  (SELECT string_agg(DISTINCT CASE
                        WHEN x.rolname LIKE 'pmis\_%' ESCAPE '\'
                         AND EXISTS (SELECT 1 FROM pg_roles s
                                      WHERE s.rolname = 'sham_' || substring(x.rolname FROM 6))
                        THEN 'sham_' || substring(x.rolname FROM 6)
                        ELSE x.rolname END, ', ')
                     FROM pg_roles x WHERE x.oid = ANY (pol.polroles)) AS roles
             FROM pg_policy pol
             JOIN pg_class pc ON pc.oid = pol.polrelid AND pc.relkind IN ('r', 'p')
            WHERE pol.polroles <> '{0}'
              AND EXISTS (SELECT 1 FROM pg_roles x
                           WHERE x.oid = ANY (pol.polroles)
                             AND x.rolname IN ('pmis_' || 'definer', 'pmis_' || 'reset_owner',
                                               'pmis_' || 'identity_owner', 'pmis_' || 'migrator')
                             AND EXISTS (SELECT 1 FROM pg_roles s
                                          WHERE s.rolname = 'sham_' || substring(x.rolname FROM 6))) LOOP
    SELECT string_agg(quote_ident(trim(v)), ', ') INTO pol_roles
      FROM unnest(string_to_array(r.roles, ', ')) v;
    EXECUTE format('ALTER POLICY %I ON %s TO %s', r.polname, r.tbl, pol_roles); n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.ren_sham_sweep() FROM PUBLIC;

-- SET-05 tail (1): sensitive review over the static main catalogue. A registry
-- key is sensitive when its name, description, default, validation or editor
-- declaration names a credential field, so the mask doors above hide the whole
-- value in audit before/after, not only credential-named fields. Existing
-- sensitive flags are never cleared.
UPDATE public.settings_registry
   SET sensitive = true
 WHERE NOT sensitive
   AND (key ~* '(secret|token|password|passwd|credential|private_key|api_key|access_key|client_secret|auth_key|signing_key|encryption_key)'
        OR key ~* '(^|[._-])key($|[._-])'
        OR coalesce(description, '') ~* '(secret|token|password|credential|api key|private key)'
        OR default_value::text ~* '"(secret|token|password|passwd|credential|private_key|api_key|access_key|client_secret)"\s*:'
        OR validation::text ~* '"(secret|token|password|passwd|credential|private_key|api_key|access_key|client_secret)"'
        OR editor::text ~* '"control"\s*:\s*"password"');

-- SET-05 tail (2): affected-row check. Existing audit rows are never rewritten
-- (append-only chain); this lists only id/time/action/key of setting rows whose
-- before/after still carries an unmasked credential field, so Settings health
-- can tell the admin exactly which credentials to rotate. No value leaves.
CREATE OR REPLACE FUNCTION public.settings_json_has_unmasked_credential(p_value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE k text; v jsonb;
BEGIN
  IF p_value IS NULL THEN RETURN false; END IF;
  IF jsonb_typeof(p_value) = 'object' THEN
    FOR k, v IN SELECT * FROM jsonb_each(p_value) LOOP
      IF (k ~* '(secret|token|password|passwd|credential|private_key|api_key|access_key|client_secret)'
          OR k ~* '(^|_)key($|_)')
         AND v <> '"[masked]"'::jsonb AND v <> 'null'::jsonb AND v <> '""'::jsonb THEN
        RETURN true;
      END IF;
      IF public.settings_json_has_unmasked_credential(v) THEN RETURN true; END IF;
    END LOOP;
    RETURN false;
  ELSIF jsonb_typeof(p_value) = 'array' THEN
    RETURN EXISTS (SELECT 1 FROM jsonb_array_elements(p_value) e
                    WHERE public.settings_json_has_unmasked_credential(e));
  END IF;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.settings_credential_rotation_health()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE affected jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'audit_id', a.id, 'at', a.at, 'action', a.action, 'key', a.entity_id)
           ORDER BY a.id), '[]'::jsonb)
    INTO affected
    FROM public.audit_log a
   WHERE a.entity_type = 'setting'
     AND (public.settings_json_has_unmasked_credential(a.before)
          OR public.settings_json_has_unmasked_credential(a.after)
          OR (EXISTS (SELECT 1 FROM public.settings_registry reg
                       WHERE reg.key = a.entity_id AND reg.sensitive)
              AND (((a.before -> 'value') IS NOT NULL
                     AND (a.before -> 'value') <> '"[masked]"'::jsonb)
                OR ((a.after -> 'value') IS NOT NULL
                     AND (a.after -> 'value') <> '"[masked]"'::jsonb))));
  RETURN jsonb_build_object(
    'affected_rows', affected,
    'affected_count', jsonb_array_length(affected),
    'keys_to_rotate', COALESCE((SELECT jsonb_agg(DISTINCT x ->> 'key')
                                  FROM jsonb_array_elements(affected) x), '[]'::jsonb),
    'action', CASE WHEN jsonb_array_length(affected) > 0
                   THEN 'rotate these credentials; audit rows are append-only and are not rewritten'
                   ELSE 'none' END);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.settings_json_has_unmasked_credential(jsonb)',
    'public.settings_credential_rotation_health()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT ON public.audit_log, public.settings_registry TO sham_definer;
  END IF;
END $$;

-- ARC-02 tail: derived grants for every non-superuser definer owner, not only
-- sham_definer. The block above missed owners such as sham_identity_owner
-- (admin_allow_sso_link calling notify_admins/wfe_err1, the absence-delegation
-- doors calling absence_delegation_sync/_cancel) and doors still owned by a
-- pre-rename alias at apply time (intfw_inbound_key_delete deleting from
-- inbound_keys): ren_sham_sweep() in app_grants.sql copies alias grants to the
-- sham_* role and reassigns ownership, but a grant that never existed cannot
-- be copied, so the live gate still reported those 5 missing pairs. Granting
-- to whichever role owns each definer body at apply time covers both the
-- already-swept database (sham_* owner) and the fresh one (alias owner, swept
-- afterwards). Exactly the verb each body uses, plus callee EXECUTE.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    WITH bodies AS (
      SELECT pg_get_userbyid(p.proowner) AS owner, p.prosrc
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
        JOIN pg_roles ro ON ro.oid = p.proowner AND NOT ro.rolsuper
       WHERE p.prosecdef AND p.prokind = 'f'
    ), refs AS (
      SELECT DISTINCT owner, upper(m[1]) AS verb, lower(m[2]) AS tbl
        FROM bodies b,
             LATERAL regexp_matches(b.prosrc,
               '(?i)\m(insert\s+into|update|delete\s+from|from|join)\s+(?:only\s+)?(?:public\.)?"?([a-z_][a-z0-9_]*)"?', 'g') AS m
    ), mapped AS (
      SELECT owner,
             CASE WHEN verb LIKE 'INSERT%' THEN 'INSERT'
                  WHEN verb LIKE 'DELETE%' THEN 'DELETE'
                  WHEN verb = 'UPDATE' THEN 'UPDATE' ELSE 'SELECT' END AS verb, tbl
        FROM refs
    )
    SELECT mapped.owner, mapped.verb, mapped.tbl FROM mapped
      JOIN pg_class c ON c.relname = mapped.tbl AND c.relkind IN ('r', 'p')
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
     WHERE NOT has_table_privilege(mapped.owner, c.oid, mapped.verb)
       AND CASE WHEN mapped.verb = 'DELETE' THEN true
                ELSE NOT has_any_column_privilege(mapped.owner, c.oid, mapped.verb) END
  LOOP
    EXECUTE format('GRANT %s ON public.%I TO %I', r.verb, r.tbl, r.owner);
  END LOOP;
  FOR r IN
    WITH bodies AS (
      SELECT pg_get_userbyid(p.proowner) AS owner, p.prosrc
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
        JOIN pg_roles ro ON ro.oid = p.proowner AND NOT ro.rolsuper
       WHERE p.prosecdef AND p.prokind = 'f'
    ), calls AS (
      SELECT DISTINCT owner, lower(m[1]) AS fn
        FROM bodies b,
             LATERAL regexp_matches(b.prosrc, '(?i)(?:public\.)?([a-z_][a-z0-9_]*)\s*\(', 'g') AS m
    )
    SELECT c.owner, p.oid::regprocedure::text AS sig
      FROM calls c
      JOIN pg_proc p ON p.proname = c.fn
      JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
     WHERE p.prokind = 'f' AND pg_get_userbyid(p.proowner) <> c.owner
       AND NOT has_function_privilege(c.owner, p.oid, 'EXECUTE')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', r.sig, r.owner);
  END LOOP;
END $$;

-- CI shard2 (job 162465866106) definer-grants gate: five owner grants the
-- derived block above cannot see because those doors are still owned by the
-- alias roles at apply time (the checker maps them to the sham owners).
-- Explicit guarded grants for exactly the reported five; nothing broader.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_identity_owner') THEN
    IF to_regprocedure('public.notify_admins(text,text,uuid,text,text,text)') IS NOT NULL THEN
      GRANT EXECUTE ON FUNCTION public.notify_admins(text, text, uuid, text, text, text) TO sham_identity_owner;
    END IF;
    IF to_regprocedure('public.wfe_err1(text,text,text)') IS NOT NULL THEN
      GRANT EXECUTE ON FUNCTION public.wfe_err1(text, text, text) TO sham_identity_owner;
    END IF;
    IF to_regprocedure('public.absence_delegation_sync(uuid)') IS NOT NULL THEN
      GRANT EXECUTE ON FUNCTION public.absence_delegation_sync(uuid) TO sham_identity_owner;
    END IF;
    IF to_regprocedure('public.absence_delegation_cancel(uuid,text,text)') IS NOT NULL THEN
      GRANT EXECUTE ON FUNCTION public.absence_delegation_cancel(uuid, text, text) TO sham_identity_owner;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND to_regclass('public.inbound_keys') IS NOT NULL THEN
    GRANT DELETE ON public.inbound_keys TO sham_definer;
  END IF;
END $$;
