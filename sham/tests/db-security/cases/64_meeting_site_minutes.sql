-- 2121: site-level reading of meeting minutes (owner decision 2026-12-03: any site viewer reads the minutes of the meetings
-- of a site they can view; every site-level read writes one audit row). The RLS of 2120 is unchanged: plain reads stay
-- participant-only and the site-level reads go through the audited doors only. MTG_SITE is a meeting of Alice and Bob
-- linked to the region-1 site (SITE_TRI), with minutes; Carol is not a participant.

-- @case MTS-01
-- @title Carol (site viewer, not a participant) still cannot count the site meeting directly
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect output 0
SELECT count(*) FROM connect_meetings WHERE id = '{{MTG_SITE}}';
-- @end

-- @case MTS-02
-- @title Carol lists the meetings of the site through the door and sees the one meeting, flagged not hers
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect output 1
SELECT count(*) FROM jsonb_array_elements(meeting_site_minutes_list('{{SITE_TRI}}'::uuid)) e WHERE (e.value ->> 'mine')::boolean = false;
-- @end

-- @case MTS-03
-- @title Carol reads the minutes of the site meeting through the door
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect output t
SELECT meeting_site_minutes_read('{{MTG_SITE}}'::uuid) ->> 'minutes' = 'Synthetic site minutes';
-- @end

-- @case MTS-04
-- @title The site-level list read writes exactly one audit row for Carol
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect output 1
WITH r AS (SELECT meeting_site_minutes_list('{{SITE_TRI}}'::uuid) AS v)
SELECT count(*) FROM audit_log, r WHERE action = 'meeting_minutes_site_list' AND entity_id = '{{SITE_TRI}}' AND actor_id = '{{CAROL}}'::uuid;
-- @end

-- @case MTS-05
-- @title The site-level minutes read writes exactly one audit row for Carol
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect output 1
WITH r AS (SELECT meeting_site_minutes_read('{{MTG_SITE}}'::uuid) AS v)
SELECT count(*) FROM audit_log, r WHERE action = 'meeting_minutes_site_read' AND entity_id = '{{MTG_SITE}}' AND actor_id = '{{CAROL}}'::uuid;
-- @end

-- @case MTS-06
-- @title A session whose regions do not cover the site is refused the site-level read
-- @category meetings
-- @actor CAROL
-- @region 5
-- @expect error P0001
SELECT meeting_site_minutes_read('{{MTG_SITE}}'::uuid);
-- @end

-- @case MTS-07
-- @title A session whose regions do not cover the site is refused the site-level list
-- @category meetings
-- @actor CAROL
-- @region 5
-- @expect error P0001
SELECT meeting_site_minutes_list('{{SITE_TRI}}'::uuid);
-- @end

-- @case MTS-08
-- @title The application role cannot write meetings directly (unchanged)
-- @category meetings
-- @actor CAROL
-- @region 1
-- @expect error 42501
INSERT INTO connect_meetings (title, starts_at, ends_at, created_by) VALUES ('Injected', now(), now() + interval '1 hour', '{{CAROL}}');
-- @end
