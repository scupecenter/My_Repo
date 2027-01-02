-- 12083_plc_initiation_steering: INIT-01 one initiation card/package,
-- INIT-08 Steering Committee as an actual project formation, and the #3916
-- governance part of INIT-07 (decisions 317-320). One system, no parallel
-- methodology and no compliance claim: existing projects/project_members,
-- real Users/roles/permission grid, plc22 settings/events/outbox/audit.
-- Sponsor primary = Executive functionally; PMO Controlling by default,
-- Directive only by explicit Admin settings activation and never a bypass.
-- AI/Ask rows are Drafts only: no approval/send/activation/evidence change.
-- INIT-08 audit hardening: stored policy governs quorum/majority/veto/
-- deputy/cadence/tolerances (lower settings layers tighten only, user layer
-- never carries governance); PMO/Admin/secretary/observer/PM never vote;
-- every committee decision binds live gate/quorum-policy reads, live
-- evidence/Business Case/Charter records and owned follow-ups; exception
-- numbers match package/policy tolerance and a live forecast owner record
-- with escalation recorded before commitment; attendance is per seat
-- (member or named deputy); triggers enqueue deduplicated outbox notices.

-- Lexical migration order (LC_ALL=C sort in CI and the installer) applies
-- this 12xxx migration before the 7xxx/9xxx carriers that create projects
-- (9643), project_members (7226), approval_quorum_policies (9124) and
-- pmo_stage_gate_decisions (9795). Foreign keys to those tables are
-- late-bound in 9796_pmo_path_late_binding, and function bodies that read
-- them are created without body validation; the full test suite exercises
-- every body after all migrations are applied.
SET check_function_bodies = off;

CREATE TABLE IF NOT EXISTS public.plc22_initiation_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid, -- FK to public.projects late-bound in 9796 (lexical order: 12083 runs before 9643 creates projects)
  code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','returned','in_review','approved_inactive','active','suspended','closed','benefits','cancelled')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  deficiencies jsonb NOT NULL DEFAULT '[]'::jsonb,
  fingerprint text,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  idempotency_key text,
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  submitted_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  submitted_at timestamptz,
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  activated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  activated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS plc22_initiation_idem_idx
  ON public.plc22_initiation_packages (created_by, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS plc22_initiation_status_idx
  ON public.plc22_initiation_packages (status, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.plc22_initiation_assignments (
  package_id uuid NOT NULL REFERENCES public.plc22_initiation_packages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  role_code text NOT NULL,
  scope_kind text NOT NULL DEFAULT 'project' CHECK (scope_kind IN
    ('system','organization','portfolio','project','stage','work_package','record')),
  scope_id text NOT NULL DEFAULT '',
  actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_primary boolean NOT NULL DEFAULT false,
  deputy_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  valid_from timestamptz,
  valid_to timestamptz,
  authority jsonb NOT NULL DEFAULT '{}'::jsonb,
  conflict_declared boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','ended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (package_id, user_id, role_code, scope_kind, scope_id),
  CHECK (deputy_user_id IS NULL OR deputy_user_id <> user_id),
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS plc22_initiation_one_primary_sponsor_idx
  ON public.plc22_initiation_assignments (package_id)
  WHERE role_code = 'executive_sponsor' AND is_primary AND status = 'active';

CREATE TABLE IF NOT EXISTS public.plc22_steering_committees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL UNIQUE REFERENCES public.plc22_initiation_packages(id) ON DELETE CASCADE,
  project_id uuid, -- FK to public.projects late-bound in 9796 (lexical order: 12083 runs before 9643 creates projects)
  status text NOT NULL DEFAULT 'forming' CHECK (status IN ('forming','formed','active','dissolved','archived')),
  chair_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  secretary_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  quorum_percent integer NOT NULL DEFAULT 50 CHECK (quorum_percent BETWEEN 1 AND 100),
  majority_rule text NOT NULL DEFAULT 'simple_majority_of_eligible_votes',
  meeting_cadence text NOT NULL DEFAULT 'monthly_and_exception',
  authority jsonb NOT NULL DEFAULT '{}'::jsonb,
  formed_at timestamptz,
  dissolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.plc22_steering_members (
  committee_id uuid NOT NULL REFERENCES public.plc22_steering_committees(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  interest text NOT NULL CHECK (interest IN
    ('executive','senior_user','senior_supplier','finance','risk','quality','operations','contractor','member')),
  deputy_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  voting boolean NOT NULL DEFAULT true,
  veto boolean NOT NULL DEFAULT false,
  delegation jsonb NOT NULL DEFAULT '{}'::jsonb,
  conflict_declared boolean NOT NULL DEFAULT false,
  valid_from timestamptz,
  valid_to timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','ended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (committee_id, user_id, interest),
  CHECK (deputy_user_id IS NULL OR deputy_user_id <> user_id),
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS plc22_steering_one_executive_idx
  ON public.plc22_steering_members (committee_id)
  WHERE interest = 'executive' AND status = 'active';

CREATE TABLE IF NOT EXISTS public.plc22_steering_meetings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_id uuid NOT NULL REFERENCES public.plc22_steering_committees(id) ON DELETE CASCADE,
  package_id uuid NOT NULL REFERENCES public.plc22_initiation_packages(id) ON DELETE CASCADE,
  title text NOT NULL,
  scheduled_at timestamptz NOT NULL,
  agenda jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','held','cancelled')),
  minutes text,
  minutes_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  minutes_at timestamptz,
  pack jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (package_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS public.plc22_steering_attendance (
  meeting_id uuid NOT NULL REFERENCES public.plc22_steering_meetings(id) ON DELETE CASCADE,
  seat_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  present boolean NOT NULL DEFAULT false,
  conflict_declared boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (meeting_id, seat_user_id)
);
-- Live votes: each row is cast by its authenticated voter (or the named
-- deputy inside a limited delegation). Nobody records votes for others.
CREATE TABLE IF NOT EXISTS public.plc22_steering_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  committee_id uuid NOT NULL REFERENCES public.plc22_steering_committees(id) ON DELETE CASCADE,
  package_id uuid NOT NULL REFERENCES public.plc22_initiation_packages(id) ON DELETE CASCADE,
  kind text NOT NULL,
  subject_ref text NOT NULL,
  voter_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  on_behalf_of uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  vote text NOT NULL CHECK (vote IN ('approve','reject','abstain','veto','recused')),
  reason text,
  meeting_id uuid REFERENCES public.plc22_steering_meetings(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (committee_id, kind, subject_ref, on_behalf_of)
);
CREATE TABLE IF NOT EXISTS public.plc22_initiation_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES public.plc22_initiation_packages(id) ON DELETE CASCADE,
  committee_id uuid REFERENCES public.plc22_steering_committees(id) ON DELETE SET NULL,
  kind text NOT NULL,
  subject_ref text,
  meeting_id uuid REFERENCES public.plc22_steering_meetings(id) ON DELETE SET NULL,
  gate_decision_id uuid, -- FK to public.pmo_stage_gate_decisions late-bound in 9796 (9795 runs after 12083 lexically)
  quorum_policy_id uuid, -- FK to public.approval_quorum_policies late-bound in 9796 (9124 runs after 12083 lexically)
  pack jsonb NOT NULL DEFAULT '{}'::jsonb,
  decision text NOT NULL,
  reason text NOT NULL,
  votes jsonb NOT NULL DEFAULT '[]'::jsonb,
  quorum jsonb NOT NULL DEFAULT '{}'::jsonb,
  links jsonb NOT NULL DEFAULT '[]'::jsonb,
  follow_ups jsonb NOT NULL DEFAULT '[]'::jsonb,
  decided_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  decided_at timestamptz NOT NULL DEFAULT now(),
  idempotency_key text,
  UNIQUE (package_id, idempotency_key)
);
CREATE TABLE IF NOT EXISTS public.plc22_initiation_ai_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES public.plc22_initiation_packages(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','reviewed','applied_to_draft','rejected','undone')),
  changes jsonb NOT NULL DEFAULT '[]'::jsonb,
  diff jsonb NOT NULL DEFAULT '[]'::jsonb,
  base_version integer NOT NULL,
  undo_payload jsonb,
  reviewed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  applied_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  applied_at timestamptz,
  idempotency_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (package_id, actor_id, idempotency_key)
);

DO $$ DECLARE t text; app_roles text; BEGIN
  FOREACH t IN ARRAY ARRAY['plc22_initiation_packages','plc22_initiation_assignments',
    'plc22_steering_committees','plc22_steering_members',
    'plc22_steering_meetings','plc22_steering_attendance','plc22_steering_votes',
    'plc22_initiation_decisions','plc22_initiation_ai_drafts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer_read', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)', t || '_definer_read', t);
      EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    ELSE
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO pmis_definer USING (true)', t || '_definer_read', t);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    -- Revoke from both app roles in one statement: app_grants.sql grants sham_app
    -- directly, so naming only pmis_app would leave sham_app's grant in place.
    SELECT string_agg(rolname, ', ') INTO app_roles
      FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
    IF app_roles IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, app_roles);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
  END LOOP;
END $$;

-- data reset classification (0152), tolerant idempotent patch
DO $$ DECLARE def text; BEGIN
  BEGIN def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  EXCEPTION WHEN OTHERS THEN RETURN; END;
  IF position('''plc22_initiation_packages''' IN def) = 0 AND position('''alert_rule_fires''' IN def) > 0 THEN
    def := replace(def, '''alert_rule_fires''', '''alert_rule_fires'', ''plc22_initiation_packages'', ''plc22_initiation_assignments'', ''plc22_steering_committees'', ''plc22_steering_members'', ''plc22_steering_meetings'', ''plc22_steering_attendance'', ''plc22_steering_votes'', ''plc22_initiation_decisions'', ''plc22_initiation_ai_drafts''');
  END IF;
  EXECUTE def;
END $$;

-- INIT-08 audit hardening: stored policy is authoritative. Committee policy
-- columns snapshot the stored plc22.creation initiation policy at formation;
-- payload quorum/majority/cadence/veto/deputy values never govern.
ALTER TABLE public.plc22_steering_committees
  ADD COLUMN IF NOT EXISTS veto_interests jsonb NOT NULL DEFAULT '["executive"]'::jsonb,
  ADD COLUMN IF NOT EXISTS deputy_may_vote boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS policy jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS next_meeting_at timestamptz;
ALTER TABLE public.plc22_outbox
  ADD COLUMN IF NOT EXISTS dedupe_key text;
CREATE UNIQUE INDEX IF NOT EXISTS plc22_outbox_dedupe_idx
  ON public.plc22_outbox (dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.plc22_initiation_policy_defaults() RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$ SELECT '{
  "enabled": true, "pmoMode": "controlling", "directiveAdminActivated": false,
  "customRoles": [],
  "steeringRequiredFor": {"sizes": ["large"], "risks": ["high", "critical"], "types": ["strategic", "program"]},
  "businessCaseRequiredFor": {"sizes": ["medium", "large"], "risks": ["medium", "high", "critical"], "types": ["delivery", "program", "strategic", "operations"]},
  "charterRequired": true, "sponsorDeputyRequired": true,
  "seniorUserRequiredWhenSteering": true, "seniorSupplierRequiredWhenSteering": true,
  "assuranceRequiredFor": {"sizes": ["large"], "risks": ["high", "critical"]},
  "qualityRequired": true, "financeRequired": true, "acceptanceRequired": true,
  "operationsRequiredFor": {"types": ["delivery", "operations", "program"]},
  "contractorRequiredWhenExternal": true,
  "quorumPercent": 50, "majorityRule": "simple_majority_of_eligible_votes",
  "vetoInterests": ["executive"], "conflictRecusal": true, "deputyMayVote": true,
  "delegationLimitsRequired": true, "secretaryRequiredWhenSteering": true,
  "minutesIsDecision": false, "liveVotesOnly": true, "silenceIsApproval": false,
  "reviewDeadlineDays": 10, "escalationAfterDays": 3,
  "meetingCadence": "monthly_and_exception", "meetingCadenceDays": 30,
  "decisionPackLeadDays": 3, "minutesDueDays": 2,
  "followUpsRequiredFor": ["initiation_package", "business_case", "charter",
    "stage_gate", "exception", "closure", "benefits", "steering"],
  "defaultQuorumPolicyId": null, "exceptionEscalationRequired": true,
  "authorityLimits": {"costPct": 5, "scheduleDays": 14, "scopeChange": "board",
    "qualityWaiver": "board", "benefitShortfallPct": 5},
  "tolerances": {
    "project": {"costPct": 10, "scheduleDays": 30, "benefitShortfallPct": 10, "riskExposure": "high"},
    "stage": {"costPct": 5, "scheduleDays": 14, "benefitShortfallPct": 5, "riskExposure": "medium"},
    "workPackage": {"costPct": 2, "scheduleDays": 5, "benefitShortfallPct": 0, "riskExposure": "low"}},
  "ai": {"enabled": true, "draftOnly": true, "requireSources": true,
    "requireConfidence": true, "partialDiff": true, "undoBeforeApproval": true,
    "surfaces": ["initiation_card", "steering_committee", "pmo_dashboard",
      "business_case", "charter", "gate", "acceptance", "closure", "benefits"],
    "forbidden": ["approve", "reject", "send", "activate", "publish",
      "verify_evidence", "change_evidence", "commit"]},
  "traceRequired": ["requirement", "acceptance", "gate", "closure", "benefit"]
}'::jsonb $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_majority_rank(p_rule text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE p_rule
  WHEN 'simple_majority_of_eligible_votes' THEN 1
  WHEN 'simple_majority_of_quorum_base' THEN 2
  WHEN 'two_thirds_of_eligible_votes' THEN 3
  WHEN 'two_thirds_of_quorum_base' THEN 4
  WHEN 'unanimous_of_eligible_votes' THEN 5 ELSE 0 END $$;

-- Meeting frequency: a lower layer may meet more often, never less.
CREATE OR REPLACE FUNCTION public.plc22_initiation_cadence_rank(p_cadence text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE p_cadence
  WHEN 'exception_only' THEN 0 WHEN 'quarterly' THEN 1 WHEN 'monthly' THEN 2
  WHEN 'monthly_and_exception' THEN 3 WHEN 'weekly' THEN 4 ELSE -1 END $$;

-- PMO oversight strength: a lower layer may strengthen, never weaken.
CREATE OR REPLACE FUNCTION public.plc22_initiation_pmo_mode_rank(p_mode text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE p_mode
  WHEN 'supportive' THEN 0 WHEN 'controlling' THEN 1 WHEN 'strategic' THEN 2
  WHEN 'directive' THEN 3 ELSE -1 END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_authority_rank(p_authority text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE p_authority
  WHEN 'project_manager' THEN 0 WHEN 'pm' THEN 0 WHEN 'pmo' THEN 1
  WHEN 'sponsor' THEN 2 WHEN 'board' THEN 3 ELSE -1 END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_risk_rank(p_risk text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE p_risk
  WHEN 'low' THEN 0 WHEN 'medium' THEN 1 WHEN 'high' THEN 2
  WHEN 'critical' THEN 3 ELSE 99 END $$;

-- Deep completion of a partial stored initiation document: every nested
-- key completes from the document itself first and the code defaults
-- second, so a partial layer (authorityLimits with only costPct,
-- tolerances with one level, ai with only enabled) never drops a sibling
-- key and never relaxes a constraint by omission. Exact mirror of the
-- TypeScript completeInitiationPolicy.
CREATE OR REPLACE FUNCTION public.plc22_initiation_policy_complete(p_doc jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE d jsonb := public.plc22_initiation_policy_defaults();
  src jsonb := CASE WHEN jsonb_typeof(coalesce(p_doc, '{}'::jsonb)) = 'object'
                    THEN coalesce(p_doc, '{}'::jsonb) ELSE '{}'::jsonb END;
  result jsonb; k text; lvl text; dim text; merged jsonb; tol jsonb;
BEGIN
  result := d || src;
  FOREACH k IN ARRAY ARRAY['steeringRequiredFor','businessCaseRequiredFor',
      'assuranceRequiredFor','operationsRequiredFor'] LOOP
    merged := coalesce(d -> k, '{}'::jsonb)
      || CASE WHEN jsonb_typeof(src -> k) = 'object' THEN src -> k ELSE '{}'::jsonb END;
    FOREACH dim IN ARRAY ARRAY['sizes','risks','types'] LOOP
      IF jsonb_typeof(merged -> dim) <> 'array' THEN
        merged := jsonb_set(merged, ARRAY[dim],
          coalesce(d #> ARRAY[k, dim], '[]'::jsonb));
      END IF;
    END LOOP;
    result := jsonb_set(result, ARRAY[k], merged);
  END LOOP;
  result := jsonb_set(result, '{authorityLimits}',
    (d -> 'authorityLimits')
    || CASE WHEN jsonb_typeof(src -> 'authorityLimits') = 'object'
            THEN src -> 'authorityLimits' ELSE '{}'::jsonb END);
  tol := CASE WHEN jsonb_typeof(src -> 'tolerances') = 'object'
              THEN src -> 'tolerances' ELSE '{}'::jsonb END;
  FOREACH lvl IN ARRAY ARRAY['project','stage','workPackage'] LOOP
    tol := jsonb_set(tol, ARRAY[lvl],
      (d #> ARRAY['tolerances', lvl])
      || CASE WHEN jsonb_typeof(src #> ARRAY['tolerances', lvl]) = 'object'
              THEN src #> ARRAY['tolerances', lvl] ELSE '{}'::jsonb END);
  END LOOP;
  result := jsonb_set(result, '{tolerances}', tol);
  result := jsonb_set(result, '{ai}',
    (d -> 'ai')
    || CASE WHEN jsonb_typeof(src -> 'ai') = 'object'
            THEN src -> 'ai' ELSE '{}'::jsonb END
    || jsonb_build_object('draftOnly', true));
  RETURN result;
END $$;

-- Tighten-only merge: a lower settings layer can never relax a constraint
-- accumulated from a higher layer (quorum, majority, veto, deputy,
-- required-for sets, required flags, deadlines, cadence, authority
-- limits, enabled, PMO mode, AI, tolerances, follow-ups). The merge is
-- deep and starts from the completed base, so every base key survives a
-- partial overlay: tolerances keep every level/metric (min per metric),
-- authority limits keep every key, AI safeguards OR over the completed
-- base (never written back false), surfaces intersect and forbidden
-- unions. Exact mirror of the TypeScript mergeInitiationLayers tighten
-- step. Role and user layers never reach this merge.
CREATE OR REPLACE FUNCTION public.plc22_initiation_policy_merge(p_base jsonb, p_overlay jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE base jsonb := public.plc22_initiation_policy_complete(p_base);
  overlay jsonb := CASE WHEN jsonb_typeof(coalesce(p_overlay, '{}'::jsonb)) = 'object'
                        THEN coalesce(p_overlay, '{}'::jsonb) ELSE '{}'::jsonb END;
  result jsonb; k text; lvl text; metric text; cap numeric; val numeric;
  ai jsonb; tol jsonb; merged jsonb;
BEGIN
  result := base;
  IF jsonb_typeof(overlay -> 'quorumPercent') = 'number' THEN
    result := jsonb_set(result, '{quorumPercent}', to_jsonb(greatest(
      coalesce((base ->> 'quorumPercent')::numeric, 50),
      (overlay ->> 'quorumPercent')::numeric)));
  END IF;
  IF public.plc22_initiation_majority_rank(overlay ->> 'majorityRule')
     > public.plc22_initiation_majority_rank(base ->> 'majorityRule') THEN
    result := jsonb_set(result, '{majorityRule}', overlay -> 'majorityRule');
  END IF;
  IF overlay ? 'vetoInterests' THEN
    result := jsonb_set(result, '{vetoInterests}', coalesce((
      SELECT jsonb_agg(DISTINCT x) FROM (
        SELECT jsonb_array_elements_text(coalesce(base -> 'vetoInterests', '[]'::jsonb)) AS x
        UNION SELECT jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(overlay -> 'vetoInterests') = 'array'
               THEN overlay -> 'vetoInterests' ELSE '[]'::jsonb END)) u),
      '[]'::jsonb));
  END IF;
  result := jsonb_set(result, '{deputyMayVote}', to_jsonb(
    coalesce((base ->> 'deputyMayVote')::boolean, false)
    AND coalesce((overlay ->> 'deputyMayVote')::boolean, true)));
  FOREACH k IN ARRAY ARRAY['steeringRequiredFor','businessCaseRequiredFor',
      'assuranceRequiredFor','operationsRequiredFor'] LOOP
    IF overlay ? k THEN
      merged := base -> k;
      FOREACH metric IN ARRAY ARRAY['sizes','risks','types'] LOOP
        merged := jsonb_set(merged, ARRAY[metric], coalesce((
          SELECT jsonb_agg(DISTINCT x) FROM (
            SELECT jsonb_array_elements_text(coalesce(base #> ARRAY[k,metric], '[]'::jsonb)) AS x
            UNION SELECT jsonb_array_elements_text(
              CASE WHEN jsonb_typeof(overlay #> ARRAY[k,metric]) = 'array'
                   THEN overlay #> ARRAY[k,metric] ELSE '[]'::jsonb END)) u),
          '[]'::jsonb));
      END LOOP;
      result := jsonb_set(result, ARRAY[k], merged);
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['charterRequired','sponsorDeputyRequired',
      'seniorUserRequiredWhenSteering','seniorSupplierRequiredWhenSteering',
      'qualityRequired','financeRequired','acceptanceRequired',
      'contractorRequiredWhenExternal','conflictRecusal',
      'delegationLimitsRequired','secretaryRequiredWhenSteering',
      'exceptionEscalationRequired'] LOOP
    result := jsonb_set(result, ARRAY[k], to_jsonb(
      coalesce((base ->> k)::boolean, false)
      OR coalesce((overlay ->> k)::boolean, false)));
  END LOOP;
  FOREACH k IN ARRAY ARRAY['reviewDeadlineDays','escalationAfterDays',
      'decisionPackLeadDays','minutesDueDays','meetingCadenceDays'] LOOP
    IF jsonb_typeof(overlay -> k) = 'number'
       AND jsonb_typeof(base -> k) = 'number' THEN
      result := jsonb_set(result, ARRAY[k], to_jsonb(least(
        (base ->> k)::numeric, (overlay ->> k)::numeric)));
    END IF;
  END LOOP;
  IF overlay ? 'tolerances' THEN
    tol := base -> 'tolerances';
    FOREACH lvl IN ARRAY ARRAY['project','stage','workPackage'] LOOP
      merged := tol -> lvl;
      FOREACH metric IN ARRAY ARRAY['costPct','scheduleDays','benefitShortfallPct'] LOOP
        cap := (base #>> ARRAY['tolerances',lvl,metric])::numeric;
        val := CASE WHEN jsonb_typeof(overlay #> ARRAY['tolerances',lvl,metric]) = 'number'
                    THEN (overlay #>> ARRAY['tolerances',lvl,metric])::numeric END;
        IF val IS NOT NULL THEN
          merged := jsonb_set(merged, ARRAY[metric],
            to_jsonb(CASE WHEN cap IS NULL THEN val ELSE least(cap, val) END));
        END IF;
      END LOOP;
      IF public.plc22_initiation_risk_rank(overlay #>> ARRAY['tolerances',lvl,'riskExposure'])
         < public.plc22_initiation_risk_rank(base #>> ARRAY['tolerances',lvl,'riskExposure']) THEN
        merged := jsonb_set(merged, '{riskExposure}',
          overlay #> ARRAY['tolerances',lvl,'riskExposure']);
      END IF;
      tol := jsonb_set(tol, ARRAY[lvl], merged);
    END LOOP;
    result := jsonb_set(result, '{tolerances}', tol);
  END IF;
  FOREACH k IN ARRAY ARRAY['followUpsRequiredFor','traceRequired'] LOOP
    IF overlay ? k THEN
      result := jsonb_set(result, ARRAY[k], coalesce((
        SELECT jsonb_agg(DISTINCT x) FROM (
          SELECT jsonb_array_elements_text(coalesce(base -> k, '[]'::jsonb)) AS x
          UNION SELECT jsonb_array_elements_text(
            CASE WHEN jsonb_typeof(overlay -> k) = 'array'
                 THEN overlay -> k ELSE '[]'::jsonb END)) u),
        '[]'::jsonb));
    END IF;
  END LOOP;
  -- Cadence, authority limits, enabled, PMO mode and AI tighten only:
  -- a lower layer meets more often, delegates less, switches nothing
  -- back on, weakens no oversight and widens no AI surface.
  IF public.plc22_initiation_cadence_rank(overlay ->> 'meetingCadence')
     > public.plc22_initiation_cadence_rank(base ->> 'meetingCadence') THEN
    result := jsonb_set(result, '{meetingCadence}', overlay -> 'meetingCadence');
  END IF;
  IF overlay ? 'authorityLimits' THEN
    merged := base -> 'authorityLimits';
    FOREACH metric IN ARRAY ARRAY['costPct','scheduleDays','benefitShortfallPct'] LOOP
      cap := (base #>> ARRAY['authorityLimits',metric])::numeric;
      val := CASE WHEN jsonb_typeof(overlay #> ARRAY['authorityLimits',metric]) = 'number'
                  THEN (overlay #>> ARRAY['authorityLimits',metric])::numeric END;
      IF val IS NOT NULL THEN
        merged := jsonb_set(merged, ARRAY[metric],
          to_jsonb(CASE WHEN cap IS NULL THEN val ELSE least(cap, val) END));
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['scopeChange','qualityWaiver'] LOOP
      IF public.plc22_initiation_authority_rank(overlay #>> ARRAY['authorityLimits',k])
         > public.plc22_initiation_authority_rank(base #>> ARRAY['authorityLimits',k]) THEN
        merged := jsonb_set(merged, ARRAY[k], overlay #> ARRAY['authorityLimits',k]);
      END IF;
    END LOOP;
    result := jsonb_set(result, '{authorityLimits}', merged);
  END IF;
  result := jsonb_set(result, '{enabled}', to_jsonb(
    coalesce((base ->> 'enabled')::boolean, false)
    AND coalesce((overlay ->> 'enabled')::boolean, true)));
  IF (CASE WHEN overlay ->> 'pmoMode' = 'directive'
             AND NOT coalesce((base ->> 'directiveAdminActivated')::boolean, false)
           THEN public.plc22_initiation_pmo_mode_rank('controlling')
           ELSE public.plc22_initiation_pmo_mode_rank(overlay ->> 'pmoMode') END)
     > public.plc22_initiation_pmo_mode_rank(base ->> 'pmoMode') THEN
    result := jsonb_set(result, '{pmoMode}', overlay -> 'pmoMode');
  END IF;
  IF overlay ? 'ai' THEN
    ai := base -> 'ai';
    ai := jsonb_set(ai, '{enabled}', to_jsonb(
      coalesce((base #>> '{ai,enabled}')::boolean, false)
      AND coalesce((overlay #>> '{ai,enabled}')::boolean, true)));
    ai := jsonb_set(ai, '{draftOnly}', 'true'::jsonb);
    FOREACH k IN ARRAY ARRAY['requireSources','requireConfidence',
        'partialDiff','undoBeforeApproval'] LOOP
      ai := jsonb_set(ai, ARRAY[k], to_jsonb(
        coalesce((base #>> ARRAY['ai',k])::boolean, false)
        OR coalesce((overlay #>> ARRAY['ai',k])::boolean, false)));
    END LOOP;
    IF jsonb_typeof(overlay #> '{ai,surfaces}') = 'array' THEN
      ai := jsonb_set(ai, '{surfaces}', coalesce((
        SELECT jsonb_agg(DISTINCT x) FROM (
          SELECT jsonb_array_elements_text(overlay #> '{ai,surfaces}') AS x
          INTERSECT
          SELECT jsonb_array_elements_text(coalesce(base #> '{ai,surfaces}', '[]'::jsonb))) u),
        '[]'::jsonb));
    END IF;
    ai := jsonb_set(ai, '{forbidden}', coalesce((
      SELECT jsonb_agg(DISTINCT x) FROM (
        SELECT jsonb_array_elements_text(coalesce(base #> '{ai,forbidden}', '[]'::jsonb)) AS x
        UNION SELECT jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(overlay #> '{ai,forbidden}') = 'array'
               THEN overlay #> '{ai,forbidden}' ELSE '[]'::jsonb END)) u),
      '[]'::jsonb));
    result := jsonb_set(result, '{ai}', ai);
  END IF;
  result := result || jsonb_build_object('silenceIsApproval', false,
    'minutesIsDecision', false, 'liveVotesOnly', true,
    'exceptionEscalationRequired', true);
  -- Admin/global-only decisions a lower layer cannot grant or swap.
  result := jsonb_set(result, '{directiveAdminActivated}',
    coalesce(base -> 'directiveAdminActivated', 'false'::jsonb));
  result := jsonb_set(result, '{defaultQuorumPolicyId}',
    coalesce(base -> 'defaultQuorumPolicyId', 'null'::jsonb));
  result := jsonb_set(result, '{customRoles}',
    coalesce(base -> 'customRoles', '[]'::jsonb));
  RETURN public.plc22_initiation_policy_complete(result);
END $$;

-- Authoritative stored policy for a project code: defaults, then the global
-- Admin layer sets policy (deep-completed from the base, so a partial
-- nested document never replaces its siblings), then tenant/project
-- layers tighten only. Role and user layers never carry governance.
CREATE OR REPLACE FUNCTION public.plc22_initiation_policy(p_code text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE policy jsonb := public.plc22_initiation_policy_complete(
    public.plc22_initiation_policy_defaults());
  r record; seen_global boolean := false;
BEGIN
  FOR r IN SELECT scope, value -> 'initiation' AS initiation
             FROM public.plc22_settings
            WHERE key = 'plc22.creation' AND value ? 'initiation'
              AND (scope IN ('global','tenant')
                   OR (scope = 'project' AND p_code IS NOT NULL AND scope_id = p_code))
            ORDER BY CASE scope WHEN 'global' THEN 1 WHEN 'tenant' THEN 2 ELSE 3 END
  LOOP
    IF r.scope = 'global' AND NOT seen_global THEN
      -- Deep-apply: nested documents merge key by key over the base and
      -- complete from it, exactly as the TypeScript applyGlobalLayer.
      policy := public.plc22_initiation_policy_complete(
        (policy || coalesce(r.initiation, '{}'::jsonb))
        || jsonb_build_object(
          'steeringRequiredFor', coalesce(policy -> 'steeringRequiredFor', '{}'::jsonb)
            || coalesce(r.initiation -> 'steeringRequiredFor', '{}'::jsonb),
          'businessCaseRequiredFor', coalesce(policy -> 'businessCaseRequiredFor', '{}'::jsonb)
            || coalesce(r.initiation -> 'businessCaseRequiredFor', '{}'::jsonb),
          'assuranceRequiredFor', coalesce(policy -> 'assuranceRequiredFor', '{}'::jsonb)
            || coalesce(r.initiation -> 'assuranceRequiredFor', '{}'::jsonb),
          'operationsRequiredFor', coalesce(policy -> 'operationsRequiredFor', '{}'::jsonb)
            || coalesce(r.initiation -> 'operationsRequiredFor', '{}'::jsonb),
          'authorityLimits', coalesce(policy -> 'authorityLimits', '{}'::jsonb)
            || coalesce(r.initiation -> 'authorityLimits', '{}'::jsonb),
          'ai', coalesce(policy -> 'ai', '{}'::jsonb)
            || coalesce(r.initiation -> 'ai', '{}'::jsonb)
            || jsonb_build_object('draftOnly', true),
          'tolerances', jsonb_build_object(
            'project', coalesce(policy #> '{tolerances,project}', '{}'::jsonb)
              || coalesce(r.initiation #> '{tolerances,project}', '{}'::jsonb),
            'stage', coalesce(policy #> '{tolerances,stage}', '{}'::jsonb)
              || coalesce(r.initiation #> '{tolerances,stage}', '{}'::jsonb),
            'workPackage', coalesce(policy #> '{tolerances,workPackage}', '{}'::jsonb)
              || coalesce(r.initiation #> '{tolerances,workPackage}', '{}'::jsonb))
            || CASE WHEN jsonb_typeof(r.initiation -> 'tolerances') = 'object'
                    THEN (r.initiation -> 'tolerances')
                         - 'project' - 'stage' - 'workPackage'
                    ELSE '{}'::jsonb END));
      seen_global := true;
    ELSE
      policy := public.plc22_initiation_policy_merge(policy, coalesce(r.initiation, '{}'::jsonb));
    END IF;
  END LOOP;
  policy := public.plc22_initiation_policy_complete(policy)
    || jsonb_build_object('silenceIsApproval', false,
    'minutesIsDecision', false, 'liveVotesOnly', true,
    'exceptionEscalationRequired', true);
  IF public.plc22_initiation_majority_rank(policy ->> 'majorityRule') = 0 THEN
    policy := jsonb_set(policy, '{majorityRule}', '"simple_majority_of_eligible_votes"'::jsonb);
  END IF;
  policy := jsonb_set(policy, '{quorumPercent}', to_jsonb(greatest(1, least(100,
    coalesce((policy ->> 'quorumPercent')::numeric, 50)))));
  IF policy ->> 'pmoMode' = 'directive'
     AND NOT coalesce((policy ->> 'directiveAdminActivated')::boolean, false) THEN
    policy := jsonb_set(policy, '{pmoMode}', '"controlling"'::jsonb);
  END IF;
  RETURN policy;
END $$;

-- PMO, Admin, secretary, observer and PM never vote by office.
CREATE OR REPLACE FUNCTION public.plc22_steering_non_voting(p_package uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
                  WHERE a.package_id = p_package AND a.user_id = p_user
                    AND a.status = 'active'
                    AND a.role_code IN ('admin','pmo','steering_secretary',
                                        'observer','project_manager')
                    AND (a.valid_from IS NULL OR a.valid_from <= now())
                    AND (a.valid_to IS NULL OR a.valid_to > now()))
      OR EXISTS (SELECT 1 FROM public.plc22_steering_committees c
                  WHERE c.package_id = p_package AND c.secretary_user_id = p_user)
$$;


-- Decision links must be live records of this package/project, never
-- fabricated kind/ref text. Business Case and Charter may reference this
-- package itself (its frozen sections, owner/signature checked) or a live
-- plc22 record of that kind for this project; evidence must be a live
-- plc22 record for this package/project.
CREATE OR REPLACE FUNCTION public.plc22_initiation_validate_links(p_package uuid, p_links jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE p public.plc22_initiation_packages; l jsonb; out_links jsonb := '[]'::jsonb;
  rec public.plc22_records; kinds text[] := ARRAY[]::text[];
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_package;
  IF p IS NULL THEN RAISE EXCEPTION 'initiation: package not found' USING ERRCODE = 'raise_exception'; END IF;
  IF jsonb_typeof(coalesce(p_links, '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'initiation: decision links must be an array of live records' USING ERRCODE = 'raise_exception'; END IF;
  FOR l IN SELECT * FROM jsonb_array_elements(coalesce(p_links, '[]'::jsonb)) LOOP
    IF coalesce(l ->> 'kind', '') NOT IN ('evidence','business_case','charter')
       OR coalesce(l ->> 'ref', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
      RAISE EXCEPTION 'initiation: decision link % must reference a live record id', coalesce(l ->> 'kind', '?')
        USING ERRCODE = 'raise_exception'; END IF;
    kinds := kinds || (l ->> 'kind');
    IF (l ->> 'ref')::uuid = p.id AND l ->> 'kind' IN ('business_case','charter') THEN
      IF l ->> 'kind' = 'business_case'
         AND (coalesce(p.payload #>> '{businessCase,problem}', '') = ''
           OR NOT EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
                           WHERE a.package_id = p.id AND a.role_code = 'executive_sponsor'
                             AND a.is_primary AND a.status = 'active'
                             AND a.user_id::text = coalesce(p.payload #>> '{businessCase,ownerId}', ''))) THEN
        RAISE EXCEPTION 'initiation: business_case link is not the owned Business Case of this package'
          USING ERRCODE = 'raise_exception'; END IF;
      IF l ->> 'kind' = 'charter'
         AND (coalesce(p.payload #>> '{charter,purpose}', '') = ''
           OR NOT EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
                           WHERE a.package_id = p.id AND a.role_code = 'executive_sponsor'
                             AND a.is_primary AND a.status = 'active'
                             AND a.user_id::text = coalesce(p.payload #>> '{charter,signedBySponsorId}', ''))) THEN
        RAISE EXCEPTION 'initiation: charter link is not the Sponsor-signed Charter of this package'
          USING ERRCODE = 'raise_exception'; END IF;
      out_links := out_links || jsonb_build_object('kind', l ->> 'kind', 'ref', p.id,
        'record_kind', 'initiation_package', 'title', p.code, 'fingerprint', p.fingerprint);
    ELSE
      SELECT * INTO rec FROM public.plc22_records
       WHERE id = (l ->> 'ref')::uuid AND deleted_at IS NULL
         AND (project_code = p.code
              OR payload ->> 'package_id' = p.id::text
              OR payload ->> 'packageId' = p.id::text
              OR (p.project_id IS NOT NULL
                  AND (payload ->> 'project_id' = p.project_id::text
                       OR payload ->> 'projectId' = p.project_id::text)));
      IF rec IS NULL THEN
        RAISE EXCEPTION 'initiation: % link is not a live record of this package/project', l ->> 'kind'
          USING ERRCODE = 'raise_exception'; END IF;
      IF l ->> 'kind' = 'business_case'
         AND rec.kind NOT IN ('business_case','demand_business_case','initiation-business-case') THEN
        RAISE EXCEPTION 'initiation: business_case link record kind does not match' USING ERRCODE = 'raise_exception'; END IF;
      IF l ->> 'kind' = 'charter'
         AND rec.kind NOT IN ('charter','initiation-charter','generated_charter_view') THEN
        RAISE EXCEPTION 'initiation: charter link record kind does not match' USING ERRCODE = 'raise_exception'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = rec.owner_id
                      AND u.status::text = 'active' AND u.deleted_at IS NULL) THEN
        RAISE EXCEPTION 'initiation: % link record owner is not an active user', l ->> 'kind'
          USING ERRCODE = 'raise_exception'; END IF;
      out_links := out_links || jsonb_build_object('kind', l ->> 'kind', 'ref', rec.id,
        'record_kind', rec.kind, 'title', rec.title, 'owner_id', rec.owner_id,
        'status', rec.status, 'updated_at', rec.updated_at);
    END IF;
  END LOOP;
  IF NOT (kinds @> ARRAY['evidence','business_case','charter']) THEN
    RAISE EXCEPTION 'initiation: decision pack needs evidence, business_case and charter live record links'
      USING ERRCODE = 'raise_exception'; END IF;
  RETURN out_links;
END $$;

-- Follow-ups are mandatory per stored policy (default: every committee
-- decision), each with a live owner in this package/project and a due date.
CREATE OR REPLACE FUNCTION public.plc22_initiation_validate_follow_ups(
  p_package uuid, p_kind text, p_follow_ups jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE p public.plc22_initiation_packages; policy jsonb; f jsonb;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_package;
  IF p IS NULL THEN RAISE EXCEPTION 'initiation: package not found' USING ERRCODE = 'raise_exception'; END IF;
  policy := public.plc22_initiation_policy(p.code);
  IF coalesce(policy -> 'followUpsRequiredFor', '[]'::jsonb) @> to_jsonb(p_kind)
     AND jsonb_array_length(coalesce(p_follow_ups, '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'initiation: % decision needs at least one follow-up with owner and due date', p_kind
      USING ERRCODE = 'raise_exception'; END IF;
  FOR f IN SELECT * FROM jsonb_array_elements(coalesce(p_follow_ups, '[]'::jsonb)) LOOP
    IF length(btrim(coalesce(f ->> 'title', ''))) < 1
       OR coalesce(f ->> 'ownerId', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       OR nullif(f ->> 'dueAt', '') IS NULL
       OR (f ->> 'dueAt')::timestamptz <= now() THEN
      RAISE EXCEPTION 'initiation: every follow-up needs a title, an owner and a future due date'
        USING ERRCODE = 'raise_exception'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (f ->> 'ownerId')::uuid
                    AND u.status::text = 'active' AND u.deleted_at IS NULL)
       OR NOT (EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
                        WHERE a.package_id = p.id AND a.user_id = (f ->> 'ownerId')::uuid
                          AND a.status = 'active')
               OR EXISTS (SELECT 1 FROM public.plc22_steering_committees c
                           JOIN public.plc22_steering_members m ON m.committee_id = c.id
                          WHERE c.package_id = p.id AND m.user_id = (f ->> 'ownerId')::uuid
                            AND m.status = 'active')
               OR p.created_by = (f ->> 'ownerId')::uuid
               OR (p.project_id IS NOT NULL AND EXISTS (
                     SELECT 1 FROM public.project_members pm
                      WHERE pm.project_id = p.project_id
                        AND pm.user_id = (f ->> 'ownerId')::uuid))) THEN
      RAISE EXCEPTION 'initiation: follow-up owner is not a live member of this package/project'
        USING ERRCODE = 'raise_exception'; END IF;
  END LOOP;
  RETURN coalesce(p_follow_ups, '[]'::jsonb);
END $$;

-- Deduplicated outbox fan-out: the same event/recipient is enqueued once,
-- however often a door, trigger or tick replays it.
CREATE OR REPLACE FUNCTION public.plc22_initiation_notify_dedup(
  p_package uuid, p_title text, p_body text, p_dedupe_prefix text)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE n int := 0; r record; inserted int;
BEGIN
  FOR r IN
    SELECT DISTINCT user_id FROM (
      SELECT user_id FROM public.plc22_initiation_assignments
       WHERE package_id = p_package AND status = 'active'
      UNION SELECT m.user_id FROM public.plc22_steering_committees c
        JOIN public.plc22_steering_members m ON m.committee_id = c.id
       WHERE c.package_id = p_package AND m.status = 'active'
      UNION SELECT created_by FROM public.plc22_initiation_packages WHERE id = p_package
    ) s JOIN public.users u ON u.id = s.user_id AND u.status::text = 'active' AND u.deleted_at IS NULL
  LOOP
    INSERT INTO public.plc22_outbox (record_id, item_code, kind, recipient_id, title, body, link, dedupe_key)
    VALUES (NULL, 'INIT-08', 'project_initiation', r.user_id, p_title, p_body,
            '/pmo/plc-creation?package=' || p_package::text,
            p_dedupe_prefix || ':' || r.user_id::text)
    ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    n := n + inserted;
  END LOOP;
  RETURN n;
END $$;

-- Reliable trigger/outbox path: status changes, recorded decisions and
-- meeting changes enqueue deduplicated notifications and follow-up owner
-- notices even if a door is replayed; minutes still decide nothing.
CREATE OR REPLACE FUNCTION public.plc22_initiation_outbox_trigger() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE pkg uuid; f jsonb;
BEGIN
  IF TG_TABLE_NAME = 'plc22_initiation_packages' THEN
    IF OLD.status IS DISTINCT FROM NEW.status THEN
      INSERT INTO public.plc22_events (record_id, item_code, event, payload)
      VALUES (NULL, 'INIT-08', 'initiation_status:' || NEW.status,
              jsonb_build_object('package_id', NEW.id, 'from', OLD.status, 'to', NEW.status,
                                 'version', NEW.version));
      -- Decision-recorded statuses notify through the decision trigger;
      -- other status changes (submitted, activated) notify here. One
      -- deduplicated notice per event, never both.
      IF NEW.status NOT IN ('approved_inactive','returned','cancelled') THEN
        PERFORM public.plc22_initiation_notify_dedup(NEW.id,
          'Project initiation ' || NEW.status,
          'Package ' || NEW.code || ' is ' || NEW.status || '. Silence is not approval.',
          'init08:package:' || NEW.id::text || ':' || NEW.status || ':' || NEW.version::text);
      END IF;
    END IF;
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'plc22_initiation_decisions' THEN
    PERFORM public.plc22_initiation_notify_dedup(NEW.package_id,
      'Steering Committee decision: ' || NEW.decision,
      coalesce(NEW.kind, 'steering') || ': ' || NEW.reason,
      'init08:decision:' || NEW.id::text);
    FOR f IN SELECT * FROM jsonb_array_elements(coalesce(NEW.follow_ups, '[]'::jsonb)) LOOP
      IF coalesce(f ->> 'ownerId', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
        INSERT INTO public.plc22_outbox (record_id, item_code, kind, recipient_id, title, body, link, dedupe_key)
        VALUES (NULL, 'INIT-08', 'project_initiation_follow_up', (f ->> 'ownerId')::uuid,
                'Steering follow-up: ' || coalesce(f ->> 'title', ''),
                'Due ' || coalesce(f ->> 'dueAt', '') || ' for decision ' || NEW.kind || '.',
                '/pmo/plc-creation?package=' || NEW.package_id::text,
                'init08:followup:' || NEW.id::text || ':' || (f ->> 'ownerId'))
        ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
      END IF;
    END LOOP;
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'plc22_steering_meetings' THEN
    pkg := NEW.package_id;
    IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status
       OR OLD.minutes IS DISTINCT FROM NEW.minutes THEN
      PERFORM public.plc22_initiation_notify_dedup(pkg,
        'Steering Committee meeting ' || NEW.status,
        NEW.title || ' at ' || NEW.scheduled_at::text
          || '. Minutes are a record, not a decision.',
        'init08:meeting:' || NEW.id::text || ':' || NEW.status || ':'
          || coalesce(md5(coalesce(NEW.minutes, '')), ''));
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS plc22_initiation_package_status_outbox ON public.plc22_initiation_packages;
CREATE TRIGGER plc22_initiation_package_status_outbox
  AFTER UPDATE OF status ON public.plc22_initiation_packages
  FOR EACH ROW EXECUTE FUNCTION public.plc22_initiation_outbox_trigger();
DROP TRIGGER IF EXISTS plc22_initiation_decision_outbox ON public.plc22_initiation_decisions;
CREATE TRIGGER plc22_initiation_decision_outbox
  AFTER INSERT ON public.plc22_initiation_decisions
  FOR EACH ROW EXECUTE FUNCTION public.plc22_initiation_outbox_trigger();
DROP TRIGGER IF EXISTS plc22_steering_meeting_outbox ON public.plc22_steering_meetings;
CREATE TRIGGER plc22_steering_meeting_outbox
  AFTER INSERT OR UPDATE OF status, minutes ON public.plc22_steering_meetings
  FOR EACH ROW EXECUTE FUNCTION public.plc22_initiation_outbox_trigger();


CREATE OR REPLACE FUNCTION public.plc22_initiation_actor(p_action text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'initiation: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = actor AND u.status::text = 'active' AND u.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'initiation: active user required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action = 'view' AND NOT (public.app_has_permission(actor, 'deliverables', 'view'::"PermissionAction")
      OR public.app_has_permission(actor, 'dashboard', 'view'::"PermissionAction")
      OR public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")) THEN
    RAISE EXCEPTION 'initiation: view on deliverables or dashboard required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action = 'edit' AND NOT (public.app_has_permission(actor, 'deliverables', 'edit'::"PermissionAction")
      OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    RAISE EXCEPTION 'initiation: edit on deliverables required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action = 'approve' AND NOT (public.app_has_permission(actor, 'approvals', 'approve'::"PermissionAction")
      OR public.app_has_permission(actor, 'deliverables', 'approve'::"PermissionAction")
      OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    RAISE EXCEPTION 'initiation: approve permission required' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN actor;
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_visible(p_package uuid, p_actor uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE member boolean := false;
BEGIN
  -- Lexical-order guard (isolated-test repair 2): project_members is created
  -- by 7226, which sorts after 12083, so a LANGUAGE sql body joining it fails
  -- at creation on a fresh database. The membership branch is dynamic and
  -- guarded; by the time any package exists the table is there.
  IF to_regclass('public.project_members') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.plc22_initiation_packages p'
         || ' JOIN public.project_members pm ON pm.project_id = p.project_id'
         || ' WHERE p.id = $1 AND pm.user_id = $2)'
      INTO member USING p_package, p_actor;
  END IF;
  RETURN (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
    OR public.app_has_permission(p_actor, 'deliverables', 'view_audit'::"PermissionAction")
    OR EXISTS (SELECT 1 FROM public.plc22_initiation_packages p
               WHERE p.id = p_package AND (p.created_by = p_actor OR p.submitted_by = p_actor))
    OR EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
               WHERE a.package_id = p_package AND a.user_id = p_actor AND a.status = 'active'
                 AND (a.valid_from IS NULL OR a.valid_from <= now())
                 AND (a.valid_to IS NULL OR a.valid_to > now()))
    OR EXISTS (SELECT 1 FROM public.plc22_steering_committees c
               JOIN public.plc22_steering_members m ON m.committee_id = c.id
               WHERE c.package_id = p_package AND m.user_id = p_actor AND m.status = 'active')
    OR member
  ) AND (
    public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
    OR NOT EXISTS (SELECT 1 FROM public.plc22_initiation_packages p WHERE p.id = p_package
                   AND nullif(p.payload #>> '{identity,regionId}', '') IS NOT NULL)
    OR public.wf_actor_regions('deliverables', 'view'::"PermissionAction") IS NULL
    OR EXISTS (SELECT 1 FROM public.plc22_initiation_packages p WHERE p.id = p_package
               AND (p.payload #>> '{identity,regionId}')::int =
                   ANY (public.wf_actor_regions('deliverables', 'view'::"PermissionAction")))
  );
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p public.plc22_initiation_packages;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id;
  IF p IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'id', p.id, 'project_id', p.project_id, 'code', p.code, 'status', p.status,
    'payload', p.payload, 'deficiencies', p.deficiencies, 'fingerprint', p.fingerprint,
    'version', p.version, 'created_by', p.created_by, 'submitted_by', p.submitted_by,
    'submitted_at', p.submitted_at, 'approved_by', p.approved_by, 'approved_at', p.approved_at,
    'activated_by', p.activated_by, 'activated_at', p.activated_at,
    'created_at', p.created_at, 'updated_at', p.updated_at,
    'assignments', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.role_code, a.user_id)
      FROM public.plc22_initiation_assignments a WHERE a.package_id = p.id), '[]'::jsonb),
    'steering_committee', (SELECT to_jsonb(c) || jsonb_build_object('members',
        coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.interest, m.user_id)
          FROM public.plc22_steering_members m WHERE m.committee_id = c.id), '[]'::jsonb))
      FROM public.plc22_steering_committees c WHERE c.package_id = p.id),
    'meetings', coalesce((SELECT jsonb_agg(to_jsonb(mt) || jsonb_build_object('attendance',
        coalesce((SELECT jsonb_agg(to_jsonb(at) ORDER BY at.seat_user_id)
          FROM public.plc22_steering_attendance at WHERE at.meeting_id = mt.id), '[]'::jsonb),
        'minutes_is_decision', false) ORDER BY mt.scheduled_at DESC)
      FROM public.plc22_steering_meetings mt WHERE mt.package_id = p.id), '[]'::jsonb),
    'votes', coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.created_at DESC)
      FROM public.plc22_steering_votes v WHERE v.package_id = p.id), '[]'::jsonb),
    'decisions', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.decided_at DESC)
      FROM public.plc22_initiation_decisions d WHERE d.package_id = p.id), '[]'::jsonb),
    'ai_drafts', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.created_at DESC)
      FROM public.plc22_initiation_ai_drafts d WHERE d.package_id = p.id), '[]'::jsonb),
    -- Live tolerance-exception escalation records, each with its real
    -- escalating actor and server-recorded time, so the interface can
    -- select a prior record for the exception decision pack verbatim.
    'exception_escalations', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', e.id, 'subject_ref', e.payload ->> 'subject_ref',
        'escalated_by', e.actor_id,
        'escalated_at', e.payload ->> 'escalated_at',
        'recorded_at', e.created_at,
        'tolerance', e.payload -> 'tolerance')
        ORDER BY e.created_at DESC)
      FROM public.plc22_events e
      WHERE e.item_code = 'INIT-08' AND e.event = 'exception_escalated'
        AND e.payload ->> 'package_id' = p.id::text), '[]'::jsonb),
    'policy', public.plc22_initiation_policy(p.code),
    'link_options', jsonb_build_object(
      'evidence', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', 'evidence',
          'ref', r.id, 'record_kind', r.kind, 'title', r.title,
          'owner_id', r.owner_id, 'status', r.status) ORDER BY r.updated_at DESC)
        FROM (SELECT * FROM public.plc22_records
               WHERE deleted_at IS NULL
                 AND (project_code = p.code OR payload ->> 'package_id' = p.id::text
                      OR payload ->> 'packageId' = p.id::text
                      OR (p.project_id IS NOT NULL
                          AND (payload ->> 'project_id' = p.project_id::text
                               OR payload ->> 'projectId' = p.project_id::text)))
               ORDER BY updated_at DESC LIMIT 100) r), '[]'::jsonb),
      'forecast_records', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'ref', r.id, 'record_kind', r.kind, 'title', r.title,
          'owner_id', r.owner_id, 'payload', r.payload) ORDER BY r.updated_at DESC)
        FROM (SELECT * FROM public.plc22_records
               WHERE deleted_at IS NULL
                 AND (project_code = p.code OR payload ->> 'package_id' = p.id::text
                      OR payload ->> 'packageId' = p.id::text
                      OR (p.project_id IS NOT NULL
                          AND (payload ->> 'project_id' = p.project_id::text
                               OR payload ->> 'projectId' = p.project_id::text)))
               ORDER BY updated_at DESC LIMIT 100) r), '[]'::jsonb),
      'business_case', jsonb_build_array(jsonb_build_object('kind', 'business_case',
          'ref', p.id, 'record_kind', 'initiation_package',
          'title', 'Business Case: ' || p.code))
        || coalesce((SELECT jsonb_agg(jsonb_build_object('kind', 'business_case',
            'ref', r.id, 'record_kind', r.kind, 'title', r.title, 'owner_id', r.owner_id))
          FROM public.plc22_records r
         WHERE r.deleted_at IS NULL AND r.project_code = p.code
           AND r.kind IN ('business_case','demand_business_case','initiation-business-case')), '[]'::jsonb),
      'charter', jsonb_build_array(jsonb_build_object('kind', 'charter',
          'ref', p.id, 'record_kind', 'initiation_package',
          'title', 'Charter: ' || p.code))
        || coalesce((SELECT jsonb_agg(jsonb_build_object('kind', 'charter',
            'ref', r.id, 'record_kind', r.kind, 'title', r.title, 'owner_id', r.owner_id))
          FROM public.plc22_records r
         WHERE r.deleted_at IS NULL AND r.project_code = p.code
           AND r.kind IN ('charter','initiation-charter','generated_charter_view')), '[]'::jsonb),
      'gate_decisions', CASE WHEN p.project_id IS NULL THEN '[]'::jsonb ELSE coalesce((
        SELECT jsonb_agg(jsonb_build_object('ref', g.id, 'decision', g.decision,
            'detail', public.pmo_stage_gate_decision_json(g)))
          FROM (SELECT * FROM public.pmo_stage_gate_decisions
                 WHERE subject_kind = 'project' AND subject_id = p.project_id
                 LIMIT 50) g), '[]'::jsonb) END,
      'quorum_policies', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'ref', q.id, 'area', q.area, 'register_key', q.register_key,
            'eligible_user_ids', q.eligible_user_ids))
          FROM (SELECT * FROM public.approval_quorum_policies WHERE is_active LIMIT 100) q),
        '[]'::jsonb),
      'default_quorum_policy_id',
        public.plc22_initiation_policy(p.code) -> 'defaultQuorumPolicyId'));
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_notify(p_package uuid, p_title text, p_body text)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int := 0; r record;
BEGIN
  FOR r IN
    SELECT DISTINCT user_id FROM (
      SELECT user_id FROM public.plc22_initiation_assignments
       WHERE package_id = p_package AND status = 'active'
      UNION SELECT m.user_id FROM public.plc22_steering_committees c
        JOIN public.plc22_steering_members m ON m.committee_id = c.id
       WHERE c.package_id = p_package AND m.status = 'active'
      UNION SELECT created_by FROM public.plc22_initiation_packages WHERE id = p_package
    ) s JOIN public.users u ON u.id = s.user_id AND u.status::text = 'active' AND u.deleted_at IS NULL
  LOOP
    INSERT INTO public.plc22_outbox (record_id, item_code, kind, recipient_id, title, body, link)
    VALUES (NULL, 'INIT-01', 'project_initiation', r.user_id, p_title, p_body,
            '/pmo/plc-creation?package=' || p_package::text);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_users(p_q text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('view');
BEGIN
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY x.display_name) FROM (
    SELECT u.id, u.display_name, u.employee_id,
      coalesce((SELECT jsonb_agg(DISTINCT r.code) FROM public.user_role_assignments a
        JOIN public.roles r ON r.id = a.role_id
        WHERE a.user_id = u.id AND a.valid_from <= now()
          AND (a.valid_to IS NULL OR a.valid_to > now())), '[]'::jsonb) AS system_roles
    FROM public.users u
    WHERE u.status::text = 'active' AND u.deleted_at IS NULL
      AND (p_q IS NULL OR btrim(p_q) = '' OR u.display_name ILIKE '%' || btrim(p_q) || '%'
           OR u.email ILIKE '%' || btrim(p_q) || '%')
    ORDER BY u.display_name LIMIT 200) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_save(
  p_id uuid, p_payload jsonb, p_deficiencies jsonb, p_fingerprint text, p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('edit');
  p public.plc22_initiation_packages; a jsonb; m jsonb; v_committee_id uuid;
  policy jsonb;
  code_ text := nullif(btrim(coalesce(p_payload #>> '{identity,code}', '')), '');
BEGIN
  IF code_ IS NULL THEN RAISE EXCEPTION 'initiation: project code required' USING ERRCODE = 'raise_exception'; END IF;
  -- Every assigned/member/deputy id must be an actual active User.
  IF EXISTS (
    SELECT 1 FROM (
      SELECT (x ->> 'userId') AS uid FROM jsonb_array_elements(coalesce(p_payload -> 'assignments', '[]'::jsonb)) x
      UNION SELECT (x ->> 'deputyUserId') FROM jsonb_array_elements(coalesce(p_payload -> 'assignments', '[]'::jsonb)) x
      UNION SELECT (x ->> 'userId') FROM jsonb_array_elements(coalesce(p_payload #> '{steering,members}', '[]'::jsonb)) x
      UNION SELECT (x ->> 'deputyUserId') FROM jsonb_array_elements(coalesce(p_payload #> '{steering,members}', '[]'::jsonb)) x
      UNION SELECT (p_payload #>> '{steering,chairUserId}')
      UNION SELECT (p_payload #>> '{steering,secretaryUserId}')
    ) s WHERE uid IS NOT NULL AND uid <> ''
      AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = s.uid
                      AND u.status::text = 'active' AND u.deleted_at IS NULL)
  ) THEN RAISE EXCEPTION 'initiation: assigned user is not an active user' USING ERRCODE = 'raise_exception'; END IF;

  IF p_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.plc22_initiation_packages x WHERE x.code = code_
               AND NOT (x.created_by = actor AND x.idempotency_key = nullif(p_idempotency, ''))) THEN
      RAISE EXCEPTION 'initiation: project code already has an initiation package' USING ERRCODE = 'raise_exception'; END IF;
    INSERT INTO public.plc22_initiation_packages
      (code, payload, deficiencies, fingerprint, idempotency_key, created_by)
    VALUES (code_, coalesce(p_payload, '{}'::jsonb), coalesce(p_deficiencies, '[]'::jsonb),
            p_fingerprint, nullif(p_idempotency, ''), actor)
    ON CONFLICT (created_by, idempotency_key) WHERE idempotency_key IS NOT NULL
    DO UPDATE SET updated_at = public.plc22_initiation_packages.updated_at
    RETURNING * INTO p;
    IF p.code <> code_ THEN
      RAISE EXCEPTION 'initiation: idempotency key already used for another package' USING ERRCODE = 'raise_exception';
    END IF;
  ELSE
    SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
    IF p IS NULL THEN RAISE EXCEPTION 'initiation: package not found' USING ERRCODE = 'raise_exception'; END IF;
    IF NOT public.plc22_initiation_visible(p.id, actor) THEN
      RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
    IF p.status NOT IN ('draft','returned') THEN
      RAISE EXCEPTION 'initiation: submitted package is frozen; return it before editing' USING ERRCODE = 'raise_exception'; END IF;
    UPDATE public.plc22_initiation_packages
       SET code = code_, payload = coalesce(p_payload, '{}'::jsonb),
           deficiencies = coalesce(p_deficiencies, '[]'::jsonb), fingerprint = p_fingerprint,
           version = version + 1, updated_at = now()
     WHERE id = p.id RETURNING * INTO p;
  END IF;

  DELETE FROM public.plc22_initiation_assignments WHERE package_id = p.id;
  FOR a IN SELECT * FROM jsonb_array_elements(coalesce(p_payload -> 'assignments', '[]'::jsonb)) LOOP
    IF coalesce(a ->> 'userId', '') = '' OR coalesce(a ->> 'roleCode', '') = '' THEN CONTINUE; END IF;
    INSERT INTO public.plc22_initiation_assignments
      (package_id, user_id, role_code, scope_kind, scope_id, actions, is_primary,
       deputy_user_id, valid_from, valid_to, authority, conflict_declared)
    VALUES (p.id, (a ->> 'userId')::uuid, a ->> 'roleCode',
      coalesce(nullif(a ->> 'scopeKind', ''), 'project'), coalesce(a ->> 'scopeId', ''),
      coalesce(a -> 'actions', '[]'::jsonb), coalesce((a ->> 'isPrimary')::boolean, false),
      nullif(a ->> 'deputyUserId', '')::uuid,
      nullif(a ->> 'validFrom', '')::timestamptz, nullif(a ->> 'validTo', '')::timestamptz,
      coalesce(a -> 'authority', '{}'::jsonb), coalesce((a ->> 'conflictDeclared')::boolean, false))
    ON CONFLICT (package_id, user_id, role_code, scope_kind, scope_id) DO UPDATE
      SET actions = EXCLUDED.actions, is_primary = EXCLUDED.is_primary,
          deputy_user_id = EXCLUDED.deputy_user_id, valid_from = EXCLUDED.valid_from,
          valid_to = EXCLUDED.valid_to, authority = EXCLUDED.authority,
          conflict_declared = EXCLUDED.conflict_declared, status = 'active', updated_at = now();
  END LOOP;

  -- Stored policy governs the committee; payload quorum/majority/cadence/
  -- authority values are never read here.
  policy := public.plc22_initiation_policy(code_);
  INSERT INTO public.plc22_steering_committees
    (package_id, project_id, chair_user_id, secretary_user_id, quorum_percent, majority_rule, meeting_cadence, authority, veto_interests, deputy_may_vote, policy)
  VALUES (p.id, p.project_id, nullif(p_payload #>> '{steering,chairUserId}', '')::uuid,
    nullif(p_payload #>> '{steering,secretaryUserId}', '')::uuid,
    greatest(1, least(100, coalesce((policy ->> 'quorumPercent')::int, 50))),
    coalesce(nullif(policy ->> 'majorityRule', ''), 'simple_majority_of_eligible_votes'),
    coalesce(nullif(policy ->> 'meetingCadence', ''), 'monthly_and_exception'),
    coalesce(policy -> 'authorityLimits', '{}'::jsonb),
    coalesce(policy -> 'vetoInterests', '["executive"]'::jsonb),
    coalesce((policy ->> 'deputyMayVote')::boolean, true),
    policy)
  ON CONFLICT (package_id) DO UPDATE
    SET chair_user_id = EXCLUDED.chair_user_id, secretary_user_id = EXCLUDED.secretary_user_id,
        quorum_percent = EXCLUDED.quorum_percent,
        majority_rule = EXCLUDED.majority_rule, meeting_cadence = EXCLUDED.meeting_cadence,
        authority = EXCLUDED.authority, veto_interests = EXCLUDED.veto_interests,
        deputy_may_vote = EXCLUDED.deputy_may_vote, policy = EXCLUDED.policy,
        updated_at = now()
  RETURNING id INTO v_committee_id;
  DELETE FROM public.plc22_steering_members WHERE committee_id = v_committee_id;
  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(p_payload #> '{steering,members}', '[]'::jsonb)) LOOP
    IF coalesce(m ->> 'userId', '') = '' OR coalesce(m ->> 'interest', '') = '' THEN CONTINUE; END IF;
    INSERT INTO public.plc22_steering_members
      (committee_id, user_id, interest, deputy_user_id, voting, veto, delegation, conflict_declared, valid_from, valid_to)
    VALUES (v_committee_id, (m ->> 'userId')::uuid, m ->> 'interest',
      nullif(m ->> 'deputyUserId', '')::uuid,
      -- PMO/Admin/secretary/observer/PM seats are stored non-voting however
      -- the payload writes voting; veto only for a policy-authorized
      -- interest on a voting seat, never from a payload flag alone.
      coalesce((m ->> 'voting')::boolean, true)
        AND NOT public.plc22_steering_non_voting(p.id, (m ->> 'userId')::uuid),
      coalesce((m ->> 'voting')::boolean, true)
        AND NOT public.plc22_steering_non_voting(p.id, (m ->> 'userId')::uuid)
        AND coalesce(policy -> 'vetoInterests', '["executive"]'::jsonb) @> to_jsonb(m ->> 'interest'),
      coalesce(m -> 'delegation', '{}'::jsonb),
      coalesce((m ->> 'conflictDeclared')::boolean, false),
      nullif(m ->> 'validFrom', '')::timestamptz, nullif(m ->> 'validTo', '')::timestamptz)
    ON CONFLICT (committee_id, user_id, interest) DO UPDATE
      SET deputy_user_id = EXCLUDED.deputy_user_id, voting = EXCLUDED.voting, veto = EXCLUDED.veto,
          delegation = EXCLUDED.delegation,
          conflict_declared = EXCLUDED.conflict_declared, valid_from = EXCLUDED.valid_from,
          valid_to = EXCLUDED.valid_to, status = 'active', updated_at = now();
  END LOOP;

  INSERT INTO public.plc22_events (record_id, item_code, event, actor_id, payload)
  VALUES (NULL, 'INIT-01', 'initiation_saved', actor,
          jsonb_build_object('package_id', p.id, 'code', p.code, 'status', p.status, 'version', p.version));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, module_key, via)
  VALUES ('plc22_initiation_save', 'project_initiation_package', p.id::text, actor,
          public.plc22_initiation_json(p.id), 'deliverables', 'api');
  PERFORM public.plc22_initiation_notify_dedup(p.id, 'Project initiation package updated',
    'Package ' || p.code || ' is ' || p.status || ' with ' ||
    jsonb_array_length(coalesce(p.deficiencies, '[]'::jsonb))::text || ' deficiencies.',
    'init08:package-saved:' || p.id::text || ':' || p.version::text);
  RETURN public.plc22_initiation_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_list(p_status text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('view');
BEGIN
  RETURN coalesce((SELECT jsonb_agg(public.plc22_initiation_json(x.id) ORDER BY x.updated_at DESC)
    FROM (SELECT p.id, p.updated_at FROM public.plc22_initiation_packages p
          WHERE (p_status IS NULL OR p.status = p_status)
            AND public.plc22_initiation_visible(p.id, actor)
          ORDER BY p.updated_at DESC LIMIT 200) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('view');
BEGIN
  IF NOT public.plc22_initiation_visible(p_id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.plc22_initiation_json(p_id);
END $$;


-- Live quorum over live vote rows and live members. Conflicted/recused seats
-- leave the base; abstain counts toward presence, never toward approval;
-- silence is never approval. This reads the committee's own cast votes; the
-- gate/quorum engines are read live in the decision door below.
-- Display preview only: counted live votes against the committee
-- snapshot. This is never a gate and never a decision; the sole
-- quorum/majority/veto verdict for a committee decision is
-- approval_quorum_evaluate on the existing quorum engine (#3528),
-- evaluated live in plc22_steering_quorum_policy_eval.
CREATE OR REPLACE FUNCTION public.plc22_steering_quorum(
  p_committee uuid, p_kind text, p_subject_ref text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c public.plc22_steering_committees; base int; needed int;
  approve int; reject int; abstain int; vetoed boolean; counted int; votes jsonb;
  eligible_votes int; majority_approved boolean; majority_rejected boolean;
BEGIN
  SELECT * INTO c FROM public.plc22_steering_committees WHERE id = p_committee;
  IF c IS NULL THEN RETURN jsonb_build_object('decision','no_committee','quorum_met',false,
    'preview_only', true, 'verdict_source', 'approval_quorum_evaluate'); END IF;
  SELECT count(*) INTO base FROM public.plc22_steering_members m
   WHERE m.committee_id = c.id AND m.status = 'active' AND m.voting
     AND NOT public.plc22_steering_non_voting(c.package_id, m.user_id)
     AND NOT m.conflict_declared
     AND (m.valid_from IS NULL OR m.valid_from <= now())
     AND (m.valid_to IS NULL OR m.valid_to > now())
     AND NOT EXISTS (SELECT 1 FROM public.plc22_steering_votes v
       WHERE v.committee_id = c.id AND v.kind = p_kind AND v.subject_ref = p_subject_ref
         AND v.on_behalf_of = m.user_id AND v.vote = 'recused');
  needed := greatest(1, ceil(base * c.quorum_percent / 100.0)::int);
  SELECT count(*) FILTER (WHERE v.vote = 'approve'),
         count(*) FILTER (WHERE v.vote = 'reject'),
         count(*) FILTER (WHERE v.vote = 'abstain'),
         count(*) FILTER (WHERE v.vote IN ('approve','reject','abstain','veto')),
         coalesce(bool_or(v.vote = 'veto'
           AND coalesce(c.veto_interests, '["executive"]'::jsonb) @> to_jsonb(m.interest)), false),
         coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.created_at), '[]'::jsonb)
    INTO approve, reject, abstain, counted, vetoed, votes
    FROM public.plc22_steering_votes v
    JOIN public.plc22_steering_members m
      ON m.committee_id = v.committee_id AND m.user_id = v.on_behalf_of
     AND m.status = 'active' AND m.voting AND NOT m.conflict_declared
     AND NOT public.plc22_steering_non_voting(c.package_id, m.user_id)
     AND NOT public.plc22_steering_non_voting(c.package_id, v.voter_id)
     AND (m.valid_from IS NULL OR m.valid_from <= now())
     AND (m.valid_to IS NULL OR m.valid_to > now())
   WHERE v.committee_id = c.id AND v.kind = p_kind AND v.subject_ref = p_subject_ref
     AND v.vote <> 'recused';
  approve := coalesce(approve, 0); reject := coalesce(reject, 0);
  abstain := coalesce(abstain, 0); counted := coalesce(counted, 0);
  vetoed := coalesce(vetoed, false); votes := coalesce(votes, '[]'::jsonb);
  eligible_votes := approve + reject;
  majority_approved := CASE c.majority_rule
    WHEN 'unanimous_of_eligible_votes' THEN eligible_votes > 0 AND reject = 0 AND approve = base
    WHEN 'two_thirds_of_quorum_base' THEN approve * 3 >= base * 2 AND approve > reject
    WHEN 'two_thirds_of_eligible_votes' THEN eligible_votes > 0 AND approve * 3 >= eligible_votes * 2 AND approve > reject
    WHEN 'simple_majority_of_quorum_base' THEN approve * 2 > base
    ELSE approve > reject END;
  majority_rejected := CASE c.majority_rule
    WHEN 'unanimous_of_eligible_votes' THEN reject > 0
    WHEN 'two_thirds_of_quorum_base' THEN reject * 3 >= base * 2 AND reject > approve
    WHEN 'two_thirds_of_eligible_votes' THEN eligible_votes > 0 AND reject * 3 >= eligible_votes * 2 AND reject > approve
    WHEN 'simple_majority_of_quorum_base' THEN reject * 2 > base
    ELSE reject > approve END;
  RETURN jsonb_build_object(
    'decision', CASE WHEN counted < needed THEN 'no_quorum'
                     WHEN vetoed THEN 'vetoed'
                     WHEN majority_approved THEN 'approved'
                     WHEN majority_rejected THEN 'rejected'
                     ELSE 'tied_no_decision' END,
    'quorum_met', counted >= needed, 'quorum_needed', needed, 'quorum_base', base,
    'quorum_percent', c.quorum_percent, 'majority_rule', c.majority_rule,
    'veto_interests', coalesce(c.veto_interests, '["executive"]'::jsonb),
    'deputy_may_vote', c.deputy_may_vote,
    'approve', approve, 'reject', reject,
    'abstain', abstain, 'vetoed', vetoed, 'counted', counted, 'votes', votes,
    'live_votes', true, 'silence_is_approval', false,
    'preview_only', true, 'verdict_source', 'approval_quorum_evaluate');
END $$;

-- One live vote by its own authenticated voter. A deputy votes only as the
-- named deputy inside a limited delegation (kinds and/or expiry). The chair,
-- PMO, Admin and AI cast nobody else's vote.
DROP FUNCTION IF EXISTS public.plc22_steering_vote(uuid, text, text, uuid, text, text, uuid);
CREATE OR REPLACE FUNCTION public.plc22_steering_vote(
  p_package uuid, p_kind text, p_subject_ref text, p_on_behalf uuid,
  p_vote text, p_reason text, p_meeting uuid,
  p_quorum_policy uuid DEFAULT NULL, p_quorum_round int DEFAULT 1) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('view');
  p public.plc22_initiation_packages; c public.plc22_steering_committees;
  m public.plc22_steering_members; seat uuid := coalesce(p_on_behalf, actor);
  policy jsonb; pol record; v_policy_id uuid := p_quorum_policy; -- approval_quorum_policies (9124) sorts after 12083 lexically; record avoids a creation-time type lookup
  evaluation jsonb; preview jsonb; vote_id uuid; v_subject_id text;
BEGIN
  IF p_kind NOT IN ('initiation_package','business_case','charter','stage_gate',
                    'exception','closure','benefits','steering') THEN
    RAISE EXCEPTION 'initiation: bad steering decision kind' USING ERRCODE = 'raise_exception'; END IF;
  IF nullif(btrim(coalesce(p_subject_ref, '')), '') IS NULL THEN
    RAISE EXCEPTION 'initiation: decision subject reference required' USING ERRCODE = 'raise_exception'; END IF;
  IF p_vote NOT IN ('approve','reject','abstain','veto','recused') THEN
    RAISE EXCEPTION 'initiation: bad vote' USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_package;
  SELECT * INTO c FROM public.plc22_steering_committees WHERE package_id = p_package;
  IF p IS NULL OR c IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: committee outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind = 'initiation_package' THEN
    IF c.status NOT IN ('forming','formed','active') THEN
      RAISE EXCEPTION 'initiation: Steering Committee is not formed' USING ERRCODE = 'raise_exception'; END IF;
  ELSIF c.status NOT IN ('formed','active') THEN
    RAISE EXCEPTION 'initiation: Steering Committee is not formed' USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO m FROM public.plc22_steering_members
   WHERE committee_id = c.id AND user_id = seat AND status = 'active' AND voting
     AND (valid_from IS NULL OR valid_from <= now())
     AND (valid_to IS NULL OR valid_to > now());
  IF m IS NULL THEN
    RAISE EXCEPTION 'initiation: seat is not a live voting committee member' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF actor <> seat THEN
    IF NOT coalesce(c.deputy_may_vote, true) THEN
      RAISE EXCEPTION 'initiation: deputy voting is disabled by stored policy'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    IF m.deputy_user_id IS DISTINCT FROM actor THEN
      RAISE EXCEPTION 'initiation: only the member or their named deputy casts this vote'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    IF coalesce(m.delegation, '{}'::jsonb) = '{}'::jsonb THEN
      RAISE EXCEPTION 'initiation: deputy delegation must be limited (kinds and/or expiry)'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    IF jsonb_typeof(m.delegation -> 'kinds') = 'array'
       AND jsonb_array_length(m.delegation -> 'kinds') > 0
       AND NOT (m.delegation -> 'kinds' @> to_jsonb(p_kind)) THEN
      RAISE EXCEPTION 'initiation: delegation does not cover this decision kind'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    IF nullif(m.delegation ->> 'validTo', '') IS NOT NULL
       AND (m.delegation ->> 'validTo')::timestamptz <= now() THEN
      RAISE EXCEPTION 'initiation: delegation has expired' USING ERRCODE = 'insufficient_privilege'; END IF;
  END IF;
  IF public.plc22_steering_non_voting(p.id, seat)
     OR public.plc22_steering_non_voting(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: PMO, Admin, secretary, observer and PM do not vote by office'
      USING ERRCODE = 'insufficient_privilege'; END IF;
  IF m.conflict_declared AND p_vote <> 'recused' THEN
    RAISE EXCEPTION 'initiation: conflicted member is recused from this decision'
      USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_vote = 'veto'
     AND NOT (coalesce(c.veto_interests, '["executive"]'::jsonb) @> to_jsonb(m.interest)) THEN
    RAISE EXCEPTION 'initiation: veto belongs only to a policy-authorized interest seat'
      USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_meeting IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.plc22_steering_meetings mt
      WHERE mt.id = p_meeting AND mt.committee_id = c.id) THEN
    RAISE EXCEPTION 'initiation: meeting does not belong to this committee' USING ERRCODE = 'raise_exception'; END IF;
  IF p_meeting IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.plc22_steering_attendance at
       WHERE at.meeting_id = p_meeting AND at.seat_user_id = seat
         AND at.user_id = actor AND at.present AND NOT at.conflict_declared) THEN
    RAISE EXCEPTION 'initiation: a meeting vote needs the voter present for that seat (member or named deputy)'
      USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.plc22_steering_votes
    (committee_id, package_id, kind, subject_ref, voter_id, on_behalf_of, vote, reason, meeting_id)
  VALUES (c.id, p.id, p_kind, btrim(p_subject_ref), actor, seat, p_vote,
          nullif(btrim(coalesce(p_reason, '')), ''), p_meeting)
  ON CONFLICT (committee_id, kind, subject_ref, on_behalf_of) DO NOTHING
  RETURNING id INTO vote_id;
  IF vote_id IS NULL THEN
    RAISE EXCEPTION 'initiation: this seat has already voted on this subject' USING ERRCODE = 'raise_exception'; END IF;
  INSERT INTO public.plc22_events (record_id, item_code, event, actor_id, payload)
  VALUES (NULL, 'INIT-08', 'steering_vote_cast', actor,
          jsonb_build_object('package_id', p.id, 'kind', p_kind, 'subject_ref', p_subject_ref,
                             'seat', seat, 'vote', p_vote));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_steering_vote', 'steering_committee', c.id::text, actor,
          jsonb_build_object('kind', p_kind, 'subject_ref', p_subject_ref, 'seat', seat, 'vote', p_vote),
          p_reason, 'deliverables', 'api');
  -- The live vote is registered under the quorum policy at cast time
  -- (the named policy, or the stored active default) and evaluated live
  -- on the existing quorum engine; that evaluation is the only verdict.
  -- With no policy bound yet the vote stands as a live steering vote and
  -- is registered when the decision door binds its policy.
  policy := public.plc22_initiation_policy(p.code);
  IF v_policy_id IS NULL
     AND coalesce(policy ->> 'defaultQuorumPolicyId', '')
       ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    v_policy_id := (policy ->> 'defaultQuorumPolicyId')::uuid;
  END IF;
  preview := public.plc22_steering_quorum(c.id, p_kind, btrim(p_subject_ref));
  IF v_policy_id IS NOT NULL AND p_vote <> 'recused' THEN
    SELECT * INTO pol FROM public.approval_quorum_policies
     WHERE id = v_policy_id AND is_active;
    IF pol IS NULL THEN
      RAISE EXCEPTION 'initiation: quorum policy not found or inactive' USING ERRCODE = 'raise_exception'; END IF;
    IF NOT (seat = ANY (pol.eligible_user_ids)) THEN
      RAISE EXCEPTION 'initiation: counted seat is not eligible under the quorum policy'
        USING ERRCODE = 'raise_exception'; END IF;
    v_subject_id := c.id::text || ':' || p_kind || ':' || btrim(p_subject_ref);
    INSERT INTO public.approval_quorum_votes
      (policy_id, subject_type, subject_id, round, voter_id, decision, note)
    VALUES (pol.id, 'steering_committee', v_subject_id,
      greatest(1, coalesce(p_quorum_round, 1)), seat,
      CASE p_vote WHEN 'veto' THEN 'reject' ELSE p_vote END,
      'Steering Committee live vote ' || vote_id::text || ' cast by ' || actor::text)
    ON CONFLICT (policy_id, subject_type, subject_id, round, voter_id) DO NOTHING;
    evaluation := public.approval_quorum_evaluate(jsonb_build_object(
      'area', pol.area, 'register_key', pol.register_key,
      'subject_type', 'steering_committee', 'subject_id', v_subject_id,
      'round', greatest(1, coalesce(p_quorum_round, 1))));
  END IF;
  RETURN preview || jsonb_build_object(
    'quorum_policy_id', v_policy_id, 'evaluation', evaluation,
    'verdict', evaluation ->> 'state');
END $$;

-- Meetings: agenda, attendance and minutes. Minutes are a record, never a
-- decision; saving minutes inserts no decision and approves nothing.
CREATE OR REPLACE FUNCTION public.plc22_steering_meeting_save(p_package uuid, p_meeting jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('edit');
  p public.plc22_initiation_packages; c public.plc22_steering_committees;
  mt public.plc22_steering_meetings; a jsonb; allowed boolean;
  v_policy jsonb; seat_member public.plc22_steering_members; attendee uuid;
  seen_attendees uuid[] := ARRAY[]::uuid[]; present_count int := 0;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_package;
  SELECT * INTO c FROM public.plc22_steering_committees WHERE package_id = p_package;
  IF p IS NULL OR c IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: committee outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT c.chair_user_id = actor OR c.secretary_user_id = actor
    OR EXISTS (SELECT 1 FROM public.plc22_initiation_assignments x
      WHERE x.package_id = p.id AND x.user_id = actor AND x.status = 'active'
        AND x.role_code IN ('executive_sponsor','steering_secretary','pmo')) INTO allowed;
  IF NOT allowed THEN
    RAISE EXCEPTION 'initiation: chair, secretary, Sponsor or PMO manages committee meetings'
      USING ERRCODE = 'insufficient_privilege'; END IF;
  IF nullif(btrim(coalesce(p_meeting ->> 'title', '')), '') IS NULL
     OR nullif(p_meeting ->> 'scheduledAt', '') IS NULL THEN
    RAISE EXCEPTION 'initiation: meeting title and scheduled time required' USING ERRCODE = 'raise_exception'; END IF;
  IF coalesce(p_meeting ->> 'status', 'scheduled') NOT IN ('scheduled','held','cancelled') THEN
    RAISE EXCEPTION 'initiation: bad meeting status' USING ERRCODE = 'raise_exception'; END IF;
  IF coalesce(p_meeting ->> 'status', 'scheduled') = 'scheduled'
     AND jsonb_array_length(coalesce(p_meeting -> 'agenda', '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'initiation: meeting agenda required' USING ERRCODE = 'raise_exception'; END IF;
  IF coalesce(p_meeting ->> 'status', 'scheduled') = 'held'
     AND jsonb_array_length(coalesce(p_meeting -> 'attendance', '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'initiation: held meeting needs attendance' USING ERRCODE = 'raise_exception'; END IF;
  IF nullif(p_meeting ->> 'id', '') IS NOT NULL THEN
    SELECT * INTO mt FROM public.plc22_steering_meetings
     WHERE id = (p_meeting ->> 'id')::uuid AND committee_id = c.id FOR UPDATE;
    IF mt IS NULL THEN RAISE EXCEPTION 'initiation: meeting not found' USING ERRCODE = 'raise_exception'; END IF;
    UPDATE public.plc22_steering_meetings SET
      title = btrim(p_meeting ->> 'title'),
      scheduled_at = (p_meeting ->> 'scheduledAt')::timestamptz,
      agenda = coalesce(p_meeting -> 'agenda', agenda),
      status = coalesce(nullif(p_meeting ->> 'status', ''), status),
      minutes = coalesce(nullif(p_meeting ->> 'minutes', ''), minutes),
      minutes_by = CASE WHEN nullif(p_meeting ->> 'minutes', '') IS NOT NULL THEN actor ELSE minutes_by END,
      minutes_at = CASE WHEN nullif(p_meeting ->> 'minutes', '') IS NOT NULL THEN now() ELSE minutes_at END,
      pack = coalesce(p_meeting -> 'pack', pack), updated_at = now()
     WHERE id = mt.id RETURNING * INTO mt;
  ELSE
    INSERT INTO public.plc22_steering_meetings
      (committee_id, package_id, title, scheduled_at, agenda, status, minutes,
       minutes_by, minutes_at, pack, created_by, idempotency_key)
    VALUES (c.id, p.id, btrim(p_meeting ->> 'title'), (p_meeting ->> 'scheduledAt')::timestamptz,
      coalesce(p_meeting -> 'agenda', '[]'::jsonb),
      coalesce(nullif(p_meeting ->> 'status', ''), 'scheduled'),
      nullif(p_meeting ->> 'minutes', ''),
      CASE WHEN nullif(p_meeting ->> 'minutes', '') IS NOT NULL THEN actor END,
      CASE WHEN nullif(p_meeting ->> 'minutes', '') IS NOT NULL THEN now() END,
      coalesce(p_meeting -> 'pack', '{}'::jsonb), actor,
      nullif(p_meeting ->> 'idempotencyKey', ''))
    ON CONFLICT (package_id, idempotency_key) DO UPDATE SET updated_at = now()
    RETURNING * INTO mt;
  END IF;
  IF jsonb_typeof(p_meeting -> 'attendance') = 'array' THEN
    -- Attendance is claimed per seat, never in bulk: the attendee is the
    -- member or their named deputy, the seat is live at the meeting time,
    -- one person cannot present two seats, and a declared conflict is
    -- recorded as conflict (never counted present for quorum).
    FOR a IN SELECT * FROM jsonb_array_elements(p_meeting -> 'attendance') LOOP
      IF coalesce(a ->> 'seatUserId', '') = '' THEN
        RAISE EXCEPTION 'initiation: attendance seat is required' USING ERRCODE = 'raise_exception'; END IF;
      attendee := coalesce(nullif(a ->> 'userId', '')::uuid, (a ->> 'seatUserId')::uuid);
      SELECT * INTO seat_member FROM public.plc22_steering_members
       WHERE committee_id = c.id AND user_id = (a ->> 'seatUserId')::uuid
         AND status = 'active'
         AND (valid_from IS NULL OR valid_from <= mt.scheduled_at)
         AND (valid_to IS NULL OR valid_to > mt.scheduled_at);
      IF seat_member IS NULL THEN
        RAISE EXCEPTION 'initiation: attendance seat is not a live committee member at the meeting time'
          USING ERRCODE = 'raise_exception'; END IF;
      IF attendee <> seat_member.user_id AND attendee IS DISTINCT FROM seat_member.deputy_user_id THEN
        RAISE EXCEPTION 'initiation: attendee must be the member or their named deputy'
          USING ERRCODE = 'raise_exception'; END IF;
      IF attendee <> seat_member.user_id
         AND nullif(seat_member.delegation ->> 'validTo', '') IS NOT NULL
         AND (seat_member.delegation ->> 'validTo')::timestamptz <= mt.scheduled_at THEN
        RAISE EXCEPTION 'initiation: deputy delegation has expired at the meeting time'
          USING ERRCODE = 'raise_exception'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = attendee
                      AND u.status::text = 'active' AND u.deleted_at IS NULL) THEN
        RAISE EXCEPTION 'initiation: attendee is not an active user' USING ERRCODE = 'raise_exception'; END IF;
      IF coalesce((a ->> 'present')::boolean, false) THEN
        IF attendee = ANY (seen_attendees) THEN
          RAISE EXCEPTION 'initiation: one person cannot be present for two seats'
            USING ERRCODE = 'raise_exception'; END IF;
        seen_attendees := seen_attendees || attendee;
        present_count := present_count + 1;
        IF seat_member.conflict_declared
           AND NOT coalesce((a ->> 'conflictDeclared')::boolean, false) THEN
          RAISE EXCEPTION 'initiation: conflicted seat attendance must declare the conflict'
            USING ERRCODE = 'raise_exception'; END IF;
      END IF;
    END LOOP;
    IF mt.status = 'held' AND present_count = 0 THEN
      RAISE EXCEPTION 'initiation: held meeting needs at least one present member or named deputy'
        USING ERRCODE = 'raise_exception'; END IF;
    DELETE FROM public.plc22_steering_attendance WHERE meeting_id = mt.id;
    FOR a IN SELECT * FROM jsonb_array_elements(p_meeting -> 'attendance') LOOP
      INSERT INTO public.plc22_steering_attendance
        (meeting_id, seat_user_id, user_id, present, conflict_declared)
      VALUES (mt.id, (a ->> 'seatUserId')::uuid,
        coalesce(nullif(a ->> 'userId', '')::uuid, (a ->> 'seatUserId')::uuid),
        coalesce((a ->> 'present')::boolean, false),
        coalesce((a ->> 'conflictDeclared')::boolean, false)
          OR EXISTS (SELECT 1 FROM public.plc22_steering_members m2
                      WHERE m2.committee_id = c.id
                        AND m2.user_id = (a ->> 'seatUserId')::uuid
                        AND m2.conflict_declared))
      ON CONFLICT (meeting_id, seat_user_id) DO UPDATE
        SET user_id = EXCLUDED.user_id, present = EXCLUDED.present,
            conflict_declared = EXCLUDED.conflict_declared;
    END LOOP;
  END IF;
  -- Cadence: a held meeting sets the next meeting due date from policy;
  -- the tick schedules it (deduplicated) when no future meeting exists.
  v_policy := public.plc22_initiation_policy(p.code);
  IF mt.status = 'held' AND coalesce(v_policy ->> 'meetingCadence', '') <> 'exception_only' THEN
    UPDATE public.plc22_steering_committees
       SET next_meeting_at = mt.scheduled_at
             + make_interval(days => greatest(1,
                 coalesce((v_policy ->> 'meetingCadenceDays')::int, 30))),
           updated_at = now()
     WHERE id = c.id;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, module_key, via)
  VALUES ('plc22_steering_meeting_save', 'steering_committee', c.id::text, actor,
          to_jsonb(mt) || jsonb_build_object('minutes_is_decision', false), 'deliverables', 'api');
  -- Meeting notification rides the deduplicated trigger/outbox path.
  RETURN to_jsonb(mt) || jsonb_build_object('minutes_is_decision', false, 'attendance',
    coalesce((SELECT jsonb_agg(to_jsonb(at) ORDER BY at.seat_user_id)
      FROM public.plc22_steering_attendance at WHERE at.meeting_id = mt.id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_submit(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('edit'); p public.plc22_initiation_packages;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  IF p IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p.status NOT IN ('draft','returned') THEN
    RAISE EXCEPTION 'initiation: only a draft or returned package can be submitted' USING ERRCODE = 'raise_exception'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p.deficiencies, '[]'::jsonb)) d
             WHERE coalesce(d ->> 'severity', 'mandatory') = 'mandatory') THEN
    RAISE EXCEPTION 'initiation: mandatory deficiencies block submission' USING ERRCODE = 'raise_exception'; END IF;
  UPDATE public.plc22_initiation_packages
     SET status = 'in_review', submitted_by = actor, submitted_at = now(),
         version = version + 1, updated_at = now()
   WHERE id = p.id RETURNING * INTO p;
  INSERT INTO public.plc22_events (record_id, item_code, event, actor_id, payload)
  VALUES (NULL, 'INIT-01', 'initiation_submitted_frozen', actor,
          jsonb_build_object('package_id', p.id, 'fingerprint', p.fingerprint, 'version', p.version));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, module_key, via)
  VALUES ('plc22_initiation_submit', 'project_initiation_package', p.id::text, actor,
          public.plc22_initiation_json(p.id), 'deliverables', 'api');
  -- Status notification rides the deduplicated trigger/outbox path.
  RETURN public.plc22_initiation_json(p.id);
END $$;

-- Every committee decision binds an active quorum policy on the existing
-- quorum engine (#3528): a named policy from the decision pack, or the
-- stored active defaultQuorumPolicyId. Neither is optional and there is
-- no stored-snapshot fallback. The counted live steering votes are
-- registered into approval_quorum_votes under that policy (seat as
-- voter, deputy actor named in the note; a veto vote registers as the
-- reject it is under the policy reject threshold) and
-- approval_quorum_evaluate is read live. Its state is the sole
-- quorum/majority/veto verdict: the local plc22_steering_quorum count
-- travels only as a labelled preview and gates nothing. A recorded
-- 'vetoed' outcome is the engine 'rejected' verdict with a counted veto
-- vote on record; it is never a separate local verdict.
CREATE OR REPLACE FUNCTION public.plc22_steering_quorum_policy_eval(
  p_committee uuid, p_kind text, p_subject_ref text, p_decision text,
  p_named_policy uuid, p_policy jsonb, p_quorum jsonb, p_round int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE c public.plc22_steering_committees; pol record; -- approval_quorum_policies (9124) sorts after 12083 lexically; record avoids a creation-time type lookup
  v_policy_id uuid := p_named_policy; qeval jsonb; source text;
  verdict text; veto_counted boolean;
BEGIN
  SELECT * INTO c FROM public.plc22_steering_committees WHERE id = p_committee;
  IF c IS NULL THEN RAISE EXCEPTION 'initiation: committee not found' USING ERRCODE = 'raise_exception'; END IF;
  IF v_policy_id IS NULL
     AND coalesce(p_policy ->> 'defaultQuorumPolicyId', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    v_policy_id := (p_policy ->> 'defaultQuorumPolicyId')::uuid;
    source := 'stored_default_policy';
  ELSIF v_policy_id IS NOT NULL THEN
    source := 'named_policy';
  END IF;
  IF v_policy_id IS NULL THEN
    RAISE EXCEPTION 'initiation: quorum policy required: name an active quorum policy or store an active defaultQuorumPolicyId'
      USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO pol FROM public.approval_quorum_policies
   WHERE id = v_policy_id AND is_active;
  IF pol IS NULL THEN
    RAISE EXCEPTION 'initiation: quorum policy not found or inactive' USING ERRCODE = 'raise_exception'; END IF;
  -- Counted votes are the live-valid seats: active, voting, not
  -- conflicted, not a non-voting office, inside seat validity. Vote
  -- validity is checked here; quorum/majority/veto are not recomputed.
  IF EXISTS (SELECT 1 FROM public.plc22_steering_votes v
      JOIN public.plc22_steering_members m
        ON m.committee_id = v.committee_id AND m.user_id = v.on_behalf_of
       AND m.status = 'active' AND m.voting AND NOT m.conflict_declared
       AND NOT public.plc22_steering_non_voting(c.package_id, m.user_id)
       AND NOT public.plc22_steering_non_voting(c.package_id, v.voter_id)
       AND (m.valid_from IS NULL OR m.valid_from <= now())
       AND (m.valid_to IS NULL OR m.valid_to > now())
      WHERE v.committee_id = c.id AND v.kind = p_kind
        AND v.subject_ref = btrim(p_subject_ref) AND v.vote <> 'recused'
        AND NOT (v.on_behalf_of = ANY (pol.eligible_user_ids))) THEN
    RAISE EXCEPTION 'initiation: counted seat is not eligible under the quorum policy'
      USING ERRCODE = 'raise_exception'; END IF;
  INSERT INTO public.approval_quorum_votes
    (policy_id, subject_type, subject_id, round, voter_id, decision, note)
  SELECT pol.id, 'steering_committee',
         c.id::text || ':' || p_kind || ':' || btrim(p_subject_ref),
         greatest(1, coalesce(p_round, 1)), v.on_behalf_of,
         CASE v.vote WHEN 'veto' THEN 'reject' ELSE v.vote END,
         'Steering Committee live vote ' || v.id::text || ' cast by ' || v.voter_id::text
    FROM public.plc22_steering_votes v
    JOIN public.plc22_steering_members m
      ON m.committee_id = v.committee_id AND m.user_id = v.on_behalf_of
     AND m.status = 'active' AND m.voting AND NOT m.conflict_declared
     AND NOT public.plc22_steering_non_voting(c.package_id, m.user_id)
     AND NOT public.plc22_steering_non_voting(c.package_id, v.voter_id)
     AND (m.valid_from IS NULL OR m.valid_from <= now())
     AND (m.valid_to IS NULL OR m.valid_to > now())
   WHERE v.committee_id = c.id AND v.kind = p_kind
     AND v.subject_ref = btrim(p_subject_ref)
     AND v.vote IN ('approve','reject','abstain','veto')
  ON CONFLICT (policy_id, subject_type, subject_id, round, voter_id) DO NOTHING;
  qeval := public.approval_quorum_evaluate(jsonb_build_object(
    'area', pol.area, 'register_key', pol.register_key,
    'subject_type', 'steering_committee',
    'subject_id', c.id::text || ':' || p_kind || ':' || btrim(p_subject_ref),
    'round', greatest(1, coalesce(p_round, 1))));
  verdict := coalesce(qeval ->> 'state', '');
  SELECT EXISTS (SELECT 1 FROM public.plc22_steering_votes v
    JOIN public.plc22_steering_members m
      ON m.committee_id = v.committee_id AND m.user_id = v.on_behalf_of
     AND m.status = 'active' AND m.voting AND NOT m.conflict_declared
     AND NOT public.plc22_steering_non_voting(c.package_id, m.user_id)
     AND NOT public.plc22_steering_non_voting(c.package_id, v.voter_id)
    WHERE v.committee_id = c.id AND v.kind = p_kind
      AND v.subject_ref = btrim(p_subject_ref) AND v.vote = 'veto')
    INTO veto_counted;
  IF NOT ((p_decision = 'approved' AND verdict = 'approved')
       OR (p_decision = 'rejected' AND verdict = 'rejected')
       OR (p_decision = 'vetoed' AND verdict = 'rejected' AND veto_counted)) THEN
    RAISE EXCEPTION 'initiation: live quorum policy evaluation (%) does not match this decision (%)',
      verdict, p_decision USING ERRCODE = 'raise_exception'; END IF;
  RETURN jsonb_build_object('source', source, 'quorum_policy_id', pol.id,
    'area', pol.area, 'register_key', pol.register_key, 'evaluation', qeval,
    'verdict', verdict, 'verdict_source', 'approval_quorum_evaluate',
    'veto_counted', veto_counted,
    'preview', coalesce(p_quorum, '{}'::jsonb)
      || jsonb_build_object('preview_only', true));
END $$;

DROP FUNCTION IF EXISTS public.plc22_initiation_decide(uuid, text, text, jsonb, jsonb, text);
CREATE OR REPLACE FUNCTION public.plc22_initiation_decide(
  p_id uuid, p_decision text, p_reason text,
  p_links jsonb, p_follow_ups jsonb, p_idempotency text,
  p_quorum_policy uuid DEFAULT NULL, p_quorum_round int DEFAULT 1)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('approve');
  p public.plc22_initiation_packages; committee public.plc22_steering_committees;
  is_sponsor boolean; is_chair boolean; new_project uuid; portfolio uuid; quorum jsonb;
  policy jsonb; steering_required boolean; links jsonb; follow_ups jsonb;
  quorum_binding jsonb; decision_authority text;
BEGIN
  IF p_decision NOT IN ('approved','returned','rejected') THEN
    RAISE EXCEPTION 'initiation: bad decision' USING ERRCODE = 'raise_exception'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'initiation: decision reason required' USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  IF p IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF EXISTS (SELECT 1 FROM public.plc22_initiation_decisions d
             WHERE d.package_id = p.id AND d.idempotency_key = nullif(p_idempotency, '')) THEN
    RETURN public.plc22_initiation_json(p.id);
  END IF;
  IF p.status <> 'in_review' THEN
    RAISE EXCEPTION 'initiation: only an in-review frozen package can be decided' USING ERRCODE = 'raise_exception'; END IF;
  IF p_decision = 'approved' AND actor = p.created_by THEN
    RAISE EXCEPTION 'initiation: creator cannot approve their own package' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
    WHERE a.package_id = p.id AND a.user_id = actor AND a.role_code = 'executive_sponsor'
      AND a.is_primary AND a.status = 'active'
      AND (a.valid_from IS NULL OR a.valid_from <= now())
      AND (a.valid_to IS NULL OR a.valid_to > now())) INTO is_sponsor;
  SELECT * INTO committee FROM public.plc22_steering_committees WHERE package_id = p.id;
  is_chair := committee.chair_user_id = actor;
  policy := public.plc22_initiation_policy(p.code);
  links := public.plc22_initiation_validate_links(p.id, p_links);
  follow_ups := public.plc22_initiation_validate_follow_ups(p.id, 'initiation_package', p_follow_ups);
  steering_required := coalesce((p.payload #>> '{governance,steeringRequired}')::boolean, false)
    OR coalesce((p.payload #>> '{steering,required}')::boolean, false)
    OR coalesce(policy #> '{steeringRequiredFor,sizes}', '[]'::jsonb)
         @> to_jsonb(coalesce(p.payload #>> '{identity,size}', ''))
    OR coalesce(policy #> '{steeringRequiredFor,risks}', '[]'::jsonb)
         @> to_jsonb(coalesce(p.payload #>> '{identity,risk}', ''))
    OR coalesce(policy #> '{steeringRequiredFor,types}', '[]'::jsonb)
         @> to_jsonb(coalesce(p.payload #>> '{identity,type}', ''));
  -- Live votes only, cast by each voter on the frozen fingerprint
  -- subject; the local count is a labelled preview, never the verdict.
  quorum := CASE WHEN committee.id IS NULL THEN '{}'::jsonb
    ELSE public.plc22_steering_quorum(committee.id, 'initiation_package', coalesce(p.fingerprint, p.id::text)) END;
  -- Decision authority is explicit and never a fallback inside the
  -- committee door. PRINCE2/PMI: the Board authorizes initiation when
  -- policy forms a Steering Committee, and that committee decision
  -- always binds an active quorum policy evaluated live on the quorum
  -- engine. When policy forms no committee, the one accountable
  -- Executive/primary Sponsor authorizes alone: an Executive decision,
  -- named as such, not a committee decision and binding no quorum
  -- policy. Returning the package for rework is neither: it authorizes
  -- nothing, so the Sponsor or chair may return it without a committee
  -- verdict, recorded as return_for_rework.
  IF p_decision = 'returned' THEN
    IF NOT (is_sponsor OR is_chair) THEN
      RAISE EXCEPTION 'initiation: primary Sponsor or Steering chair returns the package for rework'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    decision_authority := 'return_for_rework';
    quorum_binding := jsonb_build_object(
      'source', 'return_for_rework_not_committee_decision',
      'decision_authority', decision_authority,
      'preview', quorum || jsonb_build_object('preview_only', true));
  ELSIF steering_required THEN
    IF committee.id IS NULL OR NOT (is_sponsor OR is_chair) THEN
      RAISE EXCEPTION 'initiation: Steering Committee decision required by stored policy; Sponsor alone cannot bypass it'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    decision_authority := 'steering_committee';
    quorum_binding := public.plc22_steering_quorum_policy_eval(committee.id,
      'initiation_package', coalesce(p.fingerprint, p.id::text), p_decision,
      p_quorum_policy, policy, quorum, coalesce(p_quorum_round, 1))
      || jsonb_build_object('decision_authority', decision_authority);
  ELSIF is_sponsor THEN
    decision_authority := 'executive_sponsor_no_committee';
    quorum_binding := jsonb_build_object(
      'source', 'executive_decision_no_committee_required_by_policy',
      'decision_authority', decision_authority,
      'preview', quorum || jsonb_build_object('preview_only', true));
  ELSIF is_chair AND committee.id IS NOT NULL THEN
    -- A chair who is not the Executive records only a committee
    -- decision, with its mandatory quorum policy and engine verdict.
    decision_authority := 'steering_committee';
    quorum_binding := public.plc22_steering_quorum_policy_eval(committee.id,
      'initiation_package', coalesce(p.fingerprint, p.id::text), p_decision,
      p_quorum_policy, policy, quorum, coalesce(p_quorum_round, 1))
      || jsonb_build_object('decision_authority', decision_authority);
  ELSE
    RAISE EXCEPTION 'initiation: primary Sponsor (Executive) or Steering Committee decision required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  INSERT INTO public.plc22_initiation_decisions
    (package_id, committee_id, kind, subject_ref, quorum_policy_id, pack, decision, reason, votes, quorum, links, follow_ups, decided_by, idempotency_key)
  VALUES (p.id, committee.id, 'initiation_package', coalesce(p.fingerprint, p.id::text),
          nullif(quorum_binding ->> 'quorum_policy_id', '')::uuid,
          jsonb_build_object('quorum_policy', quorum_binding,
                             'decision_authority', decision_authority,
                             'version', p.version, 'fingerprint', p.fingerprint),
          p_decision, p_reason,
          coalesce(quorum -> 'votes', '[]'::jsonb), coalesce(quorum, '{}'::jsonb),
          links, follow_ups, actor, nullif(p_idempotency, ''));

  IF p_decision = 'approved' THEN
    IF p.project_id IS NULL THEN
      IF EXISTS (SELECT 1 FROM public.projects WHERE code = p.code) THEN
        RAISE EXCEPTION 'initiation: project code already exists outside this package' USING ERRCODE = 'raise_exception'; END IF;
      INSERT INTO public.projects (code, name_en, name_ar, status, project_type, region_id, created_by)
      VALUES (p.code,
        coalesce(nullif(p.payload #>> '{identity,nameEn}', ''), p.code),
        nullif(p.payload #>> '{identity,nameAr}', ''), 'draft',
        coalesce(nullif(p.payload #>> '{identity,type}', ''), 'delivery'),
        nullif(p.payload #>> '{identity,regionId}', '')::int, actor)
      RETURNING id INTO new_project;
      portfolio := nullif(p.payload #>> '{identity,portfolioId}', '')::uuid;
      IF portfolio IS NOT NULL AND EXISTS (SELECT 1 FROM public.pmo_portfolios WHERE id = portfolio) THEN
        INSERT INTO public.pmo_portfolio_projects (portfolio_id, project_id, created_by)
        VALUES (portfolio, new_project, actor) ON CONFLICT DO NOTHING;
      END IF;
    ELSE
      new_project := p.project_id;
    END IF;
    INSERT INTO public.project_members (project_id, user_id, created_by)
    SELECT DISTINCT new_project, user_id, actor FROM (
      SELECT user_id FROM public.plc22_initiation_assignments WHERE package_id = p.id AND status = 'active'
      UNION SELECT m.user_id FROM public.plc22_steering_members m WHERE m.committee_id = committee.id AND m.status = 'active'
    ) s ON CONFLICT (project_id, user_id) DO NOTHING;
    UPDATE public.plc22_steering_committees
       SET project_id = new_project, status = 'formed', formed_at = coalesce(formed_at, now()), updated_at = now()
     WHERE id = committee.id;
    UPDATE public.plc22_initiation_packages
       SET status = 'approved_inactive', project_id = new_project,
           approved_by = actor, approved_at = now(), version = version + 1, updated_at = now()
     WHERE id = p.id RETURNING * INTO p;
  ELSE
    UPDATE public.plc22_initiation_packages
       SET status = CASE WHEN p_decision = 'returned' THEN 'returned' ELSE 'cancelled' END,
           version = version + 1, updated_at = now()
     WHERE id = p.id RETURNING * INTO p;
  END IF;
  INSERT INTO public.plc22_events (record_id, item_code, event, actor_id, payload)
  VALUES (NULL, 'INIT-08', 'initiation_decided:' || p_decision, actor,
          jsonb_build_object('package_id', p.id, 'project_id', p.project_id, 'reason', p_reason));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_initiation_decide', 'project_initiation_package', p.id::text, actor,
          public.plc22_initiation_json(p.id), p_reason, 'deliverables', 'api');
  -- Decision/status notification rides the deduplicated trigger/outbox path.
  RETURN public.plc22_initiation_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_activate(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('approve'); p public.plc22_initiation_packages;
  allowed boolean;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  IF p IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p.status <> 'approved_inactive' OR p.project_id IS NULL THEN
    RAISE EXCEPTION 'initiation: approval does not activate; approved-inactive package required' USING ERRCODE = 'raise_exception'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
      WHERE a.package_id = p.id AND a.user_id = actor AND a.status = 'active'
        AND a.role_code IN ('executive_sponsor','pmo')) INTO allowed;
  IF NOT allowed THEN
    RAISE EXCEPTION 'initiation: Sponsor or PMO activates after approval; Admin has no activation bypass' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.projects SET status = 'active', is_active = true, updated_at = now() WHERE id = p.project_id;
  UPDATE public.plc22_steering_committees SET status = 'active', updated_at = now()
   WHERE package_id = p.id AND status = 'formed';
  UPDATE public.plc22_initiation_packages
     SET status = 'active', activated_by = actor, activated_at = now(),
         version = version + 1, updated_at = now()
   WHERE id = p.id RETURNING * INTO p;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_initiation_activate', 'project_initiation_package', p.id::text, actor,
          public.plc22_initiation_json(p.id), p_reason, 'deliverables', 'api');
  -- Activation notification rides the deduplicated trigger/outbox path.
  RETURN public.plc22_initiation_json(p.id);
END $$;

-- Tolerance exception numbers are matched, never claimed: the limit is the
-- package tolerance capped by stored policy, the forecast is a live owner
-- record for this package/project, and escalation is recorded by its actor
-- before commitment (separate door below; decide re-reads that record).
-- p_require_actor_escalation is true only at the escalate door, where the
-- recorder is the escalating actor. At the decide door the chair/primary
-- Sponsor records the Board decision on an escalation recorded earlier by
-- any authorized actor; that prior record is matched there instead.
DROP FUNCTION IF EXISTS public.plc22_initiation_exception_check(uuid, jsonb, uuid);
CREATE OR REPLACE FUNCTION public.plc22_initiation_exception_check(
  p_package uuid, p_pack jsonb, p_actor uuid,
  p_require_actor_escalation boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE p public.plc22_initiation_packages; policy jsonb; tol jsonb := coalesce(p_pack -> 'tolerance', '{}'::jsonb);
  lvl text := tol ->> 'level'; metric text := tol ->> 'metric';
  pkg_level text; pkg_limit numeric; policy_limit numeric; allowed numeric;
  forecast numeric; claimed numeric; rec public.plc22_records; rec_forecast numeric;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_package;
  IF p IS NULL THEN RAISE EXCEPTION 'initiation: package not found' USING ERRCODE = 'raise_exception'; END IF;
  policy := public.plc22_initiation_policy(p.code);
  IF lvl NOT IN ('project','stage','work_package')
     OR metric NOT IN ('costPct','scheduleDays','benefitShortfallPct')
     OR nullif(tol ->> 'forecast', '') IS NULL OR nullif(tol ->> 'limit', '') IS NULL
     OR nullif(tol ->> 'commitmentAt', '') IS NULL
     OR (tol ->> 'commitmentAt')::timestamptz <= now()
     OR coalesce(tol ->> 'forecastRecordId', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     OR coalesce(tol #>> '{escalation,byUserId}', '')
          !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     OR (p_require_actor_escalation
         AND coalesce(tol #>> '{escalation,byUserId}', '') <> p_actor::text)
     OR nullif(tol #>> '{escalation,at}', '') IS NULL
     OR (tol #>> '{escalation,at}')::timestamptz > now()
     OR (tol #>> '{escalation,at}')::timestamptz >= (tol ->> 'commitmentAt')::timestamptz
     OR length(btrim(coalesce(tol #>> '{escalation,reason}', ''))) < 3 THEN
    RAISE EXCEPTION 'initiation: exception needs a forecast tolerance breach escalated by its actor before commitment'
      USING ERRCODE = 'raise_exception'; END IF;
  forecast := (tol ->> 'forecast')::numeric;
  claimed := (tol ->> 'limit')::numeric;
  pkg_level := CASE lvl WHEN 'work_package' THEN 'workPackage' ELSE lvl END;
  pkg_limit := (p.payload #>> ARRAY['tolerances', pkg_level, metric])::numeric;
  policy_limit := (policy #>> ARRAY['tolerances', pkg_level, metric])::numeric;
  allowed := CASE WHEN pkg_limit IS NULL THEN policy_limit
                  WHEN policy_limit IS NULL THEN pkg_limit
                  ELSE least(pkg_limit, policy_limit) END;
  IF allowed IS NULL OR abs(claimed - allowed) > 0.000001 THEN
    RAISE EXCEPTION 'initiation: exception limit % does not match the package/policy tolerance % for % %',
      claimed, allowed, lvl, metric USING ERRCODE = 'raise_exception'; END IF;
  IF forecast <= allowed THEN
    RAISE EXCEPTION 'initiation: exception forecast does not breach the matched tolerance limit'
      USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO rec FROM public.plc22_records
   WHERE id = (tol ->> 'forecastRecordId')::uuid AND deleted_at IS NULL
     AND (project_code = p.code
          OR payload ->> 'package_id' = p.id::text
          OR payload ->> 'packageId' = p.id::text
          OR (p.project_id IS NOT NULL
              AND (payload ->> 'project_id' = p.project_id::text
                   OR payload ->> 'projectId' = p.project_id::text)));
  IF rec IS NULL THEN
    RAISE EXCEPTION 'initiation: exception forecast is not a live owner record of this package/project'
      USING ERRCODE = 'raise_exception'; END IF;
  rec_forecast := coalesce((rec.payload ->> 'forecast')::numeric,
                           (rec.payload ->> metric)::numeric,
                           (rec.payload #>> '{tolerance,forecast}')::numeric);
  IF rec_forecast IS NULL OR abs(rec_forecast - forecast) > 0.000001
     OR (nullif(rec.payload ->> 'metric', '') IS NOT NULL AND rec.payload ->> 'metric' <> metric)
     OR (nullif(rec.payload ->> 'level', '') IS NOT NULL AND rec.payload ->> 'level' <> lvl) THEN
    RAISE EXCEPTION 'initiation: exception forecast does not match the live forecast record'
      USING ERRCODE = 'raise_exception'; END IF;
  IF rec.created_at >= (tol ->> 'commitmentAt')::timestamptz
     OR rec.created_at > (tol #>> '{escalation,at}')::timestamptz THEN
    RAISE EXCEPTION 'initiation: exception forecast record was not documented before escalation/commitment'
      USING ERRCODE = 'raise_exception'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = rec.owner_id
                  AND u.status::text = 'active' AND u.deleted_at IS NULL)
     OR NOT (EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
                      WHERE a.package_id = p.id AND a.user_id = rec.owner_id AND a.status = 'active')
             OR EXISTS (SELECT 1 FROM public.plc22_steering_committees c
                         JOIN public.plc22_steering_members m ON m.committee_id = c.id
                        WHERE c.package_id = p.id AND m.user_id = rec.owner_id AND m.status = 'active')
             OR (p.project_id IS NOT NULL AND EXISTS (
                   SELECT 1 FROM public.project_members pm
                    WHERE pm.project_id = p.project_id AND pm.user_id = rec.owner_id))) THEN
    RAISE EXCEPTION 'initiation: exception forecast record owner is not a live member of this package/project'
      USING ERRCODE = 'raise_exception'; END IF;
  RETURN tol || jsonb_build_object('matched_limit', allowed,
    'package_limit', pkg_limit, 'policy_limit', policy_limit,
    'forecast_record', jsonb_build_object('id', rec.id, 'kind', rec.kind,
      'title', rec.title, 'owner_id', rec.owner_id, 'created_at', rec.created_at,
      'updated_at', rec.updated_at));
END $$;

-- Record the escalation itself before commitment. The escalating actor
-- and the escalation time are server-derived (the signed-in actor and
-- now()); the client pack carries the tolerance numbers and the reason
-- only, never a claimed actor or a render-time clock. The steering
-- decide door refuses an exception without this prior record and reads
-- it back with its real actor and time.
CREATE OR REPLACE FUNCTION public.plc22_initiation_exception_escalate(
  p_id uuid, p_subject_ref text, p_pack jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('edit');
  p public.plc22_initiation_packages; checked jsonb; existing jsonb;
  pack jsonb; tol jsonb;
BEGIN
  IF nullif(btrim(coalesce(p_subject_ref, '')), '') IS NULL THEN
    RAISE EXCEPTION 'initiation: exception subject reference required' USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  IF p IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  tol := coalesce(p_pack -> 'tolerance', '{}'::jsonb);
  pack := jsonb_build_object('tolerance', tol || jsonb_build_object(
    'escalation', jsonb_build_object(
      'byUserId', actor, 'at', now(),
      'reason', coalesce(tol #>> '{escalation,reason}', ''))));
  checked := public.plc22_initiation_exception_check(p.id, pack, actor);
  SELECT e.payload INTO existing FROM public.plc22_events e
   WHERE e.item_code = 'INIT-08' AND e.event = 'exception_escalated'
     AND e.payload ->> 'package_id' = p.id::text
     AND e.payload ->> 'subject_ref' = btrim(p_subject_ref)
     AND e.actor_id = actor
   ORDER BY e.created_at DESC LIMIT 1;
  IF existing IS NOT NULL THEN
    RETURN jsonb_build_object('escalated', true, 'already_recorded', true,
      'package_id', p.id, 'subject_ref', btrim(p_subject_ref),
      'escalated_by', existing ->> 'escalated_by',
      'escalated_at', existing ->> 'escalated_at',
      'tolerance', existing -> 'tolerance');
  END IF;
  INSERT INTO public.plc22_events (record_id, item_code, event, actor_id, payload)
  VALUES (NULL, 'INIT-08', 'exception_escalated', actor,
          jsonb_build_object('package_id', p.id, 'subject_ref', btrim(p_subject_ref),
                             'tolerance', checked, 'escalated_by', actor,
                             'escalated_at', checked #>> '{escalation,at}',
                             'recorded_at', now()));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_exception_escalate', 'project_initiation_package', p.id::text, actor,
          jsonb_build_object('subject_ref', btrim(p_subject_ref), 'tolerance', checked),
          checked #>> '{escalation,reason}', 'deliverables', 'api');
  PERFORM public.plc22_initiation_notify_dedup(p.id,
    'Tolerance exception escalated before commitment',
    'Package ' || p.code || ': ' || (checked ->> 'level') || ' ' || (checked ->> 'metric')
      || ' forecast ' || (checked ->> 'forecast') || ' over limit ' || (checked ->> 'matched_limit') || '.',
    'init08:exception-escalated:' || p.id::text || ':' || btrim(p_subject_ref));
  RETURN jsonb_build_object('escalated', true, 'already_recorded', false,
    'package_id', p.id, 'subject_ref', btrim(p_subject_ref),
    'escalated_by', actor, 'escalated_at', checked #>> '{escalation,at}',
    'recorded_at', now(), 'tolerance', checked);
END $$;


CREATE OR REPLACE FUNCTION public.plc22_initiation_steering_decide(
  p_id uuid, p_kind text, p_subject_ref text, p_decision text, p_reason text,
  p_links jsonb, p_follow_ups jsonb, p_pack jsonb, p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('approve');
  p public.plc22_initiation_packages; committee public.plc22_steering_committees;
  quorum jsonb; mt public.plc22_steering_meetings; gate record; gate_id uuid; -- pmo_stage_gate_decisions (9795) sorts after 12083 lexically; record avoids a creation-time type lookup, and gate_id stays NULL when no gate decision is referenced (an unassigned record field would raise 55000)
  present_seats int; policy jsonb; links jsonb; follow_ups jsonb;
  quorum_binding jsonb; checked_tolerance jsonb; escalation_event jsonb;
BEGIN
  IF p_kind NOT IN ('business_case','charter','stage_gate','exception','closure','benefits','steering') THEN
    RAISE EXCEPTION 'initiation: bad steering decision kind' USING ERRCODE = 'raise_exception'; END IF;
  IF p_decision NOT IN ('approved','rejected','vetoed') THEN
    RAISE EXCEPTION 'initiation: bad steering decision' USING ERRCODE = 'raise_exception'; END IF;
  IF nullif(btrim(coalesce(p_subject_ref, '')), '') IS NULL
     OR length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'initiation: decision subject and reason required' USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  SELECT * INTO committee FROM public.plc22_steering_committees WHERE package_id = p_id;
  IF p IS NULL OR committee IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: committee outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF EXISTS (SELECT 1 FROM public.plc22_initiation_decisions d
             WHERE d.package_id = p.id AND d.idempotency_key = nullif(p_idempotency, '')) THEN
    RETURN public.plc22_initiation_json(p.id);
  END IF;
  IF committee.status NOT IN ('formed','active') THEN
    RAISE EXCEPTION 'initiation: Steering Committee is not formed' USING ERRCODE = 'raise_exception'; END IF;
  IF committee.chair_user_id <> actor AND NOT EXISTS (
      SELECT 1 FROM public.plc22_initiation_assignments a WHERE a.package_id = p.id
        AND a.user_id = actor AND a.role_code = 'executive_sponsor' AND a.is_primary AND a.status = 'active') THEN
    RAISE EXCEPTION 'initiation: chair or primary Sponsor records the Board decision' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- Decision pack: frozen version/fingerprint plus evidence, Business Case
  -- and Charter links, reason and follow-ups. Minutes alone decide nothing.
  IF coalesce(p_pack ->> 'fingerprint', '') <> coalesce(p.fingerprint, '')
     OR coalesce((p_pack ->> 'version')::int, -1) <> p.version THEN
    RAISE EXCEPTION 'initiation: decision pack must pin the current package version and fingerprint'
      USING ERRCODE = 'raise_exception'; END IF;
  policy := public.plc22_initiation_policy(p.code);
  links := public.plc22_initiation_validate_links(p.id, p_links);
  follow_ups := public.plc22_initiation_validate_follow_ups(p.id, p_kind, p_follow_ups);
  -- Live votes, cast by each voter; the recorder cannot fabricate them.
  -- The local count is a labelled preview only: the sole verdict is the
  -- quorum-policy evaluation below, so no local quorum/majority/veto
  -- calculation gates this decision before or beside the engine.
  quorum := public.plc22_steering_quorum(committee.id, p_kind, btrim(p_subject_ref));
  IF nullif(p_pack ->> 'meetingId', '') IS NOT NULL THEN
    SELECT * INTO mt FROM public.plc22_steering_meetings
     WHERE id = (p_pack ->> 'meetingId')::uuid AND committee_id = committee.id;
    IF mt IS NULL OR mt.status <> 'held' THEN
      RAISE EXCEPTION 'initiation: decision meeting must be a held committee meeting' USING ERRCODE = 'raise_exception'; END IF;
    SELECT count(DISTINCT at.seat_user_id) INTO present_seats
      FROM public.plc22_steering_attendance at
      JOIN public.plc22_steering_members m ON m.committee_id = committee.id
       AND m.user_id = at.seat_user_id AND m.voting AND m.status = 'active'
       AND NOT m.conflict_declared
       AND NOT public.plc22_steering_non_voting(p.id, m.user_id)
       AND NOT public.plc22_steering_non_voting(p.id, at.user_id)
       AND (at.user_id = m.user_id OR at.user_id = m.deputy_user_id)
       AND (m.valid_from IS NULL OR m.valid_from <= mt.scheduled_at)
       AND (m.valid_to IS NULL OR m.valid_to > mt.scheduled_at)
     WHERE at.meeting_id = mt.id AND at.present AND NOT at.conflict_declared;
    -- Attendance is a presence record, not a second quorum calculator:
    -- counted meeting votes need their voter present (checked next) and
    -- the engine evaluation alone decides whether quorum is met.
    IF present_seats = 0 THEN
      RAISE EXCEPTION 'initiation: decision meeting has no present voting seat' USING ERRCODE = 'raise_exception'; END IF;
    IF EXISTS (SELECT 1 FROM public.plc22_steering_votes v
                WHERE v.committee_id = committee.id AND v.kind = p_kind
                  AND v.subject_ref = btrim(p_subject_ref) AND v.vote <> 'recused'
                  AND NOT EXISTS (SELECT 1 FROM public.plc22_steering_attendance at
                                   WHERE at.meeting_id = mt.id
                                     AND at.seat_user_id = v.on_behalf_of
                                     AND at.user_id = v.voter_id
                                     AND at.present AND NOT at.conflict_declared)) THEN
      RAISE EXCEPTION 'initiation: counted meeting votes need the voter present for that seat'
        USING ERRCODE = 'raise_exception'; END IF;
  END IF;
  -- Stage-gate decisions must reference the live gate decision for this
  -- project; any gate reference on another kind is also read live.
  IF p_kind = 'stage_gate' AND nullif(p_pack ->> 'gateDecisionId', '') IS NULL THEN
    RAISE EXCEPTION 'initiation: stage_gate decision must reference the live gate decision'
      USING ERRCODE = 'raise_exception'; END IF;
  IF nullif(p_pack ->> 'gateDecisionId', '') IS NOT NULL THEN
    SELECT * INTO gate FROM public.pmo_stage_gate_decisions
     WHERE id = (p_pack ->> 'gateDecisionId')::uuid;
    IF gate IS NULL OR gate.subject_kind <> 'project' OR gate.subject_id IS DISTINCT FROM p.project_id THEN
      RAISE EXCEPTION 'initiation: gate decision does not belong to this project' USING ERRCODE = 'raise_exception'; END IF;
    IF (gate.decision = 'go' AND p_decision <> 'approved')
       OR (gate.decision IN ('kill','hold','recycle') AND p_decision <> 'rejected') THEN
      RAISE EXCEPTION 'initiation: steering decision must match the live gate decision' USING ERRCODE = 'raise_exception'; END IF;
    gate_id := gate.id;
    p_pack := p_pack || jsonb_build_object('gate', public.pmo_stage_gate_decision_json(gate));
  END IF;
  -- Tolerance exception: matched limit, live forecast owner record, and a
  -- prior escalation record by its actor before commitment. A commitment
  -- already made is never retro-approved here. This is checked before the
  -- quorum-policy evaluation, so a late exception is refused for that
  -- reason even when no votes were cast for it.
  IF p_kind = 'exception' THEN
    -- The escalation was recorded earlier by its own authorized actor
    -- (for example the Project Manager); the chair/primary Sponsor who
    -- records this decision need not be that actor. The pack must name
    -- the recorded escalating actor and time exactly.
    checked_tolerance := public.plc22_initiation_exception_check(p.id, p_pack, actor, false);
    SELECT e.payload INTO escalation_event FROM public.plc22_events e
     WHERE e.item_code = 'INIT-08' AND e.event = 'exception_escalated'
       AND e.payload ->> 'package_id' = p.id::text
       AND e.payload ->> 'subject_ref' = btrim(p_subject_ref)
       AND e.actor_id = (checked_tolerance #>> '{escalation,byUserId}')::uuid
       AND e.payload ->> 'escalated_by' = checked_tolerance #>> '{escalation,byUserId}'
       AND (e.payload ->> 'escalated_at')::timestamptz
             = (checked_tolerance #>> '{escalation,at}')::timestamptz
       AND e.created_at < (checked_tolerance ->> 'commitmentAt')::timestamptz
       AND e.payload #>> '{tolerance,forecastRecordId}'
             = checked_tolerance ->> 'forecastRecordId'
       AND e.payload #>> '{tolerance,metric}' = checked_tolerance ->> 'metric'
       AND e.payload #>> '{tolerance,level}' = checked_tolerance ->> 'level'
       AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = e.actor_id
                    AND u.status::text = 'active' AND u.deleted_at IS NULL)
       AND (EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
                     WHERE a.package_id = p.id AND a.user_id = e.actor_id
                       AND a.status = 'active')
            OR EXISTS (SELECT 1 FROM public.plc22_steering_committees c
                        JOIN public.plc22_steering_members m ON m.committee_id = c.id
                       WHERE c.package_id = p.id AND m.user_id = e.actor_id
                         AND m.status = 'active')
            OR (p.project_id IS NOT NULL AND EXISTS (
                  SELECT 1 FROM public.project_members pm
                   WHERE pm.project_id = p.project_id AND pm.user_id = e.actor_id)))
     ORDER BY e.created_at DESC LIMIT 1;
    IF escalation_event IS NULL THEN
      RAISE EXCEPTION 'initiation: exception needs a prior escalation record by an authorized actor before commitment'
        USING ERRCODE = 'raise_exception'; END IF;
    p_pack := jsonb_set(p_pack, '{tolerance}',
      checked_tolerance || jsonb_build_object('escalation_record', escalation_event));
  ELSIF p_pack ? 'tolerance' THEN
    RAISE EXCEPTION 'initiation: tolerance pack belongs only to an exception decision'
      USING ERRCODE = 'raise_exception';
  END IF;
  -- Every committee decision binds a named active quorum policy or the
  -- stored active default, evaluated live on the quorum engine; neither
  -- named nor default is refused, with no snapshot fallback. The engine
  -- state is the sole quorum/majority/veto verdict for the decision.
  quorum_binding := public.plc22_steering_quorum_policy_eval(committee.id,
    p_kind, btrim(p_subject_ref), p_decision,
    nullif(p_pack ->> 'quorumPolicyId', '')::uuid, policy, quorum,
    coalesce((p_pack ->> 'quorumRound')::int, 1));
  p_pack := p_pack || jsonb_build_object('quorum_policy', quorum_binding,
    'quorum_evaluation', quorum_binding -> 'evaluation');
  INSERT INTO public.plc22_initiation_decisions
    (package_id, committee_id, kind, subject_ref, meeting_id, gate_decision_id,
     quorum_policy_id, pack, decision, reason, votes, quorum, links, follow_ups, decided_by, idempotency_key)
  VALUES (p.id, committee.id, p_kind, btrim(p_subject_ref), mt.id, gate_id,
          nullif(quorum_binding ->> 'quorum_policy_id', '')::uuid,
          coalesce(p_pack, '{}'::jsonb), p_decision, p_reason,
          coalesce(quorum -> 'votes', '[]'::jsonb), quorum,
          links, follow_ups, actor, nullif(p_idempotency, ''));
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_steering_decide', 'steering_committee', committee.id::text, actor,
          public.plc22_initiation_json(p.id), p_reason, 'deliverables', 'api');
  -- Decision notification rides the deduplicated trigger/outbox path.
  RETURN public.plc22_initiation_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_ai_draft_save(
  p_id uuid, p_changes jsonb, p_diff jsonb, p_base_version int, p_idempotency text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('edit'); p public.plc22_initiation_packages; d public.plc22_initiation_ai_drafts;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  IF p IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p.status NOT IN ('draft','returned') THEN
    RAISE EXCEPTION 'initiation: AI Draft applies only to a draft package' USING ERRCODE = 'raise_exception'; END IF;
  IF p.version <> p_base_version THEN
    RAISE EXCEPTION 'initiation: AI Draft base version conflict' USING ERRCODE = 'raise_exception'; END IF;
  INSERT INTO public.plc22_initiation_ai_drafts
    (package_id, actor_id, changes, diff, base_version, idempotency_key)
  VALUES (p.id, actor, coalesce(p_changes, '[]'::jsonb), coalesce(p_diff, '[]'::jsonb),
          p_base_version, nullif(p_idempotency, ''))
  ON CONFLICT (package_id, actor_id, idempotency_key) DO UPDATE SET updated_at = now()
  RETURNING * INTO d;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, module_key, via)
  VALUES ('plc22_initiation_ai_draft', 'project_initiation_package', p.id::text, actor,
          to_jsonb(d), 'deliverables', 'api');
  RETURN to_jsonb(d) || jsonb_build_object('draft_only', true, 'can_approve', false,
    'can_send', false, 'can_activate', false, 'can_change_evidence', false);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_ai_draft_apply(
  p_draft uuid, p_payload jsonb, p_deficiencies jsonb, p_fingerprint text, p_action text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('edit');
  d public.plc22_initiation_ai_drafts; p public.plc22_initiation_packages;
BEGIN
  SELECT * INTO d FROM public.plc22_initiation_ai_drafts WHERE id = p_draft FOR UPDATE;
  IF d IS NULL THEN RAISE EXCEPTION 'initiation: AI Draft not found' USING ERRCODE = 'raise_exception'; END IF;
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = d.package_id FOR UPDATE;
  IF NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_action = 'reject' THEN
    UPDATE public.plc22_initiation_ai_drafts SET status = 'rejected', reviewed_by = actor,
      reviewed_at = now(), updated_at = now() WHERE id = d.id;
    RETURN public.plc22_initiation_json(p.id);
  END IF;
  IF p_action = 'undo' THEN
    IF d.status <> 'applied_to_draft' OR d.undo_payload IS NULL OR p.status NOT IN ('draft','returned') THEN
      RAISE EXCEPTION 'initiation: AI Draft cannot be undone now' USING ERRCODE = 'raise_exception'; END IF;
    PERFORM public.plc22_initiation_save(p.id, d.undo_payload -> 'payload',
      d.undo_payload -> 'deficiencies', d.undo_payload ->> 'fingerprint', NULL);
    UPDATE public.plc22_initiation_ai_drafts SET status = 'undone', reviewed_by = actor,
      reviewed_at = now(), updated_at = now() WHERE id = d.id;
    RETURN public.plc22_initiation_json(p.id);
  END IF;
  IF p_action <> 'apply' THEN RAISE EXCEPTION 'initiation: bad AI Draft action' USING ERRCODE = 'raise_exception'; END IF;
  IF actor = d.actor_id THEN
    RAISE EXCEPTION 'initiation: AI Draft maker cannot review-approve their own draft; a different human always reviews, Admin included'
      USING ERRCODE = 'insufficient_privilege'; END IF;
  IF d.status <> 'draft' OR p.status NOT IN ('draft','returned') OR p.version <> d.base_version THEN
    RAISE EXCEPTION 'initiation: AI Draft is stale or package is frozen' USING ERRCODE = 'raise_exception'; END IF;
  -- Review/approve here approves only applying a Draft to a draft package.
  UPDATE public.plc22_initiation_ai_drafts
     SET status = 'applied_to_draft',
         undo_payload = jsonb_build_object('payload', p.payload,
           'deficiencies', p.deficiencies, 'fingerprint', p.fingerprint),
         reviewed_by = actor,
         reviewed_at = now(), applied_by = actor, applied_at = now(), updated_at = now()
   WHERE id = d.id;
  PERFORM public.plc22_initiation_save(p.id, p_payload, p_deficiencies, p_fingerprint, NULL);
  RETURN public.plc22_initiation_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_dashboard() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('view');
BEGIN
  RETURN jsonb_build_object(
    'packages', coalesce((SELECT jsonb_agg(public.plc22_initiation_json(p.id) ORDER BY p.updated_at DESC)
      FROM public.plc22_initiation_packages p
      WHERE public.plc22_initiation_visible(p.id, actor)), '[]'::jsonb),
    'counts', coalesce((SELECT jsonb_object_agg(status, n) FROM (
      SELECT p.status, count(*)::int AS n FROM public.plc22_initiation_packages p
      WHERE public.plc22_initiation_visible(p.id, actor) GROUP BY p.status) s), '{}'::jsonb),
    'steering_formed', (SELECT count(*)::int FROM public.plc22_steering_committees c
      WHERE c.status IN ('formed','active') AND public.plc22_initiation_visible(c.package_id, actor)),
    'meetings_due', (SELECT count(*)::int FROM public.plc22_steering_meetings mt
      WHERE mt.status = 'scheduled' AND mt.scheduled_at <= now() + interval '7 days'
        AND public.plc22_initiation_visible(mt.package_id, actor)),
    'decisions_due', (SELECT count(*)::int FROM public.plc22_initiation_packages p
      WHERE p.status = 'in_review' AND public.plc22_initiation_visible(p.id, actor)));
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_dissolve(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('approve'); p public.plc22_initiation_packages;
BEGIN
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  IF p IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p.status NOT IN ('closed','benefits','cancelled') THEN
    RAISE EXCEPTION 'initiation: committee dissolves at closure; history is retained' USING ERRCODE = 'raise_exception'; END IF;
  UPDATE public.plc22_steering_committees
     SET status = 'dissolved', dissolved_at = now(), updated_at = now() WHERE package_id = p.id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_steering_dissolve', 'project_initiation_package', p.id::text, actor,
          public.plc22_initiation_json(p.id), p_reason, 'deliverables', 'api');
  PERFORM public.plc22_initiation_notify_dedup(p.id, 'Steering Committee dissolved',
    'Package ' || p.code || ' committee dissolved at closure; history retained.',
    'init08:dissolved:' || p.id::text);
  RETURN public.plc22_initiation_json(p.id);
END $$;

CREATE OR REPLACE FUNCTION public.plc22_initiation_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; escalated int := 0; meeting_alerts int := 0;
  next_meetings int := 0; policy jsonb; review_days int; lead_days int;
  minutes_days int; cadence_days int; target_at timestamptz; creator uuid;
  inserted int;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'initiation: actor or signed job required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtext('sham.plc22_initiation')) THEN
    RETURN jsonb_build_object('escalated', 0, 'locked', true); END IF;
  -- Thresholds come from stored policy, never fixed constants here.
  policy := public.plc22_initiation_policy(NULL);
  review_days := greatest(1, coalesce((policy ->> 'reviewDeadlineDays')::int, 10));
  lead_days := greatest(1, coalesce((policy ->> 'decisionPackLeadDays')::int, 3));
  minutes_days := greatest(1, coalesce((policy ->> 'minutesDueDays')::int, 2));
  cadence_days := greatest(1, coalesce((policy ->> 'meetingCadenceDays')::int, 30));
  FOR r IN SELECT p.*, public.plc22_initiation_policy(p.code) AS pkg_policy
             FROM public.plc22_initiation_packages p
           WHERE p.status = 'in_review'
             AND p.submitted_at < now() - make_interval(days =>
                   greatest(1, coalesce((public.plc22_initiation_policy(p.code)
                     ->> 'reviewDeadlineDays')::int, review_days)))
             AND NOT EXISTS (SELECT 1 FROM public.plc22_events e
               WHERE e.item_code = 'INIT-01' AND e.event = 'initiation_review_escalated'
                 AND e.payload ->> 'package_id' = p.id::text
                 AND e.created_at > now() - interval '24 hours')
           ORDER BY p.submitted_at LIMIT 200 FOR UPDATE OF p SKIP LOCKED LOOP
    INSERT INTO public.plc22_events (record_id, item_code, event, payload)
    VALUES (NULL, 'INIT-01', 'initiation_review_escalated',
            jsonb_build_object('package_id', r.id, 'submitted_at', r.submitted_at,
              'review_deadline_days', coalesce((r.pkg_policy ->> 'reviewDeadlineDays')::int, review_days)));
    PERFORM public.plc22_initiation_notify_dedup(r.id, 'Initiation decision overdue',
      'Package ' || r.code || ' awaits Sponsor/Steering Committee decision. Silence is not approval.',
      'init08:review-overdue:' || r.id::text || ':' || to_char(now(), 'YYYY-MM-DD'));
    escalated := escalated + 1;
  END LOOP;
  FOR r IN SELECT mt.*, p.code AS pkg_code,
                  public.plc22_initiation_policy(p.code) AS pkg_policy
             FROM public.plc22_steering_meetings mt
             JOIN public.plc22_initiation_packages p ON p.id = mt.package_id
           WHERE ((mt.status = 'scheduled' AND mt.scheduled_at BETWEEN now()
                     AND now() + make_interval(days => greatest(1,
                       coalesce((public.plc22_initiation_policy(p.code)
                         ->> 'decisionPackLeadDays')::int, lead_days))))
               OR (mt.status = 'held' AND mt.minutes IS NULL
                   AND mt.scheduled_at < now() - make_interval(days => greatest(1,
                       coalesce((public.plc22_initiation_policy(p.code)
                         ->> 'minutesDueDays')::int, minutes_days)))))
             AND NOT EXISTS (SELECT 1 FROM public.plc22_events e
               WHERE e.item_code = 'INIT-08' AND e.event = 'steering_meeting_alert'
                 AND e.payload ->> 'meeting_id' = mt.id::text
                 AND e.created_at > now() - interval '24 hours')
           ORDER BY mt.scheduled_at LIMIT 200 LOOP
    INSERT INTO public.plc22_events (record_id, item_code, event, payload)
    VALUES (NULL, 'INIT-08', 'steering_meeting_alert',
            jsonb_build_object('meeting_id', r.id, 'package_id', r.package_id, 'status', r.status,
              'decision_pack_lead_days', coalesce((r.pkg_policy ->> 'decisionPackLeadDays')::int, lead_days),
              'minutes_due_days', coalesce((r.pkg_policy ->> 'minutesDueDays')::int, minutes_days)));
    PERFORM public.plc22_initiation_notify_dedup(r.package_id,
      CASE WHEN r.status = 'held' THEN 'Steering Committee minutes overdue'
           ELSE 'Steering Committee meeting due' END,
      r.title || ' (' || r.pkg_code || ') at ' || r.scheduled_at::text ||
      '. Minutes are a record, not a decision; silence is not approval.',
      'init08:meeting-alert:' || r.id::text || ':' || r.status || ':'
        || to_char(now(), 'YYYY-MM-DD'));
    meeting_alerts := meeting_alerts + 1;
  END LOOP;
  -- Cadence next meeting: formed/active committees with no future scheduled
  -- meeting get the next cadence meeting scheduled once (idempotency key),
  -- at last held/formation + cadence days from stored policy.
  FOR r IN SELECT c.*, p.code AS pkg_code,
                  public.plc22_initiation_policy(p.code) AS pkg_policy,
                  (SELECT max(mt.scheduled_at) FROM public.plc22_steering_meetings mt
                    WHERE mt.committee_id = c.id AND mt.status = 'held') AS last_held_at
             FROM public.plc22_steering_committees c
             JOIN public.plc22_initiation_packages p ON p.id = c.package_id
            WHERE c.status IN ('formed','active')
              AND p.status IN ('approved_inactive','active')
              AND coalesce(public.plc22_initiation_policy(p.code) ->> 'meetingCadence', '')
                    <> 'exception_only'
              AND NOT EXISTS (SELECT 1 FROM public.plc22_steering_meetings mt
                               WHERE mt.committee_id = c.id AND mt.status = 'scheduled'
                                 AND mt.scheduled_at > now())
            ORDER BY c.updated_at LIMIT 200 LOOP
    cadence_days := greatest(1, coalesce((r.pkg_policy ->> 'meetingCadenceDays')::int, 30));
    lead_days := greatest(1, coalesce((r.pkg_policy ->> 'decisionPackLeadDays')::int, 3));
    target_at := coalesce(r.next_meeting_at,
                          coalesce(r.last_held_at, r.formed_at, r.created_at)
                            + make_interval(days => cadence_days));
    IF target_at > now() + make_interval(days => lead_days) THEN
      UPDATE public.plc22_steering_committees
         SET next_meeting_at = target_at, updated_at = now() WHERE id = r.id;
      CONTINUE;
    END IF;
    IF target_at <= now() THEN
      target_at := now() + make_interval(days => lead_days);
    END IF;
    creator := coalesce(r.chair_user_id, r.secretary_user_id,
      (SELECT a.user_id FROM public.plc22_initiation_assignments a
        WHERE a.package_id = r.package_id AND a.role_code = 'executive_sponsor'
          AND a.is_primary AND a.status = 'active' LIMIT 1));
    IF creator IS NULL THEN CONTINUE; END IF;
    INSERT INTO public.plc22_steering_meetings
      (committee_id, package_id, title, scheduled_at, agenda, status, pack,
       created_by, idempotency_key)
    VALUES (r.id, r.package_id, 'Steering Committee meeting (cadence)',
      target_at, '["Decision pack review", "Follow-ups and exceptions"]'::jsonb,
      'scheduled', jsonb_build_object('cadence_days', cadence_days,
        'meeting_cadence', r.pkg_policy ->> 'meetingCadence'),
      creator, 'auto-cadence:' || r.id::text || ':' || to_char(target_at, 'YYYY-MM-DD'))
    ON CONFLICT (package_id, idempotency_key) DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
    IF inserted > 0 THEN
      next_meetings := next_meetings + 1;
      INSERT INTO public.plc22_events (record_id, item_code, event, payload)
      VALUES (NULL, 'INIT-08', 'steering_next_meeting_scheduled',
              jsonb_build_object('committee_id', r.id, 'package_id', r.package_id,
                                 'scheduled_at', target_at, 'cadence_days', cadence_days));
    END IF;
    UPDATE public.plc22_steering_committees
       SET next_meeting_at = target_at, updated_at = now() WHERE id = r.id;
  END LOOP;
  RETURN jsonb_build_object('escalated', escalated, 'meeting_alerts', meeting_alerts,
    'next_meetings_scheduled', next_meetings,
    'review_deadline_days', review_days,
    'outbox', public.plc22_outbox_dispatch(100));
END $$;

-- plc22_initiation_decide seats project_members through this definer door:
-- pmis_definer (BYPASSRLS) needs SELECT and INSERT on it, nothing more, and
-- the app roles keep no write right. Guarded: in lexicographic migration
-- order this file runs before 7226 creates project_members, and 9643 (which
-- sorts after 7226) grants the same rights then; in numeric order this block
-- grants them here. Idempotent either way.
DO $$ BEGIN
  IF to_regclass('public.project_members') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT, INSERT ON public.project_members TO pmis_definer';
  END IF;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.plc22_initiation_actor(text)','public.plc22_initiation_visible(uuid,uuid)',
    'public.plc22_initiation_json(uuid)','public.plc22_initiation_notify(uuid,text,text)',
    'public.plc22_initiation_users(text)',
    'public.plc22_initiation_save(uuid,jsonb,jsonb,text,text)',
    'public.plc22_initiation_list(text)','public.plc22_initiation_get(uuid)',
    'public.plc22_initiation_submit(uuid)',
    'public.plc22_steering_quorum(uuid,text,text)',
    'public.plc22_steering_vote(uuid,text,text,uuid,text,text,uuid,uuid,integer)',
    'public.plc22_steering_meeting_save(uuid,jsonb)',
    'public.plc22_initiation_decide(uuid,text,text,jsonb,jsonb,text,uuid,integer)',
    'public.plc22_initiation_activate(uuid,text)',
    'public.plc22_initiation_steering_decide(uuid,text,text,text,text,jsonb,jsonb,jsonb,text)',
    'public.plc22_initiation_ai_draft_save(uuid,jsonb,jsonb,integer,text)',
    'public.plc22_initiation_ai_draft_apply(uuid,jsonb,jsonb,text,text)',
    'public.plc22_initiation_dashboard()','public.plc22_initiation_dissolve(uuid,text)',
    'public.plc22_initiation_tick()',
    'public.plc22_initiation_policy_defaults()',
    'public.plc22_initiation_majority_rank(text)',
    'public.plc22_initiation_cadence_rank(text)',
    'public.plc22_initiation_pmo_mode_rank(text)',
    'public.plc22_initiation_authority_rank(text)',
    'public.plc22_initiation_risk_rank(text)',
    'public.plc22_initiation_policy_complete(jsonb)',
    'public.plc22_initiation_policy_merge(jsonb,jsonb)',
    'public.plc22_initiation_policy(text)',
    'public.plc22_steering_non_voting(uuid,uuid)',
    'public.plc22_initiation_validate_links(uuid,jsonb)',
    'public.plc22_initiation_validate_follow_ups(uuid,text,jsonb)',
    'public.plc22_initiation_notify_dedup(uuid,text,text,text)',
    'public.plc22_initiation_outbox_trigger()',
    'public.plc22_steering_quorum_policy_eval(uuid,text,text,text,uuid,jsonb,jsonb,integer)',
    'public.plc22_initiation_exception_check(uuid,jsonb,uuid,boolean)',
    'public.plc22_initiation_exception_escalate(uuid,text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

SET check_function_bodies = on;
