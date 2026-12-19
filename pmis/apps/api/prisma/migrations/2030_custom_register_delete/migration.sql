-- 2030_custom_register_delete: a delete door for custom registers (SUP-64).
-- Mirror: db/sql/2030_custom_register_delete.sql (kept byte-identical).
--
-- A custom register could be hidden but never deleted (0592: hide, never delete), so whatever creates one leaves the definition, its
-- columns, its template and its records behind. In the shared test database the leftover register of custom-registers.test bumps
-- TPL-MASTER on every enable and races the upload tests (their guard: one retry on outdated_version).
--
-- admin_register_delete(p_key, p_reason, p_version) removes one custom register and what its life issued:
--   1. the record locks and the records (register_records has no cascade from the definition, 0019; the locks restrict, 0103);
--   2. the template versions and the upload/download template of the register (only an enabled register has them; the versions restrict, 0001);
--   3. the definition itself. Columns and register links go with it by the cascades of 0095, 0409 and 0019; its matrix cells are
--      deleted first (0019's matrix_cells key has no delete cascade; the cell assignees follow their cells by the cascade of 0001).
-- A register with import batches is refused (0037 restricts the batch rows): the import history is audit and is never deleted here.
-- Record drafts of the register are left, as in the Settings data reset (0152).
--
-- Grants are never touched: nothing is deleted from the roles, the module grants or the delegations, and the shared hub key
-- registers.custom stays in the catalogue for the other custom registers. Built-in registers are refused, like at every register admin door.
--
-- The door is SECURITY DEFINER and owned by pmis_definer; there is no endpoint and no screen for it in this change. The System Admin
-- (or a delegate of fields.edit for all regions) is checked inside. The custom-registers test uses it to remove the registers it makes.

-- the tables below have forced row-level security; this runs as the migration role, which sees every region
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION admin_register_delete(p_key text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.register_definitions%ROWTYPE; nrec integer;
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
  DELETE FROM public.matrix_cells c WHERE c.register_key = p_key;
  DELETE FROM public.register_definitions x WHERE x.register_key = p_key;
  IF d.enabled THEN PERFORM public.tpl_sync_all(); END IF;
  PERFORM public.log_audit_write('register_delete', 'register', p_key,
    jsonb_build_object('register_key', p_key, 'name_en', d.name_en, 'name_ar', d.name_ar, 'enabled', d.enabled, 'is_active', d.is_active, 'records', nrec),
    NULL, btrim(p_reason));
  RETURN jsonb_build_object('register_key', p_key, 'deleted', true, 'records', nrec);
END $$;

-- the definer deletes through the door only; the batch rows stay insert-only for it
GRANT DELETE ON public.register_record_locks, public.register_records, public.template_versions, public.template_definitions, public.register_definitions, public.matrix_cells TO pmis_definer;

-- FORCE row-level security (9979): the grant alone deletes nothing without a DELETE policy, so the
-- definer gets one on exactly the tables the door deletes from (proved by API CI: without it the
-- template row survives and the definition delete fails its foreign key). The door's own admin
-- check above is the gate; no other role gains a policy here.
DROP POLICY IF EXISTS register_delete_definer ON public.register_record_locks;
CREATE POLICY register_delete_definer ON public.register_record_locks FOR DELETE TO pmis_definer USING (true);
DROP POLICY IF EXISTS register_delete_definer ON public.register_records;
CREATE POLICY register_delete_definer ON public.register_records FOR DELETE TO pmis_definer USING (true);
DROP POLICY IF EXISTS register_delete_definer ON public.template_versions;
CREATE POLICY register_delete_definer ON public.template_versions FOR DELETE TO pmis_definer USING (true);
DROP POLICY IF EXISTS register_delete_definer ON public.template_definitions;
CREATE POLICY register_delete_definer ON public.template_definitions FOR DELETE TO pmis_definer USING (true);
DROP POLICY IF EXISTS register_delete_definer ON public.matrix_cells;
CREATE POLICY register_delete_definer ON public.matrix_cells FOR DELETE TO pmis_definer USING (true);
DROP POLICY IF EXISTS register_delete_definer ON public.register_definitions;
CREATE POLICY register_delete_definer ON public.register_definitions FOR DELETE TO pmis_definer USING (true);

-- DELETE ... WHERE also reads the rows it deletes, so under FORCE RLS the definer needs a SELECT
-- policy on the same tables or the WHERE sees nothing and the template row survives (API CI, second
-- proof: same template_definitions foreign key with only the DELETE policies above).
DROP POLICY IF EXISTS register_delete_definer_select ON public.register_record_locks;
CREATE POLICY register_delete_definer_select ON public.register_record_locks FOR SELECT TO pmis_definer USING (true);
DROP POLICY IF EXISTS register_delete_definer_select ON public.register_records;
CREATE POLICY register_delete_definer_select ON public.register_records FOR SELECT TO pmis_definer USING (true);
DROP POLICY IF EXISTS register_delete_definer_select ON public.template_versions;
CREATE POLICY register_delete_definer_select ON public.template_versions FOR SELECT TO pmis_definer USING (true);
DROP POLICY IF EXISTS register_delete_definer_select ON public.template_definitions;
CREATE POLICY register_delete_definer_select ON public.template_definitions FOR SELECT TO pmis_definer USING (true);
DROP POLICY IF EXISTS register_delete_definer_select ON public.matrix_cells;
CREATE POLICY register_delete_definer_select ON public.matrix_cells FOR SELECT TO pmis_definer USING (true);
DROP POLICY IF EXISTS register_delete_definer_select ON public.register_definitions;
CREATE POLICY register_delete_definer_select ON public.register_definitions FOR SELECT TO pmis_definer USING (true);
DROP POLICY IF EXISTS register_delete_definer_select ON public.import_batches;
CREATE POLICY register_delete_definer_select ON public.import_batches FOR SELECT TO pmis_definer USING (true);

-- Role rename (8853/8856): after the rename the door is owned by sham_definer (REASSIGN OWNED
-- pmis_definer -> sham_definer), and a policy or grant naming only pmis_definer does not reach it
-- (membership runs sham_definer -> pmis_definer, not the reverse; API CI third proof: the template
-- row still survived). Where sham_definer already exists, give it the same grants and policies.
DO $$
DECLARE tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'GRANT DELETE ON public.register_record_locks, public.register_records, public.template_versions, public.template_definitions, public.register_definitions, public.matrix_cells TO sham_definer';
    EXECUTE 'GRANT SELECT ON public.register_record_locks, public.register_records, public.template_versions, public.template_definitions, public.register_definitions, public.matrix_cells, public.import_batches TO sham_definer';
    FOREACH tbl IN ARRAY ARRAY['register_record_locks','register_records','template_versions','template_definitions','matrix_cells','register_definitions'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS register_delete_sham_definer ON public.%I', tbl);
      EXECUTE format('CREATE POLICY register_delete_sham_definer ON public.%I FOR DELETE TO sham_definer USING (true)', tbl);
      EXECUTE format('DROP POLICY IF EXISTS register_delete_sham_definer_select ON public.%I', tbl);
      EXECUTE format('CREATE POLICY register_delete_sham_definer_select ON public.%I FOR SELECT TO sham_definer USING (true)', tbl);
    END LOOP;
    EXECUTE 'DROP POLICY IF EXISTS register_delete_sham_definer_select ON public.import_batches';
    EXECUTE 'CREATE POLICY register_delete_sham_definer_select ON public.import_batches FOR SELECT TO sham_definer USING (true)';
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION admin_register_delete(text, text, integer) OWNER TO pmis_definer;
  EXECUTE 'REVOKE ALL ON FUNCTION admin_register_delete(text, text, integer) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION admin_register_delete(text, text, integer) TO pmis_definer';
END $$;
