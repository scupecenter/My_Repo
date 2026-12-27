-- OM8 (999760): connector delivery ledger is FORCE RLS definer-only, doors
-- are permission-guarded, and the ledger dead-letters through its own door.

-- @case OM8-01
-- @title SELECT from om_connector_deliveries directly is refused
-- @category om-connector-packages
-- @actor ALICE
-- @region *
-- @expect error 42501 permission denied
SELECT count(*) FROM om_connector_deliveries;
-- @end

-- @case OM8-02
-- @title Even the System Admin cannot INSERT into om_connector_deliveries directly
-- @category om-connector-packages
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
INSERT INTO om_connector_deliveries (dedupe_key, direction, protocol, topic)
VALUES ('probe', 'publish', 'kafka', 'om.alarms');
-- @end

-- @case OM8-03
-- @title DELETE from om_connector_deliveries (erasing dead-letter evidence) is refused
-- @category om-connector-packages
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
DELETE FROM om_connector_deliveries;
-- @end

-- @case OM8-04
-- @title Delivery list door refuses a caller with no session or job
-- @category om-connector-packages
-- @actor none
-- @expect error 42501 requires a session or a job
SELECT om_connector_delivery_list();
-- @end

-- @case OM8-05
-- @title Unmapped list door refuses a caller with no session or job
-- @category om-connector-packages
-- @actor none
-- @expect error 42501 requires a session or a job
SELECT om_connector_unmapped_list();
-- @end

-- @case OM8-06
-- @title System Admin reads the delivery ledger through its door (positive)
-- @category om-connector-packages
-- @actor ADMIN
-- @region *
-- @expect ok
SELECT om_connector_delivery_list();
-- @end
