-- OM8 (999760): no parallel delivery queue exists; connector doors are
-- permission-guarded, poison rows report through automation_event_outbox
-- alone, and entity deletion goes through its audited door only.

-- @case OM8-01
-- @title SELECT from om_noc_events directly is refused
-- @category om-connector-packages
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM om_noc_events;
-- @end

-- @case OM8-02
-- @title Even the System Admin cannot DELETE om_noc_events directly
-- @category om-connector-packages
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
DELETE FROM om_noc_events;
-- @end

-- @case OM8-03
-- @title Unmapped list door refuses a caller with no session or job
-- @category om-connector-packages
-- @actor none
-- @expect error 42501 requires a session or a job
SELECT om_connector_unmapped_list();
-- @end

-- @case OM8-04
-- @title Poison-row Outbox door refuses a caller with no session or job
-- @category om-connector-packages
-- @actor none
-- @expect error 42501 requires a session or a job
SELECT om_connector_consume_failed('{"dedupe_key":"probe","topic":"om.alarms","error":"probe"}'::jsonb);
-- @end

-- @case OM8-05
-- @title Entity delete door refuses a caller with no session or job
-- @category om-connector-packages
-- @actor none
-- @expect error 42501 requires a session or a job
SELECT om_ops_delete('{"entity":"noc_event","id":"00000000-0000-0000-0000-000000000001","reason":"probe"}'::jsonb);
-- @end

-- @case OM8-06
-- @title System Admin reads the unmapped queue through its door (positive)
-- @category om-connector-packages
-- @actor ADMIN
-- @region *
-- @expect ok
SELECT om_connector_unmapped_list();
-- @end
