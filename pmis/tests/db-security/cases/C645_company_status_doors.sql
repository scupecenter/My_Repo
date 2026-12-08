-- PR #645 (Package C, door rule): the three company status readers of 0880/6009/6010 are SECURITY DEFINER and granted
-- to pmis_app. Each now refuses a session-less call (a signed-in person or a signed job); the writers stay as they were
-- (admin_set_company_status_policy is gated through calc_require_admin). Each case is rolled back.

-- @case CS-01
-- @title company_status_policy_json refuses a session-less call
-- @category company-status-doors
-- @expect error 42501 no signed-in actor
SELECT company_status_policy_json();
-- @end

-- @case CS-02
-- @title company_status_json refuses a session-less call
-- @category company-status-doors
-- @expect error 42501 no signed-in actor
SELECT company_status_json('00000000-0000-0000-0000-000000000000'::uuid);
-- @end

-- @case CS-03
-- @title company_orders_json refuses a session-less call
-- @category company-status-doors
-- @expect error 42501 no signed-in actor
SELECT company_orders_json('00000000-0000-0000-0000-000000000000'::uuid);
-- @end

-- @case CS-04
-- @title The System Admin reads the company status policy
-- @category company-status-doors
-- @actor ADMIN
-- @region *
-- @expect ok
\ctx ADMIN
SELECT company_status_policy_json();
-- @end
