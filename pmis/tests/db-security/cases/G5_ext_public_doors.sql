-- External integrations (migration 4296): the public SCIM, e-sign-callback and inbound-sync doors are granted to the
-- application role but are reachable only as their signed job (door rule: no person on these endpoints, so the signed
-- job name is the proof; the API verifies the bearer token / webhook signature first). Every case is rolled back.

-- @case EXT-DOOR-01
-- @title scim_upsert with no context is refused (the job gate comes before the on/off check)
-- @category ext-public-doors
-- @expect error 42501 signed .* job
SELECT scim_upsert('{}'::jsonb);
-- @end

-- @case EXT-DOOR-02
-- @title scim_get with a job of another name is refused
-- @category ext-public-doors
-- @expect error 42501 signed .* job
\ctx JOB job=audit_integrity_check
SELECT scim_get('nobody');
-- @end

-- @case EXT-DOOR-03
-- @title scim_list as the signed scim_inbound job passes the gate (fails later: the integration is off)
-- @category ext-public-doors
-- @expect error P0001 action_forbidden
\ctx JOB job=scim_inbound
SELECT scim_list(NULL);
-- @end

-- @case EXT-DOOR-04
-- @title scim_deactivate with no context is refused
-- @category ext-public-doors
-- @expect error 42501 signed .* job
SELECT scim_deactivate('nobody');
-- @end

-- @case EXT-DOOR-05
-- @title scim_groups_json with no context is refused
-- @category ext-public-doors
-- @expect error 42501 signed .* job
SELECT scim_groups_json();
-- @end

-- @case EXT-DOOR-06
-- @title esign_callback as the wrong job is refused
-- @category ext-public-doors
-- @expect error 42501 signed .* job
\ctx JOB job=scim_inbound
SELECT esign_callback('{}'::jsonb);
-- @end

-- @case EXT-DOOR-07
-- @title esign_callback as the signed esign_callback job passes the gate (fails later: the integration is off)
-- @category ext-public-doors
-- @expect error P0001 action_forbidden
\ctx JOB job=esign_callback
SELECT esign_callback('{"status":"completed"}'::jsonb);
-- @end

-- @case EXT-DOOR-08
-- @title sync_event_inbound with no context is refused
-- @category ext-public-doors
-- @expect error 42501 signed .* job
SELECT sync_event_inbound('{"system":"erp"}'::jsonb);
-- @end

-- @case EXT-DOOR-09
-- @title sync_event_inbound as the signed sync_inbound job passes the gate (fails later: the integration is off)
-- @category ext-public-doors
-- @expect error P0001 action_forbidden
\ctx JOB job=sync_inbound
SELECT sync_event_inbound('{"system":"erp"}'::jsonb);
-- @end
