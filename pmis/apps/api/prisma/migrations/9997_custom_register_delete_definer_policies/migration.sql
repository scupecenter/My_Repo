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
