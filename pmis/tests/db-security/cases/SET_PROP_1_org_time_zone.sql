-- The organisation time zone (SET-PROP-1, migration 4873): the two definer readers are doors. A session-less caller
-- (no signed-in actor, no signed job) is refused with 42501; a signed-in actor reads the zone. Every case rolls back.

-- @case OTZ-01
-- @title org_time_zone refuses a session-less caller
-- @category org-time-zone
-- @expect error 42501 no signed-in actor
SELECT org_time_zone();
-- @end

-- @case OTZ-02
-- @title org_time_zone_json refuses a session-less caller
-- @category org-time-zone
-- @expect error 42501 no signed-in actor
SELECT org_time_zone_json();
-- @end

-- @case OTZ-03
-- @title The System Admin reads the zone (positive control)
-- @category org-time-zone
-- @actor ADMIN
-- @region *
-- @expect output Africa/Tripoli
SELECT org_time_zone();
-- @end

-- OTZ-04: job_hours_json() door: session-less 42501, signed-in actor passes
BEGIN;
SELECT public.app_ctx_reset();
DO $$
BEGIN
  PERFORM public.job_hours_json();
  RAISE EXCEPTION 'expected job_hours_json to refuse a session-less call';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
ROLLBACK;

BEGIN;
SELECT public.app_ctx_reset();
SELECT public.app_ctx_sign_in(1, 'ADMIN');
SELECT public.job_hours_json() IS NOT NULL;
ROLLBACK;
