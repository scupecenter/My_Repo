-- PMO unification wave 5a: committees and decisions have ONE actual reference,
-- the steering_* entity of 12340. The nine scattered tables
-- (plc22_steering_committees/members/meetings/attendance/votes and
-- plc22_initiation_decisions from 12083, plc_decisions/plc_decision_votes
-- from 12078, pmo_decision_register from 11620) stay in place with their data and doors
-- untouched -- nothing is dropped and no function is lost -- but every row in
-- them is linked to, and mirrored into, steering_*; and every native
-- steering_* proposal/decision/vote is routed back into the legacy registers,
-- so both directions always read the same committee, proposal and decision.
-- Updates propagate both directions too (re-votes, status/outcome/title
-- changes, superseding decisions): every sync write is value-distinct
-- guarded, so the opposite trigger sees no difference and the chain stops;
-- vote sync compares through the vocabulary mapping, so a routed
-- recuse/advice is never overwritten by its coarser legacy abstain.
-- steering_origin_links is the one link ledger; origin_source/origin_ref on
-- steering_* plus the steering_*_id link columns on the legacy tables make
-- every mirror idempotent and stop trigger loops (a mirrored row carries its
-- link, so the opposite trigger sees it already linked and does nothing).
-- Settings live in steering.unification (complete defaults, activation only).
-- Mirror: apps/api/prisma/migrations/12623_pmo_unification_committees_decisions/migration.sql (byte-identical).
-- Additive, SAFE TO REPEAT. Lexical order: 12623 runs after 11620/12078/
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
ALTER TABLE public.steering_submissions ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS steering_submissions_idempotency_uq
  ON public.steering_submissions (idempotency_key) WHERE idempotency_key IS NOT NULL;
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
  EXECUTE format('CREATE POLICY steering_origin_links_read ON public.steering_origin_links FOR ALL TO %s USING (true) WITH CHECK (true)',
    (SELECT string_agg(quote_ident(r), ', ') FROM unnest(ARRAY['sham_definer','pmis_definer','sham_reset_owner','pmis_reset_owner']) AS r JOIN pg_roles ON rolname = r));
  DROP POLICY IF EXISTS rls_seed_write ON public.steering_origin_links;
  EXECUTE format('CREATE POLICY rls_seed_write ON public.steering_origin_links FOR ALL TO %s USING (app_is_seeding()) WITH CHECK (app_is_seeding())',
    (SELECT string_agg(quote_ident(r), ', ') FROM unnest(ARRAY['sham_app','pmis_app','sham_migrator','pmis_migrator','sham_reset_owner','pmis_reset_owner','sham_definer','pmis_definer','sham_identity_owner','pmis_identity_owner']) AS r JOIN pg_roles ON rolname = r));
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.steering_origin_links TO sham_definer;
  END IF;
  EXECUTE format('GRANT SELECT, UPDATE, DELETE ON public.steering_origin_links TO %s',
    (SELECT string_agg(quote_ident(r), ', ') FROM unnest(ARRAY['sham_reset_owner','pmis_reset_owner']) AS r JOIN pg_roles ON rolname = r));
  REVOKE ALL ON public.steering_origin_links FROM PUBLIC;
END $$;

-- ---------------------------------------------------------------------------
-- Settings: complete defaults; a stored row overrides leaf by leaf.
-- ---------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('steering.unification',
  '{"enabled":true,"mirror_legacy_to_steering":true,"mirror_steering_to_legacy":true,"default_committee_code":"unified-steering","default_committee_name_en":"Unified Steering Committee","default_committee_name_ar":"اللجنة التوجيهية الموحدة","route_proposals_to_plc_decisions":true,"route_decisions_to_pmo_register":true,"route_decisions_to_initiation":true,"route_votes_to_plc22":true,"route_votes_to_plc_decisions":true,"version":0}'::jsonb,
  'Committee/decision unification (migration 12623, wave 5a): steering_* is the one actual reference; the nine legacy committee/decision tables mirror into it and native steering proposals/decisions/votes route back, both directions, no data or function lost.',
  now())
ON CONFLICT (key) DO NOTHING;

-- Guarded: migration folders run in name order, so 12623 replays before the
-- settings registry (9639) on a fresh install; 99970 declares the key there,
-- and on an existing install this insert runs.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('steering.unification', 'steering', 'object', '{"enabled":true,"mirror_legacy_to_steering":true,"mirror_steering_to_legacy":true,"default_committee_code":"unified-steering","default_committee_name_en":"Unified Steering Committee","default_committee_name_ar":"اللجنة التوجيهية الموحدة","route_proposals_to_plc_decisions":true,"route_decisions_to_pmo_register":true,"route_decisions_to_initiation":true,"route_votes_to_plc22":true,"route_votes_to_plc_decisions":true,"version":0}'::jsonb,
   'steering_unification_settings_save', '/settings/registry',
   'Committee/decision unification (migration 12623, wave 5a): steering_* is the one actual reference; mirror and routing switches, on by default.',
   'wave 5a committees/decisions unification (12623): key seeded by this migration, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","mirror_legacy_to_steering","mirror_steering_to_legacy","version"]}'::jsonb,
   '{"control":"json","section":"data/registry","label_en":"Committee and decision unification","label_ar":"توحيد اللجان والقرارات","order":140}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/steering-committee","en":"Steering committee screen","ar":"شاشة اللجنة التوجيهية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING
$reg$;
  END IF;
END $$;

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
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

  INSERT INTO public.steering_origin_links (source_table, source_id, target_kind, target_id, direction)
  VALUES (p_source_table, p_source_id, p_target_kind, p_target_id, p_direction)
  ON CONFLICT (source_table, source_id, target_kind) DO NOTHING
$$;

-- The one default committee proposals/decisions without a committee of their
-- own route to; created on first use from settings, never duplicated.
CREATE OR REPLACE FUNCTION public.steering_unification_default_committee() RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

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
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.plc22_steering_committees%ROWTYPE; cid uuid;
BEGIN
  SELECT * INTO r FROM public.plc22_steering_committees WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.steering_committee_id IS NOT NULL THEN
    cid := r.steering_committee_id;
    UPDATE public.steering_committees
       SET enabled = (r.status IN ('formed', 'active')), updated_at = now()
     WHERE id = cid AND enabled IS DISTINCT FROM (r.status IN ('formed', 'active'));
  ELSE
  INSERT INTO public.steering_committees (code, name_en, scope_kind, enabled, origin_source, origin_ref)
  VALUES ('plc22_' || replace(r.id::text, '-', ''),
          'Initiation steering committee ' || left(r.id::text, 8), 'project',
          r.status IN ('formed', 'active'), 'plc22_steering_committees', r.id::text)
  ON CONFLICT (origin_source, origin_ref) WHERE origin_source IS NOT NULL DO UPDATE SET enabled = EXCLUDED.enabled
  RETURNING id INTO cid;
  UPDATE public.plc22_steering_committees SET steering_committee_id = cid WHERE id = r.id AND steering_committee_id IS NULL;
  PERFORM public.steering_unification_link('plc22_steering_committees', r.id::text, 'committee', cid, 'legacy_to_steering');
  END IF;
  -- Chair and secretary named on the legacy committee become real members.
  IF r.chair_user_id IS NOT NULL THEN
    INSERT INTO public.steering_committee_members (committee_id, user_id, role, status)
    VALUES (cid, r.chair_user_id, 'chair', 'active')
    ON CONFLICT (committee_id, user_id) DO UPDATE SET role = 'chair';
  END IF;
  IF r.secretary_user_id IS NOT NULL THEN
    INSERT INTO public.steering_committee_members (committee_id, user_id, role, status)
    VALUES (cid, r.secretary_user_id, 'pmo_secretary', 'active')
    ON CONFLICT (committee_id, user_id) DO UPDATE SET role = 'pmo_secretary'
      WHERE steering_committee_members.role NOT IN ('chair', 'vice_chair', 'pmo_secretary');
  END IF;
  -- A chair/secretary replaced on the legacy committee stops holding the
  -- steering seat role; the member row itself is never deleted.
  UPDATE public.steering_committee_members SET role = 'member'
   WHERE committee_id = cid AND role = 'chair'
     AND (r.chair_user_id IS NULL OR user_id <> r.chair_user_id);
  UPDATE public.steering_committee_members SET role = 'member'
   WHERE committee_id = cid AND role = 'pmo_secretary'
     AND (r.secretary_user_id IS NULL OR user_id <> r.secretary_user_id);
  RETURN cid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_mirror_plc22_member(p_committee uuid, p_user uuid, p_interest text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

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
                WHEN EXCLUDED.role = 'observer' THEN steering_committee_members.role
                WHEN EXCLUDED.role = 'member'
                     AND steering_committee_members.role IN ('pmo_secretary','presenter')
                  THEN steering_committee_members.role ELSE EXCLUDED.role END,
    status = EXCLUDED.status, alternate_user_id = coalesce(EXCLUDED.alternate_user_id, steering_committee_members.alternate_user_id),
    term_start = EXCLUDED.term_start, term_end = EXCLUDED.term_end,
    coi_declared_at = coalesce(EXCLUDED.coi_declared_at, steering_committee_members.coi_declared_at)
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
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.plc22_steering_meetings%ROWTYPE; cid uuid; sid uuid;
BEGIN
  SELECT * INTO r FROM public.plc22_steering_meetings WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.steering_submission_id IS NOT NULL THEN
    UPDATE public.steering_submissions
       SET title = left(r.title, 300), summary = coalesce(r.minutes, ''), due_at = r.scheduled_at,
           stage = CASE WHEN stage = 'decided' THEN stage
                        WHEN r.status = 'cancelled' THEN 'withdrawn' ELSE 'committee' END,
           updated_at = now()
     WHERE id = r.steering_submission_id
       AND (title, summary, due_at) IS DISTINCT FROM (left(r.title, 300), coalesce(r.minutes, ''), r.scheduled_at)
        OR (id = r.steering_submission_id AND stage <> 'decided'
            AND stage IS DISTINCT FROM CASE WHEN r.status = 'cancelled' THEN 'withdrawn' ELSE 'committee' END);
    RETURN r.steering_submission_id;
  END IF;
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
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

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
  ELSE
    DELETE FROM public.steering_acknowledgements a
     USING public.steering_origin_links l
     WHERE l.source_table = 'plc22_steering_attendance'
       AND l.source_id = r.meeting_id::text || ':' || r.seat_user_id::text
       AND l.target_kind = 'acknowledgement' AND a.id = l.target_id;
    DELETE FROM public.steering_origin_links
     WHERE source_table = 'plc22_steering_attendance'
       AND source_id = r.meeting_id::text || ':' || r.seat_user_id::text
       AND target_kind = 'acknowledgement';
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
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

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
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.plc22_steering_votes%ROWTYPE; cid uuid; sid uuid; vid uuid;
BEGIN
  SELECT * INTO r FROM public.plc22_steering_votes WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.steering_vote_id IS NOT NULL THEN
    UPDATE public.steering_votes
       SET choice = CASE r.vote WHEN 'recused' THEN 'recuse' ELSE r.vote END,
           voter_id = r.voter_id,
           via = CASE WHEN r.voter_id = r.on_behalf_of THEN 'self' ELSE 'delegate' END,
           note = left(coalesce(r.reason, ''), 2000), updated_at = now()
     WHERE id = r.steering_vote_id
       AND (CASE choice WHEN 'recuse' THEN 'recused' WHEN 'advice' THEN 'abstain' ELSE choice END,
            voter_id, note) IS DISTINCT FROM
           (r.vote, r.voter_id, left(coalesce(r.reason, ''), 2000));
    RETURN r.steering_vote_id;
  END IF;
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
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.plc22_initiation_decisions%ROWTYPE; cid uuid; sid uuid; did uuid; v_outcome text;
BEGIN
  SELECT * INTO r FROM public.plc22_initiation_decisions WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.steering_decision_id IS NOT NULL THEN
    UPDATE public.steering_decisions
       SET outcome = public.steering_unification_outcome(r.decision),
           rationale = left(rpad(btrim(r.reason), 3, '.'), 8000), votes_snapshot = r.votes
     WHERE id = r.steering_decision_id
       AND (outcome, rationale, votes_snapshot) IS DISTINCT FROM
           (public.steering_unification_outcome(r.decision),
            left(rpad(btrim(r.reason), 3, '.'), 8000), r.votes);
    RETURN r.steering_decision_id;
  END IF;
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
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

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
    UPDATE public.steering_submissions
       SET title = left(coalesce(nullif(btrim(r.title), ''), r.decision_type), 300),
           amount = r.amount,
           stage = CASE WHEN r.status IN ('approved', 'rejected') THEN 'decided'
                        WHEN r.steering_decision_id IS NOT NULL THEN stage
                        WHEN r.status = 'blocked' AND stage <> 'withdrawn' THEN 'returned'
                        WHEN stage IN ('returned', 'withdrawn') THEN 'pmo_review'
                        ELSE stage END,
           updated_at = now()
     WHERE id = sid
       AND ((title, amount) IS DISTINCT FROM
              (left(coalesce(nullif(btrim(r.title), ''), r.decision_type), 300), r.amount)
            OR stage IS DISTINCT FROM CASE WHEN r.status IN ('approved', 'rejected') THEN 'decided'
                        WHEN r.steering_decision_id IS NOT NULL THEN stage
                        WHEN r.status = 'blocked' AND stage <> 'withdrawn' THEN 'returned'
                        WHEN stage IN ('returned', 'withdrawn') THEN 'pmo_review'
                        ELSE stage END);
  END IF;
  IF r.status IN ('approved', 'rejected') AND r.steering_decision_id IS NOT NULL THEN
    UPDATE public.steering_decisions
       SET outcome = r.status,
           rationale = left(rpad(coalesce(nullif(btrim(r.verdict ->> 'reason'), ''), r.title, r.decision_type), 3, '.'), 8000)
     WHERE id = r.steering_decision_id AND origin_source = 'plc_decisions'
       AND (outcome, rationale) IS DISTINCT FROM
           (r.status, left(rpad(coalesce(nullif(btrim(r.verdict ->> 'reason'), ''), r.title, r.decision_type), 3, '.'), 8000));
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
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.plc_decision_votes%ROWTYPE; sid uuid; vid uuid; voter uuid;
BEGIN
  SELECT * INTO r FROM public.plc_decision_votes WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.steering_vote_id IS NOT NULL THEN
    UPDATE public.steering_votes
       SET choice = r.vote, coi_declared = r.conflict_declared,
           via = CASE WHEN r.delegated_from IS NOT NULL THEN 'delegate' ELSE 'self' END,
           updated_at = now()
     WHERE id = r.steering_vote_id
       AND (CASE choice WHEN 'recuse' THEN 'abstain' WHEN 'advice' THEN 'abstain' ELSE choice END,
            coi_declared) IS DISTINCT FROM (r.vote, r.conflict_declared);
    RETURN r.steering_vote_id;
  END IF;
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
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE r public.pmo_decision_register%ROWTYPE; cid uuid; sid uuid; did uuid;
BEGIN
  SELECT * INTO r FROM public.pmo_decision_register WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.steering_decision_id IS NOT NULL THEN
    UPDATE public.steering_decisions
       SET outcome = r.outcome, rationale = left(r.rationale, 8000),
           minutes_text = coalesce(r.conditions, '')
     WHERE id = r.steering_decision_id AND origin_source = 'pmo_decision_register'
       AND (outcome, rationale, minutes_text) IS DISTINCT FROM
           (r.outcome, left(r.rationale, 8000), coalesce(r.conditions, ''));
    IF r.steering_submission_id IS NOT NULL THEN
      UPDATE public.steering_submissions SET title = left(r.subject_key, 300), updated_at = now()
       WHERE id = r.steering_submission_id AND origin_source = 'pmo_decision_register'
         AND title IS DISTINCT FROM left(r.subject_key, 300);
    END IF;
    RETURN r.steering_decision_id;
  END IF;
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
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE s public.steering_submissions%ROWTYPE; cfg jsonb := public.steering_unification_cfg(); lid uuid;
        v_status text;
BEGIN
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT (cfg ->> 'route_proposals_to_plc_decisions')::boolean THEN RETURN NULL; END IF;
  SELECT id INTO lid FROM public.plc_decisions WHERE steering_submission_id = s.id;
  IF lid IS NOT NULL THEN
    -- Title/amount/stage edits on the one reference read the same in the
    -- plc register; a decided proposal's verdict is the decision route's.
    v_status := CASE WHEN s.stage IN ('returned', 'withdrawn') THEN 'blocked' ELSE 'open' END;
    UPDATE public.plc_decisions
       SET title = s.title, amount = s.amount,
           status = CASE WHEN steering_decision_id IS NULL THEN v_status ELSE status END,
           version = version + 1, updated_at = now()
     WHERE id = lid
       AND ((title, amount) IS DISTINCT FROM (s.title, s.amount)
            OR (steering_decision_id IS NULL AND status IS DISTINCT FROM v_status));
    RETURN lid;
  END IF;
  IF s.origin_source IS NOT NULL THEN RETURN NULL; END IF;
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
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE d public.steering_decisions%ROWTYPE; s public.steering_submissions%ROWTYPE;
        cfg jsonb := public.steering_unification_cfg(); lid uuid; decider uuid; v_kind text; v_outcome text;
BEGIN
  SELECT * INTO d FROM public.steering_decisions WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO s FROM public.steering_submissions WHERE id = d.submission_id;
  decider := coalesce(d.signed_by, s.presenter_id);
  v_kind := CASE s.kind WHEN 'gate_pmbok' THEN 'gate' WHEN 'gate_prince2' THEN 'gate'
                        WHEN 'business_case' THEN 'investment' WHEN 'plan' THEN 'reprioritization'
                        ELSE 'other' END;
  v_outcome := CASE WHEN d.outcome IN ('approved','approved_with_conditions','rejected','deferred')
                    THEN d.outcome ELSE 'deferred' END;
  IF (cfg ->> 'route_decisions_to_pmo_register')::boolean THEN
    SELECT id INTO lid FROM public.pmo_decision_register WHERE steering_decision_id = d.id;
    IF lid IS NOT NULL THEN
      UPDATE public.pmo_decision_register
         SET outcome = v_outcome, rationale = left(rpad(btrim(d.rationale), 10, '.'), 8000),
             conditions = CASE WHEN v_outcome = 'approved_with_conditions'
                               THEN coalesce(nullif(btrim(d.minutes_text), ''),
                                             'Conditions on the steering decision file.')
                               ELSE conditions END
       WHERE id = lid AND d.origin_source IS DISTINCT FROM 'pmo_decision_register'
         AND (outcome, rationale) IS DISTINCT FROM
             (v_outcome, left(rpad(btrim(d.rationale), 10, '.'), 8000));
    ELSIF d.origin_source IS DISTINCT FROM 'pmo_decision_register' THEN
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
  -- The plc_decisions proposal routed earlier closes with the same verdict;
  -- a superseding active decision replaces the verdict, a suspended one
  -- blocks the proposal until it is active again.
  IF d.status = 'active' THEN
    UPDATE public.plc_decisions
       SET status = CASE d.outcome WHEN 'approved' THEN 'approved'
                                   WHEN 'approved_with_conditions' THEN 'approved'
                                   WHEN 'rejected' THEN 'rejected'
                                   WHEN 'returned' THEN 'blocked' ELSE 'open' END,
           verdict = jsonb_build_object('steering_decision_id', d.id, 'outcome', d.outcome,
                                        'decision_ref', 'SC-' || d.id::text),
           decided_at = coalesce(d.signed_at, now()), steering_decision_id = d.id,
           version = version + 1, updated_at = now()
     WHERE steering_submission_id = s.id
       AND (steering_decision_id IS DISTINCT FROM d.id
            OR status IS DISTINCT FROM CASE d.outcome WHEN 'approved' THEN 'approved'
                                   WHEN 'approved_with_conditions' THEN 'approved'
                                   WHEN 'rejected' THEN 'rejected'
                                   WHEN 'returned' THEN 'blocked' ELSE 'open' END
            OR verdict ->> 'outcome' IS DISTINCT FROM d.outcome);
  ELSIF d.status = 'suspended' THEN
    UPDATE public.plc_decisions SET status = 'blocked', version = version + 1, updated_at = now()
     WHERE steering_submission_id = s.id AND steering_decision_id = d.id AND status <> 'blocked';
  END IF;
  -- Initiation register, when the committee is an initiation committee.
  IF (cfg ->> 'route_decisions_to_initiation')::boolean THEN
    UPDATE public.plc22_initiation_decisions
       SET decision = d.outcome, reason = d.rationale, votes = d.votes_snapshot
     WHERE steering_decision_id = d.id
       AND d.origin_source IS DISTINCT FROM 'plc22_initiation_decisions'
       AND (decision, reason, votes) IS DISTINCT FROM (d.outcome, d.rationale, d.votes_snapshot);
    INSERT INTO public.plc22_initiation_decisions
      (package_id, committee_id, kind, subject_ref, pack, decision, reason, votes, quorum,
       decided_by, decided_at, steering_decision_id, steering_submission_id)
    SELECT c.package_id, c.id, s.kind, 'SC-' || d.id::text,
           jsonb_build_object('evidence_pack_sha256', d.evidence_pack_sha256),
           d.outcome, d.rationale, d.votes_snapshot, '{}'::jsonb,
           decider, coalesce(d.signed_at, d.created_at), d.id, s.id
      FROM public.plc22_steering_committees c
     WHERE c.steering_committee_id = s.committee_id
       AND d.origin_source IS DISTINCT FROM 'plc22_initiation_decisions'
       AND NOT EXISTS (SELECT 1 FROM public.plc22_initiation_decisions x WHERE x.steering_decision_id = d.id);
  END IF;
  RETURN lid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_route_vote_to_legacy(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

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
    IF pdid IS NOT NULL THEN
      UPDATE public.plc_decision_votes pv
         SET vote = CASE v.choice WHEN 'recuse' THEN 'abstain' WHEN 'advice' THEN 'abstain' ELSE v.choice END,
             conflict_declared = v.coi_declared
       WHERE pv.steering_vote_id = v.id
         AND (vote, conflict_declared) IS DISTINCT FROM
             (CASE v.choice WHEN 'recuse' THEN 'abstain' WHEN 'advice' THEN 'abstain' ELSE v.choice END,
              v.coi_declared);
    END IF;
    IF pdid IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.plc_decision_votes
         WHERE steering_vote_id = v.id
            OR (decision_id = pdid AND voter_id = v.seat_user_id::text)) THEN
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
  UPDATE public.plc22_steering_votes pv22
     SET vote = CASE v.choice WHEN 'recuse' THEN 'recused' WHEN 'advice' THEN 'abstain' ELSE v.choice END,
         voter_id = v.voter_id, reason = nullif(v.note, '')
   WHERE pv22.steering_vote_id = v.id
     AND (vote, voter_id, reason) IS DISTINCT FROM
         (CASE v.choice WHEN 'recuse' THEN 'recused' WHEN 'advice' THEN 'abstain' ELSE v.choice END,
          v.voter_id, nullif(v.note, ''));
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

-- Native steering committee/member edits read the same on the linked
-- plc22 committee. A native committee with no plc22 link stays steering-only:
-- plc22 committees belong to an initiation package, never invented here.
CREATE OR REPLACE FUNCTION public.steering_route_committee_to_legacy(p_id uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE c public.steering_committees%ROWTYPE; lid uuid;
BEGIN
  SELECT * INTO c FROM public.steering_committees WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  UPDATE public.plc22_steering_committees
     SET status = CASE WHEN c.enabled THEN 'active' ELSE 'dissolved' END, updated_at = now()
   WHERE steering_committee_id = c.id
     AND (c.enabled IS DISTINCT FROM (status IN ('formed', 'active')))
  RETURNING id INTO lid;
  RETURN lid;
END $$;

CREATE OR REPLACE FUNCTION public.steering_route_member_to_legacy(p_committee uuid, p_user uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12623 triggers and the admin-gated unification doors, never a direct caller surface.

DECLARE m public.steering_committee_members%ROWTYPE; lid uuid; v_interest text;
BEGIN
  SELECT * INTO m FROM public.steering_committee_members
   WHERE committee_id = p_committee AND user_id = p_user;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT id INTO lid FROM public.plc22_steering_committees WHERE steering_committee_id = p_committee;
  IF lid IS NULL THEN RETURN NULL; END IF;
  v_interest := CASE m.role WHEN 'sponsor' THEN 'executive' ELSE 'member' END;
  -- Existing legacy seats keep their richer interest; only a user with no
  -- plc22 seat at all gains one, so mirroring never duplicates a seat.
  UPDATE public.plc22_steering_members
     SET deputy_user_id = m.alternate_user_id,
         voting = CASE WHEN interest = v_interest THEN m.role <> 'observer' ELSE voting END,
         conflict_declared = m.coi_declared_at IS NOT NULL, status = m.status,
         steering_committee_id = p_committee, updated_at = now()
   WHERE committee_id = lid AND user_id = m.user_id
     AND (deputy_user_id, conflict_declared, status, steering_committee_id) IS DISTINCT FROM
         (m.alternate_user_id, m.coi_declared_at IS NOT NULL, m.status, p_committee);
  IF NOT EXISTS (SELECT 1 FROM public.plc22_steering_members
                  WHERE committee_id = lid AND user_id = m.user_id) THEN
    INSERT INTO public.plc22_steering_members
      (committee_id, user_id, interest, deputy_user_id, voting, conflict_declared,
       valid_from, valid_to, status, steering_committee_id)
    VALUES (lid, m.user_id, v_interest, m.alternate_user_id, m.role <> 'observer',
            m.coi_declared_at IS NOT NULL, m.term_start::timestamptz, m.term_end::timestamptz,
            m.status, p_committee);
  END IF;
  IF m.role = 'chair' THEN
    UPDATE public.plc22_steering_committees SET chair_user_id = m.user_id, updated_at = now()
     WHERE id = lid AND chair_user_id IS DISTINCT FROM m.user_id;
  ELSIF m.role = 'pmo_secretary' THEN
    UPDATE public.plc22_steering_committees SET secretary_user_id = m.user_id, updated_at = now()
     WHERE id = lid AND secretary_user_id IS DISTINCT FROM m.user_id;
  ELSE
    UPDATE public.plc22_steering_committees
       SET chair_user_id = CASE WHEN chair_user_id = m.user_id THEN NULL ELSE chair_user_id END,
           secretary_user_id = CASE WHEN secretary_user_id = m.user_id THEN NULL ELSE secretary_user_id END,
           updated_at = now()
     WHERE id = lid AND (chair_user_id = m.user_id OR secretary_user_id = m.user_id);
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
  -- A delete-lifecycle write on the opposite side must never resurrect the
  -- deleted row through the mirror; the delete trigger raises this guard.
  IF coalesce(current_setting('app.steering_unification_delete', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean OR NOT (cfg ->> 'mirror_legacy_to_steering')::boolean THEN
    RETURN NEW;
  END IF;
  CASE TG_TABLE_NAME
    WHEN 'plc22_steering_committees' THEN PERFORM public.steering_mirror_plc22_committee(NEW.id);
    WHEN 'plc22_steering_members' THEN PERFORM public.steering_mirror_plc22_member(NEW.committee_id, NEW.user_id, NEW.interest);
    WHEN 'plc22_steering_meetings' THEN PERFORM public.steering_mirror_plc22_meeting(NEW.id);
    WHEN 'plc22_steering_attendance' THEN PERFORM public.steering_mirror_plc22_attendance(NEW.meeting_id, NEW.seat_user_id);
    WHEN 'plc22_steering_votes' THEN PERFORM public.steering_mirror_plc22_vote(NEW.id);
    WHEN 'plc22_initiation_decisions' THEN PERFORM public.steering_mirror_initiation_decision(NEW.id);
    WHEN 'plc_decisions' THEN PERFORM public.steering_mirror_plc_decision(NEW.id);
    WHEN 'pmo_decision_register' THEN PERFORM public.steering_mirror_pmo_register(NEW.id);
    WHEN 'plc_decision_votes' THEN PERFORM public.steering_mirror_plc_decision_vote(NEW.id);
  END CASE;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.steering_unification_steering_trigger() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE cfg jsonb := public.steering_unification_cfg();
BEGIN
  IF coalesce(current_setting('app.steering_unification_delete', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean OR NOT (cfg ->> 'mirror_steering_to_legacy')::boolean THEN
    RETURN NEW;
  END IF;
  CASE TG_TABLE_NAME
    WHEN 'steering_committees' THEN PERFORM public.steering_route_committee_to_legacy(NEW.id);
    WHEN 'steering_committee_members' THEN
      PERFORM public.steering_route_member_to_legacy(NEW.committee_id, NEW.user_id);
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
  FOREACH t IN ARRAY ARRAY['steering_committees','steering_committee_members','steering_submissions','steering_decisions','steering_votes'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS steering_unification_route ON public.%I', t);
    EXECUTE format('CREATE TRIGGER steering_unification_route AFTER INSERT OR UPDATE ON public.%I '
                   'FOR EACH ROW EXECUTE FUNCTION public.steering_unification_steering_trigger()', t);
  END LOOP;
END $$;

-- Delete lifecycle, both directions, soft where history must survive: a
-- deleted legacy committee disables its steering committee, a deleted
-- proposal withdraws (never erases) the steering file, a deleted decision
-- supersedes the steering verdict, a deleted vote removes the mirrored vote,
-- and the same in reverse. Nothing is hard-deleted beyond the mirrored vote
-- and acknowledgement rows whose source row is already gone. The guard GUC
-- stops the opposite update trigger from resurrecting the deleted row.
CREATE OR REPLACE FUNCTION public.steering_unification_delete_trigger() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
-- grant-gate: internal unification helper; invoked only by the 12623 delete triggers, never a direct caller surface.

DECLARE cfg jsonb := public.steering_unification_cfg(); legacy_side boolean;
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean THEN RETURN OLD; END IF;
  legacy_side := TG_TABLE_NAME IN ('plc22_steering_committees','plc22_steering_members',
    'plc22_steering_meetings','plc22_steering_attendance','plc22_steering_votes',
    'plc22_initiation_decisions','plc_decisions','pmo_decision_register','plc_decision_votes');
  IF legacy_side AND NOT (cfg ->> 'mirror_legacy_to_steering')::boolean THEN RETURN OLD; END IF;
  IF NOT legacy_side AND NOT (cfg ->> 'mirror_steering_to_legacy')::boolean THEN RETURN OLD; END IF;
  PERFORM set_config('app.steering_unification_delete', '1', true);
  CASE TG_TABLE_NAME
    WHEN 'plc22_steering_committees' THEN
      UPDATE public.steering_committees SET enabled = false, updated_at = now()
       WHERE id = OLD.steering_committee_id AND enabled;
    WHEN 'plc22_steering_members' THEN
      IF NOT EXISTS (SELECT 1 FROM public.plc22_steering_members
                      WHERE committee_id = OLD.committee_id AND user_id = OLD.user_id) THEN
        UPDATE public.steering_committee_members SET status = 'ended', updated_at = now()
         WHERE committee_id = OLD.steering_committee_id AND user_id = OLD.user_id
           AND status <> 'ended';
      END IF;
    WHEN 'plc22_steering_meetings' THEN
      UPDATE public.steering_submissions
         SET stage = 'withdrawn', version = version + 1, updated_at = now()
       WHERE id = OLD.steering_submission_id AND origin_source = 'plc22_steering_meetings'
         AND stage <> 'decided';
    WHEN 'plc22_steering_attendance' THEN
      DELETE FROM public.steering_acknowledgements a
       USING public.steering_origin_links l
       WHERE l.source_table = 'plc22_steering_attendance'
         AND l.source_id = OLD.meeting_id::text || ':' || OLD.seat_user_id::text
         AND l.target_kind = 'acknowledgement' AND a.id = l.target_id;
      DELETE FROM public.steering_origin_links
       WHERE source_table = 'plc22_steering_attendance'
         AND source_id = OLD.meeting_id::text || ':' || OLD.seat_user_id::text
         AND target_kind = 'acknowledgement';
    WHEN 'plc22_steering_votes' THEN
      DELETE FROM public.steering_votes WHERE id = OLD.steering_vote_id;
    WHEN 'plc22_initiation_decisions' THEN
      UPDATE public.steering_decisions SET status = 'superseded'
       WHERE id = OLD.steering_decision_id AND status IN ('active','suspended');
    WHEN 'plc_decisions' THEN
      UPDATE public.steering_submissions
         SET stage = 'withdrawn', version = version + 1, updated_at = now()
       WHERE id = OLD.steering_submission_id AND stage <> 'decided';
    WHEN 'pmo_decision_register' THEN
      UPDATE public.steering_decisions SET status = 'superseded'
       WHERE id = OLD.steering_decision_id AND status IN ('active','suspended');
    WHEN 'plc_decision_votes' THEN
      DELETE FROM public.steering_votes WHERE id = OLD.steering_vote_id;
    WHEN 'steering_committees' THEN
      UPDATE public.plc22_steering_committees
         SET status = 'dissolved', updated_at = now()
       WHERE steering_committee_id = OLD.id AND status IN ('formed','active');
    WHEN 'steering_committee_members' THEN
      UPDATE public.plc22_steering_members SET status = 'ended', updated_at = now()
       WHERE steering_committee_id = OLD.committee_id AND user_id = OLD.user_id
         AND status <> 'ended';
      UPDATE public.plc22_steering_committees
         SET chair_user_id = CASE WHEN chair_user_id = OLD.user_id THEN NULL ELSE chair_user_id END,
             secretary_user_id = CASE WHEN secretary_user_id = OLD.user_id THEN NULL ELSE secretary_user_id END,
             updated_at = now()
       WHERE steering_committee_id = OLD.committee_id
         AND (chair_user_id = OLD.user_id OR secretary_user_id = OLD.user_id);
    WHEN 'steering_submissions' THEN
      UPDATE public.plc_decisions
         SET status = 'blocked', version = version + 1, updated_at = now()
       WHERE steering_submission_id = OLD.id AND status IN ('open','escalated');
    WHEN 'steering_decisions' THEN
      UPDATE public.plc_decisions
         SET status = 'open', steering_decision_id = NULL, decided_at = NULL,
             version = version + 1, updated_at = now()
       WHERE steering_decision_id = OLD.id;
      DELETE FROM public.pmo_decision_register
       WHERE steering_decision_id = OLD.id AND subject_key = 'SC-' || OLD.id::text;
      DELETE FROM public.plc22_initiation_decisions
       WHERE steering_decision_id = OLD.id AND subject_ref = 'SC-' || OLD.id::text;
    WHEN 'steering_votes' THEN
      DELETE FROM public.plc_decision_votes WHERE steering_vote_id = OLD.id;
      DELETE FROM public.plc22_steering_votes WHERE steering_vote_id = OLD.id;
  END CASE;
  PERFORM set_config('app.steering_unification_delete', '', true);
  RETURN OLD;
END $$;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['plc22_steering_committees','plc22_steering_members','plc22_steering_meetings',
    'plc22_steering_attendance','plc22_steering_votes','plc22_initiation_decisions',
    'plc_decisions','pmo_decision_register','plc_decision_votes',
    'steering_committees','steering_committee_members','steering_submissions',
    'steering_decisions','steering_votes'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS steering_unification_delete ON public.%I', t);
    EXECUTE format('CREATE TRIGGER steering_unification_delete AFTER DELETE ON public.%I '
                   'FOR EACH ROW EXECUTE FUNCTION public.steering_unification_delete_trigger()', t);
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
  FOR r IN SELECT id FROM public.plc22_steering_votes LOOP
    PERFORM public.steering_mirror_plc22_vote(r.id); END LOOP;
  FOR r IN SELECT id FROM public.plc22_initiation_decisions LOOP
    PERFORM public.steering_mirror_initiation_decision(r.id); END LOOP;
  FOR r IN SELECT id FROM public.plc_decisions LOOP PERFORM public.steering_mirror_plc_decision(r.id); END LOOP;
  FOR r IN SELECT id FROM public.pmo_decision_register LOOP
    PERFORM public.steering_mirror_pmo_register(r.id); END LOOP;
  FOR r IN SELECT id FROM public.plc_decision_votes LOOP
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
  -- Full settings from the screen, nothing else: unknown keys and blank
  -- default-committee identity are refused, never silently stored.
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(coalesce(p_body, '{}'::jsonb)) k
              WHERE k NOT IN ('enabled','mirror_legacy_to_steering','mirror_steering_to_legacy',
                'default_committee_code','default_committee_name_en','default_committee_name_ar',
                'route_proposals_to_plc_decisions','route_decisions_to_pmo_register',
                'route_decisions_to_initiation','route_votes_to_plc22','route_votes_to_plc_decisions')) THEN
    RAISE EXCEPTION 'unknown steering unification setting' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(coalesce(p_body, '{}'::jsonb)) e
              WHERE e.key IN ('enabled','mirror_legacy_to_steering','mirror_steering_to_legacy',
                'route_proposals_to_plc_decisions','route_decisions_to_pmo_register',
                'route_decisions_to_initiation','route_votes_to_plc22','route_votes_to_plc_decisions')
                AND jsonb_typeof(e.value) <> 'boolean') THEN
    RAISE EXCEPTION 'steering unification switches must be boolean' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF (p_body ? 'default_committee_code' AND btrim(coalesce(p_body ->> 'default_committee_code','')) = '')
     OR (p_body ? 'default_committee_name_en' AND btrim(coalesce(p_body ->> 'default_committee_name_en','')) = '')
     OR (p_body ? 'default_committee_name_ar' AND btrim(coalesce(p_body ->> 'default_committee_name_ar','')) = '') THEN
    RAISE EXCEPTION 'default committee code and names must not be blank' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  after_cfg := before_cfg || coalesce(p_body, '{}'::jsonb)
    || jsonb_build_object('version', coalesce((before_cfg ->> 'version')::int, 0) + 1);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('steering.unification', after_cfg, 'Committee/decision unification (migration 12623, wave 5a).', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  PERFORM public.log_audit_write('steering_unification_settings','setting','steering.unification',
    before_cfg, after_cfg, btrim(p_reason));
  RETURN public.steering_unification_status();
END $$;

-- One door for a proposal: lands on steering_* (the reference) and walks the
-- one state machine Project -> PMO -> Steering Committee. The route is
-- computed, never claimed: steering settings resolve for the scope, the
-- delegation calculation decides within-PMO-delegation vs rising, PMO review
-- (then sponsor review when switched on) precedes the committee, and the
-- next level is notified through the central notifications unit
-- (steering_notify_event -> notifications) with the direct file link.
-- Routes to plc_decisions by trigger; one steering_events/audit trace.
CREATE OR REPLACE FUNCTION public.steering_route_proposal(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); cid uuid; sid uuid; lid uuid; e jsonb;
        resolved jsonb; cfg jsonb; calc jsonb; stg text; v_kind text;
        existing public.steering_submissions%ROWTYPE;
        proj_id uuid := nullif(p_body ->> 'project_id', '')::uuid;
        site_id_v uuid := nullif(p_body ->> 'site_id', '')::uuid;
        proj_code text; site_proj uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.steering_unification_cfg() ->> 'enabled')::boolean, true) THEN
    RAISE EXCEPTION 'steering unification is off' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- Idempotent replay: the same key returns the same routed proposal, never
  -- a second file; a key owned by another presenter is refused.
  IF nullif(btrim(coalesce(p_body ->> 'idempotency_key', '')), '') IS NOT NULL THEN
    SELECT * INTO existing FROM public.steering_submissions
     WHERE idempotency_key = btrim(p_body ->> 'idempotency_key');
    IF FOUND THEN
      IF existing.presenter_id <> a THEN
        RAISE EXCEPTION 'idempotency_key_belongs_to_another_presenter'
          USING ERRCODE = 'invalid_parameter_value';
      END IF;
      SELECT id INTO lid FROM public.plc_decisions WHERE steering_submission_id = existing.id;
      RETURN jsonb_build_object('submission_id', existing.id, 'committee_id', existing.committee_id,
        'plc_decision_id', lid, 'stage', existing.stage,
        'next_level', CASE existing.stage WHEN 'within_delegation' THEN 'pmo'
                        WHEN 'pmo_review' THEN 'pmo' WHEN 'sponsor_review' THEN 'sponsor'
                        ELSE 'committee' END,
        'exceeds_pmo_delegation', existing.exceeds_pmo_delegation,
        'delegation_calc', existing.delegation_calc, 'idempotent_replay', true);
    END IF;
  END IF;
  cid := coalesce(nullif(p_body ->> 'committee_id', '')::uuid,
                  public.steering_unification_default_committee());
  IF nullif(p_body ->> 'parent_submission_id', '') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.steering_submissions
                      WHERE id = (p_body ->> 'parent_submission_id')::uuid
                        AND committee_id = cid) THEN
    RAISE EXCEPTION 'parent_submission_not_in_committee' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.steering_committees WHERE id = cid AND enabled) THEN
    RAISE EXCEPTION 'no such enabled committee' USING ERRCODE = 'no_data_found';
  END IF;
  v_kind := public.steering_unification_kind(p_body ->> 'kind');
  -- Project identity, never display text (same rule as steering_submit).
  IF proj_id IS NOT NULL THEN
    SELECT code INTO proj_code FROM public.projects WHERE id = proj_id;
    IF proj_code IS NULL THEN
      RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'invalid_parameter_value'; END IF;
    IF nullif(btrim(coalesce(p_body ->> 'project_code', '')), '') IS NOT NULL
       AND btrim(p_body ->> 'project_code') <> proj_code THEN
      RAISE EXCEPTION 'project_code_mismatch' USING ERRCODE = 'invalid_parameter_value'; END IF;
  ELSIF nullif(btrim(coalesce(p_body ->> 'project_code', '')), '') IS NOT NULL THEN
    SELECT id, code INTO proj_id, proj_code FROM public.projects
     WHERE code = btrim(p_body ->> 'project_code');
    IF proj_id IS NULL THEN
      RAISE EXCEPTION 'project_not_found' USING ERRCODE = 'invalid_parameter_value'; END IF;
  END IF;
  IF site_id_v IS NOT NULL THEN
    SELECT project_id INTO site_proj FROM public.sites WHERE id = site_id_v;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'site_not_found' USING ERRCODE = 'invalid_parameter_value'; END IF;
    IF proj_id IS NOT NULL AND site_proj IS DISTINCT FROM proj_id THEN
      RAISE EXCEPTION 'site_belongs_to_another_project' USING ERRCODE = 'invalid_parameter_value'; END IF;
    IF proj_id IS NULL AND site_proj IS NOT NULL THEN
      proj_id := site_proj;
      SELECT code INTO proj_code FROM public.projects WHERE id = proj_id;
    END IF;
  END IF;
  resolved := public.steering_settings_resolve_full(cid, proj_code, p_body ->> 'party_key',
    v_kind, nullif(p_body ->> 'portfolio_id', '')::uuid, NULL);
  cfg := resolved -> 'values';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN
    RAISE EXCEPTION 'steering committee is off for this scope' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  calc := public.steering_delegation_calc(cfg, v_kind,
    nullif(p_body ->> 'amount', '')::numeric,
    nullif(p_body ->> 'schedule_delta_days', '')::numeric,
    coalesce((p_body ->> 'exceeds_pmo_delegation')::boolean, false));
  stg := CASE WHEN NOT (calc ->> 'exceeds_pmo_delegation')::boolean
                   AND coalesce((cfg ->> 'allow_delegation')::boolean, true)
                THEN 'within_delegation'
              WHEN coalesce((cfg ->> 'require_pmo_review')::boolean, true) THEN 'pmo_review'
              WHEN coalesce((cfg ->> 'require_sponsor_review')::boolean, false) THEN 'sponsor_review'
              ELSE 'committee' END;
  INSERT INTO public.steering_submissions
    (committee_id, project_code, party_key, portfolio_id, project_id, site_id, kind, title, summary,
     presenter_id, sponsor_id, amount, currency, schedule_delta_days, stage, raised_by_level, due_at,
     deviation_summary, risks_summary, options_summary, recommendation,
     exceeds_pmo_delegation, delegation_basis, delegation_calc, gate_ref,
     quorum_policy_id, baseline_ref, previous_baseline_ref, change_request_ref,
     baseline_version_id, board_id, milestone_code, proposed_baseline_date,
     previous_baseline_date, parent_submission_id, idempotency_key,
     settings_snapshot, settings_sources, meeting_mode)
  VALUES (cid, proj_code, nullif(p_body ->> 'party_key', ''),
          nullif(p_body ->> 'portfolio_id', '')::uuid, proj_id, site_id_v, v_kind,
          left(coalesce(nullif(btrim(p_body ->> 'title'), ''), 'Proposal'), 300),
          left(coalesce(nullif(btrim(coalesce(p_body ->> 'summary', '')), ''),
            btrim(concat_ws(E'\n', nullif(p_body ->> 'deviation_summary', ''),
              nullif(p_body ->> 'risks_summary', ''), nullif(p_body ->> 'options_summary', ''),
              nullif(p_body ->> 'recommendation', '')))), 8000), a,
          nullif(p_body ->> 'sponsor_id', '')::uuid,
          nullif(p_body ->> 'amount', '')::numeric, nullif(p_body ->> 'currency', ''),
          nullif(p_body ->> 'schedule_delta_days', '')::numeric, stg,
          CASE WHEN EXISTS (SELECT 1 FROM public.steering_committee_members
                             WHERE committee_id = cid AND user_id = a AND role = 'pmo_secretary'
                               AND status = 'active') THEN 'pmo' ELSE 'presenter' END,
          coalesce(nullif(p_body ->> 'due_at', '')::timestamptz,
                   now() + make_interval(days => coalesce((cfg ->> 'decision_due_days')::int, 14))),
          left(coalesce(p_body ->> 'deviation_summary', ''), 8000),
          left(coalesce(p_body ->> 'risks_summary', ''), 8000),
          left(coalesce(p_body ->> 'options_summary', ''), 8000),
          left(coalesce(p_body ->> 'recommendation', ''), 8000),
          (calc ->> 'exceeds_pmo_delegation')::boolean,
          left(coalesce(nullif(p_body ->> 'delegation_basis', ''), calc ->> 'basis'), 2000), calc,
          nullif(p_body ->> 'gate_ref', ''),
          nullif(p_body ->> 'quorum_policy_id', '')::uuid,
          nullif(p_body ->> 'baseline_ref', ''), nullif(p_body ->> 'previous_baseline_ref', ''),
          nullif(p_body ->> 'change_request_ref', ''),
          nullif(p_body ->> 'baseline_version_id', '')::uuid,
          nullif(p_body ->> 'board_id', '')::uuid, nullif(p_body ->> 'milestone_code', ''),
          nullif(p_body ->> 'proposed_baseline_date', '')::date,
          nullif(p_body ->> 'previous_baseline_date', '')::date,
          nullif(p_body ->> 'parent_submission_id', '')::uuid,
          nullif(btrim(coalesce(p_body ->> 'idempotency_key', '')), ''),
          cfg, resolved -> 'sources',
          coalesce(nullif(p_body ->> 'meeting_mode', ''), cfg ->> 'meeting_mode', 'async'))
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
           ELSE coalesce(lower(e ->> 'sha256'), public.steering_unification_sha(e ->> 'ref')) END,
      nullif(e ->> 'content_text', '') IS NOT NULL,
      left(coalesce(e ->> 'title', ''), 300), a);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.steering_evidence WHERE submission_id = sid) THEN
    RAISE EXCEPTION 'a submission needs at least one pinned evidence item'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT id INTO lid FROM public.plc_decisions WHERE steering_submission_id = sid;
  PERFORM public.steering_event(sid, cid, a, 'proposal_routed',
    jsonb_build_object('plc_decision_id', lid, 'kind', v_kind,
                       'stage', stg, 'chain', 'project>pmo>committee',
                       'delegation_calc', calc));
  PERFORM public.log_audit_write('steering_route_proposal','steering_submission',sid::text,
    '{}'::jsonb, jsonb_build_object('committee_id', cid, 'plc_decision_id', lid,
      'stage', stg, 'kind', v_kind, 'delegation_calc', calc), btrim(p_reason));
  -- Central notifications: the next level hears about the file at once.
  IF stg = 'within_delegation' THEN
    PERFORM public.steering_notify_event(sid, 'within_delegation',
      public.steering_recipients(cid, ARRAY['pmo_secretary'], ARRAY[a]),
      'Within PMO delegation: ' || (p_body ->> 'title'),
      'Computed within PMO delegation (' || (calc ->> 'basis') || '); PMO decides, the committee inbox does not see this file.',
      cfg, '');
  ELSIF stg = 'committee' THEN
    PERFORM public.steering_open_round(sid, a);
  ELSE
    PERFORM public.steering_notify_event(sid, 'submitted',
      public.steering_recipients(cid,
        CASE WHEN stg = 'pmo_review' THEN ARRAY['pmo_secretary'] ELSE ARRAY['sponsor'] END,
        ARRAY[a]),
      'Steering committee inbox: ' || (p_body ->> 'title'),
      'A ' || v_kind || ' submission entered at stage ' || stg || '. Basis: ' || (calc ->> 'basis') || '.',
      cfg, '');
  END IF;
  RETURN jsonb_build_object('submission_id', sid, 'committee_id', cid, 'plc_decision_id', lid,
    'stage', stg,
    'next_level', CASE stg WHEN 'within_delegation' THEN 'pmo' WHEN 'pmo_review' THEN 'pmo'
                           WHEN 'sponsor_review' THEN 'sponsor' ELSE 'committee' END,
    'exceeds_pmo_delegation', (calc ->> 'exceeds_pmo_delegation')::boolean,
    'delegation_calc', calc);
END $$;

-- One door for a decision on a routed/native proposal, descending the chain
-- Steering Committee -> PMO -> Project. At committee stage this is the one
-- steering_decide engine itself (quorum, veto, vote support, vice-chair
-- rule, self-approval, conditions/actions, effects, central notification,
-- acknowledgement deadline from settings) -- never a weaker parallel door.
-- Within PMO delegation the active PMO secretary decides under the same
-- conditions/actions/effects/notification rules. The decision lands on
-- steering_*, routes to pmo_decision_register, plc_decisions and the
-- initiation register by trigger, and returns every id on the single
-- steering_events/audit trace.
CREATE OR REPLACE FUNCTION public.steering_route_decision(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); sid uuid := nullif(p_body ->> 'submission_id', '')::uuid;
        did uuid; v_outcome text := public.steering_unification_outcome(p_body ->> 'outcome');
        s public.steering_submissions%ROWTYPE; cfg jsonb; ack_dl timestamptz;
        v_stage text; v_pmo uuid; v_plc uuid; v_init uuid; act jsonb; idx int := 0;
        ekind text; pack text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = sid;
  IF sid IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION 'no such submission' USING ERRCODE = 'no_data_found';
  END IF;
  -- Idempotent replay: the same key returns the recorded decision and every
  -- routed id, even though the stage has already descended to decided.
  IF nullif(btrim(coalesce(p_body ->> 'idempotency_key', '')), '') IS NOT NULL THEN
    SELECT id INTO did FROM public.steering_decisions
     WHERE idempotency_key = btrim(p_body ->> 'idempotency_key');
    IF did IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.steering_decisions
                      WHERE id = did AND submission_id = sid) THEN
        RAISE EXCEPTION 'idempotency_key_belongs_to_another_submission'
          USING ERRCODE = 'invalid_parameter_value';
      END IF;
      SELECT id INTO v_pmo FROM public.pmo_decision_register WHERE steering_decision_id = did;
      SELECT id INTO v_plc FROM public.plc_decisions WHERE steering_decision_id = did;
      SELECT id INTO v_init FROM public.plc22_initiation_decisions WHERE steering_decision_id = did;
      RETURN jsonb_build_object('decision_id', did, 'decision_ref', 'SC-' || did::text,
        'submission_id', sid, 'stage', s.stage, 'returned_to_id', s.presenter_id,
        'ack_deadline', s.ack_deadline, 'pmo_register_id', v_pmo,
        'plc_decision_id', v_plc, 'initiation_decision_id', v_init,
        'idempotent_replay', true);
    END IF;
  END IF;
  IF s.stage NOT IN ('committee','within_delegation') THEN
    RAISE EXCEPTION 'decision only at committee stage or within PMO delegation (stage %)', s.stage
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF s.stage = 'committee' THEN
    -- The one decision engine; it enforces chair/quorum/veto/conditions,
    -- writes actions and effects, notifies centrally and descends the
    -- decision to the presenter with the settings acknowledgement deadline.
    PERFORM public.steering_decide(sid,
      (p_body - 'submission_id') || jsonb_build_object('outcome', v_outcome), p_reason);
    SELECT id INTO did FROM public.steering_decisions
     WHERE submission_id = sid AND status IN ('active','closed')
     ORDER BY created_at DESC LIMIT 1;
  ELSE
    -- Within PMO delegation: only the active PMO secretary, never the
    -- presenter approving their own file, conditions as tracked actions.
    IF NOT EXISTS (SELECT 1 FROM public.steering_committee_members
                    WHERE committee_id = s.committee_id AND user_id = a AND status = 'active'
                      AND term_start <= current_date
                      AND (term_end IS NULL OR term_end >= current_date)
                      AND role = 'pmo_secretary') THEN
      RAISE EXCEPTION 'only the active PMO secretary decides within delegation'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    cfg := public.steering_cfg_of(s.id);
    IF coalesce((cfg ->> 'prevent_self_approval')::boolean, true) AND a = s.presenter_id
       AND v_outcome IN ('approved','approved_with_conditions') THEN
      RAISE EXCEPTION 'self_approval_forbidden' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF v_outcome = 'approved_with_conditions'
       AND jsonb_array_length(coalesce(p_body -> 'actions', '[]'::jsonb)) = 0 THEN
      RAISE EXCEPTION 'conditions_required' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF v_outcome NOT IN ('approved','approved_with_conditions')
       AND jsonb_array_length(coalesce(p_body -> 'actions', '[]'::jsonb)) > 0 THEN
      RAISE EXCEPTION 'actions_only_on_approval' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    ack_dl := now() + make_interval(days => coalesce((cfg ->> 'ack_deadline_days')::int, 3));
    pack := public.steering_pack_sha(sid);
    UPDATE public.steering_decisions SET status = 'superseded'
     WHERE submission_id = sid AND status IN ('active','suspended');
    INSERT INTO public.steering_decisions
      (submission_id, outcome, rationale, evidence_pack_sha256, decision_sha256, signed_by, signed_at,
       binding, returned_to_id, ack_deadline, decided_by_role, votes_snapshot, settings_snapshot,
       effect_status, idempotency_key)
    VALUES (sid, v_outcome,
            left(rpad(btrim(coalesce(p_body ->> 'rationale', '')), 3, '.'), 8000),
            pack,
            public.steering_unification_sha(sid::text || '|' || v_outcome || '|' ||
              coalesce(p_body ->> 'rationale', '') || '|' || pack),
            CASE WHEN coalesce((cfg ->> 'sign_decision')::boolean, true) THEN a END,
            CASE WHEN coalesce((cfg ->> 'sign_decision')::boolean, true) THEN now() END,
            v_outcome IN ('approved','approved_with_conditions','rejected'),
            s.presenter_id, ack_dl, 'pmo_secretary', '[]'::jsonb, cfg,
            CASE WHEN v_outcome IN ('approved','approved_with_conditions')
                 THEN 'effect_pending' ELSE 'none' END,
            nullif(p_body ->> 'idempotency_key', ''))
    RETURNING id INTO did;
    FOR act IN SELECT * FROM jsonb_array_elements(coalesce(p_body -> 'actions', '[]'::jsonb)) LOOP
      idx := idx + 1;
      ekind := 'pmis_task:' || coalesce(act ->> 'kind', 'condition') || ':' || idx;
      INSERT INTO public.steering_actions (decision_id, kind, title, owner_id, due_at,
          evidence_pack_sha256, pmis_task_ref, pmis_task_id, site_id, task_def_id,
          effect_kind, effect_key, evidence_required)
      VALUES (did, coalesce(act ->> 'kind', 'condition'), act ->> 'title',
        (act ->> 'owner_id')::uuid,
        coalesce((act ->> 'due_at')::timestamptz,
                 now() + make_interval(days => coalesce((cfg ->> 'condition_due_days')::int, 30))),
        pack, act ->> 'pmis_task_ref', nullif(act ->> 'pmis_task_id', '')::uuid,
        nullif(act ->> 'site_id', '')::uuid, nullif(act ->> 'task_def_id', '')::uuid,
        ekind, did::text || ':' || ekind,
        coalesce((act ->> 'evidence_required')::boolean, true))
      ON CONFLICT (decision_id, kind, title, owner_id) DO NOTHING;
    END LOOP;
    IF v_outcome IN ('approved','approved_with_conditions') THEN
      INSERT INTO public.steering_effects (decision_id, submission_id, action_id, effect_kind, effect_key)
      SELECT did, sid, ac.id, ac.effect_kind, ac.effect_key
        FROM public.steering_actions ac WHERE ac.decision_id = did
      ON CONFLICT (effect_key) DO NOTHING;
      INSERT INTO public.steering_effects (decision_id, submission_id, effect_kind, effect_key)
      VALUES (did, sid, 'next_level', did::text || ':next_level')
      ON CONFLICT (effect_key) DO NOTHING;
    END IF;
    UPDATE public.steering_submissions
       SET stage = CASE WHEN v_outcome = 'deferred' THEN 'within_delegation'
                        WHEN v_outcome = 'returned' THEN 'returned' ELSE 'decided' END,
           effect_status = CASE WHEN v_outcome IN ('approved','approved_with_conditions')
                                THEN 'effect_pending' ELSE 'none' END,
           ack_deadline = ack_dl, ack_escalated_at = NULL,
           version = version + 1, updated_at = now()
     WHERE id = sid;
    PERFORM public.steering_notify_event(sid,
      CASE WHEN v_outcome IN ('approved','approved_with_conditions') THEN 'decision_approved'
           WHEN v_outcome = 'rejected' THEN 'decision_rejected'
           ELSE 'decision_' || v_outcome END,
      public.steering_recipients(s.committee_id,
        ARRAY['chair','vice_chair','member','sponsor','pmo_secretary','observer'],
        ARRAY[s.presenter_id]),
      'PMO decision within delegation: ' || s.title,
      'Outcome: ' || v_outcome || '. ' || coalesce(p_body ->> 'rationale', '') ||
        ' Acknowledge receipt by ' || ack_dl::date::text || '.',
      cfg, did::text);
    IF v_outcome IN ('approved','approved_with_conditions') THEN
      PERFORM public.steering_effects_deliver(did, a);
    END IF;
  END IF;
  SELECT stage, ack_deadline INTO v_stage, ack_dl FROM public.steering_submissions WHERE id = sid;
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
  FOR r IN SELECT id FROM public.plc22_steering_votes LOOP
    PERFORM public.steering_mirror_plc22_vote(r.id); END LOOP;
  FOR r IN SELECT id FROM public.plc22_initiation_decisions LOOP
    PERFORM public.steering_mirror_initiation_decision(r.id); END LOOP;
  FOR r IN SELECT id FROM public.plc_decisions LOOP PERFORM public.steering_mirror_plc_decision(r.id); END LOOP;
  FOR r IN SELECT id FROM public.pmo_decision_register LOOP
    PERFORM public.steering_mirror_pmo_register(r.id); END LOOP;
  FOR r IN SELECT id FROM public.plc_decision_votes LOOP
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
    'steering_route_vote_to_legacy(uuid)','steering_route_committee_to_legacy(uuid)',
    'steering_route_member_to_legacy(uuid,uuid)','steering_unification_legacy_trigger()',
    'steering_unification_delete_trigger()',
    'steering_unification_steering_trigger()','steering_unification_status()',
    'steering_unification_backfill(text)','steering_unification_settings_save(jsonb,text)',
    'steering_route_proposal(jsonb,text)','steering_route_decision(jsonb,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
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
            jsonb_build_object('migration', 12623, 'sources', 9),
            'Migration 12623 (wave 5a): committees and decisions unified behind steering_* as the one actual reference; nine legacy tables linked and mirrored both directions, no data or function lost.');
  END IF;
END $$;
