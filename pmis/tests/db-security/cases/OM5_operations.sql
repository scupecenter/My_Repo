-- O&M operations (migration 999741, PR5): om_faults, om_fault_events and
-- om_platform_scope are definer-only with FORCE RLS. No app role may read or
-- write them directly, not even the System Admin; the only way in is the
-- om_fault_* doors, which check the actor, project membership and custody
-- scope. The internal helpers are not callable by the app role. Every case
-- is rolled back.

-- @case OM5-01
-- @title SELECT from om_faults directly is refused
-- @category om-operations
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM om_faults;
-- @end

-- @case OM5-02
-- @title Even the System Admin cannot INSERT into om_faults directly
-- @category om-operations
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
INSERT INTO om_faults (project_id, kind, domain, title, sla_response_due, sla_restore_due)
SELECT id, 'EM', 'grid_power', 'forged', now(), now() FROM projects LIMIT 1;
-- @end

-- @case OM5-03
-- @title UPDATE of om_faults directly (closing a fault) is refused
-- @category om-operations
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
UPDATE om_faults SET status = 'closed';
-- @end

-- @case OM5-04
-- @title DELETE from om_fault_events (rewriting history) is refused
-- @category om-operations
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
DELETE FROM om_fault_events;
-- @end

-- @case OM5-05
-- @title SELECT from om_platform_scope directly is refused
-- @category om-operations
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM om_platform_scope;
-- @end

-- @case OM5-06
-- @title The internal scope helper is not callable by the app role
-- @category om-operations
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT om_scope_check('notifications', NULL, NULL, NULL);
-- @end

-- @case OM5-07
-- @title The internal emit helper is not callable by the app role
-- @category om-operations
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
SELECT om_emit('reported', NULL, '{}'::jsonb);
-- @end

-- @case OM5-08
-- @title Creating a fault while O&M is off is refused (fail closed)
-- @category om-operations
-- @actor ADMIN
-- @region *
-- @expect error P0001 action_forbidden
SELECT om_fault_create(jsonb_build_object(
  'project_id', (SELECT id::text FROM projects LIMIT 1),
  'kind', 'EM', 'domain', 'grid_power', 'title', 'probe'));
-- @end
