-- 9512_delete_unkept_table_guard: data_reset_delete_unkept validates its table argument against the reset plan.
--
-- The security review of the 9507 lockdown (master list F13 row 7) flagged the function's dynamic
-- DELETE FROM public.%I: p_tbl is caller input and was only caught late and unclearly, by the INTO STRICT lookup
-- on pg_temp.reset_plan (a bare NO_DATA_FOUND). The function now rejects anything the reset plan does not mark
-- deletable (actions delete / mixed / optional) with a clear 42501 before the dynamic statement is built. The
-- %I quoting already made the name injection-safe; this makes the rejection explicit, early and greppable.
--
-- Idempotent: CREATE OR REPLACE reaches the same body on a re-run. Owner and grants are unchanged (CREATE OR
-- REPLACE keeps both): EXECUTE stays with sham_reset_owner only, so the door stays closed to sham_app.
-- No table, RLS, role, key or grant changes.
CREATE OR REPLACE FUNCTION public.data_reset_delete_unkept(p_tbl text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $function$
DECLARE w text; n bigint;
BEGIN
  -- grant-gate: reset-owner-only door (EXECUTE sham_reset_owner); 9512: the table must be a deletable
  -- reset-plan table before any dynamic DELETE is built from it.
  IF p_tbl IS NULL OR NOT EXISTS (SELECT 1 FROM public.data_reset_plan() p WHERE p.tbl = p_tbl AND p.action IN ('delete', 'mixed', 'optional')) THEN
    RAISE EXCEPTION 'reset-project-data: % is not a deletable reset table', coalesce(p_tbl, '<null>') USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.data_reset_deleting() THEN RAISE EXCEPTION 'reset-project-data: only inside a running reset' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT p.keep_where INTO STRICT w FROM pg_temp.reset_plan p WHERE p.tbl = p_tbl AND p.action IN ('delete', 'mixed', 'optional');
  IF w = 'true' THEN RETURN 0; END IF;
  EXECUTE format('DELETE FROM public.%I t WHERE (%s) IS NOT TRUE', p_tbl, w);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $function$;
