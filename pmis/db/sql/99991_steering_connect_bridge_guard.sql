-- 99991_steering_connect_bridge_guard: Connect-bridge FK and triggers for 12340.
-- Mirror: db/sql/99991_steering_connect_bridge_guard.sql (kept byte-identical).
--
-- Migration 12340_steering_committee replays before 2120_meetings in
-- lexicographic order, so connect_meetings / connect_meeting_participants /
-- connect_meeting_decisions do not exist yet when 12340 runs on a fresh
-- install. 12340 therefore creates steering_meeting_links without the
-- meeting FK and creates the Connect triggers only when the tables already
-- exist (upgraded database). This guard, sorting after every Connect
-- migration, adds the FK and (re)creates the four triggers unconditionally.
-- It defines no function, policy or table, so the 9997 policy sweep and the
-- 9998 definer-door patch stay final.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'steering_meeting_links_meeting_id_fkey'
                   AND conrelid = 'public.steering_meeting_links'::regclass) THEN
    ALTER TABLE public.steering_meeting_links
      ADD CONSTRAINT steering_meeting_links_meeting_id_fkey
      FOREIGN KEY (meeting_id) REFERENCES public.connect_meetings (id) ON DELETE CASCADE;
  END IF;
END $$;

DROP TRIGGER IF EXISTS steering_meeting_minutes_capture ON public.connect_meetings;
CREATE TRIGGER steering_meeting_minutes_capture AFTER UPDATE OF minutes ON public.connect_meetings
  FOR EACH ROW EXECUTE FUNCTION steering_meeting_minutes_trigger();

DROP TRIGGER IF EXISTS steering_meeting_cancel_sync ON public.connect_meetings;
CREATE TRIGGER steering_meeting_cancel_sync AFTER UPDATE OF status ON public.connect_meetings
  FOR EACH ROW WHEN (OLD.status = 'scheduled' AND NEW.status = 'cancelled')
  EXECUTE FUNCTION steering_meeting_cancel_trigger();

DROP TRIGGER IF EXISTS steering_meeting_participant_guard ON public.connect_meeting_participants;
CREATE TRIGGER steering_meeting_participant_guard BEFORE INSERT ON public.connect_meeting_participants
  FOR EACH ROW EXECUTE FUNCTION steering_meeting_participant_guard();

DROP TRIGGER IF EXISTS steering_meeting_decision_guard ON public.connect_meeting_decisions;
CREATE TRIGGER steering_meeting_decision_guard BEFORE INSERT ON public.connect_meeting_decisions
  FOR EACH ROW EXECUTE FUNCTION steering_meeting_decision_guard();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('steering_connect_bridge_guard_applied', 'setting', 'steering.committee',
        jsonb_build_object('migration', 99991, 'guard_for', 12340),
        'Connect-bridge FK and triggers for steering_meeting_links added after the Connect tables exist (migration 99991 guard for 12340).');
