-- 99988_google_meet_search_path: drop pg_temp from the google_meet definer search_paths (S1).
-- Mirror: db/sql/99988_google_meet_search_path.sql (kept byte-identical).
-- 99989 is merged and must not diverge; this later migration tightens its functions in place.

ALTER FUNCTION public.google_meet_meeting_actor_ok(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.google_meet_meeting_begin(uuid, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.google_meet_meeting_mark(uuid, jsonb, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.google_meet_meeting_get(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.google_meet_connection_record(jsonb, text) SET search_path = pg_catalog, public;
