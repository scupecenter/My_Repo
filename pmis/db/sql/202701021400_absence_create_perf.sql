-- 202701021400_absence_create_perf (#4267): recording an absence answers inside the
-- 30 s request-transaction budget again, with the same rules, recipients and
-- counts as 0140/139. POST /absences took 18-23 s on CI under the parallel
-- suites (the note in test/manual-links-steering-absence-9919.test.ts) and
-- past 30 s the transaction timeout answers 500 internal_error: both absence
-- creates of that file failed that way on this carrier (run 51564336122) and
-- on an unrelated branch (run 51558852012), after the same creates had timed
-- out inside the 30 s test budget on main (run 51529884329). The cost is
-- per-row function work over the shared tables, not the insert:
--   1. rsn_leads_person built the lead's whole region list (the reassign
--      grant and the Sites scope for every region) and re-read the person's
--      regions on every call. It now checks only the regions that decide
--      the answer: the person's own regions, or every region when the
--      person has none or all of them (only an all-regions lead, or a
--      System Admin, leads such a person -- the 0140 rule, unchanged).
--   2. rsn_visible_absences called rsn_leads_person for every absence row,
--      so the read-back of one created absence walked the whole table with
--      a permission walk per row. A System Admin (or an all-regions lead)
--      now reads the table directly, a caller who leads nobody reads only
--      their own rows, and a regional lead's visible people are resolved
--      once per distinct person, not once per absence.
--   3. rsn_notify_absence re-read the absent person's regions inside
--      rsn_leads_person for every candidate lead. The regions are read
--      once and each candidate is checked on those regions alone; the
--      candidate pre-filter, the System Admin fallback and the notice
--      itself are unchanged.
--   4. rsn_open_task_counts joined every open task to its definition and
--      called rsn_task_on on each match, including tasks pinned to the
--      person, where rsn_task_on can only answer that person (open state
--      and a visible region are already checked). Pinned tasks are now
--      counted on the (state, ball_in_court_user_id) index, and the
--      candidate-stage scan runs only when the person has candidate
--      stages at all; the count is the same number.
-- No table, no policy, no permission, no default and no recipient changes:
-- four existing functions are replaced in place (CREATE OR REPLACE keeps
-- owner and grants), so the 9997 policy sweep and the 9998 definer patch
-- stay final. Numbered 99955 (renumbered from 99955 on 2026-12-24: 99955 is
-- event_coverage_registry (#4397) on main; 99955 verified free on main
-- 77cf8936, on this carrier and in the reservations registry) so it
-- sorts after 9919, 99953 and 99954 and before the 9997/9998 sweeps in
-- lexicographic migration order. The anchors below
-- refuse to overwrite a newer definition of any of the four functions: if a
-- later carrier changed one of these bodies, this migration stops loudly
-- instead of silently restoring the 0140 text.
-- Mirror: apps/api/prisma/migrations/202701021400_absence_create_perf/migration.sql
-- (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  anchor record;
  def text;
BEGIN
  FOR anchor IN
    SELECT * FROM (VALUES
      ('public.rsn_leads_person(uuid,uuid)',
       'DECLARE lr integer[] := public.rsn_lead_regions(p_lead); pr integer[];'),
      ('public.rsn_visible_absences()',
       'WHERE ab.user_id = a OR public.rsn_leads_person(a, ab.user_id)'),
      ('public.rsn_notify_absence(uuid)',
       'AND public.rsn_leads_person(l.id, ab.user_id);'),
      ('public.rsn_open_task_counts(uuid[])',
       'AND public.rsn_task_on(ti.id) = p.uid)'),
      ('public.rsn_task_on(uuid)',
       'IF t.ball_in_court_user_id IS NOT NULL THEN RETURN t.ball_in_court_user_id; END IF;')
    ) AS t(sig, mark)
  LOOP
    def := pg_get_functiondef(anchor.sig::regprocedure);
    IF position('99955' IN def) = 0 AND position(anchor.mark IN def) = 0 THEN
      RAISE EXCEPTION '99955: % no longer carries the 0140 body this migration replaces; rebase the optimisation on the newer definition instead of overwriting it', anchor.sig;
    END IF;
  END LOOP;
END $$;

-- 1. The lead rule, checked on the deciding regions only (see the header).
CREATE OR REPLACE FUNCTION public.rsn_leads_person(p_lead uuid, p_person uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- 99955: same rule as 0140/139; only the deciding regions are checked.
DECLARE pr integer[];
BEGIN
  IF p_lead IS NULL OR p_person IS NULL THEN RETURN false; END IF;
  IF public.app_user_is_system_admin(p_lead) THEN RETURN true; END IF;
  pr := public.rsn_user_regions(p_person);
  IF pr IS NOT NULL AND cardinality(pr) > 0 THEN
    RETURN NOT EXISTS (SELECT 1 FROM unnest(pr) AS r(region_id)
                        WHERE NOT (public.ss_holds_reassign(p_lead, r.region_id)
                                   AND public.wf_user_in_scope(p_lead, r.region_id)));
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.regions)
     AND NOT EXISTS (SELECT 1 FROM public.regions r
                      WHERE NOT (public.ss_holds_reassign(p_lead, r.id)
                                 AND public.wf_user_in_scope(p_lead, r.id)));
END $$;

-- 2. Visible absences without a permission walk per row (see the header).
CREATE OR REPLACE FUNCTION public.rsn_visible_absences() RETURNS SETOF absences
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- 99955: same visible set as 0140/139; resolved once per person, not per row.
DECLARE a uuid := public.app_actor(); lr integer[];
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.app_user_is_system_admin(a) THEN
    RETURN QUERY SELECT ab.* FROM public.absences ab;
    RETURN;
  END IF;
  lr := public.rsn_lead_regions(a);
  IF lr IS NULL THEN
    RETURN QUERY SELECT ab.* FROM public.absences ab;
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.regions)
     AND NOT EXISTS (SELECT 1 FROM public.regions r WHERE NOT (r.id = ANY (lr))) THEN
    RETURN QUERY SELECT ab.* FROM public.absences ab;
    RETURN;
  END IF;
  IF cardinality(lr) = 0 THEN
    RETURN QUERY SELECT ab.* FROM public.absences ab WHERE ab.user_id = a;
    RETURN;
  END IF;
  RETURN QUERY
    SELECT ab.* FROM public.absences ab
    JOIN (SELECT DISTINCT x.user_id, public.rsn_user_regions(x.user_id) AS pr
            FROM public.absences x WHERE x.user_id <> a) p ON p.user_id = ab.user_id
    WHERE p.pr IS NOT NULL AND cardinality(p.pr) > 0 AND p.pr <@ lr
    UNION ALL
    SELECT ab.* FROM public.absences ab WHERE ab.user_id = a;
END $$;

-- 3. The lead notice, with the absent person's regions read once.
CREATE OR REPLACE FUNCTION public.rsn_notify_absence(p_absence uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- grant-gate: internal notice helper; invoked only by ops_save_absence (0140/139) inside the recorder's transaction, EXECUTE revoked from the app role and PUBLIC, never a direct caller surface. 99955: same recipients and notice as 0140/139; the absent person's regions are read once.
DECLARE ab public.absences%ROWTYPE; who text; recipients uuid[]; u uuid; a uuid := public.app_actor(); pr integer[];
BEGIN
  SELECT * INTO ab FROM public.absences WHERE id = p_absence;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT x.display_name || coalesce(' (' || btrim(x.employee_id) || ')', '') INTO who FROM public.users x WHERE x.id = ab.user_id;
  pr := public.rsn_user_regions(ab.user_id);
  SELECT coalesce(array_agg(l.id), ARRAY[]::uuid[]) INTO recipients FROM public.users l
  WHERE l.id <> ab.user_id AND l.id IS DISTINCT FROM a AND l.status = 'active' AND l.deleted_at IS NULL AND NOT l.is_break_glass
    AND NOT public.app_user_is_system_admin(l.id)
    -- cheap pre-filter: someone who holds the reassign grant through an assignment profile, or who has a delegation at all
    AND (EXISTS (SELECT 1 FROM public.user_role_assignments ua
                 JOIN public.user_role_assignment_profiles ap ON ap.assignment_id = ua.id
                 JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
                 JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = 'administer'
                 WHERE ua.user_id = l.id AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
                   AND ('overrides.reassign' = g.module_key OR 'overrides.reassign' LIKE g.module_key || '.%'))
         OR EXISTS (SELECT 1 FROM public.app_user_delegations(l.id)))
    AND (CASE WHEN pr IS NOT NULL AND cardinality(pr) > 0
              THEN NOT EXISTS (SELECT 1 FROM unnest(pr) AS r(region_id)
                                WHERE NOT (public.ss_holds_reassign(l.id, r.region_id)
                                           AND public.wf_user_in_scope(l.id, r.region_id)))
              ELSE EXISTS (SELECT 1 FROM public.regions)
                   AND NOT EXISTS (SELECT 1 FROM public.regions r
                                    WHERE NOT (public.ss_holds_reassign(l.id, r.id)
                                               AND public.wf_user_in_scope(l.id, r.id)))
         END);
  IF cardinality(recipients) = 0 THEN
    SELECT coalesce(array_agg(DISTINCT gm.user_id), ARRAY[]::uuid[]) INTO recipients
    FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
         JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND x.deleted_at IS NULL AND NOT x.is_break_glass
    WHERE gm.user_id IS DISTINCT FROM a AND gm.user_id <> ab.user_id;
  END IF;
  FOREACH u IN ARRAY recipients LOOP
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    VALUES (u, 'in_app', 'absence_alert', 'Absence recorded: ' || coalesce(who, 'a person'),
            coalesce(who, 'A person') || ' is absent (' || ab.kind || ') from ' || ab.from_date || ' to ' || ab.to_date
              || '. Nothing moves automatically: their open tasks stay with them until you keep, reassign or act on them (B12b).', '/absence');
  END LOOP;
  RETURN cardinality(recipients);
END $$;

-- 4. Open-task counts: pinned tasks on their index, candidate stages only
-- when the person has any (see the header).
CREATE OR REPLACE FUNCTION public.rsn_open_task_counts(p_users uuid[]) RETURNS TABLE (user_id uuid, n integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
-- 99955: same count as 0140/139; pinned tasks need no rsn_task_on call.
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY
  WITH p AS (SELECT DISTINCT x.uid, public.rsn_candidate_stages(x.uid) AS st FROM unnest(p_users) x(uid) WHERE x.uid IS NOT NULL)
  SELECT p.uid,
    (SELECT count(*)::integer FROM public.task_instances ti
      WHERE ti.ball_in_court_user_id = p.uid
        AND ti.state IN ('open', 'entry', 'in_review', 'in_approval')
        AND public.app_region_check(ti.region_id))
    + CASE WHEN cardinality(p.st) = 0 THEN 0
           ELSE (SELECT count(*)::integer FROM public.task_instances ti
                  JOIN public.task_definitions td ON td.id = ti.task_def_id
                  WHERE ti.ball_in_court_user_id IS NULL
                    AND td.stage_id = ANY (p.st)
                    AND ti.state IN ('open', 'entry', 'in_review', 'in_approval')
                    AND public.app_region_check(ti.region_id)
                    AND public.rsn_task_on(ti.id) = p.uid)
      END
  FROM p;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'absence_create_perf_applied', 'workflow', NULL,
        jsonb_build_object('migration', 99955,
          'note', 'Absence recording without per-row permission walks: rsn_leads_person checks the deciding regions only, rsn_visible_absences resolves visible people once per person, rsn_notify_absence reads the absent person regions once, rsn_open_task_counts counts pinned tasks on their index; same rules, recipients and counts as 0140/139.'),
        'Absence create performance (migration 99955): the same absence rules, notice recipients and open-task counts without per-row permission walks, so recording an absence answers inside the request budget.'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'absence_create_perf_applied');
