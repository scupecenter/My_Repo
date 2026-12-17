-- 12340_steering_committee (item 11): the steering committee as a real entity --
-- the highest approval authority, two-way, from Business Case onward.
-- Mirror: db/sql/12340_steering_committee.sql (kept byte-identical).
--
-- Members are registered users with committee roles (chair, member, sponsor,
-- PMO secretary/rapporteur, presenter, observer). Submissions carry an evidence
-- pack (documents, reports, plans, Charter, risks, changes, PMBOK/PRINCE2 gates)
-- pinned by version label + SHA-256 fingerprint. Chain: presenter -> PMO review
-- -> sponsor review (when settings require it) -> committee vote with quorum,
-- delegation, alternate, term and conflict-of-interest rules -> signed decision
-- and signed minutes bound to the exact evidence-pack fingerprint -> conditions,
-- tasks and directions with owners, due dates, notifications, escalation and
-- follow-up until closure. Replacing or revoking evidence after a decision
-- suspends that decision and re-presents the submission; a changed pack never
-- inherits a decision. Settings are flexible per committee / project / party /
-- decision kind over the global steering.committee defaults (best-practice
-- defaults: quorum 50% min 2 incl. chair, PMO review on, COI declaration on,
-- delegation and alternate on, signed decision and minutes on).
-- RLS mirrors 10602: on and forced; pmis_app has no direct table right, the
-- doors below are the only way in. Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS steering_committees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_-]{1,63}$'),
  name_en text NOT NULL CHECK (char_length(name_en) BETWEEN 1 AND 200),
  name_ar text CHECK (name_ar IS NULL OR char_length(name_ar) BETWEEN 1 AND 200),
  scope_kind text NOT NULL DEFAULT 'global' CHECK (scope_kind IN ('global','project','party')),
  project_code text CHECK (project_code IS NULL OR project_code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
  party_key text CHECK (party_key IS NULL OR party_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS steering_committee_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_id uuid NOT NULL REFERENCES steering_committees (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  role text NOT NULL CHECK (role IN ('chair','member','sponsor','pmo_secretary','presenter','observer')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','ended')),
  term_start date NOT NULL DEFAULT current_date,
  term_end date,
  alternate_user_id uuid REFERENCES users (id) ON UPDATE CASCADE,
  delegate_user_id uuid REFERENCES users (id) ON UPDATE CASCADE,
  delegate_from date, delegate_to date,
  coi_declared_at timestamptz, coi_note text CHECK (coi_note IS NULL OR char_length(coi_note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (committee_id, user_id),
  CHECK (term_end IS NULL OR term_end >= term_start),
  CHECK ((delegate_user_id IS NULL) = (delegate_from IS NULL) AND (delegate_user_id IS NULL) = (delegate_to IS NULL)),
  CHECK (delegate_to IS NULL OR delegate_to >= delegate_from),
  CHECK (alternate_user_id IS NULL OR alternate_user_id <> user_id),
  CHECK (delegate_user_id IS NULL OR delegate_user_id <> user_id)
);
CREATE INDEX IF NOT EXISTS steering_members_committee ON steering_committee_members (committee_id, role, status);
CREATE TABLE IF NOT EXISTS steering_committee_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_id uuid REFERENCES steering_committees (id) ON DELETE CASCADE,
  project_code text, party_key text,
  decision_kind text CHECK (decision_kind IS NULL OR decision_kind IN ('business_case','charter','plan','report','risk','change','gate_pmbok','gate_prince2','document','other')),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 0,
  updated_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (committee_id, project_code, party_key, decision_kind)
);
CREATE TABLE IF NOT EXISTS steering_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_id uuid NOT NULL REFERENCES steering_committees (id) ON DELETE CASCADE,
  project_code text, party_key text,
  kind text NOT NULL CHECK (kind IN ('business_case','charter','plan','report','risk','change','gate_pmbok','gate_prince2','document','other')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 300),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 8000),
  presenter_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  sponsor_id uuid REFERENCES users (id) ON UPDATE CASCADE,
  raised_by_level text NOT NULL DEFAULT 'presenter' CHECK (raised_by_level IN ('presenter','pmo')),
  deviation_summary text NOT NULL DEFAULT '' CHECK (char_length(deviation_summary) <= 8000),
  risks_summary text NOT NULL DEFAULT '' CHECK (char_length(risks_summary) <= 8000),
  options_summary text NOT NULL DEFAULT '' CHECK (char_length(options_summary) <= 8000),
  recommendation text NOT NULL DEFAULT '' CHECK (char_length(recommendation) <= 8000),
  exceeds_pmo_delegation boolean NOT NULL DEFAULT false,
  delegation_basis text NOT NULL DEFAULT '' CHECK (char_length(delegation_basis) <= 2000),
  amount numeric CHECK (amount IS NULL OR amount >= 0),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  quorum_policy_id uuid,
  deficiencies jsonb NOT NULL DEFAULT '[]'::jsonb,
  baseline_ref text CHECK (baseline_ref IS NULL OR char_length(baseline_ref) <= 500),
  previous_baseline_ref text CHECK (previous_baseline_ref IS NULL OR char_length(previous_baseline_ref) <= 500),
  change_request_ref text CHECK (change_request_ref IS NULL OR char_length(change_request_ref) <= 500),
  parent_submission_id uuid REFERENCES steering_submissions (id) ON DELETE SET NULL,
  stage text NOT NULL DEFAULT 'pmo_review' CHECK (stage IN ('pmo_review','sponsor_review','committee','returned','decided','withdrawn','undecided')),
  gate_ref text CHECK (gate_ref IS NULL OR char_length(gate_ref) <= 500),
  voting_deadline timestamptz,
  voting_round integer NOT NULL DEFAULT 1,
  due_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS steering_submissions_inbox ON steering_submissions (committee_id, stage, due_at);
CREATE TABLE IF NOT EXISTS steering_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES steering_submissions (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('business_case','charter','plan','report','risk','change','gate','document','other')),
  ref text NOT NULL CHECK (char_length(ref) BETWEEN 1 AND 500),
  version_label text NOT NULL CHECK (char_length(version_label) BETWEEN 1 AND 80),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 300),
  status text NOT NULL DEFAULT 'current' CHECK (status IN ('current','superseded','revoked')),
  added_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS steering_evidence_submission ON steering_evidence (submission_id, status);
CREATE TABLE IF NOT EXISTS steering_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES steering_submissions (id) ON DELETE CASCADE,
  level text NOT NULL CHECK (level IN ('pmo','sponsor')),
  reviewer_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  outcome text NOT NULL CHECK (outcome IN ('pass','return','advice')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS steering_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES steering_submissions (id) ON DELETE CASCADE,
  seat_user_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  voter_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  via text NOT NULL DEFAULT 'self' CHECK (via IN ('self','alternate','delegate')),
  choice text NOT NULL CHECK (choice IN ('approve','reject','advice','abstain','recuse')),
  coi_declared boolean NOT NULL DEFAULT false,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, seat_user_id)
);
CREATE TABLE IF NOT EXISTS steering_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES steering_submissions (id) ON DELETE CASCADE,
  outcome text NOT NULL CHECK (outcome IN ('approved','approved_with_conditions','rejected','returned','advice','deferred')),
  binding boolean NOT NULL DEFAULT true,
  assurance_level integer NOT NULL DEFAULT 1 CHECK (assurance_level BETWEEN 0 AND 3),
  trust_event jsonb NOT NULL DEFAULT '{}'::jsonb,
  returned_to_id uuid REFERENCES users (id) ON UPDATE CASCADE,
  idempotency_key text UNIQUE,
  rationale text NOT NULL CHECK (char_length(rationale) BETWEEN 3 AND 8000),
  evidence_pack_sha256 text NOT NULL CHECK (evidence_pack_sha256 ~ '^[0-9a-f]{64}$'),
  decision_sha256 text NOT NULL CHECK (decision_sha256 ~ '^[0-9a-f]{64}$'),
  votes_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  signed_by uuid REFERENCES users (id) ON UPDATE CASCADE, signed_at timestamptz,
  minutes_text text NOT NULL DEFAULT '' CHECK (char_length(minutes_text) <= 20000),
  minutes_sha256 text CHECK (minutes_sha256 IS NULL OR minutes_sha256 ~ '^[0-9a-f]{64}$'),
  minutes_signed_by uuid REFERENCES users (id) ON UPDATE CASCADE, minutes_signed_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','superseded','closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS steering_decisions_submission ON steering_decisions (submission_id, status);
CREATE TABLE IF NOT EXISTS steering_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id uuid NOT NULL REFERENCES steering_decisions (id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'condition' CHECK (kind IN ('condition','task','direction','work_package')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 500),
  owner_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','closed','overdue','escalated')),
  escalation_level integer NOT NULL DEFAULT 0,
  evidence_pack_sha256 text CHECK (evidence_pack_sha256 IS NULL OR evidence_pack_sha256 ~ '^[0-9a-f]{64}$'),
  pmis_task_ref text CHECK (pmis_task_ref IS NULL OR char_length(pmis_task_ref) <= 500),
  evidence_note text CHECK (evidence_note IS NULL OR char_length(evidence_note) <= 4000),
  closed_by uuid REFERENCES users (id) ON UPDATE CASCADE, closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (decision_id, kind, title, owner_id)
);
CREATE INDEX IF NOT EXISTS steering_actions_open ON steering_actions (status, due_at);
CREATE TABLE IF NOT EXISTS steering_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid REFERENCES steering_submissions (id) ON DELETE CASCADE,
  committee_id uuid REFERENCES steering_committees (id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users (id) ON UPDATE CASCADE,
  event text NOT NULL CHECK (event ~ '^[a-z][a-z0-9_]{1,63}$'),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS steering_events_submission ON steering_events (submission_id, created_at);
-- PMO and presenter acknowledge receipt of the decision that returned to them;
-- acknowledgement opens the record, it never approves anything.
-- Approval/rejection live in votes+decisions; opinion, recommendation and
-- notification are separate register rows: they never enter quorum and never
-- change a document or a baseline.
CREATE TABLE IF NOT EXISTS steering_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES steering_submissions (id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  kind text NOT NULL CHECK (kind IN ('opinion','recommendation','notification')),
  note text NOT NULL CHECK (char_length(note) BETWEEN 3 AND 4000),
  gate_ref text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS steering_acknowledgements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES steering_submissions (id) ON DELETE CASCADE,
  decision_id uuid REFERENCES steering_decisions (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  level text NOT NULL CHECK (level IN ('presenter','pmo','sponsor','observer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, decision_id, user_id)
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['steering_committees','steering_committee_members','steering_committee_settings','steering_submissions','steering_evidence','steering_reviews','steering_votes','steering_decisions','steering_actions','steering_events','steering_acknowledgements','steering_responses'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_read', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)', t || '_read', t);
    ELSE
      EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO pmis_definer USING (true)', t || '_read', t);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON %I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON %I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pmis_definer', t);
  END LOOP;
END $$;
-- Events are append-only: no update or delete, even through the definer door.
CREATE OR REPLACE FUNCTION steering_events_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'steering_events is append-only' USING ERRCODE = 'insufficient_privilege'; END $$;
DROP TRIGGER IF EXISTS steering_events_no_update ON steering_events;
CREATE TRIGGER steering_events_no_update BEFORE UPDATE OR DELETE ON steering_events
  FOR EACH ROW EXECUTE FUNCTION steering_events_append_only();

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('steering.committee',
  '{"enabled":true,"quorum_pct":50,"quorum_min":2,"require_chair_for_quorum":true,"sponsor_votes":false,"secretary_votes":false,"require_pmo_review":true,"require_sponsor_review":false,"require_coi_declaration":true,"allow_delegation":true,"allow_alternate":true,"decision_due_days":14,"condition_due_days":30,"reminder_days_before":3,"escalate_after_days":3,"membership_warn_days":30,"sign_decision":true,"sign_minutes":true,"notify_members":true,"show_on_mobile":true,"meeting_mode":"async","assurance_level":1,"automation":{"auto_triage":true,"auto_notify":true,"auto_close_round":true,"auto_escalate":true,"auto_generate_tasks":true,"auto_follow_up":true,"auto_close_decision":true,"auto_escalate_exception":true},"version":0}'::jsonb,
  'Steering committee (migration 12340, item 11): global defaults; scoped overrides live in steering_committee_settings per committee/project/party/decision kind.',
  now())
ON CONFLICT (key) DO NOTHING;

-- Resolved settings: global defaults, then committee, project/party, decision kind.
CREATE OR REPLACE FUNCTION steering_settings_resolve(p_committee uuid, p_project text, p_party text, p_kind text) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE cfg jsonb;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'steering.committee';
  cfg := coalesce(cfg, '{}'::jsonb);
  cfg := cfg || coalesce((SELECT config FROM public.steering_committee_settings
    WHERE committee_id = p_committee AND project_code IS NULL AND party_key IS NULL AND decision_kind IS NULL), '{}'::jsonb);
  cfg := cfg || coalesce((SELECT config FROM public.steering_committee_settings
    WHERE committee_id = p_committee AND decision_kind IS NULL
      AND ((p_project IS NOT NULL AND project_code = p_project) OR (p_party IS NOT NULL AND party_key = p_party))
    ORDER BY (project_code IS NOT NULL) DESC LIMIT 1), '{}'::jsonb);
  cfg := cfg || coalesce((SELECT config FROM public.steering_committee_settings
    WHERE committee_id = p_committee AND decision_kind = p_kind AND project_code IS NULL AND party_key IS NULL), '{}'::jsonb);
  RETURN cfg;
END $$;

CREATE OR REPLACE FUNCTION steering_pack_sha(p_submission uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT encode(sha256(convert_to(coalesce(string_agg(kind || '|' || ref || '|' || version_label || '|' || sha256, E'\n' ORDER BY kind, ref, version_label, sha256), ''), 'UTF8')), 'hex')
  FROM public.steering_evidence WHERE submission_id = p_submission AND status = 'current'
$$;

CREATE OR REPLACE FUNCTION steering_notify(p_users uuid[], p_title text, p_body text, p_link text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
BEGIN
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT DISTINCT x.id, 'in_app', 'system', left(p_title, 200), left(p_body, 2000), p_link
  FROM public.users x WHERE x.id = ANY (p_users) AND x.status = 'active' AND x.deleted_at IS NULL;
END $$;

CREATE OR REPLACE FUNCTION steering_member_users(p_committee uuid, p_roles text[]) RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT coalesce(array_agg(user_id), '{}'::uuid[]) FROM public.steering_committee_members
  WHERE committee_id = p_committee AND status = 'active' AND role = ANY (p_roles)
    AND term_start <= current_date AND (term_end IS NULL OR term_end >= current_date)
$$;

-- The unified screen payload: committees, members, inbox with evidence, live
-- votes/quorum, decisions, actions, prior decisions and resolved settings.
CREATE OR REPLACE FUNCTION steering_committee_json() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'generated_at', now(),
    'settings', public.steering_settings_resolve(NULL, NULL, NULL, NULL),
    'committees', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', c.id, 'code', c.code, 'name_en', c.name_en, 'name_ar', c.name_ar,
        'scope_kind', c.scope_kind, 'project_code', c.project_code, 'party_key', c.party_key, 'enabled', c.enabled,
        'members', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'user_id', m.user_id, 'display_name', u.display_name, 'role', m.role, 'status', m.status,
            'term_start', m.term_start, 'term_end', m.term_end,
            'expired', (m.term_end IS NOT NULL AND m.term_end < current_date),
            'alternate_user_id', m.alternate_user_id, 'delegate_user_id', m.delegate_user_id,
            'delegate_from', m.delegate_from, 'delegate_to', m.delegate_to,
            'coi_declared_at', m.coi_declared_at) ORDER BY m.role, u.display_name)
          FROM public.steering_committee_members m JOIN public.users u ON u.id = m.user_id
          WHERE m.committee_id = c.id), '[]'::jsonb),
        'settings', public.steering_settings_resolve(c.id, c.project_code, c.party_key, NULL))
        ORDER BY c.code) FROM public.steering_committees c), '[]'::jsonb),
    'submissions', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', s.id, 'committee_id', s.committee_id, 'project_code', s.project_code, 'party_key', s.party_key,
        'kind', s.kind, 'title', s.title, 'summary', s.summary, 'presenter_id', s.presenter_id,
        'raised_by_level', s.raised_by_level, 'deviation_summary', s.deviation_summary,
        'risks_summary', s.risks_summary, 'options_summary', s.options_summary,
        'recommendation', s.recommendation, 'exceeds_pmo_delegation', s.exceeds_pmo_delegation,
        'delegation_basis', s.delegation_basis, 'amount', s.amount, 'currency', s.currency,
        'quorum_policy_id', s.quorum_policy_id, 'deficiencies', s.deficiencies,
        'baseline_ref', s.baseline_ref, 'previous_baseline_ref', s.previous_baseline_ref,
        'change_request_ref', s.change_request_ref, 'parent_submission_id', s.parent_submission_id,
        'gate_ref', s.gate_ref, 'voting_deadline', s.voting_deadline, 'voting_round', s.voting_round,
        'responses', coalesce((SELECT jsonb_agg(jsonb_build_object('actor_id', rp.actor_id, 'kind', rp.kind,
            'note', rp.note, 'gate_ref', rp.gate_ref, 'created_at', rp.created_at) ORDER BY rp.created_at)
          FROM public.steering_responses rp WHERE rp.submission_id = s.id), '[]'::jsonb),
        'acknowledgements', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', ak.user_id, 'level', ak.level,
            'decision_id', ak.decision_id, 'created_at', ak.created_at) ORDER BY ak.created_at)
          FROM public.steering_acknowledgements ak WHERE ak.submission_id = s.id), '[]'::jsonb),
        'sponsor_id', s.sponsor_id, 'stage', s.stage, 'due_at', s.due_at, 'version', s.version,
        'created_at', s.created_at, 'evidence_pack_sha256', public.steering_pack_sha(s.id),
        'evidence', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'ref', e.ref,
            'version_label', e.version_label, 'sha256', e.sha256, 'title', e.title, 'status', e.status)
            ORDER BY e.kind, e.ref) FROM public.steering_evidence e WHERE e.submission_id = s.id), '[]'::jsonb),
        'reviews', coalesce((SELECT jsonb_agg(jsonb_build_object('level', r.level, 'reviewer_id', r.reviewer_id,
            'outcome', r.outcome, 'note', r.note, 'created_at', r.created_at) ORDER BY r.created_at)
          FROM public.steering_reviews r WHERE r.submission_id = s.id), '[]'::jsonb),
        'votes', coalesce((SELECT jsonb_agg(jsonb_build_object('seat_user_id', v.seat_user_id, 'voter_id', v.voter_id,
            'via', v.via, 'choice', v.choice, 'coi_declared', v.coi_declared, 'note', v.note) ORDER BY v.created_at)
          FROM public.steering_votes v WHERE v.submission_id = s.id), '[]'::jsonb),
        'decisions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'outcome', d.outcome,
            'rationale', d.rationale, 'binding', d.binding, 'returned_to_id', d.returned_to_id,
            'assurance_level', d.assurance_level, 'trust_event', d.trust_event, 'evidence_pack_sha256', d.evidence_pack_sha256,
            'decision_sha256', d.decision_sha256, 'signed_by', d.signed_by, 'signed_at', d.signed_at,
            'minutes_sha256', d.minutes_sha256, 'minutes_signed_by', d.minutes_signed_by,
            'minutes_signed_at', d.minutes_signed_at, 'status', d.status, 'created_at', d.created_at,
            'pack_still_valid', (d.evidence_pack_sha256 = public.steering_pack_sha(s.id)),
            'actions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title,
                'owner_id', a.owner_id, 'due_at', a.due_at, 'status', a.status,
                'escalation_level', a.escalation_level, 'evidence_note', a.evidence_note,
                'evidence_pack_sha256', a.evidence_pack_sha256, 'pmis_task_ref', a.pmis_task_ref,
                'closed_by', a.closed_by, 'closed_at', a.closed_at) ORDER BY a.due_at)
              FROM public.steering_actions a WHERE a.decision_id = d.id), '[]'::jsonb))
            ORDER BY d.created_at DESC) FROM public.steering_decisions d WHERE d.submission_id = s.id), '[]'::jsonb),
        -- Continuous approval levels, visible at every level below: who raised,
        -- who reviewed, who decided, and the approving body stamp on the document.
        'levels', jsonb_build_array(
          jsonb_build_object('level','presenter','actor_id',s.presenter_id,'state',
            CASE WHEN s.stage='returned' THEN 'returned_to_presenter' ELSE 'raised' END),
          jsonb_build_object('level','pmo','state',
            CASE WHEN s.stage='pmo_review' THEN 'in_review'
                 WHEN EXISTS (SELECT 1 FROM public.steering_reviews r WHERE r.submission_id=s.id AND r.level='pmo' AND r.outcome='pass') THEN 'passed'
                 WHEN EXISTS (SELECT 1 FROM public.steering_reviews r WHERE r.submission_id=s.id AND r.level='pmo') THEN 'returned'
                 ELSE 'pending' END),
          jsonb_build_object('level','sponsor','state',
            CASE WHEN s.stage='sponsor_review' THEN 'in_review'
                 WHEN EXISTS (SELECT 1 FROM public.steering_reviews r WHERE r.submission_id=s.id AND r.level='sponsor' AND r.outcome='pass') THEN 'passed'
                 WHEN EXISTS (SELECT 1 FROM public.steering_reviews r WHERE r.submission_id=s.id AND r.level='sponsor') THEN 'returned'
                 ELSE 'pending' END),
          jsonb_build_object('level','steering_committee','state',
            CASE WHEN s.stage='committee' THEN 'voting' WHEN s.stage='decided' THEN 'decided' ELSE 'pending' END)),
        'approval_stamp', (SELECT CASE WHEN d.id IS NULL THEN NULL ELSE jsonb_build_object(
            'approved_by', 'steering_committee', 'outcome', d.outcome, 'binding', d.binding,
            'decision_sha256', d.decision_sha256, 'evidence_pack_sha256', d.evidence_pack_sha256,
            'signed_by', d.signed_by, 'signed_at', d.signed_at, 'status', d.status,
            'pack_still_valid', (d.evidence_pack_sha256 = public.steering_pack_sha(s.id))) END
          FROM public.steering_decisions d WHERE d.submission_id = s.id
          ORDER BY d.created_at DESC LIMIT 1),
        'events', coalesce((SELECT jsonb_agg(jsonb_build_object('event', ev.event, 'actor_id', ev.actor_id,
            'detail', ev.detail, 'created_at', ev.created_at) ORDER BY ev.created_at)
          FROM public.steering_events ev WHERE ev.submission_id = s.id), '[]'::jsonb))
        ORDER BY s.created_at DESC) FROM public.steering_submissions s), '[]'::jsonb));
END $$;

-- Create/update a committee and its members (settings edit + reason + audit).
CREATE OR REPLACE FUNCTION steering_committee_save(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); cid uuid; m jsonb; chairs int;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings','edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.steering_committees (code, name_en, name_ar, scope_kind, project_code, party_key, enabled, created_by)
  VALUES (p_body->>'code', p_body->>'name_en', p_body->>'name_ar',
          coalesce(p_body->>'scope_kind','global'), p_body->>'project_code', p_body->>'party_key',
          coalesce((p_body->>'enabled')::boolean, true), a)
  ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar,
    scope_kind = EXCLUDED.scope_kind, project_code = EXCLUDED.project_code, party_key = EXCLUDED.party_key,
    enabled = EXCLUDED.enabled, updated_at = now()
  RETURNING id INTO cid;
  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(p_body->'members','[]'::jsonb)) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = (m->>'user_id')::uuid AND status = 'active' AND deleted_at IS NULL) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','member user is not an active registered user'));
    END IF;
    INSERT INTO public.steering_committee_members (committee_id, user_id, role, status, term_start, term_end,
      alternate_user_id, delegate_user_id, delegate_from, delegate_to, coi_declared_at, coi_note)
    VALUES (cid, (m->>'user_id')::uuid, m->>'role', coalesce(m->>'status','active'),
      coalesce((m->>'term_start')::date, current_date), (m->>'term_end')::date,
      (m->>'alternate_user_id')::uuid, (m->>'delegate_user_id')::uuid,
      (m->>'delegate_from')::date, (m->>'delegate_to')::date,
      (m->>'coi_declared_at')::timestamptz, m->>'coi_note')
    ON CONFLICT (committee_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = EXCLUDED.status,
      term_start = EXCLUDED.term_start, term_end = EXCLUDED.term_end,
      alternate_user_id = EXCLUDED.alternate_user_id, delegate_user_id = EXCLUDED.delegate_user_id,
      delegate_from = EXCLUDED.delegate_from, delegate_to = EXCLUDED.delegate_to,
      coi_declared_at = EXCLUDED.coi_declared_at, coi_note = EXCLUDED.coi_note, updated_at = now();
  END LOOP;
  SELECT count(*) INTO chairs FROM public.steering_committee_members
    WHERE committee_id = cid AND role = 'chair' AND status = 'active';
  IF chairs < 1 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','a committee needs an active chair')); END IF;
  INSERT INTO public.steering_events (committee_id, actor_id, event, detail)
  VALUES (cid, a, 'committee_saved', jsonb_build_object('code', p_body->>'code'));
  PERFORM public.log_audit_write('steering_committee_save','steering_committee',cid::text,'{}'::jsonb,p_body,btrim(p_reason));
  RETURN public.steering_committee_json();
END $$;

-- Scoped settings override (per committee/project/party/decision kind).
CREATE OR REPLACE FUNCTION steering_settings_save(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL OR NOT public.app_can('settings','edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.steering_committee_settings (committee_id, project_code, party_key, decision_kind, config, version, updated_by)
  VALUES ((p_body->>'committee_id')::uuid, p_body->>'project_code', p_body->>'party_key', p_body->>'decision_kind',
          coalesce(p_body->'config','{}'::jsonb), 1, a)
  ON CONFLICT (committee_id, project_code, party_key, decision_kind)
  DO UPDATE SET config = EXCLUDED.config, version = public.steering_committee_settings.version + 1,
    updated_by = a, updated_at = now();
  PERFORM public.log_audit_write('steering_settings_save','setting','steering.committee','{}'::jsonb,p_body,btrim(p_reason));
  RETURN public.steering_committee_json();
END $$;

-- Submit into the committee inbox with a pinned evidence pack.
CREATE OR REPLACE FUNCTION steering_submit(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); sid uuid; cfg jsonb; stg text; e jsonb; cid uuid := (p_body->>'committee_id')::uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.steering_committees WHERE id = cid AND enabled) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such enabled committee')); END IF;
  IF NOT (public.app_can('settings','edit') OR EXISTS (SELECT 1 FROM public.steering_committee_members
      WHERE committee_id = cid AND user_id = a AND status = 'active'
        AND role IN ('presenter','pmo_secretary','chair','member','sponsor'))) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  cfg := public.steering_settings_resolve(cid, p_body->>'project_code', p_body->>'party_key', p_body->>'kind');
  IF NOT coalesce((cfg->>'enabled')::boolean, true) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','steering committee is off for this scope')); END IF;
  stg := CASE WHEN coalesce((cfg->>'require_pmo_review')::boolean,true) THEN 'pmo_review'
              WHEN coalesce((cfg->>'require_sponsor_review')::boolean,false) THEN 'sponsor_review'
              ELSE 'committee' END;
  -- PMO raises only what exceeds its delegation; the basis is recorded so the
  -- committee decides within its own delegation and never manages execution.
  INSERT INTO public.steering_submissions (committee_id, project_code, party_key, kind, title, summary,
    presenter_id, sponsor_id, stage, due_at, raised_by_level, deviation_summary, risks_summary,
    options_summary, recommendation, exceeds_pmo_delegation, delegation_basis, amount, currency, quorum_policy_id,
    baseline_ref, previous_baseline_ref, change_request_ref, parent_submission_id, gate_ref, voting_deadline)
  VALUES (cid, p_body->>'project_code', p_body->>'party_key', p_body->>'kind', p_body->>'title',
    coalesce(p_body->>'summary',''), a, (p_body->>'sponsor_id')::uuid, stg,
    coalesce((p_body->>'due_at')::timestamptz, now() + make_interval(days => coalesce((cfg->>'decision_due_days')::int,14))),
    CASE WHEN EXISTS (SELECT 1 FROM public.steering_committee_members WHERE committee_id = cid AND user_id = a AND role = 'pmo_secretary')
         THEN 'pmo' ELSE 'presenter' END,
    coalesce(p_body->>'deviation_summary',''), coalesce(p_body->>'risks_summary',''),
    coalesce(p_body->>'options_summary',''), coalesce(p_body->>'recommendation',''),
    coalesce((p_body->>'exceeds_pmo_delegation')::boolean,false), coalesce(p_body->>'delegation_basis',''),
    (p_body->>'amount')::numeric, p_body->>'currency', (p_body->>'quorum_policy_id')::uuid,
    p_body->>'baseline_ref', p_body->>'previous_baseline_ref', p_body->>'change_request_ref',
    (p_body->>'parent_submission_id')::uuid, p_body->>'gate_ref', (p_body->>'voting_deadline')::timestamptz)
  RETURNING id INTO sid;
  FOR e IN SELECT * FROM jsonb_array_elements(coalesce(p_body->'evidence','[]'::jsonb)) LOOP
    INSERT INTO public.steering_evidence (submission_id, kind, ref, version_label, sha256, title, added_by)
    VALUES (sid, e->>'kind', e->>'ref', e->>'version_label', lower(e->>'sha256'), coalesce(e->>'title',''), a);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.steering_evidence WHERE submission_id = sid) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','a submission needs at least one pinned evidence item')); END IF;
  INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
  VALUES (sid, cid, a, 'submitted', jsonb_build_object('kind', p_body->>'kind', 'stage', stg, 'pack', public.steering_pack_sha(sid)));
  PERFORM public.log_audit_write('steering_submit','steering_submission',sid::text,'{}'::jsonb,p_body,btrim(p_reason));
  IF coalesce((cfg->>'notify_members')::boolean,true) THEN
    PERFORM public.steering_notify(
      public.steering_member_users(cid, CASE WHEN stg='pmo_review' THEN ARRAY['pmo_secretary']
        WHEN stg='sponsor_review' THEN ARRAY['sponsor'] ELSE ARRAY['chair','member','pmo_secretary'] END),
      'Steering committee inbox: ' || (p_body->>'title'),
      'A ' || (p_body->>'kind') || ' submission entered the steering committee inbox at stage ' || stg || '.',
      '/pmo/steering-committee');
  END IF;
  RETURN public.steering_committee_json();
END $$;

-- Two-way chain review: PMO then sponsor (when required) pass/return/advice.
CREATE OR REPLACE FUNCTION steering_review(p_submission uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE; cfg jsonb; lvl text; nxt text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  lvl := CASE s.stage WHEN 'pmo_review' THEN 'pmo' WHEN 'sponsor_review' THEN 'sponsor' ELSE NULL END;
  IF lvl IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','submission is not in a review stage')); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.steering_committee_members WHERE committee_id = s.committee_id AND user_id = a
      AND status = 'active' AND term_start <= current_date AND (term_end IS NULL OR term_end >= current_date)
      AND role = CASE lvl WHEN 'pmo' THEN 'pmo_secretary' ELSE 'sponsor' END)
     AND NOT public.app_can('settings','edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  cfg := public.steering_settings_resolve(s.committee_id, s.project_code, s.party_key, s.kind);
  -- PMO verifies file completeness before any vote: a pass with deficiencies
  -- (missing deviation/risks/options/recommendation or unpinned evidence) is
  -- refused; deficiencies return to the presenter first.
  IF lvl = 'pmo' AND p_body->>'outcome' = 'pass' THEN
    IF s.deviation_summary = '' OR s.risks_summary = '' OR s.options_summary = '' OR s.recommendation = ''
       OR NOT EXISTS (SELECT 1 FROM public.steering_evidence WHERE submission_id = p_submission AND status = 'current') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','file_incomplete',
        'deficiencies', (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM unnest(ARRAY[
          CASE WHEN s.deviation_summary = '' THEN 'deviation_summary' END,
          CASE WHEN s.risks_summary = '' THEN 'risks' END,
          CASE WHEN s.options_summary = '' THEN 'options' END,
          CASE WHEN s.recommendation = '' THEN 'recommendation' END]) AS x WHERE x IS NOT NULL)));
    END IF;
  END IF;
  nxt := CASE WHEN p_body->>'outcome' = 'return' THEN 'returned'
              WHEN lvl = 'pmo' AND coalesce((cfg->>'require_sponsor_review')::boolean,false) THEN 'sponsor_review'
              ELSE 'committee' END;
  INSERT INTO public.steering_reviews (submission_id, level, reviewer_id, outcome, note)
  VALUES (p_submission, lvl, a, p_body->>'outcome', coalesce(p_body->>'note',''));
  UPDATE public.steering_submissions SET stage = nxt, version = version + 1, updated_at = now(),
        deficiencies = coalesce(p_body->'deficiencies','[]'::jsonb) WHERE id = p_submission;
  INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
  VALUES (p_submission, s.committee_id, a, 'review_' || (p_body->>'outcome'),
          jsonb_build_object('level', lvl, 'from', s.stage, 'to', nxt));
  PERFORM public.log_audit_write('steering_review','steering_submission',p_submission::text,
    jsonb_build_object('stage', s.stage), jsonb_build_object('stage', nxt, 'outcome', p_body->>'outcome'), btrim(p_reason));
  PERFORM public.steering_notify(
    CASE WHEN nxt = 'returned' THEN ARRAY[s.presenter_id]
         WHEN nxt = 'sponsor_review' THEN public.steering_member_users(s.committee_id, ARRAY['sponsor'])
         ELSE public.steering_member_users(s.committee_id, ARRAY['chair','member','pmo_secretary']) END,
    'Steering committee: ' || s.title,
    'Review at ' || lvl || ' level: ' || (p_body->>'outcome') || '. Next stage: ' || nxt || '.',
    '/pmo/steering-committee');
  RETURN public.steering_committee_json();
END $$;

-- Cast a vote for a seat (self, alternate, or time-boxed delegate).
CREATE OR REPLACE FUNCTION steering_vote(p_submission uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE; cfg jsonb;
        seat uuid; via text; own public.steering_committee_members%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  IF s.stage <> 'committee' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','voting opens only at committee stage')); END IF;
  cfg := public.steering_settings_resolve(s.committee_id, s.project_code, s.party_key, s.kind);
  SELECT * INTO own FROM public.steering_committee_members WHERE committee_id = s.committee_id AND user_id = a;
  IF FOUND AND (own.role IN ('chair','member')
      OR (own.role = 'sponsor' AND coalesce((cfg->>'sponsor_votes')::boolean,false))
      OR (own.role = 'pmo_secretary' AND coalesce((cfg->>'secretary_votes')::boolean,false))) THEN
    IF own.status <> 'active' OR own.term_start > current_date OR (own.term_end IS NOT NULL AND own.term_end < current_date) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        CASE WHEN own.term_end IS NOT NULL AND own.term_end < current_date THEN 'membership_expired' ELSE 'membership_inactive' END));
    END IF;
    seat := a; via := 'self';
    IF coalesce((cfg->>'require_coi_declaration')::boolean,true)
       AND NOT coalesce((p_body->>'coi_declared')::boolean,false) AND own.coi_declared_at IS NULL
       AND (p_body->>'choice') <> 'recuse' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','coi_declaration_required'));
    END IF;
  ELSE
    SELECT m.user_id, CASE WHEN m.alternate_user_id = a THEN 'alternate' ELSE 'delegate' END INTO seat, via
    FROM public.steering_committee_members m
    WHERE m.committee_id = s.committee_id AND m.status = 'active'
      AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)
      AND (m.role IN ('chair','member')
        OR (m.role = 'sponsor' AND coalesce((cfg->>'sponsor_votes')::boolean,false))
        OR (m.role = 'pmo_secretary' AND coalesce((cfg->>'secretary_votes')::boolean,false)))
      AND ((coalesce((cfg->>'allow_alternate')::boolean,true) AND m.alternate_user_id = a)
        OR (coalesce((cfg->>'allow_delegation')::boolean,true) AND m.delegate_user_id = a
            AND m.delegate_from <= current_date AND m.delegate_to >= current_date))
    LIMIT 1;
    IF seat IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        CASE WHEN own.user_id IS NOT NULL THEN 'role_cannot_vote' ELSE 'not_a_voting_member' END));
    END IF;
  END IF;
  INSERT INTO public.steering_votes (submission_id, seat_user_id, voter_id, via, choice, coi_declared, note)
  VALUES (p_submission, seat, a, via, p_body->>'choice',
          coalesce((p_body->>'coi_declared')::boolean,false), coalesce(p_body->>'note',''))
  ON CONFLICT (submission_id, seat_user_id) DO UPDATE SET voter_id = EXCLUDED.voter_id, via = EXCLUDED.via,
    choice = EXCLUDED.choice, coi_declared = EXCLUDED.coi_declared, note = EXCLUDED.note, updated_at = now();
  -- No parallel approval engine: when a quorum policy is attached, the vote
  -- is mirrored into the one quorum engine (9120/9124, area steering_committee)
  -- which owns n-of-m counting; the committee layer owns membership, term,
  -- alternate/delegate, COI, evidence and the signed decision.
  IF s.quorum_policy_id IS NOT NULL AND p_body->>'choice' IN ('approve','reject','abstain')
     AND to_regclass('public.approval_quorum_policies') IS NOT NULL THEN
    PERFORM public.approval_quorum_vote(jsonb_build_object(
      'policy_id', s.quorum_policy_id, 'subject_type', 'steering_submission',
      'subject_id', p_submission::text, 'round', s.version,
      'decision', p_body->>'choice', 'value_amount', s.amount,
      'note', coalesce(nullif(p_body->>'note',''), p_reason)));
  END IF;
  INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
  VALUES (p_submission, s.committee_id, a, 'vote_cast',
          jsonb_build_object('seat', seat, 'via', via, 'choice', p_body->>'choice'));
  PERFORM public.log_audit_write('steering_vote','steering_submission',p_submission::text,'{}'::jsonb,
    jsonb_build_object('seat', seat, 'via', via, 'choice', p_body->>'choice'), btrim(p_reason));
  RETURN public.steering_committee_json();
END $$;

-- Chair records the decision: quorum enforced, decision + minutes signed and
-- bound to the evidence-pack fingerprint, conditions/tasks generated, chain
-- answered back to presenter, PMO and sponsor.
CREATE OR REPLACE FUNCTION steering_decide(p_submission uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE; cfg jsonb;
        seats int; represented int; needed int; chair_rep boolean; n_approve int; n_reject int;
        pack text; snap jsonb; dsha text; msha text; did uuid; act jsonb; outcome text := p_body->>'outcome';
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  -- Repeated decision event: one decision, one set of tasks.
  IF p_body->>'idempotency_key' IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.steering_decisions WHERE idempotency_key = p_body->>'idempotency_key') THEN
    RETURN public.steering_committee_json();
  END IF;
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  IF s.stage <> 'committee' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','decision only at committee stage')); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.steering_committee_members WHERE committee_id = s.committee_id AND user_id = a
      AND role = 'chair' AND status = 'active' AND term_start <= current_date
      AND (term_end IS NULL OR term_end >= current_date)) THEN
    RAISE EXCEPTION 'only the active chair records the committee decision' USING ERRCODE = 'insufficient_privilege'; END IF;
  cfg := public.steering_settings_resolve(s.committee_id, s.project_code, s.party_key, s.kind);
  SELECT count(*) INTO seats FROM public.steering_committee_members m
    WHERE m.committee_id = s.committee_id AND m.status = 'active'
      AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)
      AND (m.role IN ('chair','member')
        OR (m.role = 'sponsor' AND coalesce((cfg->>'sponsor_votes')::boolean,false))
        OR (m.role = 'pmo_secretary' AND coalesce((cfg->>'secretary_votes')::boolean,false)));
  SELECT count(*) FILTER (WHERE v.choice <> 'recuse'),
         count(*) FILTER (WHERE v.choice = 'approve'),
         count(*) FILTER (WHERE v.choice = 'reject'),
         coalesce(bool_or(v.choice <> 'recuse' AND EXISTS (SELECT 1 FROM public.steering_committee_members cm
           WHERE cm.committee_id = s.committee_id AND cm.user_id = v.seat_user_id AND cm.role = 'chair')), false)
    INTO represented, n_approve, n_reject, chair_rep
    FROM public.steering_votes v WHERE v.submission_id = p_submission;
  needed := greatest(coalesce((cfg->>'quorum_min')::int,2),
                     ceil(seats * coalesce((cfg->>'quorum_pct')::numeric,50) / 100)::int);
  IF represented < needed OR (coalesce((cfg->>'require_chair_for_quorum')::boolean,true) AND NOT chair_rep) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','quorum_not_met',
      'represented', represented, 'needed', needed, 'seats', seats)); END IF;
  IF outcome IN ('approved','approved_with_conditions') AND NOT (n_approve > n_reject AND n_approve > 0) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','votes_do_not_support_approval')); END IF;
  IF outcome = 'rejected' AND NOT (n_reject >= n_approve AND n_reject > 0) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','votes_do_not_support_rejection')); END IF;
  IF outcome = 'approved_with_conditions' AND jsonb_array_length(coalesce(p_body->'actions','[]'::jsonb)) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','conditions_required')); END IF;
  -- Recommendation/return/defer/reject: no execution work, nothing activated.
  IF outcome NOT IN ('approved','approved_with_conditions')
     AND jsonb_array_length(coalesce(p_body->'actions','[]'::jsonb)) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','actions_only_on_approval')); END IF;
  pack := public.steering_pack_sha(p_submission);
  SELECT coalesce(jsonb_agg(jsonb_build_object('seat', seat_user_id, 'voter', voter_id, 'via', via, 'choice', choice)
      ORDER BY seat_user_id::text), '[]'::jsonb) INTO snap
    FROM public.steering_votes WHERE submission_id = p_submission;
  dsha := encode(sha256(convert_to(p_submission::text || E'\n' || outcome || E'\n' || btrim(p_body->>'rationale')
    || E'\n' || pack || E'\n' || snap::text, 'UTF8')), 'hex');
  msha := CASE WHEN coalesce(p_body->>'minutes_text','') = '' THEN NULL
    ELSE encode(sha256(convert_to(dsha || E'\n' || btrim(p_body->>'minutes_text'), 'UTF8')), 'hex') END;
  UPDATE public.steering_decisions SET status = 'superseded'
    WHERE submission_id = p_submission AND status IN ('active','suspended');
  INSERT INTO public.steering_decisions (submission_id, outcome, rationale, evidence_pack_sha256,
    decision_sha256, votes_snapshot, signed_by, signed_at, minutes_text, minutes_sha256,
    minutes_signed_by, minutes_signed_at, binding, returned_to_id, idempotency_key, assurance_level, trust_event)
  VALUES (p_submission, outcome, p_body->>'rationale', pack, dsha, snap,
    CASE WHEN coalesce((cfg->>'sign_decision')::boolean,true) THEN a END,
    CASE WHEN coalesce((cfg->>'sign_decision')::boolean,true) THEN now() END,
    coalesce(p_body->>'minutes_text',''), msha,
    CASE WHEN coalesce((cfg->>'sign_minutes')::boolean,true) AND msha IS NOT NULL THEN a END,
    CASE WHEN coalesce((cfg->>'sign_minutes')::boolean,true) AND msha IS NOT NULL THEN now() END,
    outcome IN ('approved','approved_with_conditions','rejected'), s.presenter_id,
    p_body->>'idempotency_key',
    coalesce((cfg->>'assurance_level')::int, 1),
    -- Trust interface (final-proposal items 1,2,5,18,23; batch A core in #1536
    -- is the policy/evidence-register owner): this event conforms to the one
    -- trust event catalogue for that register to consume. No parallel
    -- register, policy engine or key is built here.
    jsonb_build_object('event_type','steering.decision.signed','assurance_level',coalesce((cfg->>'assurance_level')::int,1),
      'scope', jsonb_build_object('type', s.kind, 'project_code', s.project_code, 'party_key', s.party_key),
      'submission_id', p_submission, 'outcome', outcome, 'evidence_pack_sha256', pack,
      'decision_sha256', dsha, 'minutes_sha256', msha, 'actor_id', a,
      'revoke_replace', 'evidence_change_suspends_decision'))
  RETURNING id INTO did;
  FOR act IN SELECT * FROM jsonb_array_elements(coalesce(p_body->'actions','[]'::jsonb)) LOOP
    INSERT INTO public.steering_actions (decision_id, kind, title, owner_id, due_at, evidence_pack_sha256, pmis_task_ref)
    VALUES (did, coalesce(act->>'kind','condition'), act->>'title', (act->>'owner_id')::uuid,
      coalesce((act->>'due_at')::timestamptz, now() + make_interval(days => coalesce((cfg->>'condition_due_days')::int,30))),
      pack, act->>'pmis_task_ref')
    ON CONFLICT (decision_id, kind, title, owner_id) DO NOTHING;
  END LOOP;
  UPDATE public.steering_submissions
    SET stage = CASE WHEN outcome = 'deferred' THEN 'committee' WHEN outcome = 'returned' THEN 'returned' ELSE 'decided' END,
        version = version + 1, updated_at = now() WHERE id = p_submission;
  INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
  VALUES (p_submission, s.committee_id, a, 'decision_' || outcome,
          jsonb_build_object('decision_id', did, 'pack', pack, 'decision_sha256', dsha,
            'approve', n_approve, 'reject', n_reject, 'represented', represented, 'needed', needed));
  PERFORM public.log_audit_write('steering_decide','steering_decision',did::text,'{}'::jsonb,
    jsonb_build_object('outcome', outcome, 'pack', pack, 'decision_sha256', dsha), btrim(p_reason));
  PERFORM public.steering_notify(
    ARRAY[s.presenter_id] || public.steering_member_users(s.committee_id, ARRAY['chair','member','sponsor','pmo_secretary','observer']),
    'Steering committee decision: ' || s.title,
    'Outcome: ' || outcome || '. ' || (p_body->>'rationale'), '/pmo/steering-committee');
  RETURN public.steering_committee_json();
END $$;

-- Replace/revoke evidence: a decided pack that changes suspends the decision
-- and re-presents the submission; the decision is never inherited.
CREATE OR REPLACE FUNCTION steering_evidence_change(p_submission uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE; had_decision boolean;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  IF a <> s.presenter_id AND NOT public.app_can('settings','edit')
     AND NOT EXISTS (SELECT 1 FROM public.steering_committee_members WHERE committee_id = s.committee_id
        AND user_id = a AND role IN ('pmo_secretary','chair') AND status = 'active') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.steering_evidence SET status = CASE WHEN p_body->>'action' = 'revoke' THEN 'revoked' ELSE 'superseded' END
    WHERE id = (p_body->>'evidence_id')::uuid AND submission_id = p_submission AND status = 'current';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such current evidence item')); END IF;
  IF p_body->>'action' = 'replace' THEN
    INSERT INTO public.steering_evidence (submission_id, kind, ref, version_label, sha256, title, added_by)
    VALUES (p_submission, p_body->'new_evidence'->>'kind', p_body->'new_evidence'->>'ref',
      p_body->'new_evidence'->>'version_label', lower(p_body->'new_evidence'->>'sha256'),
      coalesce(p_body->'new_evidence'->>'title',''), a);
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.steering_decisions WHERE submission_id = p_submission AND status IN ('active','closed'))
    INTO had_decision;
  IF had_decision THEN
    UPDATE public.steering_decisions SET status = 'suspended'
      WHERE submission_id = p_submission AND status IN ('active','closed');
    UPDATE public.steering_submissions SET stage = 'committee', version = version + 1, updated_at = now()
      WHERE id = p_submission;
    DELETE FROM public.steering_votes WHERE submission_id = p_submission;
  END IF;
  INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
  VALUES (p_submission, s.committee_id, a, 'evidence_' || (p_body->>'action'),
          jsonb_build_object('decision_suspended', had_decision, 'pack', public.steering_pack_sha(p_submission)));
  PERFORM public.log_audit_write('steering_evidence_change','steering_submission',p_submission::text,'{}'::jsonb,
    jsonb_build_object('action', p_body->>'action', 'decision_suspended', had_decision), btrim(p_reason));
  PERFORM public.steering_notify(
    public.steering_member_users(s.committee_id, ARRAY['chair','member','pmo_secretary']) || ARRAY[s.presenter_id],
    'Steering committee evidence changed: ' || s.title,
    CASE WHEN had_decision THEN 'The evidence pack changed after the decision: the decision is suspended and the submission is re-presented. A new vote and decision are required.'
         ELSE 'An evidence item was ' || (p_body->>'action') || 'd before decision.' END,
    '/pmo/steering-committee');
  RETURN public.steering_committee_json();
END $$;

-- Close a condition/task with evidence; closing the last open action closes
-- the decision and notifies chair, PMO and presenter.
CREATE OR REPLACE FUNCTION steering_action_close(p_action uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); act public.steering_actions%ROWTYPE; s public.steering_submissions%ROWTYPE; remaining int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO act FROM public.steering_actions WHERE id = p_action FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such action')); END IF;
  SELECT sub.* INTO s FROM public.steering_submissions sub
    JOIN public.steering_decisions d ON d.submission_id = sub.id WHERE d.id = act.decision_id;
  IF a <> act.owner_id AND NOT public.app_can('settings','edit')
     AND NOT EXISTS (SELECT 1 FROM public.steering_committee_members WHERE committee_id = s.committee_id
        AND user_id = a AND role IN ('pmo_secretary','chair') AND status = 'active') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF act.status IN ('done','closed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','action already closed')); END IF;
  UPDATE public.steering_actions SET status = 'closed', evidence_note = p_body->>'evidence_note',
    closed_by = a, closed_at = now(), updated_at = now() WHERE id = p_action;
  SELECT count(*) INTO remaining FROM public.steering_actions
    WHERE decision_id = act.decision_id AND status NOT IN ('done','closed');
  IF remaining = 0 THEN
    UPDATE public.steering_decisions SET status = 'closed' WHERE id = act.decision_id AND status = 'active';
  END IF;
  INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
  VALUES (s.id, s.committee_id, a, 'action_closed',
          jsonb_build_object('action_id', p_action, 'remaining_open', remaining));
  PERFORM public.log_audit_write('steering_action_close','steering_action',p_action::text,
    jsonb_build_object('status', act.status), jsonb_build_object('status','closed','remaining_open',remaining), btrim(p_reason));
  PERFORM public.steering_notify(
    public.steering_member_users(s.committee_id, ARRAY['chair','pmo_secretary']) || ARRAY[s.presenter_id, act.owner_id],
    'Steering committee action closed: ' || act.title,
    CASE WHEN remaining = 0 THEN 'All conditions and tasks are closed; the decision is closed.'
         ELSE remaining || ' action(s) still open.' END, '/pmo/steering-committee');
  RETURN public.steering_committee_json();
END $$;

-- Acknowledge receipt at the level the decision returned to (PMO, presenter).
CREATE OR REPLACE FUNCTION steering_acknowledge(p_submission uuid, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE; lvl text; did uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  SELECT CASE WHEN a = s.presenter_id THEN 'presenter' ELSE m.role END INTO lvl
    FROM (SELECT 1) d LEFT JOIN public.steering_committee_members m
      ON m.committee_id = s.committee_id AND m.user_id = a AND m.status = 'active';
  lvl := CASE lvl WHEN 'pmo_secretary' THEN 'pmo' ELSE lvl END;
  IF lvl IS NULL OR lvl NOT IN ('presenter','pmo','sponsor','observer') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT id INTO did FROM public.steering_decisions WHERE submission_id = p_submission ORDER BY created_at DESC LIMIT 1;
  INSERT INTO public.steering_acknowledgements (submission_id, decision_id, user_id, level)
  VALUES (p_submission, did, a, lvl) ON CONFLICT (submission_id, decision_id, user_id) DO NOTHING;
  INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
  VALUES (p_submission, s.committee_id, a, 'acknowledged', jsonb_build_object('level', lvl, 'decision_id', did));
  RETURN public.steering_committee_json();
END $$;

-- Out-of-delegation again during execution: escalate as a new linked
-- submission through PMO completeness, never by widening the old decision.
CREATE OR REPLACE FUNCTION steering_escalate(p_submission uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE; nid uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  INSERT INTO public.steering_submissions (committee_id, project_code, party_key, kind, title, summary,
    presenter_id, sponsor_id, stage, raised_by_level, deviation_summary, risks_summary, options_summary,
    recommendation, exceeds_pmo_delegation, delegation_basis, amount, currency, quorum_policy_id,
    baseline_ref, previous_baseline_ref, change_request_ref, parent_submission_id)
  VALUES (s.committee_id, s.project_code, s.party_key, s.kind,
    coalesce(p_body->>'title', s.title || ' (escalation)'), coalesce(p_body->>'summary', s.summary),
    a, s.sponsor_id, 'pmo_review', 'presenter',
    coalesce(p_body->>'deviation_summary', s.deviation_summary), coalesce(p_body->>'risks_summary', s.risks_summary),
    coalesce(p_body->>'options_summary', s.options_summary), coalesce(p_body->>'recommendation', s.recommendation),
    true, coalesce(p_body->>'delegation_basis', s.delegation_basis),
    coalesce((p_body->>'amount')::numeric, s.amount), s.currency, s.quorum_policy_id,
    s.baseline_ref, s.previous_baseline_ref, s.change_request_ref, p_submission)
  RETURNING id INTO nid;
  INSERT INTO public.steering_evidence (submission_id, kind, ref, version_label, sha256, title, added_by)
  SELECT nid, kind, ref, version_label, sha256, title, a FROM public.steering_evidence
   WHERE submission_id = p_submission AND status = 'current';
  INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
  VALUES (nid, s.committee_id, a, 'escalated_again', jsonb_build_object('parent_submission_id', p_submission));
  PERFORM public.steering_notify(public.steering_member_users(s.committee_id, ARRAY['pmo_secretary']),
    'Steering committee escalation: ' || s.title,
    'Execution exceeded delegation again; a linked submission re-entered PMO completeness review.',
    '/pmo/steering-committee');
  RETURN public.steering_committee_json();
END $$;

-- Opinion / recommendation / notification: registered, sent to PMO and PM,
-- never counted in quorum, never changing document or baseline.
CREATE OR REPLACE FUNCTION steering_respond(p_submission uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.steering_committee_members WHERE committee_id = s.committee_id
      AND user_id = a AND status = 'active') AND a <> s.presenter_id THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.steering_responses (submission_id, actor_id, kind, note, gate_ref)
  VALUES (p_submission, a, p_body->>'kind', p_body->>'note', s.gate_ref);
  INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
  VALUES (p_submission, s.committee_id, a, 'response_' || (p_body->>'kind'),
          jsonb_build_object('gate_ref', s.gate_ref, 'counts_in_quorum', false));
  PERFORM public.steering_notify(
    ARRAY[s.presenter_id] || public.steering_member_users(s.committee_id, ARRAY['pmo_secretary']),
    'Steering committee ' || (p_body->>'kind') || ': ' || s.title,
    p_body->>'note', '/pmo/steering-committee');
  RETURN public.steering_committee_json();
END $$;

-- Follow-up tick: reminders, overdue escalation, membership expiry warnings.
CREATE OR REPLACE FUNCTION steering_tick() RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); reminded int := 0; escalated int := 0; warned int := 0; r record;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- Voting round deadline on the same file version: expiry without quorum
  -- closes the round undecided. No response is neither approval nor
  -- abstention; nothing is approved or activated. Re-presentation is a new
  -- round (steering_escalate / resubmit), escalation follows the gate path.
  FOR r IN SELECT sub.* FROM public.steering_submissions sub
      WHERE sub.stage = 'committee' AND sub.voting_deadline IS NOT NULL AND sub.voting_deadline < now() LOOP
    DECLARE cfg jsonb := public.steering_settings_resolve(r.committee_id, r.project_code, r.party_key, r.kind);
            seats int; represented int; needed int;
    BEGIN
      SELECT count(*) INTO seats FROM public.steering_committee_members m
        WHERE m.committee_id = r.committee_id AND m.status = 'active'
          AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)
          AND m.role IN ('chair','member');
      SELECT count(*) INTO represented FROM public.steering_votes v
        WHERE v.submission_id = r.id AND v.choice <> 'recuse';
      needed := greatest(coalesce((cfg->>'quorum_min')::int,2),
                         ceil(seats * coalesce((cfg->>'quorum_pct')::numeric,50) / 100)::int);
      IF represented < needed THEN
        UPDATE public.steering_submissions SET stage = 'undecided', version = version + 1, updated_at = now()
          WHERE id = r.id;
        INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
        VALUES (r.id, r.committee_id, a, 'voting_deadline_undecided',
                jsonb_build_object('round', r.voting_round, 'represented', represented, 'needed', needed,
                  'pack', public.steering_pack_sha(r.id)));
        PERFORM public.steering_notify(
          ARRAY[r.presenter_id] || public.steering_member_users(r.committee_id, ARRAY['chair','pmo_secretary']),
          'Steering committee round undecided: ' || r.title,
          'Voting deadline passed without quorum (' || represented || '/' || needed || '). No approval, no activation; re-present or escalate.',
          '/pmo/steering-committee');
        escalated := escalated + 1;
      END IF;
    END;
  END LOOP;
  FOR r IN SELECT act.*, sub.title AS sub_title, sub.committee_id, sub.presenter_id
      FROM public.steering_actions act
      JOIN public.steering_decisions d ON d.id = act.decision_id
      JOIN public.steering_submissions sub ON sub.id = d.submission_id
      WHERE act.status IN ('open','overdue','escalated') LOOP
    IF r.due_at < now() - interval '3 days' AND r.status <> 'escalated' THEN
      UPDATE public.steering_actions SET status = 'escalated', escalation_level = escalation_level + 1, updated_at = now()
        WHERE id = r.id;
      PERFORM public.steering_notify(ARRAY[r.owner_id] || public.steering_member_users(r.committee_id, ARRAY['chair','pmo_secretary']),
        'Steering committee action escalated: ' || r.title,
        'Overdue since ' || r.due_at::text || ' on "' || r.sub_title || '".', '/pmo/steering-committee');
      escalated := escalated + 1;
    ELSIF r.due_at < now() AND r.status = 'open' THEN
      UPDATE public.steering_actions SET status = 'overdue', updated_at = now() WHERE id = r.id;
      PERFORM public.steering_notify(ARRAY[r.owner_id],
        'Steering committee action overdue: ' || r.title, 'Due ' || r.due_at::text || '.', '/pmo/steering-committee');
      reminded := reminded + 1;
    ELSIF r.due_at <= now() + interval '3 days' AND r.status = 'open' THEN
      PERFORM public.steering_notify(ARRAY[r.owner_id],
        'Steering committee action due soon: ' || r.title, 'Due ' || r.due_at::text || '.', '/pmo/steering-committee');
      reminded := reminded + 1;
    END IF;
  END LOOP;
  FOR r IN SELECT m.*, c.name_en FROM public.steering_committee_members m
      JOIN public.steering_committees c ON c.id = m.committee_id
      WHERE m.status = 'active' AND m.term_end IS NOT NULL AND m.term_end <= current_date + 30 LOOP
    PERFORM public.steering_notify(ARRAY[r.user_id] || public.steering_member_users(r.committee_id, ARRAY['chair','pmo_secretary']),
      'Steering committee membership ' || CASE WHEN r.term_end < current_date THEN 'expired' ELSE 'expiring' END,
      'Membership of ' || r.name_en || ' ends ' || r.term_end::text || '; an expired member cannot vote.',
      '/pmo/steering-committee');
    warned := warned + 1;
  END LOOP;
  RETURN jsonb_build_object('reminded', reminded, 'escalated', escalated, 'membership_warned', warned);
END $$;

-- Verify a decision against the current evidence pack (tamper check).
CREATE OR REPLACE FUNCTION steering_verify(p_submission uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE pack text := public.steering_pack_sha(p_submission); d public.steering_decisions%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.steering_decisions WHERE submission_id = p_submission
    ORDER BY created_at DESC LIMIT 1;
  RETURN jsonb_build_object('submission_id', p_submission, 'current_pack_sha256', pack,
    'decision_id', d.id, 'decision_status', d.status, 'decision_pack_sha256', d.evidence_pack_sha256,
    'approved_by', CASE WHEN d.id IS NULL THEN NULL ELSE 'steering_committee' END,
    'assurance_level', d.assurance_level, 'trust_event', d.trust_event,
    'valid', (d.id IS NOT NULL AND d.status IN ('active','closed') AND d.evidence_pack_sha256 = pack));
END $$;

-- Full automation: settings + triggers drive triage, raising, notification,
-- deadlines, round closure, escalation, task generation, follow-up, closure
-- and exception escalation. Humans decide only at decision points (vote and
-- the chair's signed decision, condition-owner closing evidence).
CREATE OR REPLACE FUNCTION steering_automation_run() RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE triaged int := 0; returned int := 0; r record; cfg jsonb; defs text[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  FOR r IN SELECT * FROM public.steering_submissions WHERE stage = 'pmo_review' LOOP
    cfg := public.steering_settings_resolve(r.committee_id, r.project_code, r.party_key, r.kind);
    IF coalesce((cfg->'automation'->>'auto_triage')::boolean, true) THEN
      defs := ARRAY[]::text[];
      IF r.deviation_summary = '' THEN defs := defs || 'deviation_summary'; END IF;
      IF r.risks_summary = '' THEN defs := defs || 'risks'; END IF;
      IF r.options_summary = '' THEN defs := defs || 'options'; END IF;
      IF r.recommendation = '' THEN defs := defs || 'recommendation'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.steering_evidence WHERE submission_id = r.id AND status = 'current')
        THEN defs := defs || 'evidence_pinned'; END IF;
      IF array_length(defs, 1) IS NULL THEN
        UPDATE public.steering_submissions
           SET stage = CASE WHEN coalesce((cfg->>'require_sponsor_review')::boolean,false)
                            THEN 'sponsor_review' ELSE 'committee' END,
               deficiencies = '[]'::jsonb, version = version + 1, updated_at = now()
         WHERE id = r.id;
        INSERT INTO public.steering_events (submission_id, committee_id, event, detail)
        VALUES (r.id, r.committee_id, 'auto_triaged_pass', jsonb_build_object('automation', true));
        PERFORM public.steering_notify(
          public.steering_member_users(r.committee_id, ARRAY['chair','member','pmo_secretary']),
          'Steering committee inbox: ' || r.title,
          'Auto-triage passed a complete file to the committee. Vote on the pinned version.',
          '/pmo/steering-committee');
        triaged := triaged + 1;
      ELSE
        UPDATE public.steering_submissions
           SET stage = 'returned', deficiencies = to_jsonb(defs), version = version + 1, updated_at = now()
         WHERE id = r.id;
        INSERT INTO public.steering_events (submission_id, committee_id, event, detail)
        VALUES (r.id, r.committee_id, 'auto_triaged_returned', jsonb_build_object('deficiencies', to_jsonb(defs)));
        PERFORM public.steering_notify(ARRAY[r.presenter_id],
          'Steering committee file returned: ' || r.title,
          'Deficiencies: ' || array_to_string(defs, ', '), '/pmo/steering-committee');
        returned := returned + 1;
      END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('auto_triaged', triaged, 'auto_returned', returned,
    'follow_up', public.steering_tick());
END $$;

-- Trigger: quorum reached -> chair notified automatically, decision-ready.
CREATE OR REPLACE FUNCTION steering_vote_quorum_notify() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE s public.steering_submissions%ROWTYPE; cfg jsonb; seats int; represented int; needed int;
BEGIN
  SELECT * INTO s FROM public.steering_submissions WHERE id = NEW.submission_id;
  cfg := public.steering_settings_resolve(s.committee_id, s.project_code, s.party_key, s.kind);
  IF NOT coalesce((cfg->'automation'->>'auto_notify')::boolean, true) THEN RETURN NEW; END IF;
  SELECT count(*) INTO seats FROM public.steering_committee_members m
    WHERE m.committee_id = s.committee_id AND m.status = 'active'
      AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)
      AND m.role IN ('chair','member');
  SELECT count(*) INTO represented FROM public.steering_votes v
    WHERE v.submission_id = s.id AND v.choice <> 'recuse';
  needed := greatest(coalesce((cfg->>'quorum_min')::int,2),
                     ceil(seats * coalesce((cfg->>'quorum_pct')::numeric,50) / 100)::int);
  IF represented >= needed THEN
    PERFORM public.steering_notify(public.steering_member_users(s.committee_id, ARRAY['chair']),
      'Steering committee quorum reached: ' || s.title,
      'Quorum ' || represented || '/' || needed || ' on the pinned version. The chair may record the signed decision.',
      '/pmo/steering-committee');
    INSERT INTO public.steering_events (submission_id, committee_id, event, detail)
    VALUES (s.id, s.committee_id, 'quorum_reached', jsonb_build_object('represented', represented, 'needed', needed));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS steering_votes_quorum_notify ON steering_votes;
CREATE TRIGGER steering_votes_quorum_notify AFTER INSERT OR UPDATE ON steering_votes
  FOR EACH ROW EXECUTE FUNCTION steering_vote_quorum_notify();

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'steering_settings_resolve(uuid,text,text,text)','steering_pack_sha(uuid)',
    'steering_notify(uuid[],text,text,text)','steering_member_users(uuid,text[])',
    'steering_committee_json()','steering_committee_save(jsonb,text)','steering_settings_save(jsonb,text)',
    'steering_submit(jsonb,text)','steering_review(uuid,jsonb,text)','steering_vote(uuid,jsonb,text)',
    'steering_decide(uuid,jsonb,text)','steering_evidence_change(uuid,jsonb,text)',
    'steering_action_close(uuid,jsonb,text)','steering_acknowledge(uuid,text)','steering_escalate(uuid,jsonb,text)','steering_respond(uuid,jsonb,text)','steering_tick()','steering_verify(uuid)','steering_automation_run()','steering_vote_quorum_notify()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

DO $$ DECLARE def text; BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''steering_committees''' IN def) = 0 AND position('''access_requests''' IN def) > 0 THEN
    def := replace(def, '''access_requests''',
      '''access_requests'', ''steering_committees'', ''steering_committee_members'', ''steering_committee_settings'', ''steering_submissions'', ''steering_evidence'', ''steering_reviews'', ''steering_votes'', ''steering_decisions'', ''steering_actions'', ''steering_events'', ''steering_acknowledgements'', ''steering_responses''');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('steering_committee_applied', 'setting', 'steering.committee',
        jsonb_build_object('migration', 12340, 'quorum_pct', 50, 'quorum_min', 2),
        'Migration 12340: steering committee entity, two-way chain, quorum/delegation/alternate/COI, signed decision and minutes bound to the evidence-pack fingerprint, conditions/tasks with escalation (item 11).');
