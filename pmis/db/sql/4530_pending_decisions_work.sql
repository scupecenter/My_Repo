-- 4530_pending_decisions_work: U-02 pending-decisions list, the kinds the first function does not read: task approvals, register-record approvals, data-intake names and steering-committee submissions. Additive. No table, no policy, no permission key.
-- Mirror: db/sql/4530_pending_decisions_work.sql (kept byte-identical to prisma/migrations/4530_pending_decisions_work/migration.sql).
--
-- pending_decisions_work(p_kinds, p_limit) returns the same shape as pending_decisions(text[], integer) (4385, including total and unavailable) and decides nothing. The API appends its rows to that list.
-- Each kind applies the test its own inbox applies today:
--   task_approval      task_instances in review/approval, in the regions of approvals.view and sites.view, where the caller is the actable holder of the current level
--                      (all_members: an open vote of the caller; otherwise eligible, and the level is pinned to the caller, to nobody, or to someone no longer eligible;
--                      a System Admin sees every task waiting at review or approval, with or without a holder; the requester is the last submitter), as the Approvals inbox (workflow/approvals.service.ts).
--   register_approval  current register_records in entry/review/approval of a register whose view the caller has (its regions, or a global record), with the same actable test
--                      over reg_is_eligible and register_level_voters. Entry-level rows where the caller only enters are not decisions and are left out. A System Admin sees every such record, with or without a holder.
--   import_intake      the pending rows of the data intake queue (intake_staged, status pending), listed one per name as intake_queue lists them; the decision is per row through intake_decide.
--                      Read through the same gate as intake_queue (templates edit for all regions); a System Admin sees all.
--   steering_committee a steering-committee submission (12340) at committee stage, listed only for a caller who may actually vote on it through steering_vote:
--                      chair/member, or sponsor/pmo_secretary when the resolved committee settings let them vote, active and inside their term; or a current
--                      alternate/delegate of such a seat when the settings allow it (and the caller has no voting membership of their own, as steering_vote decides).
--                      A seat that already voted is no longer pending for that caller. Observer/presenter, an expired or suspended member, a non-member and a
--                      System Admin without a seat see nothing: there is no admin bypass, exactly as at the vote door. The door opens that decision file
--                      (/pmo/steering-committee?submission=<id>); the vote itself stays in the steering screen - no second inbox and no second vote. Before
--                      migration 12340 lands the steering tables do not exist and the kind is simply absent (never unavailable).
-- p_limit caps each kind (1 to 200, default 100). `total` is the true count of the kind's actable rows (not capped), repeated on each row. A kind the caller may not read is absent. Any other failure is not hidden: RAISE WARNING with the kind, SQLERRM and SQLSTATE, plus one row with unavailable = true, so the screen shows "source unavailable".
CREATE OR REPLACE FUNCTION pending_decisions_work(p_kinds text[] DEFAULT NULL, p_limit integer DEFAULT 100) RETURNS TABLE (
  kind text, ref uuid, title text, requester_id uuid, requester_name text, requested_at timestamptz, door text, total bigint, unavailable boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim integer := greatest(1, least(coalesce(p_limit, 100), 200)); me uuid := public.app_actor(); ar int[]; sr int[]; adm boolean;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  adm := public.app_user_is_system_admin(me);

  IF p_kinds IS NULL OR 'task_approval' = ANY (p_kinds) THEN
    BEGIN
      ar := public.wf_actor_regions('approvals', 'view');
      sr := public.wf_actor_regions('sites', 'view');
      IF (ar IS NULL OR cardinality(ar) > 0) AND (sr IS NULL OR cardinality(sr) > 0) THEN
        RETURN QUERY
        SELECT 'task_approval'::text, t.id, coalesce(s.site_code || ' / ', '') || td.code || ' ' || td.name_en, sb.acted_by, su.display_name,
               coalesce(t.level_opened_at, t.updated_at), '/approvals'::text, count(*) OVER ()::bigint, false
        FROM public.task_instances t
        JOIN public.task_definitions td ON td.id = t.task_def_id
        LEFT JOIN public.sites s ON s.id = t.site_id
        LEFT JOIN LATERAL (SELECT w.acted_by FROM public.workflow_steps w WHERE w.task_id = t.id AND w.action::text = 'submit' AND w.acted_by IS NOT NULL ORDER BY w.created_at DESC LIMIT 1) sb ON true
        LEFT JOIN public.users su ON su.id = sb.acted_by
        CROSS JOIN LATERAL (SELECT public.wf_kind(CASE WHEN t.path_frozen_at IS NULL THEN public.wf_levels_live(t.id) ELSE t.levels_required END, t.current_level) AS kind) k
        WHERE t.state::text IN ('in_review', 'in_approval') AND k.kind IN ('review', 'approve')
          AND (ar IS NULL OR t.region_id = ANY (ar)) AND (sr IS NULL OR t.region_id = ANY (sr))
          AND ((public.wf_rule(t.id, k.kind)::text = 'all_members'
                AND EXISTS (SELECT 1 FROM public.task_level_voters v WHERE v.task_id = t.id AND v.level = t.current_level AND v.round = t.level_round AND v.user_id = me AND v.voted_at IS NULL))
            OR (public.wf_rule(t.id, k.kind)::text <> 'all_members' AND public.wf_is_eligible(t.id, k.kind, me)
                AND (t.ball_in_court_user_id IS NULL OR t.ball_in_court_user_id = me OR NOT public.wf_is_eligible(t.id, k.kind, t.ball_in_court_user_id)))
            OR adm)
        ORDER BY coalesce(t.level_opened_at, t.updated_at), t.id LIMIT lim;
      END IF;
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL;
    WHEN others THEN
      RAISE WARNING 'pending_decisions: kind % failed: % (%)', 'task_approval', SQLERRM, SQLSTATE;
      RETURN QUERY SELECT 'task_approval'::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, 0::bigint, true;
    END;
  END IF;

  IF p_kinds IS NULL OR 'register_approval' = ANY (p_kinds) THEN
    BEGIN
      RETURN QUERY
      SELECT 'register_approval'::text, r.id, r.register_key || coalesce(' / ' || s.site_code, ''), r.created_by, u.display_name,
             coalesce(r.level_opened_at, r.submitted_at, r.updated_at), '/registers/' || r.register_key || '/records/' || r.id::text, count(*) OVER ()::bigint, false
      FROM public.register_records r
      LEFT JOIN public.sites s ON s.id = r.site_id
      LEFT JOIN public.users u ON u.id = r.created_by
      CROSS JOIN LATERAL (SELECT public.wf_kind(public.reg_levels(r.id), greatest(r.current_level, 1)) AS kind) k
      WHERE r.is_current AND r.state IN ('in_review', 'in_approval') AND k.kind IN ('review', 'approve')
        AND (public.wf_actor_regions(r.register_key, 'view') IS NULL OR r.is_global OR r.region_id = ANY (public.wf_actor_regions(r.register_key, 'view')))
        AND ((public.reg_rule(r.id, k.kind)::text = 'all_members'
              AND EXISTS (SELECT 1 FROM public.register_level_voters v WHERE v.record_id = r.id AND v.level = r.current_level AND v.round = r.level_round AND v.user_id = me AND v.voted_at IS NULL))
          OR (public.reg_rule(r.id, k.kind)::text <> 'all_members' AND public.reg_is_eligible(r.id, k.kind, me)
              AND (r.ball_in_court_user_id IS NULL OR r.ball_in_court_user_id = me OR NOT public.reg_is_eligible(r.id, k.kind, r.ball_in_court_user_id)))
          OR adm)
      ORDER BY coalesce(r.level_opened_at, r.submitted_at, r.updated_at), r.id LIMIT lim;
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL;
    WHEN others THEN
      RAISE WARNING 'pending_decisions: kind % failed: % (%)', 'register_approval', SQLERRM, SQLSTATE;
      RETURN QUERY SELECT 'register_approval'::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, 0::bigint, true;
    END;
  END IF;
  IF p_kinds IS NULL OR 'import_intake' = ANY (p_kinds) THEN
    BEGIN
      IF adm OR public.app_can('templates', 'edit') THEN
        RETURN QUERY
        SELECT 'import_intake'::text, s.id, s.kind || ': ' || s.value || ' (' || s.batch || ')', NULL::uuid, NULL::text, s.created_at,
               '/admin/settings/mapping?tab=review'::text, count(*) OVER ()::bigint, false
        FROM public.intake_staged s WHERE s.status = 'pending'
        ORDER BY s.created_at, s.id LIMIT lim;
      END IF;
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL;
    WHEN others THEN
      RAISE WARNING 'pending_decisions: kind % failed: % (%)', 'import_intake', SQLERRM, SQLSTATE;
      RETURN QUERY SELECT 'import_intake'::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, 0::bigint, true;
    END;
  END IF;
  IF p_kinds IS NULL OR 'steering_committee' = ANY (p_kinds) THEN
    BEGIN
      IF to_regclass('public.steering_submissions') IS NOT NULL THEN
        RETURN QUERY
        SELECT 'steering_committee'::text, s.id, s.title, s.presenter_id, u.display_name,
               s.updated_at, '/pmo/steering-committee?submission=' || s.id::text, count(*) OVER ()::bigint, false
        FROM public.steering_submissions s
        JOIN public.steering_committees c ON c.id = s.committee_id AND c.enabled
        LEFT JOIN public.users u ON u.id = s.presenter_id
        CROSS JOIN LATERAL (SELECT public.steering_settings_resolve(s.committee_id, s.project_code, s.party_key, s.kind) AS cfg) g
        WHERE s.stage = 'committee'
          AND coalesce((g.cfg ->> 'enabled')::boolean, true)
          AND EXISTS (
            SELECT 1 FROM (
              SELECT m.user_id AS seat
              FROM public.steering_committee_members m
              WHERE m.committee_id = s.committee_id AND m.user_id = me AND m.status = 'active'
                AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)
                AND (m.role IN ('chair', 'member')
                  OR (m.role = 'sponsor' AND coalesce((g.cfg ->> 'sponsor_votes')::boolean, false))
                  OR (m.role = 'pmo_secretary' AND coalesce((g.cfg ->> 'secretary_votes')::boolean, false)))
              UNION
              SELECT m.user_id
              FROM public.steering_committee_members m
              WHERE m.committee_id = s.committee_id AND m.status = 'active'
                AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)
                AND (m.role IN ('chair', 'member')
                  OR (m.role = 'sponsor' AND coalesce((g.cfg ->> 'sponsor_votes')::boolean, false))
                  OR (m.role = 'pmo_secretary' AND coalesce((g.cfg ->> 'secretary_votes')::boolean, false)))
                AND ((coalesce((g.cfg ->> 'allow_alternate')::boolean, true) AND m.alternate_user_id = me)
                  OR (coalesce((g.cfg ->> 'allow_delegation')::boolean, true) AND m.delegate_user_id = me
                      AND m.delegate_from <= current_date AND m.delegate_to >= current_date))
                AND NOT EXISTS (
                  SELECT 1 FROM public.steering_committee_members own
                  WHERE own.committee_id = s.committee_id AND own.user_id = me
                    AND (own.role IN ('chair', 'member')
                      OR (own.role = 'sponsor' AND coalesce((g.cfg ->> 'sponsor_votes')::boolean, false))
                      OR (own.role = 'pmo_secretary' AND coalesce((g.cfg ->> 'secretary_votes')::boolean, false))))
            ) seats
            WHERE NOT EXISTS (SELECT 1 FROM public.steering_votes v WHERE v.submission_id = s.id AND v.seat_user_id = seats.seat)
          )
        ORDER BY s.updated_at, s.id LIMIT lim;
      END IF;
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL;
    WHEN others THEN
      RAISE WARNING 'pending_decisions: kind % failed: % (%)', 'steering_committee', SQLERRM, SQLSTATE;
      RETURN QUERY SELECT 'steering_committee'::text, NULL::uuid, NULL::text, NULL::uuid, NULL::text, NULL::timestamptz, NULL::text, 0::bigint, true;
    END;
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION pending_decisions_work(text[], integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION pending_decisions_work(text[], integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION pending_decisions_work(text[], integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pending_decisions_work(text[], integer) TO pmis_app;
  END IF;
END $$;
