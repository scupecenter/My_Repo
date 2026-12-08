-- 4234_pm_schedules_auto_create: PM schedules may create their draft on a timer (records review 2026-12-05, gap G-C10).
-- Mirror: db/sql/4234_pm_schedules_auto_create.sql (kept identical to prisma/migrations/4234_pm_schedules_auto_create/migration.sql).
--
--   What was missing: alert_rules and link_triggers shipped empty and PM schedules were manual-only ("nothing is created by a timer. A person
--   presses 'Create draft'", pm-schedules.service.ts:30-35). The first two are covered elsewhere and NOT duplicated here: the alert rules are
--   seeded by #2939 (migration 5068: one enabled rule per kind of the closed catalogue) and the link-trigger / link-fill rules by #2075
--   (migration 4380: a proposed set, all off). This migration adds only the third part: timer-driven creation of PM drafts.
--
--   Design (opt-in per schedule, never on by default):
--   - A schedule gains auto_create (boolean, default false) and auto_create_by (the user the timer creates the draft as, required when
--     auto_create is true, an active user). Both are validated by the writer, like every other schedule field.
--   - The daily job calls pm_schedules_auto_create() (one job step, like link_triggers_run()). For each due schedule with auto_create on,
--     the function sets the session actor to auto_create_by (app.user_id + app.region_ids, exactly as the API does once per transaction)
--     and creates the draft through reg_save_record, the register's own create path. The register's rights, region rules, entry-holder rule
--     (Q56) and field rules apply unchanged; the draft starts in entry and goes through the normal review and approval. The timer never
--     approves anything, and pm_schedule_mark_generated moves the next due date on (one draft per due date, never a backlog), exactly as
--     the manual press does. A schedule whose creator lost the right, whose site already has the record (one-per-site), or whose data is
--     invalid fails alone: one audit row (pm_schedule_auto_failed) and the run continues with the rest. Nothing is seeded: a schedule
--     names a site, a register and field values, which is owner data, not a seed.
--   - The manual "Create draft" press is unchanged.
--
--   The writer is patched in place (repo rule 3, anchor-checked, idempotent): the two keys are allowed and validated, and they join the
--   carry-over exclusion list, so switching auto_create off sticks (the old value is not carried over last and does not win).

SELECT set_config('app.region_ids', '*', true);

-- 1. The writer accepts and validates auto_create / auto_create_by.
DO $$
DECLARE def text; n text; cnt int; blk text;
BEGIN
  def := pg_get_functiondef('public.admin_save_pm_schedules(jsonb,text,integer)'::regprocedure);
  IF position('auto_create' IN def) = 0 THEN
    -- (a) the unknown-key list gains the two keys.
    n := E'      IF k NOT IN (\'id\', \'name_en\', \'name_ar\', \'register_key\', \'site_id\', \'record_type\', \'data\', \'every\', \'unit\', \'next_due\', \'active\') THEN errs := errs || public.reg_err_item(p || \'/\' || k, \'unknown_key\', \'Unknown key.\'); END IF;';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN
      RAISE EXCEPTION 'admin_save_pm_schedules: the unknown-key line is there % times, expected 1', cnt;
    END IF;
    def := replace(def, n, E'      IF k NOT IN (\'id\', \'name_en\', \'name_ar\', \'register_key\', \'site_id\', \'record_type\', \'data\', \'every\', \'unit\', \'next_due\', \'active\', \'auto_create\', \'auto_create_by\') THEN errs := errs || public.reg_err_item(p || \'/\' || k, \'unknown_key\', \'Unknown key.\'); END IF;');

    -- (b) the validation: auto_create is a boolean; auto_create_by is a live user when on, and belongs to an automatic schedule only.
    n := E'    IF g ? \'active\' AND jsonb_typeof(g -> \'active\') <> \'boolean\' THEN errs := errs || public.reg_err_item(p || \'/active\', \'invalid\', \'true or false.\'); END IF;';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN
      RAISE EXCEPTION 'admin_save_pm_schedules: the active check is there % times, expected 1', cnt;
    END IF;
    blk := $b$
    IF g ? 'auto_create' AND jsonb_typeof(g -> 'auto_create') <> 'boolean' THEN errs := errs || public.reg_err_item(p || '/auto_create', 'invalid', 'true or false.'); END IF;
    IF jsonb_typeof(g -> 'auto_create') = 'boolean' AND (g ->> 'auto_create')::boolean THEN
      IF coalesce(g ->> 'auto_create_by', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        errs := errs || public.reg_err_item(p || '/auto_create_by', 'required', 'The person the timer creates the draft as (an active user).');
      ELSIF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = g ->> 'auto_create_by' AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass) THEN
        errs := errs || public.reg_err_item(p || '/auto_create_by', 'unknown_user', 'Not an active user.');
      END IF;
    ELSIF g ? 'auto_create_by' AND g ->> 'auto_create_by' IS NOT NULL AND btrim(g ->> 'auto_create_by') <> '' THEN
      errs := errs || public.reg_err_item(p || '/auto_create_by', 'not_applicable', 'A creator belongs to an automatic schedule only.');
    END IF;
$b$;
    def := replace(def, n, n || blk);

    -- (c) the run-history carry-over drops the two keys, so switching auto_create off sticks.
    n := E'coalesce(old - \'id\' - \'name_en\' - \'name_ar\' - \'register_key\' - \'site_id\' - \'record_type\' - \'data\' - \'every\' - \'unit\' - \'next_due\' - \'active\', \'{}\'::jsonb)';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN
      RAISE EXCEPTION 'admin_save_pm_schedules: the carry-over list is there % times, expected 1', cnt;
    END IF;
    def := replace(def, n, E'coalesce(old - \'id\' - \'name_en\' - \'name_ar\' - \'register_key\' - \'site_id\' - \'record_type\' - \'data\' - \'every\' - \'unit\' - \'next_due\' - \'active\' - \'auto_create\' - \'auto_create_by\', \'{}\'::jsonb)');

    EXECUTE def;
  END IF;
END $$;

-- 2. The timer step: one entry draft per due automatic schedule, as the named user, through the register's own create path.
CREATE OR REPLACE FUNCTION pm_schedules_auto_create() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cur jsonb; today date := public.cal_today(); s jsonb; created int := 0; failed int := 0;
  prev_user text; prev_regions text; rid uuid; emsg text;
BEGIN
  -- grant-gate: job runner only. The caller must carry the signed job context (via = job, job_name = pm_schedules, set by JobRunsService) or be a superuser session.
  IF public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'pm_schedules' THEN
    IF coalesce(current_setting('is_superuser', true), 'off') <> 'on' THEN RAISE EXCEPTION 'pm_schedules_auto_create: job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  END IF;

  PERFORM 1 FROM public.settings WHERE key = 'pm.schedules' FOR UPDATE;
  cur := public.pm_schedules_json();
  prev_user := current_setting('app.user_id', true);
  prev_regions := current_setting('app.region_ids', true);
  FOR s IN SELECT x FROM jsonb_array_elements(cur -> 'schedules') x
    WHERE coalesce(x ->> 'active', 'true') <> 'false'
      AND (x ->> 'auto_create') = 'true'
      AND (x ->> 'next_due')::date <= today LOOP
    BEGIN
      -- the creator must still be a live person: a deactivated, deleted or break-glass user creates nothing (the failure is audited below)
      IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = s ->> 'auto_create_by' AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass) THEN
        RAISE EXCEPTION 'the creator of the schedule is not an active user';
      END IF;
      -- the actor of the run is the schedule's named creator (the API sets the same two GUCs once per transaction, 003:24)
      PERFORM set_config('app.user_id', s ->> 'auto_create_by', true);
      PERFORM set_config('app.region_ids', public.app_resolve_region_ids((s ->> 'auto_create_by')::uuid), true);
      rid := public.reg_save_record(s ->> 'register_key', NULL::uuid, NULL::int,
        CASE WHEN coalesce(s ->> 'site_id', '') <> '' THEN (s ->> 'site_id')::uuid ELSE NULL::uuid END,
        CASE WHEN coalesce(s ->> 'record_type', '') <> '' THEN s ->> 'record_type' ELSE NULL::text END,
        coalesce(s -> 'data', '{}'::jsonb), NULL::jsonb, NULL::uuid, false);
      PERFORM public.pm_schedule_mark_generated(s ->> 'id', rid);
      PERFORM public.log_audit_write('pm_schedule_auto_created', 'register_record', rid::text, '{}'::jsonb,
        jsonb_build_object('schedule', s ->> 'id', 'register', s ->> 'register_key', 'record', rid, 'created_by', s ->> 'auto_create_by'), 'automatic draft created');
      created := created + 1;
    EXCEPTION WHEN others THEN
      -- one schedule's failure (lost right, duplicate one-per-site record, invalid data) never stops the run
      failed := failed + 1;
      GET STACKED DIAGNOSTICS emsg = MESSAGE_TEXT;
      PERFORM public.log_audit_write('pm_schedule_auto_failed', 'setting', 'pm.schedules', '{}'::jsonb,
        jsonb_build_object('schedule', s ->> 'id', 'register', s ->> 'register_key', 'error', left(emsg, 500)),
        'automatic draft failed');
    END;
  END LOOP;
  PERFORM set_config('app.user_id', coalesce(prev_user, ''), true);
  PERFORM set_config('app.region_ids', coalesce(prev_regions, ''), true);
  IF created + failed > 0 THEN
    PERFORM public.log_audit_write('pm_schedules_auto_create', 'setting', 'pm.schedules', '{}'::jsonb,
      jsonb_build_object('created', created, 'failed', failed, 'today', today), 'daily job');
  END IF;
  RETURN created;
END $$;

-- 3. Owners and rights (the job runs as pmis_app; nothing else changes).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pm_schedules_auto_create()', 'admin_save_pm_schedules(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION pm_schedules_auto_create() TO pmis_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION admin_save_pm_schedules(jsonb,text,integer) TO pmis_app';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pm_schedules_auto_create_applied', 'workflow', NULL,
        jsonb_build_object('auto_create', 'opt-in per schedule, draft as the named user, daily job', 'manual', 'Create draft unchanged'),
        'Records review 2026-12-05, gap G-C10 (migration 4234).');
