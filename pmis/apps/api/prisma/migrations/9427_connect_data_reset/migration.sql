-- 9427_connect_data_reset: the data reset plan covers the nine tables of the Connect program (M1 messaging, M3 meetings, M7 status).
-- Additive, no permission or grant of an application role changes. All nine are KEEP, with the other communication between users and personal
-- preferences (messages, message_threads, announcements, saved views): message_attachments, message_links, message_versions, message_reads,
-- message_thread_prefs (2100, 2110), connect_meetings, connect_meeting_participants, connect_meeting_decisions (2120) and user_presence (2120).
-- A meeting's site link is ON DELETE SET NULL, so a reset that removes sites leaves the meeting. pmis_reset_owner gets SELECT and UPDATE, as on
-- every other kept table (the reset role takes its table locks and writes the row guard).

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''connect_meetings''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''message_attachments'', ''message_links'', ''message_versions'', ''message_reads'', ''message_thread_prefs'', ''connect_meetings'', ''connect_meeting_participants'', ''connect_meeting_decisions'', ''user_presence''');
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.message_attachments, public.message_links, public.message_versions, public.message_reads, public.message_thread_prefs,
  public.connect_meetings, public.connect_meeting_participants, public.connect_meeting_decisions, public.user_presence TO pmis_reset_owner;
