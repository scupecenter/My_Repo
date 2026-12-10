-- 8063: site-level reading of meeting minutes, with an audit row per read (owner decision 2026-12-03: any site viewer reads
-- the minutes of the meetings of a site they can view, and every such read is audited).
-- The RLS of 8059 is unchanged (participants and the organizer only): every site-level read goes through the doors below,
-- each SECURITY DEFINER and each writing one audit_log row per read. "Site viewer" is the same rule the site page itself
-- uses: the session regions cover the site's region (app_region_check on sites.region_id).

-- Can the current actor read this meeting at site level? True when the meeting is linked to a site whose region the
-- session covers. Participants keep the ordinary caller-scoped read of 8059; this door path is the site-level one.
CREATE OR REPLACE FUNCTION public.meeting_site_can_view(p_meeting uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.connect_meetings m JOIN public.sites s ON s.id = m.site_id
    WHERE m.id = p_meeting AND public.app_region_check(s.region_id)
      AND (public.app_actor() IS NOT NULL OR public.app_ctx_get('job_name') IS NOT NULL))  -- door rule: a signed person or a signed job
$$;

-- The meetings of one site for any site viewer (the Site page section): the header of every meeting of the site, with a
-- flag for the caller's own so the page can keep deep-linking those to Connect. One audit row per read of the list.
CREATE OR REPLACE FUNCTION public.meeting_site_minutes_list(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); items jsonb; ids jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.meetings_open() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Meetings are off.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = p_site AND public.app_region_check(s.region_id)) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.'));
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', m.id, 'title', m.title, 'starts_at', m.starts_at, 'ends_at', m.ends_at, 'status', m.status,
           'has_minutes', m.minutes IS NOT NULL AND btrim(m.minutes) <> '', 'minutes_at', m.minutes_at,
           'mine', m.created_by = a OR EXISTS (SELECT 1 FROM public.connect_meeting_participants mp WHERE mp.meeting_id = m.id AND mp.user_id = a)
         ) ORDER BY m.starts_at DESC), '[]'::jsonb),
         coalesce(jsonb_agg(m.id ORDER BY m.starts_at DESC), '[]'::jsonb)
    INTO items, ids
    FROM public.connect_meetings m
   WHERE m.site_id = p_site;
  PERFORM public.log_audit_write('meeting_minutes_site_list', 'site', p_site::text, NULL, jsonb_build_object('meetings', ids), NULL, p_site);
  RETURN items;
END $$;

-- One meeting of a site with its minutes, for any site viewer (the expand on the Site page section). One audit row per read.
CREATE OR REPLACE FUNCTION public.meeting_site_minutes_read(p_meeting uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.meetings_open() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Meetings are off.'));
  END IF;
  IF NOT public.meeting_site_can_view(p_meeting) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The meeting does not exist or is not visible to you.'));
  END IF;
  SELECT jsonb_build_object(
           'id', m.id, 'title', m.title, 'body', m.body, 'site_id', m.site_id,
           'starts_at', m.starts_at, 'ends_at', m.ends_at, 'status', m.status,
           'minutes', m.minutes, 'minutes_at', m.minutes_at,
           'minutes_by', CASE WHEN m.minutes_by IS NULL THEN NULL
                              ELSE jsonb_build_object('id', u.id, 'name', u.display_name) END)
    INTO r
    FROM public.connect_meetings m LEFT JOIN public.users u ON u.id = m.minutes_by
   WHERE m.id = p_meeting;
  PERFORM public.log_audit_write('meeting_minutes_site_read', 'meeting', p_meeting::text, NULL,
    jsonb_build_object('minutes_len', char_length(coalesce(r ->> 'minutes', ''))), NULL,
    (SELECT m2.site_id FROM public.connect_meetings m2 WHERE m2.id = p_meeting));
  RETURN r;
END $$;

-- Grants: the application role reaches the data only through the doors.
GRANT EXECUTE ON FUNCTION public.meeting_site_can_view(uuid) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.meeting_site_minutes_list(uuid) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.meeting_site_minutes_read(uuid) TO pmis_app;

-- Ownership: the doors belong to the definer role (0166 pattern, as 8056 and 8059).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['meeting_site_can_view(uuid)', 'meeting_site_minutes_list(uuid)', 'meeting_site_minutes_read(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END LOOP;
END $$;
