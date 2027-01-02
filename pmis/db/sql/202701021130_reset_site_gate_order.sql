-- Reset fix (Gemini ruling 2027-01-02): site_gate_events FK is RESTRICT since 999627, so the reset must delete it explicitly before sites (it was cascade-only in data_reset_core). Identity-scope deactivation writes security_log rows, so security_log/security_log_chain are exempt from the KEEP-count check in that scope and the session-end growth is measured from just before the session step. Body otherwise identical to 0152 data_reset_core.
-- p_parts: the chosen parts (NULL = everything as today); the closure is computed here. p_keep_users: accounts the users part never deactivates.
-- Returns {scope, plan: [{tbl, action, part, rows, delete, keep}], parts: [{code, rows, tables}], files, and after a run deleted, files (keys), audit_id,
-- sessions_ended, identity}.
CREATE OR REPLACE FUNCTION data_reset_core(p_execute boolean, p_reason text, p_detail jsonb, p_keep_session uuid, p_request uuid, p_parts text[], p_keep_users uuid[])
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record; missing text; extra text; bad text; total bigint; kept bigint; aid bigint; n_sess bigint; res jsonb; t text;
  a_before bigint; a_after bigint; c_before bigint; c_after bigint; s_before bigint; s_after bigint;
  scope text[]; sj jsonb; ident jsonb := '{}'::jsonb; a_mark bigint; n_side bigint := 0; exempt text[] := '{}'::text[]; started timestamptz := clock_timestamp();
  -- foreign-key order: children before parents; each table is reduced with the predicate of the scope (cascade-only children follow their parents)
  ord text[] := ARRAY[
    'task_delay_periods', 'ps_manual_values', 'ps_manual_plans', 'dash_snapshot_runs', 'snag_photos', 'notifications', 'watches', 'user_drafts', 'hgd_marks',
    'hrf_stage_marks', 'mi_apply_jobs', 'import_uploads', 'master_reconciliation_diffs', 'master_reconciliation_rows', 'master_reconciliation_runs',
    'import_batch_jobs', 'document_export_jobs', 'document_files', 'document_record_snapshots', 'document_task_snapshots', 'document_site_overrides',
    'document_slots', 'snag_level_voters', 'snags', 'comments', 'levels_conversions', 'wh_movement_lines', 'wh_movements', 'warehouse_serials',
    'warehouse_site_qty', 'vehicle_reservations', 'assignment_readiness', 'hlc_legacy_migrations', 'hlc_pr_links', 'register_record_locks', 'register_records',
    'rf_design_records', 'acquisition_candidates', 'procurement_records', 'gecol_records', 'hlc_records', 'permit_records', 'quality_inspections', 'issues',
    'risks', 'readiness_handover', 'as_built_records', 'meeting_actions', 'meetings', 'site_scope_exceptions', 'change_requests', 'site_gate_state',
    'admin_overrides', 'task_level_actors', 'task_level_voters', 'task_cover_decisions', 'library_generated_docs', 'daily_plan_rows', 'daily_plans',
    'workflow_steps', 'task_instances', 'site_workflow_migrations', 'baseline_entries', 'baseline_versions', 'progress_snapshots', 'site_drafts',
    'import_batches', 'site_gate_events', 'sites', 'clusters', 'absences', 'staff_registry', 'stored_object_meta'];
  -- removed only through their parent (ON DELETE CASCADE), or in one statement with site_drafts, or by the identity owner
  cascaded text[] := ARRAY['register_steps', 'register_level_actors', 'register_level_voters', 'team_scope_checks', 'comment_mentions',
    'site_snapshots', 'import_batch_rows'];
  ident_tbls text[] := ARRAY['users', 'user_role_assignments', 'user_role_assignment_regions', 'user_role_assignment_modules', 'user_role_assignment_profiles',
    'delegations', 'delegation_grants', 'delegation_regions', 'groups', 'group_members'];
BEGIN
  IF p_execute IS NULL THEN RAISE EXCEPTION 'reset-project-data: execute must be true or false'; END IF;
  scope := public.data_reset_closure(p_parts);
  sj := public.data_reset_scope_json(p_parts);
  IF p_execute THEN
    IF char_length(btrim(coalesce(p_reason, ''))) < 10 THEN
      RAISE EXCEPTION 'reset-project-data: a reason of at least 10 characters is required' USING ERRCODE = 'check_violation';
    END IF;
    -- one reset at a time, the script and Settings alike (held until the end of the transaction)
    IF NOT pg_try_advisory_xact_lock(353383097684) THEN
      RAISE EXCEPTION 'reset-project-data: another reset is running' USING ERRCODE = 'lock_not_available';
    END IF;
    IF p_request IS NULL AND EXISTS (SELECT 1 FROM public.data_reset_requests q
        WHERE q.status = 'running' OR (q.status = 'approved' AND q.expires_at > clock_timestamp())) THEN
      RAISE EXCEPTION 'reset-project-data: a reset approved in Settings is waiting to run or running; cancel it in Settings > Data reset first'
        USING ERRCODE = 'object_in_use';
    END IF;
    PERFORM set_config('lock_timeout', '60s', true);
  END IF;

  -- 1. Coverage: every base table has a decision, every decision a table, every table that loses rows a place in the delete order, every register key a
  -- part (a table or a register added by a later migration stops the reset until it is classified).
  SELECT string_agg(c.relname, ', ' ORDER BY c.relname) INTO missing
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND c.relname NOT IN (SELECT p.tbl FROM public.data_reset_plan() p);
  SELECT string_agg(p.tbl, ', ' ORDER BY p.tbl) INTO extra FROM public.data_reset_plan() p WHERE to_regclass('public.' || quote_ident(p.tbl)) IS NULL;
  IF missing IS NOT NULL THEN RAISE EXCEPTION 'reset-project-data: tables without a decision (classify them in data_reset_plan and in docs/ops/data-reset.md): %', missing; END IF;
  IF extra IS NOT NULL THEN RAISE EXCEPTION 'reset-project-data: the plan names tables that do not exist: %', extra; END IF;
  SELECT string_agg(p.tbl, ', ' ORDER BY p.tbl) INTO bad FROM public.data_reset_plan() p
  WHERE p.action IN ('delete', 'mixed', 'optional') AND p.tbl <> ALL (ord) AND p.tbl <> ALL (cascaded) AND p.tbl <> ALL (ident_tbls);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'reset-project-data: tables without a place in the delete order of data_reset_core: %', bad; END IF;
  SELECT string_agg(DISTINCT k, ', ' ORDER BY k) INTO bad FROM (
    SELECT d.register_key AS k FROM public.register_definitions d UNION SELECT rr.register_key FROM public.register_records rr
    UNION SELECT s.register_key FROM public.document_slots s WHERE s.register_key IS NOT NULL) x
  WHERE k <> 'contractors' AND public.data_reset_register_part(k) IS NULL;
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'reset-project-data: register keys without a part (classify them in data_reset_register_part): %', bad; END IF;
  SELECT string_agg(p.tbl, ', ' ORDER BY p.tbl) INTO bad FROM public.data_reset_plan() p
  WHERE NOT has_table_privilege('pmis_reset_owner', 'public.' || quote_ident(p.tbl), 'SELECT')
     OR (p.action IN ('delete', 'mixed') AND NOT has_table_privilege('pmis_reset_owner', 'public.' || quote_ident(p.tbl), 'DELETE'))
     OR (p.action IN ('keep', 'log', 'optional') AND NOT has_table_privilege('pmis_reset_owner', 'public.' || quote_ident(p.tbl), 'UPDATE'))
     OR (p.action = 'optional' AND p.part = 'staff' AND NOT has_table_privilege('pmis_reset_owner', 'public.' || quote_ident(p.tbl), 'DELETE'))
     OR (p.action = 'optional' AND p.part = 'roles' AND NOT has_table_privilege('pmis_identity_owner', 'public.' || quote_ident(p.tbl), 'DELETE'))
     OR (p.action = 'optional' AND p.part = 'users' AND NOT has_table_privilege('pmis_identity_owner', 'public.' || quote_ident(p.tbl), 'UPDATE'));
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'reset-project-data: the reset role has no right on (grant it in the migration that classified them): %', bad; END IF;
  SELECT string_agg(c.relname || '.' || tg.tgname, ', ') INTO bad FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
  WHERE c.relnamespace = 'public'::regnamespace AND NOT tg.tgisinternal AND tg.tgenabled <> 'O'
    AND c.relname IN (SELECT p.tbl FROM public.data_reset_plan() p);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'reset-project-data: a trigger is disabled, nothing was reset: %', bad; END IF;

  -- 2. Locks: no other session writes any table of the plan until the end of the transaction (plain reads go on): EXCLUSIVE on the tables that may lose
  -- rows (an optional table only when its part is chosen), SHARE on every other one. Then the marker of this transaction.
  IF p_execute THEN
    FOR r IN SELECT p.tbl, p.action, p.part FROM public.data_reset_plan() p ORDER BY p.tbl LOOP
      EXECUTE format('LOCK TABLE public.%I IN %s MODE', r.tbl,
        CASE WHEN r.action IN ('delete', 'mixed') OR (r.action = 'optional' AND r.part = ANY (scope)) THEN 'EXCLUSIVE' ELSE 'SHARE' END);
    END LOOP;
    INSERT INTO public.data_reset_marker (txid) VALUES (txid_current());
  END IF;

  -- 3. The parts of the shared rows, computed once before anything is deleted
  CREATE TEMP TABLE reset_keep_users ON COMMIT DROP AS SELECT DISTINCT x AS id FROM unnest(coalesce(p_keep_users, '{}'::uuid[])) x WHERE x IS NOT NULL;
  -- Register entities: the Contractors register (companies, teams, contracts) and the vehicles of the Car Dispatcher are master data (kept, parts {});
  -- every other entity belongs to the part of its register.
  CREATE TEMP TABLE reset_ent ON COMMIT DROP AS
    SELECT rr.entity_id, bool_or(rr.register_key = 'contractors' OR (rr.register_key = 'car_dispatcher' AND rr.record_type = 'vehicle')) AS kept,
           CASE WHEN bool_or(rr.register_key = 'contractors' OR (rr.register_key = 'car_dispatcher' AND rr.record_type = 'vehicle')) THEN '{}'::text[]
                ELSE array_agg(DISTINCT coalesce(public.data_reset_register_part(rr.register_key), 'sites')) END AS parts
    FROM public.register_records rr GROUP BY rr.entity_id;
  ALTER TABLE pg_temp.reset_ent ADD PRIMARY KEY (entity_id);
  CREATE TEMP TABLE reset_rec ON COMMIT DROP AS
    SELECT rr.id, rr.entity_id, e.parts FROM public.register_records rr JOIN pg_temp.reset_ent e ON e.entity_id = rr.entity_id;
  ALTER TABLE pg_temp.reset_rec ADD PRIMARY KEY (id);
  -- Document slots: a slot of a register record goes with that record and with the documents part; a slot of a task or a site with the documents part;
  -- the slots of kept records (company and team documents) stay.
  CREATE TEMP TABLE reset_slot ON COMMIT DROP AS
    SELECT s.id, CASE WHEN s.register_entity_id IS NULL THEN ARRAY['documents']
                      WHEN e.kept THEN '{}'::text[]
                      ELSE coalesce(e.parts, ARRAY[coalesce(public.data_reset_register_part(s.register_key), 'sites')]) || ARRAY['documents'] END AS parts
    FROM public.document_slots s LEFT JOIN pg_temp.reset_ent e ON e.entity_id = s.register_entity_id;
  ALTER TABLE pg_temp.reset_slot ADD PRIMARY KEY (id);
  -- Comments: on a task with the sites part, on a record with its record (kept records keep theirs).
  CREATE TEMP TABLE reset_comment ON COMMIT DROP AS
    SELECT c.id, CASE WHEN c.task_id IS NOT NULL THEN ARRAY['sites']
                      WHEN c.entity_type = 'register_record' THEN coalesce(e.parts, rc.parts, ARRAY['sites'])
                      ELSE ARRAY['sites'] END AS parts
    FROM public.comments c LEFT JOIN pg_temp.reset_ent e ON e.entity_id = c.entity_id LEFT JOIN pg_temp.reset_rec rc ON rc.id = c.entity_id;
  ALTER TABLE pg_temp.reset_comment ADD PRIMARY KEY (id);
  -- Import batches: a batch that nothing points at belongs to the imports part; a batch that rows point at (tasks, site drafts directly or through its rows,
  -- register records) goes only with them: with their part when they are of one part, with the sites part when of several (the sites part takes every
  -- project part along); a batch a kept record points at stays.
  CREATE TEMP TABLE reset_batch ON COMMIT DROP AS
    WITH refs AS (
      SELECT ti.historical_batch_id AS b, 'sites'::text AS p, false AS k FROM public.task_instances ti WHERE ti.historical_batch_id IS NOT NULL
      UNION ALL SELECT ti.admin_approve_batch_id, 'sites', false FROM public.task_instances ti WHERE ti.admin_approve_batch_id IS NOT NULL
      UNION ALL SELECT ti.historical_direct_batch_id, 'sites', false FROM public.task_instances ti WHERE ti.historical_direct_batch_id IS NOT NULL
      UNION ALL SELECT sd.batch_id, 'sites', false FROM public.site_drafts sd WHERE sd.batch_id IS NOT NULL
      UNION ALL SELECT ibr.batch_id, 'sites', false FROM public.site_drafts sd JOIN public.import_batch_rows ibr ON ibr.id = sd.batch_row_id
      UNION ALL SELECT rr.historical_direct_batch_id, x.p, e.kept
        FROM public.register_records rr JOIN pg_temp.reset_ent e ON e.entity_id = rr.entity_id
        LEFT JOIN LATERAL unnest(CASE WHEN e.kept THEN ARRAY[NULL::text] ELSE e.parts END) x(p) ON true
        WHERE rr.historical_direct_batch_id IS NOT NULL)
    SELECT b.id, CASE WHEN bool_or(coalesce(f.k, false)) THEN '{}'::text[]
                      WHEN count(f.b) = 0 THEN ARRAY['imports']
                      WHEN count(DISTINCT f.p) = 1 THEN array_agg(DISTINCT f.p)
                      ELSE ARRAY['sites'] END AS parts
    FROM public.import_batches b LEFT JOIN refs f ON f.b = b.id GROUP BY b.id;
  ALTER TABLE pg_temp.reset_batch ADD PRIMARY KEY (id);

  -- The plan of this scope: a row is kept when its parts do not overlap the closure.
  CREATE TEMP TABLE reset_plan ON COMMIT DROP AS
    SELECT p.tbl, p.action, p.part, p.parts_expr,
           CASE WHEN p.action IN ('keep', 'log') THEN 'true' ELSE format('NOT ((%s) && %L::text[])', p.parts_expr, scope) END AS keep_where,
           NULL::bigint AS rows_before, NULL::bigint AS kept_before, NULL::bigint AS rows_after, NULL::bigint AS kept_after
    FROM public.data_reset_plan() p;
  ALTER TABLE pg_temp.reset_plan ADD PRIMARY KEY (tbl);

  -- Stored objects of the deleted rows, never one that a kept row still names. They are moved (never deleted) to the quarantine directory.
  CREATE TEMP TABLE reset_files_raw (storage_key text, parts text[], kept boolean) ON COMMIT DROP;
  FOR r IN SELECT p.tbl, p.parts_expr, p.keep_where FROM pg_temp.reset_plan p
           WHERE p.tbl IN ('document_files', 'snag_photos', 'document_export_jobs', 'master_reconciliation_runs') LOOP
    EXECUTE format('INSERT INTO pg_temp.reset_files_raw SELECT t.storage_key, (%s), coalesce((%s), false) FROM public.%I t WHERE t.storage_key IS NOT NULL',
      r.parts_expr, r.keep_where, r.tbl);
  END LOOP;
  CREATE TEMP TABLE reset_files ON COMMIT DROP AS
    SELECT f.storage_key, ARRAY(SELECT DISTINCT x FROM pg_temp.reset_files_raw f2, unnest(f2.parts) x WHERE f2.storage_key = f.storage_key ORDER BY x) AS parts
    FROM (SELECT DISTINCT storage_key FROM pg_temp.reset_files_raw) f
    WHERE NOT EXISTS (SELECT 1 FROM pg_temp.reset_files_raw k WHERE k.storage_key = f.storage_key AND k.kept)
      AND f.storage_key NOT IN (SELECT b.storage_key FROM public.document_blank_forms b WHERE b.storage_key IS NOT NULL)
      AND f.storage_key NOT IN (SELECT v.storage_key FROM public.template_versions v WHERE v.storage_key IS NOT NULL);
  ALTER TABLE pg_temp.reset_files ADD PRIMARY KEY (storage_key);

  -- 4. Counts before: total and kept rows of every table, and the rows of each part (a row of several parts counts in each)
  CREATE TEMP TABLE reset_part_rows (code text, tbl text, n bigint) ON COMMIT DROP;
  FOR r IN SELECT p.tbl, p.action, p.parts_expr, p.keep_where FROM pg_temp.reset_plan p ORDER BY p.tbl LOOP
    EXECUTE format('SELECT count(*), count(*) FILTER (WHERE %s) FROM public.%I t', r.keep_where, r.tbl) INTO total, kept;
    UPDATE pg_temp.reset_plan SET rows_before = total, kept_before = kept WHERE tbl = r.tbl;
    IF r.action NOT IN ('keep', 'log') THEN
      EXECUTE format('INSERT INTO pg_temp.reset_part_rows SELECT x.code, %L, count(*) FROM public.%I t CROSS JOIN LATERAL unnest(%s) AS x(code) GROUP BY x.code',
        r.tbl, r.tbl, r.parts_expr);
    END IF;
  END LOOP;

  IF NOT p_execute THEN
    SELECT jsonb_build_object(
      'scope', sj,
      'plan', (SELECT jsonb_agg(jsonb_build_object('tbl', tbl, 'action', action, 'part', part, 'rows', rows_before, 'delete', rows_before - kept_before, 'keep', kept_before)
                 ORDER BY CASE action WHEN 'delete' THEN 1 WHEN 'mixed' THEN 2 WHEN 'optional' THEN 3 WHEN 'keep' THEN 4 ELSE 5 END, tbl) FROM pg_temp.reset_plan),
      'parts', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', x.code, 'rows', x.n, 'tables', x.tables) ORDER BY x.code), '[]'::jsonb)
                FROM (SELECT code, sum(n) AS n, jsonb_object_agg(tbl, n ORDER BY tbl) AS tables FROM pg_temp.reset_part_rows WHERE n > 0 GROUP BY code) x),
      'files', (SELECT count(*) FROM pg_temp.reset_files)) INTO res;
    DROP TABLE pg_temp.reset_part_rows, pg_temp.reset_files, pg_temp.reset_files_raw, pg_temp.reset_plan, pg_temp.reset_batch, pg_temp.reset_comment,
      pg_temp.reset_slot, pg_temp.reset_rec, pg_temp.reset_ent, pg_temp.reset_keep_users;
    RETURN res;
  END IF;

  -- 5. The deletes, in foreign-key order, each table reduced with the predicate the checks use (any error rolls everything back). The guard triggers let
  -- this role through while the marker names this transaction. Deleting register rows that feed the dates of kept tasks lets the calculation layer
  -- recalculate them (milestones, gate states), as any change of those registers does (audited; see the checks).
  SELECT coalesce(max(id), 0) INTO a_mark FROM public.audit_log;
  FOREACH t IN ARRAY ord LOOP
    IF t = 'site_drafts' THEN
      -- site drafts and import batch rows point at each other (no-action keys, checked at the end of the statement): one statement removes both
      EXECUTE format('WITH d AS (DELETE FROM public.site_drafts t WHERE (%s) IS NOT TRUE RETURNING 1) DELETE FROM public.import_batch_rows t WHERE (%s) IS NOT TRUE',
        (SELECT p.keep_where FROM pg_temp.reset_plan p WHERE p.tbl = 'site_drafts'), (SELECT p.keep_where FROM pg_temp.reset_plan p WHERE p.tbl = 'import_batch_rows'));
    ELSE
      PERFORM public.data_reset_delete_unkept(t);
    END IF;
  END LOOP;
  -- The identity parts, through the identity owner (users are deactivated, assignments, delegations and groups removed).
  IF scope && ARRAY['users', 'roles'] THEN
    ident := public.idm_data_reset_identity(scope, ARRAY(SELECT k.id FROM pg_temp.reset_keep_users k));
  END IF;
  -- What the system itself wrote meanwhile: the milestones of kept tasks recalculated by the calculation layer, and the saved views of a deactivated owner
  -- moved to the direct manager (sv_owner_left, on every deactivation). Anything else in the Audit Log rolls the reset back.
  SELECT string_agg(DISTINCT a.action, ', ') INTO bad FROM public.audit_log a
  WHERE a.id > a_mark AND a.action NOT IN ('milestone_prefill', 'milestone_calculated', 'milestone_recalculated', 'saved_view.owner_left');
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'reset-project-data: unexpected audit rows during the reset, nothing was reset: %', bad; END IF;
  SELECT count(*) INTO n_side FROM public.audit_log a WHERE a.id > a_mark;
  -- the state the calculation layer keeps for kept sites (gate states, calculated milestone steps, gate events) may grow; no kept row may go
  IF NOT ('sites' = ANY (scope)) THEN exempt := exempt || ARRAY['workflow_steps', 'site_gate_state', 'site_gate_events']; END IF;
  IF 'users' = ANY (scope) THEN exempt := exempt || ARRAY['saved_view_targets', 'saved_view_versions']; END IF;
  -- deactivating accounts (identity scope) writes security-log rows by trigger: the log may grow, no row may go
  IF scope && ARRAY['users', 'roles'] THEN exempt := exempt || ARRAY['security_log', 'security_log_chain']; END IF;

  -- 6. The checks (before anything is added to the logs)
  FOR r IN SELECT tbl, keep_where FROM pg_temp.reset_plan ORDER BY tbl LOOP
    EXECUTE format('SELECT count(*), count(*) FILTER (WHERE %s) FROM public.%I t', r.keep_where, r.tbl) INTO total, kept;
    UPDATE pg_temp.reset_plan SET rows_after = total, kept_after = kept WHERE tbl = r.tbl;
  END LOOP;
  SELECT string_agg(format('%s (%s: %s -> %s)', tbl, action, rows_before, rows_after), ', ' ORDER BY tbl) INTO bad FROM pg_temp.reset_plan
  WHERE action IN ('keep', 'log') AND rows_after <> rows_before AND tbl <> ALL (exempt);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'reset-project-data: a KEEP table changed its row count, nothing was reset: %', bad; END IF;
  -- the users part deactivates (the rows stay): every account it names is deactivated, none added or lost
  SELECT string_agg(format('%s (%s -> %s rows, %s left to deactivate)', tbl, rows_before, rows_after, rows_after - kept_after), ', ') INTO bad FROM pg_temp.reset_plan
  WHERE tbl = 'users' AND (rows_after <> rows_before OR kept_after <> rows_after);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'reset-project-data: the users part did not deactivate exactly its accounts, nothing was reset: %', bad; END IF;
  -- every other table that may lose rows holds exactly its kept rows (none lost, none left over); a table the system may add rows to (see above) keeps
  -- every kept row
  SELECT string_agg(format('%s (kept %s -> %s, left %s)', tbl, kept_before, kept_after, rows_after), ', ' ORDER BY tbl) INTO bad FROM pg_temp.reset_plan
  WHERE action IN ('delete', 'mixed', 'optional') AND tbl <> 'users'
    AND (CASE WHEN tbl = ANY (exempt) THEN kept_after < kept_before ELSE kept_after <> kept_before END OR rows_after <> kept_after);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'reset-project-data: a table lost a kept row or kept a row of the scope, nothing was reset: %', bad; END IF;

  -- 7. End every session but the kept one (each end is written to the security log by its own trigger), then the one audit row
  SELECT count(*) INTO s_before FROM public.security_log;
  CREATE TEMP TABLE reset_sessions ON COMMIT DROP AS
    SELECT id FROM public.user_sessions WHERE revoked_at IS NULL AND id IS DISTINCT FROM p_keep_session;
  UPDATE public.user_sessions SET revoked_at = now(), revoke_reason = 'project_data_reset', revoked_by = public.app_actor()
  WHERE id IN (SELECT id FROM pg_temp.reset_sessions);
  SELECT count(*) INTO n_sess FROM pg_temp.reset_sessions;

  -- Counts only: no value of any deleted row. The identity parts list the accounts deactivated (id and employee ID: the rows stay). The script acts on the
  -- server with no actor (as the migrations do); a Settings run has its actor.
  SELECT rows_before INTO a_before FROM pg_temp.reset_plan WHERE tbl = 'audit_log';
  SELECT rows_before INTO c_before FROM pg_temp.reset_plan WHERE tbl = 'audit_log_chain';
  -- s_before was measured just before the session step (identity-scope deactivation may have written security-log rows)
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason, actor_id, is_admin_override)
  SELECT 'project_data_reset', 'system', 'project_data',
    jsonb_build_object('rows', (SELECT jsonb_object_agg(tbl, rows_before ORDER BY tbl) FROM pg_temp.reset_plan WHERE action IN ('delete', 'mixed', 'optional'))),
    jsonb_build_object(
      'scope', sj,
      'deleted', (SELECT jsonb_object_agg(tbl, rows_before - rows_after ORDER BY tbl) FROM pg_temp.reset_plan
                  WHERE action IN ('delete', 'mixed', 'optional') AND tbl <> 'users' AND rows_before > rows_after),
      'kept_in_mixed', (SELECT jsonb_object_agg(tbl, kept_after ORDER BY tbl) FROM pg_temp.reset_plan WHERE action = 'mixed'),
      'keep_tables', (SELECT count(*) FROM pg_temp.reset_plan WHERE action IN ('keep', 'log')),
      'identity', ident,
      'system_rows', n_side,
      'sessions_ended', n_sess,
      'session_kept', p_keep_session,
      'files_quarantined', (SELECT count(*) FROM pg_temp.reset_files)) || coalesce(p_detail, '{}'::jsonb),
    left(btrim(p_reason), 2000), public.app_actor(), false
  RETURNING id INTO aid;

  -- The chain seals (zz_audit_log_seal, zz_security_log_seal) are deferred constraint triggers: run them now, as COMMIT would, so the checks see them.
  SET CONSTRAINTS ALL IMMEDIATE;

  SELECT count(*) INTO a_after FROM public.audit_log;
  SELECT count(*) INTO c_after FROM public.audit_log_chain;
  SELECT count(*) INTO s_after FROM public.security_log;
  IF a_after <> a_before + n_side + 1 OR c_after <> c_before + n_side + 1 THEN
    RAISE EXCEPTION 'reset-project-data: the audit log should have grown by exactly the reset row and % system rows, sealed (log % -> %, chain % -> %)',
      n_side, a_before, a_after, c_before, c_after;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.audit_log_chain WHERE audit_id = aid) THEN
    RAISE EXCEPTION 'reset-project-data: the reset audit row is not on the hash chain';
  END IF;
  IF s_after <> s_before + n_sess THEN
    RAISE EXCEPTION 'reset-project-data: the security log should have grown by one session-end row per ended session (% -> %, % sessions)', s_before, s_after, n_sess;
  END IF;
  -- Nothing else in the logs moved.
  FOR r IN SELECT tbl, rows_before FROM pg_temp.reset_plan
           WHERE action = 'log' AND tbl NOT IN ('audit_log', 'audit_log_chain', 'audit_field_changes', 'security_log', 'security_log_chain', 'log_chain_heads') LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', r.tbl) INTO total;
    IF total <> r.rows_before THEN RAISE EXCEPTION 'reset-project-data: a log changed during the reset: %', r.tbl; END IF;
  END LOOP;

  SELECT jsonb_build_object(
    'scope', sj,
    'plan', (SELECT jsonb_agg(jsonb_build_object('tbl', tbl, 'action', action, 'part', part, 'rows', rows_before, 'delete', rows_before - kept_before, 'keep', kept_before)
               ORDER BY CASE action WHEN 'delete' THEN 1 WHEN 'mixed' THEN 2 WHEN 'optional' THEN 3 WHEN 'keep' THEN 4 ELSE 5 END, tbl) FROM pg_temp.reset_plan),
    'parts', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', x.code, 'rows', x.n, 'tables', x.tables) ORDER BY x.code), '[]'::jsonb)
              FROM (SELECT code, sum(n) AS n, jsonb_object_agg(tbl, n ORDER BY tbl) AS tables FROM pg_temp.reset_part_rows WHERE n > 0 GROUP BY code) x),
    'deleted', (SELECT jsonb_object_agg(tbl, rows_before - rows_after ORDER BY tbl) FROM pg_temp.reset_plan
                WHERE action IN ('delete', 'mixed', 'optional') AND tbl <> 'users' AND rows_before > rows_after),
    'identity', ident,
    'files', (SELECT coalesce(jsonb_agg(storage_key ORDER BY storage_key), '[]'::jsonb) FROM pg_temp.reset_files),
    'audit_id', aid, 'sessions_ended', n_sess) INTO res;
  DELETE FROM public.data_reset_marker WHERE txid = txid_current();
  DROP TABLE pg_temp.reset_part_rows, pg_temp.reset_files, pg_temp.reset_files_raw, pg_temp.reset_plan, pg_temp.reset_batch, pg_temp.reset_comment,
    pg_temp.reset_slot, pg_temp.reset_rec, pg_temp.reset_ent, pg_temp.reset_keep_users, pg_temp.reset_sessions;
  RETURN res;
END $$;
