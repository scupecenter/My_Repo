-- 10381_register_bulk_patch (contract: C3-1, combined proposal v2): one server-side bulk-patch for the register
-- grids (paste / fill / cut) instead of N PATCH requests: POST /registers/:key/records/bulk-patch, one transaction,
-- one bulk_action_id. Mirror: apps/api/prisma/migrations/10381_register_bulk_patch/migration.sql (kept byte-identical).
--
-- Design (the single-cell path is not duplicated):
--   1. The table `register_bulk_operations`: one row per bulk call, its id IS the bulk_action_id. It holds the mode,
--      the counts and the per-cell outcomes, so a failed partial run can be retried cell by cell and a replayed
--      bulk_action_id returns the stored result instead of writing twice.
--   2. The door `reg_bulk_patch(register, bulk_action_id, cells, mode, reason)`: validates the register and the
--      cell limit, then calls the existing `reg_save_record` once per cell, inside the caller's transaction. Each
--      cell runs under its own savepoint in partial mode, so one bad cell is recorded with its reason and the rest
--      still apply; in all-or-nothing mode the first failure aborts the whole call (nothing is written). Per-cell
--      validation, locks, computed/derived refusal, the entry-state rule, the edit grant and the entry-holder rule
--      are exactly those of the single PATCH, because they are the same function.
--   3. Audit (ADR 0006): every applied cell already writes its own before/after row through reg_save_record's
--      reg_audit, as a single PATCH does. The bulk call adds one reference row through log_audit_write with the
--      bulk_action_id inside `after` (the audit-log reader filters on `after ->> 'bulk_action_id'`), so the whole
--      operation is one queryable unit. audit_log is append-only, so no row is ever updated to add the id.
--   4. Size limit: the organisation value `registers.bulk_patch_max_cells` in the `settings` table, default 5000,
--      never above the 5000-cell ceiling of the grid core (G3-1). The enablement key `rangeedit` itself is owned
--      by G3-1; this door enforces the ceiling either way.
--   5. Notification: a partial run with failures notifies the System Admins once (in-app), with the bulk id and
--      the failure count; the PMO-threshold notice of the proposal has no threshold to read on main yet (no PMO
--      settings exist) and is a hook on the same insert, not a second channel.
-- Row-level security mirrors the reference tables: on and forced; every row stays readable by the definer only,
-- writes are the migration role only (`rls_seed_write`). The door runs as pmis_definer (BYPASSRLS), so it is
-- unaffected. No permission, role or grant change; pmis_app has no right on the new table at all (the door is the
-- only way in). The definer role holds SELECT, INSERT, UPDATE, DELETE on the table so the door can read and write it.

CREATE TABLE IF NOT EXISTS register_bulk_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  register_key text NOT NULL,
  actor_id uuid,
  mode text NOT NULL CHECK (mode IN ('all_or_nothing', 'partial')),
  cell_count int NOT NULL CHECK (cell_count >= 1),
  applied_count int NOT NULL DEFAULT 0 CHECK (applied_count >= 0),
  skipped_count int NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
  failed_count int NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  result jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS register_bulk_operations_register_created_idx ON register_bulk_operations (register_key, created_at DESC);
CREATE INDEX IF NOT EXISTS register_bulk_operations_actor_created_idx ON register_bulk_operations (actor_id, created_at DESC);

-- Row-level security: on and forced. The API role (pmis_app) has no direct right on this table: it reads and writes only through the
-- door below (owner pmis_definer, which bypasses row security). The only other readers are the owner of the data reset (KEEP decision)
-- and the definer. Writes by the migration role only (rls_seed_write).
ALTER TABLE register_bulk_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE register_bulk_operations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS register_bulk_operations_read ON register_bulk_operations;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'CREATE POLICY register_bulk_operations_read ON register_bulk_operations FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)';
  ELSE
    EXECUTE 'CREATE POLICY register_bulk_operations_read ON register_bulk_operations FOR SELECT TO pmis_definer USING (true)';
  END IF;
END $$;
DROP POLICY IF EXISTS rls_seed_write ON register_bulk_operations;
CREATE POLICY rls_seed_write ON register_bulk_operations FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- data reset (0152): bulk-operation history is operational history (KEEP, like the audit log). Patch the plan in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''register_bulk_operations''' IN def) = 0 THEN
    IF position('''settings_scoped''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''settings_scoped''', '''settings_scoped'', ''register_bulk_operations''');
  END IF;
  EXECUTE def;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.register_bulk_operations TO pmis_reset_owner;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON register_bulk_operations FROM sham_app, pmis_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON register_bulk_operations FROM sham_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON register_bulk_operations FROM pmis_app;
  END IF;
END $$;

-- The door needs direct table rights (without it the API hits "permission denied for table register_bulk_operations").
-- pmis_app takes nothing.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.register_bulk_operations TO pmis_definer;

-- The bulk door. p_cells is a JSON array of {record_id uuid, field text, value any JSON, version int >= 1}.
-- Returns {bulk_action_id, register_key, mode, applied, skipped, failed, cells: [{index, record_id, field, status, reason?}]}.
-- A repeated call with the same bulk_action_id returns the stored result (replayed: true) and writes nothing twice.
CREATE OR REPLACE FUNCTION reg_bulk_patch(p_register text, p_bulk_action_id uuid, p_cells jsonb, p_mode text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor();
  d public.register_definitions%ROWTYPE;
  limit_n int;
  cell_n int;
  seen text := '';
  cell jsonb;
  rec_id uuid;
  fld text;
  ver int;
  applied int := 0;
  skipped int := 0;
  failed int := 0;
  outcomes jsonb := '[]'::jsonb;
  failures jsonb := '[]'::jsonb;
  one jsonb;
  stored jsonb;
  stored_actor uuid;
  v_state text;
  v_msg text;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.register_definitions WHERE register_key = p_register AND is_active AND enabled;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This register does not exist.')); END IF;
  IF p_mode NOT IN ('all_or_nothing', 'partial') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/mode', 'invalid', 'The mode is all_or_nothing or partial.')));
  END IF;
  IF p_cells IS NULL OR jsonb_typeof(p_cells) <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/cells', 'invalid', 'The cells are a JSON array.')));
  END IF;
  cell_n := jsonb_array_length(p_cells);
  IF cell_n < 1 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/cells', 'required', 'Send at least one cell.')));
  END IF;
  -- The organisation ceiling (settings table, default 5000), never above the 5000-cell ceiling of the grid core.
  SELECT coalesce((value ->> 'max_cells')::int, 5000) INTO limit_n FROM public.settings WHERE key = 'registers.bulk_patch_max_cells';
  limit_n := LEAST(GREATEST(coalesce(limit_n, 5000), 1), 5000);
  IF cell_n > limit_n THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/cells', 'too_large', 'At most ' || limit_n || ' cells in one bulk patch.')));
  END IF;

  -- Idempotent replay: the same bulk_action_id returns the stored result and writes nothing twice.
  SELECT result, actor_id INTO stored, stored_actor FROM public.register_bulk_operations WHERE id = p_bulk_action_id;
  IF stored IS NOT NULL THEN
    IF stored_actor IS DISTINCT FROM actor THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/bulk_action_id', 'invalid', 'This bulk action id belongs to another actor.')));
    END IF;
    IF (stored ->> 'register_key') <> p_register THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/bulk_action_id', 'invalid', 'This bulk action id belongs to another register.')));
    END IF;
    RETURN stored || jsonb_build_object('replayed', true);
  END IF;

  INSERT INTO public.register_bulk_operations (id, register_key, actor_id, mode, cell_count, reason)
  VALUES (p_bulk_action_id, p_register, actor, p_mode, cell_n, left(p_reason, 2000));

  FOR i IN 0 .. cell_n - 1 LOOP
    cell := p_cells -> i;
    BEGIN
      IF jsonb_typeof(cell) <> 'object' OR NOT (cell ? 'record_id') OR NOT (cell ? 'field') OR NOT (cell ? 'value') OR NOT (cell ? 'version') THEN
        RAISE EXCEPTION 'invalid cell' USING ERRCODE = 'check_violation';
      END IF;
      rec_id := (cell ->> 'record_id')::uuid;
      fld := cell ->> 'field';
      ver := (cell ->> 'version')::int;
      IF fld IS NULL OR btrim(fld) = '' OR length(fld) > 80 OR ver < 1 THEN
        RAISE EXCEPTION 'invalid cell' USING ERRCODE = 'check_violation';
      END IF;
      IF position(chr(31) || rec_id::text || chr(31) || fld || chr(31) IN seen) > 0 THEN
        skipped := skipped + 1;
        outcomes := outcomes || jsonb_build_object('index', i, 'record_id', rec_id::text, 'field', fld, 'status', 'skipped', 'reason', 'duplicate_cell_in_batch');
        CONTINUE;
      END IF;
      seen := seen || chr(31) || rec_id::text || chr(31) || fld || chr(31);
      SAVEPOINT bulk_cell;
      BEGIN
        PERFORM public.reg_save_record(p_register, rec_id, ver, NULL::uuid, NULL::text,
          jsonb_build_object(fld, cell -> 'value'), NULL::jsonb, NULL::uuid, false);
        RELEASE SAVEPOINT bulk_cell;
      EXCEPTION WHEN OTHERS THEN
        ROLLBACK TO SAVEPOINT bulk_cell;
        RELEASE SAVEPOINT bulk_cell;
        RAISE;
      END;
      applied := applied + 1;
      outcomes := outcomes || jsonb_build_object('index', i, 'record_id', rec_id::text, 'field', fld, 'status', 'applied');
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      IF p_mode = 'all_or_nothing' THEN RAISE; END IF;
      failed := failed + 1;
      one := jsonb_build_object('index', i, 'record_id', (cell ->> 'record_id'), 'field', (cell ->> 'field'), 'status', 'failed', 'reason', left(coalesce(v_msg, v_state), 500));
      outcomes := outcomes || one;
      failures := failures || one;
    END;
  END LOOP;

  one := jsonb_build_object('bulk_action_id', p_bulk_action_id::text, 'register_key', p_register, 'mode', p_mode,
    'applied', applied, 'skipped', skipped, 'failed', failed, 'cells', outcomes);
  UPDATE public.register_bulk_operations
  SET applied_count = applied, skipped_count = skipped, failed_count = failed, result = one
  WHERE id = p_bulk_action_id;

  -- One reference audit row for the whole operation (ADR 0006): the bulk id lives in `after`, which is what the
  -- audit-log reader filters on. The per-cell rows are the reg_audit rows reg_save_record already wrote.
  PERFORM public.log_audit_write('register_bulk_patch', 'register', p_register, NULL,
    jsonb_build_object('bulk_action_id', p_bulk_action_id::text, 'mode', p_mode, 'cells', cell_n,
      'applied', applied, 'skipped', skipped, 'failed', failed, 'failures', failures), p_reason);

  -- A partial run with failures tells the System Admins once, with the bulk id and the failure count.
  IF failed > 0 THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
    SELECT DISTINCT gm.user_id, 'in_app', 'register_bulk_patch_failed',
      'Bulk patch failed for ' || d.name_en,
      failed || ' of ' || cell_n || ' cells failed in bulk patch ' || p_bulk_action_id::text || '.',
      '/registers/' || p_register
    FROM public.group_members gm
    JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
    JOIN public.users x ON x.id = gm.user_id AND x.status = 'active' AND NOT x.is_break_glass;
  END IF;

  RETURN one;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reg_bulk_patch(text,uuid,jsonb,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['reg_bulk_patch(text,uuid,jsonb,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
