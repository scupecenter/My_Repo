-- 4386_holder_of: U-20, one answer to "who holds it now, and who acts for them". Additive. No table, no policy, no permission key.
-- Mirror: db/sql/4386_holder_of.sql (kept byte-identical to prisma/migrations/4386_holder_of/migration.sql).
--
-- holder_of(p_kind, p_ref) returns the current holder of one thing, the person who covers for them today, and why. It reads, it never changes anything.
--   kinds: task (task_instances), register_record (register_records), daily_plan (daily_plans, the region claim)
--   holder: task = rsn_task_on (the person who claimed it, or the one eligible person; NULL when several may act), register_record and daily_plan = the claim
--           (ball_in_court_user_id / claimed_by). state is 'claimed' (a person claimed it), 'eligible' (nobody claimed it, one person can act) or 'open'.
--   available: false when the holder has an absence today (rsn_absence_on) or the account is suspended, disabled or deleted. why = 'absent' or 'inactive'.
--   cover: only when the holder is not available: the person of the oldest effective delegation the holder made to one user (deleg_effective), cover_why 'delegate'.
--          No cover is a visible answer (cover_id NULL), not a guess. The approver stand-in prompt has no store yet, so it is not read here.
-- The region of the thing is checked with app_region_check, so a caller outside the region gets no row.
CREATE OR REPLACE FUNCTION holder_of(p_kind text, p_ref uuid) RETURNS TABLE (
  kind text, ref uuid, holder_id uuid, holder_name text, state text, available boolean, why text, cover_id uuid, cover_name text, cover_why text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE h uuid; st text := 'open'; ok boolean := true; w text; cv uuid; cw text; d date := public.cal_today(); reg integer; pinned uuid; found boolean := false;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_ref IS NULL OR p_kind IS NULL THEN RETURN; END IF;

  IF p_kind = 'task' THEN
    SELECT t.region_id, t.ball_in_court_user_id INTO reg, pinned FROM public.task_instances t WHERE t.id = p_ref;
    found := FOUND;
    IF found THEN
      IF NOT public.app_region_check(reg) THEN RETURN; END IF;
      h := public.rsn_task_on(p_ref);
      st := CASE WHEN pinned IS NOT NULL THEN 'claimed' WHEN h IS NOT NULL THEN 'eligible' ELSE 'open' END;
    END IF;
  ELSIF p_kind = 'register_record' THEN
    SELECT r.region_id, r.ball_in_court_user_id INTO reg, pinned FROM public.register_records r WHERE r.id = p_ref;
    found := FOUND;
    IF found THEN
      IF reg IS NOT NULL AND NOT public.app_region_check(reg) THEN RETURN; END IF;
      h := pinned;
      st := CASE WHEN pinned IS NOT NULL THEN 'claimed' ELSE 'open' END;
    END IF;
  ELSIF p_kind = 'daily_plan' THEN
    SELECT p.region_id, p.claimed_by INTO reg, pinned FROM public.daily_plans p WHERE p.id = p_ref;
    found := FOUND;
    IF found THEN
      IF NOT public.app_region_check(reg) THEN RETURN; END IF;
      h := pinned;
      st := CASE WHEN pinned IS NOT NULL THEN 'claimed' ELSE 'open' END;
    END IF;
  ELSE
    RETURN;
  END IF;
  IF NOT found THEN RETURN; END IF;

  IF h IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = h AND (u.status IN ('suspended', 'disabled') OR u.deleted_at IS NOT NULL)) THEN
      ok := false; w := 'inactive';
    ELSIF public.rsn_absence_on(h, d) IS NOT NULL THEN
      ok := false; w := 'absent';
    END IF;
    IF NOT ok THEN
      SELECT x.target_user_id INTO cv FROM public.delegations x
       WHERE x.from_user_id = h AND x.target_kind = 'user' AND x.target_user_id IS NOT NULL AND public.deleg_effective(x.id)
         AND EXISTS (SELECT 1 FROM public.users c WHERE c.id = x.target_user_id AND c.status = 'active' AND c.deleted_at IS NULL)
       ORDER BY x.created_at, x.id LIMIT 1;
      IF cv IS NOT NULL THEN cw := 'delegate'; END IF;
    END IF;
  END IF;

  RETURN QUERY SELECT p_kind, p_ref, h, (SELECT u.display_name FROM public.users u WHERE u.id = h), st, ok, w, cv, (SELECT u.display_name FROM public.users u WHERE u.id = cv), cw;
END $$;

DO $$
BEGIN
  ALTER FUNCTION holder_of(text, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION holder_of(text, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION holder_of(text, uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION holder_of(text, uuid) TO pmis_app;
  END IF;
END $$;
