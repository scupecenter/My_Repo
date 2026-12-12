-- 10462_structural_locks (contract 0.15.10462, C4-6): structural locks — a list/view-level lock and a program/portfolio-level lock.
-- Depends on L4-1 only through its specified interfaces: the lock stores (entity_locks, 0565), the one read model (locks_open, 4814),
-- the administer-per-scope right (decision m-3) and the five record kinds. Works before L4-1 lands; the program and portfolio
-- targets are new kinds of the extended store and do not need a program table to exist yet (a lock on a target that does not exist
-- yet is ignored by the screen, as in 0565).
-- Additive. No table moves, no data moves, no access widening.
--   1. view_locks: a freeze of a list/view STRUCTURE (columns, order, filters) — never of its records. Records stay editable while
--      the structure is frozen. One open lock per (kind, key); the frozen scope is {columns, order, filters}, all true by default.
--      Kinds: saved_view (a user's saved view), register_view (a register view), list (a list catalogue entry).
--   2. view_lock_set / view_lock_list / view_lock_check: manage, list and enforce. A structure change on a locked view is refused
--      with 403 register_locked; a record write is never refused by a view lock. Managing a view lock needs the list-administer
--      right when its door exists (view_administer_require), System Admin until then.
--   3. Program/portfolio freeze: 'program' and 'portfolio' join the target kinds of entity_locks (the CHECK is widened in place).
--      The door is the existing ent_lock_set through program_lock_set, with program_lock_require (portfolio-board administer when
--      its door exists, System Admin until then). Scope decision, recorded: the freeze FLOWS DOWN (cascade, on by default) — a
--      frozen program blocks creating projects under it and freezes its projects, gates and baselines; program_child_locked is the
--      call project writers make. The program and portfolio locks show in locks_open through entity_locks, as every other lock does.
--   4. locks_open (4814) gains a fifth leg: view_locks as kind 'view_structure', so the central list shows every open lock.
--   5. structural_lock_settings: view_locks off, program_locks off, program_cascade on (the cascade default). Reader
--      structural_lock_settings_json(), writer admin_save_structural_lock_settings(settings, reason, version) with reason, audit
--      and If-Match.
--   6. Data reset: view_locks and structural_lock_settings are KEEP (governance data, like the locks themselves).

CREATE TABLE view_locks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  view_kind     text NOT NULL CHECK (view_kind IN ('saved_view', 'register_view', 'list')),
  view_key      text NOT NULL CHECK (char_length(btrim(view_key)) BETWEEN 1 AND 200),
  scope         jsonb NOT NULL DEFAULT '{"columns": true, "order": true, "filters": true}'::jsonb,
  reason        text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  locked_by     uuid NOT NULL,
  locked_at     timestamptz NOT NULL DEFAULT now(),
  unlocked_by   uuid,
  unlocked_at   timestamptz,
  unlock_reason text,
  CONSTRAINT view_locks_unlock_pair CHECK ((unlocked_at IS NULL) = (unlocked_by IS NULL))
);
CREATE UNIQUE INDEX view_locks_open_idx ON view_locks (view_kind, view_key) WHERE unlocked_at IS NULL;

CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON view_locks FOR EACH ROW EXECUTE FUNCTION reg_backstop();

CREATE TABLE structural_lock_settings (
  key       text PRIMARY KEY CHECK (key IN ('view_locks', 'program_locks', 'program_cascade')),
  enabled   boolean NOT NULL DEFAULT false,
  rev       integer NOT NULL DEFAULT 1,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO structural_lock_settings (key, enabled) VALUES ('view_locks', false), ('program_locks', false), ('program_cascade', true)
ON CONFLICT (key) DO NOTHING;

CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON structural_lock_settings FOR EACH ROW EXECUTE FUNCTION reg_backstop();

-- Widen the entity_locks kinds with program and portfolio (in place; the 0565 CHECK is replaced, the table is untouched).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entity_locks_target_kind_check') THEN
    ALTER TABLE entity_locks DROP CONSTRAINT entity_locks_target_kind_check;
  END IF;
  ALTER TABLE entity_locks ADD CONSTRAINT entity_locks_target_kind_check
    CHECK (target_kind IN ('wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'program', 'portfolio'));
END $$;

-- The right to manage a view lock: the list-administer door when it exists, System Admin until then.
CREATE OR REPLACE FUNCTION view_lock_require(p_kind text, p_key text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'view_administer_require') THEN
    EXECUTE 'SELECT public.view_administer_require($1, $2)' USING p_kind, p_key;
  ELSIF NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin locks a list structure until the list-administer right lands.'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION view_lock_set(p_kind text, p_key text, p_scope jsonb, p_locked boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); was boolean; scope jsonb;
BEGIN
  PERFORM public.view_lock_require(p_kind, p_key);
  IF p_kind NOT IN ('saved_view', 'register_view', 'list') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'A view lock is for a saved view, a register view or a list.')));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF NOT coalesce((SELECT s.enabled FROM public.structural_lock_settings s WHERE s.key = 'view_locks'), false) THEN
    PERFORM public.wf_err('feature_off', jsonb_build_object('detail', 'List structure locks are off.'));
  END IF;
  scope := jsonb_build_object('columns', coalesce((p_scope ->> 'columns')::boolean, true),
    'order', coalesce((p_scope ->> 'order')::boolean, true), 'filters', coalesce((p_scope ->> 'filters')::boolean, true));
  was := EXISTS (SELECT 1 FROM public.view_locks l WHERE l.view_kind = p_kind AND l.view_key = p_key AND l.unlocked_at IS NULL);
  IF p_locked AND was THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This list structure is already locked.')); END IF;
  IF NOT p_locked AND NOT was THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This list structure is not locked.')); END IF;
  IF p_locked THEN
    INSERT INTO public.view_locks (view_kind, view_key, scope, reason, locked_by) VALUES (p_kind, p_key, scope, btrim(p_reason), actor);
  ELSE
    UPDATE public.view_locks SET unlocked_by = actor, unlocked_at = now(), unlock_reason = btrim(p_reason)
      WHERE view_kind = p_kind AND view_key = p_key AND unlocked_at IS NULL;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_locked THEN 'view_lock' ELSE 'view_unlock' END, p_kind, p_key,
    jsonb_build_object('locked', was), jsonb_build_object('locked', p_locked, 'scope', scope), btrim(p_reason));
  RETURN jsonb_build_object('kind', p_kind, 'key', p_key, 'locked', p_locked, 'scope', scope);
END $$;

CREATE OR REPLACE FUNCTION view_lock_list(p_kind text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.locked_at DESC), '[]'::jsonb) FROM (
    SELECT l.id::text AS id, l.view_kind AS kind, l.view_key AS key, l.scope, l.reason, l.locked_at::text AS locked_at,
      (SELECT u.display_name FROM public.users u WHERE u.id = l.locked_by) AS locked_by
    FROM public.view_locks l WHERE l.unlocked_at IS NULL AND (p_kind IS NULL OR l.view_kind = p_kind) ORDER BY l.locked_at DESC LIMIT 500
  ) x
$$;

-- Refuses a STRUCTURE change on a locked view (403 register_locked). A record write is never refused by a view lock.
-- p_change names the parts being changed, e.g. {"columns": true}; an empty change passes.
CREATE OR REPLACE FUNCTION view_lock_check(p_kind text, p_key text, p_change jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE l public.view_locks%ROWTYPE; part text;
BEGIN
  IF public.app_user_is_system_admin(public.app_actor()) THEN RETURN; END IF;
  SELECT * INTO l FROM public.view_locks WHERE view_kind = p_kind AND view_key = p_key AND unlocked_at IS NULL;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_change IS NULL OR jsonb_typeof(p_change) <> 'object' THEN RETURN; END IF;
  FOR part IN SELECT jsonb_object_keys(p_change) LOOP
    IF coalesce((l.scope ->> part)::boolean, false) THEN
      PERFORM public.wf_err('register_locked', jsonb_build_object('detail', 'This list structure is locked. Only a System Admin can change it, or it must be unlocked first.',
        'errors', public.reg_err_item('/' || part, 'register_locked', 'This part of the structure is locked.')));
    END IF;
  END LOOP;
END $$;

-- The right to freeze a program or a portfolio: the portfolio-board door when it exists, System Admin until then.
CREATE OR REPLACE FUNCTION program_lock_require(p_kind text, p_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'portfolio_board_require') THEN
    EXECUTE 'SELECT public.portfolio_board_require($1, $2)' USING p_kind, p_id;
  ELSIF NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin freezes a program or portfolio until the portfolio-board right lands.'));
  END IF;
END $$;

-- Freeze (or lift) a program or portfolio through the extended store. The program table may not exist yet: a lock on a target
-- that does not exist yet is ignored by the screen, as in 0565 — the freeze activates when the program lands.
CREATE OR REPLACE FUNCTION program_lock_set(p_kind text, p_id uuid, p_locked boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); was boolean;
BEGIN
  IF p_kind NOT IN ('program', 'portfolio') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'A program freeze is for a program or a portfolio.')));
  END IF;
  PERFORM public.program_lock_require(p_kind, p_id);
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF NOT coalesce((SELECT s.enabled FROM public.structural_lock_settings s WHERE s.key = 'program_locks'), false) THEN
    PERFORM public.wf_err('feature_off', jsonb_build_object('detail', 'Program and portfolio locks are off.'));
  END IF;
  was := EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL);
  IF p_locked AND was THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This program is already frozen.')); END IF;
  IF NOT p_locked AND NOT was THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This program is not frozen.')); END IF;
  IF p_locked THEN
    INSERT INTO public.entity_locks (target_kind, target_id, reason, locked_by) VALUES (p_kind, p_id, btrim(p_reason), actor);
  ELSE
    UPDATE public.entity_locks SET unlocked_by = actor, unlocked_at = now(), unlock_reason = btrim(p_reason)
      WHERE target_kind = p_kind AND target_id = p_id AND unlocked_at IS NULL;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_locked THEN 'program_lock' ELSE 'program_unlock' END, p_kind, p_id::text,
    jsonb_build_object('locked', was), jsonb_build_object('locked', p_locked), btrim(p_reason));
  RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'locked', p_locked);
END $$;

CREATE OR REPLACE FUNCTION program_lock_state(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL)
    THEN (SELECT jsonb_build_object('locked', true, 'reason', l.reason, 'locked_by',
      (SELECT u.display_name FROM public.users u WHERE u.id = l.locked_by), 'locked_at', l.locked_at,
      'cascade', coalesce((SELECT s.enabled FROM public.structural_lock_settings s WHERE s.key = 'program_cascade'), true))
      FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL)
    ELSE jsonb_build_object('locked', false, 'cascade', coalesce((SELECT s.enabled FROM public.structural_lock_settings s WHERE s.key = 'program_cascade'), true)) END
$$;

-- Is this child frozen by its program? Project, gate and baseline writers call this with the child's program id. The freeze
-- flows down only while the cascade is on (it is on by default); with the cascade off, only the program structure is frozen.
CREATE OR REPLACE FUNCTION program_child_locked(p_program_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT s.enabled FROM public.structural_lock_settings s WHERE s.key = 'program_cascade'), true)
    AND EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind IN ('program', 'portfolio') AND l.target_id = p_program_id AND l.unlocked_at IS NULL)
$$;

CREATE OR REPLACE FUNCTION structural_lock_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('settings', coalesce(jsonb_agg(jsonb_build_object('key', s.key, 'enabled', s.enabled) ORDER BY s.key), '[]'::jsonb),
    'version', (SELECT coalesce(sum(s.rev), 0)::integer FROM public.structural_lock_settings s))
  FROM public.structural_lock_settings s
$$;

CREATE OR REPLACE FUNCTION admin_save_structural_lock_settings(p_settings jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before jsonb; e jsonb; seen text[] := ARRAY[]::text[]; k text; en boolean;
BEGIN
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes structural lock settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  before := public.structural_lock_settings_json();
  IF p_version IS NOT NULL AND p_version <> (before ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The settings changed since you read them.')); END IF;
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/settings', 'invalid', 'A list of key settings.')));
  END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_settings) LOOP
    k := e ->> 'key'; en := (e ->> 'enabled')::boolean;
    IF k IS NULL OR k = ANY (seen) OR NOT EXISTS (SELECT 1 FROM public.structural_lock_settings s WHERE s.key = k) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/settings', 'invalid', 'One row per known key.')));
    END IF;
    seen := seen || k;
    UPDATE public.structural_lock_settings SET enabled = coalesce(en, false), rev = rev + 1, updated_by = public.app_actor(), updated_at = now()
      WHERE key = k AND enabled IS DISTINCT FROM coalesce(en, false);
  END LOOP;
  PERFORM public.log_audit_write('structural_lock_settings', 'lock_settings', 'structural', before, public.structural_lock_settings_json(), btrim(p_reason));
  RETURN public.structural_lock_settings_json();
END $$;

-- The one read model (4814) gains a fifth leg: view locks as kind 'view_structure', so the central list shows every open lock.
CREATE OR REPLACE VIEW locks_open WITH (security_invoker = true) AS
  SELECT 'register_record'::text AS kind, l.record_id::text AS target, l.register_key AS scope, l.reason, l.locked_by, l.locked_at FROM register_record_locks l WHERE l.unlocked_at IS NULL
  UNION ALL
  SELECT 'register_column', c.register_key || '.' || c.field_code, c.register_key, c.reason, c.locked_by, c.locked_at FROM register_column_locks c WHERE c.unlocked_at IS NULL
  UNION ALL
  SELECT e.target_kind, e.target_id::text, NULL, e.reason, e.locked_by, e.locked_at FROM entity_locks e WHERE e.unlocked_at IS NULL
  UNION ALL
  SELECT e.target_kind || '_column', e.target_kind || '.' || e.field_code, e.target_kind, e.reason, e.locked_by, e.locked_at FROM entity_column_locks e WHERE e.unlocked_at IS NULL
  UNION ALL
  SELECT 'view_structure', v.view_kind || '.' || v.view_key, v.view_kind, v.reason, v.locked_by, v.locked_at FROM view_locks v WHERE v.unlocked_at IS NULL;

DO $$
BEGIN
  ALTER TABLE view_locks OWNER TO pmis_definer;
  ALTER TABLE structural_lock_settings OWNER TO pmis_definer;
  ALTER FUNCTION view_lock_require(text, text) OWNER TO pmis_definer;
  ALTER FUNCTION view_lock_set(text, text, jsonb, boolean, text) OWNER TO pmis_definer;
  ALTER FUNCTION view_lock_list(text) OWNER TO pmis_definer;
  ALTER FUNCTION view_lock_check(text, text, jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION program_lock_require(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION program_lock_set(text, uuid, boolean, text) OWNER TO pmis_definer;
  ALTER FUNCTION program_lock_state(text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION program_child_locked(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION structural_lock_settings_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_save_structural_lock_settings(jsonb, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION view_lock_require(text, text), view_lock_set(text, text, jsonb, boolean, text), view_lock_list(text), view_lock_check(text, text, jsonb), program_lock_require(text, uuid), program_lock_set(text, uuid, boolean, text), program_lock_state(text, uuid), program_child_locked(uuid), structural_lock_settings_json(), admin_save_structural_lock_settings(jsonb, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION view_lock_require(text, text), view_lock_set(text, text, jsonb, boolean, text), view_lock_list(text), view_lock_check(text, text, jsonb), program_lock_require(text, uuid), program_lock_set(text, uuid, boolean, text), program_lock_state(text, uuid), program_child_locked(uuid), structural_lock_settings_json(), admin_save_structural_lock_settings(jsonb, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON view_locks, structural_lock_settings TO pmis_app;
    GRANT SELECT ON locks_open TO pmis_app;
    GRANT EXECUTE ON FUNCTION view_lock_list(text), view_lock_check(text, text, jsonb), program_lock_state(text, uuid), program_child_locked(uuid), structural_lock_settings_json() TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): KEEP, like the locks themselves. Patched in place (0345 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''view_locks''' IN def) = 0 THEN
    IF position('''user_sessions''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''user_sessions''', '''user_sessions'', ''view_locks'', ''structural_lock_settings''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.view_locks, public.structural_lock_settings TO pmis_reset_owner;
