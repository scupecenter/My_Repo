-- ENG-20 (2945): the register auto_number of 0955 is served by the unified numbering core (stacked on 2920).
-- Mirror: db/sql/2945_register_autonum_unified.sql (kept identical to prisma/migrations/2945_register_autonum_unified/migration.sql).
--
--   reg_autonum_next(register, code, opts) keeps its signature, its head (prefix, then the year and '-' when yearly, from current_date),
--   its suffix rule (digits only, 1 to 15) and its result. Only the last step moves: the padding and the start now come from
--   numbering_core (2920), and the lock is the shared rule of the service, pg_advisory_xact_lock(hashtext('numbering:' || 'reg:' || register || ':' || code)).
--   The lock key is the one change (it was 'autonum:' || register || ':' || code); every writer of a register column goes through this function, so the serialisation is the same.
--   Output is byte-identical to 0955 (the old body is kept as reg_autonum_next_legacy so the test can compare the two). No table, no column, no grant widened, nothing deleted.
--   Behaviour does not depend on the numbering.module switch: register auto_number columns work as before, switch on or off.

ALTER FUNCTION reg_autonum_next(text, text, jsonb) RENAME TO reg_autonum_next_legacy;

CREATE OR REPLACE FUNCTION reg_autonum_next(p_register text, p_code text, p_opts jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
DECLARE head text; mx bigint;
BEGIN
  head := coalesce(p_opts ->> 'prefix', '') || CASE WHEN coalesce((p_opts ->> 'yearly')::boolean, false) THEN extract(year FROM current_date)::int::text || '-' ELSE '' END;
  PERFORM pg_advisory_xact_lock(hashtext('numbering:' || 'reg:' || p_register || ':' || p_code));
  SELECT max(substr(r.data ->> p_code, length(head) + 1)::bigint) INTO mx
    FROM public.register_records r
   WHERE r.register_key = p_register AND left(r.data ->> p_code, length(head)) = head AND substr(r.data ->> p_code, length(head) + 1) ~ '^[0-9]{1,15}$';
  RETURN public.numbering_core(head, coalesce((p_opts ->> 'pad')::int, 4), coalesce((p_opts ->> 'start')::bigint, 1), coalesce(mx, 0));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reg_autonum_next(text,text,jsonb)', 'reg_autonum_next_legacy(text,text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;
