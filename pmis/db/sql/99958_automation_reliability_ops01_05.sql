-- 99958_automation_reliability_ops01_05 (OPS-01..OPS-05, 2026-12-23):
-- the automation/integration reliability layer over the engines that exist
-- (4297 automation flows + 4298 ordered event bus + 9991 integration
-- framework + 99994 circuit/dead-letter). Nothing parallel: one settings
-- key (automation.reliability), one journal, one review queue, one saga
-- ledger, one service-identity registry, one dry-run report store.
--   * OPS-01 ECHO / PING-PONG: every event through the one intake door
--     automation_emit_event carries an envelope (origin_actor,
--     correlation_id, hop_depth, max_hop_depth) stamped on
--     automation_event_outbox and journalled in automation_event_journal.
--     automation_event_guard() is the adapter door connectors/triggers
--     call before emitting: a hop past max_hop_depth is suppressed, an
--     actor re-entering its own correlation chain at a deeper hop (the
--     ping-pong cycle A -> B -> A) is suppressed, an exact repeat is the
--     existing canonical duplicate (never a second fire). Suppression is
--     journalled and returned, never silent, never an exception into the
--     emitting engine.
--   * OPS-02 FIELD CONFLICT POLICY: integration_conflict_policies is one
--     row per (connector, record type, field) with strategy pmis_wins /
--     external_wins / manual_review (field row beats record-type row
--     beats connector row beats the settings default, which ships as
--     manual_review). integration_conflict_evaluate() is the adapter
--     door every connector sync (ERP #4272, Jira #4303, Slack/chat
--     #1812, inbound/outbound on main) calls with the two value sets:
--     it returns the resolved values and queues every manual field in
--     integration_conflict_review for the review screen; a decision is
--     reasoned, audited and returned to the caller to apply through its
--     own record door (no second record writer here).
--   * OPS-03 SAGA / COMPENSATION: automation_sagas + automation_saga_steps
--     are the step-state ledger. A step failure retries up to its
--     max_attempts with backoff; past the limit the saga compensates the
--     succeeded steps in reverse order and alerts System Admins through
--     the central notifications unit. Compensation outcomes are recorded
--     per step; a failed compensation alerts again and never reports
--     success. The hourly automation_reliability tick (seeded OFF)
--     surfaces due retries, stale compensations and overdue reviews.
--   * OPS-04 SERVICE IDENTITY + OWNERSHIP: automation_service_identities
--     are scoped, expiring, non-person identities for scheduled work
--     (closed scope list, authorize door fails closed). Job ownership
--     (automation_job_ownership) names an owner, a fallback and the
--     service identity a job runs as. When a user is disabled, suspended
--     or soft-deleted, ownership moves automatically to the fallback,
--     else the manager, else the admin pool (owner NULL + alert) and is
--     logged in automation_ownership_transfers. A transfer never widens
--     a scope list and never grants a permission: identity scopes are
--     unchanged by ownership, and the new owner gains no right from it.
--   * OPS-05 DRY-RUN: automation_dry_run() evaluates a saved or draft
--     automation/escalation rule exactly as the pending scan would
--     (same trigger shapes as automation_flow_pending) and returns the
--     affected records and the notifications that WOULD be sent
--     (recipients resolved through automation_flow_recipients), writing
--     only the report row in automation_dry_runs. No fire, no notice,
--     no record write. With dry_run_required_before_activation on, a
--     rule cannot be switched on without a fresh dry-run report.
-- Mirror: db/sql/99958_automation_reliability_ops01_05.sql (byte-identical).
-- Renumbered 99990 -> 12704 -> 99958 (2026-12-23): 99990 is
-- calendar_sync in #4319; 12704 replays lexicographically before
-- 4297/4298/9639, which would overwrite the emit-door redefinition and
-- skip the outbox envelope/registry/trigger on a fresh database.
-- 99958 sorts after those dependencies and before the 9997/9998 sweeps.
-- Additive, SAFE TO REPEAT. No new permission key: reads take
-- admin.settings/admin.integrations view, writes take edit, the same
-- rights the automation and integration screens already use.

-- ------------------------------------------------------------------ settings
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('automation.reliability',
   '{"enabled": true, "echo_guard_enabled": true, "default_max_hop_depth": 8, "max_hop_depth_ceiling": 32, "conflict_default_strategy": "manual_review", "conflict_review_sla_hours": 72, "saga_max_attempts_default": 3, "saga_retry_minutes": 15, "saga_compensation_alert": true, "ownership_transfer_enabled": true, "dry_run_max_targets": 500, "dry_run_required_before_activation": false, "dry_run_valid_hours": 24, "version": 0}'::jsonb,
   'Automation reliability OPS-01..05: echo/ping-pong guard, field-conflict policy, saga compensation, service identities and ownership transfer, dry-run before activation. Edited on Settings > Alerts > Automation reliability.',
   now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
  ('automation.reliability', 'automation', 'object',
   '{"enabled": true, "echo_guard_enabled": true, "default_max_hop_depth": 8, "max_hop_depth_ceiling": 32, "conflict_default_strategy": "manual_review", "conflict_review_sla_hours": 72, "saga_max_attempts_default": 3, "saga_retry_minutes": 15, "saga_compensation_alert": true, "ownership_transfer_enabled": true, "dry_run_max_targets": 500, "dry_run_required_before_activation": false, "dry_run_valid_hours": 24, "version": 0}'::jsonb,
   'admin_save_automation_reliability_settings', '/settings/automation-reliability',
   'Automation reliability OPS-01..05 settings (echo guard, conflict default, saga retries, ownership transfer, dry-run gate).',
   '99958_automation_reliability_ops01_05', now())
ON CONFLICT (key) DO NOTHING;

-- Repeat-safe on a database that already ran the earlier draft of this
-- migration: the registry names the current owner door (decision 520
-- guardrail 2: no new admin_set_* door; the settings write door is
-- admin_save_* like admin_save_setting).
UPDATE public.settings_registry
   SET owner_door = 'admin_save_automation_reliability_settings', updated_at = now()
 WHERE key = 'automation.reliability';

-- ------------------------------------------------------------------ tables
CREATE TABLE IF NOT EXISTS public.automation_event_journal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  correlation_id uuid NOT NULL,
  origin_actor text NOT NULL CHECK (char_length(btrim(origin_actor)) BETWEEN 1 AND 160),
  actor text NOT NULL CHECK (char_length(btrim(actor)) BETWEEN 1 AND 160),
  source text NOT NULL,
  event text NOT NULL,
  subject_key text NOT NULL,
  hop_depth integer NOT NULL DEFAULT 0 CHECK (hop_depth >= 0),
  max_hop_depth integer NOT NULL DEFAULT 8 CHECK (max_hop_depth BETWEEN 0 AND 64),
  decision text NOT NULL CHECK (decision IN ('accepted', 'duplicate', 'suppressed_echo', 'suppressed_hop')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS automation_event_journal_correlation
  ON public.automation_event_journal (correlation_id, created_at);
CREATE INDEX IF NOT EXISTS automation_event_journal_decision
  ON public.automation_event_journal (decision, created_at DESC);

CREATE TABLE IF NOT EXISTS public.integration_conflict_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connector_key text NOT NULL CHECK (connector_key ~ '^[a-z][a-z0-9_-]{1,80}$'),
  record_type text NOT NULL DEFAULT '*' CHECK (char_length(btrim(record_type)) BETWEEN 1 AND 120),
  field_key text CHECK (field_key IS NULL OR char_length(btrim(field_key)) BETWEEN 1 AND 120),
  strategy text NOT NULL CHECK (strategy IN ('pmis_wins', 'external_wins', 'manual_review')),
  enabled boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid REFERENCES public.users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS integration_conflict_policies_scope
  ON public.integration_conflict_policies (connector_key, record_type, coalesce(field_key, '*'));

CREATE TABLE IF NOT EXISTS public.integration_conflict_review (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connector_key text NOT NULL,
  record_type text NOT NULL,
  record_id text NOT NULL,
  field_key text NOT NULL,
  pmis_value jsonb,
  external_value jsonb,
  correlation_id uuid,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved_pmis', 'approved_external', 'rejected')),
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz,
  decision_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS integration_conflict_review_pending
  ON public.integration_conflict_review (status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS integration_conflict_review_open
  ON public.integration_conflict_review (connector_key, record_type, record_id, field_key)
  WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS public.automation_sagas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_-]{1,80}$'),
  correlation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'compensating', 'completed', 'failed', 'compensated', 'compensation_failed')),
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS automation_sagas_status ON public.automation_sagas (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.automation_saga_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  saga_id uuid NOT NULL REFERENCES public.automation_sagas(id) ON DELETE CASCADE,
  seq integer NOT NULL CHECK (seq >= 1),
  step_key text NOT NULL CHECK (char_length(btrim(step_key)) BETWEEN 1 AND 120),
  compensation_key text CHECK (compensation_key IS NULL OR char_length(btrim(compensation_key)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'compensating', 'compensated', 'compensation_failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 20),
  last_error text,
  result jsonb,
  next_retry_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (saga_id, seq)
);
CREATE INDEX IF NOT EXISTS automation_saga_steps_due
  ON public.automation_saga_steps (status, next_retry_at) WHERE status IN ('pending', 'failed', 'compensating');

CREATE TABLE IF NOT EXISTS public.automation_service_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_-]{1,80}$'),
  name_en text NOT NULL,
  name_ar text NOT NULL,
  owner_user_id uuid REFERENCES public.users(id),
  fallback_owner_user_id uuid REFERENCES public.users(id),
  scopes text[] NOT NULL DEFAULT '{}',
  enabled boolean NOT NULL DEFAULT false,
  expires_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid REFERENCES public.users(id)
);

CREATE TABLE IF NOT EXISTS public.automation_job_ownership (
  job_code text PRIMARY KEY CHECK (char_length(btrim(job_code)) BETWEEN 1 AND 120),
  owner_user_id uuid REFERENCES public.users(id),
  fallback_owner_user_id uuid REFERENCES public.users(id),
  service_identity_id uuid REFERENCES public.automation_service_identities(id),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid REFERENCES public.users(id)
);

CREATE TABLE IF NOT EXISTS public.automation_ownership_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_kind text NOT NULL CHECK (subject_kind IN ('job', 'service_identity')),
  subject_key text NOT NULL,
  from_user_id uuid REFERENCES public.users(id),
  to_user_id uuid REFERENCES public.users(id),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS automation_ownership_transfers_at
  ON public.automation_ownership_transfers (created_at DESC);

CREATE TABLE IF NOT EXISTS public.automation_dry_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id uuid REFERENCES public.automation_flows(id) ON DELETE SET NULL,
  rule_code text,
  trigger jsonb NOT NULL,
  actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  target_count integer NOT NULL DEFAULT 0,
  notification_count integer NOT NULL DEFAULT 0,
  report jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS automation_dry_runs_rule
  ON public.automation_dry_runs (rule_id, created_at DESC);

-- OPS-01 envelope columns on the one outbox (4297/4298).
ALTER TABLE public.automation_event_outbox
  ADD COLUMN IF NOT EXISTS origin_actor text,
  ADD COLUMN IF NOT EXISTS correlation_id uuid,
  ADD COLUMN IF NOT EXISTS hop_depth integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_hop_depth integer;

-- RLS: forced, definer-only policies (the 99994 shape); the app role has
-- no direct table right, the doors below are the only way in.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'automation_event_journal', 'integration_conflict_policies', 'integration_conflict_review',
    'automation_sagas', 'automation_saga_steps', 'automation_service_identities',
    'automation_job_ownership', 'automation_ownership_transfers', 'automation_dry_runs'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
    END IF;
  END LOOP;
END $$;

-- ------------------------------------------------------------------ helpers
-- The settings in force, defaults merged and ranges clamped.
CREATE OR REPLACE FUNCTION public.automation_reliability_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, true),
    'echo_guard_enabled', coalesce((v ->> 'echo_guard_enabled')::boolean, true),
    'default_max_hop_depth', least(greatest(coalesce((v ->> 'default_max_hop_depth')::int, 8), 0), 64),
    'max_hop_depth_ceiling', least(greatest(coalesce((v ->> 'max_hop_depth_ceiling')::int, 32), 0), 64),
    'conflict_default_strategy', CASE WHEN v ->> 'conflict_default_strategy' IN ('pmis_wins', 'external_wins', 'manual_review')
      THEN v ->> 'conflict_default_strategy' ELSE 'manual_review' END,
    'conflict_review_sla_hours', least(greatest(coalesce((v ->> 'conflict_review_sla_hours')::int, 72), 1), 8760),
    'saga_max_attempts_default', least(greatest(coalesce((v ->> 'saga_max_attempts_default')::int, 3), 1), 20),
    'saga_retry_minutes', least(greatest(coalesce((v ->> 'saga_retry_minutes')::int, 15), 1), 1440),
    'saga_compensation_alert', coalesce((v ->> 'saga_compensation_alert')::boolean, true),
    'ownership_transfer_enabled', coalesce((v ->> 'ownership_transfer_enabled')::boolean, true),
    'dry_run_max_targets', least(greatest(coalesce((v ->> 'dry_run_max_targets')::int, 500), 1), 5000),
    'dry_run_required_before_activation', coalesce((v ->> 'dry_run_required_before_activation')::boolean, false),
    'dry_run_valid_hours', least(greatest(coalesce((v ->> 'dry_run_valid_hours')::int, 24), 1), 720),
    'version', coalesce((v ->> 'version')::int, 0))
  FROM (SELECT coalesce((SELECT value FROM public.settings WHERE key = 'automation.reliability'), '{}'::jsonb) AS v) s
$$;

-- Alert System Admins through the central notifications unit (deduped).
CREATE OR REPLACE FUNCTION public.automation_reliability_alert(p_title text, p_body text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rcpts uuid[];
BEGIN
  -- grant-gate: internal alert helper, called only by the guarded doors below
  SELECT array_agg(r.user_id) INTO rcpts
    FROM public.automation_flow_recipients('{"type": "system_admin"}'::jsonb, NULL, NULL) r;
  IF rcpts IS NULL THEN RETURN 0; END IF;
  RETURN public.notify_emit(rcpts, 'alert_rule', left(p_title, 300), left(p_body, 1000),
    '/admin/settings/alerts/automation-reliability', NULL, NULL, 'integration',
    'title_window', interval '1 hour');
END $$;

CREATE OR REPLACE FUNCTION public.automation_reliability_require_view() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')
       OR public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')) THEN
    RAISE EXCEPTION 'automation reliability: admin.settings or admin.integrations view required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.automation_reliability_require_edit() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'edit')
       OR public.app_actor_is_admin('admin.integrations', 'edit')) THEN
    RAISE EXCEPTION 'automation reliability: admin.settings or admin.integrations edit required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

-- A signed person or a signed job: the adapter doors (guard, conflict
-- evaluate, saga results) run inside connector/job transactions too.
CREATE OR REPLACE FUNCTION public.automation_reliability_require_actor() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'automation reliability: a signed-in actor or a signed job is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

-- ------------------------------------------------------------------ settings door
DROP FUNCTION IF EXISTS public.admin_set_automation_reliability_settings(jsonb, text);
CREATE OR REPLACE FUNCTION public.admin_save_automation_reliability_settings(p_cfg jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; after jsonb;
BEGIN
  PERFORM public.automation_reliability_require_edit();
  PERFORM public.calc_require_reason(p_reason);
  before := public.automation_reliability_cfg();
  after := before || coalesce(p_cfg, '{}'::jsonb);
  after := after || jsonb_build_object('version', coalesce((before ->> 'version')::int, 0) + 1);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('automation.reliability', after, 'Automation reliability OPS-01..05 settings.', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  after := public.automation_reliability_cfg();
  PERFORM public.ext_audit('automation_reliability_settings_update', 'setting', 'automation.reliability',
    before, after, btrim(p_reason));
  RETURN after;
END $$;

-- ------------------------------------------------------------------ OPS-01 guard
-- The one echo/ping-pong decision. Input envelope:
-- {origin_actor, actor, correlation_id, source, event, subject_key,
--  hop_depth, max_hop_depth}. Journals every decision.
CREATE OR REPLACE FUNCTION public.automation_event_guard(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.automation_reliability_cfg();
  v_origin text := left(coalesce(nullif(btrim(p ->> 'origin_actor'), ''), nullif(btrim(p ->> 'actor'), ''), 'unknown'), 160);
  v_actor text := left(coalesce(nullif(btrim(p ->> 'actor'), ''), v_origin), 160);
  corr uuid;
  hop int := least(greatest(coalesce((p ->> 'hop_depth')::int, 0), 0), 1000);
  max_hop int := least(
    greatest(coalesce((p ->> 'max_hop_depth')::int, (cfg ->> 'default_max_hop_depth')::int), 0),
    (cfg ->> 'max_hop_depth_ceiling')::int);
  decision text; why text; first_hop int;
BEGIN
  PERFORM public.automation_reliability_require_actor();
  BEGIN
    corr := nullif(btrim(coalesce(p ->> 'correlation_id', '')), '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    corr := NULL;
  END;
  corr := coalesce(corr, gen_random_uuid());
  IF NOT (cfg ->> 'enabled')::boolean OR NOT (cfg ->> 'echo_guard_enabled')::boolean THEN
    decision := 'accepted'; why := 'guard_disabled';
  ELSIF hop > max_hop THEN
    decision := 'suppressed_hop'; why := 'hop_depth ' || hop || ' exceeds max_hop_depth ' || max_hop;
  ELSE
    SELECT min(j.hop_depth) INTO first_hop FROM public.automation_event_journal j
     WHERE j.correlation_id = corr AND j.actor = v_actor AND j.decision = 'accepted';
    IF first_hop IS NOT NULL AND hop > first_hop THEN
      decision := 'suppressed_echo';
      why := 'actor ' || v_actor || ' re-enters correlation at hop ' || hop || ' (first hop ' || first_hop || ')';
    ELSIF EXISTS (SELECT 1 FROM public.automation_event_journal j
                   WHERE j.correlation_id = corr AND j.actor = v_actor AND j.decision = 'accepted'
                     AND j.source = coalesce(p ->> 'source', '') AND j.event = coalesce(p ->> 'event', '')
                     AND j.subject_key = coalesce(p ->> 'subject_key', '') AND j.hop_depth = hop) THEN
      decision := 'duplicate'; why := 'same envelope already accepted';
    ELSE
      decision := 'accepted'; why := NULL;
    END IF;
  END IF;
  INSERT INTO public.automation_event_journal
    (correlation_id, origin_actor, actor, source, event, subject_key, hop_depth, max_hop_depth, decision, reason)
  VALUES (corr, v_origin, v_actor, left(coalesce(p ->> 'source', ''), 120), left(coalesce(p ->> 'event', ''), 120),
          left(coalesce(p ->> 'subject_key', ''), 240), hop, max_hop, decision, why);
  RETURN jsonb_build_object('decision', decision, 'accepted', decision IN ('accepted', 'duplicate'),
    'correlation_id', corr, 'origin_actor', v_origin, 'actor', v_actor,
    'hop_depth', hop, 'max_hop_depth', max_hop, 'reason', why);
END $$;

-- The one intake door (4297/4298 contract kept), now envelope-stamped and
-- echo-guarded. A suppressed event queues nothing, fires nothing and
-- returns its decision; a duplicate keeps the canonical duplicate answer.
CREATE OR REPLACE FUNCTION public.automation_emit_event(p_source text, p_event text, p_subject jsonb, p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  subj jsonb := coalesce(p_subject, '{}'::jsonb); key text; v_seq bigint; inserted boolean; drain jsonb;
  guard jsonb; actor text;
BEGIN
  actor := coalesce(nullif(btrim(subj ->> 'actor'), ''),
                    nullif(btrim(subj ->> 'origin_actor'), ''),
                    nullif(public.app_ctx_get('job_name'), ''),
                    public.app_actor()::text, p_source);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    -- No signed context: keep the 4297 contract exactly (dispatch answers
    -- 'off', or the intake check below raises). The guard never invents
    -- an actor and never breaks an emitting engine.
    guard := jsonb_build_object('decision', 'accepted', 'accepted', true,
      'correlation_id', gen_random_uuid(), 'origin_actor', actor, 'actor', actor,
      'hop_depth', coalesce((subj ->> 'hop_depth')::int, 0),
      'max_hop_depth', coalesce((subj ->> 'max_hop_depth')::int, 8), 'reason', 'no_signed_context');
  ELSE
  guard := public.automation_event_guard(jsonb_build_object(
    'origin_actor', coalesce(nullif(btrim(subj ->> 'origin_actor'), ''), actor),
    'actor', actor,
    'correlation_id', subj ->> 'correlation_id',
    'source', p_source, 'event', p_event,
    'subject_key', public.automation_event_subject_key(subj, p_dedupe),
    'hop_depth', coalesce((subj ->> 'hop_depth')::int, 0),
    'max_hop_depth', (subj ->> 'max_hop_depth')::int));
  END IF;
  IF guard ->> 'decision' IN ('suppressed_echo', 'suppressed_hop') THEN
    RETURN jsonb_build_object('status', guard ->> 'decision', 'source', p_source, 'event', p_event,
      'guard', guard);
  END IF;
  subj := subj || jsonb_build_object(
    'origin_actor', guard ->> 'origin_actor', 'actor', guard ->> 'actor',
    'correlation_id', guard ->> 'correlation_id',
    'hop_depth', (guard ->> 'hop_depth')::int, 'max_hop_depth', (guard ->> 'max_hop_depth')::int);
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN public.automation_emit_dispatch(p_source, p_event, subj, p_dedupe)
      || jsonb_build_object('guard', guard);
  END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'automation emit: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(p_source, '') !~ '^[a-z][a-z0-9_]{1,60}$' OR coalesce(p_event, '') !~ '^[a-z][a-z0-9_]{1,60}$'
     OR length(btrim(coalesce(p_dedupe, ''))) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/event', 'code', 'invalid', 'message', 'source and event are codes; dedupe is 1 to 200 chars.'))));
  END IF;
  key := coalesce(nullif(btrim(subj ->> 'occurrence_key'), ''), btrim(p_dedupe));
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, origin_actor, correlation_id, hop_depth, max_hop_depth)
  VALUES (key, p_source, p_event, subj, public.automation_event_subject_key(subj, key),
          guard ->> 'origin_actor', (guard ->> 'correlation_id')::uuid,
          (guard ->> 'hop_depth')::int, (guard ->> 'max_hop_depth')::int)
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING seq INTO v_seq;
  inserted := v_seq IS NOT NULL;
  IF NOT inserted THEN
    SELECT seq INTO v_seq FROM public.automation_event_outbox WHERE dedupe_key = key;
  END IF;
  PERFORM set_config('app.automation_emit', '1', true);
  drain := public.automation_outbox_drain();
  RETURN jsonb_build_object('status', CASE WHEN inserted THEN 'queued' ELSE 'duplicate' END,
    'source', p_source, 'event', p_event, 'dedupe_key', key, 'seq', v_seq,
    'subject_key', public.automation_event_subject_key(subj, key), 'outbox', drain, 'guard', guard);
END $$;

-- ------------------------------------------------------------------ OPS-02 conflicts
CREATE OR REPLACE FUNCTION public.admin_save_conflict_policy(p jsonb, p_reason text, p_id uuid DEFAULT NULL, p_version integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.integration_conflict_policies%ROWTYPE; out_row public.integration_conflict_policies%ROWTYPE;
BEGIN
  PERFORM public.automation_reliability_require_edit();
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p ->> 'connector_key', '') !~ '^[a-z][a-z0-9_-]{1,80}$'
     OR coalesce(p ->> 'strategy', '') NOT IN ('pmis_wins', 'external_wins', 'manual_review') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/strategy', 'code', 'invalid',
        'message', 'connector_key is a code; strategy is pmis_wins, external_wins or manual_review.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.integration_conflict_policies
      (connector_key, record_type, field_key, strategy, enabled, created_by, updated_by)
    VALUES (p ->> 'connector_key', coalesce(nullif(btrim(p ->> 'record_type'), ''), '*'),
            nullif(btrim(p ->> 'field_key'), ''), p ->> 'strategy',
            coalesce((p ->> 'enabled')::boolean, true), public.app_actor(), public.app_actor())
    RETURNING * INTO out_row;
  ELSE
    SELECT * INTO cur FROM public.integration_conflict_policies WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND cur.version <> p_version THEN
      PERFORM public.wf_err('version_conflict');
    END IF;
    UPDATE public.integration_conflict_policies SET
      record_type = coalesce(nullif(btrim(p ->> 'record_type'), ''), '*'),
      field_key = nullif(btrim(p ->> 'field_key'), ''),
      strategy = p ->> 'strategy',
      enabled = coalesce((p ->> 'enabled')::boolean, cur.enabled),
      version = version + 1, updated_at = now(), updated_by = public.app_actor()
    WHERE id = p_id RETURNING * INTO out_row;
  END IF;
  PERFORM public.ext_audit('integration_conflict_policy_saved', 'integration_conflict_policy', out_row.id::text,
    CASE WHEN p_id IS NULL THEN NULL ELSE to_jsonb(cur) END, to_jsonb(out_row), btrim(p_reason));
  RETURN to_jsonb(out_row);
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_conflict_policy(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.integration_conflict_policies%ROWTYPE;
BEGIN
  PERFORM public.automation_reliability_require_edit();
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.integration_conflict_policies WHERE id = p_id RETURNING * INTO cur;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('integration_conflict_policy_deleted', 'integration_conflict_policy', p_id::text,
    to_jsonb(cur), NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'deleted', true);
END $$;

-- The connector adapter: {connector_key, record_type, record_id,
-- correlation_id, fields: {field: {pmis: value, external: value}}}.
-- Equal values resolve silently; differing values follow the most
-- specific enabled policy, else the settings default. Manual fields are
-- queued once (an open queue row for the same field is reused).
CREATE OR REPLACE FUNCTION public.integration_conflict_evaluate(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.automation_reliability_cfg();
  conn text := p ->> 'connector_key'; rtype text := coalesce(nullif(btrim(p ->> 'record_type'), ''), '*');
  rid text := p ->> 'record_id'; corr uuid;
  f record; strat text; resolved jsonb := '{}'::jsonb; decisions jsonb := '[]'::jsonb; queued int := 0;
  qid uuid;
BEGIN
  PERFORM public.automation_reliability_require_actor();
  IF coalesce(conn, '') !~ '^[a-z][a-z0-9_-]{1,80}$' OR coalesce(rid, '') = ''
     OR jsonb_typeof(coalesce(p -> 'fields', 'null'::jsonb)) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/fields', 'code', 'invalid',
        'message', 'connector_key, record_id and a fields object are required.'))));
  END IF;
  BEGIN corr := nullif(btrim(coalesce(p ->> 'correlation_id', '')), '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN corr := NULL; END;
  FOR f IN SELECT key AS field_key, value AS pair FROM jsonb_each(p -> 'fields') LOOP
    IF (f.pair -> 'pmis') IS NOT DISTINCT FROM (f.pair -> 'external') THEN
      resolved := resolved || jsonb_build_object(f.field_key, f.pair -> 'pmis');
      decisions := decisions || jsonb_build_array(jsonb_build_object(
        'field', f.field_key, 'strategy', 'equal', 'value', f.pair -> 'pmis'));
      CONTINUE;
    END IF;
    SELECT pol.strategy INTO strat FROM public.integration_conflict_policies pol
     WHERE pol.connector_key = conn AND pol.enabled
       AND (pol.record_type = rtype OR pol.record_type = '*')
       AND (pol.field_key = f.field_key OR pol.field_key IS NULL)
     ORDER BY (pol.field_key IS NOT NULL) DESC, (pol.record_type <> '*') DESC
     LIMIT 1;
    strat := coalesce(strat, cfg ->> 'conflict_default_strategy');
    IF strat = 'pmis_wins' THEN
      resolved := resolved || jsonb_build_object(f.field_key, f.pair -> 'pmis');
      decisions := decisions || jsonb_build_array(jsonb_build_object(
        'field', f.field_key, 'strategy', strat, 'value', f.pair -> 'pmis'));
    ELSIF strat = 'external_wins' THEN
      resolved := resolved || jsonb_build_object(f.field_key, f.pair -> 'external');
      decisions := decisions || jsonb_build_array(jsonb_build_object(
        'field', f.field_key, 'strategy', strat, 'value', f.pair -> 'external'));
    ELSE
      INSERT INTO public.integration_conflict_review
        (connector_key, record_type, record_id, field_key, pmis_value, external_value, correlation_id)
      VALUES (conn, rtype, rid, f.field_key, f.pair -> 'pmis', f.pair -> 'external', corr)
      ON CONFLICT (connector_key, record_type, record_id, field_key) WHERE status = 'pending'
      DO UPDATE SET pmis_value = EXCLUDED.pmis_value, external_value = EXCLUDED.external_value,
                    correlation_id = EXCLUDED.correlation_id, updated_at = now()
      RETURNING id INTO qid;
      queued := queued + 1;
      decisions := decisions || jsonb_build_array(jsonb_build_object(
        'field', f.field_key, 'strategy', strat, 'review_id', qid));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('connector_key', conn, 'record_type', rtype, 'record_id', rid,
    'resolved', resolved, 'decisions', decisions, 'queued_for_review', queued);
END $$;

CREATE OR REPLACE FUNCTION public.admin_conflict_review_decide(p_id uuid, p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.integration_conflict_review%ROWTYPE; choice text := p ->> 'choice';
BEGIN
  PERFORM public.automation_reliability_require_edit();
  PERFORM public.calc_require_reason(p_reason);
  IF choice NOT IN ('pmis', 'external', 'reject') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/choice', 'code', 'invalid', 'message', 'choice is pmis, external or reject.'))));
  END IF;
  SELECT * INTO cur FROM public.integration_conflict_review WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.status <> 'pending' THEN
    RETURN jsonb_build_object('id', p_id, 'status', cur.status, 'already_decided', true);
  END IF;
  UPDATE public.integration_conflict_review SET
    status = CASE choice WHEN 'pmis' THEN 'approved_pmis' WHEN 'external' THEN 'approved_external' ELSE 'rejected' END,
    decided_by = public.app_actor(), decided_at = now(), decision_reason = btrim(p_reason), updated_at = now()
  WHERE id = p_id RETURNING * INTO cur;
  PERFORM public.ext_audit('integration_conflict_review_decided', 'integration_conflict_review', p_id::text,
    NULL, to_jsonb(cur), btrim(p_reason));
  -- The caller applies the chosen value through its own record door.
  RETURN jsonb_build_object('id', cur.id, 'status', cur.status, 'connector_key', cur.connector_key,
    'record_type', cur.record_type, 'record_id', cur.record_id, 'field', cur.field_key,
    'chosen_value', CASE choice WHEN 'pmis' THEN cur.pmis_value WHEN 'external' THEN cur.external_value ELSE NULL END);
END $$;

-- ------------------------------------------------------------------ OPS-03 sagas
CREATE OR REPLACE FUNCTION public.automation_saga_start(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.automation_reliability_cfg(); saga public.automation_sagas%ROWTYPE; s record; n int := 0;
BEGIN
  PERFORM public.automation_reliability_require_actor();
  IF coalesce(p ->> 'code', '') !~ '^[a-z][a-z0-9_-]{1,80}$'
     OR jsonb_typeof(coalesce(p -> 'steps', 'null'::jsonb)) <> 'array'
     OR jsonb_array_length(p -> 'steps') NOT BETWEEN 1 AND 50 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/steps', 'code', 'invalid', 'message', 'code and 1..50 steps are required.'))));
  END IF;
  INSERT INTO public.automation_sagas (code, correlation_id, context, created_by)
  VALUES (p ->> 'code',
          coalesce(nullif(btrim(coalesce(p ->> 'correlation_id', '')), '')::uuid, gen_random_uuid()),
          coalesce(p -> 'context', '{}'::jsonb), public.app_actor())
  RETURNING * INTO saga;
  FOR s IN SELECT value AS step, ordinality AS seq FROM jsonb_array_elements(p -> 'steps') WITH ORDINALITY LOOP
    n := n + 1;
    INSERT INTO public.automation_saga_steps (saga_id, seq, step_key, compensation_key, max_attempts, status)
    VALUES (saga.id, s.seq, s.step ->> 'step_key', nullif(btrim(s.step ->> 'compensation_key'), ''),
            least(greatest(coalesce((s.step ->> 'max_attempts')::int, (cfg ->> 'saga_max_attempts_default')::int), 1), 20),
            CASE WHEN s.seq = 1 THEN 'running' ELSE 'pending' END);
  END LOOP;
  PERFORM public.ext_audit('automation_saga_started', 'automation_saga', saga.id::text,
    NULL, jsonb_build_object('code', saga.code, 'steps', n), 'saga started');
  RETURN jsonb_build_object('id', saga.id, 'code', saga.code, 'status', saga.status,
    'correlation_id', saga.correlation_id, 'steps', n);
END $$;

-- Record one step outcome: {step_key, ok, error, result}. A failure
-- retries with backoff until max_attempts, then compensates in reverse.
CREATE OR REPLACE FUNCTION public.automation_saga_step_result(p_saga uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.automation_reliability_cfg();
  saga public.automation_sagas%ROWTYPE; step public.automation_saga_steps%ROWTYPE;
  nxt public.automation_saga_steps%ROWTYPE; comp int;
BEGIN
  PERFORM public.automation_reliability_require_actor();
  SELECT * INTO saga FROM public.automation_sagas WHERE id = p_saga FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF saga.status <> 'running' THEN
    RETURN jsonb_build_object('id', saga.id, 'status', saga.status, 'ignored', true);
  END IF;
  SELECT * INTO step FROM public.automation_saga_steps
   WHERE saga_id = p_saga AND step_key = p ->> 'step_key' AND status IN ('running', 'failed')
   ORDER BY seq LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce((p ->> 'ok')::boolean, false) THEN
    UPDATE public.automation_saga_steps SET status = 'succeeded', attempts = attempts + 1,
      result = coalesce(p -> 'result', result), last_error = NULL, next_retry_at = NULL, updated_at = now()
    WHERE id = step.id;
    SELECT * INTO nxt FROM public.automation_saga_steps
     WHERE saga_id = p_saga AND status = 'pending' ORDER BY seq LIMIT 1 FOR UPDATE;
    IF FOUND THEN
      UPDATE public.automation_saga_steps SET status = 'running', updated_at = now() WHERE id = nxt.id;
      UPDATE public.automation_sagas SET updated_at = now() WHERE id = p_saga;
      RETURN jsonb_build_object('id', saga.id, 'status', 'running', 'next_step', nxt.step_key);
    END IF;
    UPDATE public.automation_sagas SET status = 'completed', finished_at = now(), updated_at = now()
     WHERE id = p_saga;
    PERFORM public.ext_audit('automation_saga_completed', 'automation_saga', p_saga::text,
      NULL, jsonb_build_object('code', saga.code), 'saga completed');
    RETURN jsonb_build_object('id', saga.id, 'status', 'completed');
  END IF;
  -- failure
  IF step.attempts + 1 < step.max_attempts THEN
    UPDATE public.automation_saga_steps SET status = 'failed', attempts = attempts + 1,
      last_error = left(coalesce(p ->> 'error', 'step failed'), 500),
      next_retry_at = now() + make_interval(mins => (cfg ->> 'saga_retry_minutes')::int), updated_at = now()
    WHERE id = step.id;
    RETURN jsonb_build_object('id', saga.id, 'status', 'running', 'step', step.step_key,
      'attempts', step.attempts + 1, 'max_attempts', step.max_attempts, 'retry', true);
  END IF;
  UPDATE public.automation_saga_steps SET status = 'failed', attempts = attempts + 1,
    last_error = left(coalesce(p ->> 'error', 'step failed'), 500), next_retry_at = NULL, updated_at = now()
  WHERE id = step.id;
  UPDATE public.automation_saga_steps SET status = 'skipped', updated_at = now()
   WHERE saga_id = p_saga AND status IN ('pending', 'running') AND id <> step.id;
  UPDATE public.automation_saga_steps SET status = 'compensating', updated_at = now()
   WHERE saga_id = p_saga AND status = 'succeeded' AND compensation_key IS NOT NULL;
  GET DIAGNOSTICS comp = ROW_COUNT;
  IF comp = 0 THEN
    UPDATE public.automation_sagas SET status = 'failed', finished_at = now(), updated_at = now()
     WHERE id = p_saga;
  ELSE
    UPDATE public.automation_sagas SET status = 'compensating', updated_at = now() WHERE id = p_saga;
  END IF;
  PERFORM public.ext_audit('automation_saga_compensation_started', 'automation_saga', p_saga::text,
    NULL, jsonb_build_object('code', saga.code, 'failed_step', step.step_key,
      'compensating_steps', comp, 'error', left(coalesce(p ->> 'error', ''), 500)),
    'retry limit reached');
  IF (cfg ->> 'saga_compensation_alert')::boolean THEN
    PERFORM public.automation_reliability_alert(
      'Saga ' || saga.code || ' failed at step ' || step.step_key,
      CASE WHEN comp = 0 THEN 'Retry limit reached and no step needs compensation; the saga is failed.'
           ELSE 'Retry limit reached; ' || comp || ' step(s) are compensating in reverse order.' END);
  END IF;
  RETURN jsonb_build_object('id', saga.id,
    'status', CASE WHEN comp = 0 THEN 'failed' ELSE 'compensating' END,
    'failed_step', step.step_key, 'compensating_steps', comp);
END $$;

CREATE OR REPLACE FUNCTION public.automation_saga_compensation_result(p_saga uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE saga public.automation_sagas%ROWTYPE; step public.automation_saga_steps%ROWTYPE; left_n int; bad int;
BEGIN
  PERFORM public.automation_reliability_require_actor();
  SELECT * INTO saga FROM public.automation_sagas WHERE id = p_saga FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO step FROM public.automation_saga_steps
   WHERE saga_id = p_saga AND step_key = p ->> 'step_key' AND status = 'compensating'
   ORDER BY seq DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.automation_saga_steps SET
    status = CASE WHEN coalesce((p ->> 'ok')::boolean, false) THEN 'compensated' ELSE 'compensation_failed' END,
    last_error = CASE WHEN coalesce((p ->> 'ok')::boolean, false) THEN last_error
                      ELSE left(coalesce(p ->> 'error', 'compensation failed'), 500) END,
    updated_at = now()
  WHERE id = step.id;
  SELECT count(*) FILTER (WHERE status = 'compensating'),
         count(*) FILTER (WHERE status = 'compensation_failed')
    INTO left_n, bad FROM public.automation_saga_steps WHERE saga_id = p_saga;
  IF left_n > 0 THEN
    RETURN jsonb_build_object('id', saga.id, 'status', 'compensating', 'remaining', left_n);
  END IF;
  UPDATE public.automation_sagas SET
    status = CASE WHEN bad > 0 THEN 'compensation_failed' ELSE 'compensated' END,
    finished_at = now(), updated_at = now()
  WHERE id = p_saga;
  PERFORM public.ext_audit('automation_saga_compensation_finished', 'automation_saga', p_saga::text,
    NULL, jsonb_build_object('code', saga.code, 'compensation_failed_steps', bad), 'compensation finished');
  IF bad > 0 THEN
    PERFORM public.automation_reliability_alert(
      'Saga ' || saga.code || ' compensation failed',
      bad || ' compensation step(s) failed; manual repair is required. Nothing was reported as compensated.');
  END IF;
  RETURN jsonb_build_object('id', saga.id,
    'status', CASE WHEN bad > 0 THEN 'compensation_failed' ELSE 'compensated' END);
END $$;

-- ------------------------------------------------------------------ OPS-04 identities
-- Closed scope list: a service identity can never hold a scope outside it,
-- and ownership transfer never changes the list.
CREATE OR REPLACE FUNCTION public.automation_service_identity_scopes() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT ARRAY['automation.emit', 'automation.saga', 'integration.sync', 'integration.conflict_evaluate',
               'jobs.run', 'notifications.send', 'reports.export']
$$;

CREATE OR REPLACE FUNCTION public.admin_save_service_identity(p jsonb, p_reason text, p_id uuid DEFAULT NULL, p_version integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.automation_service_identities%ROWTYPE; out_row public.automation_service_identities%ROWTYPE;
  want text[]; bad text;
BEGIN
  PERFORM public.automation_reliability_require_edit();
  PERFORM public.calc_require_reason(p_reason);
  SELECT coalesce(array_agg(e), '{}') INTO want
    FROM jsonb_array_elements_text(coalesce(p -> 'scopes', '[]'::jsonb)) e;
  SELECT e INTO bad FROM unnest(want) e
   WHERE e <> ALL (public.automation_service_identity_scopes()) LIMIT 1;
  IF coalesce(p ->> 'code', '') !~ '^[a-z][a-z0-9_-]{1,80}$' OR bad IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/scopes', 'code', 'invalid',
        'message', 'code is a code; scopes come from the closed service-identity scope list.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.automation_service_identities
      (code, name_en, name_ar, owner_user_id, fallback_owner_user_id, scopes, enabled, expires_at, created_by, updated_by)
    VALUES (p ->> 'code', coalesce(p ->> 'name_en', p ->> 'code'), coalesce(p ->> 'name_ar', p ->> 'code'),
            nullif(p ->> 'owner_user_id', '')::uuid, nullif(p ->> 'fallback_owner_user_id', '')::uuid,
            want, coalesce((p ->> 'enabled')::boolean, false),
            nullif(p ->> 'expires_at', '')::timestamptz, public.app_actor(), public.app_actor())
    RETURNING * INTO out_row;
  ELSE
    SELECT * INTO cur FROM public.automation_service_identities WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND cur.version <> p_version THEN PERFORM public.wf_err('version_conflict'); END IF;
    UPDATE public.automation_service_identities SET
      name_en = coalesce(p ->> 'name_en', cur.name_en), name_ar = coalesce(p ->> 'name_ar', cur.name_ar),
      owner_user_id = nullif(p ->> 'owner_user_id', '')::uuid,
      fallback_owner_user_id = nullif(p ->> 'fallback_owner_user_id', '')::uuid,
      scopes = want, enabled = coalesce((p ->> 'enabled')::boolean, cur.enabled),
      expires_at = nullif(p ->> 'expires_at', '')::timestamptz,
      version = version + 1, updated_at = now(), updated_by = public.app_actor()
    WHERE id = p_id RETURNING * INTO out_row;
  END IF;
  PERFORM public.ext_audit('automation_service_identity_saved', 'automation_service_identity', out_row.id::text,
    CASE WHEN p_id IS NULL THEN NULL ELSE to_jsonb(cur) END, to_jsonb(out_row), btrim(p_reason));
  RETURN to_jsonb(out_row);
END $$;

-- Fail-closed authorization for scheduled work running as an identity.
CREATE OR REPLACE FUNCTION public.automation_service_identity_authorize(p_code text, p_scope text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ident public.automation_service_identities%ROWTYPE;
BEGIN
  PERFORM public.automation_reliability_require_actor();
  SELECT * INTO ident FROM public.automation_service_identities WHERE code = p_code;
  IF NOT FOUND THEN RETURN jsonb_build_object('allowed', false, 'reason', 'unknown_identity'); END IF;
  IF NOT ident.enabled THEN RETURN jsonb_build_object('allowed', false, 'reason', 'disabled'); END IF;
  IF ident.expires_at IS NOT NULL AND ident.expires_at <= now() THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'expired');
  END IF;
  IF NOT (p_scope = ANY (ident.scopes)) THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'scope_not_granted', 'scopes', to_jsonb(ident.scopes));
  END IF;
  RETURN jsonb_build_object('allowed', true, 'identity', ident.code, 'scope', p_scope,
    'owner_user_id', ident.owner_user_id);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_job_ownership(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out_row public.automation_job_ownership%ROWTYPE;
BEGIN
  PERFORM public.automation_reliability_require_edit();
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(btrim(p ->> 'job_code'), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/job_code', 'code', 'invalid', 'message', 'job_code is required.'))));
  END IF;
  INSERT INTO public.automation_job_ownership
    (job_code, owner_user_id, fallback_owner_user_id, service_identity_id, updated_by)
  VALUES (btrim(p ->> 'job_code'), nullif(p ->> 'owner_user_id', '')::uuid,
          nullif(p ->> 'fallback_owner_user_id', '')::uuid,
          nullif(p ->> 'service_identity_id', '')::uuid, public.app_actor())
  ON CONFLICT (job_code) DO UPDATE SET
    owner_user_id = EXCLUDED.owner_user_id,
    fallback_owner_user_id = EXCLUDED.fallback_owner_user_id,
    service_identity_id = EXCLUDED.service_identity_id,
    version = public.automation_job_ownership.version + 1,
    updated_at = now(), updated_by = public.app_actor()
  RETURNING * INTO out_row;
  PERFORM public.ext_audit('automation_job_ownership_saved', 'automation_job_ownership', out_row.job_code,
    NULL, to_jsonb(out_row), btrim(p_reason));
  RETURN to_jsonb(out_row);
END $$;

-- Move everything a departing/disabled user owns. Fallback first, then the
-- manager, else the admin pool (owner NULL). Scopes and rights never move.
CREATE OR REPLACE FUNCTION public.automation_ownership_transfer(p_user uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.automation_reliability_cfg();
  mgr uuid; moved_jobs int := 0; moved_idents int := 0; pooled int := 0; r record; target uuid;
BEGIN
  IF public.app_actor() IS NOT NULL AND coalesce(public.app_ctx_get('job_name'), '') = ''
     AND NOT (public.app_actor_is_admin('admin.settings', 'edit')
           OR public.app_actor_is_admin('admin.integrations', 'edit')) THEN
    RAISE EXCEPTION 'automation reliability: admin edit required for a manual ownership transfer'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (cfg ->> 'ownership_transfer_enabled')::boolean THEN
    RETURN jsonb_build_object('status', 'disabled', 'moved_jobs', 0, 'moved_identities', 0);
  END IF;
  SELECT manager_id INTO mgr FROM public.users WHERE id = p_user;
  IF mgr IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.users u WHERE u.id = mgr AND u.status = 'active' AND u.deleted_at IS NULL) THEN
    mgr := NULL;
  END IF;
  FOR r IN SELECT * FROM public.automation_job_ownership WHERE owner_user_id = p_user FOR UPDATE LOOP
    target := coalesce(
      (SELECT u.id FROM public.users u WHERE u.id = r.fallback_owner_user_id
         AND u.status = 'active' AND u.deleted_at IS NULL), mgr);
    UPDATE public.automation_job_ownership SET owner_user_id = target,
      version = version + 1, updated_at = now() WHERE job_code = r.job_code;
    INSERT INTO public.automation_ownership_transfers (subject_kind, subject_key, from_user_id, to_user_id, reason)
    VALUES ('job', r.job_code, p_user, target, p_reason);
    moved_jobs := moved_jobs + 1;
    IF target IS NULL THEN pooled := pooled + 1; END IF;
  END LOOP;
  FOR r IN SELECT * FROM public.automation_service_identities WHERE owner_user_id = p_user FOR UPDATE LOOP
    target := coalesce(
      (SELECT u.id FROM public.users u WHERE u.id = r.fallback_owner_user_id
         AND u.status = 'active' AND u.deleted_at IS NULL), mgr);
    UPDATE public.automation_service_identities SET owner_user_id = target,
      version = version + 1, updated_at = now() WHERE id = r.id;
    INSERT INTO public.automation_ownership_transfers (subject_kind, subject_key, from_user_id, to_user_id, reason)
    VALUES ('service_identity', r.code, p_user, target, p_reason);
    moved_idents := moved_idents + 1;
    IF target IS NULL THEN pooled := pooled + 1; END IF;
  END LOOP;
  IF moved_jobs + moved_idents > 0 THEN
    PERFORM public.ext_audit('automation_ownership_transferred', 'user', p_user::text, NULL,
      jsonb_build_object('moved_jobs', moved_jobs, 'moved_identities', moved_idents, 'pooled', pooled),
      p_reason);
    IF pooled > 0 THEN
      PERFORM public.automation_reliability_alert(
        'Automation ownership needs an owner',
        pooled || ' job(s)/identity(ies) moved to the admin pool because no fallback or manager is active. Scopes were not changed.');
    END IF;
  END IF;
  RETURN jsonb_build_object('status', 'ok', 'moved_jobs', moved_jobs,
    'moved_identities', moved_idents, 'pooled', pooled);
END $$;

CREATE OR REPLACE FUNCTION public.automation_ownership_on_user_change() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: trigger on users; transfers ownership only, grants nothing
  IF (NEW.status IN ('disabled', 'suspended') AND OLD.status NOT IN ('disabled', 'suspended'))
     OR (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL) THEN
    PERFORM public.automation_ownership_transfer(NEW.id,
      'owner ' || NEW.status || CASE WHEN NEW.deleted_at IS NOT NULL THEN ' (deleted)' ELSE '' END);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS automation_ownership_on_user_change ON public.users;
CREATE TRIGGER automation_ownership_on_user_change
  AFTER UPDATE OF status, deleted_at ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.automation_ownership_on_user_change();

-- ------------------------------------------------------------------ OPS-05 dry-run
-- Pending targets for a trigger shape, saved or draft: the same shapes
-- automation_flow_pending evaluates, parameterised by the trigger jsonb
-- so a switched-off or unsaved rule can be previewed. Reads only.
CREATE OR REPLACE FUNCTION public.automation_dry_run_targets(p_trigger jsonb, p_limit integer)
RETURNS TABLE (period_key text, target text, target_kind text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d date := public.cal_today(); wk date := d - extract(dow FROM d)::int;
  t text; key text := p_trigger ->> 'register_key'; lim int := least(greatest(coalesce(p_limit, 500), 1), 5000);
BEGIN
  PERFORM public.automation_reliability_require_view();
  IF p_trigger ->> 'kind' = 'state_changed' THEN
    FOR t IN SELECT e FROM jsonb_array_elements_text(coalesce(p_trigger -> 'to', '[]'::jsonb)) e LOOP
      RETURN QUERY
        SELECT ('state:' || t || ':' || rec.return_count)::text, rec.id::text, 'record'::text
        FROM public.automation_flow_live_record(key) rec
        WHERE (t = 'submitted' AND rec.submitted_at IS NOT NULL AND rec.state IN ('in_review', 'in_approval', 'approved'))
           OR (t = 'in_review' AND rec.state = 'in_review')
           OR (t = 'approved' AND rec.state = 'approved')
           OR (t = 'returned' AND rec.state = 'entry' AND rec.return_count > 0)
        ORDER BY rec.id LIMIT lim;
    END LOOP;
  ELSIF p_trigger ->> 'kind' = 'date_reached' THEN
    RETURN QUERY
      SELECT ('due:' || (rec.data ->> (p_trigger ->> 'date_field')))::text, rec.id::text, 'record'::text
      FROM public.register_records rec
      WHERE rec.is_current AND rec.register_key = key AND rec.state = 'approved'
        AND CASE WHEN coalesce(rec.data ->> (p_trigger ->> 'date_field'), '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                 THEN (rec.data ->> (p_trigger ->> 'date_field'))::date
                      BETWEEN d - coalesce((p_trigger ->> 'days_after')::int, 0)
                          AND d + coalesce((p_trigger ->> 'days_before')::int, 0)
                 ELSE false END
      ORDER BY rec.id LIMIT lim;
  ELSIF p_trigger ->> 'kind' = 'record_idle' THEN
    RETURN QUERY
      SELECT ('day:' || d::text)::text, rec.id::text, 'record'::text
      FROM public.automation_flow_live_record(key) rec
      WHERE rec.state = p_trigger ->> 'state'
        AND rec.updated_at <= now() - make_interval(days => coalesce((p_trigger ->> 'days')::int, 1))
      ORDER BY rec.id LIMIT lim;
  ELSIF p_trigger ->> 'kind' = 'weekly_status_missing' THEN
    RETURN QUERY
      SELECT ('week:' || wk::text)::text, rg.id::text, 'region'::text
      FROM public.regions rg
      WHERE NOT EXISTS (SELECT 1 FROM public.status_updates s
                         WHERE s.scope = 'region' AND s.region_id = rg.id AND s.week_start = wk)
      ORDER BY rg.id LIMIT lim;
  ELSIF p_trigger ->> 'kind' = 'scheduled' THEN
    RETURN QUERY SELECT 'schedule'::text, 'schedule'::text, 'schedule'::text;
  END IF;
  -- Event triggers (pmo_event/engine_event/record_event/settings_changed)
  -- have no pending rows: the dry-run reports the actions and audiences
  -- with zero current targets, which is the truth before activation.
END $$;

CREATE OR REPLACE FUNCTION public.automation_dry_run(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.automation_reliability_cfg();
  rule public.automation_flows%ROWTYPE;
  trig jsonb; acts jsonb; lim int := (cfg ->> 'dry_run_max_targets')::int;
  targets jsonb; notices jsonb; n_targets int; n_notices int; run_id uuid; report jsonb;
BEGIN
  PERFORM public.automation_reliability_require_view();
  IF nullif(p ->> 'rule_id', '') IS NOT NULL THEN
    SELECT * INTO rule FROM public.automation_flows WHERE id = (p ->> 'rule_id')::uuid;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    trig := coalesce(p -> 'trigger', rule.trigger);
    acts := coalesce(p -> 'actions', rule.actions);
  ELSE
    trig := p -> 'trigger'; acts := coalesce(p -> 'actions', '[]'::jsonb);
  END IF;
  IF jsonb_typeof(coalesce(trig, 'null'::jsonb)) <> 'object'
     OR jsonb_typeof(coalesce(acts, 'null'::jsonb)) <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/trigger', 'code', 'invalid',
        'message', 'A saved rule_id or a draft trigger + actions are required.'))));
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'period_key', q.period_key, 'target', q.target, 'target_kind', q.target_kind)
           ORDER BY q.target), '[]'::jsonb), count(*)
    INTO targets, n_targets
    FROM (SELECT * FROM public.automation_dry_run_targets(trig, lim) LIMIT lim) q;
  -- Notifications that WOULD be sent: notify/escalate/email actions x
  -- resolved recipients. Nothing is emitted here.
  SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'action'), '[]'::jsonb),
         coalesce(sum((x ->> 'recipients')::int), 0)
    INTO notices, n_notices
    FROM (
      SELECT jsonb_build_object(
               'action', a ->> 'type',
               'audience', a -> 'audience',
               'recipients', (SELECT count(*) FROM public.automation_flow_recipients(
                                coalesce(a -> 'audience', '{"type": "system_admin"}'::jsonb), NULL, NULL)),
               'per_target', true) AS x
      FROM jsonb_array_elements(acts) a
      WHERE a ->> 'type' IN ('notify', 'escalate', 'email')
    ) s;
  n_notices := n_notices * greatest(n_targets, 0);
  report := jsonb_build_object(
    'dry_run', true, 'executed', false,
    'rule_id', rule.id, 'rule_code', rule.code,
    'trigger', trig, 'actions', acts,
    'target_count', n_targets, 'targets', targets,
    'notification_count', n_notices, 'notifications', notices,
    'note', 'Dry-run only: no rule fired, no notification sent, no record written.');
  INSERT INTO public.automation_dry_runs
    (rule_id, rule_code, trigger, actions, target_count, notification_count, report, created_by)
  VALUES (rule.id, rule.code, trig, acts, n_targets, n_notices, report, public.app_actor())
  RETURNING id INTO run_id;
  RETURN report || jsonb_build_object('id', run_id);
END $$;

CREATE OR REPLACE FUNCTION public.automation_flow_activation_check(p_rule uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.automation_reliability_cfg(); last_run timestamptz;
BEGIN
  PERFORM public.automation_reliability_require_view();
  SELECT max(created_at) INTO last_run FROM public.automation_dry_runs WHERE rule_id = p_rule;
  RETURN jsonb_build_object(
    'rule_id', p_rule,
    'dry_run_required', (cfg ->> 'dry_run_required_before_activation')::boolean,
    'last_dry_run_at', last_run,
    'allowed', NOT (cfg ->> 'dry_run_required_before_activation')::boolean
      OR (last_run IS NOT NULL
          AND last_run >= now() - make_interval(hours => (cfg ->> 'dry_run_valid_hours')::int)));
END $$;

CREATE OR REPLACE FUNCTION public.automation_flow_dry_run_gate() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.automation_reliability_cfg();
BEGIN
  -- grant-gate: trigger on automation_flows; blocks activation only
  IF NEW.enabled AND NOT OLD.enabled
     AND (cfg ->> 'dry_run_required_before_activation')::boolean
     AND NOT EXISTS (SELECT 1 FROM public.automation_dry_runs d
                      WHERE d.rule_id = NEW.id
                        AND d.created_at >= now() - make_interval(hours => (cfg ->> 'dry_run_valid_hours')::int)) THEN
    RAISE EXCEPTION 'automation dry-run required before activation: run a dry-run for rule % first', NEW.code
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS automation_flow_dry_run_gate ON public.automation_flows;
CREATE TRIGGER automation_flow_dry_run_gate
  BEFORE UPDATE OF enabled ON public.automation_flows
  FOR EACH ROW EXECUTE FUNCTION public.automation_flow_dry_run_gate();

-- ------------------------------------------------------------------ tick + board
CREATE OR REPLACE FUNCTION public.automation_reliability_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.automation_reliability_cfg(); due int; stale int; overdue int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_reliability'
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION 'automation_reliability_tick: the automation_reliability job or a System Admin required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT count(*) INTO due FROM public.automation_saga_steps s
    JOIN public.automation_sagas g ON g.id = s.saga_id
   WHERE g.status = 'running' AND s.status = 'failed' AND s.next_retry_at <= now();
  SELECT count(*) INTO stale FROM public.automation_sagas
   WHERE status = 'compensating' AND updated_at <= now() - interval '1 hour';
  SELECT count(*) INTO overdue FROM public.integration_conflict_review
   WHERE status = 'pending'
     AND created_at <= now() - make_interval(hours => (cfg ->> 'conflict_review_sla_hours')::int);
  IF stale > 0 THEN
    PERFORM public.automation_reliability_alert('Saga compensation is stale',
      stale || ' saga(s) have been compensating for over an hour.');
  END IF;
  IF overdue > 0 THEN
    PERFORM public.automation_reliability_alert('Field-conflict review is overdue',
      overdue || ' conflict(s) waited past the review SLA of '
      || (cfg ->> 'conflict_review_sla_hours') || ' hours.');
  END IF;
  RETURN jsonb_build_object('due_retries', due, 'stale_compensations', stale,
    'overdue_reviews', overdue);
END $$;

INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('automation_reliability', 'Automation reliability tick (saga retries, stale compensation, overdue conflict review)',
   'نبضة موثوقية الأتمتة (إعادة محاولة الساغا، التعويض المتعثر، مراجعة التعارض المتأخرة)', 'hourly', false)
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.automation_reliability_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.automation_reliability_require_view();
  RETURN jsonb_build_object(
    'settings', public.automation_reliability_cfg(),
    'counts', jsonb_build_object(
      'journal_suppressed', (SELECT count(*) FROM public.automation_event_journal
                              WHERE decision IN ('suppressed_echo', 'suppressed_hop')),
      'conflict_pending', (SELECT count(*) FROM public.integration_conflict_review WHERE status = 'pending'),
      'sagas_running', (SELECT count(*) FROM public.automation_sagas WHERE status = 'running'),
      'sagas_compensating', (SELECT count(*) FROM public.automation_sagas WHERE status = 'compensating'),
      'sagas_failed', (SELECT count(*) FROM public.automation_sagas
                        WHERE status IN ('failed', 'compensation_failed')),
      'identities', (SELECT count(*) FROM public.automation_service_identities),
      'dry_runs', (SELECT count(*) FROM public.automation_dry_runs)),
    'journal', coalesce((SELECT jsonb_agg(j ORDER BY j.created_at DESC) FROM (
        SELECT correlation_id, origin_actor, actor, source, event, subject_key,
               hop_depth, max_hop_depth, decision, reason, created_at
          FROM public.automation_event_journal ORDER BY created_at DESC LIMIT 50) j), '[]'::jsonb),
    'policies', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.connector_key, p.record_type, p.field_key NULLS FIRST)
        FROM public.integration_conflict_policies p), '[]'::jsonb),
    'review_queue', coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at)
        FROM (SELECT * FROM public.integration_conflict_review WHERE status = 'pending'
               ORDER BY created_at LIMIT 100) q), '[]'::jsonb),
    'sagas', coalesce((SELECT jsonb_agg(s ORDER BY s.created_at DESC) FROM (
        SELECT g.id, g.code, g.status, g.correlation_id, g.created_at, g.finished_at,
               coalesce((SELECT jsonb_agg(to_jsonb(st) ORDER BY st.seq)
                           FROM public.automation_saga_steps st WHERE st.saga_id = g.id), '[]'::jsonb) AS steps
          FROM public.automation_sagas g ORDER BY g.created_at DESC LIMIT 50) s), '[]'::jsonb),
    'identities', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.code)
        FROM public.automation_service_identities i), '[]'::jsonb),
    'job_ownership', coalesce((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.job_code)
        FROM public.automation_job_ownership o), '[]'::jsonb),
    'transfers', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC)
        FROM (SELECT * FROM public.automation_ownership_transfers ORDER BY created_at DESC LIMIT 50) t), '[]'::jsonb),
    'dry_runs', coalesce((SELECT jsonb_agg(d ORDER BY d.created_at DESC) FROM (
        SELECT id, rule_id, rule_code, target_count, notification_count, created_at
          FROM public.automation_dry_runs ORDER BY created_at DESC LIMIT 50) d), '[]'::jsonb),
    'catalogue', jsonb_build_object(
      'strategies', jsonb_build_array('pmis_wins', 'external_wins', 'manual_review'),
      'identity_scopes', to_jsonb(public.automation_service_identity_scopes()),
      'jobs', coalesce((SELECT jsonb_agg(jsonb_build_object('code', code, 'is_active', is_active) ORDER BY code)
                          FROM public.job_registry), '[]'::jsonb),
      'rules', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'code', code, 'enabled', enabled) ORDER BY code)
                           FROM public.automation_flows), '[]'::jsonb),
      'users', coalesce((SELECT jsonb_agg(u ORDER BY u.name) FROM (
          SELECT id, coalesce(email, id::text) AS name FROM public.users
           WHERE status = 'active' AND deleted_at IS NULL AND NOT is_break_glass
           ORDER BY name LIMIT 500) u), '[]'::jsonb)));
END $$;

-- ------------------------------------------------------------------ grants/owner
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'automation_reliability_cfg()', 'automation_reliability_alert(text,text)',
    'automation_reliability_require_view()', 'automation_reliability_require_edit()',
    'automation_reliability_require_actor()',
    'admin_save_automation_reliability_settings(jsonb,text)',
    'automation_event_guard(jsonb)',
    'automation_emit_event(text,text,jsonb,text)',
    'admin_save_conflict_policy(jsonb,text,uuid,integer)',
    'admin_delete_conflict_policy(uuid,text)',
    'integration_conflict_evaluate(jsonb)',
    'admin_conflict_review_decide(uuid,jsonb,text)',
    'automation_saga_start(jsonb)', 'automation_saga_step_result(uuid,jsonb)',
    'automation_saga_compensation_result(uuid,jsonb)',
    'automation_service_identity_scopes()',
    'admin_save_service_identity(jsonb,text,uuid,integer)',
    'automation_service_identity_authorize(text,text)',
    'admin_save_job_ownership(jsonb,text)',
    'automation_ownership_transfer(uuid,text)',
    'automation_ownership_on_user_change()',
    'automation_dry_run_targets(jsonb,integer)', 'automation_dry_run(jsonb)',
    'automation_flow_activation_check(uuid)', 'automation_flow_dry_run_gate()',
    'automation_reliability_tick()', 'automation_reliability_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'automation_reliability_cfg()', 'admin_save_automation_reliability_settings(jsonb,text)',
      'automation_event_guard(jsonb)', 'automation_emit_event(text,text,jsonb,text)',
      'admin_save_conflict_policy(jsonb,text,uuid,integer)', 'admin_delete_conflict_policy(uuid,text)',
      'integration_conflict_evaluate(jsonb)', 'admin_conflict_review_decide(uuid,jsonb,text)',
      'automation_saga_start(jsonb)', 'automation_saga_step_result(uuid,jsonb)',
      'automation_saga_compensation_result(uuid,jsonb)',
      'admin_save_service_identity(jsonb,text,uuid,integer)',
      'automation_service_identity_authorize(text,text)', 'admin_save_job_ownership(jsonb,text)',
      'automation_ownership_transfer(uuid,text)', 'automation_dry_run(jsonb)',
      'automation_flow_activation_check(uuid)', 'automation_reliability_tick()',
      'automation_reliability_json()'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END LOOP;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'automation_reliability_cfg()', 'admin_save_automation_reliability_settings(jsonb,text)',
      'automation_event_guard(jsonb)', 'automation_emit_event(text,text,jsonb,text)',
      'admin_save_conflict_policy(jsonb,text,uuid,integer)', 'admin_delete_conflict_policy(uuid,text)',
      'integration_conflict_evaluate(jsonb)', 'admin_conflict_review_decide(uuid,jsonb,text)',
      'automation_saga_start(jsonb)', 'automation_saga_step_result(uuid,jsonb)',
      'automation_saga_compensation_result(uuid,jsonb)',
      'admin_save_service_identity(jsonb,text,uuid,integer)',
      'automation_service_identity_authorize(text,text)', 'admin_save_job_ownership(jsonb,text)',
      'automation_ownership_transfer(uuid,text)', 'automation_dry_run(jsonb)',
      'automation_flow_activation_check(uuid)', 'automation_reliability_tick()',
      'automation_reliability_json()'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset: configuration and ledgers are KEEP (the 99994 pattern).
DO $$
DECLARE def text; t text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  FOREACH t IN ARRAY ARRAY[
    'automation_event_journal', 'integration_conflict_policies', 'integration_conflict_review',
    'automation_sagas', 'automation_saga_steps', 'automation_service_identities',
    'automation_job_ownership', 'automation_ownership_transfers', 'automation_dry_runs'] LOOP
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''mail_outbox'', ' IN def) = 0 THEN
        RAISE EXCEPTION 'data_reset_plan: log anchor was not found';
      END IF;
      def := replace(def, '''mail_outbox'', ', '''mail_outbox'', ''' || t || ''', ');
    END IF;
  END LOOP;
  EXECUTE def;
END $$;
