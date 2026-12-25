-- 999992_ai_governed_actions: Ahmed governed AI actions (backend).
-- Mirror: db/sql/999992_ai_governed_actions.sql (kept byte-identical).
-- Reservation: docs/reference/migration-reservations.md row 999992
-- (verified free on main a81299646022; sorts after 999991, before 99999).
--
-- WHAT. The AI only ever produces a structured Action Proposal
-- (can_execute=false stays hard in ai-governance.ts and as a CHECK here).
-- Proposals live in the EXISTING ai_write_requests table (2020) extended
-- additively -- no parallel proposal table, no second engine. A separate
-- ProposalExecutor runs confirmed / auto-eligible proposals through the
-- durable-job outbox (99981) as the acting user in the named project,
-- under FORCE RLS, rechecking permissions, kill switch, TTL and ETag.
-- Settings are Settings Key Matrix keys ai.actions.* (99960): one registry
-- row, one owner door (admin_save_setting), one shipped default and the
-- declared rollback (admin_delete_setting -> next layer -> registry
-- default) per key. Shipped default: everything off / suggest_only.
-- Hard-deny surfaces (baseline/approvals/steering/what-if apply, finance,
-- procurement, contracts, PO/WO/IPC, financial_advances, 3-way match,
-- invoices, roles/users/authority, SupportAccess, updater, delete, bulk,
-- export, external send, Guest/CONTRACTOR_TEAM_LEADER) are refused in
-- code (ai-actions.rules.ts) with 403 + an immutable audit row; no
-- setting can widen them. On-prem only; no external users.
-- Integrated contract (2026-12-25): edit-before-execute (edited_payload,
-- original payload immutable), admin/reviewer log door, governance
-- settings state (version/can_edit) saved through admin_save_setting,
-- proposal rows carrying the card fields (title/risk/mode/changes/
-- citations/undo deadline), and per-user/per-project daily auto caps.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------
-- 1. Extend the existing proposal table (no duplicate table).
-- ---------------------------------------------------------------------------
ALTER TABLE public.ai_write_requests
  ADD COLUMN IF NOT EXISTS action_capability text,
  ADD COLUMN IF NOT EXISTS project_id uuid,
  ADD COLUMN IF NOT EXISTS execution_mode text,
  ADD COLUMN IF NOT EXISTS auto boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS can_execute boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS undo_payload jsonb,
  ADD COLUMN IF NOT EXISTS undo_expires_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS undone_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS edited_payload jsonb,
  ADD COLUMN IF NOT EXISTS edited_at timestamptz(6),
  ADD COLUMN IF NOT EXISTS edited_by uuid,
  ADD COLUMN IF NOT EXISTS citations jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'ai_write_requests_can_execute_false'
                   AND conrelid = 'public.ai_write_requests'::regclass) THEN
    ALTER TABLE public.ai_write_requests
      ADD CONSTRAINT ai_write_requests_can_execute_false CHECK (can_execute = false);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conname = 'ai_write_requests_action_mode'
                   AND conrelid = 'public.ai_write_requests'::regclass) THEN
    ALTER TABLE public.ai_write_requests
      ADD CONSTRAINT ai_write_requests_action_mode
      CHECK (execution_mode IS NULL OR execution_mode IN
        ('off', 'suggest_only', 'confirm_to_run', 'auto_low_risk'));
  END IF;
END $$;

-- Widen the scope/status checks additively for governed actions.
ALTER TABLE public.ai_write_requests DROP CONSTRAINT IF EXISTS ai_write_requests_scope_check;
ALTER TABLE public.ai_write_requests
  ADD CONSTRAINT ai_write_requests_scope_check
  CHECK (scope IN ('draft_records', 'comments', 'status_moves', 'documents', 'governed_action'));
ALTER TABLE public.ai_write_requests DROP CONSTRAINT IF EXISTS ai_write_requests_status_check;
ALTER TABLE public.ai_write_requests
  ADD CONSTRAINT ai_write_requests_status_check
  CHECK (status IN ('proposed', 'confirmed', 'auto_approved', 'running',
                    'applied', 'failed', 'rejected', 'expired', 'undoing', 'undone'));

CREATE INDEX IF NOT EXISTS ai_write_requests_action_idx
  ON public.ai_write_requests (action_capability, created_at DESC)
  WHERE action_capability IS NOT NULL;
CREATE INDEX IF NOT EXISTS ai_write_requests_project_idx
  ON public.ai_write_requests (project_id, created_at DESC)
  WHERE project_id IS NOT NULL;

-- FORCE RLS: even the table owner is bound; the pmis_definer door policy
-- from 2020 remains the only way in, and every door below checks the actor.
ALTER TABLE public.ai_write_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_write_requests FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename = 'ai_write_requests'
                   AND policyname = 'ai_write_requests_door') THEN
    CREATE POLICY ai_write_requests_door ON public.ai_write_requests
      FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Immutable proposal identity/payload + no delete of governed rows: the
-- audit trail (audit_log via log_audit_write) and the proposal row itself
-- can never be rewritten after the fact.
CREATE OR REPLACE FUNCTION public.ai_action_immutable_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.action_capability IS NOT NULL THEN
      RAISE EXCEPTION 'ai governed action proposals are immutable and cannot be deleted'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.action_capability IS NOT NULL AND (
       NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.client_id IS DISTINCT FROM OLD.client_id
    OR NEW.action_capability IS DISTINCT FROM OLD.action_capability
    OR NEW.project_id IS DISTINCT FROM OLD.project_id
    OR NEW.payload IS DISTINCT FROM OLD.payload
    OR NEW.citations IS DISTINCT FROM OLD.citations
    OR NEW.can_execute IS DISTINCT FROM false) THEN
    RAISE EXCEPTION 'ai governed action proposal identity and payload are immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                 WHERE tgname = 'ai_action_immutable_guard'
                   AND tgrelid = 'public.ai_write_requests'::regclass
                   AND NOT tgisinternal) THEN
    CREATE TRIGGER ai_action_immutable_guard
      BEFORE UPDATE OR DELETE ON public.ai_write_requests
      FOR EACH ROW EXECUTE FUNCTION public.ai_action_immutable_guard();
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Settings Key Matrix rows for ai.actions.* (defaults: off/suggest_only).
-- ---------------------------------------------------------------------------
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at)
VALUES
  ('ai.actions.enabled', 'ai', 'bool', 'false'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Governed AI actions master switch. Off by default; the AI only proposes, can_execute=false always.', '999992 ai governed actions', now()),
  ('ai.actions.modes.ticket.classify', 'ai', 'text', '"suggest_only"'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Execution mode: off|suggest_only|confirm_to_run|auto_low_risk.', '999992 ai governed actions', now()),
  ('ai.actions.modes.record.add_tag', 'ai', 'text', '"suggest_only"'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Execution mode: off|suggest_only|confirm_to_run|auto_low_risk.', '999992 ai governed actions', now()),
  ('ai.actions.modes.draft.save_internal', 'ai', 'text', '"suggest_only"'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Execution mode: off|suggest_only|confirm_to_run|auto_low_risk.', '999992 ai governed actions', now()),
  ('ai.actions.modes.reminder.create_self', 'ai', 'text', '"suggest_only"'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Execution mode: off|suggest_only|confirm_to_run|auto_low_risk.', '999992 ai governed actions', now()),
  ('ai.actions.modes.task.create_draft', 'ai', 'text', '"suggest_only"'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Medium, confirm-only: auto_low_risk is clamped to confirm_to_run.', '999992 ai governed actions', now()),
  ('ai.actions.modes.change_control.create_draft', 'ai', 'text', '"suggest_only"'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Medium, confirm-only: auto_low_risk is clamped to confirm_to_run.', '999992 ai governed actions', now()),
  ('ai.actions.modes.change_control.impact_evaluation', 'ai', 'text', '"suggest_only"'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Impact Evaluation: proposal-only hard, can_execute=false; suggest_only is the ceiling, citations required.', '999992 ai governed actions', now()),
  ('ai.actions.modes.change_control.risk_review', 'ai', 'text', '"suggest_only"'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Risk Review: proposal-only hard, can_execute=false; suggest_only is the ceiling, citations required.', '999992 ai governed actions', now()),
  ('ai.actions.modes.change_control.governance_memo', 'ai', 'text', '"suggest_only"'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Governance Memo: proposal-only hard, can_execute=false; suggest_only is the ceiling, citations required.', '999992 ai governed actions', now()),
  ('ai.actions.modes.meeting.extract_action_items', 'ai', 'text', '"suggest_only"'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Medium, confirm-only: auto_low_risk is clamped to confirm_to_run.', '999992 ai governed actions', now()),
  ('ai.actions.modes.notification.send_internal_draft', 'ai', 'text', '"suggest_only"'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Medium, confirm-only draft; sending stays a human act.', '999992 ai governed actions', now()),
  ('ai.actions.auto_allowlist', 'ai', 'array', '[]'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Low-risk reversible capabilities allowed to auto-run. Empty by default.', '999992 ai governed actions', now()),
  ('ai.actions.max_auto_per_day', 'ai', 'int', '50'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Auto-run cap per day (all users).', '999992 ai governed actions', now()),
  ('ai.actions.max_auto_per_user_hour', 'ai', 'int', '10'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Auto-run cap per user per hour.', '999992 ai governed actions', now()),
  ('ai.actions.caps.per_user_daily', 'ai', 'int', '20'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Auto-run cap per user per day (governance caps.per_user_daily).', '999992 ai governed actions', now()),
  ('ai.actions.caps.per_project_daily', 'ai', 'int', '100'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Auto-run cap per project per day (governance caps.per_project_daily).', '999992 ai governed actions', now()),
  ('ai.actions.proposal_ttl_hours', 'ai', 'int', '24'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Proposal time-to-live in hours (default 24).', '999992 ai governed actions', now()),
  ('ai.actions.undo_window_minutes', 'ai', 'int', '60'::jsonb, 'admin_save_setting', '/settings/ai-actions',
   'Undo window for reversible applied actions, minutes (default 60).', '999992 ai governed actions', now())
ON CONFLICT (key) DO NOTHING;

-- Declared consumers for the key matrix, when the column exists (9640+).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'settings_registry'
               AND column_name = 'consumers') THEN
    EXECUTE $q$
      UPDATE public.settings_registry
      SET consumers = jsonb_build_array(jsonb_build_object(
        'surface', 'api', 'route', '/ai/actions', 'en', 'Governed AI actions', 'ar', NULL))
      WHERE key LIKE 'ai.actions.%'
        AND coalesce(consumers, '[]'::jsonb) = '[]'::jsonb
    $q$;
  END IF;
END $$;

-- Matrix-complete declaration (9640): layers, value rules, editor and
-- consumers for every ai.actions.* key, so admin_save_setting validates
-- the same bounds the governance screen and the API enforce, and the key
-- matrix names no gap. Rollback stays the declared one: admin_delete_setting
-- clears the layer, resolution falls to the next layer, then the default.
UPDATE public.settings_registry SET
  scopes = ARRAY['global', 'project'],
  validation = CASE
    WHEN key LIKE 'ai.actions.modes.%' THEN
      '{"enum":["off","suggest_only","confirm_to_run","auto_low_risk"]}'::jsonb
    WHEN key = 'ai.actions.proposal_ttl_hours' THEN '{"min":1,"max":168}'::jsonb
    WHEN key = 'ai.actions.undo_window_minutes' THEN '{"min":0,"max":1440}'::jsonb
    WHEN key = 'ai.actions.caps.per_user_daily' THEN '{"min":1,"max":500}'::jsonb
    WHEN key = 'ai.actions.caps.per_project_daily' THEN '{"min":1,"max":5000}'::jsonb
    WHEN key = 'ai.actions.max_auto_per_day' THEN '{"min":1,"max":50000}'::jsonb
    WHEN kind = 'int' THEN '{"min":0,"max":10000}'::jsonb
    ELSE '{}'::jsonb END,
  editor = jsonb_build_object(
    'control', CASE kind WHEN 'bool' THEN 'switch' WHEN 'int' THEN 'number'
                        WHEN 'text' THEN 'select' ELSE 'json' END,
    'section', 'ai-actions', 'label_en', description, 'label_ar', NULL, 'order', 0),
  consumers = jsonb_build_array(jsonb_build_object(
    'surface', 'api', 'route', '/ai/actions', 'en', 'Governed AI actions', 'ar', NULL))
WHERE key LIKE 'ai.actions.%';

-- One settings reader for the actor: project layer -> global -> registry
-- default (the settings_resolve order, without its admin-only gate; these
-- values carry no secret and the write door stays admin_save_setting).
CREATE OR REPLACE FUNCTION public.ai_actions_setting_value(p_key text, p_project uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb;
BEGIN
  IF p_project IS NOT NULL AND to_regclass('public.settings_scoped') IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped
     WHERE key = p_key AND scope = 'project' AND scope_project = p_project::text;
    IF v IS NOT NULL THEN RETURN v; END IF;
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = p_key;
  IF v IS NOT NULL THEN RETURN v; END IF;
  SELECT default_value INTO v FROM public.settings_registry WHERE key = p_key;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.ai_actions_settings_json(p_project uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE caps text[] := ARRAY['ticket.classify','record.add_tag','draft.save_internal',
  'reminder.create_self','task.create_draft','change_control.create_draft',
  'change_control.impact_evaluation','change_control.risk_review',
  'change_control.governance_memo',
  'meeting.extract_action_items','notification.send_internal_draft'];
  modes jsonb := '{}'::jsonb; c text;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOREACH c IN ARRAY caps LOOP
    modes := modes || jsonb_build_object(c,
      coalesce(public.ai_actions_setting_value('ai.actions.modes.' || c, p_project), '"suggest_only"'::jsonb));
  END LOOP;
  RETURN jsonb_build_object(
    'enabled', coalesce(public.ai_actions_setting_value('ai.actions.enabled', p_project), 'false'::jsonb),
    'modes', modes,
    'auto_allowlist', coalesce(public.ai_actions_setting_value('ai.actions.auto_allowlist', p_project), '[]'::jsonb),
    'max_auto_per_day', coalesce(public.ai_actions_setting_value('ai.actions.max_auto_per_day', p_project), '50'::jsonb),
    'max_auto_per_user_hour', coalesce(public.ai_actions_setting_value('ai.actions.max_auto_per_user_hour', p_project), '10'::jsonb),
    'caps_per_user_daily', coalesce(public.ai_actions_setting_value('ai.actions.caps.per_user_daily', p_project), '20'::jsonb),
    'caps_per_project_daily', coalesce(public.ai_actions_setting_value('ai.actions.caps.per_project_daily', p_project), '100'::jsonb),
    'proposal_ttl_hours', coalesce(public.ai_actions_setting_value('ai.actions.proposal_ttl_hours', p_project), '24'::jsonb),
    'undo_window_minutes', coalesce(public.ai_actions_setting_value('ai.actions.undo_window_minutes', p_project), '60'::jsonb));
END $$;

-- Server-resolved role codes of the actor (never from the request body).
CREATE OR REPLACE FUNCTION public.ai_action_caller_roles() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(ARRAY(
    SELECT DISTINCT r.code FROM public.user_role_assignments a
    JOIN public.roles r ON r.id = a.role_id
    WHERE a.user_id = public.app_actor() AND a.valid_from <= now()
      AND (a.valid_to IS NULL OR a.valid_to > now()) ORDER BY 1), ARRAY[]::text[])
$$;

-- Project membership proof (the ask_portfolio_scope rule, project only).
CREATE OR REPLACE FUNCTION public.ai_action_require_project(p_project uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_project IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.projects p
    WHERE p.id = p_project
      AND (public.app_actor_is_system_admin()
           OR EXISTS (SELECT 1 FROM public.project_members pm
                      WHERE pm.project_id = p.id AND pm.user_id = public.app_actor()))
  ) THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'AI governed actions need membership in the named project.'));
  END IF;
END $$;

-- Immutable audit for a hard-deny refusal (403 in the API; the request
-- transaction commits this row before the error is sent).
CREATE OR REPLACE FUNCTION public.ai_action_hard_deny_audit(
  p_capability text, p_project uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.log_audit_write('ai_action_hard_denied', 'ai_action', p_capability,
    NULL, jsonb_build_object('capability', p_capability, 'project_id', p_project,
      'can_execute', false), left(coalesce(p_reason, 'hard denied'), 1000));
  RETURN jsonb_build_object('audited', true, 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.ai_action_row_json(r public.ai_write_requests)
RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'id', r.id, 'proposal_id', r.id,
    'capability', r.action_capability, 'action_key', r.action_capability,
    'title', coalesce(nullif(coalesce(r.edited_payload, r.payload) ->> 'title', ''),
                      nullif(left(r.instruction, 200), ''), r.action_capability),
    'risk', CASE WHEN r.action_capability IN
        ('ticket.classify', 'record.add_tag', 'draft.save_internal', 'reminder.create_self')
      THEN 'low' ELSE 'medium' END,
    'risk_level', CASE WHEN r.action_capability IN
        ('ticket.classify', 'record.add_tag', 'draft.save_internal', 'reminder.create_self')
      THEN 'low' ELSE 'medium' END,
    'reversible', r.action_capability IN
      ('ticket.classify', 'record.add_tag', 'draft.save_internal', 'reminder.create_self',
       'task.create_draft', 'change_control.create_draft',
       'meeting.extract_action_items', 'notification.send_internal_draft'),
    'project_id', r.project_id,
    'acting_user_id', r.user_id, 'status', r.status,
    'payload', coalesce(r.edited_payload, r.payload),
    'original_payload', r.payload,
    'before', r.payload, 'after', coalesce(r.edited_payload, r.payload),
    'changes', coalesce((
      SELECT jsonb_agg(jsonb_build_object('field', k, 'before', r.payload -> k, 'after', v)
                       ORDER BY k)
      FROM jsonb_each(coalesce(r.edited_payload, r.payload)) AS e(k, v)
      WHERE k NOT IN ('record_id', 'register_key', 'meeting_id', 'expected_version', 'site_id')
    ), '[]'::jsonb),
    'source_record', CASE
      WHEN coalesce(r.edited_payload, r.payload) ? 'record_id' THEN jsonb_build_object(
        'entity', coalesce(coalesce(r.edited_payload, r.payload) ->> 'register_key', 'record'),
        'id', coalesce(r.edited_payload, r.payload) ->> 'record_id',
        'display', coalesce(coalesce(r.edited_payload, r.payload) ->> 'register_key', 'record')
          || ' ' || (coalesce(r.edited_payload, r.payload) ->> 'record_id'))
      WHEN coalesce(r.edited_payload, r.payload) ? 'meeting_id' THEN jsonb_build_object(
        'entity', 'meeting',
        'id', coalesce(r.edited_payload, r.payload) ->> 'meeting_id',
        'display', 'meeting ' || (coalesce(r.edited_payload, r.payload) ->> 'meeting_id'))
      ELSE NULL END,
    'citations', coalesce(r.citations, '[]'::jsonb),
    'execution_mode', r.execution_mode,
    'mode', CASE r.execution_mode
      WHEN 'suggest_only' THEN 'propose' WHEN 'confirm_to_run' THEN 'confirm'
      WHEN 'auto_low_risk' THEN 'auto' ELSE 'off' END,
    'auto', r.auto, 'can_execute', false,
    'proposal_only', r.action_capability IN ('change_control.impact_evaluation', 'change_control.risk_review', 'change_control.governance_memo'),
    'label', CASE r.action_capability
      WHEN 'change_control.impact_evaluation' THEN 'Impact Evaluation'
      WHEN 'change_control.risk_review' THEN 'Risk Review'
      WHEN 'change_control.governance_memo' THEN 'Governance Memo'
      ELSE r.action_capability END,
    'version', r.version, 'expires_at', r.expires_at, 'result', r.result,
    'error_code', r.error_code, 'error', r.error_code,
    'undo_expires_at', r.undo_expires_at, 'undo_deadline', r.undo_expires_at,
    'undo_status', CASE
      WHEN r.status = 'undone' THEN 'undone'
      WHEN r.error_code = 'undo_failed' THEN 'failed'
      WHEN r.status IN ('applied', 'undoing') AND r.undo_payload IS NOT NULL
           AND r.undo_expires_at > now() THEN 'available'
      WHEN r.status = 'applied' AND r.undo_payload IS NOT NULL THEN 'expired'
      ELSE 'none' END,
    'undone_at', r.undone_at, 'created_at', r.created_at,
    'edited_at', r.edited_at, 'edited_by', r.edited_by,
    'decided_by', r.decided_by, 'approved_by', r.decided_by,
    'decided_at', r.decided_at,
    'finished_at', r.finished_at,
    'executed_at', CASE WHEN r.status IN ('applied', 'undoing', 'undone')
      THEN r.finished_at ELSE NULL END)
$$;

-- Propose: idempotent on (acting user, client_id); a replay with the same
-- key returns the first proposal, never a second row.
CREATE OR REPLACE FUNCTION public.ai_action_propose(
  p_client_id text, p_capability text, p_project uuid, p_payload jsonb,
  p_instruction text, p_provider text, p_model text, p_mode text, p_auto boolean,
  p_citations jsonb DEFAULT '[]'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
  ttl int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_has_permission(a, 'ai', 'create') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'AI governed actions need the ai.write right.'));
  END IF;
  PERFORM public.ai_action_require_project(p_project);
  SELECT * INTO r FROM public.ai_write_requests
   WHERE user_id = a AND client_id = p_client_id;
  IF FOUND THEN
    IF r.action_capability IS DISTINCT FROM p_capability
       OR r.payload IS DISTINCT FROM p_payload
       OR r.project_id IS DISTINCT FROM p_project THEN
      PERFORM public.wf_err('precondition_failed',
        jsonb_build_object('detail', 'Idempotency key was used for a different proposal.'));
    END IF;
    RETURN public.ai_action_row_json(r) || jsonb_build_object('replayed', true);
  END IF;
  -- Proposal-only hard (Impact Evaluation / Risk Review / Governance
  -- Memo): suggest_only ceiling and citations mandatory, whatever the
  -- caller or a stored setting claims. No execution path exists.
  IF p_capability IN ('change_control.impact_evaluation', 'change_control.risk_review', 'change_control.governance_memo') THEN
    IF jsonb_typeof(coalesce(p_citations, '[]'::jsonb)) <> 'array'
       OR jsonb_array_length(coalesce(p_citations, '[]'::jsonb)) = 0 THEN
      PERFORM public.wf_err('validation_failed',
        jsonb_build_object('detail', p_capability || ' is proposal-only and requires citations from the registers/deterministic engine.'));
    END IF;
    p_mode := 'suggest_only'; p_auto := false;
  END IF;
  ttl := coalesce((public.ai_actions_settings_json(p_project) ->> 'proposal_ttl_hours')::int, 24);
  INSERT INTO public.ai_write_requests
    (user_id, client_id, scope, kind, target, payload, dry_run, instruction,
     approval_required, provider, model, action_capability, project_id,
     execution_mode, auto, can_execute, expires_at, status, citations)
  VALUES (a, p_client_id, 'governed_action', p_capability,
     jsonb_build_object('project_id', p_project), p_payload, '{}'::jsonb,
     left(p_instruction, 4000), NOT coalesce(p_auto, false), p_provider, p_model,
     p_capability, p_project, p_mode, coalesce(p_auto, false), false,
     now() + make_interval(hours => ttl),
     CASE WHEN coalesce(p_auto, false) THEN 'auto_approved' ELSE 'proposed' END,
     CASE WHEN jsonb_typeof(coalesce(p_citations, '[]'::jsonb)) = 'array'
       THEN p_citations ELSE '[]'::jsonb END)
  RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_action_proposed', 'ai_action', r.id::text, NULL,
    jsonb_build_object('capability', p_capability, 'project_id', p_project,
      'execution_mode', p_mode, 'auto', r.auto, 'can_execute', false),
    'AI governed action proposal');
  RETURN public.ai_action_row_json(r) || jsonb_build_object('replayed', false);
END $$;

CREATE OR REPLACE FUNCTION public.ai_action_list(p_project uuid DEFAULT NULL, p_limit int DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.ai_action_row_json(q) ORDER BY q.created_at DESC)
    FROM (SELECT * FROM public.ai_write_requests
           WHERE user_id = a AND action_capability IS NOT NULL
             AND (p_project IS NULL OR project_id = p_project)
           ORDER BY created_at DESC
           LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) q), '[]'::jsonb));
END $$;

-- Confirm (human) with optimistic ETag: version must match, TTL must hold,
-- only the acting user who proposed may confirm, project membership and
-- the ai.write right are rechecked here and again by the executor.
CREATE OR REPLACE FUNCTION public.ai_action_confirm(p_id uuid, p_version int)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.action_capability IS NULL OR r.user_id <> a THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Proposal does not exist or is not yours.'));
  END IF;
  IF r.action_capability IN ('change_control.impact_evaluation', 'change_control.risk_review', 'change_control.governance_memo') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', r.action_capability || ' is proposal-only (can_execute=false) and can never be confirmed into execution.'));
  END IF;
  IF r.status <> 'proposed' THEN
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal is not awaiting confirmation.'));
  END IF;
  IF r.expires_at IS NOT NULL AND r.expires_at <= now() THEN
    UPDATE public.ai_write_requests SET status = 'expired', finished_at = now(),
      version = version + 1 WHERE id = p_id RETURNING * INTO r;
    PERFORM public.log_audit_write('ai_action_expired', 'ai_action', r.id::text, NULL,
      jsonb_build_object('capability', r.action_capability), 'Proposal TTL expired');
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal has expired (TTL).'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal changed since it was read (ETag).'));
  END IF;
  IF NOT public.app_has_permission(a, 'ai', 'create') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'AI governed actions need the ai.write right.'));
  END IF;
  PERFORM public.ai_action_require_project(r.project_id);
  UPDATE public.ai_write_requests
     SET status = 'confirmed', decided_by = a, decided_at = now(),
         decision_reason = 'Confirmed by acting user', version = version + 1
   WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_action_confirmed', 'ai_action', r.id::text, NULL,
    jsonb_build_object('capability', r.action_capability, 'project_id', r.project_id),
    'Human confirmation; executor runs as acting user');
  RETURN public.ai_action_row_json(r);
END $$;

CREATE OR REPLACE FUNCTION public.ai_action_reject(p_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.action_capability IS NULL OR r.user_id <> a THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Proposal does not exist or is not yours.'));
  END IF;
  IF r.status NOT IN ('proposed', 'confirmed', 'auto_approved') THEN
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal can no longer be rejected.'));
  END IF;
  UPDATE public.ai_write_requests
     SET status = 'rejected', decided_by = a, decided_at = now(),
         decision_reason = left(coalesce(nullif(btrim(p_reason), ''), 'Rejected'), 1000),
         finished_at = now(), version = version + 1
   WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_action_rejected', 'ai_action', r.id::text, NULL,
    jsonb_build_object('capability', r.action_capability), r.decision_reason);
  RETURN public.ai_action_row_json(r);
END $$;

-- Executor claim read: runs under the acting user's signed context
-- (app_actor() must BE the acting user), returns the proposal plus the
-- settings and auto counters the executor rechecks before beginning.
CREATE OR REPLACE FUNCTION public.ai_action_claim(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.action_capability IS NULL THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Proposal does not exist.'));
  END IF;
  IF r.user_id <> a THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Executor must act as the acting user of the proposal.'));
  END IF;
  IF r.expires_at IS NOT NULL AND r.expires_at <= now()
     AND r.status IN ('proposed', 'confirmed', 'auto_approved') THEN
    UPDATE public.ai_write_requests SET status = 'expired', finished_at = now(),
      version = version + 1 WHERE id = p_id RETURNING * INTO r;
    PERFORM public.log_audit_write('ai_action_expired', 'ai_action', r.id::text, NULL,
      jsonb_build_object('capability', r.action_capability), 'Proposal TTL expired before execution');
  END IF;
  RETURN public.ai_action_row_json(r) || jsonb_build_object(
    'undo_payload', r.undo_payload,
    'settings', public.ai_actions_settings_json(r.project_id),
    'roles', to_jsonb(public.ai_action_caller_roles()),
    'has_ai_write', public.app_has_permission(a, 'ai', 'create'),
    'auto_today', (SELECT count(*)::int FROM public.ai_write_requests
                    WHERE action_capability IS NOT NULL AND auto
                      AND status IN ('running', 'applied', 'undone')
                      AND created_at >= date_trunc('day', now())),
    'auto_user_hour', (SELECT count(*)::int FROM public.ai_write_requests
                    WHERE action_capability IS NOT NULL AND auto AND user_id = a
                      AND status IN ('running', 'applied', 'undone')
                      AND created_at >= now() - interval '1 hour'),
    'auto_user_day', (SELECT count(*)::int FROM public.ai_write_requests
                    WHERE action_capability IS NOT NULL AND auto AND user_id = a
                      AND status IN ('running', 'applied', 'undone')
                      AND created_at >= date_trunc('day', now())),
    'auto_project_day', (SELECT count(*)::int FROM public.ai_write_requests
                    WHERE action_capability IS NOT NULL AND auto
                      AND project_id = r.project_id
                      AND status IN ('running', 'applied', 'undone')
                      AND created_at >= date_trunc('day', now())));
END $$;

-- Begin execution exactly once: confirmed/auto_approved -> running.
CREATE OR REPLACE FUNCTION public.ai_action_begin(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.action_capability IS NULL OR r.user_id <> a THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Proposal does not exist or acting user mismatch.'));
  END IF;
  IF r.action_capability IN ('change_control.impact_evaluation', 'change_control.risk_review', 'change_control.governance_memo') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', r.action_capability || ' is proposal-only (can_execute=false) and never executes.'));
  END IF;
  IF r.status = 'applied' THEN RETURN public.ai_action_row_json(r); END IF; -- idempotent replay
  IF r.status NOT IN ('confirmed', 'auto_approved') THEN
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal is not confirmed for execution.'));
  END IF;
  IF r.expires_at IS NOT NULL AND r.expires_at <= now() THEN
    UPDATE public.ai_write_requests SET status = 'expired', finished_at = now(),
      version = version + 1 WHERE id = p_id RETURNING * INTO r;
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal has expired (TTL).'));
  END IF;
  IF NOT public.app_has_permission(a, 'ai', 'create') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'AI governed actions need the ai.write right.'));
  END IF;
  PERFORM public.ai_action_require_project(r.project_id);
  UPDATE public.ai_write_requests SET status = 'running', version = version + 1
   WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_action_execution_started', 'ai_action', r.id::text, NULL,
    jsonb_build_object('capability', r.action_capability, 'project_id', r.project_id,
      'auto', r.auto, 'can_execute', false), 'ProposalExecutor started as acting user');
  RETURN public.ai_action_row_json(r);
END $$;

-- Kill switch / mode narrowed after confirm: back to proposed (suggest
-- only), never silently executed, never marked failed for a policy stop.
CREATE OR REPLACE FUNCTION public.ai_action_release(p_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.action_capability IS NULL OR r.user_id <> a THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Proposal does not exist or acting user mismatch.'));
  END IF;
  IF r.status IN ('confirmed', 'auto_approved', 'running') THEN
    UPDATE public.ai_write_requests
       SET status = 'proposed', auto = false, execution_mode = 'suggest_only',
           version = version + 1
     WHERE id = p_id RETURNING * INTO r;
    PERFORM public.log_audit_write('ai_action_released_to_suggest_only', 'ai_action', r.id::text,
      NULL, jsonb_build_object('capability', r.action_capability),
      left(coalesce(p_reason, 'policy stop'), 1000));
  END IF;
  RETURN public.ai_action_row_json(r);
END $$;

CREATE OR REPLACE FUNCTION public.ai_action_finish(
  p_id uuid, p_ok boolean, p_error text, p_result jsonb, p_undo jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE; undo_min int;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.action_capability IS NULL OR r.user_id <> a THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Proposal does not exist or acting user mismatch.'));
  END IF;
  IF r.status = 'applied' AND p_ok THEN RETURN public.ai_action_row_json(r); END IF;
  undo_min := coalesce((public.ai_actions_settings_json(r.project_id) ->> 'undo_window_minutes')::int, 60);
  UPDATE public.ai_write_requests
     SET status = CASE WHEN p_ok THEN 'applied' ELSE 'failed' END,
         error_code = CASE WHEN p_ok THEN NULL ELSE left(coalesce(p_error, 'failed'), 120) END,
         result = p_result, undo_payload = p_undo,
         undo_expires_at = CASE WHEN p_ok AND p_undo IS NOT NULL
           THEN now() + make_interval(mins => undo_min) ELSE NULL END,
         finished_at = now(), version = version + 1
   WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write(
    CASE WHEN p_ok THEN 'ai_action_applied' ELSE 'ai_action_failed' END,
    'ai_action', r.id::text, NULL,
    jsonb_build_object('capability', r.action_capability, 'project_id', r.project_id,
      'auto', r.auto, 'error', r.error_code, 'can_execute', false),
    'ProposalExecutor outcome');
  RETURN public.ai_action_row_json(r);
END $$;

-- Undo: reversible applied actions only, inside the undo window, by the
-- acting user; the executor performs the compensating action.
CREATE OR REPLACE FUNCTION public.ai_action_undo_claim(p_id uuid, p_version int)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.action_capability IS NULL OR r.user_id <> a THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Proposal does not exist or is not yours.'));
  END IF;
  IF r.status <> 'applied' OR r.undo_payload IS NULL THEN
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Action is not applied or not reversible.'));
  END IF;
  IF r.undo_expires_at IS NULL OR r.undo_expires_at <= now() THEN
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Undo window has closed.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal changed since it was read (ETag).'));
  END IF;
  PERFORM public.ai_action_require_project(r.project_id);
  UPDATE public.ai_write_requests SET status = 'undoing', version = version + 1
   WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_action_undo_started', 'ai_action', r.id::text, NULL,
    jsonb_build_object('capability', r.action_capability), 'Undo requested by acting user');
  RETURN public.ai_action_row_json(r) || jsonb_build_object('undo_payload', r.undo_payload);
END $$;

CREATE OR REPLACE FUNCTION public.ai_action_undo_finish(p_id uuid, p_ok boolean, p_error text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.action_capability IS NULL OR r.user_id <> a THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Proposal does not exist or acting user mismatch.'));
  END IF;
  UPDATE public.ai_write_requests
     SET status = CASE WHEN p_ok THEN 'undone' ELSE 'applied' END,
         undone_at = CASE WHEN p_ok THEN now() ELSE NULL END,
         error_code = CASE WHEN p_ok THEN NULL ELSE left(coalesce(p_error, 'undo_failed'), 120) END,
         version = version + 1
   WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write(
    CASE WHEN p_ok THEN 'ai_action_undone' ELSE 'ai_action_undo_failed' END,
    'ai_action', r.id::text, NULL,
    jsonb_build_object('capability', r.action_capability, 'error', r.error_code),
    'Undo outcome');
  RETURN public.ai_action_row_json(r);
END $$;

-- Admin/reviewer gate of the AI Actions Log: System Admin, an
-- admin.settings viewer, or a holder of the ai view_audit / approve right
-- (the reviewer). Everyone else gets 403 from ai_action_log.
CREATE OR REPLACE FUNCTION public.ai_action_can_view_log() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RETURN false; END IF;
  RETURN public.app_actor_is_system_admin()
    OR public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
    OR public.app_has_permission(a, 'ai', 'view_audit')
    OR public.app_has_permission(a, 'ai', 'approve');
END $$;

-- One proposal of the caller (the edit door reads it before revalidating).
CREATE OR REPLACE FUNCTION public.ai_action_get(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id;
  IF NOT FOUND OR r.action_capability IS NULL OR r.user_id <> a THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Proposal does not exist or is not yours.'));
  END IF;
  RETURN public.ai_action_row_json(r);
END $$;

-- Edit before execute: pending only (proposed + suggest_only/confirm_to_run
-- + inside TTL), own proposal, ETag/version honoured. The original payload
-- is immutable; the edited After lands in edited_payload, the executor runs
-- coalesce(edited_payload, payload), and the audit row keeps both sides.
CREATE OR REPLACE FUNCTION public.ai_action_edit(p_id uuid, p_payload jsonb, p_version int)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); r public.ai_write_requests%ROWTYPE; before jsonb;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.ai_write_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.action_capability IS NULL OR r.user_id <> a THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Proposal does not exist or is not yours.'));
  END IF;
  IF r.status <> 'proposed'
     OR coalesce(r.execution_mode, 'suggest_only') NOT IN ('suggest_only', 'confirm_to_run') THEN
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Only a pending proposal can be edited.'));
  END IF;
  IF r.expires_at IS NOT NULL AND r.expires_at <= now() THEN
    UPDATE public.ai_write_requests SET status = 'expired', finished_at = now(),
      version = version + 1 WHERE id = p_id RETURNING * INTO r;
    PERFORM public.log_audit_write('ai_action_expired', 'ai_action', r.id::text, NULL,
      jsonb_build_object('capability', r.action_capability), 'Proposal TTL expired');
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal has expired (TTL).'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'Proposal changed since it was read (ETag).'));
  END IF;
  IF NOT public.app_has_permission(a, 'ai', 'create') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'AI governed actions need the ai.write right.'));
  END IF;
  PERFORM public.ai_action_require_project(r.project_id);
  before := coalesce(r.edited_payload, r.payload);
  UPDATE public.ai_write_requests
     SET edited_payload = p_payload, edited_at = now(), edited_by = a,
         version = version + 1
   WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write('ai_action_edited', 'ai_action', r.id::text, before,
    p_payload, 'Proposal edited before execute; original payload immutable');
  RETURN public.ai_action_row_json(r);
END $$;

-- AI Actions Log (admin/reviewer only, 403 otherwise): every governed
-- proposal with acting user, approver, mode, capability, project,
-- before/after, status, undo status and error.
CREATE OR REPLACE FUNCTION public.ai_action_log(p_project uuid DEFAULT NULL, p_limit int DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.ai_action_can_view_log() THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'The AI Actions Log is for admins and reviewers only.'));
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.ai_action_row_json(q) ORDER BY q.created_at DESC)
    FROM (SELECT * FROM public.ai_write_requests
           WHERE action_capability IS NOT NULL
             AND (p_project IS NULL OR project_id = p_project)
           ORDER BY created_at DESC
           LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) q), '[]'::jsonb));
END $$;

-- Governance settings state for GET /ai/actions/settings: stored values,
-- aggregate version (newest ai.actions.* global row, epoch seconds like
-- admin_save_setting's per-key version) and can_edit. Saving writes each
-- changed key through admin_save_setting (reason + audit per key, whole
-- request transaction rolls back on any refusal); rollback of a key is
-- admin_delete_setting to the next layer, then the registry default.
CREATE OR REPLACE FUNCTION public.ai_actions_settings_state_json()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'settings', public.ai_actions_settings_json(NULL),
    'version', coalesce((SELECT floor(extract(epoch FROM max(updated_at)))::int
                          FROM public.settings WHERE key LIKE 'ai.actions.%'), 0),
    'can_edit', public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction"),
    'can_view_log', public.ai_action_can_view_log());
END $$;

-- Owner/grants, the 99960 pattern: doors only, app role executes doors.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.ai_actions_setting_value(text,uuid)',
    'public.ai_actions_settings_json(uuid)',
    'public.ai_action_caller_roles()',
    'public.ai_action_require_project(uuid)',
    'public.ai_action_hard_deny_audit(text,uuid,text)',
    'public.ai_action_row_json(public.ai_write_requests)',
    'public.ai_action_propose(text,text,uuid,jsonb,text,text,text,text,boolean,jsonb)',
    'public.ai_action_list(uuid,integer)',
    'public.ai_action_confirm(uuid,integer)',
    'public.ai_action_reject(uuid,text)',
    'public.ai_action_claim(uuid)',
    'public.ai_action_begin(uuid)',
    'public.ai_action_release(uuid,text)',
    'public.ai_action_finish(uuid,boolean,text,jsonb,jsonb)',
    'public.ai_action_undo_claim(uuid,integer)',
    'public.ai_action_undo_finish(uuid,boolean,text)',
    'public.ai_action_can_view_log()',
    'public.ai_action_get(uuid)',
    'public.ai_action_edit(uuid,jsonb,integer)',
    'public.ai_action_log(uuid,integer)',
    'public.ai_actions_settings_state_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('ai_governed_actions_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999992, 'can_execute', false,
          'settings', 'ai.actions.*', 'executor', 'durable-job outbox'),
        'Governed AI actions backend (migration 999992): proposal-only AI, ProposalExecutor as acting user.');
