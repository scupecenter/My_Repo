-- Migration 10441 (C4-2): lock lifecycle and modes — auto-lock on state, warning mode,
-- scheduled locks and default expiry, and expiry of gate locks at the next gate.
-- Additive; no table moves, no data moves, no new permission key, no role, no access widening.
--   1. entity_locks gains mode ('block'|'warn', default 'block'), starts_at, ends_at,
--      expiry_rule (null|'next_gate'), auto_locked, source_transition, gate_project_id, gate_id.
--   2. lock_auto_rules: one enabled rule per (kind, state) with the fixed automatic reason.
--   3. lock_schedules: a scheduled lock is a schedule row, not a lock row — no lock row means
--      no block, so a future-dated schedule never blocks through the 0565 door. The hourly
--      tick (lock_lifecycle_tick) creates the lock row when its start arrives and expires it
--      when its end arrives. A lock with no end needs explicit confirmation at creation, unless
--      a default expiry (locks.records.default_expiry_days) fills the end in.
--   4. lock_settings key 'locks.records.lifecycle' holds warn_mode per kind, default_expiry_days,
--      stale_review_days and gate_lock_expiry (all off/empty by default).
--   5. ent_lock_check_warn: ok|warn|block. Warn never applies to a delete or a critical step:
--      a delete is always a block, and lock_warn_override records every override in the audit.
--   6. lock_expire_gate_locks(project, gate): a gate lock (expiry_rule 'next_gate') expires when
--      the next gate of the same project opens or records its decision.
-- System actor: the tick runs with no signed-in actor, and log_audit_write refuses a NULL actor,
-- so automatic activation/expiry is recorded in system_log (log_system_write) plus an in-app
-- notice to the System Admins (kind followed_change, deduped by title for 7 days), and the
-- unlock_reason text on the row itself names the automatic cause. The nil UUID
-- 00000000-0000-0000-0000-000000000000 marks the system actor on the unlocked_by column
-- (entity_locks carries no foreign key there). No follower-resolution function exists on main,
-- so the tick notifies System Admins; L4-1's follower fan-out (m-10) is the seam.
-- Data reset: lock_auto_rules and lock_schedules are KEEP (config + live lock data, like entity_locks).

-- 1. The lifecycle columns on the lock row.
ALTER TABLE public.entity_locks ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'block'
  CHECK (mode IN ('block', 'warn'));
ALTER TABLE public.entity_locks ADD COLUMN IF NOT EXISTS starts_at timestamptz;
ALTER TABLE public.entity_locks ADD COLUMN IF NOT EXISTS ends_at timestamptz;
ALTER TABLE public.entity_locks ADD COLUMN IF NOT EXISTS expiry_rule text
  CHECK (expiry_rule IS NULL OR expiry_rule = 'next_gate');
ALTER TABLE public.entity_locks ADD COLUMN IF NOT EXISTS auto_locked boolean NOT NULL DEFAULT false;
ALTER TABLE public.entity_locks ADD COLUMN IF NOT EXISTS source_transition text;
ALTER TABLE public.entity_locks ADD COLUMN IF NOT EXISTS gate_project_id uuid;
ALTER TABLE public.entity_locks ADD COLUMN IF NOT EXISTS gate_id uuid;
CREATE INDEX IF NOT EXISTS entity_locks_ends_idx ON public.entity_locks (ends_at) WHERE unlocked_at IS NULL;

-- 2. The auto-lock rules (kind x state), and the settings store (shared with C4-1's shape).
CREATE TABLE IF NOT EXISTS lock_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL DEFAULT '{}'::jsonb,
  version    integer NOT NULL DEFAULT 0,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.lock_settings (key, value) VALUES ('locks.records.lifecycle',
  '{"warn_mode": {}, "default_expiry_days": null, "stale_review_days": 90, "gate_lock_expiry": false}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS lock_auto_rules (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       text NOT NULL CHECK (kind IN ('wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'register_record',
    'site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk')),
  state      text NOT NULL CHECK (char_length(btrim(state)) BETWEEN 1 AND 64),
  reason     text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  enabled    boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lock_auto_rules_kind_state_key UNIQUE (kind, state)
);

CREATE TABLE IF NOT EXISTS lock_schedules (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind         text NOT NULL CHECK (kind IN ('wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'register_record',
    'site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk')),
  target_id    uuid NOT NULL,
  reason       text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz,
  expiry_rule  text CHECK (expiry_rule IS NULL OR expiry_rule = 'next_gate'),
  gate_project_id uuid,
  gate_id      uuid,
  mode         text NOT NULL DEFAULT 'block' CHECK (mode IN ('block', 'warn')),
  status       text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'active', 'expired', 'cancelled')),
  lock_id      uuid,
  created_by   uuid NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lock_schedules_due_idx ON public.lock_schedules (starts_at) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS lock_schedules_target_idx ON public.lock_schedules (kind, target_id);

-- 3. Settings read/write (dedicated DB functions with reason + If-Match + audit, as in C4-1).
CREATE OR REPLACE FUNCTION lock_lifecycle_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'auto_lock_on', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', kind, 'state', state, 'reason', reason, 'enabled', enabled) ORDER BY kind, state)
      FROM public.lock_auto_rules), '[]'::jsonb),
    'warn_mode', coalesce((SELECT value -> 'warn_mode' FROM public.lock_settings WHERE key = 'locks.records.lifecycle'), '{}'::jsonb),
    'default_expiry_days', (SELECT value -> 'default_expiry_days' FROM public.lock_settings WHERE key = 'locks.records.lifecycle'),
    'stale_review_days', coalesce((SELECT (value ->> 'stale_review_days')::integer FROM public.lock_settings WHERE key = 'locks.records.lifecycle'), 90),
    'gate_lock_expiry', coalesce((SELECT (value ->> 'gate_lock_expiry')::boolean FROM public.lock_settings WHERE key = 'locks.records.lifecycle'), false),
    'version', coalesce((SELECT version FROM public.lock_settings WHERE key = 'locks.records.lifecycle'), 0))
$$;

CREATE OR REPLACE FUNCTION admin_set_lock_lifecycle_settings(p_settings jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); old jsonb; ver integer; cur jsonb;
  rule jsonb; kinds text[] := ARRAY['wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'register_record',
    'site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk'];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/settings', 'required', 'The lifecycle settings are required.')));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF p_settings ? 'auto_lock_on' AND jsonb_typeof(p_settings -> 'auto_lock_on') <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/auto_lock_on', 'invalid_type', 'Auto-lock rules must be a list.')));
  END IF;
  FOR rule IN SELECT * FROM jsonb_array_elements(coalesce(p_settings -> 'auto_lock_on', '[]'::jsonb)) LOOP
    IF jsonb_typeof(rule) <> 'object' OR NOT (rule ? 'kind' AND rule ? 'state' AND rule ? 'reason')
      OR NOT (rule ->> 'kind' = ANY(kinds)) OR coalesce(btrim(rule ->> 'state'), '') = ''
      OR char_length(btrim(rule ->> 'reason')) < 3 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/auto_lock_on', 'invalid', 'Each auto-lock rule needs a known kind, a state and a reason of 3+ characters.')));
    END IF;
    IF rule ? 'enabled' AND jsonb_typeof(rule -> 'enabled') <> 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/auto_lock_on', 'invalid_type', 'Each rule switch must be true or false.')));
    END IF;
  END LOOP;
  IF p_settings ? 'warn_mode' THEN
    IF jsonb_typeof(p_settings -> 'warn_mode') <> 'object'
      OR EXISTS (SELECT 1 FROM jsonb_each(p_settings -> 'warn_mode') e WHERE NOT (e.key = ANY(kinds)) OR e.value <> '"block"'::jsonb AND e.value <> '"warn"'::jsonb) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/warn_mode', 'invalid', 'Warn mode is block or warn, per known kind.')));
    END IF;
  END IF;
  IF p_settings ? 'default_expiry_days' AND p_settings -> 'default_expiry_days' <> 'null'::jsonb
    AND (jsonb_typeof(p_settings -> 'default_expiry_days') <> 'number' OR (p_settings ->> 'default_expiry_days')::numeric < 0
      OR (p_settings ->> 'default_expiry_days')::numeric > 3650) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default_expiry_days', 'invalid', 'Default expiry is empty or 0 to 3650 days.')));
  END IF;
  IF p_settings ? 'stale_review_days' AND (jsonb_typeof(p_settings -> 'stale_review_days') <> 'number'
    OR (p_settings ->> 'stale_review_days')::numeric < 1 OR (p_settings ->> 'stale_review_days')::numeric > 3650) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/stale_review_days', 'invalid', 'Stale review is 1 to 3650 days.')));
  END IF;
  IF p_settings ? 'gate_lock_expiry' AND jsonb_typeof(p_settings -> 'gate_lock_expiry') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/gate_lock_expiry', 'invalid_type', 'Gate lock expiry must be true or false.')));
  END IF;
  SELECT value, version INTO old, ver FROM public.lock_settings WHERE key = 'locks.records.lifecycle' FOR UPDATE;
  cur := jsonb_build_object(
    'warn_mode', coalesce(p_settings -> 'warn_mode', coalesce(old -> 'warn_mode', '{}'::jsonb)),
    'default_expiry_days', CASE WHEN p_settings ? 'default_expiry_days' THEN p_settings -> 'default_expiry_days' ELSE coalesce(old -> 'default_expiry_days', 'null'::jsonb) END,
    'stale_review_days', coalesce(p_settings ->> 'stale_review_days', coalesce(old ->> 'stale_review_days', '90'))::integer,
    'gate_lock_expiry', coalesce((p_settings ->> 'gate_lock_expiry')::boolean, coalesce((old ->> 'gate_lock_expiry')::boolean, false)));
  IF NOT FOUND THEN
    INSERT INTO public.lock_settings (key, value, version) VALUES ('locks.records.lifecycle', cur, 1) RETURNING value, version INTO cur, ver;
  ELSE
    IF p_version IS NOT NULL AND p_version <> ver THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The settings changed since you read them.'));
    END IF;
    UPDATE public.lock_settings SET value = cur, version = ver + 1, updated_by = actor, updated_at = now()
      WHERE key = 'locks.records.lifecycle' RETURNING value, version INTO cur, ver;
  END IF;
  -- The rules sync only when the payload carries them; a warn-mode-only save keeps the rules.
  IF p_settings ? 'auto_lock_on' THEN
    DELETE FROM public.lock_auto_rules
      WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_settings -> 'auto_lock_on') r
        WHERE r ->> 'kind' = lock_auto_rules.kind AND r ->> 'state' = lock_auto_rules.state);
    FOR rule IN SELECT * FROM jsonb_array_elements(p_settings -> 'auto_lock_on') LOOP
      INSERT INTO public.lock_auto_rules (kind, state, reason, enabled, created_by)
      VALUES (rule ->> 'kind', rule ->> 'state', rule ->> 'reason', coalesce((rule ->> 'enabled')::boolean, true), actor)
      ON CONFLICT (kind, state) DO UPDATE SET reason = EXCLUDED.reason, enabled = EXCLUDED.enabled;
    END LOOP;
  END IF;
  PERFORM public.log_audit_write('lock_lifecycle_settings_update', 'settings', 'locks.records.lifecycle',
    jsonb_build_object('lifecycle', coalesce(old, '{}'::jsonb)), jsonb_build_object('lifecycle', cur), btrim(p_reason));
  RETURN public.lock_lifecycle_settings_json();
END $$;

-- 4. The auto-lock hook: called by a workflow-transition writer with the acting user as the
-- signed-in actor. A transition must never fail because of a lock rule, so every refusal
-- returns a skipped outcome instead of raising; only a created lock raises the audit.
CREATE OR REPLACE FUNCTION lock_apply_auto_on_transition(p_kind text, p_id uuid, p_state text, p_transition text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); rule record; lockid uuid;
BEGIN
  IF actor IS NULL THEN RETURN jsonb_build_object('applied', false, 'reason', 'no_actor'); END IF;
  SELECT * INTO rule FROM public.lock_auto_rules r WHERE r.kind = p_kind AND r.state = p_state AND r.enabled;
  IF NOT FOUND THEN RETURN jsonb_build_object('applied', false, 'reason', 'no_rule'); END IF;
  IF EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL) THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'already_locked');
  END IF;
  BEGIN
    PERFORM public.ent_lock_set(p_kind, p_id, true, rule.reason);
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'door_refused', 'skipped', true);
  END;
  UPDATE public.entity_locks SET auto_locked = true, source_transition = p_transition
    WHERE target_kind = p_kind AND target_id = p_id AND unlocked_at IS NULL
    RETURNING id INTO lockid;
  PERFORM public.log_audit_write('record_lock_auto', p_kind, p_id::text,
    jsonb_build_object('locked', false), jsonb_build_object('locked', true, 'auto', true, 'transition', p_transition, 'lock_id', lockid::text), rule.reason);
  PERFORM public.notify_emit(ARRAY(SELECT public.notify_admin_ids()), 'followed_change',
    'A record was locked automatically on ' || p_state,
    'Kind ' || p_kind || ', transition ' || coalesce(p_transition, p_state) || '. Reason: ' || rule.reason,
    NULL, NULL, NULL, 'locks', 'title_window', interval '7 days');
  RETURN jsonb_build_object('applied', true, 'lock_id', lockid::text, 'transition', p_transition);
END $$;

-- 5. The warn check + the recorded override. A delete is always a block; warn never covers it.
CREATE OR REPLACE FUNCTION ent_lock_check_warn(p_kind text, p_id uuid, p_fields jsonb, p_is_delete boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL
      AND (l.starts_at IS NULL OR l.starts_at <= now()) AND (l.ends_at IS NULL OR l.ends_at > now()))
      THEN jsonb_build_object('decision', 'ok', 'mode', 'block')
    WHEN p_is_delete THEN jsonb_build_object('decision', 'block', 'mode', 'block', 'reason', 'delete_never_warns')
    WHEN coalesce((SELECT value -> 'warn_mode' ->> p_kind FROM public.lock_settings WHERE key = 'locks.records.lifecycle'), 'block') = 'warn'
      THEN jsonb_build_object('decision', 'warn', 'mode', 'warn')
    ELSE jsonb_build_object('decision', 'block', 'mode', 'block') END
$$;

CREATE OR REPLACE FUNCTION lock_warn_override(p_kind text, p_id uuid, p_fields jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); chk jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  chk := public.ent_lock_check_warn(p_kind, p_id, p_fields, false);
  IF chk ->> 'decision' <> 'warn' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/decision', 'invalid', 'This record is not in warn mode.')));
  END IF;
  PERFORM public.log_audit_write('lock_warn_override', p_kind, p_id::text,
    jsonb_build_object('decision', 'warn', 'fields', coalesce(p_fields, 'null'::jsonb)),
    jsonb_build_object('decision', 'ok', 'overridden', true, 'fields', coalesce(p_fields, 'null'::jsonb)), btrim(p_reason));
  RETURN jsonb_build_object('decision', 'ok', 'overridden', true);
END $$;

-- 6. A scheduled lock: a schedule row. The tick activates it; nothing blocks before its start.
CREATE OR REPLACE FUNCTION lock_set_scheduled(p_kind text, p_id uuid, p_locked boolean, p_reason text,
  p_starts_at timestamptz, p_ends_at timestamptz, p_expiry_rule text, p_gate_project_id uuid, p_gate_id uuid,
  p_mode text, p_confirm_no_expiry boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); days integer; sid uuid;
  kinds text[] := ARRAY['wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'register_record',
    'site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk'];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (p_kind = ANY(kinds)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'Unknown lock target.')));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF NOT p_locked THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/locked', 'invalid', 'A schedule always locks; unlock the open lock instead.')));
  END IF;
  IF p_starts_at IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/starts_at', 'required', 'A scheduled lock needs a start.')));
  END IF;
  IF p_ends_at IS NOT NULL AND p_ends_at <= p_starts_at THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/ends_at', 'invalid', 'The end must be after the start.')));
  END IF;
  IF p_expiry_rule IS NOT NULL AND p_expiry_rule <> 'next_gate' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/expiry_rule', 'invalid', 'The expiry rule is next_gate or empty.')));
  END IF;
  IF p_expiry_rule = 'next_gate' AND p_gate_project_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/gate_project_id', 'required', 'A gate lock needs its project.')));
  END IF;
  IF p_mode IS NOT NULL AND p_mode NOT IN ('block', 'warn') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/mode', 'invalid', 'The mode is block or warn.')));
  END IF;
  -- The scheduler needs the same right as locking the target (fail-closed: the five kinds
  -- refuse here until L4-1 extends the door, like ent_lock_set itself).
  PERFORM public.ent_lock_require(p_kind, p_id);
  days := (SELECT (value ->> 'default_expiry_days')::integer FROM public.lock_settings WHERE key = 'locks.records.lifecycle');
  IF p_ends_at IS NULL AND p_expiry_rule IS NULL THEN
    IF days IS NOT NULL THEN
      p_ends_at := p_starts_at + make_interval(days => days);
    ELSIF NOT coalesce(p_confirm_no_expiry, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/ends_at', 'confirmation_required', 'A lock with no end needs explicit confirmation.')));
    END IF;
  END IF;
  INSERT INTO public.lock_schedules (kind, target_id, reason, starts_at, ends_at, expiry_rule, gate_project_id, gate_id, mode, created_by)
  VALUES (p_kind, p_id, btrim(p_reason), p_starts_at, p_ends_at, p_expiry_rule, p_gate_project_id, p_gate_id, coalesce(p_mode, 'block'), actor)
  RETURNING id INTO sid;
  RETURN jsonb_build_object('schedule_id', sid::text, 'kind', p_kind, 'id', p_id::text,
    'starts_at', p_starts_at::text, 'ends_at', p_ends_at::text, 'status', 'scheduled');
END $$;

-- 7. The hourly lifecycle tick: activate due schedules, expire due locks. Idempotent.
CREATE OR REPLACE FUNCTION lock_lifecycle_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sys uuid := '00000000-0000-0000-0000-000000000000'; activated integer := 0; expired integer := 0;
  s record; lockid uuid;
BEGIN
  FOR s IN SELECT * FROM public.lock_schedules WHERE status = 'scheduled' AND starts_at <= now() ORDER BY starts_at LOOP
    IF EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind = s.kind AND l.target_id = s.target_id AND l.unlocked_at IS NULL) THEN
      UPDATE public.lock_schedules SET status = 'cancelled' WHERE id = s.id;
      CONTINUE;
    END IF;
    INSERT INTO public.entity_locks (target_kind, target_id, reason, locked_by, starts_at, ends_at, expiry_rule, gate_project_id, gate_id, mode, source_transition)
    VALUES (s.kind, s.target_id, s.reason, s.created_by, s.starts_at, s.ends_at, s.expiry_rule, s.gate_project_id, s.gate_id, s.mode, 'schedule')
    RETURNING id INTO lockid;
    UPDATE public.lock_schedules SET status = 'active', lock_id = lockid WHERE id = s.id;
    PERFORM public.log_system_write('info', 'lock_lifecycle_tick', 'A scheduled lock became active',
      jsonb_build_object('kind', s.kind, 'id', s.target_id::text, 'lock_id', lockid::text), NULL, NULL);
    activated := activated + 1;
  END LOOP;
  FOR s IN UPDATE public.entity_locks SET unlocked_by = sys, unlocked_at = now(),
      unlock_reason = 'Expired automatically by the lock lifecycle tick'
    WHERE unlocked_at IS NULL AND ends_at IS NOT NULL AND ends_at <= now()
    RETURNING id, target_kind, target_id LOOP
    expired := expired + 1;
    PERFORM public.log_system_write('info', 'lock_lifecycle_tick', 'A lock expired automatically',
      jsonb_build_object('kind', s.target_kind, 'id', s.target_id::text, 'lock_id', s.id::text), NULL, NULL);
  END LOOP;
  IF expired > 0 THEN
    PERFORM public.notify_emit(ARRAY(SELECT public.notify_admin_ids()), 'followed_change',
      expired || ' lock(s) expired automatically',
      expired || ' lock(s) reached their end and were unlocked by the lock lifecycle tick.',
      NULL, NULL, NULL, 'locks', 'title_window', interval '7 days');
  END IF;
  RETURN jsonb_build_object('activated', activated, 'expired', expired);
END $$;

-- 8. Gate expiry: a gate lock expires when the next gate of the same project opens or decides.
CREATE OR REPLACE FUNCTION lock_expire_gate_locks(p_project uuid, p_gate uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sys uuid := '00000000-0000-0000-0000-000000000000'; n integer := 0; l record;
BEGIN
  IF (SELECT coalesce((value ->> 'gate_lock_expiry')::boolean, false) FROM public.lock_settings WHERE key = 'locks.records.lifecycle') IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('expired', 0, 'reason', 'gate_lock_expiry_off');
  END IF;
  FOR l IN SELECT id, target_kind, target_id FROM public.entity_locks
    WHERE unlocked_at IS NULL AND expiry_rule = 'next_gate' AND gate_project_id = p_project
      AND (gate_id IS NULL OR gate_id <> p_gate) LOOP
    UPDATE public.entity_locks SET unlocked_by = sys, unlocked_at = now(),
      unlock_reason = 'Expired at the next gate'
    WHERE id = l.id;
    PERFORM public.log_system_write('info', 'lock_expire_gate_locks', 'A gate lock expired at the next gate',
      jsonb_build_object('kind', l.target_kind, 'id', l.target_id::text, 'project', p_project::text, 'gate', p_gate::text), NULL, NULL);
    n := n + 1;
  END LOOP;
  IF n > 0 THEN
    PERFORM public.notify_emit(ARRAY(SELECT public.notify_admin_ids()), 'followed_change',
      n || ' gate lock(s) expired at the next gate',
      n || ' gate lock(s) expired when the next gate opened or decided.',
      NULL, NULL, NULL, 'locks', 'title_window', interval '7 days');
  END IF;
  RETURN jsonb_build_object('expired', n);
END $$;

DO $$
BEGIN
  ALTER TABLE lock_auto_rules OWNER TO pmis_definer;
  ALTER TABLE lock_schedules OWNER TO pmis_definer;
  ALTER TABLE lock_settings OWNER TO pmis_definer;
  ALTER FUNCTION lock_lifecycle_settings_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_lock_lifecycle_settings(jsonb, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION lock_apply_auto_on_transition(text, uuid, text, text) OWNER TO pmis_definer;
  ALTER FUNCTION ent_lock_check_warn(text, uuid, jsonb, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION lock_warn_override(text, uuid, jsonb, text) OWNER TO pmis_definer;
  ALTER FUNCTION lock_set_scheduled(text, uuid, boolean, text, timestamptz, timestamptz, text, uuid, uuid, text, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION lock_lifecycle_tick() OWNER TO pmis_definer;
  ALTER FUNCTION lock_expire_gate_locks(uuid, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION lock_lifecycle_settings_json(), admin_set_lock_lifecycle_settings(jsonb, text, integer),
    lock_apply_auto_on_transition(text, uuid, text, text), ent_lock_check_warn(text, uuid, jsonb, boolean),
    lock_warn_override(text, uuid, jsonb, text),
    lock_set_scheduled(text, uuid, boolean, text, timestamptz, timestamptz, text, uuid, uuid, text, boolean),
    lock_lifecycle_tick(), lock_expire_gate_locks(uuid, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION lock_lifecycle_settings_json(), admin_set_lock_lifecycle_settings(jsonb, text, integer),
    lock_apply_auto_on_transition(text, uuid, text, text), ent_lock_check_warn(text, uuid, jsonb, boolean),
    lock_warn_override(text, uuid, jsonb, text),
    lock_set_scheduled(text, uuid, boolean, text, timestamptz, timestamptz, text, uuid, uuid, text, boolean),
    lock_lifecycle_tick(), lock_expire_gate_locks(uuid, uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON lock_auto_rules, lock_schedules, lock_settings TO pmis_app;
    GRANT EXECUTE ON FUNCTION lock_lifecycle_settings_json(), admin_set_lock_lifecycle_settings(jsonb, text, integer),
      lock_apply_auto_on_transition(text, uuid, text, text), ent_lock_check_warn(text, uuid, jsonb, boolean),
      lock_warn_override(text, uuid, jsonb, text),
      lock_set_scheduled(text, uuid, boolean, text, timestamptz, timestamptz, text, uuid, uuid, text, boolean),
      lock_lifecycle_tick(), lock_expire_gate_locks(uuid, uuid) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): KEEP, like entity_locks (0345 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''lock_auto_rules''' IN def) = 0 THEN
    IF position('''user_sessions''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''user_sessions''', '''user_sessions'', ''lock_auto_rules'', ''lock_schedules'', ''lock_settings''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.lock_auto_rules, public.lock_schedules, public.lock_settings TO pmis_reset_owner;
