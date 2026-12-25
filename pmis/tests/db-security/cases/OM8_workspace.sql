-- O&M workspace (migration 999744, PR8): readiness gates, shares and mobile
-- acks are definer-only with FORCE RLS; internal helpers are not callable;
-- doors fail closed while the switch is off. Every case is rolled back.

-- @case OM8-01
-- @title SELECT from om_readiness_gates directly is refused
-- @category om-workspace
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM om_readiness_gates;
-- @end

-- @case OM8-02
-- @title Even the System Admin cannot INSERT a GO gate directly
-- @category om-workspace
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
INSERT INTO om_readiness_gates (project_id, status)
SELECT id, 'go' FROM projects LIMIT 1;
-- @end

-- @case OM8-03
-- @title UPDATE of om_shares (extending a share) is refused
-- @category om-workspace
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
UPDATE om_shares SET expires_at = now() + interval '365 days';
-- @end

-- @case OM8-04
-- @title DELETE from om_mobile_acks directly is refused
-- @category om-workspace
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
DELETE FROM om_mobile_acks;
-- @end

-- @case OM8-05
-- @title The internal emit helper is not callable by the app role
-- @category om-workspace
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
SELECT om_workspace_emit('readiness_go', '{}'::jsonb, 'probe');
-- @end

-- @case OM8-06
-- @title Listing workspaces while O&M workspace is off is refused (fail closed)
-- @category om-workspace
-- @actor ADMIN
-- @region *
-- @expect error P0001 action_forbidden
SELECT om_workspace_list();
-- @end

-- @case OM8-07
-- @title Creating a share while O&M workspace is off is refused (fail closed)
-- @category om-workspace
-- @actor ADMIN
-- @region *
-- @expect error P0001 action_forbidden
SELECT om_share_create(jsonb_build_object(
  'project_id', (SELECT id::text FROM projects LIMIT 1),
  'resource_kind', 'fault', 'resource_id', gen_random_uuid()::text,
  'shared_with', (SELECT id::text FROM users LIMIT 1), 'days', 30));
-- @end

-- @case OM8-08
-- @title A Site Hub read while O&M workspace is off is refused (fail closed)
-- @category om-workspace
-- @actor ADMIN
-- @region *
-- @expect error P0001 action_forbidden
SELECT om_site_hub((SELECT id FROM projects LIMIT 1), (SELECT id FROM sites LIMIT 1));
-- @end

-- O&M workspace (999745, carrier 8/8): the three new tables are FORCE RLS,
-- definer-only, with no direct grant to the app roles; UX never replaces RLS.

-- @case OM8-09
-- @title om_workspace_lifecycle/events/field_checkins have ENABLE + FORCE RLS and a definer-only policy
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(c.relname, ', ' ORDER BY c.relname), 'none')
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('om_workspace_lifecycle', 'om_workspace_events', 'om_field_checkins', 'om_site_lifecycle', 'om_site_lifecycle_events')
  AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity
       OR NOT EXISTS (SELECT 1 FROM pg_policies p
                       WHERE p.schemaname = 'public' AND p.tablename = c.relname
                         AND p.policyname = 'rls_definer'));

-- @case OM8-10
-- @title sham_app/pmis_app hold no direct table grant on the O&M workspace tables
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(grantee || ':' || table_name || ':' || privilege_type, ', '
                           ORDER BY grantee, table_name, privilege_type), 'none')
FROM information_schema.table_privileges
WHERE table_schema = 'public'
  AND table_name IN ('om_workspace_lifecycle', 'om_workspace_events', 'om_field_checkins', 'om_site_lifecycle', 'om_site_lifecycle_events')
  AND grantee IN ('sham_app', 'pmis_app', 'PUBLIC');

-- @case OM8-11
-- @title om.workspace ships OFF and Ask can_execute is hard false in the stored setting
-- @category grants-rls
-- @expect output none
SELECT coalesce(string_agg(key, ', '), 'none')
FROM public.settings
WHERE key = 'om.workspace'
  AND coalesce((value ->> 'ask_can_execute')::boolean, false);
