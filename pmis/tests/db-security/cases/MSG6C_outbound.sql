-- MSG-1 GAP-6c: the outbound trigger function of migration 2892 is definer-only.

-- @case MSG6C-01
-- @title The application role cannot call the outbound trigger function directly
-- @category outbound
-- @expect error 42501 permission denied for function
SELECT call_logged_event_outbound();
-- @end
