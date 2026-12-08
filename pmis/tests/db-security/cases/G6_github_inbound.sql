-- GitHub inbound (migration 4263): the public webhook doors are granted to the application role but run only as the
-- signed github_inbound job (door rule: no person on the webhook path; the API verifies the delivery signature first).
-- Every case is rolled back.

-- @case GH-DOOR-01
-- @title github_repo_for_full_name with no context is refused
-- @category github-inbound
-- @expect error 42501 signed job
SELECT github_repo_for_full_name('acme/widgets');
-- @end

-- @case GH-DOOR-02
-- @title github_event_seen with a job of another name is refused
-- @category github-inbound
-- @expect error 42501 signed job
\ctx JOB job=audit_integrity_check
SELECT github_event_seen('d1', gen_random_uuid(), 'pull_request', 'opened', 1);
-- @end

-- @case GH-DOOR-03
-- @title github_event_mark with no context is refused
-- @category github-inbound
-- @expect error 42501 signed job
SELECT github_event_mark('d1', true, 'done');
-- @end

-- @case GH-DOOR-04
-- @title github_link_upsert with no context is refused
-- @category github-inbound
-- @expect error 42501 signed job
SELECT github_link_upsert('{}'::jsonb);
-- @end

-- @case GH-DOOR-05
-- @title github_link_ci with no context is refused
-- @category github-inbound
-- @expect error 42501 signed job
SELECT github_link_ci(gen_random_uuid(), 1, 'success');
-- @end

-- @case GH-DOOR-06
-- @title github_repo_for_full_name as the signed github_inbound job passes the gate (unknown repository: NULL)
-- @category github-inbound
-- @expect ok
\ctx JOB job=github_inbound
SELECT github_repo_for_full_name('acme/widgets');
-- @end

-- @case GH-DOOR-07
-- @title github_event_seen as the signed github_inbound job passes the gate (the foreign key refuses the unknown repo, after the gate)
-- @category github-inbound
-- @expect error 23503
\ctx JOB job=github_inbound
SELECT github_event_seen('d1', gen_random_uuid(), 'pull_request', 'opened', 1);
-- @end

-- @case GH-DOOR-08
-- @title github_link_ci as the signed github_inbound job passes the gate (no link to update: NULL)
-- @category github-inbound
-- @expect ok
\ctx JOB job=github_inbound
SELECT github_link_ci(gen_random_uuid(), 1, 'success');
-- @end
