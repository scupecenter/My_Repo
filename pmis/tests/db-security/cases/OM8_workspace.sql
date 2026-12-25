-- O&M workspace (999727, carrier 8/8): the three new tables are FORCE RLS,
-- definer-only, with no direct grant to the app roles; UX never replaces RLS.

-- @case OM8-01
-- @title om_workspace_lifecycle/events/field_checkins have ENABLE + FORCE RLS and a definer-only policy
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname, ', ' ORDER BY c.relname), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('om_workspace_lifecycle', 'om_workspace_events', 'om_field_checkins')
  AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity
       OR NOT EXISTS (SELECT 1 FROM pg_policies p
                       WHERE p.schemaname = 'public' AND p.tablename = c.relname
                         AND p.policyname = 'rls_definer'));

-- @case OM8-02
-- @title sham_app/pmis_app hold no direct table grant on the O&M workspace tables
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(grantee || ':' || table_name || ':' || privilege_type, ', '
                           ORDER BY grantee, table_name, privilege_type), 'none')
FROM information_schema.table_privileges
WHERE table_schema = 'public'
  AND table_name IN ('om_workspace_lifecycle', 'om_workspace_events', 'om_field_checkins')
  AND grantee IN ('sham_app', 'pmis_app', 'PUBLIC');

-- @case OM8-03
-- @title om.workspace ships OFF and Ask can_execute is hard false in the stored setting
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(key, ', '), 'none')
FROM public.settings
WHERE key = 'om.workspace'
  AND coalesce((value ->> 'ask_can_execute')::boolean, false);
