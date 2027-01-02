-- 202701021237_pm_schedules_auto_create: PM schedules may create their draft on a timer (records review 2026-12-05, gap G-C10).
-- Mirror: db/sql/202701021237_pm_schedules_auto_create.sql (kept identical to prisma/migrations/202701021237_pm_schedules_auto_create/migration.sql).
--
--   What was missing: alert_rules and link_triggers shipped empty and PM schedules were manual-only ("nothing is created by a timer. A person
--   presses 'Create draft'", pm-schedules.service.ts:30-35). The first two are covered elsewhere and NOT duplicated here: the alert rules are
--   seeded by #2939 (migration 5068: one enabled rule per kind of the closed catalogue) and the link-trigger / link-fill rules by #2075
--   (migration 4380: a proposed set, all off). This migration adds only the third part: timer-driven creation of PM drafts.
--
--   Design (opt-in per schedule, never on by default):
--   - A schedule gains auto_create (boolean, default false) and auto_create_by (the user the timer creates the draft as, required when
--     auto_create is true, an active user). Both are validated by the writer, like every other schedule field.
--   - The daily job calls pm_schedules_auto_due() and, per schedule, pm_schedule_auto_create_one() (one job step, like link_triggers_run()). For each due schedule with auto_create on,
--     the API runs one transaction per schedule whose signed job context (via = job, job_name = pm_schedules) names auto_create_by as the actor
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
-- The job (named pm_schedules) lists the due automatic schedules; the API then opens one transaction per schedule whose signed job context names the
-- schedule's creator as the actor, and calls pm_schedule_auto_create_one in it. The database never switches the actor itself.
CREATE OR REPLACE FUNCTION pm_schedules_auto_due() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- grant-gate: only the signed pm_schedules job context (app_begin; sham_app cannot forge it).
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'pm_schedules' THEN
    RAISE EXCEPTION 'pm_schedules_auto_due: the pm_schedules job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x ->> 'id', 'by', x ->> 'auto_create_by') ORDER BY x ->> 'id')
    FROM jsonb_array_elements(public.pm_schedules_json() -> 'schedules') x
    WHERE (coalesce(x ->> 'active', 'true') <> 'false' AND (x ->> 'auto_create') = 'true' AND (x ->> 'next_due')::date <= public.cal_today()) AND coalesce(x ->> 'auto_create_by', '') <> ''), '[]'::jsonb);
END $$;

-- One entry draft for one due schedule, as the named user (the context user), through the register's own create path.
CREATE OR REPLACE FUNCTION pm_schedule_auto_create_one(p_id text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s jsonb; rid uuid; me uuid := public.app_actor();
BEGIN
  -- grant-gate: the signed pm_schedules job context with the schedule's creator as the signed user; nothing else.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'pm_schedules' OR me IS NULL THEN
    RAISE EXCEPTION 'pm_schedule_auto_create_one: the pm_schedules job with a signed user only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'pm.schedules' FOR UPDATE;
  SELECT x INTO s FROM jsonb_array_elements(public.pm_schedules_json() -> 'schedules') x WHERE x ->> 'id' = p_id AND (coalesce(x ->> 'active', 'true') <> 'false' AND (x ->> 'auto_create') = 'true' AND (x ->> 'next_due')::date <= public.cal_today()) LIMIT 1;
  IF s IS NULL THEN RETURN 0; END IF;
  IF (s ->> 'auto_create_by') IS DISTINCT FROM me::text THEN
    RAISE EXCEPTION 'pm_schedule_auto_create_one: the context user is not the creator of the schedule' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- the creator must still be a live person: a deleted or break-glass user creates nothing (the API audits the failure)
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = me AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass) THEN
    RAISE EXCEPTION 'the creator of the schedule is not an active user';
  END IF;
  rid := public.reg_save_record(s ->> 'register_key', NULL::uuid, NULL::int,
    CASE WHEN coalesce(s ->> 'site_id', '') <> '' THEN (s ->> 'site_id')::uuid ELSE NULL::uuid END,
    CASE WHEN coalesce(s ->> 'record_type', '') <> '' THEN s ->> 'record_type' ELSE NULL::text END,
    coalesce(s -> 'data', '{}'::jsonb), NULL::jsonb, NULL::uuid, false);
  PERFORM public.pm_schedule_mark_generated(s ->> 'id', rid);
  PERFORM public.log_audit_write('pm_schedule_auto_created', 'register_record', rid::text, '{}'::jsonb,
    jsonb_build_object('schedule', s ->> 'id', 'register', s ->> 'register_key', 'record', rid, 'created_by', s ->> 'auto_create_by'), 'automatic draft created');
  RETURN 1;
END $$;

-- One schedule's failure (lost right, duplicate one-per-site record, invalid data) never stops the run: the API records it here, in its own transaction.
CREATE OR REPLACE FUNCTION pm_schedule_auto_failed(p_id text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- grant-gate: the signed pm_schedules job context with a signed user; nothing else.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'pm_schedules' OR public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'pm_schedule_auto_failed: the pm_schedules job with a signed user only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.log_audit_write('pm_schedule_auto_failed', 'setting', 'pm.schedules', '{}'::jsonb,
    jsonb_build_object('schedule', left(coalesce(p_id, ''), 80), 'error', left(coalesce(p_error, ''), 500)), 'automatic draft failed');
END $$;

-- 3. Owners and rights (the job runs as sham_app; nothing else changes).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pm_schedules_auto_due()', 'pm_schedule_auto_create_one(text)', 'pm_schedule_auto_failed(text,text)', 'admin_save_pm_schedules(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION pm_schedules_auto_due() TO sham_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION pm_schedule_auto_create_one(text) TO sham_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION pm_schedule_auto_failed(text, text) TO sham_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION admin_save_pm_schedules(jsonb,text,integer) TO sham_app';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pm_schedules_auto_create_applied', 'workflow', NULL,
        jsonb_build_object('auto_create', 'opt-in per schedule, draft as the named user, daily job', 'manual', 'Create draft unchanged'),
        'Records review 2026-12-05, gap G-C10 (migration 4234).');
