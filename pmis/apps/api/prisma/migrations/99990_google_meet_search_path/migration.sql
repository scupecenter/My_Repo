-- 99990_google_meet_search_path: drop pg_temp from the google_meet definer search_paths (S1).
-- Mirror: db/sql/99990_google_meet_search_path.sql (kept byte-identical).
-- 99989 is merged and must not diverge; this later migration tightens its functions in place.

ALTER FUNCTION public.google_meet_meeting_actor_ok(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.google_meet_meeting_begin(uuid, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.google_meet_meeting_mark(uuid, jsonb, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.google_meet_meeting_get(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.google_meet_connection_record(jsonb, text) SET search_path = pg_catalog, public;

-- Same S1 tightening for the definer functions merged after this carrier was cut:
-- 99975 report export PDF activation and 99986 Teams Graph complete keep pg_temp in
-- their search_paths; drop it in place here (both merged, neither may diverge).
ALTER FUNCTION public.pmo_export_settings_json() SET search_path = pg_catalog, public;
ALTER FUNCTION public.pdf_engine_cfg() SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_save_pmo_export_settings(text, text, integer, integer, boolean, boolean, text, integer, boolean, text, boolean) SET search_path = pg_catalog, public;
ALTER FUNCTION public.teams_meeting_actor_ok(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.teams_meeting_begin(uuid, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.teams_meeting_mark(uuid, jsonb, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.teams_meeting_sync_mark(uuid, jsonb, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.teams_meeting_get(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.teams_connection_record(jsonb, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.teams_queued(integer) SET search_path = pg_catalog, public;
ALTER FUNCTION public.teams_message_mark_job(uuid, text, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.teams_queue_event(text, text, text, text, text, jsonb) SET search_path = pg_catalog, public;
ALTER FUNCTION public.teams_decision_event() SET search_path = pg_catalog, public;
ALTER FUNCTION public.teams_meeting_event() SET search_path = pg_catalog, public;

-- Same S1 tightening for the PMO plan-cycle definer functions merged in #1399
-- (12527_pmo_plan_cycle keeps pg_temp in their search_paths; merged, must not diverge).
ALTER FUNCTION public.pmo_cycle_cfg() SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_cycle_has_role(uuid, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_cycle_advisor_exists() SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_cycle_is_specialist(uuid, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_cycle_assignment_covers(uuid, text, uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_cycle_is_specialist_for(uuid, text, uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_cycle_is_pmo(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_cycle_notify(uuid, text, text, text, integer) SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_cycle_event(uuid, text, text, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.dp_set_row_needs(integer, date, uuid, jsonb) SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_cycle_generate(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.dp_generate_requests(integer, date) SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_cycle_reflect(public.pmo_requests) SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_cycle_evidence_ok(public.pmo_requests) SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_request_transition(uuid, text, text, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_requests_json(text, text) SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_assignment_letter(uuid) SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_requests_dashboard() SET search_path = pg_catalog, public;
ALTER FUNCTION public.pmo_cycle_settings_json() SET search_path = pg_catalog, public;
ALTER FUNCTION public.admin_set_pmo_cycle_settings(jsonb, text, integer) SET search_path = pg_catalog, public;
