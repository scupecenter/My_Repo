-- 4824_register_lock_check_repoint (contract 0.15.4824, U-09 re-pointing, step 1): the register record lock check reads entity_locks. Mirror: apps/api/prisma/migrations/4824_register_lock_check_repoint/migration.sql (kept identical).
--
-- 4819 mirrored every register record lock into entity_locks (kind register_record) with a trigger and lock_parity() = empty. reg_lock_check, the one check behind
-- every register write and transition, now asks entity_locks for the record lock instead of register_record_locks (same rows, same test, same answer 403 register_locked,
-- System Admins still exempt). Patched in place (pg_get_functiondef), idempotent, and it stops with an error when the parity is not empty, so a drifted mirror can never
-- change an answer. Column locks keep reading register_column_locks (their kind is next). Lock doors are unchanged: register_record_locks is still written by
-- reg_record_lock_set only, and the trigger keeps entity_locks in step. No new key, role or widening.
DO $$
DECLARE def text; bad integer;
BEGIN
  SELECT count(*) INTO bad FROM public.register_record_locks l
   WHERE NOT EXISTS (SELECT 1 FROM public.entity_locks e WHERE e.id = l.id AND e.target_kind = 'register_record'
                      AND e.unlocked_at IS NOT DISTINCT FROM l.unlocked_at AND e.target_id = l.record_id);
  IF bad > 0 THEN RAISE EXCEPTION 'reg_lock_check: % register lock rows are not mirrored in entity_locks; run 4819 first', bad; END IF;
  def := pg_get_functiondef('public.reg_lock_check(text, uuid, jsonb, jsonb)'::regprocedure);
  IF position('public.entity_locks l' IN def) = 0 THEN
    IF position('public.register_record_locks l WHERE l.record_id = p_record AND l.unlocked_at IS NULL' IN def) = 0 THEN RAISE EXCEPTION 'reg_lock_check: the record lock anchor was not found'; END IF;
    def := replace(def, 'public.register_record_locks l WHERE l.record_id = p_record AND l.unlocked_at IS NULL',
                        'public.entity_locks l WHERE l.target_kind = ''register_record'' AND l.target_id = p_record AND l.unlocked_at IS NULL');
    EXECUTE def;
  END IF;
END $$;
