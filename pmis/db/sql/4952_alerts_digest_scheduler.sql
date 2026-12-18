-- 9794: restore the R11 hourly digest hook after 3150 replaced the scheduler.
-- Preserve the installed scheduler, including calendar behavior and existing privileges.
DO $$
DECLARE
  definition text := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  anchor text := '  -- a level nobody can act on:';
  hook text := '  IF enabled THEN PERFORM public.alerts_digest_notify(p_now); END IF;';
BEGIN
  IF (length(definition) - length(replace(definition, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '9794: expected exactly one no-holder anchor in notif_policy_tick';
  END IF;
  IF position('alerts_digest_notify' IN definition) > 0 THEN
    IF position(hook || E'\n' || anchor IN definition) > 0
       AND (length(definition) - length(replace(definition, 'alerts_digest_notify', ''))) = length('alerts_digest_notify') THEN
      RETURN;
    END IF;
    RAISE EXCEPTION '9794: unexpected digest hook in notif_policy_tick';
  END IF;
  EXECUTE replace(definition, anchor, hook || E'\n' || anchor);
END $$;
