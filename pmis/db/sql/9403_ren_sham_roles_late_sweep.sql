-- 9403: ren_sham_roles_late_sweep (#3490 CI fix).
--
-- After 8853 the pmis_definer / pmis_reset_owner / pmis_identity_owner / pmis_migrator roles are NOLOGIN aliases that are MEMBERS
-- of the sham_* roles (sham_X is granted to pmis_X). Rights flow sham -> alias, never alias -> sham. A migration numbered after
-- 8856 that still says "OWNER TO pmis_definer", "GRANT ... TO pmis_reset_owner" or current_user = 'pmis_reset_owner' therefore
-- leaves its objects with the alias, and the sham role that really runs the doors and the data reset never sees them:
--   - doors owned by the alias run as current_user = 'pmis_definer', while the guards (wf_backstop, app_in_admin_path, ...) were
--     rewritten by 8853 to 'sham_definer': the door is refused (403 on the settings writes and the GAP2 doors);
--   - tables granted to the alias reset owner only: data_reset_plan reports "the reset role has no right on ..." and every
--     request/approve step of the data reset fails;
--   - a function written after 8853 that compares current_user with a pmis_* literal never matches.
-- 8856 cannot cover them (it runs first) and 9157 patched only settings_scoped and 8903.
--
-- This migration adds public.ren_sham_sweep() and runs it once. The sweep is idempotent and a no-op where a sham_* role is
-- missing. db/sql/app_grants.sql calls it first on every deployment (installer, test setup), so a later migration that
-- still names an alias is repaired by the same step, in the same way:
--   (a) every table / sequence / function / column privilege the alias holds is copied to the sham_* role (aclexplode, as 8856);
--   (b) REASSIGN OWNED BY pmis_X TO sham_X (ownership follows the working role);
--   (c) every function in public whose stored definition still names a quoted pmis_* role is redefined with the sham_* name
--       (the body comes from pg_get_functiondef, only the quoted role names change, as 8853 step 3);
--   (d) every policy that names an alias gets the sham_* role instead (the alias stays covered through membership).
-- The aliases keep what they hold (they inherit the sham_* rights anyway); nothing is revoked, and pmis_app / sham_app are
-- not touched (8853 grants pmis_app to sham_app, the direction that already works). The function is executable by its owner
-- only (the migration role / superuser); the application role cannot call it.

CREATE OR REPLACE FUNCTION public.ren_sham_sweep() RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  pair text[]; r record; n integer := 0; def text; fixed text; pol_roles text; ali text; sh text;
BEGIN
  FOREACH pair SLICE 1 IN ARRAY ARRAY[['pmis_definer', 'sham_definer'], ['pmis_reset_owner', 'sham_reset_owner'],
      ['pmis_identity_owner', 'sham_identity_owner'], ['pmis_migrator', 'sham_migrator']] LOOP
    ali := pair[1]; sh := pair[2];
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ali) OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = sh);
    -- (a) copy the privileges
    FOR r IN SELECT c.oid::regclass::text AS o, a.privilege_type AS pt, a.is_grantable AS gr
             FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
             WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND a.grantee = ali::regrole
               AND NOT has_table_privilege(sh, c.oid, a.privilege_type) LOOP
      EXECUTE format('GRANT %s ON %s TO %I', r.pt, r.o, sh); n := n + 1;
    END LOOP;
    FOR r IN SELECT c.oid::regclass::text AS o FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
             WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'S' AND a.grantee = ali::regrole
               AND NOT has_sequence_privilege(sh, c.oid, a.privilege_type) LOOP
      EXECUTE format('GRANT ALL ON SEQUENCE %s TO %I', r.o, sh); n := n + 1;
    END LOOP;
    FOR r IN SELECT p.oid::regprocedure::text AS o FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
             WHERE p.pronamespace = 'public'::regnamespace AND a.grantee = ali::regrole AND a.privilege_type = 'EXECUTE'
               AND NOT has_function_privilege(sh, p.oid, 'EXECUTE') LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', r.o, sh); n := n + 1;
    END LOOP;
    FOR r IN SELECT c.oid::regclass::text AS o, t.attname AS col, a.privilege_type AS pt
             FROM pg_class c JOIN pg_attribute t ON t.attrelid = c.oid CROSS JOIN LATERAL aclexplode(t.attacl) a
             WHERE c.relnamespace = 'public'::regnamespace AND a.grantee = ali::regrole AND t.attacl IS NOT NULL
               AND NOT has_column_privilege(sh, c.oid, t.attnum, a.privilege_type) LOOP
      EXECUTE format('GRANT %s (%I) ON %s TO %I', r.pt, r.col, r.o, sh); n := n + 1;
    END LOOP;
    -- (b) ownership follows the working role
    IF EXISTS (SELECT 1 FROM pg_class c WHERE c.relowner = ali::regrole AND c.relnamespace = 'public'::regnamespace)
       OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.proowner = ali::regrole AND p.pronamespace = 'public'::regnamespace)
       OR EXISTS (SELECT 1 FROM pg_type t WHERE t.typowner = ali::regrole AND t.typnamespace = 'public'::regnamespace) THEN
      EXECUTE format('REASSIGN OWNED BY %I TO %I', ali, sh); n := n + 1;
    END IF;
  END LOOP;

  -- (c) functions whose definition still names a quoted pmis_* role (never this function: its own role literals are the mapping)
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_definer', 'sham_reset_owner', 'sham_identity_owner', 'sham_migrator')) THEN
    FOR r IN SELECT p.oid FROM pg_proc p
             WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proname <> 'ren_sham_sweep'
               AND pg_get_functiondef(p.oid) ~ '''pmis_(definer|reset_owner|identity_owner|migrator)''' LOOP
      def := pg_get_functiondef(r.oid);
      fixed := def;
      FOREACH pair SLICE 1 IN ARRAY ARRAY[['pmis_definer', 'sham_definer'], ['pmis_reset_owner', 'sham_reset_owner'],
          ['pmis_identity_owner', 'sham_identity_owner'], ['pmis_migrator', 'sham_migrator']] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = pair[2]) THEN
          fixed := replace(fixed, '''' || pair[1] || '''', '''' || pair[2] || '''');
        END IF;
      END LOOP;
      IF fixed <> def THEN EXECUTE fixed; n := n + 1; END IF;
    END LOOP;
  END IF;

  -- (d) policies that name an alias
  FOR r IN SELECT pol.polname, pol.polrelid::regclass::text AS tbl,
                  (SELECT string_agg(DISTINCT CASE WHEN x.rolname IN ('pmis_definer', 'pmis_reset_owner', 'pmis_identity_owner', 'pmis_migrator')
                                                    AND EXISTS (SELECT 1 FROM pg_roles s WHERE s.rolname = replace(x.rolname, 'pmis_', 'sham_'))
                                               THEN replace(x.rolname, 'pmis_', 'sham_') ELSE x.rolname END, ', ')
                     FROM pg_roles x WHERE x.oid = ANY (pol.polroles)) AS roles
           FROM pg_policy pol
           WHERE pol.polroles <> '{0}' AND EXISTS (
             SELECT 1 FROM pg_roles x WHERE x.oid = ANY (pol.polroles)
               AND x.rolname IN ('pmis_definer', 'pmis_reset_owner', 'pmis_identity_owner', 'pmis_migrator')
               AND EXISTS (SELECT 1 FROM pg_roles s WHERE s.rolname = replace(x.rolname, 'pmis_', 'sham_'))) LOOP
    SELECT string_agg(quote_ident(trim(v)), ', ') INTO pol_roles FROM unnest(string_to_array(r.roles, ', ')) v;
    EXECUTE format('ALTER POLICY %I ON %s TO %s', r.polname, r.tbl, pol_roles); n := n + 1;
  END LOOP;
  RETURN n;
END $$;

REVOKE ALL ON FUNCTION public.ren_sham_sweep() FROM PUBLIC;

SELECT public.ren_sham_sweep();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer')
     AND EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proowner = 'pmis_definer'::regrole) THEN
    RAISE EXCEPTION '9403: a public function is still owned by the pmis_definer alias after the sweep';
  END IF;
END $$;
