-- 12340_steering_committee (item 11): the steering committee as a real entity --
-- the highest approval authority, two-way, from Business Case onward.
-- Mirror: db/sql/12340_steering_committee.sql (kept byte-identical).
--
-- Members are registered users with committee roles (chair, vice chair, member,
-- sponsor, PMO secretary/rapporteur, presenter, observer). Submissions carry an
-- evidence pack pinned by version label + SHA-256 fingerprint (computed server
-- side when the document text is supplied). Chain: presenter -> PMO review ->
-- sponsor review (when settings require it) -> committee vote with quorum,
-- delegation, alternate, term and conflict-of-interest rules -> signed decision
-- and signed minutes bound to the exact evidence-pack fingerprint -> conditions
-- delivered as one PMIS task each (idempotent effect key decision_id+effect_kind),
-- change decisions delivered to the baseline/CCB owner (previous baseline kept
-- superseded, new baseline frozen active), acknowledgement with a deadline and
-- escalation, and follow-up until closure. A submission inside PMO delegation
-- (computed from authority limits, never from a manual flag) never reaches the
-- committee. Settings resolve global < party < portfolio < committee < project
-- < decision kind < role with a visible source per key, tighten-only at lower
-- scopes (loosening only as a time-boxed exception with a second approver), and
-- a frozen snapshot on every submission/round/decision. Events are append-only
-- with a hash chain and a verifiable export. The automation tick is scheduled
-- server-side (JobsService hourly step, job registry code steering_committee);
-- the manual tick door is only a run-now. Effect delivery failure keeps the
-- decision, shows effect_delivery_failed with reason/attempts/next retry, and
-- retries safely on the tick; it never closes or silently approves anything.
-- An optional Connect meeting is created/linked from the decision file; its
-- minutes are narrative evidence only, never a second decision or quorum.
-- RLS mirrors 10602: on and forced; pmis_app has no direct table right, the
-- doors below are the only way in. Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS steering_committees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_-]{1,63}$'),
  name_en text NOT NULL CHECK (char_length(name_en) BETWEEN 1 AND 200),
  name_ar text CHECK (name_ar IS NULL OR char_length(name_ar) BETWEEN 1 AND 200),
  scope_kind text NOT NULL DEFAULT 'global' CHECK (scope_kind IN ('global','project','party','portfolio')),
  project_code text CHECK (project_code IS NULL OR project_code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
  party_key text CHECK (party_key IS NULL OR party_key ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
  portfolio_id uuid,
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE steering_committees ADD COLUMN IF NOT EXISTS portfolio_id uuid;
CREATE TABLE IF NOT EXISTS steering_committee_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_id uuid NOT NULL REFERENCES steering_committees (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  role text NOT NULL CHECK (role IN ('chair','vice_chair','member','sponsor','pmo_secretary','presenter','observer')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','ended')),
  term_start date NOT NULL DEFAULT current_date,
  term_end date,
  alternate_user_id uuid REFERENCES users (id) ON UPDATE CASCADE,
  alternate_max_amount numeric CHECK (alternate_max_amount IS NULL OR alternate_max_amount >= 0),
  delegate_user_id uuid REFERENCES users (id) ON UPDATE CASCADE,
  delegate_from date, delegate_to date,
  delegate_max_amount numeric CHECK (delegate_max_amount IS NULL OR delegate_max_amount >= 0),
  delegate_kinds jsonb NOT NULL DEFAULT '[]'::jsonb,
  delegation_revoked_at timestamptz,
  coi_declared_at timestamptz, coi_note text CHECK (coi_note IS NULL OR char_length(coi_note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (committee_id, user_id),
  CHECK (term_end IS NULL OR term_end >= term_start),
  CHECK ((delegate_user_id IS NULL) = (delegate_from IS NULL) AND (delegate_user_id IS NULL) = (delegate_to IS NULL)),
  CHECK (delegate_to IS NULL OR delegate_to >= delegate_from),
  CHECK (alternate_user_id IS NULL OR alternate_user_id <> user_id),
  CHECK (delegate_user_id IS NULL OR delegate_user_id <> user_id)
);
ALTER TABLE steering_committee_members ADD COLUMN IF NOT EXISTS alternate_max_amount numeric;
ALTER TABLE steering_committee_members ADD COLUMN IF NOT EXISTS delegate_max_amount numeric;
ALTER TABLE steering_committee_members ADD COLUMN IF NOT EXISTS delegate_kinds jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE steering_committee_members ADD COLUMN IF NOT EXISTS delegation_revoked_at timestamptz;
CREATE INDEX IF NOT EXISTS steering_members_committee ON steering_committee_members (committee_id, role, status);
CREATE TABLE IF NOT EXISTS steering_committee_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_id uuid REFERENCES steering_committees (id) ON DELETE CASCADE,
  project_code text, party_key text, portfolio_id uuid, role_key text,
  decision_kind text CHECK (decision_kind IS NULL OR decision_kind IN ('business_case','charter','plan','report','risk','change','gate_pmbok','gate_prince2','document','other')),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_exception boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  exception_approved_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  version integer NOT NULL DEFAULT 0,
  updated_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (committee_id, project_code, party_key, portfolio_id, decision_kind, role_key)
);
ALTER TABLE steering_committee_settings ADD COLUMN IF NOT EXISTS portfolio_id uuid;
ALTER TABLE steering_committee_settings ADD COLUMN IF NOT EXISTS role_key text;
ALTER TABLE steering_committee_settings ADD COLUMN IF NOT EXISTS is_exception boolean NOT NULL DEFAULT false;
ALTER TABLE steering_committee_settings ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE steering_committee_settings ADD COLUMN IF NOT EXISTS exception_approved_by uuid REFERENCES users (id) ON UPDATE CASCADE;
CREATE TABLE IF NOT EXISTS steering_settings_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  settings_id uuid, committee_id uuid, scope jsonb NOT NULL DEFAULT '{}'::jsonb,
  before_config jsonb, after_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_exception boolean NOT NULL DEFAULT false, expires_at timestamptz,
  actor_id uuid REFERENCES users (id) ON UPDATE CASCADE,
  approved_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  reason text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS steering_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_id uuid NOT NULL REFERENCES steering_committees (id) ON DELETE CASCADE,
  project_code text, party_key text, portfolio_id uuid, project_id uuid, site_id uuid,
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
  delegation_calc jsonb NOT NULL DEFAULT '{}'::jsonb,
  amount numeric CHECK (amount IS NULL OR amount >= 0),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  schedule_delta_days numeric CHECK (schedule_delta_days IS NULL OR schedule_delta_days >= 0),
  quorum_policy_id uuid,
  deficiencies jsonb NOT NULL DEFAULT '[]'::jsonb,
  baseline_ref text CHECK (baseline_ref IS NULL OR char_length(baseline_ref) <= 500),
  previous_baseline_ref text CHECK (previous_baseline_ref IS NULL OR char_length(previous_baseline_ref) <= 500),
  change_request_ref text CHECK (change_request_ref IS NULL OR char_length(change_request_ref) <= 500),
  baseline_version_id uuid, new_baseline_version_id uuid, board_id uuid,
  milestone_code text CHECK (milestone_code IS NULL OR char_length(milestone_code) <= 80),
  proposed_baseline_date date, previous_baseline_date date,
  parent_submission_id uuid REFERENCES steering_submissions (id) ON DELETE SET NULL,
  stage text NOT NULL DEFAULT 'pmo_review' CHECK (stage IN ('pmo_review','sponsor_review','committee','returned','decided','withdrawn','undecided','within_delegation')),
  effect_status text NOT NULL DEFAULT 'none' CHECK (effect_status IN ('none','effect_pending','effect_delivered','effect_delivery_failed','conditions_open','closed')),
  gate_ref text CHECK (gate_ref IS NULL OR char_length(gate_ref) <= 500),
  voting_deadline timestamptz,
  voting_round integer NOT NULL DEFAULT 1,
  settings_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  settings_sources jsonb NOT NULL DEFAULT '{}'::jsonb,
  round_settings_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  meeting_id uuid, meeting_mode text NOT NULL DEFAULT 'async' CHECK (meeting_mode IN ('async','virtual','hybrid','physical')),
  minutes_pack_sha256 text CHECK (minutes_pack_sha256 IS NULL OR minutes_pack_sha256 ~ '^[0-9a-f]{64}$'),
  ack_deadline timestamptz, ack_escalated_at timestamptz,
  escalated_level integer NOT NULL DEFAULT 0, escalated_at timestamptz,
  info_requested_at timestamptz,
  due_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS portfolio_id uuid;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS project_id uuid;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS site_id uuid;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS schedule_delta_days numeric;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS delegation_calc jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS baseline_version_id uuid;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS new_baseline_version_id uuid;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS board_id uuid;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS milestone_code text;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS proposed_baseline_date date;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS previous_baseline_date date;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS effect_status text NOT NULL DEFAULT 'none';
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS settings_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS settings_sources jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS round_settings_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS meeting_id uuid;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS meeting_mode text NOT NULL DEFAULT 'async';
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS minutes_pack_sha256 text;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS ack_deadline timestamptz;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS ack_escalated_at timestamptz;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS escalated_level integer NOT NULL DEFAULT 0;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS escalated_at timestamptz;
ALTER TABLE steering_submissions ADD COLUMN IF NOT EXISTS info_requested_at timestamptz;
CREATE INDEX IF NOT EXISTS steering_submissions_inbox ON steering_submissions (committee_id, stage, due_at);
CREATE TABLE IF NOT EXISTS steering_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES steering_submissions (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('business_case','charter','plan','report','risk','change','gate','document','other')),
  ref text NOT NULL CHECK (char_length(ref) BETWEEN 1 AND 500),
  ref_kind text NOT NULL DEFAULT 'legacy',
  version_label text NOT NULL CHECK (char_length(version_label) BETWEEN 1 AND 80),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  sha_computed boolean NOT NULL DEFAULT false,
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 300),
  status text NOT NULL DEFAULT 'current' CHECK (status IN ('current','superseded','revoked')),
  added_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE steering_evidence ADD COLUMN IF NOT EXISTS ref_kind text NOT NULL DEFAULT 'legacy';
ALTER TABLE steering_evidence ADD COLUMN IF NOT EXISTS sha_computed boolean NOT NULL DEFAULT false;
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
  choice text NOT NULL CHECK (choice IN ('approve','reject','veto','advice','abstain','recuse')),
  coi_declared boolean NOT NULL DEFAULT false,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
  voting_round integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, seat_user_id)
);
ALTER TABLE steering_votes ADD COLUMN IF NOT EXISTS voting_round integer NOT NULL DEFAULT 1;
-- Veto (act25): widen the vote choice on databases created before the veto.
ALTER TABLE steering_votes DROP CONSTRAINT IF EXISTS steering_votes_choice_check;
ALTER TABLE steering_votes ADD CONSTRAINT steering_votes_choice_check
  CHECK (choice IN ('approve','reject','veto','advice','abstain','recuse'));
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
  settings_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  decided_by_role text NOT NULL DEFAULT 'chair',
  break_glass jsonb,
  signed_by uuid REFERENCES users (id) ON UPDATE CASCADE, signed_at timestamptz,
  minutes_text text NOT NULL DEFAULT '' CHECK (char_length(minutes_text) <= 20000),
  minutes_sha256 text CHECK (minutes_sha256 IS NULL OR minutes_sha256 ~ '^[0-9a-f]{64}$'),
  minutes_signed_by uuid REFERENCES users (id) ON UPDATE CASCADE, minutes_signed_at timestamptz,
  effect_status text NOT NULL DEFAULT 'none' CHECK (effect_status IN ('none','effect_pending','effect_delivered','effect_delivery_failed','conditions_open','closed')),
  ack_deadline timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','superseded','closed')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE steering_decisions ADD COLUMN IF NOT EXISTS settings_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE steering_decisions ADD COLUMN IF NOT EXISTS decided_by_role text NOT NULL DEFAULT 'chair';
ALTER TABLE steering_decisions ADD COLUMN IF NOT EXISTS break_glass jsonb;
ALTER TABLE steering_decisions ADD COLUMN IF NOT EXISTS effect_status text NOT NULL DEFAULT 'none';
ALTER TABLE steering_decisions ADD COLUMN IF NOT EXISTS ack_deadline timestamptz;
CREATE INDEX IF NOT EXISTS steering_decisions_submission ON steering_decisions (submission_id, status);
-- The ONE decision reference every downstream reader uses (reports, links, tasks):
-- derived from the decision row itself, never typed by hand, never a second number.
ALTER TABLE steering_decisions ADD COLUMN IF NOT EXISTS decision_ref text
  GENERATED ALWAYS AS ('SC-' || id::text) STORED;
CREATE UNIQUE INDEX IF NOT EXISTS steering_decisions_decision_ref ON steering_decisions (decision_ref);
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
  pmis_task_id uuid, site_id uuid, task_def_id uuid,
  effect_kind text, effect_key text UNIQUE,
  delivery_status text NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending','delivered','failed')),
  evidence_required boolean NOT NULL DEFAULT true,
  evidence_note text CHECK (evidence_note IS NULL OR char_length(evidence_note) <= 4000),
  closed_by uuid REFERENCES users (id) ON UPDATE CASCADE, closed_at timestamptz,
  accepted_by uuid REFERENCES users (id) ON UPDATE CASCADE, accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (decision_id, kind, title, owner_id)
);
ALTER TABLE steering_actions ADD COLUMN IF NOT EXISTS pmis_task_id uuid;
ALTER TABLE steering_actions ADD COLUMN IF NOT EXISTS site_id uuid;
ALTER TABLE steering_actions ADD COLUMN IF NOT EXISTS task_def_id uuid;
ALTER TABLE steering_actions ADD COLUMN IF NOT EXISTS effect_kind text;
ALTER TABLE steering_actions ADD COLUMN IF NOT EXISTS effect_key text;
ALTER TABLE steering_actions ADD COLUMN IF NOT EXISTS delivery_status text NOT NULL DEFAULT 'pending';
ALTER TABLE steering_actions ADD COLUMN IF NOT EXISTS evidence_required boolean NOT NULL DEFAULT true;
ALTER TABLE steering_actions ADD COLUMN IF NOT EXISTS accepted_by uuid REFERENCES users (id) ON UPDATE CASCADE;
ALTER TABLE steering_actions ADD COLUMN IF NOT EXISTS accepted_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS steering_actions_effect_key ON steering_actions (effect_key) WHERE effect_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS steering_actions_open ON steering_actions (status, due_at);
-- One row per external effect of a decision: PMIS task per condition, the
-- baseline/CCB change, and the next-level handoff. effect_key is unique, so a
-- repeated decision event or a safe retry never creates a second task/baseline.
CREATE TABLE IF NOT EXISTS steering_effects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id uuid NOT NULL REFERENCES steering_decisions (id) ON DELETE CASCADE,
  submission_id uuid NOT NULL REFERENCES steering_submissions (id) ON DELETE CASCADE,
  action_id uuid REFERENCES steering_actions (id) ON DELETE CASCADE,
  effect_kind text NOT NULL,
  effect_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','failed','not_required')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text, next_retry_at timestamptz, escalated_at timestamptz,
  result jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS steering_effects_due ON steering_effects (status, next_retry_at);
CREATE TABLE IF NOT EXISTS steering_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  submission_id uuid REFERENCES steering_submissions (id) ON DELETE CASCADE,
  committee_id uuid REFERENCES steering_committees (id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users (id) ON UPDATE CASCADE,
  event text NOT NULL CHECK (event ~ '^[a-z][a-z0-9_]{1,63}$'),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key text,
  prev_hash text, event_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE steering_events ADD COLUMN IF NOT EXISTS seq bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE steering_events ADD COLUMN IF NOT EXISTS dedupe_key text;
ALTER TABLE steering_events ADD COLUMN IF NOT EXISTS prev_hash text;
ALTER TABLE steering_events ADD COLUMN IF NOT EXISTS event_hash text;
CREATE INDEX IF NOT EXISTS steering_events_submission ON steering_events (submission_id, seq);
CREATE UNIQUE INDEX IF NOT EXISTS steering_events_dedupe ON steering_events (dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS steering_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES steering_submissions (id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  kind text NOT NULL CHECK (kind IN ('opinion','recommendation','notification','info_request','info_reply')),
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
-- Delivery ledger for every steering notice: one row per event/recipient/
-- channel with a dedupe key, so a repeated tick never repeats a notice and a
-- channel failure stays visible instead of losing the decision.
CREATE TABLE IF NOT EXISTS steering_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid REFERENCES steering_submissions (id) ON DELETE CASCADE,
  event_kind text NOT NULL, user_id uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  role_key text, party_key text, channel text NOT NULL DEFAULT 'in_app',
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','queued','pending_external','failed')),
  dedupe_key text NOT NULL UNIQUE, link text, error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS steering_notifications_submission ON steering_notifications (submission_id, created_at);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['steering_committees','steering_committee_members','steering_committee_settings','steering_settings_history','steering_submissions','steering_evidence','steering_reviews','steering_votes','steering_decisions','steering_actions','steering_effects','steering_events','steering_acknowledgements','steering_responses','steering_notifications'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_read', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)', t || '_read', t);
    ELSE
      EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO pmis_definer USING (true)', t || '_read', t);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON %I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON %I FOR ALL TO %s USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t,
      (SELECT string_agg(quote_ident(r), ', ') FROM unnest(ARRAY['sham_app','pmis_app','sham_migrator','pmis_migrator','sham_reset_owner','pmis_reset_owner','sham_definer','pmis_definer','sham_identity_owner','pmis_identity_owner']) AS r JOIN pg_roles ON rolname = r));
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pmis_definer', t);
  END LOOP;
END $$;
-- Events are append-only and hash-chained: no update or delete, even through
-- the definer door; tampering with a detail breaks the chain on verify/export.
CREATE OR REPLACE FUNCTION steering_events_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'steering_events is append-only' USING ERRCODE = 'insufficient_privilege'; END $$;
DROP TRIGGER IF EXISTS steering_events_no_update ON steering_events;
CREATE TRIGGER steering_events_no_update BEFORE UPDATE OR DELETE ON steering_events
  FOR EACH ROW EXECUTE FUNCTION steering_events_append_only();
CREATE OR REPLACE FUNCTION steering_events_chain() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE chain text := coalesce(NEW.submission_id::text, NEW.committee_id::text, 'global');
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('steering_events:' || chain));
  IF NEW.seq IS NULL THEN NEW.seq := nextval(pg_get_serial_sequence('public.steering_events','seq')); END IF;
  NEW.created_at := coalesce(NEW.created_at, clock_timestamp());
  SELECT event_hash INTO NEW.prev_hash FROM public.steering_events
   WHERE coalesce(submission_id::text, committee_id::text, 'global') = chain
   ORDER BY seq DESC LIMIT 1;
  NEW.prev_hash := coalesce(NEW.prev_hash, repeat('0', 64));
  NEW.event_hash := encode(sha256(convert_to(
    NEW.prev_hash || '|' || coalesce(NEW.seq::text,'') || '|' || chain || '|' || NEW.event || '|' ||
    coalesce(NEW.actor_id::text,'') || '|' || NEW.detail::text || '|' || NEW.created_at::text, 'UTF8')), 'hex');
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS steering_events_chain_trg ON steering_events;
CREATE TRIGGER steering_events_chain_trg BEFORE INSERT ON steering_events
  FOR EACH ROW EXECUTE FUNCTION steering_events_chain();

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('steering.committee',
  '{"enabled":true,"quorum_pct":50,"quorum_min":2,"require_chair_for_quorum":true,"sponsor_votes":false,"secretary_votes":false,"require_pmo_review":true,"require_sponsor_review":false,"require_coi_declaration":true,"allow_delegation":true,"allow_alternate":true,"veto_enabled":true,"veto_roles":["chair"],"veto_delegable":false,"veto_requires_note":true,"veto_override_pct":null,"completeness":{"evidence_pinned":true,"deviation_summary":true,"risks":true,"options":true,"recommendation":true},"decision_due_days":14,"voting_deadline_days":7,"ack_deadline_days":3,"condition_due_days":30,"reminder_days_before":3,"escalate_after_days":3,"membership_warn_days":30,"sign_decision":true,"sign_minutes":true,"notify_members":true,"show_on_mobile":true,"meeting_mode":"async","assurance_level":1,"assurance_floor":0,"chair_weight":1,"tie_break":"none","vice_chair_can_decide":true,"prevent_self_approval":true,"coi_structural_block":true,"nonbinding_requires_quorum":false,"nonbinding_min_represented":1,"on_undecided":"re_present","max_voting_rounds":3,"require_evidence_acceptance":false,"baseline_effect_required":true,"effect_max_attempts":5,"effect_retry_minutes":60,"delegation":{"pmo_max_amount":null,"pmo_max_schedule_days":14,"currency":null,"kinds_always_committee":["gate_pmbok","gate_prince2"],"tolerance_pct":0},"channels":{"default":["in_app"]},"automation":{"auto_triage":true,"auto_notify":true,"auto_close_round":true,"auto_escalate":true,"auto_generate_tasks":true,"auto_follow_up":true,"auto_close_decision":true,"auto_escalate_exception":true,"auto_re_present":true,"auto_ack_escalation":true,"auto_effect_retry":true,"auto_baseline_effect":true},"connect_bridge":{"enabled":true,"allow_formal_meeting":true,"meeting_required":false,"default_provider":"none","meeting_duration_minutes":60,"invite_presenter":true,"invite_sponsor":true,"invite_observers":true,"invite_alternates_delegates":true,"minutes_as_evidence":true,"decision_alert_enabled":true,"external_alert_enabled":true,"alert_payload":"alert_link_only","alert_retry_days":7,"alert_channels":["webhook","email","chat","whatsapp","sms","telegram","custom"],"alert_events":["steering_decision","steering_decision_suspended"]},"version":0}'::jsonb,
  'Steering committee (migration 12340, item 11): global defaults; scoped overrides live in steering_committee_settings per party/portfolio/committee/project/decision kind/role.',
  now())
ON CONFLICT (key) DO NOTHING;
-- Backfill (act25): databases seeded before the veto/completeness keys keep
-- their row under ON CONFLICT DO NOTHING, so merge in only the missing keys
-- (top level and one level deep); every existing value wins unchanged.
UPDATE public.settings SET value =
  ('{"enabled":true,"quorum_pct":50,"quorum_min":2,"require_chair_for_quorum":true,"sponsor_votes":false,"secretary_votes":false,"require_pmo_review":true,"require_sponsor_review":false,"require_coi_declaration":true,"allow_delegation":true,"allow_alternate":true,"veto_enabled":true,"veto_roles":["chair"],"veto_delegable":false,"veto_requires_note":true,"veto_override_pct":null,"completeness":{"evidence_pinned":true,"deviation_summary":true,"risks":true,"options":true,"recommendation":true},"decision_due_days":14,"voting_deadline_days":7,"ack_deadline_days":3,"condition_due_days":30,"reminder_days_before":3,"escalate_after_days":3,"membership_warn_days":30,"sign_decision":true,"sign_minutes":true,"notify_members":true,"show_on_mobile":true,"meeting_mode":"async","assurance_level":1,"assurance_floor":0,"chair_weight":1,"tie_break":"none","vice_chair_can_decide":true,"prevent_self_approval":true,"coi_structural_block":true,"nonbinding_requires_quorum":false,"nonbinding_min_represented":1,"on_undecided":"re_present","max_voting_rounds":3,"require_evidence_acceptance":false,"baseline_effect_required":true,"effect_max_attempts":5,"effect_retry_minutes":60,"delegation":{"pmo_max_amount":null,"pmo_max_schedule_days":14,"currency":null,"kinds_always_committee":["gate_pmbok","gate_prince2"],"tolerance_pct":0},"channels":{"default":["in_app"]},"automation":{"auto_triage":true,"auto_notify":true,"auto_close_round":true,"auto_escalate":true,"auto_generate_tasks":true,"auto_follow_up":true,"auto_close_decision":true,"auto_escalate_exception":true,"auto_re_present":true,"auto_ack_escalation":true,"auto_effect_retry":true,"auto_baseline_effect":true},"connect_bridge":{"enabled":true,"allow_formal_meeting":true,"meeting_required":false,"default_provider":"none","meeting_duration_minutes":60,"invite_presenter":true,"invite_sponsor":true,"invite_observers":true,"invite_alternates_delegates":true,"minutes_as_evidence":true,"decision_alert_enabled":true,"external_alert_enabled":true,"alert_payload":"alert_link_only","alert_retry_days":7,"alert_channels":["webhook","email","chat","whatsapp","sms","telegram","custom"],"alert_events":["steering_decision","steering_decision_suspended"]},"version":0}'::jsonb || value)
  || jsonb_build_object(
    'completeness', '{"evidence_pinned":true,"deviation_summary":true,"risks":true,"options":true,"recommendation":true}'::jsonb
      || coalesce(value -> 'completeness', '{}'::jsonb),
    'automation', '{"auto_triage":true,"auto_notify":true,"auto_close_round":true,"auto_escalate":true,"auto_generate_tasks":true,"auto_follow_up":true,"auto_close_decision":true,"auto_escalate_exception":true,"auto_re_present":true,"auto_ack_escalation":true,"auto_effect_retry":true,"auto_baseline_effect":true}'::jsonb
      || coalesce(value -> 'automation', '{}'::jsonb),
    'delegation', '{"pmo_max_amount":null,"pmo_max_schedule_days":14,"currency":null,"kinds_always_committee":["gate_pmbok","gate_prince2"],"tolerance_pct":0}'::jsonb
      || coalesce(value -> 'delegation', '{}'::jsonb),
    'channels', '{"default":["in_app"]}'::jsonb || coalesce(value -> 'channels', '{}'::jsonb),
    'connect_bridge', '{"enabled":true,"allow_formal_meeting":true,"meeting_required":false,"default_provider":"none","meeting_duration_minutes":60,"invite_presenter":true,"invite_sponsor":true,"invite_observers":true,"invite_alternates_delegates":true,"minutes_as_evidence":true,"decision_alert_enabled":true,"external_alert_enabled":true,"alert_payload":"alert_link_only","alert_retry_days":7,"alert_channels":["webhook","email","chat","whatsapp","sms","telegram","custom"],"alert_events":["steering_decision","steering_decision_suspended"]}'::jsonb
      || coalesce(value -> 'connect_bridge', '{}'::jsonb))
WHERE key = 'steering.committee';
-- Scheduled server-side tick (JobsService hourly step); an admin can switch it
-- off in Logs > Job runs like every other loop.
DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence)
    VALUES ('steering_committee', 'Steering committee automation (deadlines, reminders, effect retry)', 'أتمتة اللجنة العليا (مهل وتذكير وإعادة إيصال الأثر)', 'hourly')
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

-- Settings merge: top-level keys replace; delegation/automation/channels merge
-- one level deep so a project can tighten one sub-key without restating all.
CREATE OR REPLACE FUNCTION steering_cfg_merge(p_base jsonb, p_over jsonb) RETURNS jsonb
  LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE out jsonb := coalesce(p_base, '{}'::jsonb); k text; v jsonb;
BEGIN
  IF p_over IS NULL OR jsonb_typeof(p_over) <> 'object' THEN RETURN out; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(p_over) LOOP
    IF k IN ('delegation','automation','channels','completeness','connect_bridge') AND jsonb_typeof(v) = 'object'
       AND jsonb_typeof(out -> k) = 'object' THEN
      out := jsonb_set(out, ARRAY[k], (out -> k) || v);
    ELSE
      out := jsonb_set(out, ARRAY[k], v);
    END IF;
  END LOOP;
  RETURN out;
END $$;

-- Resolved settings with a visible source per key. Scope order, weakest first:
-- global < party < portfolio < committee < project < decision kind < role.
-- An expired exception row never applies to a new file.
CREATE OR REPLACE FUNCTION steering_settings_resolve_full(p_committee uuid, p_project text, p_party text,
    p_kind text, p_portfolio uuid, p_role text, p_upto_layer text DEFAULT NULL) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE cfg jsonb; sources jsonb := '{}'::jsonb; r record; k text;
  layers text[] := ARRAY['global','party','portfolio','committee','project','kind','role'];
  upto int := coalesce(array_position(layers, p_upto_layer), 7);
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'steering.committee';
  cfg := coalesce(cfg, '{}'::jsonb);
  FOR k IN SELECT jsonb_object_keys(cfg) LOOP
    sources := jsonb_set(sources, ARRAY[k], jsonb_build_object('layer','global'));
  END LOOP;
  FOR r IN
    SELECT * FROM (
      SELECT s.*, 'party' AS layer, 2 AS ord FROM public.steering_committee_settings s
       WHERE p_party IS NOT NULL AND s.party_key = p_party AND s.committee_id IS NULL
         AND s.project_code IS NULL AND s.portfolio_id IS NULL AND s.decision_kind IS NULL AND s.role_key IS NULL
      UNION ALL
      SELECT s.*, 'portfolio', 3 FROM public.steering_committee_settings s
       WHERE p_portfolio IS NOT NULL AND s.portfolio_id = p_portfolio AND s.committee_id IS NULL
         AND s.project_code IS NULL AND s.party_key IS NULL AND s.decision_kind IS NULL AND s.role_key IS NULL
      UNION ALL
      SELECT s.*, 'committee', 4 FROM public.steering_committee_settings s
       WHERE s.committee_id = p_committee AND s.project_code IS NULL AND s.party_key IS NULL
         AND s.portfolio_id IS NULL AND s.decision_kind IS NULL AND s.role_key IS NULL
      UNION ALL
      SELECT s.*, 'project', 5 FROM public.steering_committee_settings s
       WHERE p_project IS NOT NULL AND s.project_code = p_project
         AND (s.committee_id = p_committee OR s.committee_id IS NULL)
         AND s.decision_kind IS NULL AND s.role_key IS NULL
      UNION ALL
      SELECT s.*, 'kind', 6 FROM public.steering_committee_settings s
       WHERE p_kind IS NOT NULL AND s.decision_kind = p_kind
         AND (s.committee_id = p_committee OR s.committee_id IS NULL) AND s.role_key IS NULL
      UNION ALL
      SELECT s.*, 'role', 7 FROM public.steering_committee_settings s
       WHERE p_role IS NOT NULL AND s.role_key = p_role
         AND (s.committee_id = p_committee OR s.committee_id IS NULL)
    ) x
    WHERE x.ord <= upto AND (x.expires_at IS NULL OR x.expires_at > now())
    ORDER BY x.ord, (x.committee_id IS NOT NULL)
  LOOP
    cfg := public.steering_cfg_merge(cfg, r.config);
    FOR k IN SELECT jsonb_object_keys(r.config) LOOP
      sources := jsonb_set(sources, ARRAY[k], jsonb_build_object(
        'layer', r.layer, 'row_id', r.id, 'updated_at', r.updated_at, 'updated_by', r.updated_by,
        'is_exception', r.is_exception, 'expires_at', r.expires_at));
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('values', cfg, 'sources', sources);
END $$;
CREATE OR REPLACE FUNCTION steering_settings_resolve(p_committee uuid, p_project text, p_party text, p_kind text) RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT public.steering_settings_resolve_full(p_committee, p_project, p_party, p_kind, NULL, NULL) -> 'values'
$$;
-- The frozen snapshot of a submission/round wins over live settings, so a later
-- settings change never rewrites a standing round or an old decision.
CREATE OR REPLACE FUNCTION steering_cfg_of(p_id uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE p_submission public.steering_submissions%ROWTYPE;
BEGIN
  SELECT * INTO p_submission FROM public.steering_submissions WHERE id = p_id;
  IF p_submission.round_settings_snapshot IS NOT NULL AND p_submission.round_settings_snapshot <> '{}'::jsonb
     AND p_submission.stage = 'committee' THEN
    RETURN p_submission.round_settings_snapshot;
  END IF;
  IF p_submission.settings_snapshot IS NOT NULL AND p_submission.settings_snapshot <> '{}'::jsonb THEN
    RETURN p_submission.settings_snapshot;
  END IF;
  RETURN (public.steering_settings_resolve_full(p_submission.committee_id, p_submission.project_code,
    p_submission.party_key, p_submission.kind, p_submission.portfolio_id, NULL) -> 'values');
END $$;

CREATE OR REPLACE FUNCTION steering_pack_sha(p_submission uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT encode(sha256(convert_to(coalesce(string_agg(kind || '|' || ref || '|' || version_label || '|' || sha256, E'\n' ORDER BY kind, ref, version_label, sha256), ''), 'UTF8')), 'hex')
  FROM public.steering_evidence WHERE submission_id = p_submission AND status = 'current'
$$;
CREATE OR REPLACE FUNCTION steering_member_users(p_committee uuid, p_roles text[]) RETURNS uuid[]
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT coalesce(array_agg(user_id), '{}'::uuid[]) FROM public.steering_committee_members
  WHERE committee_id = p_committee AND status = 'active' AND role = ANY (p_roles)
    AND term_start <= current_date AND (term_end IS NULL OR term_end >= current_date)
$$;
CREATE OR REPLACE FUNCTION steering_recipients(p_committee uuid, p_roles text[], p_extra uuid[] DEFAULT '{}') RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (
    SELECT DISTINCT ON (user_id) jsonb_build_object('user_id', user_id, 'role', role) AS x, user_id
    FROM (
      SELECT m.user_id, m.role FROM public.steering_committee_members m
       WHERE m.committee_id = p_committee AND m.status = 'active' AND m.role = ANY (p_roles)
         AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)
      UNION ALL SELECT u, 'presenter' FROM unnest(coalesce(p_extra, '{}'::uuid[])) u WHERE u IS NOT NULL
    ) t ORDER BY user_id) s
$$;
CREATE OR REPLACE FUNCTION steering_event(p_submission uuid, p_committee uuid, p_actor uuid,
    p_event text, p_detail jsonb, p_dedupe text DEFAULT NULL) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
BEGIN
  INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail, dedupe_key)
  VALUES (p_submission, p_committee, p_actor, p_event, coalesce(p_detail, '{}'::jsonb), p_dedupe)
  ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
END $$;
-- One notice path: channels per event x role from the frozen settings, a direct
-- file link, a delivery-ledger row per recipient/channel and a dedupe key, so a
-- repeated tick never repeats a notice. Mandatory decision events always keep
-- the in-app channel; external channels are recorded pending_external until the
-- central external unit delivers them (never silently dropped, never a decision).
CREATE OR REPLACE FUNCTION steering_notify_event(p_submission uuid, p_event text, p_recipients jsonb,
    p_title text, p_body text, p_cfg jsonb, p_dedupe_suffix text DEFAULT '') RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE rec jsonb; ch text; chans jsonb; link text; n int := 0; nid uuid; party text;
BEGIN
  IF NOT coalesce((p_cfg -> 'automation' ->> 'auto_notify')::boolean, true)
     AND p_event NOT IN ('decision_approved','decision_rejected','evidence_changed','decision_suspended') THEN
    RETURN 0;
  END IF;
  link := '/pmo/steering-committee' || CASE WHEN p_submission IS NULL THEN '' ELSE '?submission=' || p_submission::text END;
  SELECT party_key INTO party FROM public.steering_submissions WHERE id = p_submission;
  FOR rec IN SELECT * FROM jsonb_array_elements(coalesce(p_recipients, '[]'::jsonb)) LOOP
    chans := coalesce(p_cfg -> 'channels' -> p_event -> (rec ->> 'role'),
                      p_cfg -> 'channels' -> p_event -> 'default',
                      p_cfg -> 'channels' -> 'default', '["in_app"]'::jsonb);
    IF jsonb_typeof(chans) <> 'array' THEN chans := '["in_app"]'::jsonb; END IF;
    IF p_event IN ('decision_approved','decision_rejected','evidence_changed','decision_suspended')
       AND NOT (chans @> '["in_app"]'::jsonb) THEN
      chans := chans || '["in_app"]'::jsonb;
    END IF;
    FOR ch IN SELECT jsonb_array_elements_text(chans) LOOP
      INSERT INTO public.steering_notifications (submission_id, event_kind, user_id, role_key, party_key, channel, status, dedupe_key, link)
      VALUES (p_submission, p_event, (rec ->> 'user_id')::uuid, rec ->> 'role', party, ch,
              CASE WHEN ch = 'in_app' THEN 'sent' ELSE 'pending_external' END,
              p_event || ':' || coalesce(p_submission::text, 'none') || ':' || (rec ->> 'user_id') || ':' || ch || ':' || p_dedupe_suffix,
              link)
      ON CONFLICT (dedupe_key) DO NOTHING RETURNING id INTO nid;
      IF nid IS NOT NULL THEN
        n := n + 1;
        IF ch = 'in_app' THEN
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
          SELECT x.id, 'in_app', 'system', left(p_title, 200), left(p_body, 2000), link
          FROM public.users x WHERE x.id = (rec ->> 'user_id')::uuid
            AND x.status = 'active' AND x.deleted_at IS NULL;
        END IF;
      END IF;
      nid := NULL;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;
CREATE OR REPLACE FUNCTION steering_notify(p_users uuid[], p_title text, p_body text, p_link text) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
BEGIN
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT DISTINCT x.id, 'in_app', 'system', left(p_title, 200), left(p_body, 2000), p_link
  FROM public.users x WHERE x.id = ANY (p_users) AND x.status = 'active' AND x.deleted_at IS NULL;
END $$;

-- Authority limits, computed: steering delegation settings plus the central
-- approval-limits rows (approvals.limits, register steering_committee/kind,
-- PMO role, level 1) as a ceiling. A manual exceeds flag never decides.
CREATE OR REPLACE FUNCTION steering_delegation_calc(p_cfg jsonb, p_kind text, p_amount numeric,
    p_schedule_days numeric, p_claimed boolean) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE d jsonb := coalesce(p_cfg -> 'delegation', '{}'::jsonb);
  max_amount numeric := (d ->> 'pmo_max_amount')::numeric;
  max_days numeric := (d ->> 'pmo_max_schedule_days')::numeric;
  tol numeric := coalesce((d ->> 'tolerance_pct')::numeric, 0);
  central numeric; reasons text[] := '{}'; exceeds boolean := false;
BEGIN
  SELECT min((r ->> 'max_amount')::numeric) INTO central
  FROM public.settings s, jsonb_array_elements(coalesce(s.value -> 'rows', '[]'::jsonb)) r
  WHERE s.key = 'approvals.limits'
    AND r ->> 'register_key' IN ('steering_committee', p_kind)
    AND r ->> 'role' IN ('pmo', 'pmo_secretary')
    AND coalesce((r ->> 'level')::int, 1) = 1;
  IF central IS NOT NULL THEN max_amount := least(coalesce(max_amount, central), central); END IF;
  IF coalesce(d -> 'kinds_always_committee', '[]'::jsonb) @> to_jsonb(p_kind) THEN
    exceeds := true; reasons := reasons || ARRAY['kind_always_committee'];
  END IF;
  IF p_amount IS NOT NULL AND max_amount IS NOT NULL AND p_amount > max_amount * (1 + tol / 100) THEN
    exceeds := true; reasons := reasons || ARRAY['amount_over_pmo_limit'];
  END IF;
  IF p_schedule_days IS NOT NULL AND max_days IS NOT NULL AND p_schedule_days > max_days * (1 + tol / 100) THEN
    exceeds := true; reasons := reasons || ARRAY['schedule_over_pmo_limit'];
  END IF;
  RETURN jsonb_build_object(
    'exceeds_pmo_delegation', exceeds, 'reasons', to_jsonb(reasons),
    'amount', p_amount, 'pmo_max_amount', max_amount,
    'amount_over', CASE WHEN p_amount IS NOT NULL AND max_amount IS NOT NULL THEN greatest(p_amount - max_amount, 0) END,
    'schedule_delta_days', p_schedule_days, 'pmo_max_schedule_days', max_days,
    'schedule_over_days', CASE WHEN p_schedule_days IS NOT NULL AND max_days IS NOT NULL THEN greatest(p_schedule_days - max_days, 0) END,
    'central_approval_limit', central, 'claimed_by_presenter', coalesce(p_claimed, false),
    'basis', CASE WHEN exceeds THEN 'computed over PMO delegation: ' || array_to_string(reasons, ', ')
                  ELSE 'computed within PMO delegation' END);
END $$;

-- The one quorum tally, used by decide, tick, the vote trigger and the screen:
-- voting seats (chair/vice chair/member, sponsor/secretary when settings say),
-- represented seats, weighted approve/reject (chair weight), tie-break, and
-- no-response counted as neither approval nor abstention.
CREATE OR REPLACE FUNCTION steering_tally(p_submission uuid, p_cfg jsonb) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE s public.steering_submissions%ROWTYPE; seats int; represented int; needed int;
  n_app int; n_rej int; n_veto int; n_adv int; n_abs int; n_rec int; chair_rep boolean;
  w_app numeric; w_rej numeric; w_veto numeric; chair_choice text; supported text;
  veto_overridden boolean; veto_active boolean;
  weight numeric := greatest(coalesce((p_cfg ->> 'chair_weight')::numeric, 1), 1);
BEGIN
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission;
  SELECT count(*) INTO seats FROM public.steering_committee_members m
   WHERE m.committee_id = s.committee_id AND m.status = 'active'
     AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)
     AND (m.role IN ('chair','vice_chair','member')
       OR (m.role = 'sponsor' AND coalesce((p_cfg ->> 'sponsor_votes')::boolean, false))
       OR (m.role = 'pmo_secretary' AND coalesce((p_cfg ->> 'secretary_votes')::boolean, false))
       OR (coalesce((p_cfg ->> 'veto_enabled')::boolean, true)
           AND coalesce(p_cfg -> 'veto_roles', '["chair"]'::jsonb) @> to_jsonb(m.role)));
  SELECT count(*) FILTER (WHERE v.choice <> 'recuse'),
         count(*) FILTER (WHERE v.choice = 'approve'), count(*) FILTER (WHERE v.choice = 'reject'),
         count(*) FILTER (WHERE v.choice = 'veto'),
         count(*) FILTER (WHERE v.choice = 'advice'), count(*) FILTER (WHERE v.choice = 'abstain'),
         count(*) FILTER (WHERE v.choice = 'recuse'),
         coalesce(bool_or(v.choice <> 'recuse' AND EXISTS (SELECT 1 FROM public.steering_committee_members cm
           WHERE cm.committee_id = s.committee_id AND cm.user_id = v.seat_user_id AND cm.role = 'chair')), false),
         coalesce(sum(CASE WHEN v.choice = 'approve' THEN
           CASE WHEN EXISTS (SELECT 1 FROM public.steering_committee_members cm
             WHERE cm.committee_id = s.committee_id AND cm.user_id = v.seat_user_id AND cm.role = 'chair')
             THEN weight ELSE 1 END ELSE 0 END), 0),
         coalesce(sum(CASE WHEN v.choice = 'reject' THEN
           CASE WHEN EXISTS (SELECT 1 FROM public.steering_committee_members cm
             WHERE cm.committee_id = s.committee_id AND cm.user_id = v.seat_user_id AND cm.role = 'chair')
             THEN weight ELSE 1 END ELSE 0 END), 0),
         coalesce(sum(CASE WHEN v.choice = 'veto' THEN
           CASE WHEN EXISTS (SELECT 1 FROM public.steering_committee_members cm
             WHERE cm.committee_id = s.committee_id AND cm.user_id = v.seat_user_id AND cm.role = 'chair')
             THEN weight ELSE 1 END ELSE 0 END), 0),
         max(v.choice) FILTER (WHERE EXISTS (SELECT 1 FROM public.steering_committee_members cm
           WHERE cm.committee_id = s.committee_id AND cm.user_id = v.seat_user_id AND cm.role = 'chair'))
    INTO represented, n_app, n_rej, n_veto, n_adv, n_abs, n_rec, chair_rep, w_app, w_rej, w_veto, chair_choice
    FROM public.steering_votes v WHERE v.submission_id = p_submission;
  represented := coalesce(represented, 0); n_app := coalesce(n_app, 0); n_rej := coalesce(n_rej, 0);
  n_veto := coalesce(n_veto, 0); w_veto := coalesce(w_veto, 0);
  veto_overridden := n_veto > 0 AND (p_cfg ->> 'veto_override_pct') IS NOT NULL AND w_app > 0
    AND w_app * 100 >= (p_cfg ->> 'veto_override_pct')::numeric * (w_app + w_rej + w_veto);
  veto_active := n_veto > 0 AND NOT veto_overridden;
  needed := greatest(coalesce((p_cfg ->> 'quorum_min')::int, 2),
                     ceil(seats * coalesce((p_cfg ->> 'quorum_pct')::numeric, 50) / 100)::int);
  supported := CASE
    WHEN represented < needed OR (coalesce((p_cfg ->> 'require_chair_for_quorum')::boolean, true) AND NOT chair_rep) THEN NULL
    WHEN veto_active THEN 'rejected'
    WHEN w_app > w_rej AND n_app > 0 THEN 'approved'
    WHEN w_rej > w_app AND n_rej > 0 THEN 'rejected'
    WHEN w_app = w_rej AND n_app > 0 AND coalesce(p_cfg ->> 'tie_break', 'none') = 'chair'
         AND chair_choice = 'approve' THEN 'approved'
    WHEN w_app = w_rej AND n_rej > 0 AND coalesce(p_cfg ->> 'tie_break', 'none') = 'chair'
         AND chair_choice = 'reject' THEN 'rejected'
    WHEN coalesce(n_adv, 0) > 0 THEN 'advice'
    ELSE NULL END;
  RETURN jsonb_build_object('seats_total', seats, 'represented', represented, 'needed', needed,
    'approve', n_app, 'reject', n_rej, 'veto', n_veto,
    'veto_active', veto_active, 'veto_overridden', veto_overridden,
    'advice', coalesce(n_adv,0), 'abstain', coalesce(n_abs,0),
    'recused', coalesce(n_rec,0), 'no_response', greatest(seats - represented - coalesce(n_rec,0), 0),
    'chair_represented', chair_rep, 'chair_choice', chair_choice,
    'weighted_approve', w_app, 'weighted_reject', w_rej, 'weighted_veto', w_veto, 'chair_weight', weight,
    'quorum_met', represented >= needed AND (NOT coalesce((p_cfg ->> 'require_chair_for_quorum')::boolean, true) OR chair_rep),
    'supported_outcome', supported);
END $$;

CREATE OR REPLACE FUNCTION steering_can_see(p_submission public.steering_submissions, p_actor uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT p_actor IS NOT NULL AND (
    public.app_can('settings','edit')
    OR p_submission.presenter_id = p_actor OR p_submission.sponsor_id = p_actor
    OR EXISTS (SELECT 1 FROM public.steering_committee_members m
       WHERE m.committee_id = p_submission.committee_id AND m.user_id = p_actor AND m.status = 'active'
         AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)
         AND (p_submission.stage <> 'within_delegation' OR m.role IN ('pmo_secretary','presenter')))
    OR EXISTS (SELECT 1 FROM public.steering_actions a JOIN public.steering_decisions d ON d.id = a.decision_id
       WHERE d.submission_id = p_submission.id AND a.owner_id = p_actor))
$$;

-- The unified screen payload, filtered by membership/project: a non-member,
-- an expired member and (for within-delegation files) the committee itself
-- never receive the file. ?submission=<id> opens that exact file.
CREATE OR REPLACE FUNCTION steering_committee_json(p_submission uuid DEFAULT NULL) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'generated_at', now(), 'selected_submission_id', p_submission,
    -- DIRECT-ACT-27: live steering report, risk-escalation queue and decision
    -- follow-up register, computed from the same submissions/decisions/actions
    -- the actor may see (steering_can_see); no parallel register, no stored
    -- counters, and a selected submission never narrows the report.
    'report', jsonb_build_object(
      'submissions_total', (SELECT count(*) FROM public.steering_submissions s
        WHERE public.steering_can_see(s, a)),
      'by_stage', coalesce((SELECT jsonb_object_agg(stage, n) FROM (
          SELECT s.stage, count(*) AS n FROM public.steering_submissions s
           WHERE public.steering_can_see(s, a) GROUP BY s.stage) x), '{}'::jsonb),
      'by_kind', coalesce((SELECT jsonb_object_agg(kind, n) FROM (
          SELECT s.kind, count(*) AS n FROM public.steering_submissions s
           WHERE public.steering_can_see(s, a) GROUP BY s.kind) x), '{}'::jsonb),
      'decisions_total', (SELECT count(*) FROM public.steering_decisions d
        JOIN public.steering_submissions s ON s.id = d.submission_id
        WHERE public.steering_can_see(s, a)),
      'by_outcome', coalesce((SELECT jsonb_object_agg(outcome, n) FROM (
          SELECT d.outcome, count(*) AS n FROM public.steering_decisions d
          JOIN public.steering_submissions s ON s.id = d.submission_id
           WHERE public.steering_can_see(s, a) GROUP BY d.outcome) x), '{}'::jsonb),
      'actions_open', (SELECT count(*) FROM public.steering_actions ac
        JOIN public.steering_decisions d ON d.id = ac.decision_id
        JOIN public.steering_submissions s ON s.id = d.submission_id
        WHERE public.steering_can_see(s, a) AND ac.status = 'open'),
      'actions_overdue', (SELECT count(*) FROM public.steering_actions ac
        JOIN public.steering_decisions d ON d.id = ac.decision_id
        JOIN public.steering_submissions s ON s.id = d.submission_id
        WHERE public.steering_can_see(s, a)
          AND (ac.status = 'overdue' OR (ac.status = 'open' AND ac.due_at < now()))),
      'actions_escalated', (SELECT count(*) FROM public.steering_actions ac
        JOIN public.steering_decisions d ON d.id = ac.decision_id
        JOIN public.steering_submissions s ON s.id = d.submission_id
        WHERE public.steering_can_see(s, a)
          AND (ac.status = 'escalated' OR ac.escalation_level > 0)
          AND ac.status NOT IN ('done','closed')),
      'actions_closed', (SELECT count(*) FROM public.steering_actions ac
        JOIN public.steering_decisions d ON d.id = ac.decision_id
        JOIN public.steering_submissions s ON s.id = d.submission_id
        WHERE public.steering_can_see(s, a) AND ac.status IN ('done','closed')),
      'ack_overdue', (SELECT count(*) FROM public.steering_submissions s
        WHERE public.steering_can_see(s, a) AND s.ack_deadline IS NOT NULL
          AND s.ack_deadline < now() AND s.stage = 'decided'
          AND NOT EXISTS (SELECT 1 FROM public.steering_acknowledgements ak
                           WHERE ak.submission_id = s.id)),
      'risk_escalations', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'submission_id', s.id, 'title', s.title, 'kind', s.kind,
            'project_code', s.project_code, 'stage', s.stage,
            'escalated_level', s.escalated_level, 'escalated_at', s.escalated_at,
            'exceeds_pmo_delegation', s.exceeds_pmo_delegation,
            'risks_summary', s.risks_summary, 'due_at', s.due_at,
            'link', '/pmo/steering-committee?submission=' || s.id::text)
          ORDER BY s.escalated_level DESC, s.due_at NULLS LAST, s.created_at DESC)
        FROM public.steering_submissions s
        WHERE public.steering_can_see(s, a)
          AND s.stage NOT IN ('decided','withdrawn')
          AND (s.kind = 'risk' OR s.escalated_level > 0
               OR (s.exceeds_pmo_delegation AND btrim(s.risks_summary) <> ''))), '[]'::jsonb),
      'decision_follow_up', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'action_id', ac.id, 'kind', ac.kind, 'title', ac.title,
            'owner_id', ac.owner_id, 'due_at', ac.due_at, 'status', ac.status,
            'overdue', (ac.status = 'overdue' OR (ac.status = 'open' AND ac.due_at < now())),
            'escalation_level', ac.escalation_level,
            'decision_id', d.id, 'outcome', d.outcome, 'decision_status', d.status,
            'submission_id', s.id, 'submission_title', s.title,
            'project_code', s.project_code,
            'link', '/pmo/steering-committee?submission=' || s.id::text)
          ORDER BY ac.due_at, ac.created_at)
        FROM public.steering_actions ac
        JOIN public.steering_decisions d ON d.id = ac.decision_id
        JOIN public.steering_submissions s ON s.id = d.submission_id
        WHERE public.steering_can_see(s, a)
          AND ac.status IN ('open','overdue','escalated')), '[]'::jsonb)),
    -- DIRECT-ACT-27: live steering report, risk-escalation queue and decision
    -- follow-up register, computed from the same submissions/decisions/actions
    -- the actor may see (steering_can_see); no parallel register, no stored
    -- counters, and a selected submission never narrows the report.
    'report', jsonb_build_object(
      'submissions_total', (SELECT count(*) FROM public.steering_submissions s
        WHERE public.steering_can_see(s, a)),
      'by_stage', coalesce((SELECT jsonb_object_agg(stage, n) FROM (
          SELECT s.stage, count(*) AS n FROM public.steering_submissions s
           WHERE public.steering_can_see(s, a) GROUP BY s.stage) x), '{}'::jsonb),
      'by_kind', coalesce((SELECT jsonb_object_agg(kind, n) FROM (
          SELECT s.kind, count(*) AS n FROM public.steering_submissions s
           WHERE public.steering_can_see(s, a) GROUP BY s.kind) x), '{}'::jsonb),
      'decisions_total', (SELECT count(*) FROM public.steering_decisions d
        JOIN public.steering_submissions s ON s.id = d.submission_id
        WHERE public.steering_can_see(s, a)),
      'by_outcome', coalesce((SELECT jsonb_object_agg(outcome, n) FROM (
          SELECT d.outcome, count(*) AS n FROM public.steering_decisions d
          JOIN public.steering_submissions s ON s.id = d.submission_id
           WHERE public.steering_can_see(s, a) GROUP BY d.outcome) x), '{}'::jsonb),
      'actions_open', (SELECT count(*) FROM public.steering_actions ac
        JOIN public.steering_decisions d ON d.id = ac.decision_id
        JOIN public.steering_submissions s ON s.id = d.submission_id
        WHERE public.steering_can_see(s, a) AND ac.status = 'open'),
      'actions_overdue', (SELECT count(*) FROM public.steering_actions ac
        JOIN public.steering_decisions d ON d.id = ac.decision_id
        JOIN public.steering_submissions s ON s.id = d.submission_id
        WHERE public.steering_can_see(s, a)
          AND (ac.status = 'overdue' OR (ac.status = 'open' AND ac.due_at < now()))),
      'actions_escalated', (SELECT count(*) FROM public.steering_actions ac
        JOIN public.steering_decisions d ON d.id = ac.decision_id
        JOIN public.steering_submissions s ON s.id = d.submission_id
        WHERE public.steering_can_see(s, a)
          AND (ac.status = 'escalated' OR ac.escalation_level > 0)
          AND ac.status NOT IN ('done','closed')),
      'actions_closed', (SELECT count(*) FROM public.steering_actions ac
        JOIN public.steering_decisions d ON d.id = ac.decision_id
        JOIN public.steering_submissions s ON s.id = d.submission_id
        WHERE public.steering_can_see(s, a) AND ac.status IN ('done','closed')),
      'ack_overdue', (SELECT count(*) FROM public.steering_submissions s
        WHERE public.steering_can_see(s, a) AND s.ack_deadline IS NOT NULL
          AND s.ack_deadline < now() AND s.stage = 'decided'
          AND NOT EXISTS (SELECT 1 FROM public.steering_acknowledgements ak
                           WHERE ak.submission_id = s.id)),
      'risk_escalations', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'submission_id', s.id, 'title', s.title, 'kind', s.kind,
            'project_code', s.project_code, 'stage', s.stage,
            'escalated_level', s.escalated_level, 'escalated_at', s.escalated_at,
            'exceeds_pmo_delegation', s.exceeds_pmo_delegation,
            'risks_summary', s.risks_summary, 'due_at', s.due_at,
            'link', '/pmo/steering-committee?submission=' || s.id::text)
          ORDER BY s.escalated_level DESC, s.due_at NULLS LAST, s.created_at DESC)
        FROM public.steering_submissions s
        WHERE public.steering_can_see(s, a)
          AND s.stage NOT IN ('decided','withdrawn')
          AND (s.kind = 'risk' OR s.escalated_level > 0
               OR (s.exceeds_pmo_delegation AND btrim(s.risks_summary) <> ''))), '[]'::jsonb),
      'decision_follow_up', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'action_id', ac.id, 'kind', ac.kind, 'title', ac.title,
            'owner_id', ac.owner_id, 'due_at', ac.due_at, 'status', ac.status,
            'overdue', (ac.status = 'overdue' OR (ac.status = 'open' AND ac.due_at < now())),
            'escalation_level', ac.escalation_level,
            'decision_id', d.id, 'outcome', d.outcome, 'decision_status', d.status,
            'submission_id', s.id, 'submission_title', s.title,
            'project_code', s.project_code,
            'link', '/pmo/steering-committee?submission=' || s.id::text)
          ORDER BY ac.due_at, ac.created_at)
        FROM public.steering_actions ac
        JOIN public.steering_decisions d ON d.id = ac.decision_id
        JOIN public.steering_submissions s ON s.id = d.submission_id
        WHERE public.steering_can_see(s, a)
          AND ac.status IN ('open','overdue','escalated')), '[]'::jsonb)),
    'settings', (public.steering_settings_resolve_full(NULL, NULL, NULL, NULL, NULL, NULL) -> 'values'),
    'settings_sources', (public.steering_settings_resolve_full(NULL, NULL, NULL, NULL, NULL, NULL) -> 'sources'),
    'committees', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', c.id, 'code', c.code, 'name_en', c.name_en, 'name_ar', c.name_ar,
        'scope_kind', c.scope_kind, 'project_code', c.project_code, 'party_key', c.party_key,
        'portfolio_id', c.portfolio_id, 'enabled', c.enabled,
        'members', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'user_id', m.user_id, 'display_name', u.display_name, 'role', m.role, 'status', m.status,
            'term_start', m.term_start, 'term_end', m.term_end,
            'expired', (m.term_end IS NOT NULL AND m.term_end < current_date),
            'alternate_user_id', m.alternate_user_id, 'alternate_max_amount', m.alternate_max_amount,
            'delegate_user_id', m.delegate_user_id, 'delegate_from', m.delegate_from, 'delegate_to', m.delegate_to,
            'delegate_max_amount', m.delegate_max_amount, 'delegate_kinds', m.delegate_kinds,
            'delegation_revoked_at', m.delegation_revoked_at,
            'coi_declared_at', m.coi_declared_at) ORDER BY m.role, u.display_name)
          FROM public.steering_committee_members m JOIN public.users u ON u.id = m.user_id
          WHERE m.committee_id = c.id), '[]'::jsonb),
        'settings', (public.steering_settings_resolve_full(c.id, c.project_code, c.party_key, NULL, c.portfolio_id, NULL) -> 'values'),
        'settings_sources', (public.steering_settings_resolve_full(c.id, c.project_code, c.party_key, NULL, c.portfolio_id, NULL) -> 'sources'))
        ORDER BY c.code) FROM public.steering_committees c
        WHERE public.app_can('settings','edit')
           OR EXISTS (SELECT 1 FROM public.steering_committee_members m
              WHERE m.committee_id = c.id AND m.user_id = a AND m.status = 'active'
                AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date))), '[]'::jsonb),
    'submissions', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', s.id, 'committee_id', s.committee_id, 'project_code', s.project_code, 'party_key', s.party_key,
        'portfolio_id', s.portfolio_id, 'project_id', s.project_id, 'site_id', s.site_id,
        'kind', s.kind, 'title', s.title, 'summary', s.summary, 'presenter_id', s.presenter_id,
        'raised_by_level', s.raised_by_level, 'deviation_summary', s.deviation_summary,
        'risks_summary', s.risks_summary, 'options_summary', s.options_summary,
        'recommendation', s.recommendation, 'exceeds_pmo_delegation', s.exceeds_pmo_delegation,
        'delegation_basis', s.delegation_basis, 'delegation_calc', s.delegation_calc,
        'amount', s.amount, 'currency', s.currency, 'schedule_delta_days', s.schedule_delta_days,
        'quorum_policy_id', s.quorum_policy_id, 'deficiencies', s.deficiencies,
        'baseline_ref', s.baseline_ref, 'previous_baseline_ref', s.previous_baseline_ref,
        'change_request_ref', s.change_request_ref, 'baseline_version_id', s.baseline_version_id,
        'new_baseline_version_id', s.new_baseline_version_id, 'board_id', s.board_id,
        'milestone_code', s.milestone_code, 'proposed_baseline_date', s.proposed_baseline_date,
        'previous_baseline_date', s.previous_baseline_date,
        'parent_submission_id', s.parent_submission_id,
        'gate_ref', s.gate_ref, 'voting_deadline', s.voting_deadline, 'voting_round', s.voting_round,
        'stage', s.stage, 'effect_status', s.effect_status, 'meeting_id', s.meeting_id,
        'meeting_mode', s.meeting_mode, 'ack_deadline', s.ack_deadline,
        'escalated_level', s.escalated_level, 'settings_snapshot', s.settings_snapshot,
        'settings_sources', s.settings_sources)
        || jsonb_build_object(
        'tally', public.steering_tally(s.id, public.steering_cfg_of(s.id)),
        'responses', coalesce((SELECT jsonb_agg(jsonb_build_object('actor_id', rp.actor_id, 'kind', rp.kind,
            'note', rp.note, 'gate_ref', rp.gate_ref, 'created_at', rp.created_at) ORDER BY rp.created_at)
          FROM public.steering_responses rp WHERE rp.submission_id = s.id), '[]'::jsonb),
        'acknowledgements', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', ak.user_id, 'level', ak.level,
            'decision_id', ak.decision_id, 'created_at', ak.created_at) ORDER BY ak.created_at)
          FROM public.steering_acknowledgements ak WHERE ak.submission_id = s.id), '[]'::jsonb),
        'connect_bridge', jsonb_build_object(
          'vote_without_meeting', true, 'meeting_required', false,
          'minutes_is_evidence_only', true, 'alert_payload', 'alert_link_only',
          'meeting', (SELECT jsonb_build_object(
              'link_id', l.id, 'meeting_id', l.meeting_id, 'round', l.voting_round,
              'link_status', l.status, 'pack_sha256_at_link', l.pack_sha256,
              'pack_still_current', (l.pack_sha256 = public.steering_pack_sha(s.id)),
              'title', cm.title, 'starts_at', cm.starts_at, 'ends_at', cm.ends_at,
              'provider', cm.provider, 'location', cm.location, 'status', cm.status,
              'join_url', CASE WHEN public.steering_bridge_entitled(s.id, public.app_actor())
                                OR cm.created_by = public.app_actor() THEN cm.join_url END,
              'participants', (SELECT count(*) FROM public.connect_meeting_participants mp
                                WHERE mp.meeting_id = cm.id),
              'minutes_sha256', l.minutes_sha256, 'minutes_captured_at', l.minutes_captured_at,
              'link', '/connect/meetings/' || cm.id::text)
            FROM public.steering_meeting_links l
            JOIN public.connect_meetings cm ON cm.id = l.meeting_id
            WHERE l.submission_id = s.id AND l.status IN ('linked','completed')
            ORDER BY l.voting_round DESC, l.created_at DESC LIMIT 1),
          'decision_alerts', coalesce((SELECT jsonb_agg(jsonb_build_object(
              'decision_id', al.decision_id, 'event_kind', al.event_kind, 'dedupe_key', al.dedupe_key, 'outcome', al.outcome,
              'status', al.status, 'attempts', al.attempts, 'last_error', al.last_error,
              'link', al.link, 'emitted_at', al.emitted_at,
              'deliveries', (SELECT count(*) FROM public.steering_connect_alert_deliveries ad
                              WHERE ad.alert_id = al.id))
              ORDER BY al.created_at)
            FROM public.steering_connect_alerts al WHERE al.submission_id = s.id), '[]'::jsonb)),
        'effects', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ef.id, 'decision_id', ef.decision_id,
            'action_id', ef.action_id, 'effect_kind', ef.effect_kind, 'effect_key', ef.effect_key,
            'status', ef.status, 'attempts', ef.attempts, 'last_error', ef.last_error,
            'next_retry_at', ef.next_retry_at, 'escalated_at', ef.escalated_at, 'result', ef.result)
            ORDER BY ef.created_at) FROM public.steering_effects ef WHERE ef.submission_id = s.id), '[]'::jsonb),
        'notifications', coalesce((SELECT jsonb_agg(jsonb_build_object('event_kind', nt.event_kind,
            'user_id', nt.user_id, 'role_key', nt.role_key, 'channel', nt.channel, 'status', nt.status,
            'link', nt.link, 'created_at', nt.created_at) ORDER BY nt.created_at)
          FROM public.steering_notifications nt WHERE nt.submission_id = s.id), '[]'::jsonb),
        'sponsor_id', s.sponsor_id, 'due_at', s.due_at, 'version', s.version,
        'created_at', s.created_at, 'evidence_pack_sha256', public.steering_pack_sha(s.id),
        'evidence', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'ref', e.ref,
            'ref_kind', e.ref_kind, 'version_label', e.version_label, 'sha256', e.sha256,
            'sha_computed', e.sha_computed, 'title', e.title, 'status', e.status)
            ORDER BY e.kind, e.ref) FROM public.steering_evidence e WHERE e.submission_id = s.id), '[]'::jsonb),
        'reviews', coalesce((SELECT jsonb_agg(jsonb_build_object('level', r.level, 'reviewer_id', r.reviewer_id,
            'outcome', r.outcome, 'note', r.note, 'created_at', r.created_at) ORDER BY r.created_at)
          FROM public.steering_reviews r WHERE r.submission_id = s.id), '[]'::jsonb),
        'votes', coalesce((SELECT jsonb_agg(jsonb_build_object('seat_user_id', v.seat_user_id, 'voter_id', v.voter_id,
            'via', v.via, 'choice', v.choice, 'coi_declared', v.coi_declared, 'note', v.note,
            'voting_round', v.voting_round) ORDER BY v.created_at)
          FROM public.steering_votes v WHERE v.submission_id = s.id), '[]'::jsonb),
        'decisions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'outcome', d.outcome,
            'rationale', d.rationale, 'binding', d.binding, 'returned_to_id', d.returned_to_id,
            'assurance_level', d.assurance_level, 'trust_event', d.trust_event,
            'evidence_pack_sha256', d.evidence_pack_sha256, 'decision_sha256', d.decision_sha256,
            'signed_by', d.signed_by, 'signed_at', d.signed_at, 'decided_by_role', d.decided_by_role,
            'signature_label', CASE WHEN coalesce((d.trust_event ->> 'esign_verify_valid')::boolean, false)
              AND d.trust_event ->> 'evidence_pack_sha256' = d.evidence_pack_sha256
              THEN 'digitally_signed' ELSE 'internal_seal' END,
            'minutes_sha256', d.minutes_sha256, 'minutes_signed_by', d.minutes_signed_by,
            'minutes_signed_at', d.minutes_signed_at, 'status', d.status, 'created_at', d.created_at,
            'effect_status', d.effect_status, 'ack_deadline', d.ack_deadline,
            'pack_still_valid', (d.evidence_pack_sha256 = public.steering_pack_sha(s.id)),
            'actions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ac.id, 'kind', ac.kind, 'title', ac.title,
                'owner_id', ac.owner_id, 'due_at', ac.due_at, 'status', ac.status,
                'escalation_level', ac.escalation_level, 'evidence_note', ac.evidence_note,
                'evidence_required', ac.evidence_required, 'delivery_status', ac.delivery_status,
                'effect_kind', ac.effect_kind, 'effect_key', ac.effect_key, 'pmis_task_id', ac.pmis_task_id,
                'evidence_pack_sha256', ac.evidence_pack_sha256, 'pmis_task_ref', ac.pmis_task_ref,
                'closed_by', ac.closed_by, 'closed_at', ac.closed_at,
                'accepted_by', ac.accepted_by, 'accepted_at', ac.accepted_at) ORDER BY ac.due_at)
              FROM public.steering_actions ac WHERE ac.decision_id = d.id), '[]'::jsonb))
            ORDER BY d.created_at DESC) FROM public.steering_decisions d WHERE d.submission_id = s.id), '[]'::jsonb),
        'levels', jsonb_build_array(
          jsonb_build_object('level','presenter','actor_id',s.presenter_id,'state',
            CASE WHEN s.stage='returned' THEN 'returned_to_presenter'
                 WHEN s.stage='within_delegation' THEN 'within_pmo_delegation' ELSE 'raised' END),
          jsonb_build_object('level','pmo','state',
            CASE WHEN s.stage='pmo_review' THEN 'in_review'
                 WHEN s.stage='within_delegation' THEN 'decides_within_delegation'
                 WHEN EXISTS (SELECT 1 FROM public.steering_reviews r WHERE r.submission_id=s.id AND r.level='pmo' AND r.outcome='pass') THEN 'passed'
                 WHEN EXISTS (SELECT 1 FROM public.steering_reviews r WHERE r.submission_id=s.id AND r.level='pmo') THEN 'returned'
                 ELSE 'pending' END),
          jsonb_build_object('level','sponsor','state',
            CASE WHEN s.stage='sponsor_review' THEN 'in_review'
                 WHEN EXISTS (SELECT 1 FROM public.steering_reviews r WHERE r.submission_id=s.id AND r.level='sponsor' AND r.outcome='pass') THEN 'passed'
                 WHEN EXISTS (SELECT 1 FROM public.steering_reviews r WHERE r.submission_id=s.id AND r.level='sponsor') THEN 'returned'
                 ELSE 'pending' END),
          jsonb_build_object('level','steering_committee','state',
            CASE WHEN s.stage='committee' THEN 'voting' WHEN s.stage='decided' THEN 'decided'
                 WHEN s.stage='undecided' THEN 'undecided' ELSE 'pending' END)),
        -- The approval stamp exists for an approval on the exact pack only;
        -- advice/returned/rejected carry a decision stamp, never an approval.
        'approval_stamp', (SELECT CASE WHEN d.id IS NULL OR d.outcome NOT IN ('approved','approved_with_conditions')
              OR d.status NOT IN ('active','closed')
              OR d.evidence_pack_sha256 <> public.steering_pack_sha(s.id) THEN NULL
            ELSE jsonb_build_object(
            'approved_by', 'steering_committee', 'label', 'approved by the steering committee',
            'outcome', d.outcome, 'binding', d.binding,
            'decision_sha256', d.decision_sha256, 'evidence_pack_sha256', d.evidence_pack_sha256,
            'signed_by', d.signed_by, 'signed_at', d.signed_at, 'status', d.status,
            'pack_still_valid', true) END
          FROM public.steering_decisions d WHERE d.submission_id = s.id
          ORDER BY d.created_at DESC LIMIT 1),
        'events', coalesce((SELECT jsonb_agg(jsonb_build_object('seq', ev.seq, 'event', ev.event,
            'actor_id', ev.actor_id, 'detail', ev.detail, 'event_hash', ev.event_hash,
            'prev_hash', ev.prev_hash, 'created_at', ev.created_at) ORDER BY ev.seq)
          FROM public.steering_events ev WHERE ev.submission_id = s.id), '[]'::jsonb))
        ORDER BY s.created_at DESC) FROM public.steering_submissions s
        WHERE public.steering_can_see(s, a)
          AND (p_submission IS NULL OR s.id = p_submission)), '[]'::jsonb));
END $$;

-- Create/update a committee and its members (settings edit + reason + audit).
CREATE OR REPLACE FUNCTION steering_committee_save(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); cid uuid; m jsonb; chairs int;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings','edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.steering_committees (code, name_en, name_ar, scope_kind, project_code, party_key, portfolio_id, enabled, created_by)
  VALUES (p_body->>'code', p_body->>'name_en', p_body->>'name_ar',
          coalesce(p_body->>'scope_kind','global'), p_body->>'project_code', p_body->>'party_key',
          (p_body->>'portfolio_id')::uuid,
          coalesce((p_body->>'enabled')::boolean, true), a)
  ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar,
    scope_kind = EXCLUDED.scope_kind, project_code = EXCLUDED.project_code, party_key = EXCLUDED.party_key,
    portfolio_id = EXCLUDED.portfolio_id,
    enabled = EXCLUDED.enabled, updated_at = now()
  RETURNING id INTO cid;
  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(p_body->'members','[]'::jsonb)) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = (m->>'user_id')::uuid AND status = 'active' AND deleted_at IS NULL) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','member user is not an active registered user'));
    END IF;
    INSERT INTO public.steering_committee_members (committee_id, user_id, role, status, term_start, term_end,
      alternate_user_id, alternate_max_amount, delegate_user_id, delegate_from, delegate_to,
      delegate_max_amount, delegate_kinds, delegation_revoked_at, coi_declared_at, coi_note)
    VALUES (cid, (m->>'user_id')::uuid, m->>'role', coalesce(m->>'status','active'),
      coalesce((m->>'term_start')::date, current_date), (m->>'term_end')::date,
      (m->>'alternate_user_id')::uuid, (m->>'alternate_max_amount')::numeric,
      (m->>'delegate_user_id')::uuid, (m->>'delegate_from')::date, (m->>'delegate_to')::date,
      (m->>'delegate_max_amount')::numeric, coalesce(m->'delegate_kinds','[]'::jsonb),
      (m->>'delegation_revoked_at')::timestamptz,
      (m->>'coi_declared_at')::timestamptz, m->>'coi_note')
    ON CONFLICT (committee_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = EXCLUDED.status,
      term_start = EXCLUDED.term_start, term_end = EXCLUDED.term_end,
      alternate_user_id = EXCLUDED.alternate_user_id, alternate_max_amount = EXCLUDED.alternate_max_amount,
      delegate_user_id = EXCLUDED.delegate_user_id, delegate_from = EXCLUDED.delegate_from,
      delegate_to = EXCLUDED.delegate_to, delegate_max_amount = EXCLUDED.delegate_max_amount,
      delegate_kinds = EXCLUDED.delegate_kinds, delegation_revoked_at = EXCLUDED.delegation_revoked_at,
      coi_declared_at = EXCLUDED.coi_declared_at, coi_note = EXCLUDED.coi_note, updated_at = now();
  END LOOP;
  SELECT count(*) INTO chairs FROM public.steering_committee_members
    WHERE committee_id = cid AND role = 'chair' AND status = 'active';
  IF chairs < 1 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','a committee needs an active chair')); END IF;
  PERFORM public.steering_event(NULL, cid, a, 'committee_saved', jsonb_build_object('code', p_body->>'code'));
  PERFORM public.log_audit_write('steering_committee_save','steering_committee',cid::text,'{}'::jsonb,p_body,btrim(p_reason));
  RETURN public.steering_committee_json();
END $$;

-- Scoped settings override. Lower scopes tighten only: loosening a governance
-- key needs a time-boxed exception with a second approver; the assurance floor
-- and the invariants (silence is not approval, minutes are not a decision,
-- advice never activates) are not settings at all and cannot be switched off.
CREATE OR REPLACE FUNCTION steering_settings_save(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); cfg jsonb := coalesce(p_body->'config','{}'::jsonb);
  layer text; parent jsonb; k text; sub text; loosened text[] := '{}'; sid uuid; before_cfg jsonb;
  higher_tighter text[] := ARRAY['quorum_pct','quorum_min','assurance_level','assurance_floor','chair_weight','nonbinding_min_represented'];
  lower_tighter text[] := ARRAY['decision_due_days','voting_deadline_days','ack_deadline_days','condition_due_days','escalate_after_days','membership_warn_days','max_voting_rounds'];
  true_tighter text[] := ARRAY['require_chair_for_quorum','require_pmo_review','require_sponsor_review','require_coi_declaration','sign_decision','sign_minutes','prevent_self_approval','coi_structural_block','nonbinding_requires_quorum','baseline_effect_required','require_evidence_acceptance','veto_enabled','veto_requires_note'];
  false_tighter text[] := ARRAY['allow_delegation','allow_alternate','sponsor_votes','secretary_votes','veto_delegable'];
BEGIN
  IF a IS NULL OR NOT public.app_can('settings','edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  layer := CASE WHEN p_body->>'role_key' IS NOT NULL THEN 'role'
                WHEN p_body->>'decision_kind' IS NOT NULL THEN 'kind'
                WHEN p_body->>'project_code' IS NOT NULL THEN 'project'
                WHEN p_body->>'committee_id' IS NOT NULL THEN 'committee'
                WHEN p_body->>'portfolio_id' IS NOT NULL THEN 'portfolio'
                WHEN p_body->>'party_key' IS NOT NULL THEN 'party' ELSE 'committee' END;
  parent := (public.steering_settings_resolve_full((p_body->>'committee_id')::uuid, p_body->>'project_code',
    p_body->>'party_key', p_body->>'decision_kind', (p_body->>'portfolio_id')::uuid, p_body->>'role_key',
    (ARRAY['global','party','portfolio','committee','project','kind','role'])[
      greatest(array_position(ARRAY['global','party','portfolio','committee','project','kind','role'], layer) - 1, 1)]) -> 'values');
  FOR k IN SELECT jsonb_object_keys(cfg) LOOP
    IF k = ANY (higher_tighter) AND (cfg->>k)::numeric < coalesce((parent->>k)::numeric, 0) THEN loosened := loosened || k; END IF;
    IF k = ANY (lower_tighter) AND (cfg->>k)::numeric > coalesce((parent->>k)::numeric, 999999) THEN loosened := loosened || k; END IF;
    IF k = ANY (true_tighter) AND coalesce((parent->>k)::boolean, k IN ('veto_enabled','veto_requires_note')) AND NOT coalesce((cfg->>k)::boolean, true) THEN loosened := loosened || k; END IF;
    IF k = ANY (false_tighter) AND NOT coalesce((parent->>k)::boolean, true) AND coalesce((cfg->>k)::boolean, false) THEN loosened := loosened || k; END IF;
    IF k = 'veto_override_pct' AND cfg->'veto_override_pct' IS NOT NULL
       AND jsonb_typeof(cfg->'veto_override_pct') <> 'null'
       AND ((parent->>'veto_override_pct') IS NULL
            OR (cfg->>'veto_override_pct')::numeric < (parent->>'veto_override_pct')::numeric)
      THEN loosened := loosened || ARRAY['veto_override_pct']; END IF;
    IF k = 'veto_roles' AND EXISTS (
        SELECT 1 FROM jsonb_array_elements_text(coalesce(parent->'veto_roles', '["chair"]'::jsonb)) pr
         WHERE NOT (cfg->'veto_roles' @> to_jsonb(pr)))
      THEN loosened := loosened || ARRAY['veto_roles']; END IF;
    IF k = 'completeness' AND jsonb_typeof(cfg -> 'completeness') = 'object' THEN
      FOR sub IN SELECT jsonb_object_keys(cfg -> 'completeness') LOOP
        IF coalesce((parent -> 'completeness' ->> sub)::boolean, true)
           AND NOT coalesce((cfg -> 'completeness' ->> sub)::boolean, true)
          THEN loosened := loosened || ARRAY['completeness.' || sub]; END IF;
      END LOOP;
    END IF;
    IF k = 'delegation' THEN
      IF (cfg->'delegation'->>'pmo_max_amount') IS NOT NULL AND (parent->'delegation'->>'pmo_max_amount') IS NOT NULL
         AND (cfg->'delegation'->>'pmo_max_amount')::numeric > (parent->'delegation'->>'pmo_max_amount')::numeric
        THEN loosened := loosened || ARRAY['delegation.pmo_max_amount']; END IF;
      IF (cfg->'delegation'->>'pmo_max_schedule_days') IS NOT NULL AND (parent->'delegation'->>'pmo_max_schedule_days') IS NOT NULL
         AND (cfg->'delegation'->>'pmo_max_schedule_days')::numeric > (parent->'delegation'->>'pmo_max_schedule_days')::numeric
        THEN loosened := loosened || ARRAY['delegation.pmo_max_schedule_days']; END IF;
    END IF;
  END LOOP;
  IF coalesce((cfg->>'assurance_level')::int, 99) < coalesce((parent->>'assurance_floor')::int, 0) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','assurance_below_floor',
      'floor', parent->'assurance_floor'));
  END IF;
  IF array_length(loosened, 1) IS NOT NULL THEN
    IF NOT coalesce((p_body->>'is_exception')::boolean, false)
       OR (p_body->>'expires_at') IS NULL OR (p_body->>'expires_at')::timestamptz <= now()
       OR (p_body->>'exception_approved_by') IS NULL
       OR (p_body->>'exception_approved_by')::uuid = a THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail','settings_loosening_requires_exception','loosened', to_jsonb(loosened)));
    END IF;
  END IF;
  SELECT config INTO before_cfg FROM public.steering_committee_settings
   WHERE committee_id IS NOT DISTINCT FROM (p_body->>'committee_id')::uuid
     AND project_code IS NOT DISTINCT FROM p_body->>'project_code'
     AND party_key IS NOT DISTINCT FROM p_body->>'party_key'
     AND portfolio_id IS NOT DISTINCT FROM (p_body->>'portfolio_id')::uuid
     AND decision_kind IS NOT DISTINCT FROM p_body->>'decision_kind'
     AND role_key IS NOT DISTINCT FROM p_body->>'role_key';
  INSERT INTO public.steering_committee_settings (committee_id, project_code, party_key, portfolio_id,
      decision_kind, role_key, config, is_exception, expires_at, exception_approved_by, version, updated_by)
  VALUES ((p_body->>'committee_id')::uuid, p_body->>'project_code', p_body->>'party_key',
          (p_body->>'portfolio_id')::uuid, p_body->>'decision_kind', p_body->>'role_key', cfg,
          coalesce((p_body->>'is_exception')::boolean, false), (p_body->>'expires_at')::timestamptz,
          (p_body->>'exception_approved_by')::uuid, 1, a)
  ON CONFLICT (committee_id, project_code, party_key, portfolio_id, decision_kind, role_key)
  DO UPDATE SET config = EXCLUDED.config, is_exception = EXCLUDED.is_exception,
    expires_at = EXCLUDED.expires_at, exception_approved_by = EXCLUDED.exception_approved_by,
    version = public.steering_committee_settings.version + 1, updated_by = a, updated_at = now()
  RETURNING id INTO sid;
  INSERT INTO public.steering_settings_history (settings_id, committee_id, scope, before_config, after_config,
      is_exception, expires_at, actor_id, approved_by, reason)
  VALUES (sid, (p_body->>'committee_id')::uuid,
    jsonb_build_object('layer', layer, 'project_code', p_body->>'project_code', 'party_key', p_body->>'party_key',
      'portfolio_id', p_body->>'portfolio_id', 'decision_kind', p_body->>'decision_kind', 'role_key', p_body->>'role_key'),
    before_cfg, cfg, coalesce((p_body->>'is_exception')::boolean, false),
    (p_body->>'expires_at')::timestamptz, a, (p_body->>'exception_approved_by')::uuid, btrim(p_reason));
  PERFORM public.steering_event(NULL, (p_body->>'committee_id')::uuid, a, 'settings_saved',
    jsonb_build_object('layer', layer, 'loosened', to_jsonb(loosened),
      'is_exception', coalesce((p_body->>'is_exception')::boolean, false), 'expires_at', p_body->>'expires_at'));
  PERFORM public.log_audit_write('steering_settings_save','setting','steering.committee','{}'::jsonb,p_body,btrim(p_reason));
  RETURN public.steering_committee_json();
END $$;

-- Open a voting round: frozen round settings, a deadline from settings (never
-- an open-ended presenter choice), voters notified with the direct file link.
CREATE OR REPLACE FUNCTION steering_open_round(p_submission uuid, p_actor uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE s public.steering_submissions%ROWTYPE; resolved jsonb; cfg jsonb;
BEGIN
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission FOR UPDATE;
  resolved := public.steering_settings_resolve_full(s.committee_id, s.project_code, s.party_key,
    s.kind, s.portfolio_id, NULL);
  cfg := resolved -> 'values';
  UPDATE public.steering_submissions SET stage = 'committee',
    round_settings_snapshot = cfg, settings_sources = resolved -> 'sources',
    voting_deadline = now() + make_interval(days => coalesce((cfg->>'voting_deadline_days')::int,
      (cfg->>'decision_due_days')::int, 7)),
    version = version + 1, updated_at = now() WHERE id = p_submission;
  PERFORM public.steering_event(p_submission, s.committee_id, p_actor, 'voting_opened',
    jsonb_build_object('round', s.voting_round, 'pack', public.steering_pack_sha(p_submission)));
  PERFORM public.steering_notify_event(p_submission, 'voting_opened',
    public.steering_recipients(s.committee_id, ARRAY['chair','vice_chair','member','sponsor','pmo_secretary'], ARRAY[s.presenter_id]),
    'Steering committee vote open: ' || s.title,
    'Voting round ' || s.voting_round || ' is open on the pinned evidence pack. No response is neither approval nor abstention.',
    cfg, 'round' || s.voting_round);
END $$;

-- Submit into the committee inbox with a pinned evidence pack. Delegation is
-- computed; a file within PMO delegation is routed back to PMO and never
-- appears in the committee inbox or opens a round.
CREATE OR REPLACE FUNCTION steering_submit(p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); sid uuid; resolved jsonb; cfg jsonb; stg text; e jsonb;
  cid uuid := (p_body->>'committee_id')::uuid; calc jsonb; summary text;
  proj_id uuid := nullif(p_body->>'project_id','')::uuid;
  site_id_v uuid := nullif(p_body->>'site_id','')::uuid;
  proj_code text; site_proj uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.steering_committees WHERE id = cid AND enabled) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such enabled committee')); END IF;
  IF NOT (public.app_can('settings','edit') OR EXISTS (SELECT 1 FROM public.steering_committee_members
      WHERE committee_id = cid AND user_id = a AND status = 'active'
        AND role IN ('presenter','pmo_secretary','chair','vice_chair','member','sponsor'))) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- Identity, never display text: the project is bound by projects.id; a
  -- supplied project_code must match that row (or resolve to it), and a site
  -- of another project is refused, so settings scope and visibility can
  -- never be steered by a display code or a foreign site.
  IF proj_id IS NOT NULL THEN
    SELECT code INTO proj_code FROM public.projects WHERE id = proj_id;
    IF proj_code IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','project_not_found')); END IF;
    IF nullif(btrim(coalesce(p_body->>'project_code','')),'') IS NOT NULL
       AND btrim(p_body->>'project_code') <> proj_code THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','project_code_mismatch')); END IF;
  ELSIF nullif(btrim(coalesce(p_body->>'project_code','')),'') IS NOT NULL THEN
    SELECT id, code INTO proj_id, proj_code FROM public.projects
     WHERE code = btrim(p_body->>'project_code');
    IF proj_id IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','project_not_found')); END IF;
  END IF;
  IF site_id_v IS NOT NULL THEN
    SELECT project_id INTO site_proj FROM public.sites WHERE id = site_id_v;
    IF NOT FOUND THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','site_not_found')); END IF;
    IF proj_id IS NOT NULL AND site_proj IS DISTINCT FROM proj_id THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','site_belongs_to_another_project')); END IF;
    IF proj_id IS NULL AND site_proj IS NOT NULL THEN
      proj_id := site_proj;
      SELECT code INTO proj_code FROM public.projects WHERE id = proj_id;
    END IF;
  END IF;
  resolved := public.steering_settings_resolve_full(cid, proj_code, p_body->>'party_key',
    p_body->>'kind', (p_body->>'portfolio_id')::uuid, NULL);
  cfg := resolved -> 'values';
  IF NOT coalesce((cfg->>'enabled')::boolean, true) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','steering committee is off for this scope')); END IF;
  calc := public.steering_delegation_calc(cfg, p_body->>'kind', (p_body->>'amount')::numeric,
    (p_body->>'schedule_delta_days')::numeric, coalesce((p_body->>'exceeds_pmo_delegation')::boolean, false));
  stg := CASE WHEN NOT (calc->>'exceeds_pmo_delegation')::boolean THEN 'within_delegation'
              WHEN coalesce((cfg->>'require_pmo_review')::boolean,true) THEN 'pmo_review'
              WHEN coalesce((cfg->>'require_sponsor_review')::boolean,false) THEN 'sponsor_review'
              ELSE 'committee' END;
  summary := nullif(btrim(coalesce(p_body->>'summary','')), '');
  IF summary IS NULL THEN
    summary := left(btrim(concat_ws(E'\n',
      nullif(p_body->>'deviation_summary',''), nullif(p_body->>'risks_summary',''),
      nullif(p_body->>'options_summary',''), nullif(p_body->>'recommendation',''))), 8000);
  END IF;
  INSERT INTO public.steering_submissions (committee_id, project_code, party_key, portfolio_id, project_id, site_id,
    kind, title, summary, presenter_id, sponsor_id, stage, due_at, raised_by_level, deviation_summary,
    risks_summary, options_summary, recommendation, exceeds_pmo_delegation, delegation_basis, delegation_calc,
    amount, currency, schedule_delta_days, quorum_policy_id, baseline_ref, previous_baseline_ref,
    change_request_ref, baseline_version_id, board_id, milestone_code, proposed_baseline_date,
    previous_baseline_date, parent_submission_id, gate_ref, settings_snapshot, settings_sources, meeting_mode)
  VALUES (cid, proj_code, p_body->>'party_key', (p_body->>'portfolio_id')::uuid,
    proj_id, site_id_v,
    p_body->>'kind', p_body->>'title', coalesce(summary, ''), a, (p_body->>'sponsor_id')::uuid, stg,
    coalesce((p_body->>'due_at')::timestamptz, now() + make_interval(days => coalesce((cfg->>'decision_due_days')::int,14))),
    CASE WHEN EXISTS (SELECT 1 FROM public.steering_committee_members WHERE committee_id = cid AND user_id = a AND role = 'pmo_secretary')
         THEN 'pmo' ELSE 'presenter' END,
    coalesce(p_body->>'deviation_summary',''), coalesce(p_body->>'risks_summary',''),
    coalesce(p_body->>'options_summary',''), coalesce(p_body->>'recommendation',''),
    (calc->>'exceeds_pmo_delegation')::boolean,
    coalesce(nullif(p_body->>'delegation_basis',''), calc->>'basis'), calc,
    (p_body->>'amount')::numeric, p_body->>'currency', (p_body->>'schedule_delta_days')::numeric,
    (p_body->>'quorum_policy_id')::uuid,
    p_body->>'baseline_ref', p_body->>'previous_baseline_ref', p_body->>'change_request_ref',
    (p_body->>'baseline_version_id')::uuid, (p_body->>'board_id')::uuid, p_body->>'milestone_code',
    (p_body->>'proposed_baseline_date')::date, (p_body->>'previous_baseline_date')::date,
    (p_body->>'parent_submission_id')::uuid, p_body->>'gate_ref', cfg, resolved -> 'sources',
    coalesce(nullif(p_body->>'meeting_mode',''), cfg->>'meeting_mode', 'async'))
  RETURNING id INTO sid;
  FOR e IN SELECT * FROM jsonb_array_elements(coalesce(p_body->'evidence','[]'::jsonb)) LOOP
    INSERT INTO public.steering_evidence (submission_id, kind, ref, ref_kind, version_label, sha256, sha_computed, title, added_by)
    VALUES (sid, e->>'kind', e->>'ref', coalesce(e->>'ref_kind','legacy'), e->>'version_label',
      CASE WHEN nullif(e->>'content_text','') IS NOT NULL
           THEN encode(sha256(convert_to(e->>'content_text','UTF8')),'hex')
           ELSE lower(e->>'sha256') END,
      nullif(e->>'content_text','') IS NOT NULL,
      coalesce(e->>'title',''), a);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.steering_evidence WHERE submission_id = sid) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','a submission needs at least one pinned evidence item')); END IF;
  PERFORM public.steering_event(sid, cid, a, 'submitted',
    jsonb_build_object('kind', p_body->>'kind', 'stage', stg, 'pack', public.steering_pack_sha(sid),
      'delegation_calc', calc));
  PERFORM public.log_audit_write('steering_submit','steering_submission',sid::text,'{}'::jsonb,p_body,btrim(p_reason));
  IF stg = 'within_delegation' THEN
    PERFORM public.steering_notify_event(sid, 'within_delegation',
      public.steering_recipients(cid, ARRAY['pmo_secretary'], ARRAY[a]),
      'Within PMO delegation: ' || (p_body->>'title'),
      'Computed within PMO delegation (' || (calc->>'basis') || '); PMO decides, the committee inbox does not see this file.',
      cfg, '');
  ELSIF stg = 'committee' THEN
    PERFORM public.steering_open_round(sid, a);
  ELSE
    PERFORM public.steering_notify_event(sid, 'submitted',
      public.steering_recipients(cid, CASE WHEN stg='pmo_review' THEN ARRAY['pmo_secretary'] ELSE ARRAY['sponsor'] END, ARRAY[a]),
      'Steering committee inbox: ' || (p_body->>'title'),
      'A ' || (p_body->>'kind') || ' submission entered at stage ' || stg || '. Basis: ' || (calc->>'basis') || '.',
      cfg, '');
  END IF;
  RETURN public.steering_committee_json(sid);
END $$;

-- Two-way chain review: PMO then sponsor pass/return/advice. Advice is a
-- recommendation back to the presenter; it never advances as a pass.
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
  cfg := public.steering_cfg_of(s.id);
  IF lvl = 'pmo' AND p_body->>'outcome' = 'pass' THEN
    -- Completeness keys (act25): only fields still switched on can block.
    IF (coalesce((cfg -> 'completeness' ->> 'deviation_summary')::boolean, true) AND s.deviation_summary = '')
       OR (coalesce((cfg -> 'completeness' ->> 'risks')::boolean, true) AND s.risks_summary = '')
       OR (coalesce((cfg -> 'completeness' ->> 'options')::boolean, true) AND s.options_summary = '')
       OR (coalesce((cfg -> 'completeness' ->> 'recommendation')::boolean, true) AND s.recommendation = '')
       OR (coalesce((cfg -> 'completeness' ->> 'evidence_pinned')::boolean, true)
           AND NOT EXISTS (SELECT 1 FROM public.steering_evidence WHERE submission_id = p_submission AND status = 'current')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','file_incomplete',
        'deficiencies', (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM unnest(ARRAY[
          CASE WHEN coalesce((cfg -> 'completeness' ->> 'deviation_summary')::boolean, true)
                    AND s.deviation_summary = '' THEN 'deviation_summary' END,
          CASE WHEN coalesce((cfg -> 'completeness' ->> 'risks')::boolean, true)
                    AND s.risks_summary = '' THEN 'risks' END,
          CASE WHEN coalesce((cfg -> 'completeness' ->> 'options')::boolean, true)
                    AND s.options_summary = '' THEN 'options' END,
          CASE WHEN coalesce((cfg -> 'completeness' ->> 'recommendation')::boolean, true)
                    AND s.recommendation = '' THEN 'recommendation' END,
          CASE WHEN coalesce((cfg -> 'completeness' ->> 'evidence_pinned')::boolean, true)
                    AND NOT EXISTS (SELECT 1 FROM public.steering_evidence
                                     WHERE submission_id = p_submission AND status = 'current')
               THEN 'evidence_pinned' END]) AS x WHERE x IS NOT NULL)));
    END IF;
  END IF;
  nxt := CASE WHEN p_body->>'outcome' IN ('return','advice') THEN 'returned'
              WHEN lvl = 'pmo' AND coalesce((cfg->>'require_sponsor_review')::boolean,false) THEN 'sponsor_review'
              ELSE 'committee' END;
  INSERT INTO public.steering_reviews (submission_id, level, reviewer_id, outcome, note)
  VALUES (p_submission, lvl, a, p_body->>'outcome', coalesce(p_body->>'note',''));
  IF p_body->>'outcome' = 'advice' THEN
    INSERT INTO public.steering_responses (submission_id, actor_id, kind, note, gate_ref)
    VALUES (p_submission, a, 'recommendation',
      left(coalesce(nullif(p_body->>'note',''), 'Advice from ' || lvl || ' review.'), 4000), s.gate_ref);
  END IF;
  UPDATE public.steering_submissions SET stage = nxt, version = version + 1, updated_at = now(),
        deficiencies = CASE WHEN p_body->>'outcome' = 'advice' THEN '[]'::jsonb
                            ELSE coalesce(p_body->'deficiencies','[]'::jsonb) END
   WHERE id = p_submission;
  PERFORM public.steering_event(p_submission, s.committee_id, a, 'review_' || (p_body->>'outcome'),
    jsonb_build_object('level', lvl, 'from', s.stage, 'to', nxt));
  PERFORM public.log_audit_write('steering_review','steering_submission',p_submission::text,
    jsonb_build_object('stage', s.stage), jsonb_build_object('stage', nxt, 'outcome', p_body->>'outcome'), btrim(p_reason));
  IF nxt = 'committee' THEN
    PERFORM public.steering_open_round(p_submission, a);
  ELSE
    PERFORM public.steering_notify_event(p_submission, 'review_' || (p_body->>'outcome'),
      CASE WHEN nxt = 'returned' THEN public.steering_recipients(s.committee_id, ARRAY['pmo_secretary'], ARRAY[s.presenter_id])
           ELSE public.steering_recipients(s.committee_id, ARRAY['sponsor'], ARRAY[s.presenter_id]) END,
      'Steering committee: ' || s.title,
      'Review at ' || lvl || ' level: ' || (p_body->>'outcome') || '. Next stage: ' || nxt || '.',
      cfg, lvl || ':' || s.version);
  END IF;
  RETURN public.steering_committee_json(p_submission);
END $$;

-- Cast a vote for a seat (self, alternate, or time-boxed delegate). A late vote
-- is refused; structural conflict (the presenter) may only recuse/abstain.
CREATE OR REPLACE FUNCTION steering_vote(p_submission uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE; cfg jsonb;
        seat uuid; via text; own public.steering_committee_members%ROWTYPE;
        seatm public.steering_committee_members%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  IF s.stage <> 'committee' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','voting opens only at committee stage')); END IF;
  cfg := public.steering_cfg_of(s.id);
  -- Disabling the committee mid-round stops voting at once (act25).
  IF NOT coalesce((cfg->>'enabled')::boolean, true)
     OR NOT EXISTS (SELECT 1 FROM public.steering_committees WHERE id = s.committee_id AND enabled) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','committee_disabled'));
  END IF;
  IF s.voting_deadline IS NOT NULL AND now() > s.voting_deadline THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','voting_deadline_passed',
      'voting_deadline', s.voting_deadline, 'round', s.voting_round));
  END IF;
  IF coalesce((cfg->>'coi_structural_block')::boolean, true) AND a = s.presenter_id
     AND p_body->>'choice' NOT IN ('recuse','abstain') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','structural_conflict_presenter_cannot_vote'));
  END IF;
  SELECT * INTO own FROM public.steering_committee_members WHERE committee_id = s.committee_id AND user_id = a;
  IF FOUND AND (own.role IN ('chair','vice_chair','member')
      OR (own.role = 'sponsor' AND coalesce((cfg->>'sponsor_votes')::boolean,false))
      OR (own.role = 'pmo_secretary' AND coalesce((cfg->>'secretary_votes')::boolean,false))
      OR (p_body->>'choice' = 'veto'
          AND coalesce(cfg->'veto_roles', '["chair"]'::jsonb) @> to_jsonb(own.role))) THEN
    IF own.status <> 'active' OR own.term_start > current_date OR (own.term_end IS NOT NULL AND own.term_end < current_date) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        CASE WHEN own.term_end IS NOT NULL AND own.term_end < current_date THEN 'membership_expired' ELSE 'membership_inactive' END));
    END IF;
    seat := a; via := 'self'; seatm := own;
    IF coalesce((cfg->>'require_coi_declaration')::boolean,true)
       AND NOT coalesce((p_body->>'coi_declared')::boolean,false) AND own.coi_declared_at IS NULL
       AND (p_body->>'choice') <> 'recuse' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','coi_declaration_required'));
    END IF;
  ELSE
    SELECT m.* INTO seatm FROM public.steering_committee_members m
    WHERE m.committee_id = s.committee_id AND m.status = 'active'
      AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)
      AND (m.role IN ('chair','vice_chair','member')
        OR (m.role = 'sponsor' AND coalesce((cfg->>'sponsor_votes')::boolean,false))
        OR (m.role = 'pmo_secretary' AND coalesce((cfg->>'secretary_votes')::boolean,false))
        OR (p_body->>'choice' = 'veto'
            AND coalesce(cfg->'veto_roles', '["chair"]'::jsonb) @> to_jsonb(m.role)))
      AND ((coalesce((cfg->>'allow_alternate')::boolean,true) AND m.alternate_user_id = a)
        OR (coalesce((cfg->>'allow_delegation')::boolean,true) AND m.delegate_user_id = a
            AND m.delegate_from <= current_date AND m.delegate_to >= current_date
            AND m.delegation_revoked_at IS NULL))
    LIMIT 1;
    IF seatm.user_id IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        CASE WHEN own.user_id IS NOT NULL THEN 'role_cannot_vote' ELSE 'not_a_voting_member' END));
    END IF;
    seat := seatm.user_id;
    via := CASE WHEN seatm.alternate_user_id = a THEN 'alternate' ELSE 'delegate' END;
    IF via = 'alternate' AND seatm.alternate_max_amount IS NOT NULL AND s.amount IS NOT NULL
       AND s.amount > seatm.alternate_max_amount THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','alternate_over_value_cap',
        'cap', seatm.alternate_max_amount, 'amount', s.amount));
    END IF;
    IF via = 'delegate' THEN
      IF seatm.delegate_max_amount IS NOT NULL AND s.amount IS NOT NULL AND s.amount > seatm.delegate_max_amount THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','delegate_over_value_cap',
          'cap', seatm.delegate_max_amount, 'amount', s.amount));
      END IF;
      IF jsonb_array_length(coalesce(seatm.delegate_kinds,'[]'::jsonb)) > 0
         AND NOT (seatm.delegate_kinds @> to_jsonb(s.kind)) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','delegate_kind_not_allowed','kind',s.kind));
      END IF;
    END IF;
    IF a = s.presenter_id AND p_body->>'choice' NOT IN ('recuse','abstain') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','structural_conflict_presenter_cannot_vote'));
    END IF;
  END IF;
  IF p_body->>'choice' = 'veto' THEN
    IF NOT coalesce((cfg->>'veto_enabled')::boolean, true) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','veto_disabled')); END IF;
    IF NOT (coalesce(cfg->'veto_roles', '["chair"]'::jsonb) @> to_jsonb(seatm.role)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','veto_role_not_allowed','role',seatm.role)); END IF;
    IF via <> 'self' AND NOT coalesce((cfg->>'veto_delegable')::boolean, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','veto_not_delegable','via',via)); END IF;
    IF coalesce((cfg->>'veto_requires_note')::boolean, true)
       AND btrim(coalesce(p_body->>'note','')) = '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','veto_note_required')); END IF;
  ELSIF NOT (seatm.role IN ('chair','vice_chair','member')
      OR (seatm.role = 'sponsor' AND coalesce((cfg->>'sponsor_votes')::boolean,false))
      OR (seatm.role = 'pmo_secretary' AND coalesce((cfg->>'secretary_votes')::boolean,false))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','role_cannot_vote','role',seatm.role));
  END IF;
  INSERT INTO public.steering_votes (submission_id, seat_user_id, voter_id, via, choice, coi_declared, note, voting_round)
  VALUES (p_submission, seat, a, via, p_body->>'choice',
          coalesce((p_body->>'coi_declared')::boolean,false), coalesce(p_body->>'note',''), s.voting_round)
  ON CONFLICT (submission_id, seat_user_id) DO UPDATE SET voter_id = EXCLUDED.voter_id, via = EXCLUDED.via,
    choice = EXCLUDED.choice, coi_declared = EXCLUDED.coi_declared, note = EXCLUDED.note,
    voting_round = EXCLUDED.voting_round, updated_at = now();
  IF s.quorum_policy_id IS NOT NULL AND p_body->>'choice' IN ('approve','reject','veto','abstain')
     AND to_regclass('public.approval_quorum_policies') IS NOT NULL THEN
    PERFORM public.approval_quorum_vote(jsonb_build_object(
      'policy_id', s.quorum_policy_id, 'subject_type', 'steering_submission',
      'subject_id', p_submission::text, 'round', s.voting_round,
      'decision', CASE WHEN p_body->>'choice' = 'veto' THEN 'reject' ELSE p_body->>'choice' END, 'value_amount', s.amount,
      'note', coalesce(nullif(p_body->>'note',''), p_reason)));
  END IF;
  PERFORM public.steering_event(p_submission, s.committee_id, a, 'vote_cast',
    jsonb_build_object('seat', seat, 'via', via, 'choice', p_body->>'choice', 'round', s.voting_round));
  PERFORM public.log_audit_write('steering_vote','steering_submission',p_submission::text,'{}'::jsonb,
    jsonb_build_object('seat', seat, 'via', via, 'choice', p_body->>'choice'), btrim(p_reason));
  RETURN public.steering_committee_json(p_submission);
END $$;

-- Deliver one PMIS-task effect: link an existing workflow task, or create the
-- one task instance for the condition on its site with the configured task
-- definition, ball in the owner's court. Idempotent by effect_key.
CREATE OR REPLACE FUNCTION steering_deliver_task_effect(p_effect public.steering_effects,
    p_submission public.steering_submissions, p_cfg jsonb) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE act public.steering_actions%ROWTYPE; tid uuid; site uuid; def uuid; region int; existing uuid;
BEGIN
  SELECT * INTO act FROM public.steering_actions WHERE id = p_effect.action_id;
  IF act.id IS NULL THEN RAISE EXCEPTION 'effect action missing'; END IF;
  IF act.pmis_task_id IS NOT NULL THEN
    IF to_regclass('public.task_instances') IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = act.pmis_task_id) THEN
      RAISE EXCEPTION 'pmis task % not found', act.pmis_task_id;
    END IF;
    UPDATE public.steering_actions SET delivery_status = 'delivered', updated_at = now() WHERE id = act.id;
    RETURN jsonb_build_object('pmis_task_id', act.pmis_task_id, 'linked_existing', true);
  END IF;
  IF to_regclass('public.task_instances') IS NULL THEN RAISE EXCEPTION 'pmis task owner table missing'; END IF;
  SELECT t.id INTO existing FROM public.task_instances t
   WHERE t.values -> 'steering' ->> 'effect_key' = p_effect.effect_key LIMIT 1;
  IF existing IS NOT NULL THEN
    UPDATE public.steering_actions SET pmis_task_id = existing, delivery_status = 'delivered', updated_at = now() WHERE id = act.id;
    RETURN jsonb_build_object('pmis_task_id', existing, 'already_created', true);
  END IF;
  site := coalesce(act.site_id, p_submission.site_id);
  def := coalesce(act.task_def_id, (p_cfg ->> 'condition_task_def_id')::uuid);
  IF def IS NULL AND nullif(p_cfg ->> 'condition_task_def_code','') IS NOT NULL
     AND to_regclass('public.task_definitions') IS NOT NULL THEN
    SELECT id INTO def FROM public.task_definitions
     WHERE code = p_cfg ->> 'condition_task_def_code' AND is_active ORDER BY effective_from DESC LIMIT 1;
  END IF;
  IF site IS NULL THEN RAISE EXCEPTION 'pmis_task_target_missing: no site for condition task'; END IF;
  IF def IS NULL THEN RAISE EXCEPTION 'pmis_task_target_missing: no task definition configured (condition_task_def_id/code)'; END IF;
  SELECT region_id INTO region FROM public.sites WHERE id = site;
  IF region IS NULL THEN RAISE EXCEPTION 'pmis task site % not found', site; END IF;
  INSERT INTO public.task_instances (site_id, region_id, task_def_id, state, current_level, levels_required,
      ball_in_court_user_id, planned_date, due_date, values)
  VALUES (site, region, def, 'open', 1, 1, act.owner_id, act.due_at::date, act.due_at::date,
    jsonb_build_object('steering', jsonb_build_object(
      'decision_id', p_effect.decision_id, 'submission_id', p_submission.id,
      'effect_key', p_effect.effect_key, 'effect_kind', p_effect.effect_kind,
      'title', act.title, 'owner_id', act.owner_id)))
  RETURNING id INTO tid;
  UPDATE public.steering_actions SET pmis_task_id = tid, pmis_task_ref = tid::text,
    delivery_status = 'delivered', updated_at = now() WHERE id = act.id;
  RETURN jsonb_build_object('pmis_task_id', tid, 'site_id', site, 'task_def_id', def, 'created', true);
END $$;

-- Deliver the baseline/CCB effect of an approved change: one change request in
-- the CCB owner, its approve decision and log, the previous baseline kept
-- superseded and readable, and a new baseline frozen active with the approved
-- date. Idempotent by effect_key; a missing board/portfolio/baseline is a
-- visible delivery failure, never a silent skip.
CREATE OR REPLACE FUNCTION steering_deliver_baseline_effect(p_effect public.steering_effects,
    p_submission public.steering_submissions, p_cfg jsonb, p_actor uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE cr uuid; code text; prev uuid; newb uuid; nver int; existing jsonb;
BEGIN
  IF p_effect.result ? 'change_request_id' AND p_effect.result ? 'new_baseline_version_id' THEN
    RETURN p_effect.result;
  END IF;
  IF to_regclass('public.pmo_change_requests') IS NULL OR to_regclass('public.baseline_versions') IS NULL THEN
    RAISE EXCEPTION 'baseline/CCB owner tables missing';
  END IF;
  IF p_submission.board_id IS NULL OR p_submission.portfolio_id IS NULL THEN
    RAISE EXCEPTION 'baseline_target_missing: board_id and portfolio_id are required for a change decision';
  END IF;
  prev := coalesce(p_submission.baseline_version_id,
    (SELECT id FROM public.baseline_versions WHERE status = 'approved'
      AND project_id IS NOT DISTINCT FROM p_submission.project_id ORDER BY version DESC LIMIT 1));
  IF prev IS NULL THEN RAISE EXCEPTION 'baseline_target_missing: no approved baseline to preserve'; END IF;
  SELECT id INTO cr FROM public.pmo_change_requests
   WHERE impact_jsonb @> jsonb_build_array(jsonb_build_object('steering_effect_key', p_effect.effect_key)) LIMIT 1;
  IF cr IS NULL THEN
    code := 'PCC-' || lpad(nextval('public.pmo_change_request_seq')::text, 4, '0');
    INSERT INTO public.pmo_change_requests (code, board_id, portfolio_id, project_id, gate_code,
        baseline_version_id, title, kind, description, impact_jsonb, status, requested_by, decided_by, decided_at)
    VALUES (code, p_submission.board_id, p_submission.portfolio_id, p_submission.project_id,
      p_submission.gate_ref, prev, left(p_submission.title, 300),
      CASE WHEN p_submission.schedule_delta_days IS NOT NULL THEN 'schedule' ELSE 'other' END,
      left(coalesce(nullif(p_submission.summary,''), p_submission.title), 2000),
      jsonb_build_array(jsonb_build_object('steering_effect_key', p_effect.effect_key,
        'steering_decision_id', p_effect.decision_id, 'steering_submission_id', p_submission.id,
        'site_id', p_submission.site_id, 'milestone_code', p_submission.milestone_code,
        'previous_date', p_submission.previous_baseline_date,
        'proposed_date', p_submission.proposed_baseline_date,
        'schedule_delta_days', p_submission.schedule_delta_days)),
      'approved', p_submission.presenter_id, p_actor, now())
    RETURNING id INTO cr;
    INSERT INTO public.pmo_change_decisions (change_id, decision, decided_by, reason)
    VALUES (cr, 'approve', p_actor, 'Steering committee decision ' || p_effect.decision_id::text);
    INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
    VALUES (p_submission.portfolio_id, cr, 'decided', p_actor,
      jsonb_build_object('decision', 'approve', 'code', code, 'steering_effect_key', p_effect.effect_key));
  ELSE
    SELECT code INTO code FROM public.pmo_change_requests WHERE id = cr;
  END IF;
  SELECT new_baseline_version_id INTO newb FROM public.steering_submissions WHERE id = p_submission.id;
  IF newb IS NULL OR NOT EXISTS (SELECT 1 FROM public.baseline_versions WHERE id = newb AND status = 'approved') THEN
    LOCK TABLE public.baseline_versions IN EXCLUSIVE MODE;
    SELECT coalesce(max(version), 0) + 1 INTO nver FROM public.baseline_versions;
    INSERT INTO public.baseline_versions (version, label, status, project_id, approved_by, approved_at)
    VALUES (nver, left('Steering change ' || code || ': ' || p_submission.title, 120), 'draft',
      p_submission.project_id, NULL, NULL) RETURNING id INTO newb;
    INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date, planned_start)
    SELECT newb, site_id, region_id, milestone_code, baseline_date, planned_start
    FROM public.baseline_entries WHERE version_id = prev;
    IF p_submission.site_id IS NOT NULL AND p_submission.milestone_code IS NOT NULL
       AND p_submission.proposed_baseline_date IS NOT NULL THEN
      UPDATE public.baseline_entries SET baseline_date = p_submission.proposed_baseline_date
       WHERE version_id = newb AND site_id = p_submission.site_id
         AND milestone_code = p_submission.milestone_code;
      IF NOT FOUND THEN
        INSERT INTO public.baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date)
        SELECT newb, s.id, s.region_id, p_submission.milestone_code, p_submission.proposed_baseline_date
        FROM public.sites s WHERE s.id = p_submission.site_id;
      END IF;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.baseline_entries WHERE version_id = newb) THEN
      RAISE EXCEPTION 'baseline_target_missing: previous baseline has no entries to freeze';
    END IF;
    UPDATE public.baseline_versions SET status = 'superseded'
     WHERE status = 'approved' AND id <> newb
       AND project_id IS NOT DISTINCT FROM p_submission.project_id;
    UPDATE public.baseline_versions SET status = 'approved', approved_by = p_actor, approved_at = now()
     WHERE id = newb;
    INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
    VALUES (p_submission.portfolio_id, cr, 'refrozen', p_actor,
      jsonb_build_object('old_baseline_version_id', prev, 'new_baseline_version_id', newb,
        'new_version', nver, 'steering_effect_key', p_effect.effect_key));
  END IF;
  UPDATE public.steering_submissions SET new_baseline_version_id = newb,
    previous_baseline_ref = coalesce(previous_baseline_ref, prev::text),
    baseline_ref = newb::text, change_request_ref = code, updated_at = now()
   WHERE id = p_submission.id;
  RETURN jsonb_build_object('change_request_id', cr, 'change_code', code,
    'previous_baseline_version_id', prev, 'new_baseline_version_id', newb);
END $$;

-- Deliver every pending/failed effect of a decision, each in its own
-- sub-transaction: one failure never rolls back the decision or the effects
-- that already delivered, and a retry never re-runs a delivered effect.
CREATE OR REPLACE FUNCTION steering_effects_deliver(p_decision uuid, p_actor uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE d public.steering_decisions%ROWTYPE; s public.steering_submissions%ROWTYPE; cfg jsonb;
  ef public.steering_effects%ROWTYPE; res jsonb; delivered int := 0; failed int := 0; pending int := 0;
  agg text; max_att int; retry_min int;
BEGIN
  SELECT * INTO d FROM public.steering_decisions WHERE id = p_decision;
  IF d.id IS NULL THEN RETURN jsonb_build_object('delivered',0,'failed',0,'pending',0); END IF;
  SELECT * INTO s FROM public.steering_submissions WHERE id = d.submission_id;
  cfg := coalesce(nullif(d.settings_snapshot, '{}'::jsonb), public.steering_cfg_of(s.id));
  max_att := coalesce((cfg->>'effect_max_attempts')::int, 5);
  retry_min := coalesce((cfg->>'effect_retry_minutes')::int, 60);
  FOR ef IN SELECT * FROM public.steering_effects
            WHERE decision_id = p_decision AND status IN ('pending','failed') ORDER BY created_at LOOP
    IF ef.effect_kind LIKE 'pmis_task%' AND NOT coalesce((cfg->'automation'->>'auto_generate_tasks')::boolean, true) THEN
      pending := pending + 1; CONTINUE;
    END IF;
    IF ef.effect_kind = 'baseline_change' AND NOT coalesce((cfg->'automation'->>'auto_baseline_effect')::boolean, true) THEN
      pending := pending + 1; CONTINUE;
    END IF;
    BEGIN
      IF ef.effect_kind LIKE 'pmis_task%' THEN
        res := public.steering_deliver_task_effect(ef, s, cfg);
      ELSIF ef.effect_kind = 'baseline_change' THEN
        res := public.steering_deliver_baseline_effect(ef, s, cfg, coalesce(p_actor, d.signed_by, s.presenter_id));
      ELSIF ef.effect_kind = 'next_level' THEN
        res := jsonb_build_object('returned_to_id', d.returned_to_id, 'ack_deadline', d.ack_deadline,
          'gate_ref', s.gate_ref, 'parent_submission_id', s.parent_submission_id);
      ELSE
        RAISE EXCEPTION 'unknown effect kind %', ef.effect_kind;
      END IF;
      UPDATE public.steering_effects SET status = 'delivered', attempts = attempts + 1,
        last_error = NULL, next_retry_at = NULL, result = coalesce(res, '{}'::jsonb), updated_at = now()
       WHERE id = ef.id;
      PERFORM public.steering_event(s.id, s.committee_id, p_actor, 'effect_delivered',
        jsonb_build_object('effect_kind', ef.effect_kind, 'effect_key', ef.effect_key, 'result', res),
        'effect_delivered:' || ef.effect_key);
      delivered := delivered + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.steering_effects SET status = 'failed', attempts = attempts + 1,
        last_error = left(SQLERRM, 1000),
        next_retry_at = now() + make_interval(mins => retry_min * least(ef.attempts + 1, 24)),
        updated_at = now() WHERE id = ef.id;
      IF ef.action_id IS NOT NULL THEN
        UPDATE public.steering_actions SET delivery_status = 'failed', updated_at = now() WHERE id = ef.action_id;
      END IF;
      PERFORM public.steering_event(s.id, s.committee_id, p_actor, 'effect_delivery_failed',
        jsonb_build_object('effect_kind', ef.effect_kind, 'effect_key', ef.effect_key,
          'attempt', ef.attempts + 1, 'error', left(SQLERRM, 1000)));
      failed := failed + 1;
    END;
  END LOOP;
  SELECT CASE WHEN count(*) FILTER (WHERE status = 'failed') > 0 THEN 'effect_delivery_failed'
              WHEN count(*) FILTER (WHERE status = 'pending') > 0 THEN 'effect_pending'
              WHEN count(*) = 0 THEN 'none'
              WHEN EXISTS (SELECT 1 FROM public.steering_actions a WHERE a.decision_id = p_decision
                            AND a.status NOT IN ('closed')) THEN 'conditions_open'
              ELSE 'effect_delivered' END
    INTO agg FROM public.steering_effects WHERE decision_id = p_decision;
  UPDATE public.steering_decisions SET effect_status = agg WHERE id = p_decision;
  UPDATE public.steering_submissions SET effect_status = agg, updated_at = now() WHERE id = s.id;
  IF failed > 0 THEN
    PERFORM public.steering_notify_event(s.id, 'effect_delivery_failed',
      public.steering_recipients(s.committee_id, ARRAY['chair','pmo_secretary'], ARRAY[s.presenter_id]),
      'Steering effect delivery failed: ' || s.title,
      'The decision is saved; an effect could not be delivered and will retry safely. See the decision file.',
      cfg, p_decision::text || ':' || extract(epoch FROM now())::bigint / 3600);
  END IF;
  RETURN jsonb_build_object('delivered', delivered, 'failed', failed, 'pending', pending, 'effect_status', agg);
END $$;
CREATE OR REPLACE FUNCTION steering_effects_retry(p_submission uuid, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE; d uuid; out jsonb := '{}'::jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission;
  IF NOT FOUND OR NOT public.steering_can_see(s, a) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  UPDATE public.steering_effects SET next_retry_at = now()
   WHERE submission_id = p_submission AND status = 'failed';
  FOR d IN SELECT id FROM public.steering_decisions WHERE submission_id = p_submission AND status = 'active' LOOP
    out := public.steering_effects_deliver(d, a);
  END LOOP;
  PERFORM public.steering_event(p_submission, s.committee_id, a, 'effect_retry_requested', out);
  RETURN public.steering_committee_json(p_submission);
END $$;

-- Chair (or vice chair within a recorded delegation / chair absence) records
-- the decision. Approval/rejection need the unified quorum; advice/returned/
-- deferred follow the non-binding rule and create no execution work. The
-- presenter never decides alone; break-glass needs a second approver.
CREATE OR REPLACE FUNCTION steering_decide(p_submission uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE; cfg jsonb;
        tally jsonb; pack text; snap jsonb; dsha text; msha text; did uuid; act jsonb;
        outcome text := p_body->>'outcome'; decider_role text; chair_m public.steering_committee_members%ROWTYPE;
        idx int := 0; ekind text; ack_dl timestamptz; trust jsonb; assurance int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_body->>'idempotency_key' IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.steering_decisions WHERE idempotency_key = p_body->>'idempotency_key') THEN
    RETURN public.steering_committee_json(p_submission);
  END IF;
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  IF s.stage <> 'committee' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','decision only at committee stage')); END IF;
  cfg := public.steering_cfg_of(s.id);
  -- Disabling the committee mid-round stops deciding at once (act25); an
  -- idempotent replay above still returns the already-recorded decision.
  IF NOT coalesce((cfg->>'enabled')::boolean, true)
     OR NOT EXISTS (SELECT 1 FROM public.steering_committees WHERE id = s.committee_id AND enabled) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','committee_disabled'));
  END IF;
  SELECT role INTO decider_role FROM public.steering_committee_members
   WHERE committee_id = s.committee_id AND user_id = a AND status = 'active'
     AND term_start <= current_date AND (term_end IS NULL OR term_end >= current_date)
     AND role IN ('chair','vice_chair');
  IF decider_role IS NULL THEN
    RAISE EXCEPTION 'only the active chair (or vice chair) records the committee decision' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF decider_role = 'vice_chair' THEN
    SELECT * INTO chair_m FROM public.steering_committee_members
     WHERE committee_id = s.committee_id AND role = 'chair' ORDER BY created_at LIMIT 1;
    IF NOT coalesce((cfg->>'vice_chair_can_decide')::boolean, true)
       OR NOT (chair_m.status <> 'active' OR (chair_m.term_end IS NOT NULL AND chair_m.term_end < current_date)
               OR (chair_m.delegate_user_id = a AND chair_m.delegate_from <= current_date
                   AND chair_m.delegate_to >= current_date AND chair_m.delegation_revoked_at IS NULL)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','vice_chair_needs_chair_delegation_or_absence'));
    END IF;
  END IF;
  IF coalesce((cfg->>'prevent_self_approval')::boolean, true) AND a = s.presenter_id
     AND outcome IN ('approved','approved_with_conditions') THEN
    IF (p_body->'break_glass'->>'second_approver_id') IS NULL
       OR (p_body->'break_glass'->>'second_approver_id')::uuid IN (a, s.presenter_id)
       OR NOT EXISTS (SELECT 1 FROM public.steering_committee_members m
          WHERE m.committee_id = s.committee_id
            AND m.user_id = (p_body->'break_glass'->>'second_approver_id')::uuid
            AND m.status = 'active' AND m.role IN ('chair','vice_chair','member','sponsor','pmo_secretary')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','self_approval_forbidden',
        'hint','the presenter-chair needs an independent decider or break-glass with a second approver'));
    END IF;
  END IF;
  tally := public.steering_tally(p_submission, cfg);
  IF outcome IN ('approved','approved_with_conditions','rejected') THEN
    IF NOT (tally->>'quorum_met')::boolean THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','quorum_not_met','tally',tally)); END IF;
    IF outcome IN ('approved','approved_with_conditions') AND coalesce((tally->>'veto_active')::boolean, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','veto_blocks_approval','tally',tally)); END IF;
    IF outcome IN ('approved','approved_with_conditions') AND tally->>'supported_outcome' IS DISTINCT FROM 'approved' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','votes_do_not_support_approval','tally',tally)); END IF;
    IF outcome = 'rejected' AND tally->>'supported_outcome' IS DISTINCT FROM 'rejected' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','votes_do_not_support_rejection','tally',tally)); END IF;
  ELSE
    IF coalesce((cfg->>'nonbinding_requires_quorum')::boolean, false) AND NOT (tally->>'quorum_met')::boolean THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','quorum_not_met','tally',tally)); END IF;
    IF (tally->>'represented')::int < coalesce((cfg->>'nonbinding_min_represented')::int, 1) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','nonbinding_min_represented_not_met','tally',tally)); END IF;
    IF outcome = 'advice' AND (tally->>'advice')::int = 0 AND (tally->>'approve')::int = 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','advice_needs_advice_votes','tally',tally)); END IF;
  END IF;
  IF outcome = 'approved_with_conditions' AND jsonb_array_length(coalesce(p_body->'actions','[]'::jsonb)) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','conditions_required')); END IF;
  IF outcome NOT IN ('approved','approved_with_conditions')
     AND jsonb_array_length(coalesce(p_body->'actions','[]'::jsonb)) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','actions_only_on_approval')); END IF;
  pack := public.steering_pack_sha(p_submission);
  assurance := coalesce((cfg->>'assurance_level')::int, 1);
  IF assurance < coalesce((cfg->>'assurance_floor')::int, 0) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','assurance_below_floor')); END IF;
  trust := coalesce(p_body->'trust_proof', '{}'::jsonb);
  IF assurance >= 2 AND outcome IN ('approved','approved_with_conditions')
     AND NOT (coalesce((trust->>'esign_verify_valid')::boolean, false)
              AND trust->>'evidence_pack_sha256' = pack) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','assurance_proof_required',
      'assurance_level', assurance,
      'hint','a level 2/3 approval needs a verified signature proof on the same pack fingerprint'));
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('seat', seat_user_id, 'voter', voter_id, 'via', via, 'choice', choice)
      ORDER BY seat_user_id::text), '[]'::jsonb) INTO snap
    FROM public.steering_votes WHERE submission_id = p_submission;
  dsha := encode(sha256(convert_to(p_submission::text || E'\n' || outcome || E'\n' || btrim(p_body->>'rationale')
    || E'\n' || pack || E'\n' || snap::text, 'UTF8')), 'hex');
  msha := CASE WHEN coalesce(p_body->>'minutes_text','') = '' THEN NULL
    ELSE encode(sha256(convert_to(dsha || E'\n' || btrim(p_body->>'minutes_text'), 'UTF8')), 'hex') END;
  ack_dl := now() + make_interval(days => coalesce((cfg->>'ack_deadline_days')::int, 3));
  UPDATE public.steering_decisions SET status = 'superseded'
    WHERE submission_id = p_submission AND status IN ('active','suspended');
  INSERT INTO public.steering_decisions (submission_id, outcome, rationale, evidence_pack_sha256,
    decision_sha256, votes_snapshot, settings_snapshot, decided_by_role, break_glass,
    signed_by, signed_at, minutes_text, minutes_sha256,
    minutes_signed_by, minutes_signed_at, binding, returned_to_id, idempotency_key, assurance_level,
    trust_event, effect_status, ack_deadline)
  VALUES (p_submission, outcome, p_body->>'rationale', pack, dsha, snap, cfg, decider_role,
    p_body->'break_glass',
    CASE WHEN coalesce((cfg->>'sign_decision')::boolean,true) THEN a END,
    CASE WHEN coalesce((cfg->>'sign_decision')::boolean,true) THEN now() END,
    coalesce(p_body->>'minutes_text',''), msha,
    CASE WHEN coalesce((cfg->>'sign_minutes')::boolean,true) AND msha IS NOT NULL THEN a END,
    CASE WHEN coalesce((cfg->>'sign_minutes')::boolean,true) AND msha IS NOT NULL THEN now() END,
    outcome IN ('approved','approved_with_conditions','rejected'), s.presenter_id,
    p_body->>'idempotency_key', assurance,
    jsonb_build_object('event_type','steering.decision.signed','assurance_level',assurance,
      'scope', jsonb_build_object('type', s.kind, 'project_code', s.project_code, 'party_key', s.party_key,
        'portfolio_id', s.portfolio_id),
      'submission_id', p_submission, 'outcome', outcome, 'evidence_pack_sha256', pack,
      'decision_sha256', dsha, 'minutes_sha256', msha, 'actor_id', a,
      'esign_verify_valid', coalesce((trust->>'esign_verify_valid')::boolean, false),
      'revoke_replace', 'evidence_change_suspends_decision'),
    CASE WHEN outcome IN ('approved','approved_with_conditions') THEN 'effect_pending' ELSE 'none' END,
    ack_dl)
  RETURNING id INTO did;
  FOR act IN SELECT * FROM jsonb_array_elements(coalesce(p_body->'actions','[]'::jsonb)) LOOP
    idx := idx + 1;
    ekind := 'pmis_task:' || coalesce(act->>'kind','condition') || ':' || idx;
    INSERT INTO public.steering_actions (decision_id, kind, title, owner_id, due_at, evidence_pack_sha256,
        pmis_task_ref, pmis_task_id, site_id, task_def_id, effect_kind, effect_key, evidence_required)
    VALUES (did, coalesce(act->>'kind','condition'), act->>'title', (act->>'owner_id')::uuid,
      coalesce((act->>'due_at')::timestamptz, now() + make_interval(days => coalesce((cfg->>'condition_due_days')::int,30))),
      pack, act->>'pmis_task_ref', (act->>'pmis_task_id')::uuid, (act->>'site_id')::uuid,
      (act->>'task_def_id')::uuid, ekind, did::text || ':' || ekind,
      coalesce((act->>'evidence_required')::boolean, true))
    ON CONFLICT (decision_id, kind, title, owner_id) DO NOTHING;
  END LOOP;
  IF outcome IN ('approved','approved_with_conditions') THEN
    INSERT INTO public.steering_effects (decision_id, submission_id, action_id, effect_kind, effect_key)
    SELECT did, p_submission, ac.id, ac.effect_kind, ac.effect_key
    FROM public.steering_actions ac WHERE ac.decision_id = did
    ON CONFLICT (effect_key) DO NOTHING;
    IF s.kind = 'change' AND coalesce((cfg->>'baseline_effect_required')::boolean, true) THEN
      INSERT INTO public.steering_effects (decision_id, submission_id, effect_kind, effect_key)
      VALUES (did, p_submission, 'baseline_change', did::text || ':baseline_change')
      ON CONFLICT (effect_key) DO NOTHING;
    END IF;
    INSERT INTO public.steering_effects (decision_id, submission_id, effect_kind, effect_key)
    VALUES (did, p_submission, 'next_level', did::text || ':next_level')
    ON CONFLICT (effect_key) DO NOTHING;
  END IF;
  UPDATE public.steering_submissions
    SET stage = CASE WHEN outcome = 'deferred' THEN 'committee' WHEN outcome = 'returned' THEN 'returned' ELSE 'decided' END,
        effect_status = CASE WHEN outcome IN ('approved','approved_with_conditions') THEN 'effect_pending' ELSE 'none' END,
        ack_deadline = ack_dl, ack_escalated_at = NULL,
        voting_deadline = CASE WHEN outcome = 'deferred'
          THEN now() + make_interval(days => coalesce((cfg->>'voting_deadline_days')::int,7))
          ELSE voting_deadline END,
        version = version + 1, updated_at = now() WHERE id = p_submission;
  PERFORM public.steering_event(p_submission, s.committee_id, a, 'decision_' || outcome,
    jsonb_build_object('decision_id', did, 'pack', pack, 'decision_sha256', dsha, 'tally', tally,
      'decided_by_role', decider_role, 'break_glass', p_body->'break_glass'));
  PERFORM public.log_audit_write('steering_decide','steering_decision',did::text,'{}'::jsonb,
    jsonb_build_object('outcome', outcome, 'pack', pack, 'decision_sha256', dsha), btrim(p_reason));
  PERFORM public.steering_notify_event(p_submission,
    CASE WHEN outcome IN ('approved','approved_with_conditions') THEN 'decision_approved'
         WHEN outcome = 'rejected' THEN 'decision_rejected' ELSE 'decision_' || outcome END,
    public.steering_recipients(s.committee_id,
      ARRAY['chair','vice_chair','member','sponsor','pmo_secretary','observer'], ARRAY[s.presenter_id]),
    'Steering committee decision: ' || s.title,
    'Outcome: ' || outcome || '. ' || (p_body->>'rationale') ||
      ' Acknowledge receipt by ' || ack_dl::date::text || '.',
    cfg, did::text);
  IF outcome IN ('approved','approved_with_conditions') THEN
    PERFORM public.steering_effects_deliver(did, a);
  END IF;
  RETURN public.steering_committee_json(p_submission);
END $$;

CREATE OR REPLACE FUNCTION steering_suspend(p_submission uuid, p_actor uuid, p_why text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE s public.steering_submissions%ROWTYPE; had boolean; cfg jsonb;
BEGIN
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission FOR UPDATE;
  SELECT EXISTS (SELECT 1 FROM public.steering_decisions
    WHERE submission_id = p_submission AND status IN ('active','closed')) INTO had;
  IF had THEN
    UPDATE public.steering_decisions SET status = 'suspended'
      WHERE submission_id = p_submission AND status IN ('active','closed');
    UPDATE public.steering_submissions SET voting_round = voting_round + 1, updated_at = now()
      WHERE id = p_submission;
    DELETE FROM public.steering_votes WHERE submission_id = p_submission;
    PERFORM public.steering_event(p_submission, s.committee_id, p_actor, 'decision_suspended',
      jsonb_build_object('why', p_why, 'pack', public.steering_pack_sha(p_submission)));
    PERFORM public.steering_open_round(p_submission, p_actor);
    cfg := public.steering_cfg_of(s.id);
    PERFORM public.steering_notify_event(p_submission, 'decision_suspended',
      public.steering_recipients(s.committee_id, ARRAY['chair','vice_chair','member','pmo_secretary'], ARRAY[s.presenter_id]),
      'Steering decision suspended: ' || s.title,
      'The evidence pack changed after the decision: the decision is suspended and the file is re-presented in a new round. A changed pack never inherits a decision.',
      cfg, p_why || ':' || s.voting_round);
  END IF;
  RETURN had;
END $$;

-- Replace/revoke evidence: a decided pack that changes suspends the decision
-- and re-presents the submission in a new round; never inherited.
CREATE OR REPLACE FUNCTION steering_evidence_change(p_submission uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE; had boolean; cfg jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  IF a <> s.presenter_id AND NOT public.app_can('settings','edit')
     AND NOT EXISTS (SELECT 1 FROM public.steering_committee_members WHERE committee_id = s.committee_id
        AND user_id = a AND role IN ('pmo_secretary','chair','vice_chair') AND status = 'active') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.steering_evidence SET status = CASE WHEN p_body->>'action' = 'revoke' THEN 'revoked' ELSE 'superseded' END
    WHERE id = (p_body->>'evidence_id')::uuid AND submission_id = p_submission AND status = 'current';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such current evidence item')); END IF;
  IF p_body->>'action' = 'replace' THEN
    INSERT INTO public.steering_evidence (submission_id, kind, ref, ref_kind, version_label, sha256, sha_computed, title, added_by)
    VALUES (p_submission, p_body->'new_evidence'->>'kind', p_body->'new_evidence'->>'ref',
      coalesce(p_body->'new_evidence'->>'ref_kind','legacy'),
      p_body->'new_evidence'->>'version_label',
      CASE WHEN nullif(p_body->'new_evidence'->>'content_text','') IS NOT NULL
           THEN encode(sha256(convert_to(p_body->'new_evidence'->>'content_text','UTF8')),'hex')
           ELSE lower(p_body->'new_evidence'->>'sha256') END,
      nullif(p_body->'new_evidence'->>'content_text','') IS NOT NULL,
      coalesce(p_body->'new_evidence'->>'title',''), a);
  END IF;
  PERFORM public.steering_event(p_submission, s.committee_id, a, 'evidence_' || (p_body->>'action'),
    jsonb_build_object('pack', public.steering_pack_sha(p_submission)));
  had := public.steering_suspend(p_submission, a, 'evidence_' || (p_body->>'action'));
  PERFORM public.log_audit_write('steering_evidence_change','steering_submission',p_submission::text,'{}'::jsonb,
    jsonb_build_object('action', p_body->>'action', 'decision_suspended', had), btrim(p_reason));
  IF NOT had THEN
    cfg := public.steering_cfg_of(s.id);
    PERFORM public.steering_notify_event(p_submission, 'evidence_changed',
      public.steering_recipients(s.committee_id, ARRAY['chair','vice_chair','member','pmo_secretary'], ARRAY[s.presenter_id]),
      'Steering committee evidence changed: ' || s.title,
      'An evidence item was ' || (p_body->>'action') || 'd before decision.',
      cfg, (p_body->>'evidence_id'));
  END IF;
  UPDATE public.steering_meeting_links SET status = 'superseded', updated_at = now()
    WHERE submission_id = p_submission AND status = 'linked';
  RETURN public.steering_committee_json(p_submission);
END $$;

-- Close a condition with evidence (owner), accept it when settings require a
-- separate acceptance (chair/PMO), sync from the PMIS task state, and close
-- the decision only when every condition is closed and effects delivered.
CREATE OR REPLACE FUNCTION steering_action_close(p_action uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); act public.steering_actions%ROWTYPE; s public.steering_submissions%ROWTYPE;
  cfg jsonb; remaining int; is_acceptor boolean; task_state text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO act FROM public.steering_actions WHERE id = p_action FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such action')); END IF;
  SELECT sub.* INTO s FROM public.steering_submissions sub
    JOIN public.steering_decisions d ON d.submission_id = sub.id WHERE d.id = act.decision_id;
  cfg := public.steering_cfg_of(s.id);
  is_acceptor := public.app_can('settings','edit') OR EXISTS (
    SELECT 1 FROM public.steering_committee_members WHERE committee_id = s.committee_id
      AND user_id = a AND role IN ('pmo_secretary','chair','vice_chair') AND status = 'active');
  IF a <> act.owner_id AND NOT is_acceptor THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF act.status = 'closed' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','action already closed')); END IF;
  IF act.evidence_required AND coalesce(btrim(p_body->>'evidence_note'), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','closure_evidence_required')); END IF;
  IF act.status = 'done' AND coalesce((cfg->>'require_evidence_acceptance')::boolean, false) THEN
    IF NOT is_acceptor OR a = act.owner_id THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','evidence_acceptance_needs_chair_or_pmo')); END IF;
    UPDATE public.steering_actions SET status = 'closed', accepted_by = a, accepted_at = now(),
      closed_by = coalesce(closed_by, a), closed_at = coalesce(closed_at, now()), updated_at = now()
     WHERE id = p_action;
  ELSIF coalesce((cfg->>'require_evidence_acceptance')::boolean, false) AND a = act.owner_id AND NOT is_acceptor THEN
    UPDATE public.steering_actions SET status = 'done', evidence_note = p_body->>'evidence_note',
      closed_by = a, updated_at = now() WHERE id = p_action;
  ELSE
    UPDATE public.steering_actions SET status = 'closed', evidence_note = p_body->>'evidence_note',
      closed_by = a, closed_at = now(),
      accepted_by = CASE WHEN is_acceptor AND a <> act.owner_id THEN a ELSE accepted_by END,
      accepted_at = CASE WHEN is_acceptor AND a <> act.owner_id THEN now() ELSE accepted_at END,
      updated_at = now() WHERE id = p_action;
  END IF;
  SELECT count(*) INTO remaining FROM public.steering_actions
    WHERE decision_id = act.decision_id AND status <> 'closed';
  IF remaining = 0 AND coalesce((cfg->'automation'->>'auto_close_decision')::boolean, true)
     AND NOT EXISTS (SELECT 1 FROM public.steering_effects e WHERE e.decision_id = act.decision_id
                      AND e.status IN ('pending','failed')) THEN
    UPDATE public.steering_decisions SET status = 'closed', effect_status = 'closed'
      WHERE id = act.decision_id AND status = 'active';
    UPDATE public.steering_submissions SET effect_status = 'closed', updated_at = now() WHERE id = s.id;
  ELSIF remaining = 0 THEN
    UPDATE public.steering_decisions SET effect_status = 'conditions_open' WHERE id = act.decision_id;
  END IF;
  PERFORM public.steering_event(s.id, s.committee_id, a, 'action_closed',
    jsonb_build_object('action_id', p_action, 'remaining_open', remaining,
      'pmis_task_id', act.pmis_task_id));
  PERFORM public.log_audit_write('steering_action_close','steering_action',p_action::text,
    jsonb_build_object('status', act.status), jsonb_build_object('remaining_open',remaining), btrim(p_reason));
  PERFORM public.steering_notify_event(s.id, 'action_closed',
    public.steering_recipients(s.committee_id, ARRAY['chair','vice_chair','pmo_secretary'], ARRAY[s.presenter_id, act.owner_id]),
    'Steering committee action closed: ' || act.title,
    CASE WHEN remaining = 0 THEN 'All conditions are closed with evidence; the decision is closed.'
         ELSE remaining || ' action(s) still open.' END,
    cfg, p_action::text || ':' || remaining);
  RETURN public.steering_committee_json(s.id);
END $$;

-- Acknowledge receipt at the level the decision returned to. Acknowledgement
-- opens the record; it never approves, closes conditions or cancels a decision.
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
      ON m.committee_id = s.committee_id AND m.user_id = a AND m.status = 'active'
       AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date);
  lvl := CASE lvl WHEN 'pmo_secretary' THEN 'pmo' ELSE lvl END;
  IF lvl IS NULL OR lvl NOT IN ('presenter','pmo','sponsor','observer') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT id INTO did FROM public.steering_decisions WHERE submission_id = p_submission
    AND status IN ('active','closed') ORDER BY created_at DESC LIMIT 1;
  IF did IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','no active decision to acknowledge')); END IF;
  INSERT INTO public.steering_acknowledgements (submission_id, decision_id, user_id, level)
  VALUES (p_submission, did, a, lvl) ON CONFLICT (submission_id, decision_id, user_id) DO NOTHING;
  PERFORM public.steering_event(p_submission, s.committee_id, a, 'acknowledged',
    jsonb_build_object('level', lvl, 'decision_id', did),
    'ack:' || did::text || ':' || a::text);
  RETURN public.steering_committee_json(p_submission);
END $$;

-- Out-of-delegation again during execution: escalate as a new linked
-- submission through PMO completeness, never by widening the old decision.
CREATE OR REPLACE FUNCTION steering_escalate(p_submission uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE; nid uuid; cfg jsonb; calc jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  cfg := (public.steering_settings_resolve_full(s.committee_id, s.project_code, s.party_key, s.kind, s.portfolio_id, NULL) -> 'values');
  calc := public.steering_delegation_calc(cfg, s.kind,
    coalesce((p_body->>'amount')::numeric, s.amount),
    coalesce((p_body->>'schedule_delta_days')::numeric, s.schedule_delta_days), true);
  INSERT INTO public.steering_submissions (committee_id, project_code, party_key, portfolio_id, project_id, site_id,
    kind, title, summary, presenter_id, sponsor_id, stage, raised_by_level, deviation_summary, risks_summary,
    options_summary, recommendation, exceeds_pmo_delegation, delegation_basis, delegation_calc, amount,
    currency, schedule_delta_days, quorum_policy_id, baseline_ref, previous_baseline_ref, change_request_ref,
    baseline_version_id, board_id, milestone_code, proposed_baseline_date, previous_baseline_date,
    parent_submission_id, gate_ref, settings_snapshot, meeting_mode)
  VALUES (s.committee_id, s.project_code, s.party_key, s.portfolio_id, s.project_id, s.site_id, s.kind,
    coalesce(p_body->>'title', s.title || ' (escalation)'), coalesce(p_body->>'summary', s.summary),
    a, s.sponsor_id,
    CASE WHEN (calc->>'exceeds_pmo_delegation')::boolean THEN 'pmo_review' ELSE 'within_delegation' END,
    'presenter',
    coalesce(p_body->>'deviation_summary', s.deviation_summary), coalesce(p_body->>'risks_summary', s.risks_summary),
    coalesce(p_body->>'options_summary', s.options_summary), coalesce(p_body->>'recommendation', s.recommendation),
    (calc->>'exceeds_pmo_delegation')::boolean,
    coalesce(p_body->>'delegation_basis', calc->>'basis'), calc,
    coalesce((p_body->>'amount')::numeric, s.amount), s.currency,
    coalesce((p_body->>'schedule_delta_days')::numeric, s.schedule_delta_days), s.quorum_policy_id,
    s.baseline_ref, s.previous_baseline_ref, s.change_request_ref, s.baseline_version_id, s.board_id,
    s.milestone_code, s.proposed_baseline_date, s.previous_baseline_date, p_submission, s.gate_ref, cfg, s.meeting_mode)
  RETURNING id INTO nid;
  INSERT INTO public.steering_evidence (submission_id, kind, ref, ref_kind, version_label, sha256, sha_computed, title, added_by)
  SELECT nid, kind, ref, ref_kind, version_label, sha256, sha_computed, title, a FROM public.steering_evidence
   WHERE submission_id = p_submission AND status = 'current';
  PERFORM public.steering_event(nid, s.committee_id, a, 'escalated_again',
    jsonb_build_object('parent_submission_id', p_submission, 'delegation_calc', calc));
  PERFORM public.steering_notify_event(nid, 'escalated',
    public.steering_recipients(s.committee_id, ARRAY['pmo_secretary'], ARRAY[a]),
    'Steering committee escalation: ' || s.title,
    'Execution exceeded delegation again; a linked submission re-entered PMO completeness review.',
    cfg, p_submission::text);
  RETURN public.steering_committee_json(nid);
END $$;

-- Opinion / recommendation / notification / info request / info reply:
-- registered and notified, never counted in quorum, never changing a document,
-- a baseline or a condition, and never activating anything.
CREATE OR REPLACE FUNCTION steering_respond(p_submission uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE; cfg jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  IF NOT public.steering_can_see(s, a) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  cfg := public.steering_cfg_of(s.id);
  INSERT INTO public.steering_responses (submission_id, actor_id, kind, note, gate_ref)
  VALUES (p_submission, a, p_body->>'kind', p_body->>'note', s.gate_ref);
  IF p_body->>'kind' = 'info_request' THEN
    UPDATE public.steering_submissions SET info_requested_at = now(), updated_at = now() WHERE id = p_submission;
  ELSIF p_body->>'kind' = 'info_reply' THEN
    UPDATE public.steering_submissions SET info_requested_at = NULL, updated_at = now() WHERE id = p_submission;
  END IF;
  PERFORM public.steering_event(p_submission, s.committee_id, a, 'response_' || (p_body->>'kind'),
    jsonb_build_object('gate_ref', s.gate_ref, 'counts_in_quorum', false, 'activates', false));
  PERFORM public.steering_notify_event(p_submission, 'response_' || (p_body->>'kind'),
    public.steering_recipients(s.committee_id, ARRAY['pmo_secretary','chair','vice_chair'], ARRAY[s.presenter_id]),
    'Steering committee ' || (p_body->>'kind') || ': ' || s.title,
    p_body->>'note', cfg, extract(epoch FROM now())::bigint::text || ':' || a::text);
  RETURN public.steering_committee_json(p_submission);
END $$;

-- Connect bridge: one optional meeting created/linked from the decision file
-- itself (agenda from the file, frozen evidence refs, members/PMO/secretary/
-- observer as participants). Minutes are narrative evidence on the same file;
-- quorum, decision and stamp stay in the committee record alone.
CREATE OR REPLACE FUNCTION steering_meeting_link(p_submission uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE; cfg jsonb;
  mid uuid; agenda text; parts jsonb; mode text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission FOR UPDATE;
  IF NOT FOUND OR NOT public.steering_can_see(s, a) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  IF a <> s.presenter_id AND NOT public.app_can('settings','edit')
     AND NOT EXISTS (SELECT 1 FROM public.steering_committee_members WHERE committee_id = s.committee_id
        AND user_id = a AND role IN ('chair','vice_chair','pmo_secretary') AND status = 'active') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  cfg := public.steering_cfg_of(s.id);
  mode := coalesce(nullif(p_body->>'mode',''), nullif(cfg->>'meeting_mode',''), 'async');
  IF mode = 'async' THEN
    UPDATE public.steering_submissions SET meeting_mode = 'async', updated_at = now() WHERE id = p_submission;
    PERFORM public.steering_event(p_submission, s.committee_id, a, 'meeting_async',
      jsonb_build_object('note','voting works without a meeting'));
    RETURN public.steering_committee_json(p_submission);
  END IF;
  IF s.meeting_id IS NOT NULL AND (p_body->>'meeting_id') IS NULL THEN
    RETURN public.steering_committee_json(p_submission);
  END IF;
  IF (p_body->>'meeting_id') IS NOT NULL THEN
    mid := (p_body->>'meeting_id')::uuid;
    IF to_regclass('public.connect_meetings') IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.connect_meetings WHERE id = mid) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such Connect meeting')); END IF;
  ELSE
    IF to_regprocedure('public.meeting_create(text,text,uuid,timestamptz,timestamptz,text,text,text,jsonb)') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','connect_meetings_unavailable')); END IF;
    agenda := left('Steering committee file: ' || s.title || E'\nKind: ' || s.kind ||
      E'\nEvidence pack: ' || public.steering_pack_sha(p_submission) || E'\n' ||
      coalesce((SELECT string_agg('- ' || kind || ' ' || ref || ' ' || version_label || ' ' || sha256, E'\n')
                FROM public.steering_evidence WHERE submission_id = p_submission AND status = 'current'), '') ||
      E'\nDeviation: ' || s.deviation_summary || E'\nRisks: ' || s.risks_summary ||
      E'\nOptions: ' || s.options_summary || E'\nRecommendation: ' || s.recommendation ||
      E'\nMinutes are narrative evidence only; the committee record alone decides.', 5000);
    SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', user_id,
        'role', CASE WHEN role = 'observer' THEN 'optional' ELSE 'required' END)), '[]'::jsonb)
      INTO parts FROM (
        SELECT DISTINCT user_id, role FROM public.steering_committee_members
         WHERE committee_id = s.committee_id AND status = 'active'
           AND term_start <= current_date AND (term_end IS NULL OR term_end >= current_date)
        UNION SELECT s.presenter_id, 'presenter') t WHERE user_id <> a;
    mid := public.meeting_create(left('Steering committee: ' || s.title, 200), agenda, s.site_id,
      coalesce((p_body->>'starts_at')::timestamptz, now() + interval '1 day'),
      coalesce((p_body->>'ends_at')::timestamptz, now() + interval '1 day 1 hour'),
      coalesce(nullif(p_body->>'provider',''), CASE WHEN mode = 'physical' THEN 'none' ELSE 'other' END),
      nullif(p_body->>'join_url',''), nullif(p_body->>'location',''), parts);
  END IF;
  UPDATE public.steering_submissions SET meeting_id = mid, meeting_mode = mode, updated_at = now()
   WHERE id = p_submission;
  PERFORM public.steering_event(p_submission, s.committee_id, a, 'meeting_linked',
    jsonb_build_object('meeting_id', mid, 'mode', mode, 'pack', public.steering_pack_sha(p_submission)));
  PERFORM public.log_audit_write('steering_meeting_link','steering_submission',p_submission::text,'{}'::jsonb,
    jsonb_build_object('meeting_id', mid, 'mode', mode), btrim(p_reason));
  RETURN public.steering_committee_json(p_submission);
END $$;

-- Sync Connect minutes as narrative evidence. Minutes edited after the file
-- froze break the pack and suspend/re-present; they never create a decision.
CREATE OR REPLACE FUNCTION steering_meeting_sync(p_submission uuid, p_actor uuid) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE s public.steering_submissions%ROWTYPE; mins text; msha text; changed boolean := false;
BEGIN
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission;
  IF s.meeting_id IS NULL OR to_regclass('public.connect_meetings') IS NULL THEN RETURN false; END IF;
  SELECT minutes INTO mins FROM public.connect_meetings WHERE id = s.meeting_id;
  IF coalesce(btrim(mins), '') = '' THEN RETURN false; END IF;
  msha := encode(sha256(convert_to(btrim(mins),'UTF8')),'hex');
  IF s.minutes_pack_sha256 IS DISTINCT FROM msha THEN
    changed := s.minutes_pack_sha256 IS NOT NULL;
    UPDATE public.steering_submissions SET minutes_pack_sha256 = msha, updated_at = now() WHERE id = p_submission;
    UPDATE public.steering_evidence SET status = 'superseded'
     WHERE submission_id = p_submission AND ref = 'meeting:' || s.meeting_id::text AND status = 'current';
    INSERT INTO public.steering_evidence (submission_id, kind, ref, ref_kind, version_label, sha256, sha_computed, title, added_by)
    VALUES (p_submission, 'document', 'meeting:' || s.meeting_id::text, 'record',
      'minutes-' || left(msha, 12), msha, true, 'Connect meeting minutes (narrative evidence)', p_actor);
    PERFORM public.steering_event(p_submission, s.committee_id, p_actor, 'meeting_minutes_synced',
      jsonb_build_object('meeting_id', s.meeting_id, 'minutes_sha256', msha, 'changed_after_freeze', changed));
    IF changed THEN
      PERFORM public.steering_suspend(p_submission, p_actor, 'meeting_minutes_changed');
    END IF;
  END IF;
  RETURN changed;
END $$;

-- Follow-up tick, scheduled server-side hourly (JobsService) and runnable now
-- from the screen. Every deadline/reminder/escalation reads the frozen
-- settings snapshot; no hard-coded 3/3/30. Silence never approves.
CREATE OR REPLACE FUNCTION steering_tick() RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); reminded int := 0; escalated int := 0; warned int := 0;
  undecided int := 0; reopened int := 0; retried int := 0; ack_esc int := 0; r record; cfg jsonb; tally jsonb;
BEGIN
  -- Voting reminders before the deadline, once per round.
  FOR r IN SELECT * FROM public.steering_submissions
      WHERE stage = 'committee' AND voting_deadline IS NOT NULL LOOP
    cfg := public.steering_cfg_of(r.id);
    IF coalesce((cfg->'automation'->>'auto_follow_up')::boolean, true)
       AND r.voting_deadline > now()
       AND r.voting_deadline <= now() + make_interval(days => coalesce((cfg->>'reminder_days_before')::int, 3)) THEN
      reminded := reminded + public.steering_notify_event(r.id, 'voting_reminder',
        public.steering_recipients(r.committee_id, ARRAY['chair','vice_chair','member'], ARRAY[r.presenter_id]),
        'Steering vote reminder: ' || r.title,
        'Voting round ' || r.voting_round || ' closes ' || r.voting_deadline::text ||
          '. No response is neither approval nor abstention.',
        cfg, 'round' || r.voting_round);
      PERFORM public.steering_event(r.id, r.committee_id, a, 'voting_reminder',
        jsonb_build_object('round', r.voting_round, 'deadline', r.voting_deadline),
        'voting_reminder:' || r.id::text || ':' || r.voting_round);
    END IF;
    -- Deadline passed: quorum reached -> chair records; no quorum -> undecided,
    -- then re-present a new round or escalate per settings. Never an approval.
    IF r.voting_deadline < now() AND coalesce((cfg->'automation'->>'auto_close_round')::boolean, true) THEN
      tally := public.steering_tally(r.id, cfg);
      IF (tally->>'quorum_met')::boolean AND tally->>'supported_outcome' IS NOT NULL THEN
        reminded := reminded + public.steering_notify_event(r.id, 'decision_ready',
          public.steering_recipients(r.committee_id, ARRAY['chair','vice_chair','pmo_secretary'], ARRAY[]::uuid[]),
          'Steering decision ready: ' || r.title,
          'Quorum reached (' || (tally->>'represented') || '/' || (tally->>'needed') ||
            '); the chair records the signed decision.',
          cfg, 'round' || r.voting_round);
      ELSE
        UPDATE public.steering_submissions SET stage = 'undecided', version = version + 1, updated_at = now()
         WHERE id = r.id;
        undecided := undecided + 1;
        PERFORM public.steering_event(r.id, r.committee_id, a, 'voting_deadline_undecided',
          jsonb_build_object('round', r.voting_round, 'tally', tally,
            'pack', public.steering_pack_sha(r.id)),
          'undecided:' || r.id::text || ':' || r.voting_round);
        PERFORM public.steering_notify_event(r.id, 'round_undecided',
          public.steering_recipients(r.committee_id, ARRAY['chair','vice_chair','pmo_secretary'], ARRAY[r.presenter_id]),
          'Steering round undecided: ' || r.title,
          'Voting deadline passed without a decision. No approval, no activation.',
          cfg, 'round' || r.voting_round);
        IF coalesce(cfg->>'on_undecided','re_present') = 're_present'
           AND coalesce((cfg->'automation'->>'auto_re_present')::boolean, true)
           AND r.voting_round < coalesce((cfg->>'max_voting_rounds')::int, 3) THEN
          UPDATE public.steering_submissions SET voting_round = voting_round + 1, updated_at = now() WHERE id = r.id;
          DELETE FROM public.steering_votes WHERE submission_id = r.id;
          PERFORM public.steering_event(r.id, r.committee_id, a, 'round_re_presented',
            jsonb_build_object('from_round', r.voting_round, 'to_round', r.voting_round + 1));
          PERFORM public.steering_open_round(r.id, a);
          reopened := reopened + 1;
        ELSIF coalesce((cfg->'automation'->>'auto_escalate')::boolean, true) THEN
          UPDATE public.steering_submissions SET escalated_level = escalated_level + 1,
            escalated_at = now(), updated_at = now() WHERE id = r.id;
          escalated := escalated + 1;
          PERFORM public.steering_event(r.id, r.committee_id, a, 'escalated_undecided',
            jsonb_build_object('round', r.voting_round, 'tally', tally));
          PERFORM public.steering_notify_event(r.id, 'escalated',
            public.steering_recipients(r.committee_id, ARRAY['chair','vice_chair','sponsor','pmo_secretary'], ARRAY[r.presenter_id]),
            'Steering escalation: ' || r.title,
            'The round ended undecided and was escalated. Escalation is not an approval.',
            cfg, 'undecided:' || r.voting_round);
        END IF;
      END IF;
    END IF;
  END LOOP;
  -- Acknowledgement deadline: escalate missing presenter/PMO acknowledgement.
  FOR r IN SELECT s.* FROM public.steering_submissions s
      WHERE s.stage = 'decided' AND s.ack_deadline IS NOT NULL AND s.ack_deadline < now()
        AND s.ack_escalated_at IS NULL LOOP
    cfg := public.steering_cfg_of(r.id);
    IF coalesce((cfg->'automation'->>'auto_ack_escalation')::boolean, true)
       AND (NOT EXISTS (SELECT 1 FROM public.steering_acknowledgements ak
              WHERE ak.submission_id = r.id AND ak.level = 'presenter')
         OR NOT EXISTS (SELECT 1 FROM public.steering_acknowledgements ak
              WHERE ak.submission_id = r.id AND ak.level = 'pmo')) THEN
      UPDATE public.steering_submissions SET ack_escalated_at = now(),
        escalated_level = escalated_level + 1, escalated_at = now(), updated_at = now() WHERE id = r.id;
      ack_esc := ack_esc + 1; escalated := escalated + 1;
      PERFORM public.steering_event(r.id, r.committee_id, a, 'ack_escalated',
        jsonb_build_object('ack_deadline', r.ack_deadline),
        'ack_escalated:' || r.id::text || ':' || r.ack_deadline::text);
      PERFORM public.steering_notify_event(r.id, 'ack_escalated',
        public.steering_recipients(r.committee_id, ARRAY['chair','vice_chair','pmo_secretary','sponsor'], ARRAY[r.presenter_id]),
        'Steering acknowledgement overdue: ' || r.title,
        'Receipt was not acknowledged by ' || r.ack_deadline::text ||
          '. The decision stands; acknowledgement is escalated, not cancelled.',
        cfg, r.ack_deadline::text);
    END IF;
  END LOOP;
  -- Condition follow-up from the frozen settings, plus PMIS task sync.
  FOR r IN SELECT act.*, sub.title AS sub_title, sub.committee_id, sub.presenter_id, sub.id AS sub_id,
             (SELECT public.steering_cfg_of(sub.id)) AS cfg
      FROM public.steering_actions act
      JOIN public.steering_decisions d ON d.id = act.decision_id
      JOIN public.steering_submissions sub ON sub.id = d.submission_id
      WHERE act.status IN ('open','overdue','escalated','done') LOOP
    cfg := r.cfg;
    IF r.pmis_task_id IS NOT NULL AND to_regclass('public.task_instances') IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = r.pmis_task_id AND t.state = 'approved')
       AND r.status <> 'done' THEN
      UPDATE public.steering_actions SET status = 'done',
        evidence_note = coalesce(evidence_note, 'PMIS task approved: ' || r.pmis_task_id::text),
        updated_at = now() WHERE id = r.id;
      PERFORM public.steering_event(r.sub_id, r.committee_id, a, 'action_task_synced',
        jsonb_build_object('action_id', r.id, 'pmis_task_id', r.pmis_task_id, 'task_state', 'approved'),
        'task_synced:' || r.id::text);
      CONTINUE;
    END IF;
    IF NOT coalesce((cfg->'automation'->>'auto_follow_up')::boolean, true) THEN CONTINUE; END IF;
    IF r.due_at < now() - make_interval(days => coalesce((cfg->>'escalate_after_days')::int, 3))
       AND r.status <> 'escalated' THEN
      UPDATE public.steering_actions SET status = 'escalated', escalation_level = escalation_level + 1, updated_at = now()
        WHERE id = r.id;
      PERFORM public.steering_event(r.sub_id, r.committee_id, a, 'action_escalated',
        jsonb_build_object('action_id', r.id, 'due_at', r.due_at),
        'action_escalated:' || r.id::text || ':' || r.due_at::date::text);
      escalated := escalated + public.steering_notify_event(r.sub_id, 'action_escalated',
        public.steering_recipients(r.committee_id, ARRAY['chair','vice_chair','pmo_secretary'], ARRAY[r.owner_id, r.presenter_id]),
        'Steering action escalated: ' || r.title,
        'Overdue since ' || r.due_at::text || ' on "' || r.sub_title || '".',
        cfg, r.id::text || ':' || r.due_at::date::text);
    ELSIF r.due_at < now() AND r.status = 'open' THEN
      UPDATE public.steering_actions SET status = 'overdue', updated_at = now() WHERE id = r.id;
      reminded := reminded + public.steering_notify_event(r.sub_id, 'action_overdue',
        public.steering_recipients(r.committee_id, ARRAY[]::text[], ARRAY[r.owner_id]),
        'Steering action overdue: ' || r.title, 'Due ' || r.due_at::text || '.',
        cfg, r.id::text || ':' || r.due_at::date::text);
    ELSIF r.due_at <= now() + make_interval(days => coalesce((cfg->>'reminder_days_before')::int, 3))
       AND r.status = 'open' THEN
      reminded := reminded + public.steering_notify_event(r.sub_id, 'action_due_soon',
        public.steering_recipients(r.committee_id, ARRAY[]::text[], ARRAY[r.owner_id]),
        'Steering action due soon: ' || r.title, 'Due ' || r.due_at::text || '.',
        cfg, r.id::text || ':' || r.due_at::date::text);
    END IF;
  END LOOP;
  -- Membership expiry warnings from settings (per committee snapshot defaults).
  FOR r IN SELECT m.*, c.name_en,
             (public.steering_settings_resolve_full(m.committee_id, NULL, NULL, NULL, NULL, NULL) -> 'values') AS cfg
      FROM public.steering_committee_members m
      JOIN public.steering_committees c ON c.id = m.committee_id
      WHERE m.status = 'active' AND m.term_end IS NOT NULL LOOP
    cfg := r.cfg;
    IF r.term_end <= current_date + coalesce((cfg->>'membership_warn_days')::int, 30) THEN
      warned := warned + public.steering_notify_event(NULL, 'membership_expiring',
        public.steering_recipients(r.committee_id, ARRAY['chair','vice_chair','pmo_secretary'], ARRAY[r.user_id]),
        'Steering membership ' || CASE WHEN r.term_end < current_date THEN 'expired' ELSE 'expiring' END,
        'Membership of ' || r.name_en || ' ends ' || r.term_end::text || '; an expired member cannot vote.',
        cfg, r.committee_id::text || ':' || r.user_id::text || ':' || r.term_end::text);
    END IF;
  END LOOP;
  -- Evidence/minutes changed outside the doors: suspend and re-present.
  FOR r IN SELECT s.* FROM public.steering_submissions s
      WHERE EXISTS (SELECT 1 FROM public.steering_decisions d WHERE d.submission_id = s.id
                     AND d.status IN ('active','closed')
                     AND d.evidence_pack_sha256 <> public.steering_pack_sha(s.id)) LOOP
    PERFORM public.steering_suspend(r.id, a, 'evidence_pack_changed');
    escalated := escalated + 1;
  END LOOP;
  FOR r IN SELECT * FROM public.steering_submissions WHERE meeting_id IS NOT NULL LOOP
    PERFORM public.steering_meeting_sync(r.id, a);
  END LOOP;
  -- Safe effect retry when due; escalate after the configured attempt limit.
  FOR r IN SELECT DISTINCT decision_id, submission_id FROM public.steering_effects
      WHERE status = 'failed' AND next_retry_at IS NOT NULL AND next_retry_at <= now() LOOP
    SELECT public.steering_cfg_of(s.id) INTO cfg FROM public.steering_submissions s WHERE s.id = r.submission_id;
    IF coalesce((cfg->'automation'->>'auto_effect_retry')::boolean, true) THEN
      PERFORM public.steering_effects_deliver(r.decision_id, a);
      retried := retried + 1;
    END IF;
  END LOOP;
  FOR r IN SELECT ef.*, s.title, s.committee_id, s.presenter_id,
             (SELECT public.steering_cfg_of(s.id)) AS cfg
      FROM public.steering_effects ef JOIN public.steering_submissions s ON s.id = ef.submission_id
      WHERE ef.status = 'failed' AND ef.escalated_at IS NULL LOOP
    cfg := r.cfg;
    IF r.attempts >= coalesce((cfg->>'effect_max_attempts')::int, 5)
       AND coalesce((cfg->'automation'->>'auto_escalate_exception')::boolean, true) THEN
      UPDATE public.steering_effects SET escalated_at = now(), updated_at = now() WHERE id = r.id;
      escalated := escalated + 1;
      PERFORM public.steering_event(r.submission_id, r.committee_id, a, 'effect_delivery_escalated',
        jsonb_build_object('effect_kind', r.effect_kind, 'effect_key', r.effect_key,
          'attempts', r.attempts, 'error', r.last_error),
        'effect_escalated:' || r.effect_key);
      PERFORM public.steering_notify_event(r.submission_id, 'effect_delivery_escalated',
        public.steering_recipients(r.committee_id, ARRAY['chair','vice_chair','pmo_secretary','sponsor'], ARRAY[r.presenter_id]),
        'Steering effect delivery escalated: ' || r.title,
        'Effect ' || r.effect_kind || ' failed ' || r.attempts || ' times: ' || coalesce(r.last_error,'') ||
          '. The decision remains saved and visible; it is not closed.',
        cfg, r.effect_key);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('reminded', reminded, 'escalated', escalated, 'membership_warned', warned,
    'undecided', undecided, 're_presented', reopened, 'ack_escalated', ack_esc, 'effect_retries', retried);
END $$;

-- Verify a decision against the current evidence pack and the event chain.
CREATE OR REPLACE FUNCTION steering_chain_verify(p_submission uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE ev record; prev text := repeat('0', 64); expect text; n int := 0; ok boolean := true;
BEGIN
  FOR ev IN SELECT * FROM public.steering_events WHERE submission_id = p_submission ORDER BY seq LOOP
    n := n + 1;
    expect := encode(sha256(convert_to(
      prev || '|' || ev.seq::text || '|' || p_submission::text || '|' || ev.event || '|' ||
      coalesce(ev.actor_id::text,'') || '|' || ev.detail::text || '|' || ev.created_at::text, 'UTF8')), 'hex');
    IF ev.prev_hash IS DISTINCT FROM prev OR ev.event_hash IS DISTINCT FROM expect THEN ok := false; END IF;
    prev := coalesce(ev.event_hash, prev);
  END LOOP;
  RETURN jsonb_build_object('valid', ok, 'events', n, 'chain_head', prev);
END $$;
CREATE OR REPLACE FUNCTION steering_verify(p_submission uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE pack text := public.steering_pack_sha(p_submission); d public.steering_decisions%ROWTYPE;
  s public.steering_submissions%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission;
  IF NOT FOUND OR NOT public.steering_can_see(s, public.app_actor()) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  SELECT * INTO d FROM public.steering_decisions WHERE submission_id = p_submission
    ORDER BY created_at DESC LIMIT 1;
  RETURN jsonb_build_object('submission_id', p_submission, 'current_pack_sha256', pack,
    'decision_id', d.id, 'decision_status', d.status, 'decision_pack_sha256', d.evidence_pack_sha256,
    'outcome', d.outcome, 'effect_status', d.effect_status,
    'approved_by', CASE WHEN d.id IS NOT NULL AND d.outcome IN ('approved','approved_with_conditions')
      AND d.status IN ('active','closed') AND d.evidence_pack_sha256 = pack
      THEN 'steering_committee' ELSE NULL END,
    'assurance_level', d.assurance_level, 'trust_event', d.trust_event,
    'signature_label', CASE WHEN coalesce((d.trust_event ->> 'esign_verify_valid')::boolean, false)
      AND d.trust_event ->> 'evidence_pack_sha256' = d.evidence_pack_sha256
      THEN 'digitally_signed' ELSE 'internal_seal' END,
    'event_chain', public.steering_chain_verify(p_submission),
    'valid', (d.id IS NOT NULL AND d.status IN ('active','closed') AND d.evidence_pack_sha256 = pack));
END $$;
-- Verifiable export of the sealed event register for one decision file.
CREATE OR REPLACE FUNCTION steering_events_export(p_submission uuid) RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE s public.steering_submissions%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission;
  IF NOT FOUND OR NOT public.steering_can_see(s, public.app_actor()) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  RETURN jsonb_build_object(
    'submission_id', s.id, 'title', s.title, 'kind', s.kind, 'stage', s.stage,
    'evidence_pack_sha256', public.steering_pack_sha(p_submission),
    'chain', public.steering_chain_verify(p_submission),
    'exported_at', now(),
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('seq', ev.seq, 'event', ev.event,
        'actor_id', ev.actor_id, 'detail', ev.detail, 'prev_hash', ev.prev_hash,
        'event_hash', ev.event_hash, 'created_at', ev.created_at) ORDER BY ev.seq)
      FROM public.steering_events ev WHERE ev.submission_id = p_submission), '[]'::jsonb));
END $$;

-- Full automation: triage complete files, return deficient ones, then the tick.
-- Humans act only at decision points (vote, signed decision, acknowledgement,
-- condition evidence). Every automation flag gates its own behaviour.
CREATE OR REPLACE FUNCTION steering_automation_run() RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE triaged int := 0; returned int := 0; r record; cfg jsonb; defs text[];
BEGIN
  FOR r IN SELECT * FROM public.steering_submissions WHERE stage = 'pmo_review' LOOP
    cfg := public.steering_cfg_of(r.id);
    IF coalesce((cfg->'automation'->>'auto_triage')::boolean, true) THEN
      defs := ARRAY[]::text[];
      IF coalesce((cfg -> 'completeness' ->> 'deviation_summary')::boolean, true)
         AND r.deviation_summary = '' THEN defs := defs || ARRAY['deviation_summary']; END IF;
      IF coalesce((cfg -> 'completeness' ->> 'risks')::boolean, true)
         AND r.risks_summary = '' THEN defs := defs || ARRAY['risks']; END IF;
      IF coalesce((cfg -> 'completeness' ->> 'options')::boolean, true)
         AND r.options_summary = '' THEN defs := defs || ARRAY['options']; END IF;
      IF coalesce((cfg -> 'completeness' ->> 'recommendation')::boolean, true)
         AND r.recommendation = '' THEN defs := defs || ARRAY['recommendation']; END IF;
      IF coalesce((cfg -> 'completeness' ->> 'evidence_pinned')::boolean, true)
         AND NOT EXISTS (SELECT 1 FROM public.steering_evidence WHERE submission_id = r.id AND status = 'current')
        THEN defs := defs || ARRAY['evidence_pinned']; END IF;
      IF array_length(defs, 1) IS NULL THEN
        IF coalesce((cfg->>'require_sponsor_review')::boolean,false) THEN
          UPDATE public.steering_submissions SET stage = 'sponsor_review', deficiencies = '[]'::jsonb,
            version = version + 1, updated_at = now() WHERE id = r.id;
          PERFORM public.steering_notify_event(r.id, 'submitted',
            public.steering_recipients(r.committee_id, ARRAY['sponsor'], ARRAY[r.presenter_id]),
            'Steering sponsor review: ' || r.title, 'Auto-triage passed a complete file to sponsor review.',
            cfg, 'triage:' || r.version);
        ELSE
          UPDATE public.steering_submissions SET deficiencies = '[]'::jsonb, updated_at = now() WHERE id = r.id;
          PERFORM public.steering_open_round(r.id, public.app_actor());
        END IF;
        PERFORM public.steering_event(r.id, r.committee_id, public.app_actor(), 'auto_triaged_pass',
          jsonb_build_object('automation', true), 'auto_triage_pass:' || r.id::text || ':' || r.version);
        triaged := triaged + 1;
      ELSE
        UPDATE public.steering_submissions
           SET stage = 'returned', deficiencies = to_jsonb(defs), version = version + 1, updated_at = now()
         WHERE id = r.id;
        PERFORM public.steering_event(r.id, r.committee_id, public.app_actor(), 'auto_triaged_returned',
          jsonb_build_object('deficiencies', to_jsonb(defs)),
          'auto_triage_returned:' || r.id::text || ':' || r.version);
        PERFORM public.steering_notify_event(r.id, 'returned',
          public.steering_recipients(r.committee_id, ARRAY['pmo_secretary'], ARRAY[r.presenter_id]),
          'Steering committee file returned: ' || r.title,
          'Deficiencies: ' || array_to_string(defs, ', '), cfg, 'triage:' || r.version);
        returned := returned + 1;
      END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('auto_triaged', triaged, 'auto_returned', returned,
    'follow_up', public.steering_tick(),
    'connect_alerts_emitted', public.steering_connect_alerts_retry());
END $$;

-- Trigger: quorum reached -> chair notified once per round, decision-ready.
CREATE OR REPLACE FUNCTION steering_vote_quorum_notify() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE s public.steering_submissions%ROWTYPE; cfg jsonb; tally jsonb;
BEGIN
  SELECT * INTO s FROM public.steering_submissions WHERE id = NEW.submission_id;
  cfg := public.steering_cfg_of(s.id);
  IF NOT coalesce((cfg->'automation'->>'auto_notify')::boolean, true) THEN RETURN NEW; END IF;
  tally := public.steering_tally(s.id, cfg);
  IF (tally->>'quorum_met')::boolean THEN
    PERFORM public.steering_notify_event(s.id, 'quorum_reached',
      public.steering_recipients(s.committee_id, ARRAY['chair','vice_chair'], ARRAY[]::uuid[]),
      'Steering committee quorum reached: ' || s.title,
      'Quorum ' || (tally->>'represented') || '/' || (tally->>'needed') ||
        ' on the pinned version. The chair may record the signed decision.',
      cfg, 'round' || s.voting_round);
    PERFORM public.steering_event(s.id, s.committee_id, NULL, 'quorum_reached',
      jsonb_build_object('tally', tally), 'quorum_reached:' || s.id::text || ':' || s.voting_round);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS steering_votes_quorum_notify ON steering_votes;
CREATE TRIGGER steering_votes_quorum_notify AFTER INSERT OR UPDATE ON steering_votes
  FOR EACH ROW EXECUTE FUNCTION steering_vote_quorum_notify();

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'steering_cfg_merge(jsonb,jsonb)',
    'steering_settings_resolve_full(uuid,text,text,text,uuid,text,text)',
    'steering_settings_resolve(uuid,text,text,text)','steering_cfg_of(uuid)',
    'steering_pack_sha(uuid)','steering_member_users(uuid,text[])','steering_recipients(uuid,text[],uuid[])',
    'steering_event(uuid,uuid,uuid,text,jsonb,text)',
    'steering_notify_event(uuid,text,jsonb,text,text,jsonb,text)','steering_notify(uuid[],text,text,text)',
    'steering_delegation_calc(jsonb,text,numeric,numeric,boolean)','steering_tally(uuid,jsonb)',
    'steering_can_see(steering_submissions,uuid)','steering_committee_json(uuid)',
    'steering_committee_save(jsonb,text)','steering_settings_save(jsonb,text)',
    'steering_open_round(uuid,uuid)','steering_submit(jsonb,text)','steering_review(uuid,jsonb,text)',
    'steering_vote(uuid,jsonb,text)',
    'steering_deliver_task_effect(steering_effects,steering_submissions,jsonb)',
    'steering_deliver_baseline_effect(steering_effects,steering_submissions,jsonb,uuid)',
    'steering_effects_deliver(uuid,uuid)','steering_effects_retry(uuid,text)',
    'steering_decide(uuid,jsonb,text)','steering_suspend(uuid,uuid,text)',
    'steering_evidence_change(uuid,jsonb,text)','steering_action_close(uuid,jsonb,text)',
    'steering_acknowledge(uuid,text)','steering_escalate(uuid,jsonb,text)','steering_respond(uuid,jsonb,text)',
    'steering_meeting_link(uuid,jsonb,text)','steering_meeting_sync(uuid,uuid)',
    'steering_tick()','steering_chain_verify(uuid)','steering_verify(uuid)','steering_events_export(uuid)',
    'steering_automation_run()','steering_vote_quorum_notify()','steering_events_chain()',
    'steering_events_append_only()'] LOOP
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
      '''access_requests'', ''steering_committees'', ''steering_committee_members'', ''steering_committee_settings'', ''steering_settings_history'', ''steering_submissions'', ''steering_evidence'', ''steering_reviews'', ''steering_votes'', ''steering_decisions'', ''steering_actions'', ''steering_effects'', ''steering_events'', ''steering_acknowledgements'', ''steering_responses'', ''steering_notifications''');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('steering_committee_applied', 'setting', 'steering.committee',
        jsonb_build_object('migration', 12340, 'quorum_pct', 50, 'quorum_min', 2),
        'Migration 12340: steering committee entity, computed delegation, two-way chain, quorum/delegation/alternate/COI, signed decision and minutes bound to the evidence-pack fingerprint, idempotent PMIS-task and baseline/CCB effects with delivery-failure retry, Connect meeting bridge, hash-chained event export, scheduled automation tick (item 11).');

-- ---------------------------------------------------------------------------
-- Connect bridge (batch E, grafted into the completion): one optional formal
-- Connect meeting per quorum round + decision alert exit (alert + link only)
-- to framework channels exactly once per destination. Minutes are evidence
-- only; voting never requires the meeting; no duplicate decision/task.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS steering_meeting_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES steering_submissions (id) ON DELETE CASCADE,
  committee_id uuid NOT NULL REFERENCES steering_committees (id) ON DELETE CASCADE,
  voting_round integer NOT NULL CHECK (voting_round >= 1),
  -- No inline FK: connect_meetings is created by 2120_meetings, which replays
  -- AFTER 12340 in lexicographic order; the FK is added by the
  -- 99991_steering_connect_bridge_guard migration.
  meeting_id uuid NOT NULL UNIQUE,
  pack_sha256 text NOT NULL CHECK (pack_sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'linked' CHECK (status IN ('linked','cancelled','superseded','completed')),
  minutes_sha256 text CHECK (minutes_sha256 IS NULL OR minutes_sha256 ~ '^[0-9a-f]{64}$'),
  minutes_captured_at timestamptz,
  minutes_captured_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  idempotency_key text UNIQUE,
  created_by uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS steering_meeting_links_one_active
  ON steering_meeting_links (submission_id, voting_round) WHERE status = 'linked';
CREATE INDEX IF NOT EXISTS steering_meeting_links_submission
  ON steering_meeting_links (submission_id, voting_round);

CREATE TABLE IF NOT EXISTS steering_connect_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id uuid NOT NULL REFERENCES steering_decisions (id) ON DELETE CASCADE,
  submission_id uuid NOT NULL REFERENCES steering_submissions (id) ON DELETE CASCADE,
  event_kind text NOT NULL CHECK (event_kind IN ('steering_decision','steering_decision_suspended')),
  -- The one dedup identity of the decision event across every program
  -- (Teams/Slack/Zoom/SharePoint/calendar): consumers key on this and never
  -- re-emit a decision they already delivered under it.
  dedupe_key text NOT NULL UNIQUE CHECK (char_length(dedupe_key) BETWEEN 1 AND 200),
  outcome text NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 300),
  link text NOT NULL CHECK (char_length(link) BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','emitted','closed')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text CHECK (last_error IS NULL OR char_length(last_error) <= 300),
  emitted_at timestamptz,
  closed_reason text CHECK (closed_reason IS NULL OR char_length(closed_reason) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (decision_id, event_kind)
);
CREATE INDEX IF NOT EXISTS steering_connect_alerts_due
  ON steering_connect_alerts (status, created_at) WHERE status IN ('pending','emitted');

CREATE TABLE IF NOT EXISTS steering_connect_alert_deliveries (
  alert_id uuid NOT NULL REFERENCES steering_connect_alerts (id) ON DELETE CASCADE,
  destination_id uuid NOT NULL REFERENCES public.outbound_destinations (id) ON DELETE CASCADE,
  delivery_id uuid REFERENCES public.outbound_deliveries (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (alert_id, destination_id)
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['steering_meeting_links','steering_connect_alerts','steering_connect_alert_deliveries','steering_effects','steering_notifications','steering_settings_history'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_read', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)', t || '_read', t);
    ELSE
      EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO pmis_definer USING (true)', t || '_read', t);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON %I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON %I FOR ALL TO %s USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t,
      (SELECT string_agg(quote_ident(r), ', ') FROM unnest(ARRAY['sham_app','pmis_app','sham_migrator','pmis_migrator','sham_reset_owner','pmis_reset_owner','sham_definer','pmis_definer','sham_identity_owner','pmis_identity_owner']) AS r JOIN pg_roles ON rolname = r));
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
  END LOOP;
END $$;

-- Bridge settings with complete defaults: a stored scope may override any
-- leaf; missing leaves keep the defaults, so activation needs data only.
CREATE OR REPLACE FUNCTION steering_connect_cfg(p_cfg jsonb) RETURNS jsonb
  LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT jsonb_build_object(
      'enabled', true, 'allow_formal_meeting', true, 'meeting_required', false,
      'default_provider', 'none', 'meeting_duration_minutes', 60,
      'invite_presenter', true, 'invite_sponsor', true, 'invite_observers', true,
      'invite_alternates_delegates', true, 'minutes_as_evidence', true,
      'decision_alert_enabled', true, 'external_alert_enabled', true,
      'alert_payload', 'alert_link_only', 'alert_retry_days', 7,
      'alert_channels', jsonb_build_array('webhook','email','chat','whatsapp','sms','telegram','custom'),
      'alert_events', jsonb_build_array('steering_decision','steering_decision_suspended'))
    || coalesce(p_cfg -> 'connect_bridge', '{}'::jsonb)
    || jsonb_build_object('meeting_required', false, 'alert_payload', 'alert_link_only')
$$;

-- The entitled circle of a decision file: presenter plus active members in
-- term plus alternates/delegates of voting seats. Nobody else reads through
-- the bridge.
CREATE OR REPLACE FUNCTION steering_bridge_entitled(p_submission uuid, p_user uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
  SELECT p_user IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.steering_submissions s
    WHERE s.id = p_submission AND (
      s.presenter_id = p_user
      OR EXISTS (SELECT 1 FROM public.steering_committee_members m
        WHERE m.committee_id = s.committee_id AND m.status = 'active'
          AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)
          AND (m.user_id = p_user
            OR (m.role IN ('chair','vice_chair','member') AND (m.alternate_user_id = p_user
              OR (m.delegate_user_id = p_user AND m.delegate_from <= current_date AND m.delegate_to >= current_date)))))))
$$;

-- Schedule (or return the existing) optional formal Connect meeting for the
-- current quorum round. Repeated calls and repeated idempotency keys create
-- one meeting; replace=true cancels the old link and schedules a new one.
CREATE OR REPLACE FUNCTION steering_meeting_schedule(p_submission uuid, p_body jsonb, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE;
        cfg jsonb; bcfg jsonb; existing public.steering_meeting_links%ROWTYPE;
        parts jsonb; n_parts int; starts timestamptz; ends timestamptz; mid uuid; lid uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  cfg := public.steering_cfg_of(s.id);
  bcfg := public.steering_connect_cfg(cfg);
  IF NOT coalesce((bcfg->>'enabled')::boolean, true)
     OR NOT coalesce((bcfg->>'allow_formal_meeting')::boolean, true) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','connect_bridge_meeting_off')); END IF;
  IF s.stage <> 'committee' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','formal_meeting_only_for_the_quorum_round','stage',s.stage)); END IF;
  IF NOT public.app_can('settings','edit') AND NOT EXISTS (
      SELECT 1 FROM public.steering_committee_members m
      WHERE m.committee_id = s.committee_id AND m.user_id = a AND m.status = 'active'
        AND m.role IN ('chair','pmo_secretary')
        AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)) THEN
    RAISE EXCEPTION 'only the chair, the PMO secretary or an admin schedules the formal committee meeting'
      USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_body->>'idempotency_key' IS NOT NULL THEN
    SELECT * INTO existing FROM public.steering_meeting_links
      WHERE idempotency_key = p_body->>'idempotency_key';
    IF FOUND THEN
      IF existing.submission_id <> p_submission THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','idempotency_key_belongs_to_another_submission')); END IF;
      RETURN public.steering_committee_json(p_submission);
    END IF;
  END IF;
  SELECT * INTO existing FROM public.steering_meeting_links
    WHERE submission_id = p_submission AND voting_round = s.voting_round AND status = 'linked';
  IF FOUND AND NOT coalesce((p_body->>'replace')::boolean, false) THEN
    RETURN public.steering_committee_json(p_submission);  -- one formal meeting per round, never a duplicate
  END IF;
  starts := (p_body->>'starts_at')::timestamptz;
  IF starts IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','starts_at_required')); END IF;
  ends := coalesce((p_body->>'ends_at')::timestamptz,
    starts + make_interval(mins => least(greatest(coalesce((bcfg->>'meeting_duration_minutes')::int,60),5),1440)));
  IF ends <= starts THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','ends_at_must_be_after_starts_at')); END IF;
  -- Participants are built here from the entitled circle; the caller cannot
  -- name anyone, so scheduling can never widen read access.
  SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', u.id, 'role', u.prole) ORDER BY u.prole, u.id::text), '[]'::jsonb),
         count(*)
    INTO parts, n_parts
  FROM (
    SELECT DISTINCT ON (x.id) x.id, x.prole FROM (
      SELECT m.user_id AS id,
             CASE WHEN m.role = 'observer' THEN 'optional' ELSE 'required' END AS prole
        FROM public.steering_committee_members m
        WHERE m.committee_id = s.committee_id AND m.status = 'active'
          AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)
          AND (m.role IN ('chair','vice_chair','member','pmo_secretary')
            OR (m.role = 'sponsor' AND coalesce((bcfg->>'invite_sponsor')::boolean,true))
            OR (m.role = 'observer' AND coalesce((bcfg->>'invite_observers')::boolean,true))
            OR (m.role = 'presenter' AND coalesce((bcfg->>'invite_presenter')::boolean,true)))
      UNION ALL
      SELECT s.presenter_id, 'required'
        WHERE coalesce((bcfg->>'invite_presenter')::boolean,true)
      UNION ALL
      SELECT coalesce(m.alternate_user_id, m.delegate_user_id), 'optional'
        FROM public.steering_committee_members m
        WHERE coalesce((bcfg->>'invite_alternates_delegates')::boolean,true)
          AND m.committee_id = s.committee_id AND m.status = 'active' AND m.role IN ('chair','vice_chair','member')
          AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date)
          AND (m.alternate_user_id IS NOT NULL
            OR (m.delegate_user_id IS NOT NULL AND m.delegate_from <= current_date AND m.delegate_to >= current_date))
    ) x
    JOIN public.users usr ON usr.id = x.id AND usr.status = 'active' AND usr.deleted_at IS NULL
    WHERE x.id <> a
    ORDER BY x.id, CASE x.prole WHEN 'required' THEN 0 ELSE 1 END
  ) u;
  IF n_parts < 1 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','committee_meeting_needs_entitled_participants')); END IF;
  IF existing.id IS NOT NULL THEN
    UPDATE public.steering_meeting_links SET status = 'cancelled', updated_at = now() WHERE id = existing.id;
    UPDATE public.connect_meetings SET status = 'cancelled', cancelled_at = now(), updated_at = now()
      WHERE id = existing.meeting_id AND status = 'scheduled';
    INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
    VALUES (p_submission, s.committee_id, a, 'connect_meeting_replaced',
      jsonb_build_object('meeting_id', existing.meeting_id, 'round', s.voting_round));
  END IF;
  mid := public.meeting_create(
    left('Steering committee: ' || s.title, 200),
    'Formal steering committee meeting for quorum round ' || s.voting_round
      || '. Decision file and voting: /pmo/steering-committee?submission=' || p_submission::text
      || ' . Voting does not require this meeting. Minutes are evidence only; '
      || 'the committee screen is the sole decision place.',
    NULL, starts, ends,
    coalesce(nullif(p_body->>'provider',''), bcfg->>'default_provider', 'none'),
    nullif(btrim(coalesce(p_body->>'join_url','')), ''),
    nullif(btrim(coalesce(p_body->>'location','')), ''),
    parts);
  INSERT INTO public.steering_meeting_links
    (submission_id, committee_id, voting_round, meeting_id, pack_sha256, idempotency_key, created_by)
  VALUES (p_submission, s.committee_id, s.voting_round, mid,
          public.steering_pack_sha(p_submission), p_body->>'idempotency_key', a)
  RETURNING id INTO lid;
  INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
  VALUES (p_submission, s.committee_id, a, 'connect_meeting_linked',
    jsonb_build_object('meeting_id', mid, 'link_id', lid, 'round', s.voting_round,
      'pack', public.steering_pack_sha(p_submission), 'participants', n_parts,
      'meeting_required_for_vote', false));
  PERFORM public.log_audit_write('steering_meeting_schedule','steering_submission',p_submission::text,
    '{}'::jsonb, jsonb_build_object('meeting_id', mid, 'round', s.voting_round, 'participants', n_parts),
    btrim(p_reason));
  RETURN public.steering_committee_json(p_submission);
END $$;

-- Capture the linked meeting minutes as evidence (fingerprint only in the
-- register). Idempotent; never a vote, approval, decision or task.
CREATE OR REPLACE FUNCTION steering_meeting_minutes_capture(p_submission uuid, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); s public.steering_submissions%ROWTYPE;
        lnk public.steering_meeting_links%ROWTYPE; mins text; msha text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.steering_submissions WHERE id = p_submission;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such submission')); END IF;
  SELECT l.* INTO lnk FROM public.steering_meeting_links l
    WHERE l.submission_id = p_submission AND l.status IN ('linked','completed')
    ORDER BY l.voting_round DESC, l.created_at DESC LIMIT 1;
  IF lnk.id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','no_linked_connect_meeting')); END IF;
  IF NOT public.app_can('settings','edit') AND NOT public.steering_bridge_entitled(p_submission, a) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT minutes INTO mins FROM public.connect_meetings WHERE id = lnk.meeting_id;
  IF mins IS NULL OR btrim(mins) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','meeting_minutes_not_written_yet')); END IF;
  msha := encode(sha256(convert_to(mins, 'UTF8')), 'hex');
  IF lnk.minutes_sha256 IS DISTINCT FROM msha THEN
    UPDATE public.steering_meeting_links
      SET minutes_sha256 = msha, minutes_captured_at = now(), minutes_captured_by = a, updated_at = now()
      WHERE id = lnk.id;
    INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
    VALUES (p_submission, s.committee_id, a, 'meeting_minutes_evidence',
      jsonb_build_object('meeting_id', lnk.meeting_id, 'round', lnk.voting_round,
        'minutes_sha256', msha, 'previous_minutes_sha256', lnk.minutes_sha256,
        'evidence_only', true, 'counts_in_quorum', false, 'approval', false));
    PERFORM public.log_audit_write('steering_meeting_minutes_capture','steering_submission',p_submission::text,
      jsonb_build_object('minutes_sha256', lnk.minutes_sha256),
      jsonb_build_object('minutes_sha256', msha, 'evidence_only', true), btrim(p_reason));
  END IF;
  RETURN public.steering_committee_json(p_submission);
END $$;

-- Emit one alert to every active framework destination listening to
-- steering_decision, exactly once per destination. Returns deliveries made.
CREATE OR REPLACE FUNCTION steering_connect_alert_emit(p_alert uuid) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE al public.steering_connect_alerts%ROWTYPE; d public.steering_decisions%ROWTYPE;
        s public.steering_submissions%ROWTYPE; bcfg jsonb; dest record;
        pl jsonb; did uuid; made int := 0; any_delivery boolean;
BEGIN
  SELECT * INTO al FROM public.steering_connect_alerts WHERE id = p_alert FOR UPDATE;
  IF NOT FOUND OR al.status = 'closed' THEN RETURN 0; END IF;
  SELECT * INTO d FROM public.steering_decisions WHERE id = al.decision_id;
  SELECT * INTO s FROM public.steering_submissions WHERE id = al.submission_id;
  bcfg := public.steering_connect_cfg(
    public.steering_cfg_of(s.id));
  UPDATE public.steering_connect_alerts SET attempts = attempts + 1, updated_at = now() WHERE id = p_alert;
  IF al.event_kind = 'steering_decision' AND d.status IN ('suspended','superseded') THEN
    UPDATE public.steering_connect_alerts
      SET status = 'closed', closed_reason = 'decision_not_active', updated_at = now() WHERE id = p_alert;
    RETURN 0;
  END IF;
  IF NOT coalesce((bcfg->>'enabled')::boolean,true)
     OR NOT coalesce((bcfg->>'decision_alert_enabled')::boolean,true)
     OR NOT coalesce((bcfg->>'external_alert_enabled')::boolean,true) THEN
    UPDATE public.steering_connect_alerts SET last_error = 'connect_bridge_external_off', updated_at = now()
      WHERE id = p_alert;
    RETURN 0;
  END IF;
  IF NOT (bcfg->'alert_events' @> to_jsonb(al.event_kind)) THEN
    UPDATE public.steering_connect_alerts SET last_error = 'alert_event_not_selected', updated_at = now()
      WHERE id = p_alert;
    RETURN 0;
  END IF;
  IF NOT public.outbound_enabled_now() THEN
    UPDATE public.steering_connect_alerts SET last_error = 'outbound_framework_off', updated_at = now()
      WHERE id = p_alert;
    RETURN 0;
  END IF;
  -- Alert + link only. No rationale, minutes, evidence, amount or recipient.
  pl := jsonb_build_object('event', 'steering_decision', 'title', al.title,
    'outcome', al.outcome, 'decision_id', al.decision_id, 'submission_id', al.submission_id,
    'committee_id', s.committee_id, 'link', al.link, 'at', d.created_at, 'alert_only', true,
    'event_id', al.id, 'dedupe_key', al.dedupe_key);
  FOR dest IN SELECT * FROM public.outbound_destinations
      WHERE active AND archived_at IS NULL AND 'steering_decision' = ANY (events)
        AND (bcfg->'alert_channels' @> to_jsonb(kind)
          OR (kind LIKE 'custom\_%' AND bcfg->'alert_channels' @> '"custom"'::jsonb)) LOOP
   BEGIN
    IF EXISTS (SELECT 1 FROM public.steering_connect_alert_deliveries
        WHERE alert_id = p_alert AND destination_id = dest.id) THEN CONTINUE; END IF;
    did := NULL;
    -- notification_id is the alert ledger id: the decision alert and its
    -- suspension correction are distinct framework events, each delivered
    -- exactly once per destination.
    INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload, recipient_id)
    VALUES (dest.id, 'steering_decision', al.id, pl, d.signed_by)
    ON CONFLICT (destination_id, notification_id) DO NOTHING
    RETURNING id INTO did;
    IF did IS NULL THEN
      -- Adopt a delivery queued by an earlier partial emit; a channel that
      -- is still off writes nothing (framework gate) and stays pending.
      SELECT id INTO did FROM public.outbound_deliveries
        WHERE destination_id = dest.id AND notification_id = al.id;
      IF did IS NULL THEN CONTINUE; END IF;
    ELSE
      made := made + 1;
      IF dest.kind = 'email' THEN
        BEGIN
          PERFORM public.mail_enqueue_internal('outbound.event', dest.target, NULL,
            left(al.title, 200), al.title || E'\n' || al.link,
            'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
          UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
        EXCEPTION WHEN OTHERS THEN
          UPDATE public.outbound_deliveries SET status = 'dead', attempts = 1,
            last_error = left(SQLERRM, 300) WHERE id = did;
        END;
      END IF;
    END IF;
    INSERT INTO public.steering_connect_alert_deliveries (alert_id, destination_id, delivery_id)
    VALUES (p_alert, dest.id, did) ON CONFLICT (alert_id, destination_id) DO NOTHING;
   EXCEPTION WHEN OTHERS THEN
    -- One failing channel never blocks the others; it stays pending for the
    -- bounded retry and its failure is recorded on the ledger.
    UPDATE public.steering_connect_alerts SET last_error = left(SQLERRM, 300), updated_at = now()
      WHERE id = p_alert;
   END;
  END LOOP;
  SELECT EXISTS (SELECT 1 FROM public.steering_connect_alert_deliveries WHERE alert_id = p_alert)
    INTO any_delivery;
  UPDATE public.steering_connect_alerts
    SET status = CASE WHEN any_delivery THEN 'emitted' ELSE 'pending' END,
        emitted_at = CASE WHEN any_delivery THEN coalesce(emitted_at, now()) ELSE emitted_at END,
        last_error = CASE WHEN any_delivery THEN NULL ELSE 'no_active_destination_or_channel_off' END,
        updated_at = now()
    WHERE id = p_alert;
  RETURN made;
END $$;

-- Bounded retry from the follow-up tick: alerts whose framework destination
-- or channel is activated after the decision still exit, once per
-- destination; after the retry window the ledger closes without sending.
CREATE OR REPLACE FUNCTION steering_connect_alerts_retry() RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE al record; bcfg jsonb; made int := 0;
BEGIN
  FOR al IN SELECT a.*, s.committee_id, s.project_code, s.party_key, s.kind
      FROM public.steering_connect_alerts a
      JOIN public.steering_submissions s ON s.id = a.submission_id
      WHERE a.status IN ('pending','emitted') ORDER BY a.created_at LOOP
    bcfg := public.steering_connect_cfg(
      public.steering_cfg_of(al.submission_id));
    IF al.created_at < now() - make_interval(days =>
        least(greatest(coalesce((bcfg->>'alert_retry_days')::int,7),0),90)) THEN
      UPDATE public.steering_connect_alerts
        SET status = 'closed', closed_reason = 'alert_retry_window_elapsed', updated_at = now()
        WHERE id = al.id;
    ELSE
      BEGIN
        made := made + public.steering_connect_alert_emit(al.id);
      EXCEPTION WHEN OTHERS THEN
        UPDATE public.steering_connect_alerts
          SET last_error = left(SQLERRM, 300), updated_at = now() WHERE id = al.id;
      END;
    END IF;
  END LOOP;
  RETURN made;
END $$;

-- Decision event -> one alert ledger row -> framework emission. A delivery
-- failure never blocks or rolls back the signed decision.
CREATE OR REPLACE FUNCTION steering_decision_alert_trigger() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE s public.steering_submissions%ROWTYPE; aid uuid;
BEGIN
  SELECT * INTO s FROM public.steering_submissions WHERE id = NEW.submission_id;
  INSERT INTO public.steering_connect_alerts (decision_id, submission_id, event_kind, dedupe_key, outcome, title, link)
  VALUES (NEW.id, NEW.submission_id, 'steering_decision', 'steering_decision:' || NEW.id::text, NEW.outcome,
    left('Steering committee decision: ' || s.title || ' (' || NEW.outcome || ')', 300),
    '/pmo/steering-committee?submission=' || NEW.submission_id::text || '&decision=' || NEW.id::text)
  ON CONFLICT (decision_id, event_kind) DO NOTHING
  RETURNING id INTO aid;
  IF aid IS NOT NULL THEN
    BEGIN
      PERFORM public.steering_connect_alert_emit(aid);
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.steering_connect_alerts SET last_error = left(SQLERRM, 300), updated_at = now()
        WHERE id = aid;
    END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS steering_decisions_connect_alert ON steering_decisions;
CREATE TRIGGER steering_decisions_connect_alert AFTER INSERT ON steering_decisions
  FOR EACH ROW EXECUTE FUNCTION steering_decision_alert_trigger();

-- Suspension after emission sends one correction alert on the same event;
-- suspension before emission closes the pending alert unsent.
CREATE OR REPLACE FUNCTION steering_decision_suspend_alert_trigger() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE s public.steering_submissions%ROWTYPE; aid uuid; was_emitted boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.steering_connect_alerts a
      JOIN public.steering_connect_alert_deliveries ad ON ad.alert_id = a.id
      WHERE a.decision_id = NEW.id AND a.event_kind = 'steering_decision') INTO was_emitted;
  IF NOT was_emitted THEN
    UPDATE public.steering_connect_alerts
      SET status = 'closed', closed_reason = 'decision_suspended_before_alert', updated_at = now()
      WHERE decision_id = NEW.id AND event_kind = 'steering_decision' AND status IN ('pending','emitted');
    RETURN NEW;
  END IF;
  SELECT * INTO s FROM public.steering_submissions WHERE id = NEW.submission_id;
  INSERT INTO public.steering_connect_alerts (decision_id, submission_id, event_kind, dedupe_key, outcome, title, link)
  VALUES (NEW.id, NEW.submission_id, 'steering_decision_suspended', 'steering_decision_suspended:' || NEW.id::text, 'suspended',
    left('Steering committee decision suspended: ' || s.title, 300),
    '/pmo/steering-committee?submission=' || NEW.submission_id::text || '&decision=' || NEW.id::text)
  ON CONFLICT (decision_id, event_kind) DO NOTHING
  RETURNING id INTO aid;
  IF aid IS NOT NULL THEN
    BEGIN
      PERFORM public.steering_connect_alert_emit(aid);
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.steering_connect_alerts SET last_error = left(SQLERRM, 300), updated_at = now()
        WHERE id = aid;
    END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS steering_decisions_suspend_alert ON steering_decisions;
CREATE TRIGGER steering_decisions_suspend_alert AFTER UPDATE OF status ON steering_decisions
  FOR EACH ROW WHEN (OLD.status IN ('active','closed') AND NEW.status = 'suspended')
  EXECUTE FUNCTION steering_decision_suspend_alert_trigger();

-- Minutes written in Connect are captured automatically as evidence.
CREATE OR REPLACE FUNCTION steering_meeting_minutes_trigger() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE lnk public.steering_meeting_links%ROWTYPE; msha text;
BEGIN
  SELECT * INTO lnk FROM public.steering_meeting_links
    WHERE meeting_id = NEW.id AND status IN ('linked','completed','superseded');
  IF lnk.id IS NULL OR NEW.minutes IS NULL OR btrim(NEW.minutes) = '' THEN RETURN NEW; END IF;
  msha := encode(sha256(convert_to(NEW.minutes, 'UTF8')), 'hex');
  IF lnk.minutes_sha256 IS DISTINCT FROM msha THEN
    UPDATE public.steering_meeting_links
      SET minutes_sha256 = msha, minutes_captured_at = now(),
          minutes_captured_by = NEW.minutes_by, updated_at = now()
      WHERE id = lnk.id;
    INSERT INTO public.steering_events (submission_id, committee_id, actor_id, event, detail)
    VALUES (lnk.submission_id, lnk.committee_id, NEW.minutes_by, 'meeting_minutes_evidence',
      jsonb_build_object('meeting_id', NEW.id, 'round', lnk.voting_round,
        'minutes_sha256', msha, 'previous_minutes_sha256', lnk.minutes_sha256,
        'evidence_only', true, 'counts_in_quorum', false, 'approval', false));
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.connect_meetings') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS steering_meeting_minutes_capture ON public.connect_meetings;
    CREATE TRIGGER steering_meeting_minutes_capture AFTER UPDATE OF minutes ON public.connect_meetings
      FOR EACH ROW EXECUTE FUNCTION steering_meeting_minutes_trigger();
  END IF;
END $$;

-- Cancelling the meeting in Connect unlinks the round; voting continues
-- without a meeting, unchanged.
CREATE OR REPLACE FUNCTION steering_meeting_cancel_trigger() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE lnk public.steering_meeting_links%ROWTYPE;
BEGIN
  SELECT * INTO lnk FROM public.steering_meeting_links
    WHERE meeting_id = NEW.id AND status = 'linked';
  IF lnk.id IS NULL THEN RETURN NEW; END IF;
  UPDATE public.steering_meeting_links SET status = 'cancelled', updated_at = now() WHERE id = lnk.id;
  INSERT INTO public.steering_events (submission_id, committee_id, event, detail)
  VALUES (lnk.submission_id, lnk.committee_id, 'connect_meeting_cancelled',
    jsonb_build_object('meeting_id', NEW.id, 'round', lnk.voting_round, 'vote_without_meeting', true));
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.connect_meetings') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS steering_meeting_cancel_sync ON public.connect_meetings;
    CREATE TRIGGER steering_meeting_cancel_sync AFTER UPDATE OF status ON public.connect_meetings
      FOR EACH ROW WHEN (OLD.status = 'scheduled' AND NEW.status = 'cancelled')
      EXECUTE FUNCTION steering_meeting_cancel_trigger();
  END IF;
END $$;

-- No read expansion: only the entitled circle (and the organizer) may ever
-- sit in a linked formal meeting, even through the Connect screens.
CREATE OR REPLACE FUNCTION steering_meeting_participant_guard() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE lnk public.steering_meeting_links%ROWTYPE; organizer uuid;
BEGIN
  SELECT * INTO lnk FROM public.steering_meeting_links
    WHERE meeting_id = NEW.meeting_id AND true;
  IF lnk.id IS NULL THEN RETURN NEW; END IF;
  SELECT created_by INTO organizer FROM public.connect_meetings WHERE id = NEW.meeting_id;
  IF NEW.user_id = organizer OR public.steering_bridge_entitled(lnk.submission_id, NEW.user_id) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'steering_meeting_participants_are_committee_only'
    USING ERRCODE = 'insufficient_privilege';
END $$;
DO $$ BEGIN
  IF to_regclass('public.connect_meeting_participants') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS steering_meeting_participant_guard ON public.connect_meeting_participants;
    CREATE TRIGGER steering_meeting_participant_guard BEFORE INSERT ON public.connect_meeting_participants
      FOR EACH ROW EXECUTE FUNCTION steering_meeting_participant_guard();
  END IF;
END $$;

-- No duplicate decision/task: a linked formal meeting refuses Connect
-- meeting-decisions; the signed steering decision is the sole record and
-- its conditions/tasks are generated once, there.
CREATE OR REPLACE FUNCTION steering_meeting_decision_guard() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.steering_meeting_links WHERE meeting_id = NEW.meeting_id) THEN
    RAISE EXCEPTION 'steering_decision_is_the_sole_record_use_committee_screen'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.connect_meeting_decisions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS steering_meeting_decision_guard ON public.connect_meeting_decisions;
    CREATE TRIGGER steering_meeting_decision_guard BEFORE INSERT ON public.connect_meeting_decisions
      FOR EACH ROW EXECUTE FUNCTION steering_meeting_decision_guard();
  END IF;
END $$;

-- The framework event catalogue learns steering_decision, and a chat
-- destination (Slack/Teams incoming webhook) may listen to it: the payload
-- is alert + link only, which is exactly what chat carries.
DO $$ DECLARE def text; BEGIN
  IF to_regprocedure('public.outbound_event_kinds()') IS NOT NULL THEN
    def := pg_get_functiondef('public.outbound_event_kinds()'::regprocedure);
    IF position('''steering_decision''' IN def) = 0 THEN
      IF position(']::text[]' IN def) = 0 THEN
        RAISE EXCEPTION 'outbound_event_kinds(): the end of the list was not found'; END IF;
      EXECUTE replace(def, ']::text[]', ', ''steering_decision'']::text[]');
    END IF;
  END IF;
END $$;
DO $$ BEGIN
  IF to_regclass('public.outbound_destinations') IS NOT NULL THEN
    ALTER TABLE public.outbound_destinations DROP CONSTRAINT IF EXISTS outbound_destinations_chat_events_chk;
    ALTER TABLE public.outbound_destinations ADD CONSTRAINT outbound_destinations_chat_events_chk
      CHECK (kind <> 'chat' OR events <@ ARRAY['approval_due','sla_escalation','steering_decision']::text[]);
  END IF;
END $$;
DO $$ DECLARE def text; anchor text; BEGIN
  IF to_regprocedure('public.admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[])') IS NOT NULL THEN
    def := pg_get_functiondef('public.admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[])'::regprocedure);
    anchor := 'ELSIF p_kind = ''chat'' AND EXISTS (SELECT 1 FROM unnest(ev) e WHERE e NOT IN (''approval_due'', ''sla_escalation'')) THEN';
    IF position('steering_decision' IN def) = 0 AND position(anchor IN def) > 0 THEN
      def := replace(def, anchor,
        'ELSIF p_kind = ''chat'' AND EXISTS (SELECT 1 FROM unnest(ev) e WHERE e NOT IN (''approval_due'', ''sla_escalation'', ''steering_decision'')) THEN');
      def := replace(def, 'A chat destination takes approval_due and sla_escalation only.',
        'A chat destination takes approval_due, sla_escalation and steering_decision only.');
      EXECUTE def;
    END IF;
  END IF;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'steering_connect_cfg(jsonb)','steering_bridge_entitled(uuid,uuid)',
    'steering_meeting_schedule(uuid,jsonb,text)','steering_meeting_minutes_capture(uuid,text)',
    'steering_connect_alert_emit(uuid)','steering_connect_alerts_retry()',
    'steering_decision_alert_trigger()','steering_decision_suspend_alert_trigger()',
    'steering_meeting_minutes_trigger()','steering_meeting_cancel_trigger()',
    'steering_meeting_participant_guard()','steering_meeting_decision_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION steering_meeting_schedule(uuid,jsonb,text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION steering_meeting_minutes_capture(uuid,text) TO pmis_app;
  END IF;
END $$;

DO $$ DECLARE def text; t text; BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  FOREACH t IN ARRAY ARRAY['steering_meeting_links','steering_connect_alerts','steering_connect_alert_deliveries','steering_effects','steering_notifications','steering_settings_history'] LOOP
    IF position('''' || t || '''' IN def) = 0 AND position('''steering_responses''' IN def) > 0 THEN
      def := replace(def, '''steering_responses''', '''steering_responses'', ''' || t || '''');
    END IF;
  END LOOP;
  EXECUTE def;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('steering_connect_bridge_applied', 'setting', 'steering.committee',
        jsonb_build_object('migration', 12340, 'bridge', 'connect_meeting_and_external_decision_alert'),
        'Migration 12340 Connect bridge: optional formal Connect meeting per quorum round, minutes as evidence only, vote without meeting, decision event exits alert+link to framework channels exactly once per destination, no duplicate decision/task, no read expansion.');

-- Trust activation (quota 3): committee activation test + wipe. The committee
-- itself is internal (settings + members + enabled switch above PMO); the only
-- external secret lives in the outbound destination that carries the alert,
-- so wipe here clears the Connect-bridge external alert configuration and
-- deactivates it, never the committee history, decisions or evidence.
CREATE OR REPLACE FUNCTION steering_activation_test() RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); committees int; enabled_committees int; chairs int; pending int;
  reasons text[] := '{}';
BEGIN
  IF a IS NULL OR NOT public.app_can('settings','edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT count(*), count(*) FILTER (WHERE enabled) INTO committees, enabled_committees FROM public.steering_committees;
  SELECT count(*) INTO chairs FROM public.steering_committee_members m
    JOIN public.steering_committees c ON c.id = m.committee_id
   WHERE c.enabled AND m.role = 'chair' AND m.status = 'active'
     AND m.term_start <= current_date AND (m.term_end IS NULL OR m.term_end >= current_date);
  SELECT count(*) INTO pending FROM public.steering_submissions WHERE stage = 'committee';
  -- Real reasons, shown on the screen also when ok=false (act25).
  IF committees = 0 THEN reasons := reasons || ARRAY['no_committee']; END IF;
  IF committees > 0 AND enabled_committees = 0 THEN reasons := reasons || ARRAY['no_enabled_committee']; END IF;
  IF enabled_committees > 0 AND chairs < enabled_committees
    THEN reasons := reasons || ARRAY['enabled_committee_without_active_chair']; END IF;
  RETURN jsonb_build_object(
    'ok', enabled_committees > 0 AND chairs >= enabled_committees,
    'reasons', to_jsonb(reasons),
    'committees', committees, 'enabled_committees', enabled_committees,
    'active_chairs', chairs, 'pending_at_committee', pending,
    'report_ready', true,
    'open_follow_up_actions', (SELECT count(*) FROM public.steering_actions
      WHERE status IN ('open','overdue','escalated')),
    'risk_escalations', (SELECT count(*) FROM public.steering_submissions
      WHERE stage NOT IN ('decided','withdrawn')
        AND (kind = 'risk' OR escalated_level > 0)),
    'settings', (public.steering_settings_resolve_full(NULL, NULL, NULL, NULL, NULL, NULL) -> 'values'),
    'tested_at', now());
END $$;
CREATE OR REPLACE FUNCTION steering_activation_wipe(p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); wiped int;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings','edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  UPDATE public.steering_committee_settings
     SET config = (config - 'connect_bridge') || jsonb_build_object('connect_bridge',
           jsonb_build_object('enabled', false, 'external_alert_enabled', false,
                              'decision_alert_enabled', false, 'alert_channels', '[]'::jsonb)),
         version = version + 1, updated_by = a, updated_at = now()
   WHERE config ? 'connect_bridge';
  GET DIAGNOSTICS wiped = ROW_COUNT;
  PERFORM public.steering_event(NULL, NULL, a, 'activation_wiped',
    jsonb_build_object('settings_rows', wiped, 'external_alert', 'deactivated'));
  PERFORM public.log_audit_write('steering_activation_wipe','setting','steering.committee',
    '{}'::jsonb, jsonb_build_object('settings_rows', wiped), btrim(p_reason));
  RETURN jsonb_build_object('wiped', true, 'deactivated', true, 'settings_rows', wiped,
    'note', 'External alert configuration cleared; committee, decisions and evidence are kept. The outbound destination secret is wiped in outbound settings.');
END $$;
-- Clear a committee from the screen (act25): scoped settings are deleted and
-- the committee is disabled; only a committee with no submissions at all is
-- deleted outright. Historical submissions, decisions and evidence are kept.
CREATE OR REPLACE FUNCTION steering_committee_clear(p_committee uuid, p_reason text) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $$
DECLARE a uuid := public.app_actor(); subs int; decs int; ev int; wiped int; deleted boolean := false;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings','edit') THEN RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_committee IS NULL OR NOT EXISTS (SELECT 1 FROM public.steering_committees WHERE id = p_committee) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','no such committee'));
  END IF;
  SELECT count(*) INTO subs FROM public.steering_submissions WHERE committee_id = p_committee;
  SELECT count(*) INTO decs FROM public.steering_decisions d
    JOIN public.steering_submissions s ON s.id = d.submission_id WHERE s.committee_id = p_committee;
  SELECT count(*) INTO ev FROM public.steering_evidence e
    JOIN public.steering_submissions s ON s.id = e.submission_id WHERE s.committee_id = p_committee;
  DELETE FROM public.steering_committee_settings WHERE committee_id = p_committee;
  GET DIAGNOSTICS wiped = ROW_COUNT;
  INSERT INTO public.steering_settings_history (settings_id, committee_id, scope, before_config, after_config, actor_id, reason)
  VALUES (NULL, p_committee, jsonb_build_object('layer','committee_clear'), NULL, '{}'::jsonb, a, btrim(p_reason));
  IF subs = 0 THEN
    DELETE FROM public.steering_committees WHERE id = p_committee;
    deleted := true;
  ELSE
    UPDATE public.steering_committees SET enabled = false, updated_at = now() WHERE id = p_committee;
  END IF;
  PERFORM public.steering_event(NULL, CASE WHEN deleted THEN NULL ELSE p_committee END, a, 'committee_cleared',
    jsonb_build_object('committee_id', p_committee, 'deleted', deleted, 'settings_rows', wiped,
      'submissions_kept', subs, 'decisions_kept', decs, 'evidence_kept', ev));
  PERFORM public.log_audit_write('steering_committee_clear','steering_committee',p_committee::text,
    '{}'::jsonb, jsonb_build_object('deleted', deleted, 'settings_rows', wiped,
      'submissions_kept', subs, 'decisions_kept', decs, 'evidence_kept', ev), btrim(p_reason));
  RETURN jsonb_build_object('wiped', true, 'committee_deleted', deleted,
    'committee_disabled', NOT deleted, 'settings_rows', wiped,
    'submissions_kept', subs, 'decisions_kept', decs, 'evidence_kept', ev,
    'note', 'Committee settings cleared; historical submissions, decisions and evidence are kept.');
END $$;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['steering_activation_test()','steering_activation_wipe(text)','steering_committee_clear(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;


-- 12340: the steering committee is its own side-menu entry above PMO. Register both home screens in the catalogue so a
-- saved layout holding them validates (the pmo row was missing: PMO-01 was web-only); ord keeps committee before PMO.
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('steering_committee', 'home', 269, '12340'),
  ('pmo', 'home', 270, '12340')
ON CONFLICT (key) DO NOTHING;
