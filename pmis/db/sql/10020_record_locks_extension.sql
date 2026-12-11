-- Migration 10020 (L4-1, v2 wave 0): record locks — extend the entity_locks store (decision 20), the trigger guard and the settings.
-- Contract 0.15.10020. Additive. Mirror: db/sql/10020_record_locks_extension.sql (kept identical).
--
-- What this builds (items #1507, #1509; must-haves m-1, m-3, m-4, m-6, m-7, m-14, m-15, P4-1):
--   1. entity_locks grows the five record kinds (site, company, task, snag, document) and the six PMO kinds
--      (project, baseline, gate, benefit, contract, risk). No second lock table: the FR-6 spec and decision 20
--      say extend entity_locks, so every lock enters locks_open (4814 reads entity_locks generically, so no
--      view change is needed) and lock_set() dispatches the new kinds to ent_lock_set below. The mirror kind
--      register_record (4819) is untouched and stays unwritable through ent_lock_set.
--   2. expires_at on entity_locks: a lock may end by itself. Expired rows count as unlocked everywhere
--      (checks, lists, the open-lock unique index is kept honest by closing expired rows on the next lock
--      and by record_lock_sweep_expired()); stale locks are flagged in ent_lock_list, never silently dropped.
--   3. The locks.records setting (guarded key, off by default): enabled, excluded_kinds, default_expiry_days,
--      stale_review_days, notify_followers (ON by default, decision 24; the emission itself is L4-3),
--      who_may_lock (scope_admin or sysadmin_only). Changed only through admin_save_record_locks
--      (System Admin, reason, step-up, If-Match, audit).
--   4. Who may lock (m-3, decision 21): the administer right of the target's scope — administer on the Sites
--      module in the target's region for site/task/snag/document (wf_actor_regions, the 0565 pattern),
--      administer on the Contractors module in every region for company (a company has no region), and
--      System Admin only for the six PMO kinds until their objects land (their tables and regions do not
--      exist on main yet, so no scope can be resolved; the scope-admin mapping activates with them).
--      Only a System Admin unlocks a lock placed by someone else. System Admins stay exempt from the guard.
--   5. The full freeze (m-6, decision 25): record_lock_guard() is a BEFORE trigger on the five tables —
--      no UPDATE or DELETE on a locked row, no sub-record creation under a locked site or task — and on the
--      side tables that write to a locked record: comments on a locked task or site, files of a locked
--      document slot, photos of a locked snag, and new follows of a locked site. Reads are always allowed;
--      the only writable action on a locked record is unlock. Rejected writes answer 403 register_locked
--      with who locked it, when and why; the refusal is audited (m-9's rejected-write audit).
--   6. The user kind is excluded by decision (m-15): sign-in writes the person row, so locking a user
--      would break sign-in. ent_lock_require refuses kind 'user' explicitly.
-- Data reset: entity_locks is KEEP (0565). Nothing is deleted anywhere in this migration.

-- 1. The kinds. The CHECK is dropped and re-added with the full list; the open-lock unique index is unchanged.
ALTER TABLE entity_locks DROP CONSTRAINT IF EXISTS entity_locks_target_kind_check;
ALTER TABLE entity_locks ADD CONSTRAINT entity_locks_target_kind_check CHECK (target_kind IN (
  'wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'register_record',
  'site', 'company', 'task', 'snag', 'document',
  'project', 'baseline', 'gate', 'benefit', 'contract', 'risk'));

ALTER TABLE entity_locks ADD COLUMN IF NOT EXISTS expires_at timestamptz;
CREATE INDEX IF NOT EXISTS entity_locks_expires_idx ON entity_locks (expires_at)
  WHERE unlocked_at IS NULL AND expires_at IS NOT NULL;

-- 2. The locks.records setting (guarded key, off by default).
INSERT INTO settings (key, value, description, updated_at)
VALUES ('locks.records',
  '{"version": 0, "enabled": false, "excluded_kinds": [], "default_expiry_days": null, "stale_review_days": 90, "notify_followers": true, "who_may_lock": "scope_admin"}'::jsonb,
  'Record locks (10020): the master switch for locks on sites, companies, tasks, snags, documents and PMO objects. Off by default; while off no write is ever refused whatever locks exist. Changed only through admin_save_record_locks.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_record_locks ON settings;
DROP TRIGGER IF EXISTS b_settings_record_locks_update ON settings;
DROP TRIGGER IF EXISTS b_settings_record_locks_delete ON settings;
CREATE TRIGGER b_settings_record_locks BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'locks.records') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_record_locks_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'locks.records' OR NEW.key = 'locks.records') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_record_locks_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'locks.records') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION locks_records_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((value ->> 'enabled')::boolean, false) FROM public.settings WHERE key = 'locks.records'
$$;

CREATE OR REPLACE FUNCTION locks_records_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.settings WHERE settings.key = 'locks.records';
  RETURN jsonb_build_object(
    'enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'excluded_kinds', coalesce(s.value -> 'excluded_kinds', '[]'::jsonb),
    'default_expiry_days', s.value -> 'default_expiry_days',
    'stale_review_days', coalesce((s.value ->> 'stale_review_days')::int, 90),
    'notify_followers', coalesce((s.value ->> 'notify_followers')::boolean, true),
    'who_may_lock', coalesce(s.value ->> 'who_may_lock', 'scope_admin'),
    'version', coalesce((s.value ->> 'version')::int, 0),
    'updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

-- Save the record-lock settings (System Admin, reason, step-up, If-Match, audit). Partial: a field left out keeps its value.
CREATE OR REPLACE FUNCTION admin_save_record_locks(p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v int; cur jsonb; errs jsonb := '[]'::jsonb; k text;
  new_enabled boolean; new_excluded jsonb; new_expiry int; new_stale int; new_notify boolean; new_who text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'record locks settings: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'locks.records' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'locks.records';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'The settings must be an object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_value) LOOP
    IF k NOT IN ('enabled', 'excluded_kinds', 'default_expiry_days', 'stale_review_days', 'notify_followers', 'who_may_lock') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'This key cannot be set.');
    END IF;
  END LOOP;
  IF p_value ? 'enabled' AND jsonb_typeof(p_value -> 'enabled') <> 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'invalid', 'true or false.'); END IF;
  IF p_value ? 'excluded_kinds' AND (jsonb_typeof(p_value -> 'excluded_kinds') <> 'array' OR jsonb_array_length(p_value -> 'excluded_kinds') > 20
      OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_value -> 'excluded_kinds') e
                 WHERE e NOT IN ('site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk'))) THEN
    errs := errs || public.reg_err_item('/excluded_kinds', 'invalid', 'Up to 20 of the eleven record and PMO kinds.');
  END IF;
  IF p_value ? 'default_expiry_days' AND jsonb_typeof(p_value -> 'default_expiry_days') NOT IN ('null', 'number') THEN
    errs := errs || public.reg_err_item('/default_expiry_days', 'invalid', 'A number of days, or null for no expiry.');
  END IF;
  IF p_value ? 'notify_followers' AND jsonb_typeof(p_value -> 'notify_followers') <> 'boolean' THEN errs := errs || public.reg_err_item('/notify_followers', 'invalid', 'true or false.'); END IF;
  IF p_value ? 'stale_review_days' AND jsonb_typeof(p_value -> 'stale_review_days') <> 'number' THEN errs := errs || public.reg_err_item('/stale_review_days', 'invalid', 'A number of days.'); END IF;
  IF p_value ? 'who_may_lock' AND jsonb_typeof(p_value -> 'who_may_lock') <> 'string' THEN errs := errs || public.reg_err_item('/who_may_lock', 'invalid', 'scope_admin or sysadmin_only.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  new_enabled := CASE WHEN p_value ? 'enabled' THEN (p_value ->> 'enabled')::boolean ELSE coalesce((cur ->> 'enabled')::boolean, false) END;
  new_excluded := CASE WHEN p_value ? 'excluded_kinds' THEN p_value -> 'excluded_kinds' ELSE coalesce(cur -> 'excluded_kinds', '[]'::jsonb) END;
  new_expiry := CASE WHEN p_value ? 'default_expiry_days' THEN (p_value ->> 'default_expiry_days')::int ELSE (cur ->> 'default_expiry_days')::int END;
  new_stale := CASE WHEN p_value ? 'stale_review_days' THEN (p_value ->> 'stale_review_days')::int ELSE coalesce((cur ->> 'stale_review_days')::int, 90) END;
  new_notify := CASE WHEN p_value ? 'notify_followers' THEN (p_value ->> 'notify_followers')::boolean ELSE coalesce((cur ->> 'notify_followers')::boolean, true) END;
  new_who := CASE WHEN p_value ? 'who_may_lock' THEN p_value ->> 'who_may_lock' ELSE coalesce(cur ->> 'who_may_lock', 'scope_admin') END;
  IF (SELECT count(*) FROM (SELECT DISTINCT e FROM jsonb_array_elements_text(new_excluded) e) d) <> jsonb_array_length(new_excluded) THEN
    errs := errs || public.reg_err_item('/excluded_kinds', 'invalid', 'No kind twice.');
  END IF;
  IF new_expiry IS NOT NULL AND (new_expiry < 1 OR new_expiry > 3650) THEN errs := errs || public.reg_err_item('/default_expiry_days', 'invalid', '1 to 3650 days.'); END IF;
  IF new_stale < 1 OR new_stale > 3650 THEN errs := errs || public.reg_err_item('/stale_review_days', 'invalid', '1 to 3650 days.'); END IF;
  IF new_who NOT IN ('scope_admin', 'sysadmin_only') THEN errs := errs || public.reg_err_item('/who_may_lock', 'invalid', 'scope_admin or sysadmin_only.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'enabled', new_enabled, 'excluded_kinds', new_excluded,
      'default_expiry_days', new_expiry, 'stale_review_days', new_stale, 'notify_followers', new_notify, 'who_may_lock', new_who),
    updated_by = public.app_actor(), updated_at = now() WHERE key = 'locks.records';
  PERFORM public.log_audit_write('record_locks_settings_update', 'setting', 'locks.records', cur,
    (SELECT value FROM public.settings WHERE key = 'locks.records'), btrim(p_reason));
  RETURN public.locks_records_json();
END $$;

-- 3. The scope-admin right: administer on a module in a region. NULL means every region (wf_actor_regions contract).
CREATE OR REPLACE FUNCTION record_lock_scope_ok(p_module text, p_region integer) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[];
BEGIN
  regs := public.wf_actor_regions(p_module, 'administer');
  RETURN regs IS NULL OR p_region = ANY(regs);
END $$;

-- The administer right of the target (0565 ent_lock_require, extended). System Admins pass every branch.
-- 'user' is refused outright (m-15): sign-in writes the person row, so a locked user could not sign in.
CREATE OR REPLACE FUNCTION ent_lock_require(p_kind text, p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); reg int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- who_may_lock = sysadmin_only narrows the record and PMO kinds to System Admins (the Warehouse, Daily Plan
  -- and register doors keep their own rights either way).
  IF p_kind IN ('site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk')
     AND (SELECT coalesce(value ->> 'who_may_lock', 'scope_admin') FROM public.settings WHERE key = 'locks.records') = 'sysadmin_only'
     AND NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Record locks are System Admin only in Settings.'));
  END IF;
  IF p_kind = 'user' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_lockable', 'Users cannot be locked: sign-in writes the person row.')));
  END IF;
  IF p_kind = 'wh_item' THEN
    IF NOT EXISTS (SELECT 1 FROM public.warehouse_items i WHERE i.id = p_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The item does not exist.')); END IF;
    IF public.wf_actor_regions('warehouse_items', 'administer') IS NOT NULL THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'An item lock needs administer on the item master in all regions.'));
    END IF;
  ELSIF p_kind = 'wh_movement' THEN
    SELECT m.region_id INTO reg FROM public.wh_movements m WHERE m.id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The movement does not exist.')); END IF;
    PERFORM public.reg_require_grant('warehouse', reg, 'administer');
  ELSIF p_kind = 'daily_plan' THEN
    SELECT p.region_id INTO reg FROM public.daily_plans p WHERE p.id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The plan does not exist.')); END IF;
    IF NOT public.dp_right(actor, reg, 'administer') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need administer on the Daily Plan in this region.')); END IF;
  ELSIF p_kind = 'daily_plan_row' THEN
    SELECT r.region_id INTO reg FROM public.daily_plan_rows r WHERE r.id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The row does not exist.')); END IF;
    IF NOT public.dp_right(actor, reg, 'administer') THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need administer on the Daily Plan in this region.')); END IF;
  ELSIF p_kind = 'register_record' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'A register record lock is set through its own door, never through the entity lock door (4819 mirror).')));
  ELSIF p_kind = 'site' THEN
    SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist.')); END IF;
    IF NOT public.app_user_is_system_admin(actor) AND NOT public.record_lock_scope_ok('sites', reg) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A site lock needs administer on Sites in this region.'));
    END IF;
  ELSIF p_kind = 'task' THEN
    SELECT t.region_id INTO reg FROM public.task_instances t WHERE t.id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The task does not exist.')); END IF;
    IF NOT public.app_user_is_system_admin(actor) AND NOT public.record_lock_scope_ok('sites', reg) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A task lock needs administer on Sites in this region.'));
    END IF;
  ELSIF p_kind = 'snag' THEN
    SELECT s.region_id INTO reg FROM public.snags s WHERE s.id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The snag does not exist.')); END IF;
    IF NOT public.app_user_is_system_admin(actor) AND NOT public.record_lock_scope_ok('sites', reg) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A snag lock needs administer on Sites in this region.'));
    END IF;
  ELSIF p_kind = 'document' THEN
    SELECT d.region_id INTO reg FROM public.document_slots d WHERE d.id = p_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The document does not exist.')); END IF;
    IF NOT public.app_user_is_system_admin(actor) AND NOT public.record_lock_scope_ok('sites', reg) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A document lock needs administer on Sites in this region.'));
    END IF;
  ELSIF p_kind = 'company' THEN
    IF NOT EXISTS (SELECT 1 FROM public.external_parties e WHERE e.id = p_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The company does not exist.')); END IF;
    IF NOT public.app_user_is_system_admin(actor) AND public.wf_actor_regions('contractors', 'administer') IS NOT NULL THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A company lock needs administer on Contractors in all regions.'));
    END IF;
  ELSIF p_kind IN ('project', 'baseline', 'gate', 'benefit', 'contract', 'risk') THEN
    -- P4-1: the six PMO kinds lock in this store today (they appear in locks_open and lock_set). Their
    -- objects do not exist on main yet, so no row and no region can be resolved; only a System Admin locks
    -- them until the PMO objects land, when the scope-admin mapping activates with the object tables.
    IF NOT public.app_user_is_system_admin(actor) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A PMO object lock needs a System Admin until the PMO objects land.'));
    END IF;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'Unknown lock target.')));
  END IF;
END $$;

-- 4. The lock/unlock door, with expiry (m-4) and the unlock-by-another rule (decision 21).
-- An expired open row counts as unlocked; locking over one closes it as expired first (the partial unique index
-- still sees an open row until it is closed). Unlocking a lock placed by someone else needs a System Admin.
CREATE OR REPLACE FUNCTION ent_lock_set_ex(p_kind text, p_id uuid, p_locked boolean, p_reason text, p_expires_at timestamptz DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); was boolean; lock_row public.entity_locks%ROWTYPE; eff_expires timestamptz;
  default_days int;
BEGIN
  PERFORM public.ent_lock_require(p_kind, p_id);
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF p_locked AND p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/expires_at', 'invalid', 'The expiry must be in the future.')));
  END IF;
  -- the master switch gates new locks (never unlocks): while off, nothing new may be locked.
  IF p_locked AND NOT public.locks_records_enabled() THEN
    PERFORM public.wf_err('feature_off', jsonb_build_object('detail', 'Record locks are off. Switch them on in Settings first.'));
  END IF;
  IF p_locked AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce((SELECT value -> 'excluded_kinds' FROM public.settings WHERE key = 'locks.records'), '[]'::jsonb)) e WHERE e = p_kind) THEN
    PERFORM public.wf_err('feature_off', jsonb_build_object('detail', 'This kind is excluded from record locks in Settings.'));
  END IF;
  -- close expired open rows for this target as expired, so the next lock is never blocked by a dead row
  UPDATE public.entity_locks SET unlocked_by = locked_by, unlocked_at = expires_at, unlock_reason = 'expired'
    WHERE target_kind = p_kind AND target_id = p_id AND unlocked_at IS NULL AND expires_at IS NOT NULL AND expires_at <= now();
  SELECT * INTO lock_row FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL LIMIT 1;
  was := lock_row.id IS NOT NULL;
  IF p_locked AND was THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This record is already locked.')); END IF;
  IF NOT p_locked AND NOT was THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This record is not locked.')); END IF;
  IF NOT p_locked AND lock_row.locked_by <> actor AND NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin unlocks a lock placed by someone else.'));
  END IF;
  IF p_locked THEN
    default_days := (SELECT (value ->> 'default_expiry_days')::int FROM public.settings WHERE key = 'locks.records');
    eff_expires := coalesce(p_expires_at, CASE WHEN default_days IS NOT NULL THEN now() + (default_days || ' days')::interval END);
    INSERT INTO public.entity_locks (target_kind, target_id, reason, locked_by, expires_at) VALUES (p_kind, p_id, btrim(p_reason), actor, eff_expires);
  ELSE
    UPDATE public.entity_locks SET unlocked_by = actor, unlocked_at = now(), unlock_reason = btrim(p_reason) WHERE id = lock_row.id;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_locked THEN 'entity_lock' ELSE 'entity_unlock' END, p_kind, p_id::text,
    jsonb_build_object('locked', was), jsonb_build_object('locked', p_locked), btrim(p_reason));
END $$;

-- The historic door keeps its signature (lock_set and the API call it); the default expiry of the settings applies.
CREATE OR REPLACE FUNCTION ent_lock_set(p_kind text, p_id uuid, p_locked boolean, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.ent_lock_set_ex(p_kind, p_id, p_locked, p_reason, NULL);
END $$;

-- Close every expired open lock (audit one row per lock). Called by the daily jobs; expiry is also enforced
-- lazily everywhere (checks and lists treat an expired lock as unlocked), so a missed run never leaves a dead freeze.
CREATE OR REPLACE FUNCTION record_lock_sweep_expired() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.entity_locks%ROWTYPE; n integer := 0;
BEGIN
  FOR r IN SELECT * FROM public.entity_locks WHERE unlocked_at IS NULL AND expires_at IS NOT NULL AND expires_at <= now() ORDER BY expires_at LOOP
    UPDATE public.entity_locks SET unlocked_by = locked_by, unlocked_at = expires_at, unlock_reason = 'expired' WHERE id = r.id;
    PERFORM public.log_audit_write('entity_lock_expired', r.target_kind, r.target_id::text,
      jsonb_build_object('locked', true), jsonb_build_object('locked', false), 'expired');
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- 5. The full-freeze check (decision 25): one place every writer asks. While the switch is off, or the kind is
-- excluded, or the caller is a System Admin or a system task (no actor), nothing is refused. An expired lock
-- counts as unlocked. A refused write answers 403 register_locked with who locked it, when and why, and the
-- refusal is audited (one audit row per refusal).
CREATE OR REPLACE FUNCTION record_lock_check(p_kind text, p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); l public.entity_locks%ROWTYPE; who text;
BEGIN
  IF p_id IS NULL THEN RETURN; END IF;
  IF actor IS NULL THEN RETURN; END IF;
  IF public.app_user_is_system_admin(actor) THEN RETURN; END IF;
  IF NOT public.locks_records_enabled() THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce((SELECT value -> 'excluded_kinds' FROM public.settings WHERE key = 'locks.records'), '[]'::jsonb)) e WHERE e = p_kind) THEN RETURN; END IF;
  SELECT * INTO l FROM public.entity_locks WHERE target_kind = p_kind AND target_id = p_id AND unlocked_at IS NULL
    AND (expires_at IS NULL OR expires_at > now()) LIMIT 1;
  IF l.id IS NULL THEN RETURN; END IF;
  SELECT display_name INTO who FROM public.users WHERE id = l.locked_by;
  PERFORM public.log_audit_write('entity_lock_refused', p_kind, p_id::text,
    jsonb_build_object('locked', true), jsonb_build_object('locked', true, 'reason', l.reason), 'write refused on a locked record');
  PERFORM public.wf_err('register_locked', jsonb_build_object('detail',
    'This record is locked' || coalesce(' by ' || who, '') || ' since ' || to_char(l.locked_at, 'YYYY-MM-DD HH24:MI') || ': ' || l.reason || '. Only a System Admin can change it, or it must be unlocked first.',
    'locked_by', who, 'locked_at', l.locked_at, 'reason', l.reason));
END $$;

-- The trigger guard: BEFORE UPDATE OR DELETE on the five tables, BEFORE INSERT where a new row would be created
-- under a locked parent. One function, so the rule cannot drift between tables.
CREATE OR REPLACE FUNCTION record_lock_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE kind text;
BEGIN
  kind := CASE TG_TABLE_NAME
    WHEN 'sites' THEN 'site' WHEN 'external_parties' THEN 'company' WHEN 'task_instances' THEN 'task'
    WHEN 'snags' THEN 'snag' WHEN 'document_slots' THEN 'document'
    WHEN 'comments' THEN 'comment' WHEN 'document_files' THEN 'document_file' WHEN 'snag_photos' THEN 'snag_photo'
    WHEN 'watches' THEN 'watch' ELSE TG_TABLE_NAME END;
  IF TG_TABLE_NAME IN ('sites', 'external_parties', 'task_instances', 'snags', 'document_slots') THEN
    IF TG_OP = 'INSERT' THEN
      -- sub-create under a locked parent is part of the freeze (decision 25)
      IF TG_TABLE_NAME = 'task_instances' THEN PERFORM public.record_lock_check('site', NEW.site_id);
      ELSIF TG_TABLE_NAME = 'snags' THEN PERFORM public.record_lock_check('site', NEW.site_id);
      ELSIF TG_TABLE_NAME = 'document_slots' THEN
        PERFORM public.record_lock_check('site', NEW.site_id);
        PERFORM public.record_lock_check('task', NEW.task_id);
      END IF;
      RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
      PERFORM public.record_lock_check(kind, OLD.id);
      RETURN OLD;
    END IF;
    PERFORM public.record_lock_check(kind, NEW.id);
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'comments' THEN
    -- a comment on a locked task or a locked site is a write to the locked record's evidence
    IF TG_OP = 'INSERT' THEN
      PERFORM public.record_lock_check('task', NEW.task_id);
      IF NEW.entity_type = 'site' THEN PERFORM public.record_lock_check('site', NEW.entity_id); END IF;
      RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
      PERFORM public.record_lock_check('task', OLD.task_id);
      IF OLD.entity_type = 'site' THEN PERFORM public.record_lock_check('site', OLD.entity_id); END IF;
      RETURN OLD;
    END IF;
    PERFORM public.record_lock_check('task', NEW.task_id);
    IF NEW.entity_type = 'site' THEN PERFORM public.record_lock_check('site', NEW.entity_id); END IF;
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'document_files' THEN
    -- a file added to, changed on or removed from a locked document slot
    IF TG_OP = 'INSERT' THEN PERFORM public.record_lock_check('document', NEW.slot_id); RETURN NEW; END IF;
    IF TG_OP = 'DELETE' THEN PERFORM public.record_lock_check('document', OLD.slot_id); RETURN OLD; END IF;
    PERFORM public.record_lock_check('document', NEW.slot_id);
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'snag_photos' THEN
    IF TG_OP = 'INSERT' THEN PERFORM public.record_lock_check('snag', NEW.snag_id); RETURN NEW; END IF;
    IF TG_OP = 'DELETE' THEN PERFORM public.record_lock_check('snag', OLD.snag_id); RETURN OLD; END IF;
    PERFORM public.record_lock_check('snag', NEW.snag_id);
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'watches' THEN
    -- following a locked site is a write on the locked record; unfollowing is always allowed
    IF TG_OP = 'INSERT' AND NEW.entity_type = 'site' THEN PERFORM public.record_lock_check('site', NEW.entity_id); END IF;
    RETURN NEW;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

DROP TRIGGER IF EXISTS z_record_lock_guard ON sites;
CREATE TRIGGER z_record_lock_guard BEFORE UPDATE OR DELETE ON sites FOR EACH ROW EXECUTE FUNCTION record_lock_guard();
DROP TRIGGER IF EXISTS z_record_lock_guard ON external_parties;
CREATE TRIGGER z_record_lock_guard BEFORE UPDATE OR DELETE ON external_parties FOR EACH ROW EXECUTE FUNCTION record_lock_guard();
DROP TRIGGER IF EXISTS z_record_lock_guard ON task_instances;
CREATE TRIGGER z_record_lock_guard BEFORE INSERT OR UPDATE OR DELETE ON task_instances FOR EACH ROW EXECUTE FUNCTION record_lock_guard();
DROP TRIGGER IF EXISTS z_record_lock_guard ON snags;
CREATE TRIGGER z_record_lock_guard BEFORE INSERT OR UPDATE OR DELETE ON snags FOR EACH ROW EXECUTE FUNCTION record_lock_guard();
DROP TRIGGER IF EXISTS z_record_lock_guard ON document_slots;
CREATE TRIGGER z_record_lock_guard BEFORE INSERT OR UPDATE OR DELETE ON document_slots FOR EACH ROW EXECUTE FUNCTION record_lock_guard();
DROP TRIGGER IF EXISTS z_record_lock_guard ON comments;
CREATE TRIGGER z_record_lock_guard BEFORE INSERT OR UPDATE OR DELETE ON comments FOR EACH ROW EXECUTE FUNCTION record_lock_guard();
DROP TRIGGER IF EXISTS z_record_lock_guard ON document_files;
CREATE TRIGGER z_record_lock_guard BEFORE INSERT OR UPDATE OR DELETE ON document_files FOR EACH ROW EXECUTE FUNCTION record_lock_guard();
DROP TRIGGER IF EXISTS z_record_lock_guard ON snag_photos;
CREATE TRIGGER z_record_lock_guard BEFORE INSERT OR UPDATE OR DELETE ON snag_photos FOR EACH ROW EXECUTE FUNCTION record_lock_guard();
DROP TRIGGER IF EXISTS z_record_lock_guard ON watches;
CREATE TRIGGER z_record_lock_guard BEFORE INSERT ON watches FOR EACH ROW EXECUTE FUNCTION record_lock_guard();

-- 6. The open-locks list gains expiry and staleness (labels for the new kinds; PMO labels stay null until the
-- PMO objects land). The shape grows additively: records gain expires_at and stale.
CREATE OR REPLACE FUNCTION ent_lock_list(p_kind text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'records', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.locked_at DESC) FROM (
      SELECT l.id::text AS id, l.target_kind AS kind, l.target_id::text AS target_id, l.reason, l.locked_at::text AS locked_at, u.display_name AS locked_by,
        l.expires_at::text AS expires_at,
        (l.locked_at < now() - ((SELECT coalesce((value ->> 'stale_review_days')::int, 90) FROM public.settings WHERE key = 'locks.records') || ' days')::interval) AS stale,
        CASE l.target_kind WHEN 'wh_item' THEN (SELECT i.item_code FROM public.warehouse_items i WHERE i.id = l.target_id)
          WHEN 'wh_movement' THEN (SELECT m.doc_no FROM public.wh_movements m WHERE m.id = l.target_id)
          WHEN 'daily_plan' THEN (SELECT p.plan_date::text FROM public.daily_plans p WHERE p.id = l.target_id)
          WHEN 'daily_plan_row' THEN (SELECT p.plan_date::text FROM public.daily_plan_rows r JOIN public.daily_plans p ON p.id = r.plan_id WHERE r.id = l.target_id)
          WHEN 'site' THEN (SELECT s.site_code FROM public.sites s WHERE s.id = l.target_id)
          WHEN 'company' THEN (SELECT e.name FROM public.external_parties e WHERE e.id = l.target_id)
          WHEN 'task' THEN (SELECT s.site_code FROM public.task_instances t JOIN public.sites s ON s.id = t.site_id WHERE t.id = l.target_id)
          WHEN 'snag' THEN (SELECT left(s.description, 40) FROM public.snags s WHERE s.id = l.target_id)
          WHEN 'document' THEN (SELECT s.site_code FROM public.document_slots d JOIN public.sites s ON s.id = d.site_id WHERE d.id = l.target_id)
          ELSE NULL END AS label
      FROM public.entity_locks l LEFT JOIN public.users u ON u.id = l.locked_by
      WHERE l.unlocked_at IS NULL AND (l.expires_at IS NULL OR l.expires_at > now()) AND (p_kind IS NULL OR l.target_kind = p_kind) ORDER BY l.locked_at DESC LIMIT 500) x), '[]'::jsonb),
    'columns', coalesce((SELECT jsonb_agg(to_jsonb(y) ORDER BY y.locked_at DESC) FROM (
      SELECT c.id::text AS id, c.target_kind AS kind, c.field_code AS field, c.reason, c.locked_at::text AS locked_at, u.display_name AS locked_by
      FROM public.entity_column_locks c LEFT JOIN public.users u ON u.id = c.locked_by
      WHERE c.unlocked_at IS NULL AND (p_kind IS NULL OR c.target_kind = p_kind) ORDER BY c.locked_at DESC LIMIT 500) y), '[]'::jsonb))
$$;

-- 7. lock_set() (4814) dispatches the new kinds to ent_lock_set. locks_open needs no change: it reads
-- entity_locks generically, so the new kinds appear in the unified list the moment they are stored.
CREATE OR REPLACE FUNCTION lock_set(p_kind text, p_target uuid, p_version integer, p_locked boolean, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind = 'register_record' THEN
    PERFORM public.reg_record_lock_set(p_target, p_version, p_locked, p_reason);
  ELSIF p_kind IN ('wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row',
                   'site', 'company', 'task', 'snag', 'document',
                   'project', 'baseline', 'gate', 'benefit', 'contract', 'risk') THEN
    PERFORM public.ent_lock_set(p_kind, p_target, p_locked, p_reason);
  ELSIF p_kind = 'site_workflow' THEN
    -- the site door speaks of the sequencing locks: locked = true means the locks apply (the site is not Open); this kind is not listed in locks_open
    PERFORM public.site_workflow_locks_set(ARRAY[p_target], p_locked, p_reason);
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'Unknown lock kind.')));
  END IF;
END $$;

-- 8. Grants: the doors follow the guarded-key convention, nothing wider.
DO $$
BEGIN
  ALTER FUNCTION locks_records_enabled() OWNER TO pmis_definer;
  ALTER FUNCTION locks_records_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_save_record_locks(jsonb, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION record_lock_scope_ok(text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION ent_lock_require(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION ent_lock_set_ex(text, uuid, boolean, text, timestamptz) OWNER TO pmis_definer;
  ALTER FUNCTION ent_lock_set(text, uuid, boolean, text) OWNER TO pmis_definer;
  ALTER FUNCTION record_lock_sweep_expired() OWNER TO pmis_definer;
  ALTER FUNCTION record_lock_check(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION record_lock_guard() OWNER TO pmis_definer;
  ALTER FUNCTION ent_lock_list(text) OWNER TO pmis_definer;
  ALTER FUNCTION lock_set(text, uuid, integer, boolean, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION locks_records_enabled(), locks_records_json(), admin_save_record_locks(jsonb, text, integer),
    record_lock_scope_ok(text, integer), ent_lock_require(text, uuid), ent_lock_set_ex(text, uuid, boolean, text, timestamptz),
    ent_lock_set(text, uuid, boolean, text), record_lock_sweep_expired(), record_lock_check(text, uuid), record_lock_guard(),
    ent_lock_list(text), lock_set(text, uuid, integer, boolean, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION locks_records_enabled(), locks_records_json(), admin_save_record_locks(jsonb, text, integer),
    record_lock_scope_ok(text, integer), ent_lock_require(text, uuid), ent_lock_set_ex(text, uuid, boolean, text, timestamptz),
    ent_lock_set(text, uuid, boolean, text), record_lock_sweep_expired(), record_lock_check(text, uuid), record_lock_guard(),
    ent_lock_list(text), lock_set(text, uuid, integer, boolean, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION locks_records_json(), admin_save_record_locks(jsonb, text, integer),
      ent_lock_set_ex(text, uuid, boolean, text, timestamptz), ent_lock_set(text, uuid, boolean, text),
      ent_lock_list(text), lock_set(text, uuid, integer, boolean, text) TO pmis_app;
  END IF;
END $$;
