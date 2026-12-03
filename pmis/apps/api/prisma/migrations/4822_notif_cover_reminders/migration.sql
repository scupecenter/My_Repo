-- 4822_notif_cover_reminders (contract 0.15.4822, U-20 callers, step 2): the approval reminder also reaches the cover of an unavailable holder. Mirror: apps/api/prisma/migrations/4822_notif_cover_reminders/migration.sql (kept identical).
--
-- Today (0530) the reminder goes to the claimant of a waiting level, or to every eligible person when nobody claimed it. When the claimant is on leave (absence today) or the
-- account is not active, the bell rings for a person who cannot act and nobody covers. This adds one more reminder, to the person of the claimant's oldest effective
-- delegation (the same cover holder_of gives, 4386), under the same hours threshold, once per waiting level.
--   * The existing reminders, escalations and idle alerts are unchanged. The claimant still gets theirs.
--   * The cover gets a reminder only when they are in the item's region scope (wf_user_in_scope), so nothing is shown to someone outside it.
--   * No new permission key, role or widening; nobody gains a right, the delegation already exists and is already effective.
--   holder_cover_of(holder, day): internal (definer only, not granted to the app role), the actor-free core of the cover answer: available, why, cover.
--   notif_cover_reminders(now, hours): writes the reminders, returns the count. notif_policy_tick is patched in place (pg_get_functiondef) to call it right after the reminders step.
CREATE OR REPLACE FUNCTION holder_cover_of(p_holder uuid, p_day date) RETURNS TABLE (available boolean, why text, cover_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ok boolean := true; w text; cv uuid;
BEGIN
  IF p_holder IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_holder AND (u.status IN ('suspended', 'disabled') OR u.deleted_at IS NOT NULL)) THEN
    ok := false; w := 'inactive';
  ELSIF public.rsn_absence_on(p_holder, p_day) IS NOT NULL THEN
    ok := false; w := 'absent';
  END IF;
  IF NOT ok THEN
    SELECT x.target_user_id INTO cv FROM public.delegations x
     WHERE x.from_user_id = p_holder AND x.target_kind = 'user' AND x.target_user_id IS NOT NULL AND public.deleg_effective(x.id)
       AND EXISTS (SELECT 1 FROM public.users c WHERE c.id = x.target_user_id AND c.status = 'active' AND c.deleted_at IS NULL)
     ORDER BY x.created_at, x.id LIMIT 1;
  END IF;
  RETURN QUERY SELECT ok, w, cv;
END $$;

CREATE OR REPLACE FUNCTION notif_cover_reminders(p_now timestamptz, p_remind_h integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer := 0;
BEGIN
  INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
  SELECT DISTINCT c.cover_id, 'in_app'::public."NotifyChannel", 'approval_due', 'Approval reminder',
         i.label || ': waiting for your ' || i.kind || ' for more than ' || p_remind_h::text || ' hours. You get it as the cover of ' || coalesce(h.display_name, 'the holder') || '.', i.task_id, i.link
  FROM public.notif_waiting_items() i
  JOIN public.users h ON h.id = i.claimant
  CROSS JOIN LATERAL public.holder_cover_of(i.claimant, public.cal_today()) c
  WHERE i.claimant IS NOT NULL AND i.level_opened_at IS NOT NULL AND i.level_opened_at <= p_now - p_remind_h * interval '1 hour'
    AND NOT c.available AND c.cover_id IS NOT NULL AND c.cover_id <> i.claimant
    AND public.wf_user_in_scope(c.cover_id, i.region_id)
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = c.cover_id AND nt.kind = 'approval_due' AND nt.title = 'Approval reminder'
                    AND nt.link = i.link AND nt.created_at >= i.level_opened_at);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

DO $$
DECLARE def text;
BEGIN
  ALTER FUNCTION holder_cover_of(uuid, date) OWNER TO pmis_definer;
  ALTER FUNCTION notif_cover_reminders(timestamptz, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION holder_cover_of(uuid, date), notif_cover_reminders(timestamptz, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION holder_cover_of(uuid, date), notif_cover_reminders(timestamptz, integer) TO pmis_definer;
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF position('notif_cover_reminders' IN def) = 0 THEN
    IF position('GET DIAGNOSTICS n_rem = ROW_COUNT;' IN def) = 0 THEN RAISE EXCEPTION 'notif_policy_tick: the reminder anchor was not found'; END IF;
    def := replace(def, 'GET DIAGNOSTICS n_rem = ROW_COUNT;', 'GET DIAGNOSTICS n_rem = ROW_COUNT;' || E'\n    n_rem := n_rem + public.notif_cover_reminders(p_now, remind_h);');
    EXECUTE def;
  END IF;
END $$;
