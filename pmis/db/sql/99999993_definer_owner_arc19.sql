-- 99999993_definer_owner_arc19 (ARC-19, Wave 1A): no SECURITY DEFINER function runs as superuser.
--
-- WHY. On the integrated database 286 non-trigger SECURITY DEFINER functions are owned
-- by the database superuser and executable by sham_app (193 last defined on main).
-- A mistake in any of them is full database access, not application access. PUBLIC
-- execute is already down to 3 trigger functions there: report_seals_touch,
-- repo_event_outbox_track, repo_outbox_cleanup.
--
-- WHAT.
--   1. Every SECURITY DEFINER function in public owned by a superuser role moves to
--      sham_definer; identity doors (auth_* / idm_*) move to sham_identity_owner.
--      Trigger functions move too (their owner is the rights the trigger body runs
--      with). Aggregate/window functions are left alone (prokind 'a'/'w' cannot be
--      re-owned the same way and none is a door).
--   2. The new owners receive the table rights the moved bodies need: SELECT, INSERT,
--      UPDATE, DELETE on all public tables (relkind 'r'/'p') and USAGE, SELECT on all
--      public sequences, for sham_definer and sham_identity_owner. Both roles already
--      carry BYPASSRLS (0003/8853), so row policies do not change what the doors see;
--      the grant replaces the superuser's implicit rights with named ones. This is
--      deliberately the same breadth the superuser owner had, minus superuser itself;
--      narrowing per function needs the ARC-02 caller/table computation and is not
--      guessed here.
--   3. REVOKE EXECUTE FROM PUBLIC on the three named trigger functions, when present.
--   4. Self-check: superuser-owned SECURITY DEFINER functions executable by sham_app
--      must count 0, else the migration fails loudly.
-- The 52 functions a text search flags as naming no caller check are not rewritten
-- here: that list (L-I) is not in this repository and a caller check guessed per
-- function would break internal callers; the door rule of 9998 already guards the
-- writing doors it measured.
-- Mirror: db/sql/99999993_definer_owner_arc19.sql.

CREATE OR REPLACE FUNCTION public.definer_owner_sweep() RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; trig text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_identity_owner') THEN
    RAISE EXCEPTION '99999993: sham_definer / sham_identity_owner roles do not exist';
  END IF;

  FOR r IN
    SELECT p.oid::regprocedure AS fn, p.proname, p.prokind
      FROM pg_proc p
      JOIN pg_namespace ns ON ns.oid = p.pronamespace
      JOIN pg_roles owner ON owner.oid = p.proowner
     WHERE ns.nspname = 'public' AND p.prosecdef AND p.prokind IN ('f', 'p')
       AND owner.rolsuper
     ORDER BY p.proname
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO %s',
      CASE WHEN r.prokind = 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END, r.fn::text,
      CASE WHEN r.proname LIKE 'auth\_%' OR r.proname LIKE 'idm\_%'
           THEN 'sham_identity_owner' ELSE 'sham_definer' END);
  END LOOP;

  -- Tables only (relkind 'r'/'p'): GRANT ON ALL TABLES would also grant views.
  FOR r IN
    SELECT c.relname FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p')
     ORDER BY c.relname
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I '
                   'TO sham_definer, sham_identity_owner', r.relname);
  END LOOP;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public
    TO sham_definer, sham_identity_owner;

  FOREACH trig IN ARRAY ARRAY['report_seals_touch', 'repo_event_outbox_track',
                                   'repo_outbox_cleanup'] LOOP
    FOR r IN SELECT p.oid::regprocedure AS fn
               FROM pg_proc p
               JOIN pg_namespace ns ON ns.oid = p.pronamespace
              WHERE ns.nspname = 'public' AND p.proname = trig LOOP
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', r.fn::text);
    END LOOP;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.definer_owner_sweep() FROM PUBLIC;
SELECT public.definer_owner_sweep();

DO $$
DECLARE left_super integer;
BEGIN
  SELECT count(*) INTO left_super
    FROM pg_proc p
    JOIN pg_namespace ns ON ns.oid = p.pronamespace
    JOIN pg_roles owner ON owner.oid = p.proowner
   WHERE ns.nspname = 'public' AND p.prosecdef AND p.prokind IN ('f', 'p')
     AND owner.rolsuper
     AND has_function_privilege('sham_app', p.oid, 'EXECUTE');
  IF left_super <> 0 THEN
    RAISE EXCEPTION '99999993: % superuser-owned SECURITY DEFINER function(s) still executable by sham_app', left_super;
  END IF;
END $$;

-- ARC-19 tail: automated caller-check review. Lists writing SECURITY DEFINER
-- functions whose stored body names no caller check (the 52-name L-I list is
-- not in this repo; this recomputes it from prosrc names only, never reading
-- or rewriting a stored definition). The guard script fails on any name not
-- in its reviewed baseline; internal functions carry a grant-gate comment.
CREATE OR REPLACE FUNCTION public.definer_caller_check_missing()
RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.proname
    FROM pg_proc p
    JOIN pg_namespace ns ON ns.oid = p.pronamespace AND ns.nspname = 'public'
   WHERE p.prosecdef AND p.prokind IN ('f', 'p')
     AND p.prorettype <> 'trigger'::regtype
     AND p.prosrc ~* '\m(INSERT\s+INTO|UPDATE\s+[a-z0-9_.]+\s+SET|DELETE\s+FROM)\M'
     AND p.prosrc !~* '\m(app_actor|app_ctx_user|app_is_seeding|app_has_session|calc_require_admin|definer_door_guard|[a-z0-9_]*_require(_[a-z0-9_]+)?|[a-z0-9_]*_can_[a-z0-9_]+|[a-z0-9_]+_check_[a-z0-9_]+)\s*\('
     AND p.prosrc !~ '--\s*grant-gate:'
   ORDER BY p.proname
$$;
-- Superuser-owned definer count, for the guard script (acceptance: 0).
CREATE OR REPLACE FUNCTION public.definer_superuser_owned_count()
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*)::integer
    FROM pg_proc p
    JOIN pg_namespace ns ON ns.oid = p.pronamespace AND ns.nspname = 'public'
    JOIN pg_roles owner ON owner.oid = p.proowner AND owner.rolsuper
   WHERE p.prosecdef AND p.prokind IN ('f', 'p')
     AND has_function_privilege('sham_app', p.oid, 'EXECUTE')
$$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.definer_caller_check_missing()',
                           'public.definer_superuser_owned_count()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
