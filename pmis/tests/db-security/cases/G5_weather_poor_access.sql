-- Weather poor-access alerts (migration 9372): weather_poor_access_days is a helper of weather_poor_access_notify and dp_needs_action (both pmis_definer). pmis_app has no
-- EXECUTE on it, so a session cannot read the forecast of every site through it; the notify door still needs the signed job weather_poor_access.
-- ADMIN: the System Admin. ALICE: CW Team Lead in Tripoli. Every case is rolled back.

-- @case WPA-01
-- @title Even the System Admin cannot call weather_poor_access_days directly (helper, no EXECUTE for pmis_app)
-- @category weather-access
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
SELECT * FROM weather_poor_access_days(NULL);
-- @end

-- @case WPA-02
-- @title A person in one region cannot read other regions' forecast risks through weather_poor_access_days
-- @category weather-access
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
SELECT * FROM weather_poor_access_days(2);
-- @end

-- @case WPA-03
-- @title weather_poor_access_notify is refused without the signed job context
-- @category weather-access
-- @actor ADMIN
-- @region *
-- @expect error 42501 job context required
SELECT weather_poor_access_notify();
-- @end

-- @case WPA-04
-- @title weather_poor_access_notify is refused for a signed job with another name
-- @category weather-access
-- @expect error 42501 job context required
\ctx JOB job=audit_integrity_check
SELECT weather_poor_access_notify();
-- @end

-- @case WPA-05
-- @title The signed job weather_poor_access runs the notify (positive control, rolled back)
-- @category weather-access
-- @expect output ok
\ctx JOB via=job job=weather_poor_access
SELECT CASE WHEN weather_poor_access_notify() >= 0 THEN 'ok' ELSE 'no' END;
-- @end

-- @case WPA-06
-- @title dp_needs_action (the flag leg) still works for a person after the helper revoke (positive control)
-- @category weather-access
-- @actor ADMIN
-- @region *
-- @expect output ok
SELECT CASE WHEN dp_needs_action(NULL) ? 'weather' THEN 'ok' ELSE 'no' END;
-- @end

-- @case WPA-07
-- @title weather_poor_access_days: owner pmis_definer, PUBLIC revoked, no EXECUTE for pmis_app
-- @category weather-access
-- @expect output ok
SELECT CASE WHEN NOT p.prosecdef THEN 'not definer' WHEN pg_get_userbyid(p.proowner) <> 'pmis_definer' THEN 'owner'
            WHEN has_function_privilege('public', p.oid, 'EXECUTE') THEN 'public'
            WHEN has_function_privilege('pmis_app', p.oid, 'EXECUTE') THEN 'pmis_app can execute' ELSE 'ok' END
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'weather_poor_access_days';
-- @end
