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
