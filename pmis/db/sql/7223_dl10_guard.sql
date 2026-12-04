-- DL-10 acceptance documents and QC photos stay apart: an acceptance document (for example TE PAC) closes its task only through the task workflow and never closes a snag;
-- a QC photo never closes a task. Today nothing links them. This read-only guard lists any stored function that would: one that changes a snag and reads the document tables,
-- or one that changes a task and reads the snag photos. The test suite requires the list to be empty, so a later change that couples them fails in CI.
-- Additive: one function, no table or data change.
CREATE OR REPLACE FUNCTION qc_dl10_leaks() RETURNS TABLE (function_name text, reason text)
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT p.proname::text, 'changes a snag and reads the document tables'
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname <> 'qc_dl10_leaks'
     AND p.prosrc ~* 'update\s+(public\.)?snags\y' AND p.prosrc ~* '\y(document_files|document_slots|doc_attach_file|doc_slot_spec)\y'
  UNION ALL
  SELECT p.proname::text, 'changes a task and reads the snag photos'
    FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname <> 'qc_dl10_leaks'
     AND p.prosrc ~* 'update\s+(public\.)?task_instances\y' AND p.prosrc ~* '\ysnag_photos\y'
$$;

DO $$
BEGIN
  ALTER FUNCTION qc_dl10_leaks() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION qc_dl10_leaks() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION qc_dl10_leaks() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION qc_dl10_leaks() TO pmis_app;
  END IF;
END $$;
