-- Migration 10440 (C4-1): column locks for the five record types (site, company, task, snag, document).
-- Extends entity_column_locks (0565) instead of a new table. Additive; no table moves, no data moves,
-- no new permission key, no role, no access widening.
--   1. entity_column_locks.target_kind also allows the five kinds; entity_locks.target_kind keeps its
--      list and gains the five kinds plus the six PMO kinds of L4-1, so the CHECK is a superset
--      whichever of C4-1 / L4-1 lands first (built from the live distinct kinds, never narrowed).
--   2. entity_lock_kind_registers: the kind -> register mapping the administer right is checked
--      against (0103 model: administer of the register in all regions, because a column lock covers
--      every region). Seeded only where a register definition of the same key exists; L4-1 owns the
--      mapping and fills the rest. No mapping row means the door refuses (fail-closed).
--   3. lock_settings + column_lock_settings_json / admin_set_column_lock_settings: the per-kind
--      enable switches (locks.column_locks.enabled_by_kind), off by default; ent_column_lock_set
--      refuses a kind that is not enabled. Read by every signed-in user; changed by a System Admin
--      or a settings delegate, with a reason, If-Match and an audit row.
--   4. ent_column_lock_set: the five kinds, with the settings gate, the field-exists check against
--      register_fields of the mapped register, and the all-regions administer right. Audit action
--      record_column_lock / record_column_unlock (before/after, reason) as in 0565.
--   5. ent_lock_list: the label of a five-kind lock is its register_key. lock_set (4814) dispatches
--      the five kinds to ent_lock_set; the record-lock door itself stays L4-1's (it refuses until
--      L4-1 lands). ent_lock_state: the record lock plus the open column locks of one record.
--   6. The column guard still refuses only a value that actually changes the stored value
--      (re-sending the same value is accepted, as in 0103); it is built on the guard, not beside it.
-- Data reset: lock_settings and entity_lock_kind_registers are KEEP (config, like entity_locks).

-- 1. Widen the kind CHECKs without ever narrowing them: the new list is the union of the
-- live distinct kinds and the kinds this migration (and L4-1) needs.
DO $$
DECLARE allkinds text;
BEGIN
  SELECT string_agg(quote_literal(k), ', ' ORDER BY k) INTO allkinds FROM (
    SELECT DISTINCT target_kind AS k FROM public.entity_locks
    UNION SELECT unnest(ARRAY['wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'register_record',
      'site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk'])) s;
  EXECUTE 'ALTER TABLE public.entity_locks DROP CONSTRAINT IF EXISTS entity_locks_target_kind_check';
  EXECUTE 'ALTER TABLE public.entity_locks ADD CONSTRAINT entity_locks_target_kind_check CHECK (target_kind IN (' || allkinds || '))';
  SELECT string_agg(quote_literal(k), ', ' ORDER BY k) INTO allkinds FROM (
    SELECT DISTINCT target_kind AS k FROM public.entity_column_locks
    UNION SELECT unnest(ARRAY['wh_item', 'wh_movement', 'daily_plan_row', 'site', 'company', 'task', 'snag', 'document'])) s;
  EXECUTE 'ALTER TABLE public.entity_column_locks DROP CONSTRAINT IF EXISTS entity_column_locks_target_kind_check';
  EXECUTE 'ALTER TABLE public.entity_column_locks ADD CONSTRAINT entity_column_locks_target_kind_check CHECK (target_kind IN (' || allkinds || '))';
END $$;

-- 2. The kind -> register mapping (L4-1 owns it; this migration seeds what already exists).
CREATE TABLE IF NOT EXISTS entity_lock_kind_registers (
  kind         text PRIMARY KEY CHECK (kind IN ('site', 'company', 'task', 'snag', 'document')),
  register_key text NOT NULL,
  mapped_at    timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.entity_lock_kind_registers (kind, register_key)
SELECT k, k FROM (VALUES ('site'), ('company'), ('task'), ('snag'), ('document')) v(k)
WHERE EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.k AND d.is_active AND d.enabled)
ON CONFLICT (kind) DO NOTHING;

-- 3. The lock settings store (one row per key; the value is the setting JSON).
CREATE TABLE IF NOT EXISTS lock_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL DEFAULT '{}'::jsonb,
  version    integer NOT NULL DEFAULT 0,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.lock_settings (key, value) VALUES ('locks.column_locks.enabled_by_kind', '{}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION column_lock_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'enabled_by_kind', coalesce((SELECT value FROM public.lock_settings WHERE key = 'locks.column_locks.enabled_by_kind'), '{}'::jsonb),
    'version', coalesce((SELECT version FROM public.lock_settings WHERE key = 'locks.column_locks.enabled_by_kind'), 0),
    'kinds', jsonb_build_array('site', 'company', 'task', 'snag', 'document'))
$$;

CREATE OR REPLACE FUNCTION admin_set_column_lock_settings(p_settings jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); cur jsonb; old jsonb := '{}'::jsonb; ver integer;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled_by_kind', 'required', 'The per-kind switches are required.')));
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_settings) k WHERE k NOT IN ('site', 'company', 'task', 'snag', 'document')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled_by_kind', 'not_in_list', 'Unknown record kind.')));
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_each(p_settings) e WHERE jsonb_typeof(e.value) <> 'boolean') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled_by_kind', 'invalid_type', 'Each switch must be true or false.')));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  SELECT value, version INTO old, ver FROM public.lock_settings WHERE key = 'locks.column_locks.enabled_by_kind' FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.lock_settings (key, value, version) VALUES ('locks.column_locks.enabled_by_kind', p_settings, 1) RETURNING value, version INTO cur, ver;
  ELSE
    IF p_version IS NOT NULL AND p_version <> ver THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The settings changed since you read them.'));
    END IF;
    UPDATE public.lock_settings SET value = p_settings, version = ver + 1, updated_by = actor, updated_at = now()
      WHERE key = 'locks.column_locks.enabled_by_kind' RETURNING value, version INTO cur, ver;
  END IF;
  PERFORM public.log_audit_write('column_lock_settings_update', 'settings', 'locks.column_locks.enabled_by_kind',
    jsonb_build_object('enabled_by_kind', coalesce(old, '{}'::jsonb)), jsonb_build_object('enabled_by_kind', p_settings), btrim(p_reason));
  RETURN public.column_lock_settings_json();
END $$;

CREATE OR REPLACE FUNCTION ent_column_lock_set(p_kind text, p_code text, p_locked boolean, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); was boolean; regkey text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind NOT IN ('wh_item', 'wh_movement', 'daily_plan_row', 'site', 'company', 'task', 'snag', 'document') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'Unknown lock target.')));
  END IF;
  IF coalesce(btrim(p_code), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/field', 'required', 'The column is required.')));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  -- C4-1 (10440): column locks of the five record kinds are off until enabled per kind
  -- in the record-locks settings (locks.column_locks.enabled_by_kind, off by default).
  IF p_kind IN ('site', 'company', 'task', 'snag', 'document') THEN
    IF NOT coalesce((SELECT (value ->> p_kind)::boolean FROM public.lock_settings WHERE key = 'locks.column_locks.enabled_by_kind'), false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_enabled', 'Column locks are not enabled for this record kind.')));
    END IF;
  END IF;
  -- a column is shared by every region: administer in all regions
  IF p_kind = 'wh_item' THEN
    IF public.wf_actor_regions('warehouse_items', 'administer') IS NOT NULL THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A column lock covers every region: it needs administer in all regions.')); END IF;
  ELSIF p_kind = 'wh_movement' THEN
    PERFORM public.reg_require_grant('warehouse', NULL, 'administer');
    IF public.wf_actor_regions(public.reg_module('warehouse'), 'administer') IS NOT NULL THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A column lock covers every region: it needs administer in all regions.')); END IF;
  ELSIF p_kind IN ('site', 'company', 'task', 'snag', 'document') THEN
    -- C4-1 (10440): the kind maps to a register through entity_lock_kind_registers (seeded
    -- from register_definitions; L4-1 owns the mapping). A column lock covers every region,
    -- so it needs the administer grant of that register in all regions (0103 model).
    SELECT k.register_key INTO regkey FROM public.entity_lock_kind_registers k WHERE k.kind = p_kind;
    IF NOT FOUND THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'No register is mapped to this record kind yet.'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = regkey AND f.code = p_code) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This column does not exist in this register.'));
    END IF;
    PERFORM public.reg_require_grant(regkey, NULL, 'administer');
    IF public.wf_actor_regions(public.reg_module(regkey), 'administer') IS NOT NULL THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A column lock covers every region: it needs administer in all regions.'));
    END IF;
  ELSE
    IF NOT (public.app_user_is_system_admin(actor) OR EXISTS (SELECT 1 FROM public.regions r WHERE public.dp_right(actor, r.id, 'administer'))) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need administer on the Daily Plan.'));
    END IF;
  END IF;
  was := EXISTS (SELECT 1 FROM public.entity_column_locks c WHERE c.target_kind = p_kind AND c.field_code = p_code AND c.unlocked_at IS NULL);
  IF p_locked AND was THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This column is already locked.')); END IF;
  IF NOT p_locked AND NOT was THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This column is not locked.')); END IF;
  IF p_locked THEN
    INSERT INTO public.entity_column_locks (target_kind, field_code, reason, locked_by) VALUES (p_kind, p_code, p_reason, actor);
  ELSE
    UPDATE public.entity_column_locks SET unlocked_by = actor, unlocked_at = now(), unlock_reason = p_reason WHERE target_kind = p_kind AND field_code = p_code AND unlocked_at IS NULL;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_locked THEN 'entity_column_lock' ELSE 'entity_column_unlock' END, p_kind, p_code,
    jsonb_build_object('locked', was), jsonb_build_object('locked', p_locked), btrim(p_reason));
END $$;

CREATE OR REPLACE FUNCTION ent_lock_list(p_kind text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'records', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.locked_at DESC) FROM (
      SELECT l.id::text AS id, l.target_kind AS kind, l.target_id::text AS target_id, l.reason, l.locked_at::text AS locked_at, u.display_name AS locked_by,
        CASE l.target_kind WHEN 'wh_item' THEN (SELECT i.item_code FROM public.warehouse_items i WHERE i.id = l.target_id)
          WHEN 'wh_movement' THEN (SELECT m.doc_no FROM public.wh_movements m WHERE m.id = l.target_id)
          WHEN 'daily_plan' THEN (SELECT p.plan_date::text FROM public.daily_plans p WHERE p.id = l.target_id)
          WHEN 'daily_plan_row' THEN (SELECT p.plan_date::text FROM public.daily_plan_rows r JOIN public.daily_plans p ON p.id = r.plan_id WHERE r.id = l.target_id)
          WHEN 'site' THEN (SELECT r.register_key FROM public.register_records r WHERE r.id = l.target_id)
          WHEN 'company' THEN (SELECT r.register_key FROM public.register_records r WHERE r.id = l.target_id)
          WHEN 'task' THEN (SELECT r.register_key FROM public.register_records r WHERE r.id = l.target_id)
          WHEN 'snag' THEN (SELECT r.register_key FROM public.register_records r WHERE r.id = l.target_id)
          WHEN 'document' THEN (SELECT r.register_key FROM public.register_records r WHERE r.id = l.target_id) END AS label
      FROM public.entity_locks l LEFT JOIN public.users u ON u.id = l.locked_by
      WHERE l.unlocked_at IS NULL AND (p_kind IS NULL OR l.target_kind = p_kind) ORDER BY l.locked_at DESC LIMIT 500) x), '[]'::jsonb),
    'columns', coalesce((SELECT jsonb_agg(to_jsonb(y) ORDER BY y.locked_at DESC) FROM (
      SELECT c.id::text AS id, c.target_kind AS kind, c.field_code AS field, c.reason, c.locked_at::text AS locked_at, u.display_name AS locked_by
      FROM public.entity_column_locks c LEFT JOIN public.users u ON u.id = c.locked_by
      WHERE c.unlocked_at IS NULL AND (p_kind IS NULL OR c.target_kind = p_kind) ORDER BY c.locked_at DESC LIMIT 500) y), '[]'::jsonb))
$$;

-- 5b. The lock state of one record: its record lock (if any) plus its open column locks.
-- Reads only; the five record kinds are read here even before L4-1 opens their lock door.
CREATE OR REPLACE FUNCTION ent_lock_state(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'kind', p_kind, 'id', p_id::text,
    'locked', EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL),
    'lock', (SELECT to_jsonb(x) FROM (
      SELECT l.id::text AS id, l.reason, l.locked_at::text AS locked_at, u.display_name AS locked_by
      FROM public.entity_locks l LEFT JOIN public.users u ON u.id = l.locked_by
      WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL ORDER BY l.locked_at DESC LIMIT 1) x),
    'columns', coalesce((SELECT jsonb_agg(to_jsonb(y) ORDER BY y.locked_at DESC) FROM (
      SELECT c.id::text AS id, c.field_code AS field, c.reason, c.locked_at::text AS locked_at, u.display_name AS locked_by
      FROM public.entity_column_locks c LEFT JOIN public.users u ON u.id = c.locked_by
      WHERE c.target_kind = p_kind AND c.unlocked_at IS NULL) y), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION lock_set(p_kind text, p_target uuid, p_version integer, p_locked boolean, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind = 'register_record' THEN
    PERFORM public.reg_record_lock_set(p_target, p_version, p_locked, p_reason);
  ELSIF p_kind IN ('wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'site', 'company', 'task', 'snag', 'document') THEN
    PERFORM public.ent_lock_set(p_kind, p_target, p_locked, p_reason);
  ELSIF p_kind = 'site_workflow' THEN
    -- the site door speaks of the sequencing locks: locked = true means the locks apply (the site is not Open); this kind is not listed in locks_open
    PERFORM public.site_workflow_locks_set(ARRAY[p_target], p_locked, p_reason);
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'Unknown lock kind.')));
  END IF;
END $$;

DO $$
BEGIN
  ALTER TABLE entity_lock_kind_registers OWNER TO pmis_definer;
  ALTER TABLE lock_settings OWNER TO pmis_definer;
  ALTER FUNCTION column_lock_settings_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_column_lock_settings(jsonb, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION ent_lock_state(text, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION column_lock_settings_json(), admin_set_column_lock_settings(jsonb, text, integer), ent_lock_state(text, uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION ent_column_lock_set(text, text, boolean, text), ent_lock_list(text), lock_set(text, uuid, integer, boolean, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION column_lock_settings_json(), admin_set_column_lock_settings(jsonb, text, integer), ent_lock_state(text, uuid) TO pmis_definer;
  GRANT EXECUTE ON FUNCTION ent_column_lock_set(text, text, boolean, text), ent_lock_list(text), lock_set(text, uuid, integer, boolean, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON entity_lock_kind_registers, lock_settings TO pmis_app;
    GRANT EXECUTE ON FUNCTION column_lock_settings_json(), admin_set_column_lock_settings(jsonb, text, integer), ent_lock_state(text, uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION ent_column_lock_set(text, text, boolean, text), ent_lock_list(text), lock_set(text, uuid, integer, boolean, text) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): KEEP, like entity_locks (0345 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''entity_lock_kind_registers''' IN def) = 0 THEN
    IF position('''user_sessions''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''user_sessions''', '''user_sessions'', ''entity_lock_kind_registers'', ''lock_settings''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.entity_lock_kind_registers, public.lock_settings TO pmis_reset_owner;
