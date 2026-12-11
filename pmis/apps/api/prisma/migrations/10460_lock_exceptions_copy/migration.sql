-- 10460_lock_exceptions_copy (contract 0.15.10460, C4-4): per-person/per-role exceptions to a record lock, and the documented copy behaviour.
-- Depends on L4-1 (record locks) only through its specified interfaces: the record kinds site/company/task/snag/document, the lock stores
-- entity_locks (0565) and record_locks (L4-1, when it lands), and the administer-per-scope right (decision m-3). This migration works before
-- L4-1 lands: wherever record_locks or record_lock_require does not exist yet, the code takes the System Admin path and says so.
-- Additive. No table moves, no data moves, no access widening.
--   1. lock_exceptions: one open exception per (target, subject). A subject is a person (users.id) or a role (roles.id, resolved through
--      user_role_assignments). fields is the exempted field list; an empty list means every field of the record. An exception NEVER covers
--      a delete or an unlock.
--   2. lock_exception_set / lock_exception_list / lock_exception_fields_for: manage and read exceptions. Managing an exception needs the
--      same right as locking the target (ent_lock_require for the Warehouse/Daily Plan kinds; record_lock_require when L4-1 has landed,
--      System Admin until then), a reason of 3 characters or more, a step-up at the API, and an audit row before/after.
--   3. lock_exception_check(kind, id, fields, is_delete): the guard hook. System Admins pass; system tasks (no actor) pass; a target with
--      no open lock passes; a delete never passes on a locked target; a write passes only when an open exception of the caller covers every
--      field written. Every write under an exception is audited (lock_exception_write). Exceptions apply only when enabled for the kind
--      (lock_exception_settings, off by default). The four Warehouse writers are patched in place to call it (0565 pattern); the record
--      guard of L4-1 calls it with the same line.
--   4. Copy behaviour (decided, recorded in docs/ops/record-locks.md): a copy of a locked record is UNLOCKED. No lock row, no column lock
--      and no exception is ever copied: lock rows are keyed by target id and a copy gets a new id. copy_lock_state(kind, source_id) is the
--      single source of truth a copy writer calls; lock_copy_assert(kind, source_id, new_id) fails loudly if a lock row ever attaches to
--      the copy. The copy dialog shows the note; the original keeps its lock.
--   5. lock_exception_settings: one row per kind, enabled off by default. Reader lock_exception_settings_json(), writer
--      admin_save_lock_exception_settings(settings, reason, version) with reason, audit and If-Match (version = sum of rev).
--   6. Data reset: lock_exceptions and lock_exception_settings are KEEP (a lock exception outlives a data reset like the lock itself).

CREATE TABLE lock_exceptions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_kind   text NOT NULL CHECK (target_kind IN ('site', 'company', 'task', 'snag', 'document', 'wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'register_record')),
  target_id     uuid NOT NULL,
  subject_kind  text NOT NULL CHECK (subject_kind IN ('person', 'role')),
  subject_id    uuid NOT NULL,
  fields        text[] NOT NULL DEFAULT '{}'::text[],
  reason        text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  created_by    uuid NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  revoked_by    uuid,
  revoked_at    timestamptz,
  revoke_reason text,
  CONSTRAINT lock_exceptions_revoke_pair CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)),
  CONSTRAINT lock_exceptions_fields_len CHECK (cardinality(fields) <= 20)
);
CREATE UNIQUE INDEX lock_exceptions_open_idx ON lock_exceptions (target_kind, target_id, subject_kind, subject_id) WHERE revoked_at IS NULL;
CREATE INDEX lock_exceptions_target_idx ON lock_exceptions (target_kind, target_id) WHERE revoked_at IS NULL;

CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON lock_exceptions FOR EACH ROW EXECUTE FUNCTION reg_backstop();

CREATE TABLE lock_exception_settings (
  target_kind text PRIMARY KEY CHECK (target_kind IN ('site', 'company', 'task', 'snag', 'document', 'wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'register_record')),
  enabled     boolean NOT NULL DEFAULT false,
  rev         integer NOT NULL DEFAULT 1,
  updated_by  uuid,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO lock_exception_settings (target_kind, enabled) VALUES
  ('site', false), ('company', false), ('task', false), ('snag', false), ('document', false),
  ('wh_item', false), ('wh_movement', false), ('daily_plan', false), ('daily_plan_row', false), ('register_record', false)
ON CONFLICT (target_kind) DO NOTHING;

CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON lock_exception_settings FOR EACH ROW EXECUTE FUNCTION reg_backstop();

-- Is there an open lock on this target in either store? record_locks exists only once L4-1 lands, so it is read through dynamic SQL:
-- a static reference would fail to plan while the table does not exist yet.
CREATE OR REPLACE FUNCTION lock_target_is_locked(p_kind text, p_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE hit boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL) INTO hit;
  IF hit THEN RETURN true; END IF;
  IF to_regclass('public.record_locks') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.record_locks l WHERE l.target_kind = $1 AND l.target_id = $2 AND l.unlocked_at IS NULL)'
      INTO hit USING p_kind, p_id;
    RETURN coalesce(hit, false);
  END IF;
  RETURN false;
END $$;

-- The right to manage exceptions on a target: the same right as locking it.
CREATE OR REPLACE FUNCTION lock_exception_require(p_kind text, p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind IN ('wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row') THEN
    PERFORM public.ent_lock_require(p_kind, p_id);
  ELSIF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'record_lock_require') THEN
    PERFORM public.record_lock_require(p_kind, p_id);
  ELSE
    -- L4-1 has not landed yet: only a System Admin manages exceptions on the five record kinds.
    IF NOT public.app_user_is_system_admin(actor) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin manages lock exceptions on this record until the record-lock right lands.'));
    END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION lock_exception_set(p_kind text, p_id uuid, p_subject_kind text, p_subject_id uuid, p_fields text[], p_locked boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); before jsonb; after jsonb; ex public.lock_exceptions%ROWTYPE; f text;
BEGIN
  PERFORM public.lock_exception_require(p_kind, p_id);
  IF p_subject_kind NOT IN ('person', 'role') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/subject_kind', 'not_in_list', 'A subject is a person or a role.')));
  END IF;
  IF p_subject_kind = 'person' AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_subject_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The person does not exist.'));
  END IF;
  IF p_subject_kind = 'role' AND NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.id = p_subject_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The role does not exist.'));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF p_fields IS NOT NULL THEN
    FOREACH f IN ARRAY p_fields LOOP
      IF char_length(btrim(f)) < 1 OR char_length(f) > 64 THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/fields', 'invalid', 'Field codes are 1 to 64 characters.')));
      END IF;
    END LOOP;
  END IF;
  SELECT * INTO ex FROM public.lock_exceptions e
    WHERE e.target_kind = p_kind AND e.target_id = p_id AND e.subject_kind = p_subject_kind AND e.subject_id = p_subject_id AND e.revoked_at IS NULL;
  IF p_locked THEN
    IF NOT public.lock_target_is_locked(p_kind, p_id) THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a locked record can have exceptions.'));
    END IF;
    IF FOUND THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This subject already has an exception on this record.')); END IF;
    INSERT INTO public.lock_exceptions (target_kind, target_id, subject_kind, subject_id, fields, reason, created_by)
      VALUES (p_kind, p_id, p_subject_kind, p_subject_id, coalesce(p_fields, '{}'::text[]), btrim(p_reason), actor)
      RETURNING * INTO ex;
    before := jsonb_build_object('exception', false);
    after := jsonb_build_object('exception', true, 'subject_kind', p_subject_kind, 'subject_id', p_subject_id, 'fields', ex.fields);
    PERFORM public.log_audit_write('lock_exception', p_kind, p_id::text, before, after, btrim(p_reason));
  ELSE
    IF NOT FOUND THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This subject has no exception on this record.')); END IF;
    before := jsonb_build_object('exception', true, 'subject_kind', ex.subject_kind, 'subject_id', ex.subject_id, 'fields', ex.fields);
    UPDATE public.lock_exceptions SET revoked_by = actor, revoked_at = now(), revoke_reason = btrim(p_reason) WHERE id = ex.id;
    after := jsonb_build_object('exception', false);
    PERFORM public.log_audit_write('lock_exception_revoke', p_kind, p_id::text, before, after, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('kind', p_kind, 'target_id', p_id, 'exception', p_locked);
END $$;

CREATE OR REPLACE FUNCTION lock_exception_list(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
    SELECT e.id::text AS id, e.subject_kind, e.subject_id::text AS subject_id,
      CASE e.subject_kind WHEN 'person' THEN (SELECT u.display_name FROM public.users u WHERE u.id = e.subject_id)
        ELSE (SELECT r.name_en FROM public.roles r WHERE r.id = e.subject_id) END AS subject_name,
      e.fields, e.reason, e.created_at::text AS created_at,
      (SELECT u.display_name FROM public.users u WHERE u.id = e.created_by) AS created_by
    FROM public.lock_exceptions e WHERE e.target_kind = p_kind AND e.target_id = p_id AND e.revoked_at IS NULL
  ) x
$$;

-- What may the caller edit on this (locked) record under an exception: null when nothing, 'all' for an empty field list.
CREATE OR REPLACE FUNCTION lock_exception_fields_for(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN NOT public.lock_target_is_locked(p_kind, p_id) THEN jsonb_build_object('locked', false, 'excepted', false, 'fields', jsonb_build_array())
    WHEN EXISTS (SELECT 1 FROM public.lock_exceptions e WHERE e.target_kind = p_kind AND e.target_id = p_id AND e.revoked_at IS NULL
      AND ((e.subject_kind = 'person' AND e.subject_id = public.app_actor())
        OR (e.subject_kind = 'role' AND EXISTS (SELECT 1 FROM public.user_role_assignments a WHERE a.user_id = public.app_actor() AND a.role_id = e.subject_id)))
      AND e.fields = '{}'::text[])
    THEN jsonb_build_object('locked', true, 'excepted', true, 'fields', 'all'::jsonb)
    ELSE jsonb_build_object('locked', true, 'excepted', EXISTS (SELECT 1 FROM public.lock_exceptions e WHERE e.target_kind = p_kind AND e.target_id = p_id AND e.revoked_at IS NULL
      AND ((e.subject_kind = 'person' AND e.subject_id = public.app_actor())
        OR (e.subject_kind = 'role' AND EXISTS (SELECT 1 FROM public.user_role_assignments a WHERE a.user_id = public.app_actor() AND a.role_id = e.subject_id)))),
      'fields', coalesce((SELECT jsonb_agg(f ORDER BY f) FROM (
        SELECT DISTINCT unnest(e.fields) AS f FROM public.lock_exceptions e WHERE e.target_kind = p_kind AND e.target_id = p_id AND e.revoked_at IS NULL
        AND ((e.subject_kind = 'person' AND e.subject_id = public.app_actor())
          OR (e.subject_kind = 'role' AND EXISTS (SELECT 1 FROM public.user_role_assignments a WHERE a.user_id = public.app_actor() AND a.role_id = e.subject_id)))) s), '[]'::jsonb))
  END
$$;

-- The guard hook. p_fields is the JSON object of fields being written (null = the whole record); p_is_delete is a delete, never excepted.
CREATE OR REPLACE FUNCTION lock_exception_check(p_kind text, p_id uuid, p_fields jsonb, p_is_delete boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); wanted text[]; covered boolean;
BEGIN
  IF actor IS NULL THEN RETURN; END IF; -- system tasks and seeding are exempt, as in the record guard
  IF public.app_user_is_system_admin(actor) THEN RETURN; END IF;
  IF p_id IS NULL THEN RETURN; END IF;
  IF NOT public.lock_target_is_locked(p_kind, p_id) THEN RETURN; END IF;
  IF NOT coalesce((SELECT s.enabled FROM public.lock_exception_settings s WHERE s.target_kind = p_kind), false) THEN
    PERFORM public.wf_err('register_locked', jsonb_build_object('detail', 'This record is locked. Only a System Admin can change it, or it must be unlocked first.'));
  END IF;
  IF p_is_delete THEN
    PERFORM public.wf_err('register_locked', jsonb_build_object('detail', 'This record is locked. An exception never covers a delete.'));
  END IF;
  IF p_fields IS NULL OR jsonb_typeof(p_fields) <> 'object' THEN wanted := NULL; -- whole record: only an all-fields exception covers it
  ELSE SELECT array_agg(k) INTO wanted FROM jsonb_object_keys(p_fields) k; END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.lock_exceptions e WHERE e.target_kind = p_kind AND e.target_id = p_id AND e.revoked_at IS NULL
      AND ((e.subject_kind = 'person' AND e.subject_id = actor)
        OR (e.subject_kind = 'role' AND EXISTS (SELECT 1 FROM public.user_role_assignments a WHERE a.user_id = actor AND a.role_id = e.subject_id)))
      AND (e.fields = '{}'::text[] OR (wanted IS NOT NULL AND wanted <@ e.fields))
  ) INTO covered;
  -- An all-fields exception (empty list) covers any write, including a whole-record write; a field exception covers a write only when
  -- every written field is listed, and never a whole-record write.
  IF NOT coalesce(covered, false) THEN
    PERFORM public.wf_err('register_locked', jsonb_build_object('detail', 'This record is locked. Your exception does not cover this change.'));
  END IF;
  PERFORM public.log_audit_write('lock_exception_write', p_kind, p_id::text,
    jsonb_build_object('locked', true), jsonb_build_object('locked', true, 'fields', coalesce(wanted, ARRAY[]::text[])), 'Write under a lock exception.');
END $$;

-- Copy behaviour: a copy of a locked record is unlocked. No lock row, column lock or exception is ever copied.
CREATE OR REPLACE FUNCTION copy_lock_state(p_kind text, p_source_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('kind', p_kind, 'source_id', p_source_id, 'source_locked', public.lock_target_is_locked(p_kind, p_source_id),
    'copy_locked', false, 'copied_lock', false)
$$;

-- A copy writer calls this after creating the copy: it fails loudly if any lock row ever attaches to the new id.
CREATE OR REPLACE FUNCTION lock_copy_assert(p_kind text, p_source_id uuid, p_new_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.lock_target_is_locked(p_kind, p_new_id) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A copy must never carry a lock. The copy is locked, which is a bug in the copy writer.'));
  END IF;
  RETURN public.copy_lock_state(p_kind, p_source_id);
END $$;

-- Settings: per-kind enable switch for exceptions, off by default.
CREATE OR REPLACE FUNCTION lock_exception_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('settings', coalesce(jsonb_agg(jsonb_build_object('kind', s.target_kind, 'enabled', s.enabled) ORDER BY s.target_kind), '[]'::jsonb),
    'version', (SELECT coalesce(sum(s.rev), 0)::integer FROM public.lock_exception_settings s))
  FROM public.lock_exception_settings s
$$;

CREATE OR REPLACE FUNCTION admin_save_lock_exception_settings(p_settings jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before jsonb; e jsonb; seen text[] := ARRAY[]::text[]; k text; en boolean;
BEGIN
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes lock exception settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  before := public.lock_exception_settings_json();
  IF p_version IS NOT NULL AND p_version <> (before ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The settings changed since you read them.')); END IF;
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/settings', 'invalid', 'A list of kind settings.')));
  END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_settings) LOOP
    k := e ->> 'kind'; en := (e ->> 'enabled')::boolean;
    IF k IS NULL OR k = ANY (seen) OR NOT EXISTS (SELECT 1 FROM public.lock_exception_settings s WHERE s.target_kind = k) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/settings', 'invalid', 'One row per known kind.')));
    END IF;
    seen := seen || k;
    UPDATE public.lock_exception_settings SET enabled = coalesce(en, false), rev = rev + 1, updated_by = public.app_actor(), updated_at = now()
      WHERE target_kind = k AND enabled IS DISTINCT FROM coalesce(en, false);
  END LOOP;
  PERFORM public.log_audit_write('lock_exception_settings', 'lock_settings', 'exceptions', before, public.lock_exception_settings_json(), btrim(p_reason));
  RETURN public.lock_exception_settings_json();
END $$;

-- Writers: call the exception check before the lock check, in the four Warehouse writers only. Deletes and cancels are never excepted.
DO $$
DECLARE def text; spec record;
BEGIN
  FOR spec IN SELECT * FROM (VALUES
    ('public.admin_save_warehouse_item(uuid,jsonb,text,integer)',        'PERFORM public.calc_require_reason(p_reason);', E'\n  PERFORM public.lock_exception_check(''wh_item'', p_id, p_patch, false);'),
    ('public.admin_save_warehouse_item_custom(uuid,jsonb,text,integer)', 'PERFORM public.calc_require_reason(p_reason);', E'\n  PERFORM public.lock_exception_check(''wh_item'', p_id, p_patch, false);'),
    ('public.wh_create_movement(text,uuid,jsonb,jsonb)',                 NULL, E'\n  PERFORM public.lock_exception_check(''wh_movement'', NULL, p_data, false);'),
    ('public.wh_create_quarantine_exit(text,jsonb,jsonb)',               NULL, E'\n  PERFORM public.lock_exception_check(''wh_movement'', NULL, p_data, false);')
  ) v(fn, anchor, line) LOOP
    def := pg_get_functiondef(spec.fn::regprocedure);
    IF position('lock_exception_check' IN def) = 0 THEN
      IF spec.anchor IS NOT NULL THEN
        IF position(spec.anchor IN def) = 0 THEN RAISE EXCEPTION '%: anchor not found', spec.fn; END IF;
        def := overlay(def PLACING spec.anchor || spec.line FROM position(spec.anchor IN def) FOR length(spec.anchor));
      ELSE
        IF position(E'\nBEGIN' IN def) = 0 THEN RAISE EXCEPTION '%: BEGIN not found', spec.fn; END IF;
        def := overlay(def PLACING E'\nBEGIN' || spec.line FROM position(E'\nBEGIN' IN def) FOR 6);
      END IF;
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  ALTER TABLE lock_exceptions OWNER TO pmis_definer;
  ALTER TABLE lock_exception_settings OWNER TO pmis_definer;
  ALTER FUNCTION lock_target_is_locked(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION lock_exception_require(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION lock_exception_set(text, uuid, text, uuid, text[], boolean, text) OWNER TO pmis_definer;
  ALTER FUNCTION lock_exception_list(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION lock_exception_fields_for(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION lock_exception_check(text, uuid, jsonb, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION copy_lock_state(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION lock_copy_assert(text, uuid, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION lock_exception_settings_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_save_lock_exception_settings(jsonb, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION lock_target_is_locked(text, uuid), lock_exception_require(text, uuid), lock_exception_set(text, uuid, text, uuid, text[], boolean, text), lock_exception_list(text, uuid), lock_exception_fields_for(text, uuid), lock_exception_check(text, uuid, jsonb, boolean), copy_lock_state(text, uuid), lock_copy_assert(text, uuid, uuid), lock_exception_settings_json(), admin_save_lock_exception_settings(jsonb, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION lock_target_is_locked(text, uuid), lock_exception_require(text, uuid), lock_exception_set(text, uuid, text, uuid, text[], boolean, text), lock_exception_list(text, uuid), lock_exception_fields_for(text, uuid), lock_exception_check(text, uuid, jsonb, boolean), copy_lock_state(text, uuid), lock_copy_assert(text, uuid, uuid), lock_exception_settings_json(), admin_save_lock_exception_settings(jsonb, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON lock_exceptions, lock_exception_settings TO pmis_app;
    GRANT EXECUTE ON FUNCTION lock_target_is_locked(text, uuid), lock_exception_list(text, uuid), lock_exception_fields_for(text, uuid), lock_exception_check(text, uuid, jsonb, boolean), copy_lock_state(text, uuid), lock_copy_assert(text, uuid, uuid), lock_exception_settings_json() TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): KEEP, like the lock stores themselves. Patched in place (0345 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''lock_exceptions''' IN def) = 0 THEN
    IF position('''user_sessions''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''user_sessions''', '''user_sessions'', ''lock_exceptions'', ''lock_exception_settings''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.lock_exceptions, public.lock_exception_settings TO pmis_reset_owner;
