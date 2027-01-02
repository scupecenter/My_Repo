-- 202701021245_presence_suggestions (contract 0.15.10461, C4-5): collaboration on a locked record — presence indicator + suggestions mode.
-- Depends on L4-1 only through its specified interfaces: the five record kinds (site/company/task/snag/document), the lock stores
-- entity_locks (0565) and record_locks (L4-1, when it lands), and the administer-per-scope right (decision m-3). Works before L4-1
-- lands: the record_locks half is read through dynamic SQL and the right falls back to System Admin until record_lock_require exists.
-- Additive. No table moves, no data moves, no access widening. Presence is display only: it never blocks anyone and never replaces
-- the governance lock; suggestions never change a locked record directly — only an accepted suggestion writes, as a system write.
--   1. Presence (extends 0345, it does not replace it): the five record kinds join 'record' and 'task' in record_edit_presence; a
--      heartbeat can now name the field being edited (editing_field) and hide the caller's own presence (hidden). The list shows the
--      other current editors with the field each one edits. The new kinds need presence_enabled (record_presence_settings, off by
--      default); the old kinds keep working exactly as before.
--   2. edit_presence_state(kind, id): the lock state of the record (locked, reason, who, when) for the early warning: an editor who
--      opens a form while the record is being locked sees the lock before saving, and keeps their draft (m-8 in L4-2).
--   3. record_suggestions: one pending suggestion per (record, field, suggester). A suggestion names the record, the field, the proposed
--      value, the suggester and a reason. Accepting applies the value as a system write through the guard (the decider's right is
--      checked first; a System Admin is exempt as always); rejecting and withdrawing only change the state. If the lock is lifted, the
--      pending suggestions are voided (decision recorded in the spec; the void runs in suggestion_list and in the decide path).
--   4. Notifications: a new suggestion and every decision notify the lock owner and the suggester with kind 'followed_change' (no new
--      notification kind). Followers are notified the same way when the follow store is present with (user_id, entity_type, entity_id);
--      when it is not, only the lock owner and the suggester are notified and the reason is in the comment below.
--   5. record_presence_settings: one row (presence_enabled off by default, idle_seconds 60). Reader record_presence_settings_json(),
--      writer admin_save_record_presence_settings(settings, reason, version) with reason, audit and If-Match.
--   6. Data reset: record_suggestions and record_presence_settings are KEEP (governance data, like the locks themselves).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Presence on the five record kinds
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE record_edit_presence ADD COLUMN IF NOT EXISTS editing_field text;
ALTER TABLE record_edit_presence ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'record_edit_presence_entity_kind_check') THEN
    ALTER TABLE record_edit_presence DROP CONSTRAINT record_edit_presence_entity_kind_check;
  END IF;
  ALTER TABLE record_edit_presence ADD CONSTRAINT record_edit_presence_entity_kind_check
    CHECK (entity_kind IN ('record', 'task', 'site', 'company', 'snag', 'document'));
END $$;

-- The lock state of a record, for the early warning. Both stores are read through dynamic SQL: record_locks may not exist yet.
CREATE OR REPLACE FUNCTION presence_lock_state(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record;
BEGIN
  SELECT l.reason, l.locked_by, l.locked_at INTO r FROM public.entity_locks l
    WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL;
  IF FOUND THEN
    RETURN jsonb_build_object('locked', true, 'reason', r.reason,
      'locked_by', (SELECT u.display_name FROM public.users u WHERE u.id = r.locked_by), 'locked_at', r.locked_at);
  END IF;
  IF to_regclass('public.record_locks') IS NOT NULL THEN
    EXECUTE 'SELECT l.reason, l.locked_by, l.locked_at FROM public.record_locks l WHERE l.target_kind = $1 AND l.target_id = $2 AND l.unlocked_at IS NULL'
      INTO r USING p_kind, p_id;
    IF FOUND THEN
      RETURN jsonb_build_object('locked', true, 'reason', r.reason,
        'locked_by', (SELECT u.display_name FROM public.users u WHERE u.id = r.locked_by), 'locked_at', r.locked_at);
    END IF;
  END IF;
  RETURN jsonb_build_object('locked', false, 'reason', NULL, 'locked_by', NULL, 'locked_at', NULL);
END $$;

CREATE OR REPLACE FUNCTION edit_presence_state(p_kind text, p_entity uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.presence_lock_state(p_kind, p_entity)
$$;

-- The heartbeat (0345, replaced): the new kinds need presence_enabled; the old kinds are unchanged.
CREATE OR REPLACE FUNCTION edit_presence_ping(p_kind text, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  PERFORM public.arc19_caller_check('edit_presence_ping');
  IF p_kind IN ('site', 'company', 'snag', 'document') AND NOT coalesce((SELECT s.presence_enabled FROM public.record_presence_settings s WHERE s.id = 1), false) THEN
    PERFORM public.wf_err('feature_off', jsonb_build_object('detail', 'Presence on records is off.'));
  END IF;
  DELETE FROM public.record_edit_presence p WHERE p.seen_at < now() - interval '2 minutes';
  INSERT INTO public.record_edit_presence (user_id, entity_kind, entity_id) VALUES (a, p_kind, p_entity)
  ON CONFLICT (user_id, entity_kind, entity_id) DO UPDATE SET seen_at = now();
  RETURN jsonb_build_object('ok', true);
END $$;

-- The heartbeat with the field being edited (NULL clears the field).
CREATE OR REPLACE FUNCTION edit_presence_ping_field(p_kind text, p_entity uuid, p_field text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  PERFORM public.arc19_caller_check('edit_presence_ping_field');
  PERFORM public.edit_presence_ping(p_kind, p_entity);
  UPDATE public.record_edit_presence SET editing_field = nullif(btrim(p_field), ''), seen_at = now()
    WHERE user_id = a AND entity_kind = p_kind AND entity_id = p_entity;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Hide (or show again) the caller's own presence on this record.
CREATE OR REPLACE FUNCTION edit_presence_hide(p_kind text, p_entity uuid, p_hidden boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  PERFORM public.arc19_caller_check('edit_presence_hide');
  INSERT INTO public.record_edit_presence (user_id, entity_kind, entity_id, hidden) VALUES (a, p_kind, p_entity, p_hidden)
  ON CONFLICT (user_id, entity_kind, entity_id) DO UPDATE SET hidden = p_hidden, seen_at = now();
  RETURN jsonb_build_object('ok', true, 'hidden', p_hidden);
END $$;

-- The other current editors (0345, replaced): now with the field each one edits; hidden rows are never listed.
CREATE OR REPLACE FUNCTION edit_presence_list(p_kind text, p_entity uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'display_name', u.display_name, 'employee_id', btrim(u.employee_id), 'since', p.started_at, 'editing_field', p.editing_field) ORDER BY p.started_at), '[]'::jsonb)
  FROM public.record_edit_presence p JOIN public.users u ON u.id = p.user_id
  WHERE p.entity_kind = p_kind AND p.entity_id = p_entity AND p.user_id <> public.sv_actor() AND p.seen_at > now() - interval '2 minutes' AND NOT p.hidden
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Suggestions on a locked record
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE record_suggestions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_kind     text NOT NULL CHECK (target_kind IN ('site', 'company', 'task', 'snag', 'document')),
  target_id       uuid NOT NULL,
  field_code      text NOT NULL CHECK (char_length(field_code) BETWEEN 1 AND 64),
  proposed_value  jsonb NOT NULL,
  reason          text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  suggested_by    uuid NOT NULL,
  suggested_at    timestamptz NOT NULL DEFAULT now(),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'withdrawn', 'void')),
  decided_by      uuid,
  decided_at      timestamptz,
  decision_reason text,
  applied_value   jsonb,
  CONSTRAINT record_suggestions_decide_pair CHECK ((status = 'pending') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX record_suggestions_pending_idx ON record_suggestions (target_kind, target_id, field_code, suggested_by) WHERE status = 'pending';
CREATE INDEX record_suggestions_target_idx ON record_suggestions (target_kind, target_id, suggested_at DESC);

CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON record_suggestions FOR EACH ROW EXECUTE FUNCTION reg_backstop();

-- The right to decide a suggestion: the same right as locking the target (record_lock_require when L4-1 has landed,
-- System Admin until then). Assumed signature: record_lock_require(text, uuid).
CREATE OR REPLACE FUNCTION suggestion_require(p_kind text, p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'record_lock_require') THEN
    PERFORM public.record_lock_require(p_kind, p_id);
  ELSIF NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin decides suggestions on this record until the record-lock right lands.'));
  END IF;
END $$;

-- Notify the lock owner, the suggester and (when the follow store is present) the followers. No new notification kind:
-- everything goes out as 'followed_change'. The followers lookup is defensive: if the follow store is absent or shaped
-- differently, the lock owner and the suggester are still notified and the followers are skipped.
CREATE OR REPLACE FUNCTION suggestion_notify(p_kind text, p_id uuid, p_suggester uuid, p_title text, p_body text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE owner uuid; targets uuid[]; followers uuid[];
BEGIN
  PERFORM public.arc19_caller_check('suggestion_notify');
  IF to_regclass('public.notifications') IS NULL THEN RETURN; END IF;
  owner := (SELECT l.locked_by FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL);
  IF owner IS NULL AND to_regclass('public.record_locks') IS NOT NULL THEN
    EXECUTE 'SELECT l.locked_by FROM public.record_locks l WHERE l.target_kind = $1 AND l.target_id = $2 AND l.unlocked_at IS NULL'
      INTO owner USING p_kind, p_id;
  END IF;
  targets := ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[owner, p_suggester]) x WHERE x IS NOT NULL);
  BEGIN
    IF to_regclass('public.follows') IS NOT NULL AND EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'follows' AND column_name IN ('user_id', 'entity_type', 'entity_id')
        GROUP BY table_name HAVING count(*) = 3) THEN
      EXECUTE 'SELECT coalesce(array_agg(DISTINCT f.user_id), ARRAY[]::uuid[]) FROM public.follows f WHERE f.entity_type = $1 AND f.entity_id = $2'
        INTO followers USING p_kind, p_id;
      targets := ARRAY(SELECT DISTINCT x FROM unnest(targets || followers) x WHERE x IS NOT NULL);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    targets := ARRAY(SELECT DISTINCT x FROM unnest(ARRAY[owner, p_suggester]) x WHERE x IS NOT NULL);
  END;
  INSERT INTO public.notifications (user_id, kind, title, body, link, entity_type, entity_id)
    SELECT t, 'followed_change', p_title, p_body, NULL, p_kind, p_id FROM unnest(targets) t;
END $$;

CREATE OR REPLACE FUNCTION suggestion_create(p_kind text, p_id uuid, p_field text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); s public.record_suggestions%ROWTYPE;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind NOT IN ('site', 'company', 'task', 'snag', 'document') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'Suggestions are for the five record kinds.')));
  END IF;
  IF coalesce(btrim(p_field), '') = '' OR char_length(p_field) > 64 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/field', 'invalid', 'A field code of 1 to 64 characters.')));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF p_value IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/value', 'required', 'A proposed value is required.')));
  END IF;
  IF NOT coalesce((SELECT (public.presence_lock_state(p_kind, p_id) ->> 'locked')::boolean), false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Suggestions are only for a locked record. This record is not locked — edit it directly.'));
  END IF;
  INSERT INTO public.record_suggestions (target_kind, target_id, field_code, proposed_value, reason, suggested_by)
    VALUES (p_kind, p_id, btrim(p_field), p_value, btrim(p_reason), actor) RETURNING * INTO s;
  PERFORM public.log_audit_write('record_suggestion', p_kind, p_id::text,
    jsonb_build_object('suggestion', NULL), jsonb_build_object('suggestion', s.id, 'field', s.field_code, 'status', 'pending'), btrim(p_reason));
  PERFORM public.suggestion_notify(p_kind, p_id, actor, 'A change was suggested on a locked record',
    'A change to ' || s.field_code || ' was suggested with the reason: ' || btrim(p_reason));
  RETURN jsonb_build_object('id', s.id, 'kind', p_kind, 'target_id', p_id, 'field', s.field_code, 'status', 'pending');
END $$;

CREATE OR REPLACE FUNCTION suggestion_list(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.suggested_at DESC), '[]'::jsonb) FROM (
    SELECT s.id::text AS id, s.field_code AS field, s.proposed_value AS value, s.reason, s.status,
      s.suggested_at::text AS suggested_at,
      (SELECT u.display_name FROM public.users u WHERE u.id = s.suggested_by) AS suggested_by,
      (SELECT u.display_name FROM public.users u WHERE u.id = s.decided_by) AS decided_by,
      s.decided_at::text AS decided_at, s.decision_reason, s.applied_value AS applied_value
    FROM public.record_suggestions s WHERE s.target_kind = p_kind AND s.target_id = p_id
  ) x
$$;

-- The target tables of the five record kinds (L4-1 spec): a suggestion applies to a real column of the real table.
CREATE OR REPLACE FUNCTION suggestion_target_table(p_kind text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_kind WHEN 'site' THEN 'sites' WHEN 'company' THEN 'external_parties' WHEN 'task' THEN 'task_instances'
    WHEN 'snag' THEN 'snags' WHEN 'document' THEN 'document_slots' END
$$;

CREATE OR REPLACE FUNCTION suggestion_decide(p_id uuid, p_accept boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); s public.record_suggestions%ROWTYPE;
  tbl text; coltype text; before jsonb; after jsonb; old_actor text; val text; found boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.record_suggestions WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The suggestion does not exist.')); END IF;
  IF s.status <> 'pending' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This suggestion was already decided.')); END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF NOT coalesce((SELECT (public.presence_lock_state(s.target_kind, s.target_id) ->> 'locked')::boolean), false) THEN
    PERFORM public.suggestion_void_on_unlock(s.target_kind, s.target_id);
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The lock was lifted, so this suggestion is void. Edit the record directly.'));
  END IF;
  PERFORM public.suggestion_require(s.target_kind, s.target_id);
  IF NOT p_accept THEN
    UPDATE public.record_suggestions SET status = 'rejected', decided_by = actor, decided_at = now(), decision_reason = btrim(p_reason) WHERE id = p_id;
    PERFORM public.log_audit_write('record_suggestion_reject', s.target_kind, s.target_id::text,
      jsonb_build_object('suggestion', s.id, 'status', 'pending'), jsonb_build_object('suggestion', s.id, 'status', 'rejected'), btrim(p_reason));
    PERFORM public.suggestion_notify(s.target_kind, s.target_id, s.suggested_by, 'A suggestion was rejected',
      'The suggestion to change ' || s.field_code || ' was rejected: ' || btrim(p_reason));
    RETURN jsonb_build_object('id', s.id, 'status', 'rejected');
  END IF;
  -- Accept: apply the value as a system write through the guard. The guard exempts writes with no signed-in actor, so the
  -- actor is cleared for the single UPDATE and restored at once; the audit row still names the decider.
  tbl := public.suggestion_target_table(s.target_kind);
  SELECT c.udt_name INTO coltype FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name = tbl AND c.column_name = s.field_code;
  IF coltype IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/field', 'not_in_list', 'The field is not a column of this record.')));
  END IF;
  IF coltype IN ('_text', '_int4', '_int8', '_uuid', '_bool', '_timestamptz', '_numeric', '_jsonb') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/field', 'invalid', 'Array fields cannot be suggested.')));
  END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE id = $1)', tbl) INTO found USING s.target_id;
  IF NOT found THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist.')); END IF;
  EXECUTE format('SELECT to_jsonb(%I) FROM %I WHERE id = $1', s.field_code, tbl) INTO before USING s.target_id;
  old_actor := current_setting('app.user_id', true);
  PERFORM set_config('app.user_id', '', true);
  BEGIN
    IF coltype = 'jsonb' THEN
      EXECUTE format('UPDATE %I SET %I = $2 WHERE id = $1', tbl, s.field_code) USING s.target_id, s.proposed_value;
    ELSE
      val := s.proposed_value #>> '{}';
      EXECUTE format('UPDATE %I SET %I = ($2)::%I WHERE id = $1', tbl, s.field_code, coltype) USING s.target_id, val;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('app.user_id', old_actor, true);
    RAISE;
  END;
  PERFORM set_config('app.user_id', old_actor, true);
  EXECUTE format('SELECT to_jsonb(%I) FROM %I WHERE id = $1', s.field_code, tbl) INTO after USING s.target_id;
  UPDATE public.record_suggestions SET status = 'accepted', decided_by = actor, decided_at = now(), decision_reason = btrim(p_reason), applied_value = s.proposed_value WHERE id = p_id;
  PERFORM public.log_audit_write('record_suggestion_accept', s.target_kind, s.target_id::text,
    jsonb_build_object('field', s.field_code, 'value', before), jsonb_build_object('field', s.field_code, 'value', after), btrim(p_reason));
  PERFORM public.suggestion_notify(s.target_kind, s.target_id, s.suggested_by, 'A suggestion was accepted',
    'The suggestion to change ' || s.field_code || ' was accepted: ' || btrim(p_reason));
  RETURN jsonb_build_object('id', s.id, 'status', 'accepted', 'field', s.field_code, 'value', after);
END $$;

CREATE OR REPLACE FUNCTION suggestion_withdraw(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); s public.record_suggestions%ROWTYPE;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.record_suggestions WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The suggestion does not exist.')); END IF;
  IF s.status <> 'pending' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This suggestion was already decided.')); END IF;
  IF s.suggested_by <> actor AND NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the suggester or a System Admin withdraws a suggestion.'));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  UPDATE public.record_suggestions SET status = 'withdrawn', decided_by = actor, decided_at = now(), decision_reason = btrim(p_reason) WHERE id = p_id;
  PERFORM public.log_audit_write('record_suggestion_withdraw', s.target_kind, s.target_id::text,
    jsonb_build_object('suggestion', s.id, 'status', 'pending'), jsonb_build_object('suggestion', s.id, 'status', 'withdrawn'), btrim(p_reason));
  RETURN jsonb_build_object('id', s.id, 'status', 'withdrawn');
END $$;

-- A lock lifted voids the pending suggestions (the record is editable again, so suggestions are moot). Called from the
-- list path by the API and from the decide path: a suggestion on an unlocked record cannot be decided.
CREATE OR REPLACE FUNCTION suggestion_void_on_unlock(p_kind text, p_id uuid) RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH v AS (
    UPDATE public.record_suggestions SET status = 'void', decided_at = now(), decision_reason = 'The lock was lifted.'
    WHERE target_kind = p_kind AND target_id = p_id AND status = 'pending'
    RETURNING 1
  ) SELECT count(*)::integer FROM v
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Presence settings (one row)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE record_presence_settings (
  id               integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  presence_enabled boolean NOT NULL DEFAULT false,
  idle_seconds     integer NOT NULL DEFAULT 60 CHECK (idle_seconds BETWEEN 15 AND 600),
  rev              integer NOT NULL DEFAULT 1,
  updated_by       uuid,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
INSERT INTO record_presence_settings (id, presence_enabled, idle_seconds) VALUES (1, false, 60) ON CONFLICT (id) DO NOTHING;

CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON record_presence_settings FOR EACH ROW EXECUTE FUNCTION reg_backstop();

CREATE OR REPLACE FUNCTION record_presence_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('presence_enabled', s.presence_enabled, 'idle_seconds', s.idle_seconds, 'version', s.rev)
  FROM public.record_presence_settings s WHERE s.id = 1
$$;

CREATE OR REPLACE FUNCTION admin_save_record_presence_settings(p_enabled boolean, p_idle_seconds integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before jsonb;
BEGIN
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes presence settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  before := public.record_presence_settings_json();
  IF p_version IS NOT NULL AND p_version <> (before ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The settings changed since you read them.')); END IF;
  IF p_idle_seconds IS NOT NULL AND (p_idle_seconds < 15 OR p_idle_seconds > 600) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/idle_seconds', 'invalid', 'Idle seconds are 15 to 600.')));
  END IF;
  UPDATE public.record_presence_settings SET presence_enabled = coalesce(p_enabled, presence_enabled),
    idle_seconds = coalesce(p_idle_seconds, idle_seconds), rev = rev + 1, updated_by = public.app_actor(), updated_at = now() WHERE id = 1;
  PERFORM public.log_audit_write('record_presence_settings', 'lock_settings', 'presence', before, public.record_presence_settings_json(), btrim(p_reason));
  RETURN public.record_presence_settings_json();
END $$;

DO $$
BEGIN
  ALTER TABLE record_suggestions OWNER TO sham_definer;
  ALTER TABLE record_presence_settings OWNER TO sham_definer;
  ALTER FUNCTION presence_lock_state(text, uuid) OWNER TO sham_definer;
  ALTER FUNCTION edit_presence_state(text, uuid) OWNER TO sham_definer;
  ALTER FUNCTION edit_presence_ping(text, uuid) OWNER TO sham_definer;
  ALTER FUNCTION edit_presence_ping_field(text, uuid, text) OWNER TO sham_definer;
  ALTER FUNCTION edit_presence_hide(text, uuid, boolean) OWNER TO sham_definer;
  ALTER FUNCTION edit_presence_list(text, uuid) OWNER TO sham_definer;
  ALTER FUNCTION suggestion_require(text, uuid) OWNER TO sham_definer;
  ALTER FUNCTION suggestion_notify(text, uuid, uuid, text, text) OWNER TO sham_definer;
  ALTER FUNCTION suggestion_create(text, uuid, text, jsonb, text) OWNER TO sham_definer;
  ALTER FUNCTION suggestion_list(text, uuid) OWNER TO sham_definer;
  ALTER FUNCTION suggestion_target_table(text) OWNER TO sham_definer;
  ALTER FUNCTION suggestion_decide(uuid, boolean, text) OWNER TO sham_definer;
  ALTER FUNCTION suggestion_withdraw(uuid, text) OWNER TO sham_definer;
  ALTER FUNCTION suggestion_void_on_unlock(text, uuid) OWNER TO sham_definer;
  ALTER FUNCTION record_presence_settings_json() OWNER TO sham_definer;
  ALTER FUNCTION admin_save_record_presence_settings(boolean, integer, text, integer) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION presence_lock_state(text, uuid), edit_presence_state(text, uuid), edit_presence_ping(text, uuid), edit_presence_ping_field(text, uuid, text), edit_presence_hide(text, uuid, boolean), edit_presence_list(text, uuid), suggestion_require(text, uuid), suggestion_notify(text, uuid, uuid, text, text), suggestion_create(text, uuid, text, jsonb, text), suggestion_list(text, uuid), suggestion_target_table(text), suggestion_decide(uuid, boolean, text), suggestion_withdraw(uuid, text), suggestion_void_on_unlock(text, uuid), record_presence_settings_json(), admin_save_record_presence_settings(boolean, integer, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION presence_lock_state(text, uuid), edit_presence_state(text, uuid), edit_presence_ping(text, uuid), edit_presence_ping_field(text, uuid, text), edit_presence_hide(text, uuid, boolean), edit_presence_list(text, uuid), suggestion_require(text, uuid), suggestion_notify(text, uuid, uuid, text, text), suggestion_create(text, uuid, text, jsonb, text), suggestion_list(text, uuid), suggestion_target_table(text), suggestion_decide(uuid, boolean, text), suggestion_withdraw(uuid, text), suggestion_void_on_unlock(text, uuid), record_presence_settings_json(), admin_save_record_presence_settings(boolean, integer, text, integer) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT ON record_suggestions, record_presence_settings TO sham_app;
    GRANT EXECUTE ON FUNCTION presence_lock_state(text, uuid), edit_presence_state(text, uuid), edit_presence_ping(text, uuid), edit_presence_ping_field(text, uuid, text), edit_presence_hide(text, uuid, boolean), edit_presence_list(text, uuid), suggestion_list(text, uuid), suggestion_target_table(text), record_presence_settings_json() TO sham_app;
  END IF;
END $$;

-- Data reset coverage (0152): KEEP, like the locks themselves. Patched in place (0345 pattern), never redefined.
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021245_presence_suggestions).
SELECT public.cat_reset_table_upsert('record_suggestions', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021245_presence_suggestions)');
SELECT public.cat_reset_table_upsert('record_presence_settings', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021245_presence_suggestions)');
GRANT SELECT, UPDATE ON public.record_suggestions, public.record_presence_settings TO sham_reset_owner;

-- ARC-08: row-level security on the new table(s) in the same migration (202701021245_presence_suggestions); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.record_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.record_suggestions FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.record_suggestions FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.record_presence_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.record_presence_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.record_presence_settings FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
