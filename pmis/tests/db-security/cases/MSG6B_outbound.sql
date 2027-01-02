-- MSG-1 GAP-6b: the outbound trigger function of migration 2891 is definer-only.

-- @case MSG6B-01
-- @title The application role cannot call the outbound trigger function directly
-- @category outbound
-- @expect error 42501 permission denied for function
SELECT meeting_events_outbound();
-- @end
