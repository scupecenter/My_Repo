-- Alias owner inventory (#3490 CI fix, migration 9403). Test only: nothing here changes behaviour.
--
-- After 8853 the pmis_definer / pmis_reset_owner / pmis_identity_owner / pmis_migrator roles are NOLOGIN aliases that are members of the sham_* roles.
-- Rights flow sham -> alias only, so an object a later migration leaves with an alias is invisible to the role that really runs the doors and the data
-- reset. ren_sham_sweep() (9403, called first by db/sql/app_grants.sql) moves ownership, copies the rights and rewrites the quoted role names.
-- These cases fail when a migration shipped after the sweep keeps something on an alias and the deployment step did not repair it.
-- When a case fails, the output names the objects.

-- @case RL-ALIAS-01
-- @title No public function is owned by a pmis_* alias (a door owned by the alias runs as the alias and is refused by the sham_definer guards)
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(p.oid::regprocedure::text || ' (' || p.proowner::regrole::text || ')', ', ' ORDER BY p.proname), 'none')
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proowner::regrole::text IN ('pmis_definer', 'pmis_reset_owner', 'pmis_identity_owner', 'pmis_migrator');
-- @end

-- @case RL-ALIAS-02
-- @title Every table right an alias holds is also held by its sham_* role (the data reset checks the sham_reset_owner)
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(DISTINCT c.relname || ':' || a.privilege_type || ' (' || a.grantee::regrole::text || ')', ', ' ORDER BY c.relname || ':' || a.privilege_type || ' (' || a.grantee::regrole::text || ')'), 'none')
FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND a.grantee::regrole::text IN ('pmis_definer', 'pmis_reset_owner', 'pmis_identity_owner', 'pmis_migrator')
  AND NOT has_table_privilege(replace(a.grantee::regrole::text, 'pmis_', 'sham_'), c.oid, a.privilege_type);
-- @end

-- @case RL-ALIAS-03
-- @title No function still compares or names a quoted pmis_* owner role (current_user = 'pmis_reset_owner' never matches after the rename)
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(p.oid::regprocedure::text, ', ' ORDER BY p.proname), 'none')
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proname <> 'ren_sham_sweep'
  AND pg_get_functiondef(p.oid) ~ '''pmis_(definer|reset_owner|identity_owner|migrator)''';
-- @end

-- @case RL-ALIAS-04
-- @title The sweep function is not callable by the application role
-- @category grants-rls
-- @expect output none
SELECT CASE WHEN has_function_privilege('sham_app', 'public.ren_sham_sweep()', 'EXECUTE') OR has_function_privilege('pmis_app', 'public.ren_sham_sweep()', 'EXECUTE')
            THEN 'callable' ELSE 'none' END;
-- @end

-- @case RL-INV-12
-- @title The intake and field-form tables take no direct INSERT, UPDATE, DELETE or TRUNCATE from sham_app or pmis_app (writes only through the intake_* and field_form_submit doors)
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(t || ':' || r || ':' || p, ', ' ORDER BY t, r, p), 'none')
FROM (VALUES ('field_form_submissions'), ('field_form_photos'), ('field_form_qc_points'), ('intake_forms'), ('intake_submissions')) x(t)
CROSS JOIN (VALUES ('sham_app'), ('pmis_app')) y(r)
CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) z(p)
WHERE has_table_privilege(r, 'public.' || t, p);
-- @end
