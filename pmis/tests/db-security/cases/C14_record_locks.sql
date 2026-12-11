-- Record locks (migration 10020, L4-1): the extended entity_locks store, the trigger guard and the locks.records switch.
-- Alice: CW Team Lead in Tripoli, not a System Admin. ADMIN: the System Admin.
-- The switch ships OFF: while off, no write is ever refused whatever locks exist.

-- ---------------------------------------------------------------------------------------------------------------------
-- Direct writes
-- ---------------------------------------------------------------------------------------------------------------------
-- @case RL-01
-- @title Alice writes a lock row directly
-- @category record-locks
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
INSERT INTO entity_locks (target_kind, target_id, reason, locked_by) VALUES ('site', '{{SITE_TRI}}', 'direct', '{{ALICE}}');
-- @end

-- @case RL-02
-- @title Alice closes a lock row directly
-- @category record-locks
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
UPDATE entity_locks SET unlocked_at = now() WHERE target_kind = 'site' AND target_id = '{{SITE_TRI}}' AND unlocked_at IS NULL;
-- @end

-- @case RL-03
-- @title Alice turns the record-lock switch on directly
-- @category record-locks
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
UPDATE settings SET value = '{"version": 1, "enabled": true}'::jsonb WHERE key = 'locks.records';
-- @end

-- @case RL-04
-- @title The System Admin turns the record-lock switch on directly (the guarded key refuses direct writes)
-- @category record-locks
-- @actor ADMIN
-- @region *
-- @expect error 42501 permission denied
UPDATE settings SET value = '{"version": 1, "enabled": true}'::jsonb WHERE key = 'locks.records';
-- @end

-- @case RL-05
-- @title Alice updates a site row directly
-- @category record-locks
-- @actor ALICE
-- @region 1
-- @expect error 42501 permission denied
UPDATE sites SET name = name WHERE id = '{{SITE_TRI}}';
-- @end

-- ---------------------------------------------------------------------------------------------------------------------
-- The doors: who, and with what
-- ---------------------------------------------------------------------------------------------------------------------
-- @case RL-10
-- @title Alice, without administer on Sites in Tripoli, locks her site
-- @category record-locks
-- @actor ALICE
-- @region 1
-- @expect error P0001 action_forbidden
SELECT ent_lock_set('site', '{{SITE_TRI}}', true, 'Alice tries to lock');
-- @end

-- @case RL-11
-- @title Alice locks a user (the kind that would break sign-in)
-- @category record-locks
-- @actor ALICE
-- @region 1
-- @expect error P0001 not_lockable
SELECT ent_lock_set('user', '{{ALICE}}', true, 'A user lock');
-- @end

-- @case RL-12
-- @title The System Admin without a step-up saves the record-lock settings
-- @category record-locks
-- @actor ADMIN
-- @region *
-- @expect error P0001 step_up_required
SELECT admin_save_record_locks('{"enabled": true}'::jsonb, 'No step-up', NULL);
-- @end

-- @case RL-13
-- @title The System Admin locks a register record through the entity door (the mirror stays shut)
-- @category record-locks
-- @actor ADMIN
-- @region *
-- @expect error P0001 not_in_list
SELECT ent_lock_set('register_record', gen_random_uuid(), true, 'Through the wrong door');
-- @end

-- @case RL-14
-- @title Positive control: the System Admin with a step-up locks and unlocks a site (rolled back); one audit row each way
-- @category record-locks
-- @expect output 1|1
\ctx ADMIN stepup=300
SELECT admin_save_record_locks('{"enabled": true}'::jsonb, 'Control: switch the locks on', NULL);
SELECT lock_set('site', '{{SITE_TRI}}', NULL, true, 'Control: lock the site') IS NOT NULL;
SELECT lock_set('site', '{{SITE_TRI}}', NULL, false, 'Control: unlock the site') IS NOT NULL;
SELECT (SELECT count(*) FROM audit_log WHERE action = 'entity_lock' AND entity_id = '{{SITE_TRI}}')::text || '|'
    || (SELECT count(*) FROM audit_log WHERE action = 'entity_unlock' AND entity_id = '{{SITE_TRI}}')::text;
-- @end

-- ---------------------------------------------------------------------------------------------------------------------
-- Shape
-- ---------------------------------------------------------------------------------------------------------------------
-- @case RL-20
-- @title Every function of 10020 is SECURITY DEFINER, owner pmis_definer, PUBLIC revoked; the application role holds the doors only
-- @category record-locks
-- @expect output ok
WITH f AS (
  SELECT p.proname, p.prosecdef, pg_get_userbyid(p.proowner) AS owner, has_function_privilege('public', p.oid, 'EXECUTE') AS pub,
         has_function_privilege('pmis_app', p.oid, 'EXECUTE') AS app
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname IN ('locks_records_enabled', 'locks_records_json', 'admin_save_record_locks',
    'record_lock_scope_ok', 'ent_lock_require', 'ent_lock_set_ex', 'ent_lock_set', 'record_lock_sweep_expired',
    'record_lock_check', 'record_lock_guard', 'ent_lock_list', 'lock_set')
)
SELECT CASE
  WHEN (SELECT count(*) FROM f) < 13 THEN 'too few functions'
  WHEN EXISTS (SELECT 1 FROM f WHERE NOT prosecdef) THEN 'not SECURITY DEFINER: ' || (SELECT min(proname) FROM f WHERE NOT prosecdef)
  WHEN EXISTS (SELECT 1 FROM f WHERE owner <> 'pmis_definer') THEN 'owner: ' || (SELECT min(proname) FROM f WHERE owner <> 'pmis_definer')
  WHEN EXISTS (SELECT 1 FROM f WHERE pub) THEN 'PUBLIC: ' || (SELECT min(proname) FROM f WHERE pub)
  WHEN (SELECT string_agg(proname, ',' ORDER BY proname) FROM f WHERE app) <> 'admin_save_record_locks,ent_lock_list,ent_lock_set,ent_lock_set_ex,lock_set,locks_records_json' THEN 'doors: ' || (SELECT string_agg(proname, ',' ORDER BY proname) FROM f WHERE app)
  ELSE 'ok' END;
-- @end

-- @case RL-21
-- @title The guard triggers are in place on the five tables and the four side tables
-- @category record-locks
-- @expect output 9
SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname = 'z_record_lock_guard';
-- @end

-- @case RL-22
-- @title The lock-kind CHECK lists the eleven record and PMO kinds
-- @category record-locks
-- @expect output ok
SELECT CASE WHEN (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'entity_locks_target_kind_check') LIKE '%''site''%'
  AND (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'entity_locks_target_kind_check') LIKE '%''company''%'
  AND (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'entity_locks_target_kind_check') LIKE '%''task''%'
  AND (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'entity_locks_target_kind_check') LIKE '%''snag''%'
  AND (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'entity_locks_target_kind_check') LIKE '%''document''%'
  AND (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'entity_locks_target_kind_check') LIKE '%''project''%'
  AND (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'entity_locks_target_kind_check') LIKE '%''baseline''%'
  AND (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'entity_locks_target_kind_check') LIKE '%''gate''%'
  AND (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'entity_locks_target_kind_check') LIKE '%''benefit''%'
  AND (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'entity_locks_target_kind_check') LIKE '%''contract''%'
  AND (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'entity_locks_target_kind_check') LIKE '%''risk''%'
  THEN 'ok' ELSE 'missing kind' END;
-- @end
