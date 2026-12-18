-- Plan row to Work link (PW-1, migrations 1533 to 1535): daily_plan_row_tasks has row security by region and no right for pmis_app; the ticks
-- are written only through dp_row_set_work_type and dp_row_task_set. Alice: CW Team Lead in Tripoli, not a holder of the Matrix row daily_plan.
-- Each case is rolled back. These cases have not been run against a database yet.

-- @case PW-01
-- @title Alice ticks a task on a plan row directly (around the doors, no audit)
-- @category daily-plan
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
INSERT INTO daily_plan_row_tasks (row_id, region_id, task_instance_id) SELECT gen_random_uuid(), 1, gen_random_uuid();
-- @end

-- @case PW-02
-- @title Alice reads the ticked tasks of the plans directly
-- @category daily-plan
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
SELECT count(*) FROM daily_plan_row_tasks;
-- @end

-- @case PW-03
-- @title Alice sets the work type of a row she does not hold
-- @category daily-plan
-- @actor ALICE
-- @region 1
-- @expect error
SELECT dp_row_set_work_type(gen_random_uuid(), 'MS1');
-- @end
