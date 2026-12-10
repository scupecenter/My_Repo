-- 1116_record_locks (FR-6 step 3, contract 0.15.1116). Additive. Locks for the kinds of the record catalogue that have no lock yet: ONE mechanism. DRAFT: the switch is off.
-- Mirror: db/sql/1116_record_locks.sql (kept byte-identical).
--
--   1. Setting `locks.records` = {"version": 0, "enabled": false, "excluded_kinds": []}. While enabled is false nothing is refused, whatever locks exist.
--   2. record_locks: one open lock per record (kind + id); lock and unlock are both kept in the row. No grant for the application role.
--   3. record_lock_set(): System Admin only (no new right is created), reason required, step-up, audited. A record must exist.
--   4. record_lock_guard(): one trigger function on the writing table of each kind (sites, external_parties, task_instances, snags, document_slots). While the switch is on and
--      the record is locked it refuses UPDATE and DELETE with register_locked (403). System Admins and system jobs and seeding (no signed-in actor) are exempt, like the register locks.
--   4b. The settings key is guarded (settings_guarded_keys triggers), pmis_app has no right at all on record_locks, and the state and events functions answer only for a
--      record the caller can read (record_lock_can_read, definer-only).
--   5. Kinds that already have their own lock stay on it and are not in this table: register_record (register locks, 0103) and warehouse_item (item locks, 0565).
--      The kind `user` is not lockable here: sign-in and session bookkeeping update the row of a person.
-- No existing role, row-level rule or grant changes. No existing function changes.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('locks.records', '{"version": 0, "enabled": false, "excluded_kinds": []}'::jsonb,
        'Locks on records of the catalogue kinds: the switch (off by default) and the kinds left out (see migration 1116).', now())
ON CONFLICT (key) DO NOTHING;

-- The setting changes only through admin_save_record_locks (guarded key, 0072 pattern; the function runs as pmis_definer).
DROP TRIGGER IF EXISTS b_settings_record_locks ON settings;
DROP TRIGGER IF EXISTS b_settings_record_locks_update ON settings;
DROP TRIGGER IF EXISTS b_settings_record_locks_delete ON settings;
CREATE TRIGGER b_settings_record_locks BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'locks.records') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_record_locks_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'locks.records' OR NEW.key = 'locks.records') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_record_locks_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'locks.records') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION record_lock_kinds() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$ SELECT '["site", "company", "task", "snag", "document"]'::jsonb $$;

CREATE TABLE record_locks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_kind   text NOT NULL CHECK (target_kind IN ('site', 'company', 'task', 'snag', 'document')),
  target_id     uuid NOT NULL,
  reason        text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  locked_by     uuid NOT NULL,
  locked_at     timestamptz(6) NOT NULL DEFAULT now(),
  unlocked_by   uuid,
  unlocked_at   timestamptz(6),
  unlock_reason text,
  CONSTRAINT record_locks_unlock_pair CHECK ((unlocked_at IS NULL) = (unlocked_by IS NULL))
);
CREATE UNIQUE INDEX record_locks_open_idx ON record_locks (target_kind, target_id) WHERE unlocked_at IS NULL;
CREATE INDEX record_locks_target_idx ON record_locks (target_kind, target_id, locked_at);
REVOKE ALL ON record_locks FROM PUBLIC;
-- Row-level security: on, and no policy for the app role, so only the definer functions (and the BYPASSRLS reset owner) reach it.
ALTER TABLE record_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE record_locks FORCE ROW LEVEL SECURITY;  -- owner hole closed (9151); pmis_definer and pmis_reset_owner are BYPASSRLS, so the doors and the reset are unchanged
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON record_locks;
    CREATE POLICY rls_definer ON record_locks FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE ON record_locks TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
GRANT SELECT ON public.sites, public.external_parties, public.task_instances, public.snags, public.document_slots, public.users TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN GRANT SELECT, UPDATE ON public.record_locks TO pmis_reset_owner; END IF;
END $$;
CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON record_locks FOR EACH ROW EXECUTE FUNCTION reg_backstop();

CREATE OR REPLACE FUNCTION record_locks_json_unchecked() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'excluded_kinds', coalesce(s.value -> 'excluded_kinds', '[]'::jsonb),
    'kinds', public.record_lock_kinds(), 'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'locks.records'
$$;

-- The app door of record_locks_json_unchecked: a signed-in actor only (the row carries updated_by). The guards and
-- admin_save_record_locks call the worker directly: the guards also run without a session (jobs, resets, definer doors).
CREATE OR REPLACE FUNCTION record_locks_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  RETURN public.record_locks_json_unchecked();
END $$;

CREATE OR REPLACE FUNCTION admin_save_record_locks(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; r jsonb; i int := 0; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'record locks: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'locks.records' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'locks.records';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'excluded_kinds') THEN errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'excluded_kinds') IS DISTINCT FROM 'array' OR jsonb_array_length(p_config -> 'excluded_kinds') > 20 THEN errs := errs || public.reg_err_item('/excluded_kinds', 'invalid', 'A list of kinds.');
  ELSE
    FOR r IN SELECT * FROM jsonb_array_elements(p_config -> 'excluded_kinds') LOOP
      IF jsonb_typeof(r) <> 'string' OR NOT (public.record_lock_kinds() ? (r #>> '{}')) THEN errs := errs || public.reg_err_item('/excluded_kinds/' || i, 'unknown_kind', 'Not a lockable kind.'); END IF;
      i := i + 1;
    END LOOP;
    IF (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(p_config -> 'excluded_kinds') x) <> jsonb_array_length(p_config -> 'excluded_kinds') THEN errs := errs || public.reg_err_item('/excluded_kinds', 'duplicate', 'A kind is listed twice.'); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.record_locks_json_unchecked() - 'kinds' - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('locks.records', jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled', 'excluded_kinds', p_config -> 'excluded_kinds'),
          'Locks on records of the catalogue kinds: the switch (off by default) and the kinds left out (see migration 1116).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.record_locks_json_unchecked();
  PERFORM public.log_audit_write('record_locks_update', 'setting', 'locks.records', before, after - 'kinds' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- The target must exist: the kind's own table, read as the owner of the function.
CREATE OR REPLACE FUNCTION record_lock_exists(p_kind text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ok boolean;
BEGIN
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I t WHERE t.id = $1)',
    CASE p_kind WHEN 'site' THEN 'sites' WHEN 'company' THEN 'external_parties' WHEN 'task' THEN 'task_instances' WHEN 'snag' THEN 'snags' WHEN 'document' THEN 'document_slots' END) INTO ok USING p_id;
  RETURN ok;
END $$;

-- Can the caller read this record? Definer-only helper (pmis_app cannot call it): entity_ref runs here without row-level security, so the caller's region scope is applied
-- explicitly with the same rule as the row-level policies (app_region_check on the record's region; a record with no region needs a session). The API also checks the record
-- as the caller before it asks for a lock state; this is the check inside the database.
-- Readability for the API: a signed-in actor, and the record must exist and be readable by the caller (its own region
-- check: app_region_check / app_region_read, as every other read path). Companies and users carry no region (a company is
-- workspace-wide and users are identity, 002), so their check is the actor; a purged user is gone. No join against rights tables.
CREATE OR REPLACE FUNCTION record_lock_can_read(p_kind text, p_id uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor() IS NOT NULL AND CASE p_kind
    WHEN 'company' THEN EXISTS (SELECT 1 FROM public.external_parties e WHERE e.id = p_id)
    WHEN 'site' THEN EXISTS (SELECT 1 FROM public.sites t WHERE t.id = p_id AND public.app_region_check(t.region_id))
    WHEN 'task' THEN EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = p_id AND public.app_region_check(t.region_id))
    WHEN 'snag' THEN EXISTS (SELECT 1 FROM public.snags t WHERE t.id = p_id AND public.app_region_check(t.region_id))
    WHEN 'document' THEN EXISTS (SELECT 1 FROM public.document_slots t WHERE t.id = p_id AND public.app_region_read(t.is_global, t.region_id))
    WHEN 'user' THEN EXISTS (SELECT 1 FROM public.users t WHERE t.id = p_id AND t.purged_at IS NULL)
    ELSE false END;
$$;

CREATE OR REPLACE FUNCTION record_lock_set(p_kind text, p_id uuid, p_locked boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); was boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.record_lock_kinds() ? p_kind THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'This kind has no lock here.'))); END IF;
  IF NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin locks or unlocks a record.')); END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.'))); END IF;
  IF NOT public.record_lock_exists(p_kind, p_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist.')); END IF;
  was := EXISTS (SELECT 1 FROM public.record_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL);
  IF p_locked AND was THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This record is already locked.')); END IF;
  IF NOT p_locked AND NOT was THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This record is not locked.')); END IF;
  IF p_locked THEN
    INSERT INTO public.record_locks (target_kind, target_id, reason, locked_by) VALUES (p_kind, p_id, btrim(p_reason), actor);
  ELSE
    UPDATE public.record_locks SET unlocked_by = actor, unlocked_at = now(), unlock_reason = btrim(p_reason) WHERE target_kind = p_kind AND target_id = p_id AND unlocked_at IS NULL;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_locked THEN 'record_lock' ELSE 'record_unlock' END, p_kind, p_id::text,
    jsonb_build_object('locked', was), jsonb_build_object('locked', p_locked), btrim(p_reason));
  RETURN public.record_lock_state(p_kind, p_id);
END $$;

-- The state of one record: the open lock (if any). Only for a record the caller can read (checked here; the API checks it first too); otherwise it answers unlocked.
CREATE OR REPLACE FUNCTION record_lock_state(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN coalesce((SELECT jsonb_build_object('locked', true, 'reason', l.reason, 'locked_at', l.locked_at, 'locked_by', u.display_name)
      FROM public.record_locks l LEFT JOIN public.users u ON u.id = l.locked_by
     WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL AND public.record_lock_can_read(p_kind, p_id)), jsonb_build_object('locked', false));
END $$;

-- Lock and unlock events of one record, for the activity feed (the id of an unlock is derived so that ids stay unique).
CREATE OR REPLACE FUNCTION record_lock_events(p_kind text, p_id uuid) RETURNS TABLE (id uuid, at timestamptz, action text, reason text, by_name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN QUERY
  SELECT l.id, l.locked_at, 'locked'::text, l.reason, u.display_name FROM public.record_locks l LEFT JOIN public.users u ON u.id = l.locked_by WHERE l.target_kind = p_kind AND l.target_id = p_id AND public.record_lock_can_read(p_kind, p_id)
  UNION ALL
  SELECT md5(l.id::text || 'u')::uuid, l.unlocked_at, 'unlocked'::text, l.unlock_reason, u.display_name FROM public.record_locks l LEFT JOIN public.users u ON u.id = l.unlocked_by
   WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NOT NULL AND public.record_lock_can_read(p_kind, p_id);
END $$;

-- The guard: one trigger function for every kind. TG_ARGV[0] is the kind, TG_ARGV[1] the id column of the table.
CREATE OR REPLACE FUNCTION record_lock_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rid uuid; s jsonb;
BEGIN
  rid := (to_jsonb(OLD) ->> TG_ARGV[1])::uuid;
  IF EXISTS (SELECT 1 FROM public.record_locks l WHERE l.target_kind = TG_ARGV[0] AND l.target_id = rid AND l.unlocked_at IS NULL) THEN
    s := public.record_locks_json_unchecked();
    IF coalesce((s ->> 'enabled')::boolean, false) AND NOT (coalesce(s -> 'excluded_kinds', '[]'::jsonb) ? TG_ARGV[0])
       AND public.app_actor() IS NOT NULL AND NOT public.app_actor_is_system_admin() THEN
      PERFORM public.wf_err('register_locked', jsonb_build_object('detail', 'This record is locked. Only a System Admin can change it, or it must be unlocked first.'));
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE TRIGGER record_lock_guard BEFORE UPDATE OR DELETE ON sites FOR EACH ROW EXECUTE FUNCTION record_lock_guard('site', 'id');
CREATE TRIGGER record_lock_guard BEFORE UPDATE OR DELETE ON external_parties FOR EACH ROW EXECUTE FUNCTION record_lock_guard('company', 'id');
CREATE TRIGGER record_lock_guard BEFORE UPDATE OR DELETE ON task_instances FOR EACH ROW EXECUTE FUNCTION record_lock_guard('task', 'id');
CREATE TRIGGER record_lock_guard BEFORE UPDATE OR DELETE ON snags FOR EACH ROW EXECUTE FUNCTION record_lock_guard('snag', 'id');
CREATE TRIGGER record_lock_guard BEFORE UPDATE OR DELETE ON document_slots FOR EACH ROW EXECUTE FUNCTION record_lock_guard('document', 'id');

DO $$
DECLARE f text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN ALTER TABLE public.record_locks OWNER TO pmis_definer; END IF;  -- as entity_locks (0565): the app_grants sweep skips definer-owned tables
  FOREACH f IN ARRAY ARRAY['record_lock_kinds()', 'record_locks_json()', 'record_locks_json_unchecked()', 'admin_save_record_locks(jsonb, text, integer)', 'record_lock_exists(text, uuid)', 'record_lock_set(text, uuid, boolean, text)',
    'record_lock_state(text, uuid)', 'record_lock_events(text, uuid)', 'record_lock_guard()', 'record_lock_can_read(text, uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.record_locks FROM pmis_app;  -- no direct right: the lock table is reached only through the definer functions above
    GRANT EXECUTE ON FUNCTION record_lock_kinds(), record_locks_json(), admin_save_record_locks(jsonb, text, integer), record_lock_set(text, uuid, boolean, text),
      record_lock_state(text, uuid), record_lock_events(text, uuid), record_lock_can_read(text, uuid) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): KEEP, like entity_locks. Patched in place (0345 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''record_locks''' IN def) = 0 THEN
    IF position('''user_sessions''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''user_sessions''', '''user_sessions'', ''record_locks''');
  END IF;
  EXECUTE def;
END $$;
