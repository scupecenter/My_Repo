-- 7113_snag_register_switch (contract 0.15.7113, U-17 step 9): the switch of the register 'snags', off by default, gated by parity. Mirror: apps/api/prisma/migrations/7113_snag_register_switch/migration.sql (kept identical).
--
-- Additive: two functions and nothing else. The migration flips nothing: the register 'snags' stays switched off (4821), snags stay the source of truth, and no route,
-- screen or approval path changes. The routes and the screens already work over the register when it is on (4841); this is the door of that switch, and it ships off.
--   snag_register_ready(): one row per parity gate of the move (severity catalogue 4816, matrix cells 4826, data copy 4827, record types 4838, votes 4839, photo files 4840)
--     with its count of open problems. Every count zero = the register may be switched on.
--   snag_register_switch(on, reason): the door. The existing 'fields' admin right (calc_require_admin, same guard as the copy 4827), a reason, audited
--     (snag_register_switch, before/after). Switching ON refuses while any gate of snag_register_ready() has an open problem and names the gates; switching off is
--     always allowed (the snag tables are untouched and stay the source of truth until the later reviewed retirement). Idempotent: switching to the current state
--     answers changed = false and writes no audit row.
-- No new permission key, no role, no access widening.
CREATE OR REPLACE FUNCTION snag_register_ready() RETURNS TABLE (gate text, open_problems bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT 'severity_catalogue'::text, count(*)::bigint FROM public.snag_register_parity()
  UNION ALL SELECT 'matrix_cells', count(*)::bigint FROM public.snag_cells_parity()
  UNION ALL SELECT 'data_copy', count(*)::bigint FROM public.snag_copy_parity()
  UNION ALL SELECT 'record_types', count(*)::bigint FROM public.snag_type_parity()
  UNION ALL SELECT 'votes', count(*)::bigint FROM public.snag_votes_parity()
  UNION ALL SELECT 'photo_files', count(*)::bigint FROM public.snag_photos_parity()
$$;

CREATE OR REPLACE FUNCTION snag_register_switch(p_on boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.register_definitions%ROWTYPE; bad text;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  SELECT * INTO d FROM public.register_definitions d0 WHERE d0.register_key = 'snags';
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/register', 'not_found', 'The register ''snags'' does not exist.')));
  END IF;
  IF d.enabled = p_on AND d.is_active = p_on THEN
    RETURN jsonb_build_object('register_key', 'snags', 'enabled', d.enabled, 'changed', false);
  END IF;
  IF p_on THEN
    SELECT string_agg(g.gate, ', ' ORDER BY g.gate) INTO bad FROM public.snag_register_ready() g WHERE g.open_problems > 0;
    IF bad IS NOT NULL THEN
      PERFORM public.wf_err('snag_register_not_ready', jsonb_build_object('errors', public.reg_err_item('/register', 'not_ready', 'Parity gates still open: ' || bad)));
    END IF;
  END IF;
  PERFORM public.log_audit_write('snag_register_switch', 'register', 'snags',
    jsonb_build_object('enabled', d.enabled, 'is_active', d.is_active),
    jsonb_build_object('enabled', p_on, 'is_active', p_on), left(btrim(p_reason), 2000));
  UPDATE public.register_definitions SET enabled = p_on, is_active = p_on WHERE register_key = 'snags';
  RETURN jsonb_build_object('register_key', 'snags', 'enabled', p_on, 'changed', true);
END $$;

DO $$
BEGIN
  ALTER FUNCTION snag_register_ready() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION snag_register_ready() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION snag_register_ready() TO pmis_definer;
  ALTER FUNCTION snag_register_switch(boolean, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION snag_register_switch(boolean, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION snag_register_switch(boolean, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION snag_register_ready() TO pmis_app;
    GRANT EXECUTE ON FUNCTION snag_register_switch(boolean, text) TO pmis_app;
  END IF;
END $$;
