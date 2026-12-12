-- MSG-1 GAP-6a: the outbound trigger function of migration 2890 is definer-only.

-- @case MSG6A-01
-- @title The application role cannot call the outbound trigger function directly
-- @category outbound
-- @expect error 42501 permission denied for function
SELECT msg_sent_event_outbound();
-- @end
