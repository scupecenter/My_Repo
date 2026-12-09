-- 1117_record_column_locks (FR-6 step 3, contract 0.15.1117). Additive. Column locks for the catalogue kinds of 1116 (site, company, task, snag, document). DRAFT: it follows the
-- same switch `locks.records` (off by default), so nothing is refused until a System Admin turns that switch on.
-- Mirror: db/sql/1117_record_column_locks.sql (kept byte-identical).
--
--   1. record_column_locks: one open lock per kind + column (all records of the kind). Lock and unlock are both kept in the row. No grant for the application role.
--   2. record_column_lock_set(): System Admin only (no new right is created), reason, step-up, audited. The column must be a real column of the kind's table and not a bookkeeping
--      column (id, created_at, updated_at, version).
--   3. record_column_locks_json(): the open locks and the lockable columns of each kind (read by the Settings screen). Answers NULL unless the caller is a System Admin.
--   4. record_lock_guard() (from 1116) also refuses an UPDATE that changes a locked column, with the same rule as the record lock: switch on, kind not excluded, writer not a
--      System Admin, not a system job. Other columns of the same row stay writable.
-- No existing role, row-level rule or grant changes. The only existing function that changes is record_lock_guard() of 1116 (same migration range, same stack).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE record_column_locks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_kind   text NOT NULL CHECK (target_kind IN ('site', 'company', 'task', 'snag', 'document')),
  column_name   text NOT NULL CHECK (column_name ~ '^[a-z][a-z0-9_]{0,62}$'),
  reason        text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  locked_by     uuid NOT NULL,
  locked_at     timestamptz(6) NOT NULL DEFAULT now(),
  unlocked_by   uuid,
  unlocked_at   timestamptz(6),
  unlock_reason text,
  CONSTRAINT record_column_locks_unlock_pair CHECK ((unlocked_at IS NULL) = (unlocked_by IS NULL))
);
ALTER TABLE record_column_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE record_column_locks FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON record_column_locks FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
CREATE UNIQUE INDEX record_column_locks_open_idx ON record_column_locks (target_kind, column_name) WHERE unlocked_at IS NULL;
REVOKE ALL ON record_column_locks FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON record_column_locks TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN GRANT SELECT, UPDATE ON public.record_column_locks TO pmis_reset_owner; END IF;
END $$;
CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON record_column_locks FOR EACH ROW EXECUTE FUNCTION reg_backstop();

-- The table that holds the records of a kind (null for a kind with no lock here).
CREATE OR REPLACE FUNCTION record_lock_table(p_kind text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE p_kind WHEN 'site' THEN 'sites' WHEN 'company' THEN 'external_parties' WHEN 'task' THEN 'task_instances' WHEN 'snag' THEN 'snags' WHEN 'document' THEN 'document_slots' END
$$;

-- The columns of a kind that can be locked: the real columns of its table, without the bookkeeping ones.
CREATE OR REPLACE FUNCTION record_lockable_columns(p_kind text) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(a.attname::text ORDER BY a.attname), ARRAY[]::text[])
    FROM pg_attribute a
   WHERE public.record_lock_table(p_kind) IS NOT NULL
     AND a.attrelid = ('public.' || public.record_lock_table(p_kind))::regclass AND a.attnum > 0 AND NOT a.attisdropped
     AND a.attname NOT IN ('id', 'created_at', 'updated_at', 'version')
$$;

-- Door: app-granted reader. Caller must be a signed-in user (app_actor) or a signed job context (app_ctx_get 'job_name'). Converted from LANGUAGE sql so it can raise.
CREATE OR REPLACE FUNCTION record_column_locks_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND NULLIF(public.app_ctx_get('job_name'), '') IS NULL THEN RAISE EXCEPTION 'record_column_locks_json: needs a signed-in user or a signed job context' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (
  SELECT CASE WHEN NOT public.app_actor_is_system_admin() THEN NULL ELSE jsonb_build_object(
    'locks', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', l.target_kind, 'column', l.column_name, 'reason', l.reason, 'locked_at', l.locked_at, 'locked_by', u.display_name)
                                         ORDER BY l.target_kind, l.column_name)
                         FROM public.record_column_locks l LEFT JOIN public.users u ON u.id = l.locked_by WHERE l.unlocked_at IS NULL), '[]'::jsonb),
    'columns', (SELECT jsonb_object_agg(k, to_jsonb(public.record_lockable_columns(k))) FROM jsonb_array_elements_text(public.record_lock_kinds()) k)) END
  );
END $$;

CREATE OR REPLACE FUNCTION record_column_lock_set(p_kind text, p_column text, p_locked boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); was boolean;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin locks or unlocks a column.')); END IF;
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF NOT public.record_lock_kinds() ? p_kind THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'This kind has no lock here.'))); END IF;
  IF p_column IS NULL OR NOT (p_column = ANY (public.record_lockable_columns(p_kind))) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/column', 'not_in_list', 'Not a column that can be locked.'))); END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.'))); END IF;
  was := EXISTS (SELECT 1 FROM public.record_column_locks l WHERE l.target_kind = p_kind AND l.column_name = p_column AND l.unlocked_at IS NULL);
  IF p_locked AND was THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This column is already locked.')); END IF;
  IF NOT p_locked AND NOT was THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This column is not locked.')); END IF;
  IF p_locked THEN
    INSERT INTO public.record_column_locks (target_kind, column_name, reason, locked_by) VALUES (p_kind, p_column, btrim(p_reason), actor);
  ELSE
    UPDATE public.record_column_locks SET unlocked_by = actor, unlocked_at = now(), unlock_reason = btrim(p_reason) WHERE target_kind = p_kind AND column_name = p_column AND unlocked_at IS NULL;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_locked THEN 'record_column_lock' ELSE 'record_column_unlock' END, 'record_column_lock', p_kind || '.' || p_column,
    jsonb_build_object('locked', was), jsonb_build_object('locked', p_locked), btrim(p_reason));
  RETURN public.record_column_locks_json();
END $$;

-- The guard of 1116, now also refusing a change of a locked column. TG_ARGV[0] is the kind, TG_ARGV[1] the id column of the table.
CREATE OR REPLACE FUNCTION record_lock_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rid uuid; s jsonb; col text;
BEGIN
  SELECT jsonb_build_object('enabled', coalesce((st.value ->> 'enabled')::boolean, false), 'excluded_kinds', coalesce(st.value -> 'excluded_kinds', '[]'::jsonb)) INTO s
  FROM public.settings st WHERE st.key = 'locks.records'; -- direct read, not the gated door: the guard must also run for no-actor writes (seeding, backfill, unsigned import)
  IF coalesce((s ->> 'enabled')::boolean, false) AND NOT (coalesce(s -> 'excluded_kinds', '[]'::jsonb) ? TG_ARGV[0]) THEN
    rid := (to_jsonb(OLD) ->> TG_ARGV[1])::uuid;
    IF EXISTS (SELECT 1 FROM public.record_locks l WHERE l.target_kind = TG_ARGV[0] AND l.target_id = rid AND l.unlocked_at IS NULL) THEN
      IF public.app_actor() IS NOT NULL AND NOT public.app_actor_is_system_admin() THEN
        PERFORM public.wf_err('register_locked', jsonb_build_object('detail', 'This record is locked. Only a System Admin can change it, or it must be unlocked first.'));
      END IF;
    ELSIF TG_OP = 'UPDATE' THEN
      SELECT c.column_name INTO col FROM public.record_column_locks c
       WHERE c.target_kind = TG_ARGV[0] AND c.unlocked_at IS NULL AND (to_jsonb(OLD) -> c.column_name) IS DISTINCT FROM (to_jsonb(NEW) -> c.column_name) LIMIT 1;
      IF col IS NOT NULL AND public.app_actor() IS NOT NULL AND NOT public.app_actor_is_system_admin() THEN
        PERFORM public.wf_err('register_locked', jsonb_build_object('detail', 'The column "' || col || '" is locked. Only a System Admin can change it.', 'column', col));
      END IF;
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['record_lock_table(text)', 'record_lockable_columns(text)', 'record_column_locks_json()', 'record_column_lock_set(text, text, boolean, text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.record_column_locks FROM pmis_app;  -- no direct right: reached only through the definer functions
    GRANT EXECUTE ON FUNCTION record_column_locks_json(), record_column_lock_set(text, text, boolean, text) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): KEEP, like record_locks. Patched in place (0345 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''record_column_locks''' IN def) = 0 THEN
    IF position('''record_locks''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''record_locks''', '''record_locks'', ''record_column_locks''');
  END IF;
  EXECUTE def;
END $$;
