-- 3151: put the three SLA calls back into the hourly notif_policy_tick.
-- 3150 (the shared calendar engine) re-creates notif_policy_tick from its 0530 text, which drops the in-place patches of 1560, 1561 and 1562
-- (sla_start_alerts, sla_missing_attachment_alerts, sla_clock_alerts). This applies them again, in the same order, each only if it is missing.
-- Idempotent: a tick that already calls them is left alone. No table, no grant, no data change.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF position('sla_start_alerts' IN def) = 0 THEN
    IF position(E'  -- a level nobody can act on:' IN def) = 0 THEN RAISE EXCEPTION 'notif_policy_tick: the no_holder anchor (0529) was not found'; END IF;
    EXECUTE replace(def, E'  -- a level nobody can act on:', E'  IF enabled THEN PERFORM public.sla_start_alerts(p_now); END IF;\n' || E'  -- a level nobody can act on:');
  END IF;

  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF position('sla_missing_attachment_alerts' IN def) = 0 THEN
    IF position('PERFORM public.sla_start_alerts(p_now);' IN def) = 0 THEN RAISE EXCEPTION 'notif_policy_tick: the sla_start_alerts call was not found'; END IF;
    EXECUTE replace(def, 'PERFORM public.sla_start_alerts(p_now);', 'PERFORM public.sla_start_alerts(p_now); PERFORM public.sla_missing_attachment_alerts(p_now);');
  END IF;

  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF position('sla_clock_alerts' IN def) = 0 THEN
    IF position('PERFORM public.sla_missing_attachment_alerts(p_now);' IN def) = 0 THEN RAISE EXCEPTION 'notif_policy_tick: the sla_missing_attachment_alerts call was not found'; END IF;
    EXECUTE replace(def, 'PERFORM public.sla_missing_attachment_alerts(p_now);', 'PERFORM public.sla_missing_attachment_alerts(p_now); PERFORM public.sla_clock_alerts(p_now);');
  END IF;
END $$;
