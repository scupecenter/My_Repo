-- O&M FAC/costs (migration 999737, PR7): FAC, retention, cost lines and
-- custody transfers are definer-only with FORCE RLS; internal helpers are
-- not callable; doors fail closed while the switch is off. Rolled back.

-- @case OM7-01
-- @title SELECT from om_fac_certificates directly is refused
-- @category om-fac
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM om_fac_certificates;
-- @end

-- @case OM7-02
-- @title Even the System Admin cannot INSERT an issued FAC directly
-- @category om-fac
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
INSERT INTO om_fac_certificates (project_id, contractor_record_id, custody_holder_id, status)
SELECT id, gen_random_uuid(), (SELECT id FROM users LIMIT 1), 'issued' FROM projects LIMIT 1;
-- @end

-- @case OM7-03
-- @title UPDATE of om_retention_releases (forging a release) is refused
-- @category om-fac
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
UPDATE om_retention_releases SET status = 'released';
-- @end

-- @case OM7-04
-- @title DELETE from om_custody_transfers (rewriting custody) is refused
-- @category om-fac
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
DELETE FROM om_custody_transfers;
-- @end

-- @case OM7-05
-- @title UPDATE of om_cost_lines variance directly is refused
-- @category om-fac
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
UPDATE om_cost_lines SET qty_consumed = qty_issued;
-- @end

-- @case OM7-06
-- @title The internal emit helper is not callable by the app role
-- @category om-fac
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
SELECT om_fac_emit('fac_issued', '{}'::jsonb, 'probe');
-- @end

-- @case OM7-07
-- @title Creating a FAC while O&M FAC is off is refused (fail closed)
-- @category om-fac
-- @actor ADMIN
-- @region *
-- @expect error P0001 action_forbidden
SELECT om_fac_create(jsonb_build_object(
  'project_id', (SELECT id::text FROM projects LIMIT 1),
  'contractor_record_id', gen_random_uuid()::text,
  'custody_holder_id', (SELECT id::text FROM users LIMIT 1)));
-- @end

-- @case OM7-08
-- @title A cost summary while O&M FAC is off is refused (fail closed)
-- @category om-fac
-- @actor ADMIN
-- @region *
-- @expect error P0001 action_forbidden
SELECT om_cost_summary((SELECT id FROM projects LIMIT 1));
-- @end
