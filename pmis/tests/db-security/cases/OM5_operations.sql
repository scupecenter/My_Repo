-- O&M operations (migration 999724, carrier 5/8): om_tickets, om_noc_events,
-- om_oncall_shifts, om_sla_pauses, om_dispatches, om_pm_plans, om_pm_dues,
-- om_runbooks and om_technician_skills are definer-only with FORCE RLS. No
-- app role may read or write them directly, not even the System Admin; the
-- only way in is the om_ops_* doors, which check the actor, the
-- corrective_work_orders grant and the custody (region) scope. Every case is
-- rolled back.

-- @case OM5-01
-- @title SELECT from om_tickets directly is refused
-- @category om-operations
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM om_tickets;
-- @end

-- @case OM5-02
-- @title Even the System Admin cannot INSERT into om_tickets directly
-- @category om-operations
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
INSERT INTO om_tickets (source_ref, region_id, opened_at) VALUES ('forged', 1, now());
-- @end

-- @case OM5-03
-- @title UPDATE of om_tickets directly (faking SLA state) is refused
-- @category om-operations
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
UPDATE om_tickets SET sla_state = 'MET';
-- @end

-- @case OM5-04
-- @title DELETE from om_sla_pauses (rewriting pause evidence) is refused
-- @category om-operations
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
DELETE FROM om_sla_pauses;
-- @end

-- @case OM5-05
-- @title SELECT from om_pm_plans directly is refused
-- @category om-operations
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM om_pm_plans;
-- @end

-- @case OM5-06
-- @title SELECT from om_oncall_shifts directly is refused
-- @category om-operations
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM om_oncall_shifts;
-- @end

-- @case OM5-07
-- @title Creating a ticket while O&M operations are off is refused (fail closed)
-- @category om-operations
-- @actor ADMIN
-- @region *
-- @expect error 55000 om operations are switched off
SELECT om_ops_ticket_create(jsonb_build_object(
  'source_ref', 'probe', 'region_id', 1,
  'work_order_record_id', gen_random_uuid()::text));
-- @end

-- @case OM5-08
-- @title SLA sweep while O&M operations are off is refused (fail closed)
-- @category om-operations
-- @actor ADMIN
-- @region *
-- @expect error 55000 om operations are switched off
SELECT om_ops_sla_sweep();
-- @end
