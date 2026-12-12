-- PR #2825 (Package C, door rule): 6021 re-creates pm_schedule_mark_generated (261) with the recurrence carry-over; the
-- re-creation adds the house door rule to the previously ungated definer writer: a signed-in person or a signed job.
-- Its only caller is the request path POST /pm-schedules/{id}/generate. Each case is rolled back.

-- @case PMG-01
-- @title pm_schedule_mark_generated refuses a session-less call
-- @category pm-schedule-door
-- @expect error 42501 no signed-in actor
SELECT pm_schedule_mark_generated('x', '00000000-0000-0000-0000-000000000000'::uuid);
-- @end

-- @case PMG-02
-- @title A signed-in person reaches the function body (unknown schedule id refuses as not_found, not 42501)
-- @category pm-schedule-door
-- @actor ADMIN
-- @region *
-- @expect error P0001
\ctx ADMIN
SELECT pm_schedule_mark_generated('no-such-schedule', '00000000-0000-0000-0000-000000000000'::uuid);
-- @end
