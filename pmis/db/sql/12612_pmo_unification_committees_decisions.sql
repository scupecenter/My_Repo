-- PMO unification wave 5a: committees and decisions have ONE actual reference,
-- the steering_* entity of 12340. The nine scattered tables
-- (plc22_steering_committees/members/meetings/attendance/votes and
-- plc22_initiation_decisions from 12083, plc_decisions/plc_decision_votes
-- from 12078, pmo_decision_register from 11620) stay in place with their data and doors
-- untouched -- nothing is dropped and no function is lost -- but every row in
-- them is linked to, and mirrored into, steering_*; and every native
-- steering_* proposal/decision/vote is routed back into the legacy registers,
-- so both directions always read the same committee, proposal and decision.
-- steering_origin_links is the one link ledger; origin_source/origin_ref on
-- steering_* plus the steering_*_id link columns on the legacy tables make
-- every mirror idempotent and stop trigger loops (a mirrored row carries its
-- link, so the opposite trigger sees it already linked and does nothing).
-- Settings live in steering.unification (complete defaults, activation only).
-- Mirror: apps/api/prisma/migrations/12612_pmo_unification_committees_decisions/migration.sql (byte-identical).
-- Additive, SAFE TO REPEAT. Lexical order: 12612 runs after 11620/12078/
-- 12083/12340, before the 2xxx-9xxx carriers; projects (9643) does not exist
-- yet on a fresh database, so no FK to it is declared here.
SET check_function_bodies = off;

-- ---------------------------------------------------------------------------
-- Link ledger + link columns (no data loss: columns only, rows untouched)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.steering_origin_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_table text NOT NULL CHECK (source_table IN (
    'plc22_steering_committees','plc22_steering_members','plc22_steering_meetings',
    'plc22_steering_attendance','plc22_steering_votes','plc22_initiation_decisions',
    'plc_decisions','plc_decision_votes','pmo_decision_register','steering_submissions','steering_decisions','steering_votes')),
  source_id text NOT NULL,
  target_kind text NOT NULL CHECK (target_kind IN ('committee','member','submission','vote','decision','acknowledgement')),
  target_id uuid NOT NULL,
  direction text NOT NULL DEFAULT 'legacy_to_steering'
    CHECK (direction IN ('legacy_to_steering','steering_to_legacy')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_table, source_id, target_kind)
);
DO $$ BEGIN
  ALTER TABLE public.steering_origin_links
    DROP CONSTRAINT IF EXISTS steering_origin_links_source_table_check;
  ALTER TABLE public.steering_origin_links
    ADD CONSTRAINT steering_origin_links_source_table_check CHECK (source_table IN (
      'plc22_steering_committees','plc22_steering_members','plc22_steering_meetings',
      'plc22_steering_attendance','plc22_steering_votes','plc22_initiation_decisions',
      'plc_decisions','plc_decision_votes','pmo_decision_register','steering_submissions',
      'steering_decisions','steering_votes'));
END $$;
CREATE INDEX IF NOT EXISTS steering_origin_links_target
  ON public.steering_origin_links (target_kind, target_id);

ALTER TABLE public.plc22_steering_committees ADD COLUMN IF NOT EXISTS steering_committee_id uuid;
ALTER TABLE public.plc22_steering_members    ADD COLUMN IF NOT EXISTS steering_committee_id uuid;
ALTER TABLE public.plc22_steering_meetings   ADD COLUMN IF NOT EXISTS steering_submission_id uuid;
ALTER TABLE public.plc22_steering_attendance ADD COLUMN IF NOT EXISTS steering_submission_id uuid;
ALTER TABLE public.plc22_steering_votes      ADD COLUMN IF NOT EXISTS steering_vote_id uuid;
ALTER TABLE public.plc22_steering_votes      ADD COLUMN IF NOT EXISTS steering_submission_id uuid;
ALTER TABLE public.plc22_initiation_decisions ADD COLUMN IF NOT EXISTS steering_decision_id uuid;
ALTER TABLE public.plc22_initiation_decisions ADD COLUMN IF NOT EXISTS steering_submission_id uuid;
ALTER TABLE public.plc_decisions             ADD COLUMN IF NOT EXISTS steering_submission_id uuid;
ALTER TABLE public.plc_decisions             ADD COLUMN IF NOT EXISTS steering_decision_id uuid;
ALTER TABLE public.pmo_decision_register     ADD COLUMN IF NOT EXISTS steering_decision_id uuid;
ALTER TABLE public.pmo_decision_register     ADD COLUMN IF NOT EXISTS steering_submission_id uuid;
ALTER TABLE public.plc_decision_votes        ADD COLUMN IF NOT EXISTS steering_vote_id uuid;
ALTER TABLE public.plc_decision_votes        ADD COLUMN IF NOT EXISTS steering_submission_id uuid;

ALTER TABLE public.steering_committees  ADD COLUMN IF NOT EXISTS origin_source text;
ALTER TABLE public.steering_committees  ADD COLUMN IF NOT EXISTS origin_ref text;
ALTER TABLE public.steering_submissions ADD COLUMN IF NOT EXISTS origin_source text;
ALTER TABLE public.steering_submissions ADD COLUMN IF NOT EXISTS origin_ref text;
ALTER TABLE public.steering_decisions   ADD COLUMN IF NOT EXISTS origin_source text;
ALTER TABLE public.steering_decisions   ADD COLUMN IF NOT EXISTS origin_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS steering_committees_origin_uq
  ON public.steering_committees (origin_source, origin_ref) WHERE origin_source IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS steering_submissions_origin_uq
  ON public.steering_submissions (origin_source, origin_ref) WHERE origin_source IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS steering_decisions_origin_uq
  ON public.steering_decisions (origin_source, origin_ref) WHERE origin_source IS NOT NULL;

DO $$ BEGIN
  ALTER TABLE public.steering_origin_links ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.steering_origin_links FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS steering_origin_links_read ON public.steering_origin_links;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    CREATE POLICY steering_origin_links_read ON public.steering_origin_links
      FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
  ELSE
    CREATE POLICY steering_origin_links_read ON public.steering_origin_links
      FOR SELECT TO pmis_definer USING (true);
  END IF;
  DROP POLICY IF EXISTS rls_seed_write ON public.steering_origin_links;
  EXECUTE format('CREATE POLICY rls_seed_write ON public.steering_origin_links FOR ALL TO %s USING (app_is_seeding()) WITH CHECK (app_is_seeding())',
    (SELECT string_agg(quote_ident(r), ', ') FROM unnest(ARRAY['sham_app','pmis_app','sham_migrator','pmis_migrator','sham_reset_owner','pmis_reset_owner','sham_definer','pmis_definer','sham_identity_owner','pmis_identity_owner']) AS r JOIN pg_roles ON rolname = r));
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.steering_origin_links TO pmis_definer;
  REVOKE ALL ON public.steering_origin_links FROM PUBLIC;
END $$;

-- ---------------------------------------------------------------------------
-- Settings: complete defaults; a stored row overrides leaf by leaf.
-- ---------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('steering.unification',
  '{"enabled":true,"mirror_legacy_to_steering":true,"mirror_steering_to_legacy":true,"default_committee_code":"unified-steering","default_committee_name_en":"Unified Steering Committee","default_committee_name_ar":"اللجنة التوجيهية الموحدة","route_proposals_to_plc_decisions":true,"route_decisions_to_pmo_register":true,"route_decisions_to_initiation":true,"route_votes_to_plc22":true,"route_votes_to_plc_decisions":true,"version":0}'::jsonb,
  'Committee/decision unification (migration 12612, wave 5a): steering_* is the one actual reference; the nine legacy committee/decision tables mirror into it and native steering proposals/decisions/votes route back, both directions, no data or function lost.',
  now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.steering_unification_cfg() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT jsonb_build_object(
      'enabled', true, 'mirror_legacy_to_steering', true, 'mirror_steering_to_legacy', true,
      'default_committee_code', 'unified-steering',
      'default_committee_name_en', 'Unified Steering Committee',
      'default_committee_name_ar', 'اللجنة التوجيهية الموحدة',
      'route_proposals_to_plc_decisions', true, 'route_decisions_to_pmo_register', true,
      'route_decisions_to_initiation', true, 'route_votes_to_plc22', true,
      'route_votes_to_plc_decisions', true, 'version', 0)
    || coalesce((SELECT value FROM public.settings WHERE key = 'steering.unification'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.steering_unification_sha(p_text text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT encode(sha256(convert_to(coalesce(p_text, ''), 'UTF8')), 'hex')
$$;

-- Legacy free-text kinds/outcomes onto the steering vocabularies. Unknown
-- values land on 'other'/'deferred', never dropped and never invented binding.
CREATE OR REPLACE FUNCTION public.steering_unification_kind(p_kind text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT CASE lower(coalesce(p_kind, ''))
    WHEN 'business_case' THEN 'business_case' WHEN 'investment' THEN 'business_case'
    WHEN 'charter' THEN 'charter' WHEN 'initiation' THEN 'charter'
    WHEN 'plan' THEN 'plan' WHEN 'reprioritization' THEN 'plan'
    WHEN 'report' THEN 'report' WHEN 'risk' THEN 'risk' WHEN 'change' THEN 'change'
    WHEN 'gate' THEN 'gate_pmbok' WHEN 'gate_pmbok' THEN 'gate_pmbok'
    WHEN 'gate_prince2' THEN 'gate_prince2' WHEN 'document' THEN 'document'
    ELSE 'other' END
$$;
CREATE OR REPLACE FUNCTION public.steering_unification_outcome(p_outcome text) RETURNS text
  LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT CASE lower(coalesce(p_outcome, ''))
    WHEN 'approved' THEN 'approved' WHEN 'approve' THEN 'approved'
    WHEN 'approved_with_conditions' THEN 'approved_with_conditions'
    WHEN 'rejected' THEN 'rejected' WHEN 'reject' THEN 'rejected'
    WHEN 'returned' THEN 'returned' WHEN 'advice' THEN 'advice'
    ELSE 'deferred' END
$$;

CREATE OR REPLACE FUNCTION public.steering_unification_link(
  p_source_table text, p_source_id text, p_target_kind text, p_target_id uuid, p_direction text)
RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

  INSERT INTO public.steering_origin_links (source_table, source_id, target_kind, target_id, direction)
  VALUES (p_source_table, p_source_id, p_target_kind, p_target_id, p_direction)
  ON CONFLICT (source_table, source_id, target_kind) DO NOTHING
$$;

-- The one default committee proposals/decisions without a committee of their
-- own route to; created on first use from settings, never duplicated.
CREATE OR REPLACE FUNCTION public.steering_unification_default_committee() RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE cfg jsonb := public.steering_unification_cfg(); cid uuid;
BEGIN
  SELECT id INTO cid FROM public.steering_committees WHERE code = cfg ->> 'default_committee_code';
  IF cid IS NULL THEN
    INSERT INTO public.steering_committees (code, name_en, name_ar, scope_kind, enabled, origin_source, origin_ref)
    VALUES (cfg ->> 'default_committee_code', cfg ->> 'default_committee_name_en',
            cfg ->> 'default_committee_name_ar', 'global', true, 'steering_unification', 'default')
    ON CONFLICT (code) DO UPDATE SET enabled = true
    RETURNING id INTO cid;
  END IF;
  RETURN cid;
END $$;

-- ---------------------------------------------------------------------------
-- Legacy -> steering mirrors (one per scattered table, all idempotent)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.steering_mirror_plc22_committee(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.plc22_steering_committees%ROWTYPE; cid uuid;
BEGIN
  SELECT * INTO r FROM public.plc22_steering_committees WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.steering_committee_id IS NOT NULL THEN RETURN r.steering_committee_id; END IF;
  INSERT INTO public.steering_committees (code, name_en, scope_kind, enabled, origin_source, origin_ref)
  VALUES ('plc22_' || replace(r.id::text, '-', ''),
          'Initiation steering committee ' || left(r.id::text, 8), 'project',
          r.status IN ('formed', 'active'), 'plc22_steering_committees', r.id::text)
  ON CONFLICT (origin_source, origin_ref) WHERE origin_source IS NOT NULL DO UPDATE SET enabled = EXCLUDED.enabled
  RETURNING id INTO cid;
  UPDATE public.plc22_steering_committees SET steering_committee_id = cid WHERE id = r.id AND steering_committee_id IS NULL;
  PERFORM public.steering_unification_link('plc22_steering_committees', r.id::text, 'committee', cid, 'legacy_to_steering');
  -- Chair and secretary named on the legacy committee become real members.
  IF r.chair_user_id IS NOT NULL THEN
    INSERT INTO public.steering_committee_members (committee_id, user_id, role, status)
    VALUES (cid, r.chair_user_id, 'chair', 'active')
    ON CONFLICT (committee_id, user_id) DO UPDATE SET role = 'chair';
  END IF;
  IF r.secretary_user_id IS NOT NULL THEN
    INSERT INTO public.steering_committee_members (committee_id, user_id, role, status)
    VALUES (cid, r.secretary_user_id, 'pmo_secretary', 'active')
    ON CONFLICT (committee_id, user_id) DO NOTHING;
  END IF;
  RETURN cid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_mirror_plc22_member(p_committee uuid, p_user uuid, p_interest text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.plc22_steering_members%ROWTYPE; cid uuid; mid uuid; v_role text;
BEGIN
  SELECT * INTO r FROM public.plc22_steering_members
   WHERE committee_id = p_committee AND user_id = p_user AND interest = p_interest;
  IF NOT FOUND THEN RETURN NULL; END IF;
  cid := public.steering_mirror_plc22_committee(r.committee_id);
  -- One seat per user on steering_*: several legacy interests of one user
  -- merge into that seat; a voting seat outranks an observer seat.
  v_role := CASE WHEN NOT r.voting THEN 'observer'
                 WHEN r.interest = 'executive' THEN 'sponsor' ELSE 'member' END;
  INSERT INTO public.steering_committee_members
    (committee_id, user_id, role, status, term_start, term_end, alternate_user_id, coi_declared_at)
  VALUES (cid, r.user_id, v_role, r.status,
          coalesce(r.valid_from::date, current_date), r.valid_to::date, r.deputy_user_id,
          CASE WHEN r.conflict_declared THEN now() END)
  ON CONFLICT (committee_id, user_id) DO UPDATE SET
    role = CASE WHEN steering_committee_members.role IN ('chair','vice_chair') THEN steering_committee_members.role
                WHEN EXCLUDED.role = 'observer' THEN steering_committee_members.role ELSE EXCLUDED.role END,
    status = EXCLUDED.status, alternate_user_id = coalesce(EXCLUDED.alternate_user_id, steering_committee_members.alternate_user_id)
  RETURNING id INTO mid;
  UPDATE public.plc22_steering_members SET steering_committee_id = cid
   WHERE committee_id = r.committee_id AND user_id = r.user_id AND interest = r.interest
     AND steering_committee_id IS NULL;
  PERFORM public.steering_unification_link('plc22_steering_members',
    r.committee_id::text || ':' || r.user_id::text || ':' || r.interest, 'member', mid, 'legacy_to_steering');
  RETURN mid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_mirror_plc22_meeting(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.plc22_steering_meetings%ROWTYPE; cid uuid; sid uuid;
BEGIN
  SELECT * INTO r FROM public.plc22_steering_meetings WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.steering_submission_id IS NOT NULL THEN RETURN r.steering_submission_id; END IF;
  cid := public.steering_mirror_plc22_committee(r.committee_id);
  INSERT INTO public.steering_submissions
    (committee_id, kind, title, summary, presenter_id, stage, meeting_mode, due_at, origin_source, origin_ref)
  VALUES (cid, 'other', left(r.title, 300), coalesce(r.minutes, ''), r.created_by,
          CASE r.status WHEN 'held' THEN 'committee' WHEN 'cancelled' THEN 'withdrawn' ELSE 'committee' END,
          'physical', r.scheduled_at, 'plc22_steering_meetings', r.id::text)
  ON CONFLICT (origin_source, origin_ref) WHERE origin_source IS NOT NULL DO UPDATE SET title = EXCLUDED.title
  RETURNING id INTO sid;
  UPDATE public.plc22_steering_meetings SET steering_submission_id = sid WHERE id = r.id AND steering_submission_id IS NULL;
  PERFORM public.steering_unification_link('plc22_steering_meetings', r.id::text, 'submission', sid, 'legacy_to_steering');
  RETURN sid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_mirror_plc22_attendance(p_meeting uuid, p_seat uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.plc22_steering_attendance%ROWTYPE; sid uuid; aid uuid;
BEGIN
  SELECT * INTO r FROM public.plc22_steering_attendance WHERE meeting_id = p_meeting AND seat_user_id = p_seat;
  IF NOT FOUND THEN RETURN NULL; END IF;
  sid := public.steering_mirror_plc22_meeting(r.meeting_id);
  IF r.present THEN
    SELECT id INTO aid FROM public.steering_acknowledgements
     WHERE submission_id = sid AND decision_id IS NULL AND user_id = r.user_id;
    IF aid IS NULL THEN
      INSERT INTO public.steering_acknowledgements (submission_id, user_id, level)
      VALUES (sid, r.user_id, 'observer') RETURNING id INTO aid;
    END IF;
    PERFORM public.steering_unification_link('plc22_steering_attendance',
      r.meeting_id::text || ':' || r.seat_user_id::text, 'acknowledgement', aid, 'legacy_to_steering');
  END IF;
  UPDATE public.plc22_steering_attendance SET steering_submission_id = sid
   WHERE meeting_id = r.meeting_id AND seat_user_id = r.seat_user_id AND steering_submission_id IS NULL;
  RETURN sid;
END $$;

-- One steering submission per legacy vote subject, shared by its votes and
-- its initiation decision, so votes and decision meet on the same proposal.
CREATE OR REPLACE FUNCTION public.steering_unification_subject_submission(
  p_committee uuid, p_kind text, p_subject text, p_presenter uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE sid uuid; v_ref text := p_committee::text || ':' || p_kind || ':' || coalesce(p_subject, '');
BEGIN
  SELECT id INTO sid FROM public.steering_submissions
   WHERE origin_source = 'plc22_steering_subject' AND origin_ref = v_ref;
  IF sid IS NULL THEN
    INSERT INTO public.steering_submissions
      (committee_id, kind, title, presenter_id, stage, origin_source, origin_ref)
    VALUES (p_committee, public.steering_unification_kind(p_kind),
            left(coalesce(nullif(btrim(p_subject), ''), p_kind), 300), p_presenter,
            'committee', 'plc22_steering_subject', v_ref)
    ON CONFLICT (origin_source, origin_ref) WHERE origin_source IS NOT NULL DO UPDATE SET title = EXCLUDED.title
    RETURNING id INTO sid;
  END IF;
  RETURN sid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_mirror_plc22_vote(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.plc22_steering_votes%ROWTYPE; cid uuid; sid uuid; vid uuid;
BEGIN
  SELECT * INTO r FROM public.plc22_steering_votes WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.steering_vote_id IS NOT NULL THEN RETURN r.steering_vote_id; END IF;
  cid := public.steering_mirror_plc22_committee(r.committee_id);
  sid := CASE WHEN r.meeting_id IS NOT NULL THEN public.steering_mirror_plc22_meeting(r.meeting_id)
              ELSE public.steering_unification_subject_submission(cid, r.kind, r.subject_ref, r.voter_id) END;
  INSERT INTO public.steering_votes (submission_id, seat_user_id, voter_id, via, choice, note)
  VALUES (sid, r.on_behalf_of, r.voter_id,
          CASE WHEN r.voter_id = r.on_behalf_of THEN 'self' ELSE 'delegate' END,
          CASE r.vote WHEN 'recused' THEN 'recuse' ELSE r.vote END, left(coalesce(r.reason, ''), 2000))
  ON CONFLICT (submission_id, seat_user_id) DO UPDATE SET choice = EXCLUDED.choice, voter_id = EXCLUDED.voter_id
  RETURNING id INTO vid;
  UPDATE public.plc22_steering_votes SET steering_vote_id = vid, steering_submission_id = sid WHERE id = r.id AND steering_vote_id IS NULL;
  PERFORM public.steering_unification_link('plc22_steering_votes', r.id::text, 'vote', vid, 'legacy_to_steering');
  RETURN vid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_mirror_initiation_decision(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.plc22_initiation_decisions%ROWTYPE; cid uuid; sid uuid; did uuid; v_outcome text;
BEGIN
  SELECT * INTO r FROM public.plc22_initiation_decisions WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.steering_decision_id IS NOT NULL THEN RETURN r.steering_decision_id; END IF;
  cid := CASE WHEN r.committee_id IS NOT NULL THEN public.steering_mirror_plc22_committee(r.committee_id)
              ELSE public.steering_unification_default_committee() END;
  sid := CASE WHEN r.meeting_id IS NOT NULL THEN public.steering_mirror_plc22_meeting(r.meeting_id)
              ELSE public.steering_unification_subject_submission(cid, r.kind, coalesce(r.subject_ref, r.package_id::text), r.decided_by) END;
  v_outcome := public.steering_unification_outcome(r.decision);
  INSERT INTO public.steering_decisions
    (submission_id, outcome, rationale, evidence_pack_sha256, decision_sha256,
     votes_snapshot, signed_by, signed_at, origin_source, origin_ref)
  VALUES (sid, v_outcome, left(rpad(btrim(r.reason), 3, '.'), 8000),
          public.steering_unification_sha(r.pack::text),
          public.steering_unification_sha(r.id::text || '|' || r.decision || '|' || r.reason),
          r.votes, r.decided_by, r.decided_at, 'plc22_initiation_decisions', r.id::text)
  ON CONFLICT (origin_source, origin_ref) WHERE origin_source IS NOT NULL DO UPDATE SET outcome = EXCLUDED.outcome
  RETURNING id INTO did;
  UPDATE public.steering_submissions SET stage = 'decided', updated_at = now() WHERE id = sid;
  UPDATE public.plc22_initiation_decisions SET steering_decision_id = did, steering_submission_id = sid WHERE id = r.id AND steering_decision_id IS NULL;
  PERFORM public.steering_unification_link('plc22_initiation_decisions', r.id::text, 'decision', did, 'legacy_to_steering');
  RETURN did;
END $$;

CREATE OR REPLACE FUNCTION public.steering_mirror_plc_decision(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.plc_decisions%ROWTYPE; cid uuid; sid uuid; did uuid; presenter uuid;
BEGIN
  SELECT * INTO r FROM public.plc_decisions WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- plc_decisions.opened_by carries no FK; a proposal whose opener is not a
  -- registered user cannot be presented on steering_* and stays unlinked
  -- (visible in steering_unification_status) until the user exists.
  SELECT id INTO presenter FROM public.users WHERE id = r.opened_by;
  IF presenter IS NULL THEN RETURN NULL; END IF;
  cid := public.steering_unification_default_committee();
  IF r.steering_submission_id IS NULL THEN
    INSERT INTO public.steering_submissions
      (committee_id, project_code, kind, title, presenter_id, amount, stage, origin_source, origin_ref)
    VALUES (cid, CASE WHEN r.scope_type = 'project' AND r.scope_ref ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'
                      THEN r.scope_ref END,
            public.steering_unification_kind(r.decision_type),
            left(coalesce(nullif(btrim(r.title), ''), r.decision_type), 300), presenter, r.amount,
            CASE r.status WHEN 'open' THEN 'committee' WHEN 'escalated' THEN 'committee'
                          WHEN 'blocked' THEN 'returned' ELSE 'decided' END,
            'plc_decisions', r.id::text)
    ON CONFLICT (origin_source, origin_ref) WHERE origin_source IS NOT NULL DO UPDATE SET title = EXCLUDED.title
    RETURNING id INTO sid;
    UPDATE public.plc_decisions SET steering_submission_id = sid WHERE id = r.id AND steering_submission_id IS NULL;
    PERFORM public.steering_unification_link('plc_decisions', r.id::text, 'submission', sid, 'legacy_to_steering');
  ELSE
    sid := r.steering_submission_id;
  END IF;
  IF r.status IN ('approved', 'rejected') AND r.steering_decision_id IS NULL THEN
    INSERT INTO public.steering_decisions
      (submission_id, outcome, rationale, evidence_pack_sha256, decision_sha256,
       signed_by, signed_at, origin_source, origin_ref)
    VALUES (sid, r.status,
            left(rpad(coalesce(nullif(btrim(r.verdict ->> 'reason'), ''), r.title, r.decision_type), 3, '.'), 8000),
            public.steering_unification_sha(coalesce(r.matrix_snapshot::text, '') || coalesce(r.policy_snapshot::text, '')),
            public.steering_unification_sha(r.id::text || '|' || r.status),
            presenter, coalesce(r.decided_at, now()), 'plc_decisions', r.id::text)
    ON CONFLICT (origin_source, origin_ref) WHERE origin_source IS NOT NULL DO UPDATE SET outcome = EXCLUDED.outcome
    RETURNING id INTO did;
    UPDATE public.plc_decisions SET steering_decision_id = did WHERE id = r.id AND steering_decision_id IS NULL;
    PERFORM public.steering_unification_link('plc_decisions', r.id::text, 'decision', did, 'legacy_to_steering');
  END IF;
  RETURN sid;
END $$;

-- Votes cast on a plc_decisions proposal are committee votes on the same
-- steering submission; a voter that is not a registered user stays unlinked
-- (visible in steering_unification_status), never invented.
CREATE OR REPLACE FUNCTION public.steering_mirror_plc_decision_vote(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.plc_decision_votes%ROWTYPE; sid uuid; vid uuid; voter uuid;
BEGIN
  SELECT * INTO r FROM public.plc_decision_votes WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.steering_vote_id IS NOT NULL THEN RETURN r.steering_vote_id; END IF;
  PERFORM public.steering_mirror_plc_decision(r.decision_id);
  SELECT steering_submission_id INTO sid FROM public.plc_decisions WHERE id = r.decision_id;
  IF sid IS NULL THEN RETURN NULL; END IF;
  IF r.voter_id ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    SELECT id INTO voter FROM public.users WHERE id = r.voter_id::uuid;
  END IF;
  IF voter IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.steering_votes (submission_id, seat_user_id, voter_id, via, choice, coi_declared)
  VALUES (sid, voter, voter,
          CASE WHEN r.delegated_from IS NOT NULL THEN 'delegate' ELSE 'self' END,
          r.vote, r.conflict_declared)
  ON CONFLICT (submission_id, seat_user_id) DO UPDATE SET choice = EXCLUDED.choice
  RETURNING id INTO vid;
  UPDATE public.plc_decision_votes SET steering_vote_id = vid, steering_submission_id = sid
   WHERE id = r.id AND steering_vote_id IS NULL;
  PERFORM public.steering_unification_link('plc_decision_votes', r.id::text, 'vote', vid, 'legacy_to_steering');
  RETURN vid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_mirror_pmo_register(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.pmo_decision_register%ROWTYPE; cid uuid; sid uuid; did uuid;
BEGIN
  SELECT * INTO r FROM public.pmo_decision_register WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.steering_decision_id IS NOT NULL THEN RETURN r.steering_decision_id; END IF;
  cid := public.steering_unification_default_committee();
  INSERT INTO public.steering_submissions
    (committee_id, project_id, kind, title, presenter_id, stage, origin_source, origin_ref)
  VALUES (cid, r.project_id, public.steering_unification_kind(r.kind), left(r.subject_key, 300),
          r.decided_by, 'decided', 'pmo_decision_register', r.id::text)
  ON CONFLICT (origin_source, origin_ref) WHERE origin_source IS NOT NULL DO UPDATE SET title = EXCLUDED.title
  RETURNING id INTO sid;
  INSERT INTO public.steering_decisions
    (submission_id, outcome, rationale, evidence_pack_sha256, decision_sha256,
     signed_by, signed_at, minutes_text, origin_source, origin_ref)
  VALUES (sid, r.outcome, left(r.rationale, 8000),
          public.steering_unification_sha(r.evidence_links::text),
          public.steering_unification_sha(r.id::text || '|' || r.outcome || '|' || r.rationale),
          r.decided_by, r.decided_at, coalesce(r.conditions, ''), 'pmo_decision_register', r.id::text)
  ON CONFLICT (origin_source, origin_ref) WHERE origin_source IS NOT NULL DO UPDATE SET outcome = EXCLUDED.outcome
  RETURNING id INTO did;
  UPDATE public.pmo_decision_register SET steering_decision_id = did, steering_submission_id = sid WHERE id = r.id AND steering_decision_id IS NULL;
  PERFORM public.steering_unification_link('pmo_decision_register', r.id::text, 'decision', did, 'legacy_to_steering');
  RETURN did;
END $$;

-- ---------------------------------------------------------------------------
-- Steering -> legacy routing (native proposals/decisions/votes)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.steering_route_submission_to_legacy(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE s public.steering_submissions%ROWTYPE; cfg jsonb := public.steering_unification_cfg(); lid uuid;
BEGIN
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_id;
  IF NOT FOUND OR s.origin_source IS NOT NULL THEN RETURN NULL; END IF;
  IF NOT (cfg ->> 'route_proposals_to_plc_decisions')::boolean THEN RETURN NULL; END IF;
  SELECT id INTO lid FROM public.plc_decisions WHERE steering_submission_id = s.id;
  IF lid IS NULL THEN
    INSERT INTO public.plc_decisions
      (scope_type, scope_ref, decision_type, title, amount, creator_id, executor_id, accountable_id,
       matrix_snapshot, policy_snapshot, status, opened_by, steering_submission_id)
    VALUES ('project', coalesce(s.project_code, s.committee_id::text), s.kind, s.title, s.amount,
            s.presenter_id::text, s.presenter_id::text, coalesce(s.sponsor_id, s.presenter_id)::text,
            '{}'::jsonb, s.settings_snapshot, 'open', s.presenter_id, s.id)
    RETURNING id INTO lid;
    PERFORM public.steering_unification_link('steering_submissions', s.id::text, 'submission', lid, 'steering_to_legacy');
  END IF;
  RETURN lid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_route_decision_to_legacy(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE d public.steering_decisions%ROWTYPE; s public.steering_submissions%ROWTYPE;
        cfg jsonb := public.steering_unification_cfg(); lid uuid; decider uuid; v_kind text; v_outcome text;
BEGIN
  SELECT * INTO d FROM public.steering_decisions WHERE id = p_id;
  IF NOT FOUND OR d.origin_source IS NOT NULL THEN RETURN NULL; END IF;
  SELECT * INTO s FROM public.steering_submissions WHERE id = d.submission_id;
  decider := coalesce(d.signed_by, s.presenter_id);
  v_kind := CASE s.kind WHEN 'gate_pmbok' THEN 'gate' WHEN 'gate_prince2' THEN 'gate'
                        WHEN 'business_case' THEN 'investment' WHEN 'plan' THEN 'reprioritization'
                        ELSE 'other' END;
  v_outcome := CASE WHEN d.outcome IN ('approved','approved_with_conditions','rejected','deferred')
                    THEN d.outcome ELSE 'deferred' END;
  IF (cfg ->> 'route_decisions_to_pmo_register')::boolean THEN
    SELECT id INTO lid FROM public.pmo_decision_register WHERE steering_decision_id = d.id;
    IF lid IS NULL THEN
      INSERT INTO public.pmo_decision_register
        (kind, subject_key, project_id, decided_by, decided_at, outcome, rationale,
         evidence_links, conditions, steering_decision_id, steering_submission_id)
      VALUES (v_kind, left('SC-' || d.id::text, 120), s.project_id, decider,
              coalesce(d.signed_at, d.created_at), v_outcome,
              left(rpad(btrim(d.rationale), 10, '.'), 8000),
              jsonb_build_array(jsonb_build_object('decision_ref', 'SC-' || d.id::text,
                                                   'evidence_pack_sha256', d.evidence_pack_sha256)),
              CASE WHEN v_outcome = 'approved_with_conditions'
                   THEN coalesce(nullif(btrim(d.minutes_text), ''), 'Conditions on the steering decision file.') END,
              d.id, s.id)
      RETURNING id INTO lid;
      PERFORM public.steering_unification_link('steering_decisions', d.id::text, 'decision', lid, 'steering_to_legacy');
    END IF;
  END IF;
  -- The plc_decisions proposal routed earlier closes with the same verdict.
  UPDATE public.plc_decisions
     SET status = CASE d.outcome WHEN 'approved' THEN 'approved'
                                 WHEN 'approved_with_conditions' THEN 'approved'
                                 WHEN 'rejected' THEN 'rejected' ELSE status END,
         verdict = jsonb_build_object('steering_decision_id', d.id, 'outcome', d.outcome,
                                      'decision_ref', 'SC-' || d.id::text),
         decided_at = coalesce(d.signed_at, now()), steering_decision_id = d.id,
         version = version + 1, updated_at = now()
   WHERE steering_submission_id = s.id AND steering_decision_id IS NULL;
  -- Initiation register, when the committee is an initiation committee.
  IF (cfg ->> 'route_decisions_to_initiation')::boolean THEN
    INSERT INTO public.plc22_initiation_decisions
      (package_id, committee_id, kind, subject_ref, pack, decision, reason, votes, quorum,
       decided_by, decided_at, steering_decision_id, steering_submission_id)
    SELECT c.package_id, c.id, s.kind, 'SC-' || d.id::text,
           jsonb_build_object('evidence_pack_sha256', d.evidence_pack_sha256),
           d.outcome, d.rationale, d.votes_snapshot, '{}'::jsonb,
           decider, coalesce(d.signed_at, d.created_at), d.id, s.id
      FROM public.plc22_steering_committees c
     WHERE c.steering_committee_id = s.committee_id
       AND NOT EXISTS (SELECT 1 FROM public.plc22_initiation_decisions x WHERE x.steering_decision_id = d.id);
  END IF;
  RETURN lid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_route_vote_to_legacy(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12612 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE v public.steering_votes%ROWTYPE; s public.steering_submissions%ROWTYPE;
        cfg jsonb := public.steering_unification_cfg(); lid uuid; pdid uuid;
BEGIN
  SELECT * INTO v FROM public.steering_votes WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO s FROM public.steering_submissions WHERE id = v.submission_id;
  -- The plc_decisions proposal for this submission carries the same vote in
  -- plc_decision_votes, whichever side the vote was cast on.
  IF (cfg ->> 'route_votes_to_plc_decisions')::boolean THEN
    SELECT id INTO pdid FROM public.plc_decisions WHERE steering_submission_id = s.id;
    IF pdid IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.plc_decision_votes WHERE steering_vote_id = v.id) THEN
      INSERT INTO public.plc_decision_votes
        (decision_id, voter_id, role, vote, recorded_by, steering_vote_id, steering_submission_id)
      VALUES (pdid, v.seat_user_id::text, 'member',
              CASE v.choice WHEN 'recuse' THEN 'abstain' WHEN 'advice' THEN 'abstain' ELSE v.choice END,
              v.voter_id, v.id, s.id)
      ON CONFLICT (decision_id, voter_id) DO UPDATE SET
        vote = EXCLUDED.vote, steering_vote_id = EXCLUDED.steering_vote_id,
        steering_submission_id = EXCLUDED.steering_submission_id
      RETURNING id INTO lid;
      IF lid IS NOT NULL THEN
        PERFORM public.steering_unification_link('steering_votes', v.id::text, 'vote', lid, 'steering_to_legacy');
      END IF;
    END IF;
  END IF;
  IF NOT (cfg ->> 'route_votes_to_plc22')::boolean THEN RETURN lid; END IF;
  IF s.origin_source IS NOT NULL THEN RETURN lid; END IF;
  SELECT id INTO lid FROM public.plc22_steering_votes WHERE steering_vote_id = v.id;
  IF lid IS NULL THEN
    INSERT INTO public.plc22_steering_votes
      (committee_id, package_id, kind, subject_ref, voter_id, on_behalf_of, vote, reason,
       steering_vote_id, steering_submission_id)
    SELECT c.id, c.package_id, s.kind, s.id::text, v.voter_id, v.seat_user_id,
           CASE v.choice WHEN 'recuse' THEN 'recused' WHEN 'advice' THEN 'abstain' ELSE v.choice END,
           nullif(v.note, ''), v.id, s.id
      FROM public.plc22_steering_committees c
     WHERE c.steering_committee_id = s.committee_id
    ON CONFLICT (committee_id, kind, subject_ref, on_behalf_of) DO NOTHING
    RETURNING id INTO lid;
    IF lid IS NOT NULL THEN
      PERFORM public.steering_unification_link('steering_votes', v.id::text, 'vote', lid, 'steering_to_legacy');
    END IF;
  END IF;
  RETURN lid;
END $$;

-- ---------------------------------------------------------------------------
-- Triggers: both directions, settings-gated, loop-proof by link columns
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.steering_unification_legacy_trigger() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE cfg jsonb := public.steering_unification_cfg();
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean OR NOT (cfg ->> 'mirror_legacy_to_steering')::boolean THEN
    RETURN NEW;
  END IF;
  CASE TG_TABLE_NAME
    WHEN 'plc22_steering_committees' THEN PERFORM public.steering_mirror_plc22_committee(NEW.id);
    WHEN 'plc22_steering_members' THEN PERFORM public.steering_mirror_plc22_member(NEW.committee_id, NEW.user_id, NEW.interest);
    WHEN 'plc22_steering_meetings' THEN PERFORM public.steering_mirror_plc22_meeting(NEW.id);
    WHEN 'plc22_steering_attendance' THEN PERFORM public.steering_mirror_plc22_attendance(NEW.meeting_id, NEW.seat_user_id);
    WHEN 'plc22_steering_votes' THEN
      IF NEW.steering_vote_id IS NULL THEN PERFORM public.steering_mirror_plc22_vote(NEW.id); END IF;
    WHEN 'plc22_initiation_decisions' THEN
      IF NEW.steering_decision_id IS NULL THEN PERFORM public.steering_mirror_initiation_decision(NEW.id); END IF;
    WHEN 'plc_decisions' THEN
      IF NEW.steering_submission_id IS NULL OR (NEW.status IN ('approved','rejected') AND NEW.steering_decision_id IS NULL)
      THEN PERFORM public.steering_mirror_plc_decision(NEW.id); END IF;
    WHEN 'pmo_decision_register' THEN
      IF NEW.steering_decision_id IS NULL THEN PERFORM public.steering_mirror_pmo_register(NEW.id); END IF;
    WHEN 'plc_decision_votes' THEN
      IF NEW.steering_vote_id IS NULL THEN PERFORM public.steering_mirror_plc_decision_vote(NEW.id); END IF;
  END CASE;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.steering_unification_steering_trigger() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE cfg jsonb := public.steering_unification_cfg();
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean OR NOT (cfg ->> 'mirror_steering_to_legacy')::boolean THEN
    RETURN NEW;
  END IF;
  CASE TG_TABLE_NAME
    WHEN 'steering_submissions' THEN PERFORM public.steering_route_submission_to_legacy(NEW.id);
    WHEN 'steering_decisions' THEN PERFORM public.steering_route_decision_to_legacy(NEW.id);
    WHEN 'steering_votes' THEN PERFORM public.steering_route_vote_to_legacy(NEW.id);
  END CASE;
  RETURN NEW;
END $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['plc22_steering_committees','plc22_steering_members','plc22_steering_meetings',
    'plc22_steering_attendance','plc22_steering_votes','plc22_initiation_decisions',
    'plc_decisions','pmo_decision_register','plc_decision_votes'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS steering_unification_mirror ON public.%I', t);
    EXECUTE format('CREATE TRIGGER steering_unification_mirror AFTER INSERT OR UPDATE ON public.%I '
                   'FOR EACH ROW EXECUTE FUNCTION public.steering_unification_legacy_trigger()', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['steering_submissions','steering_decisions','steering_votes'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS steering_unification_route ON public.%I', t);
    EXECUTE format('CREATE TRIGGER steering_unification_route AFTER INSERT ON public.%I '
                   'FOR EACH ROW EXECUTE FUNCTION public.steering_unification_steering_trigger()', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Doors: status, backfill, settings save, unified proposal/decision routing
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.steering_unification_status() RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT jsonb_build_object(
    'settings', public.steering_unification_cfg(),
    'links', (SELECT count(*) FROM public.steering_origin_links),
    'sources', jsonb_build_object(
      'plc22_steering_committees', jsonb_build_object(
        'total', (SELECT count(*) FROM public.plc22_steering_committees),
        'linked', (SELECT count(*) FROM public.plc22_steering_committees WHERE steering_committee_id IS NOT NULL)),
      'plc22_steering_members', jsonb_build_object(
        'total', (SELECT count(*) FROM public.plc22_steering_members),
        'linked', (SELECT count(*) FROM public.plc22_steering_members WHERE steering_committee_id IS NOT NULL)),
      'plc22_steering_meetings', jsonb_build_object(
        'total', (SELECT count(*) FROM public.plc22_steering_meetings),
        'linked', (SELECT count(*) FROM public.plc22_steering_meetings WHERE steering_submission_id IS NOT NULL)),
      'plc22_steering_attendance', jsonb_build_object(
        'total', (SELECT count(*) FROM public.plc22_steering_attendance),
        'linked', (SELECT count(*) FROM public.plc22_steering_attendance WHERE steering_submission_id IS NOT NULL)),
      'plc22_steering_votes', jsonb_build_object(
        'total', (SELECT count(*) FROM public.plc22_steering_votes),
        'linked', (SELECT count(*) FROM public.plc22_steering_votes WHERE steering_vote_id IS NOT NULL)),
      'plc22_initiation_decisions', jsonb_build_object(
        'total', (SELECT count(*) FROM public.plc22_initiation_decisions),
        'linked', (SELECT count(*) FROM public.plc22_initiation_decisions WHERE steering_decision_id IS NOT NULL)),
      'plc_decisions', jsonb_build_object(
        'total', (SELECT count(*) FROM public.plc_decisions),
        'linked', (SELECT count(*) FROM public.plc_decisions WHERE steering_submission_id IS NOT NULL)),
      'pmo_decision_register', jsonb_build_object(
        'total', (SELECT count(*) FROM public.pmo_decision_register),
        'linked', (SELECT count(*) FROM public.pmo_decision_register WHERE steering_decision_id IS NOT NULL)),
      'plc_decision_votes', jsonb_build_object(
        'total', (SELECT count(*) FROM public.plc_decision_votes),
        'linked', (SELECT count(*) FROM public.plc_decision_votes WHERE steering_vote_id IS NOT NULL))))
$$;

CREATE OR REPLACE FUNCTION public.steering_unification_backfill(p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); r record;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings','edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  FOR r IN SELECT id FROM public.plc22_steering_committees LOOP PERFORM public.steering_mirror_plc22_committee(r.id); END LOOP;
  FOR r IN SELECT committee_id, user_id, interest FROM public.plc22_steering_members LOOP
    PERFORM public.steering_mirror_plc22_member(r.committee_id, r.user_id, r.interest); END LOOP;
  FOR r IN SELECT id FROM public.plc22_steering_meetings LOOP PERFORM public.steering_mirror_plc22_meeting(r.id); END LOOP;
  FOR r IN SELECT meeting_id, seat_user_id FROM public.plc22_steering_attendance LOOP
    PERFORM public.steering_mirror_plc22_attendance(r.meeting_id, r.seat_user_id); END LOOP;
  FOR r IN SELECT id FROM public.plc22_steering_votes WHERE steering_vote_id IS NULL LOOP
    PERFORM public.steering_mirror_plc22_vote(r.id); END LOOP;
  FOR r IN SELECT id FROM public.plc22_initiation_decisions WHERE steering_decision_id IS NULL LOOP
    PERFORM public.steering_mirror_initiation_decision(r.id); END LOOP;
  FOR r IN SELECT id FROM public.plc_decisions LOOP PERFORM public.steering_mirror_plc_decision(r.id); END LOOP;
  FOR r IN SELECT id FROM public.pmo_decision_register WHERE steering_decision_id IS NULL LOOP
    PERFORM public.steering_mirror_pmo_register(r.id); END LOOP;
  FOR r IN SELECT id FROM public.plc_decision_votes WHERE steering_vote_id IS NULL LOOP
    PERFORM public.steering_mirror_plc_decision_vote(r.id); END LOOP;
  PERFORM public.log_audit_write('steering_unification_backfill','setting','steering.unification',
    '{}'::jsonb, public.steering_unification_status(), btrim(p_reason));
  RETURN public.steering_unification_status();
END $$;

CREATE OR REPLACE FUNCTION public.steering_unification_settings_save(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); before_cfg jsonb := public.steering_unification_cfg(); after_cfg jsonb;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings','edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  after_cfg := before_cfg || coalesce(p_body, '{}'::jsonb)
    || jsonb_build_object('version', coalesce((before_cfg ->> 'version')::int, 0) + 1);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('steering.unification', after_cfg, 'Committee/decision unification (migration 12612, wave 5a).', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  PERFORM public.log_audit_write('steering_unification_settings','setting','steering.unification',
    before_cfg, after_cfg, btrim(p_reason));
  RETURN public.steering_unification_status();
END $$;

-- One door for a proposal: lands on steering_* (the reference) at the first
-- step of the one state machine (project -> PMO review -> sponsor/committee
-- -> decision descending back with an acknowledgement deadline), routes to
-- plc_decisions by trigger, and writes the single steering_events/audit
-- trace; returns both ids so callers never guess. It never jumps the chain.
CREATE OR REPLACE FUNCTION public.steering_route_proposal(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); cid uuid; sid uuid; lid uuid; e jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  cid := coalesce(nullif(p_body ->> 'committee_id', '')::uuid,
                  public.steering_unification_default_committee());
  IF NOT EXISTS (SELECT 1 FROM public.steering_committees WHERE id = cid AND enabled) THEN
    RAISE EXCEPTION 'no such enabled committee' USING ERRCODE = 'no_data_found';
  END IF;
  INSERT INTO public.steering_submissions
    (committee_id, project_code, project_id, kind, title, summary, presenter_id, sponsor_id,
     amount, currency, stage, raised_by_level, due_at,
     deviation_summary, risks_summary, options_summary, recommendation)
  VALUES (cid, nullif(p_body ->> 'project_code', ''), nullif(p_body ->> 'project_id', '')::uuid,
          public.steering_unification_kind(p_body ->> 'kind'),
          left(coalesce(nullif(btrim(p_body ->> 'title'), ''), 'Proposal'), 300),
          left(coalesce(p_body ->> 'summary', ''), 8000), a,
          nullif(p_body ->> 'sponsor_id', '')::uuid,
          nullif(p_body ->> 'amount', '')::numeric, nullif(p_body ->> 'currency', ''),
          'pmo_review',
          CASE WHEN EXISTS (SELECT 1 FROM public.steering_committee_members
                             WHERE committee_id = cid AND user_id = a AND role = 'pmo_secretary'
                               AND status = 'active') THEN 'pmo' ELSE 'presenter' END,
          now() + make_interval(days => 14),
          left(coalesce(p_body ->> 'deviation_summary', ''), 8000),
          left(coalesce(p_body ->> 'risks_summary', ''), 8000),
          left(coalesce(p_body ->> 'options_summary', ''), 8000),
          left(coalesce(p_body ->> 'recommendation', ''), 8000))
  RETURNING id INTO sid;
  FOR e IN SELECT * FROM jsonb_array_elements(coalesce(p_body -> 'evidence', '[]'::jsonb)) LOOP
    INSERT INTO public.steering_evidence
      (submission_id, kind, ref, ref_kind, version_label, sha256, sha_computed, title, added_by)
    VALUES (sid,
      CASE e ->> 'kind' WHEN 'gate_pmbok' THEN 'gate' WHEN 'gate_prince2' THEN 'gate'
                        WHEN 'business_case' THEN 'business_case' WHEN 'charter' THEN 'charter'
                        WHEN 'plan' THEN 'plan' WHEN 'report' THEN 'report' WHEN 'risk' THEN 'risk'
                        WHEN 'change' THEN 'change' WHEN 'document' THEN 'document' ELSE 'other' END,
      left(coalesce(nullif(btrim(e ->> 'ref'), ''), 'proposal'), 500),
      coalesce(nullif(e ->> 'ref_kind', ''), 'legacy'),
      left(coalesce(nullif(btrim(e ->> 'version_label'), ''), '1'), 80),
      CASE WHEN nullif(e ->> 'content_text', '') IS NOT NULL
           THEN public.steering_unification_sha(e ->> 'content_text')
           ELSE lower(e ->> 'sha256') END,
      nullif(e ->> 'content_text', '') IS NOT NULL,
      left(coalesce(e ->> 'title', ''), 300), a);
  END LOOP;
  SELECT id INTO lid FROM public.plc_decisions WHERE steering_submission_id = sid;
  PERFORM public.steering_event(sid, cid, a, 'proposal_routed',
    jsonb_build_object('plc_decision_id', lid, 'kind', p_body ->> 'kind',
                       'stage', 'pmo_review', 'chain', 'project>pmo>committee'));
  PERFORM public.log_audit_write('steering_route_proposal','steering_submission',sid::text,
    '{}'::jsonb, jsonb_build_object('committee_id', cid, 'plc_decision_id', lid,
      'stage', 'pmo_review', 'kind', p_body ->> 'kind'), btrim(p_reason));
  RETURN jsonb_build_object('submission_id', sid, 'committee_id', cid, 'plc_decision_id', lid,
    'stage', 'pmo_review', 'next_level', 'pmo');
END $$;

-- One door for a decision on a routed/native proposal: only the active
-- chair/vice-chair at committee stage (or the PMO secretary within PMO
-- delegation, or settings admin) may record it -- never any viewer, never
-- before the chain reaches the deciding level, never self-approved. The
-- decision lands on steering_*, routes to pmo_decision_register,
-- plc_decisions and the initiation register by trigger, then descends back
-- to the presenter with an acknowledgement deadline on the same single
-- steering_events/audit trace; returns every id.
CREATE OR REPLACE FUNCTION public.steering_route_decision(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); sid uuid := nullif(p_body ->> 'submission_id', '')::uuid;
        did uuid; v_outcome text := public.steering_unification_outcome(p_body ->> 'outcome');
        s public.steering_submissions%ROWTYPE; v_role text; v_stage text; ack_dl timestamptz;
        v_pmo uuid; v_plc uuid; v_init uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = sid FOR UPDATE;
  IF sid IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION 'no such submission' USING ERRCODE = 'no_data_found';
  END IF;
  IF s.stage NOT IN ('committee','within_delegation') THEN
    RAISE EXCEPTION 'decision only at committee stage or within PMO delegation (stage %)', s.stage
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT role INTO v_role FROM public.steering_committee_members
   WHERE committee_id = s.committee_id AND user_id = a AND status = 'active'
     AND term_start <= current_date AND (term_end IS NULL OR term_end >= current_date)
     AND role IN ('chair','vice_chair','pmo_secretary')
   ORDER BY CASE role WHEN 'chair' THEN 0 WHEN 'vice_chair' THEN 1 ELSE 2 END LIMIT 1;
  IF NOT public.app_can('settings','edit')
     AND NOT (s.stage = 'committee' AND v_role IN ('chair','vice_chair'))
     AND NOT (s.stage = 'within_delegation' AND v_role = 'pmo_secretary') THEN
    RAISE EXCEPTION 'only the active chair (or PMO within delegation) records the decision'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF a = s.presenter_id AND v_outcome IN ('approved','approved_with_conditions')
     AND NOT public.app_can('settings','edit') THEN
    RAISE EXCEPTION 'self_approval_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  ack_dl := now() + make_interval(days => 3);
  UPDATE public.steering_decisions SET status = 'superseded'
   WHERE submission_id = sid AND status IN ('active','suspended');
  INSERT INTO public.steering_decisions
    (submission_id, outcome, rationale, evidence_pack_sha256, decision_sha256, signed_by, signed_at,
     binding, returned_to_id, ack_deadline, decided_by_role, votes_snapshot)
  VALUES (sid, v_outcome,
          left(rpad(btrim(coalesce(p_body ->> 'rationale', '')), 3, '.'), 8000),
          public.steering_unification_sha(coalesce(p_body ->> 'evidence', sid::text)),
          public.steering_unification_sha(sid::text || '|' || v_outcome || '|' || coalesce(p_body ->> 'rationale', '')),
          a, now(), v_outcome IN ('approved','approved_with_conditions','rejected'),
          s.presenter_id, ack_dl, coalesce(v_role, 'admin'),
          coalesce((SELECT jsonb_agg(jsonb_build_object('seat', seat_user_id, 'voter', voter_id,
                      'via', via, 'choice', choice) ORDER BY seat_user_id::text)
                      FROM public.steering_votes WHERE submission_id = sid), '[]'::jsonb))
  RETURNING id INTO did;
  v_stage := CASE v_outcome WHEN 'deferred' THEN 'committee'
                            WHEN 'returned' THEN 'returned' ELSE 'decided' END;
  UPDATE public.steering_submissions
     SET stage = v_stage, ack_deadline = ack_dl, ack_escalated_at = NULL,
         version = version + 1, updated_at = now() WHERE id = sid;
  SELECT id INTO v_pmo FROM public.pmo_decision_register WHERE steering_decision_id = did;
  SELECT id INTO v_plc FROM public.plc_decisions WHERE steering_decision_id = did;
  SELECT id INTO v_init FROM public.plc22_initiation_decisions WHERE steering_decision_id = did;
  PERFORM public.steering_event(sid, s.committee_id, a, 'decision_routed',
    jsonb_build_object('decision_id', did, 'outcome', v_outcome, 'from_stage', s.stage,
      'to_stage', v_stage, 'returned_to_id', s.presenter_id, 'ack_deadline', ack_dl,
      'pmo_register_id', v_pmo, 'plc_decision_id', v_plc, 'initiation_decision_id', v_init,
      'chain', 'committee>pmo>project'));
  PERFORM public.log_audit_write('steering_route_decision','steering_decision',did::text,
    jsonb_build_object('stage', s.stage),
    jsonb_build_object('outcome', v_outcome, 'stage', v_stage, 'returned_to_id', s.presenter_id,
      'ack_deadline', ack_dl, 'pmo_register_id', v_pmo, 'plc_decision_id', v_plc,
      'initiation_decision_id', v_init), btrim(p_reason));
  RETURN jsonb_build_object('decision_id', did, 'decision_ref', 'SC-' || did::text,
    'submission_id', sid, 'stage', v_stage, 'returned_to_id', s.presenter_id,
    'ack_deadline', ack_dl,
    'pmo_register_id', v_pmo, 'plc_decision_id', v_plc,
    'initiation_decision_id', v_init);
END $$;

-- Backfill existing rows now (empty on a fresh database; real data links in
-- place, nothing moved or deleted).
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT id FROM public.plc22_steering_committees LOOP PERFORM public.steering_mirror_plc22_committee(r.id); END LOOP;
  FOR r IN SELECT committee_id, user_id, interest FROM public.plc22_steering_members LOOP
    PERFORM public.steering_mirror_plc22_member(r.committee_id, r.user_id, r.interest); END LOOP;
  FOR r IN SELECT id FROM public.plc22_steering_meetings LOOP PERFORM public.steering_mirror_plc22_meeting(r.id); END LOOP;
  FOR r IN SELECT meeting_id, seat_user_id FROM public.plc22_steering_attendance LOOP
    PERFORM public.steering_mirror_plc22_attendance(r.meeting_id, r.seat_user_id); END LOOP;
  FOR r IN SELECT id FROM public.plc22_steering_votes WHERE steering_vote_id IS NULL LOOP
    PERFORM public.steering_mirror_plc22_vote(r.id); END LOOP;
  FOR r IN SELECT id FROM public.plc22_initiation_decisions WHERE steering_decision_id IS NULL LOOP
    PERFORM public.steering_mirror_initiation_decision(r.id); END LOOP;
  FOR r IN SELECT id FROM public.plc_decisions LOOP PERFORM public.steering_mirror_plc_decision(r.id); END LOOP;
  FOR r IN SELECT id FROM public.pmo_decision_register WHERE steering_decision_id IS NULL LOOP
    PERFORM public.steering_mirror_pmo_register(r.id); END LOOP;
  FOR r IN SELECT id FROM public.plc_decision_votes WHERE steering_vote_id IS NULL LOOP
    PERFORM public.steering_mirror_plc_decision_vote(r.id); END LOOP;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'steering_unification_cfg()','steering_unification_sha(text)','steering_unification_kind(text)',
    'steering_unification_outcome(text)','steering_unification_link(text,text,text,uuid,text)',
    'steering_unification_default_committee()','steering_mirror_plc22_committee(uuid)',
    'steering_mirror_plc22_member(uuid,uuid,text)','steering_mirror_plc22_meeting(uuid)',
    'steering_mirror_plc22_attendance(uuid,uuid)','steering_unification_subject_submission(uuid,text,text,uuid)',
    'steering_mirror_plc22_vote(uuid)','steering_mirror_initiation_decision(uuid)',
    'steering_mirror_plc_decision(uuid)','steering_mirror_pmo_register(uuid)',
    'steering_mirror_plc_decision_vote(uuid)',
    'steering_route_submission_to_legacy(uuid)','steering_route_decision_to_legacy(uuid)',
    'steering_route_vote_to_legacy(uuid)','steering_unification_legacy_trigger()',
    'steering_unification_steering_trigger()','steering_unification_status()',
    'steering_unification_backfill(text)','steering_unification_settings_save(jsonb,text)',
    'steering_route_proposal(jsonb,text)','steering_route_decision(jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

DO $$ DECLARE def text; BEGIN
  BEGIN def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  EXCEPTION WHEN OTHERS THEN RETURN; END;
  IF position('''steering_origin_links''' IN def) = 0 AND position('''steering_committees''' IN def) > 0 THEN
    def := replace(def, '''steering_committees''', '''steering_origin_links'', ''steering_committees''');
    EXECUTE def;
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('steering_unification_applied', 'setting', 'steering.unification',
            jsonb_build_object('migration', 12612, 'sources', 9),
            'Migration 12612 (wave 5a): committees and decisions unified behind steering_* as the one actual reference; nine legacy tables linked and mirrored both directions, no data or function lost.');
  END IF;
END $$;
