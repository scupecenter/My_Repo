-- 4817_holder_notice_target (contract 0.15.4817, U-20 callers, step 1): the one answer to "who gets the bell for this now". Mirror: apps/api/prisma/migrations/4817_holder_notice_target/migration.sql (kept identical).
--
-- Additive, read only, no table, no policy, no permission key, no role, no access widening. It reads holder_of (4386): the person who gets a reminder or an escalation
-- notice for a task, a register record or a daily plan is the holder when available today, otherwise the cover (oldest effective delegate); when nobody is available it
-- is the holder anyway (the notice is never dropped, it is only redirected when a real cover exists) and `redirected` is false.
--   holder_notice_target(kind, ref) -> kind, ref, target_id, target_name, holder_id, redirected, why
-- Reminder and escalation writers call it in their own changes (notif_escalation_tick, reminder_recipients_checked, idle task alerts), so each behaviour change is reviewed there.
CREATE OR REPLACE FUNCTION holder_notice_target(p_kind text, p_ref uuid) RETURNS TABLE (
  kind text, ref uuid, target_id uuid, target_name text, holder_id uuid, redirected boolean, why text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY
    SELECT h.kind, h.ref,
           CASE WHEN h.holder_id IS NOT NULL AND NOT h.available AND h.cover_id IS NOT NULL THEN h.cover_id ELSE h.holder_id END,
           CASE WHEN h.holder_id IS NOT NULL AND NOT h.available AND h.cover_id IS NOT NULL THEN h.cover_name ELSE h.holder_name END,
           h.holder_id,
           (h.holder_id IS NOT NULL AND NOT h.available AND h.cover_id IS NOT NULL),
           CASE WHEN h.holder_id IS NOT NULL AND NOT h.available AND h.cover_id IS NOT NULL THEN h.why END
    FROM public.holder_of(p_kind, p_ref) h;
END $$;

DO $$
BEGIN
  ALTER FUNCTION holder_notice_target(text, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION holder_notice_target(text, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION holder_notice_target(text, uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION holder_notice_target(text, uuid) TO pmis_app;
  END IF;
END $$;
