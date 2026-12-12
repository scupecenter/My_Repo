-- 9155_settings_readers_wired (contract 0.15.9155): P-18 wiring, every settings read goes through the central reader.
-- Mirror: db/sql/9155_settings_readers_wired.sql (kept byte-identical).
--
-- 9153 added settings_effective. Hundreds of SQL functions still read `FROM settings WHERE key = ...` directly. This adds:
--   1. The view settings_eff: the same columns as `settings` (key, value, description, updated_by, updated_at), one row per key
--      held by the global table or by any scoped layer, with `value` replaced by the effective value for the caller (user,
--      device, project, global, system; security-guarding keys skip user and device, see settings_layer_locked). With no actor,
--      device or project in the session, and no scoped row, every column equals the `settings` row. The view runs with its
--      owner's rights (pmis_definer), so a reader needs only SELECT on the view, which goes to the roles that already read
--      `settings`. `settings_scoped` stays closed to pmis_app.
--   2. settings_rewire_readers(): rewrites, in place, every function in schema public that READS the settings table (a FROM or
--      JOIN, not followed by FOR UPDATE or FOR SHARE) so that it reads settings_eff instead. Functions that WRITE the table
--      (INSERT, UPDATE, DELETE, LOCK, TRUNCATE) are left alone, because a door that edits the global layer must read the global
--      layer, never a user's own override. The settings_* family itself is left alone. Immutable functions are left alone.
--      The getters that feed the settings EDIT forms (names ending _json, _state or _get) are left on the global table too:
--      an admin who opens a settings screen must see, and save back, the global value, never an effective override. The runtime
--      readers (the *_cfg, *_value, *_enabled, *_notify, *_tick and similar functions) read the effective value.
--      After each rewrite a hard guard fails the migration if the new body still names the table as `settings.<column>`
--      (a qualified reference the view swap would leave dangling); the same guard runs on every later call.
--      The rewrite is idempotent and keeps owner, privileges and every function option. It returns the number of functions it
--      changed. A migration that adds a new settings reader ends with `SELECT settings_rewire_readers();`.
--   3. The call, once, at the end of this migration.
-- No new table, role, permission key or grant on a table. No behaviour change when no scoped value exists.

CREATE OR REPLACE VIEW settings_eff AS
SELECT k.key,
       public.settings_effective(k.key, s.value) AS value,
       s.description,
       s.updated_by,
       s.updated_at
FROM (SELECT key FROM public.settings UNION SELECT key FROM public.settings_scoped) k
LEFT JOIN public.settings s ON s.key = k.key;

ALTER VIEW settings_eff OWNER TO pmis_definer;
REVOKE ALL ON settings_eff FROM PUBLIC;
GRANT SELECT ON settings_eff TO pmis_definer;
-- Every role that may read `settings` today may read the view (the doors owned by the identity, reset and definer roles, the API role).
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(a.grantee)) END AS rolname
    FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.oid = 'public.settings'::regclass AND a.privilege_type = 'SELECT'
  LOOP
    EXECUTE format('GRANT SELECT ON public.settings_eff TO %s', r.rolname);
    -- A view checks function privileges as the CALLER, not the view owner: every role that reads the view also needs to run the
    -- (definer) function it calls. Same roles as the SELECT grant above, so nobody gains a read they did not have.
    IF r.rolname <> 'PUBLIC' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.settings_effective(text, jsonb) TO %s', r.rolname); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON public.settings_eff TO pmis_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION settings_rewire_readers() RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
  r record;
  def text;
  newdef text;
  n integer := 0;
  rd constant text := '(\mFROM|\mJOIN)(\s+)(public\.)?settings(\M)(?![^;]*\mFOR\s+(UPDATE|SHARE|NO\s+KEY))';
  wr constant text := '(INSERT\s+INTO|\mUPDATE|DELETE\s+FROM|LOCK\s+TABLE|TRUNCATE)\s+(ONLY\s+)?(public\.)?settings\M';
BEGIN
  FOR r IN
    SELECT p.oid, p.proname, p.prosrc
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prokind IN ('f', 'p')
      AND p.provolatile <> 'i'
      AND p.proname NOT LIKE 'settings\_%'
      AND p.proname NOT LIKE 'admin\_%scoped\_setting'
      AND p.proname !~ '(_json|_state|_get)$'
      AND p.prosrc ~* rd
      AND p.prosrc !~* wr
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    def := pg_get_functiondef(r.oid);
    newdef := regexp_replace(def, rd, '\1\2public.settings_eff', 'gi');
    IF newdef <> def THEN
      IF newdef ~* '\msettings\.[a-z_]' THEN
        RAISE EXCEPTION 'settings_rewire_readers: % still names the settings table as settings.<column> after the rewrite; give the table an alias in that function first', r.proname;
      END IF;
      EXECUTE newdef;
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION settings_rewire_readers() FROM PUBLIC;

DO $$
DECLARE n integer;
BEGIN
  n := public.settings_rewire_readers();
  RAISE NOTICE '9155: % functions now read settings through settings_eff', n;
END $$;
