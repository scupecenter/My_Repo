-- 999687_absence_notify_delegation_scan: recording an absence timed out
-- deterministically on a populated database (PR #4417 API check, head
-- 6ba9d21b326d: both absence-delegation tests answered 500 internal_error
-- after every bounded retry, the request transaction hitting its 30 s
-- limit inside POST /absences). Root cause, measured on PostgreSQL 16 with
-- 3004 users and 3001 delegations: rsn_notify_absence took over 163 s.
-- Two quadratic shapes caused it, both fixed here with identical semantics
-- (same recipients, same notices, same return value, same grants/owner):
--   1. app_user_delegations(p_user) evaluated deleg_effective(d.id) for
--      EVERY delegation row before the target match, so one call scanned
--      the whole delegations table (60 ms per user at 3001 delegations)
--      and rsn_notify_absence / ss_holds_reassign / rsn_leads_person call
--      it per candidate user and region. The three target kinds are now
--      three indexed branches (target_user_id / assignment role /
--      group membership) and deleg_effective runs only on delegations
--      that actually target the user (0.2 ms per user, same set).
--   2. rsn_notify_absence let the planner evaluate rsn_leads_person (a
--      per-region permission walk) for every active user before the cheap
--      candidate pre-filter. Candidates are materialised first, exactly
--      as absence_delegation_delegate (9919) already does, and the lead
--      walk runs for candidates alone.
-- Together: rsn_notify_absence 163 s+ -> 0.2 s on the measured data.
-- Sorts after 074 (app_user_delegations), 3032 (rsn_notify_absence) and
-- 9919, and before the 9997 RLS sweep and the 9998 definer patch, so both
-- sweeps stay final. Renumbered 999685 -> 999687 on 2026-12-25 (wave 1
-- union with main f86a6c403213): 999685 keeper is qr_labels in #4456 (one
-- number one owner); 999687 verified free on main f86a6c403213, in the
-- reservations registry, in recent open carriers #4407-#4456 and in
-- open-PR/code search; sorts after 999685/999686 and before 999691.
-- Additive, SAFE TO REPEAT.
-- Mirror: db/sql/999687_absence_notify_delegation_scan.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.app_user_delegations(p_user uuid) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN QUERY
  SELECT d.id FROM public.delegations d
   WHERE d.target_kind = 'user' AND d.target_user_id = p_user AND public.deleg_effective(d.id)
  UNION
  SELECT d.id FROM public.user_role_assignments a
    JOIN public.users u ON u.id = a.user_id AND u.status = 'active'
    JOIN public.delegations d ON d.target_kind = 'role' AND d.target_role_id = a.role_id
   WHERE a.user_id = p_user AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
     AND public.deleg_effective(d.id)
  UNION
  SELECT d.id FROM public.group_members gm
    JOIN public.groups g ON g.id = gm.group_id AND g.is_active
    JOIN public.delegations d ON d.target_kind = 'group' AND d.target_group_id = gm.group_id
   WHERE gm.user_id = p_user AND public.deleg_effective(d.id);
END $$;

CREATE OR REPLACE FUNCTION public.rsn_notify_absence(p_absence uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ab public.absences%ROWTYPE; who text; recipients uuid[]; u uuid; a uuid := public.app_actor();
BEGIN
  SELECT * INTO ab FROM public.absences WHERE id = p_absence;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT x.display_name || coalesce(' (' || btrim(x.employee_id) || ')', '') INTO who FROM public.users x WHERE x.id = ab.user_id;
  WITH cand AS MATERIALIZED (
    SELECT l.id FROM public.users l
    WHERE l.id <> ab.user_id AND l.id IS DISTINCT FROM a AND l.status = 'active' AND l.deleted_at IS NULL AND NOT l.is_break_glass
      AND NOT public.app_user_is_system_admin(l.id)
      AND (EXISTS (SELECT 1 FROM public.user_role_assignments ua
                   JOIN public.user_role_assignment_profiles ap ON ap.assignment_id = ua.id
                   JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
                   JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = 'administer'
                   WHERE ua.user_id = l.id AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
                     AND ('overrides.reassign' = g.module_key OR 'overrides.reassign' LIKE g.module_key || '.%'))
           OR EXISTS (SELECT 1 FROM public.app_user_delegations(l.id)))
  )
  SELECT coalesce(array_agg(cand.id), ARRAY[]::uuid[]) INTO recipients FROM cand
  WHERE public.rsn_leads_person(cand.id, ab.user_id);
  IF cardinality(recipients) = 0 THEN
    SELECT coalesce(array_agg(DISTINCT gm.user_id), ARRAY[]::uuid[]) INTO recipients
    FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
         JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass
    WHERE gm.user_id IS DISTINCT FROM a AND gm.user_id <> ab.user_id;
  END IF;
  FOREACH u IN ARRAY recipients LOOP
    PERFORM public.notify_one(u, 'absence_alert', 'Absence recorded: ' || coalesce(who, 'a person'),
            coalesce(who, 'A person') || ' is absent (' || ab.kind || ') from ' || ab.from_date || ' to ' || ab.to_date
              || '. Nothing moves automatically: their open tasks stay with them until you keep, reassign or act on them (B12b).', '/absence');
  END LOOP;
  RETURN cardinality(recipients);
END $$;

DO $$
BEGIN
  IF position('UNION' IN pg_get_functiondef('public.app_user_delegations(uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'app_user_delegations: the indexed-branch definition was not installed';
  END IF;
  IF position('MATERIALIZED' IN pg_get_functiondef('public.rsn_notify_absence(uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'rsn_notify_absence: the materialised-candidate definition was not installed';
  END IF;
END $$;
