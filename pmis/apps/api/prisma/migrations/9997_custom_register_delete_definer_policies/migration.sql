-- 9997_custom_register_delete_definer_policies: the delete door of 2030 runs as sham_definer after
-- the role rename (8853/8856 REASSIGN OWNED moves ownership only, never grants or policies, and
-- sham_definer does not exist yet when 2030 runs on a fresh database, so its conditional sham
-- policies are skipped there; API CI proved it three times: the template row survives and the
-- definition delete fails template_definitions_register_key_fkey). Numbered 9997 so it sorts after the 8853/8856 rename and after 2030 in lexicographic order (12638 sorted before both and was skipped the same way). This late migration re-issues
-- the door's grants and its SELECT/DELETE policies to both definer roles, whichever exist, exactly
-- as 9157 re-points the settings doors. The door's own admin check remains the gate; no other role
-- gains a policy or a grant here.
-- Mirror: db/sql/9997_custom_register_delete_definer_policies.sql (kept byte-identical).

DO $$
DECLARE role_name text; tbl text; pol text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['pmis_definer', 'sham_definer'] LOOP
    pol := CASE WHEN role_name = 'sham_definer' THEN 'register_delete_sham_definer' ELSE 'register_delete_definer' END;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('GRANT DELETE ON public.register_record_locks, public.register_records, public.template_versions, public.template_definitions, public.register_definitions, public.matrix_cells TO %I', role_name);
      EXECUTE format('GRANT SELECT ON public.register_record_locks, public.register_records, public.template_versions, public.template_definitions, public.register_definitions, public.matrix_cells, public.import_batches TO %I', role_name);
      FOREACH tbl IN ARRAY ARRAY['register_record_locks', 'register_records', 'template_versions', 'template_definitions', 'matrix_cells', 'register_definitions'] LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol, tbl);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO %I USING (true)', pol, tbl, role_name);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol || '_select', tbl);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO %I USING (true)', pol || '_select', tbl, role_name);
      END LOOP;
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.import_batches', pol || '_select');
      EXECUTE format('CREATE POLICY %I ON public.import_batches FOR SELECT TO %I USING (true)', pol || '_select', role_name);
    END IF;
  END LOOP;
END $$;

-- The template row still survived with both roles' policies in place (API CI, fourth proof), so the
-- door itself now retries the template delete with row_security off (a BYPASSRLS definer may) and,
-- if the row still remains, raises with the exact diagnostics instead of failing the foreign key.
CREATE OR REPLACE FUNCTION admin_register_delete(p_key text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.register_definitions%ROWTYPE; nrec integer; diag text;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO d FROM public.register_definitions WHERE register_key = p_key FOR UPDATE;
  IF NOT FOUND OR NOT d.is_custom THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This is not a custom register.')); END IF;
  IF p_version IS NOT NULL AND p_version <> d.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The register changed since you read it. Reload and try again.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.import_batches b WHERE b.register_key = p_key) THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This register has import batches. The import history is never deleted.'));
  END IF;
  SELECT count(*) INTO nrec FROM public.register_records r WHERE r.register_key = p_key;
  DELETE FROM public.register_record_locks l WHERE l.record_id IN (SELECT r.id FROM public.register_records r WHERE r.register_key = p_key);
  DELETE FROM public.register_records r WHERE r.register_key = p_key;
  DELETE FROM public.template_versions v WHERE v.template_def_id IN (SELECT t.id FROM public.template_definitions t WHERE t.register_key = p_key);
  DELETE FROM public.template_definitions t WHERE t.register_key = p_key;
  IF EXISTS (SELECT 1 FROM public.template_definitions t WHERE t.register_key = p_key) THEN
    PERFORM set_config('row_security', 'off', true);
    DELETE FROM public.template_definitions t WHERE t.register_key = p_key;
    PERFORM set_config('row_security', 'on', true);
  END IF;
  IF EXISTS (SELECT 1 FROM public.template_definitions t WHERE t.register_key = p_key) THEN
    SELECT 'current_user=' || current_user || ' session_user=' || session_user
      || ' bypassrls=' || coalesce((SELECT rolbypassrls::text FROM pg_roles WHERE rolname = current_user), '?')
      || ' del_priv=' || has_table_privilege(current_user, 'public.template_definitions', 'DELETE')::text
      || ' sel_priv=' || has_table_privilege(current_user, 'public.template_definitions', 'SELECT')::text
      || ' policies=' || coalesce((SELECT string_agg(polname || ':' || polcmd || ':' || coalesce(array_to_string(ARRAY(SELECT rolname FROM pg_roles WHERE oid = ANY (polroles)), ','), 'PUBLIC'), ' | ') FROM pg_policy WHERE polrelid = 'public.template_definitions'::regclass), 'none')
      || ' templates=' || coalesce((SELECT string_agg(template_id || '/' || kind || '/' || coalesce(register_key, 'null'), ' | ') FROM public.template_definitions WHERE register_key = p_key), 'none')
      INTO diag;
    RAISE EXCEPTION 'admin_register_delete template row survived: %', diag;
  END IF;
  DELETE FROM public.matrix_cells c WHERE c.register_key = p_key;
  DELETE FROM public.register_definitions x WHERE x.register_key = p_key;
  IF d.enabled THEN PERFORM public.tpl_sync_all(); END IF;
  PERFORM public.log_audit_write('register_delete', 'register', p_key,
    jsonb_build_object('register_key', p_key, 'name_en', d.name_en, 'name_ar', d.name_ar, 'enabled', d.enabled, 'is_active', d.is_active, 'records', nrec),
    NULL, btrim(p_reason));
  RETURN jsonb_build_object('register_key', p_key, 'deleted', true, 'records', nrec);
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION admin_register_delete(text, text, integer) OWNER TO sham_definer;
    EXECUTE 'REVOKE ALL ON FUNCTION admin_register_delete(text, text, integer) FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION admin_register_delete(text, text, integer) TO sham_definer';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION admin_register_delete(text, text, integer) TO pmis_definer';
  END IF;
END $$;
