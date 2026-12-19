-- 0896_report_scheduling: scheduling on the scheduled export engine (R1-3; items #672, #834; Path B).
-- Mirror: db/sql/0896_report_scheduling.sql (kept identical to prisma/migrations/0896_report_scheduling/migration.sql).
--
-- WHAT. The scheduled exports (0251, 0659, 0861) gain everything the Report Center research requires, as an extension
-- of the same settings key (`master_export.schedules`) and the same functions — no separate report_schedules table:
--   * `send_time` (m-14): a specific send hour per schedule (00:00-23:00 Libya time, default 08:00). `export_schedule_next`
--     keeps its old midnight semantics for schedules without a send time, so nothing already scheduled moves.
--   * `recipients` (m-15): 1 to 20 recipients, each an active user holding read grants on the report (`reports.view`).
--     Checked at save and at every run; a recipient who lost the grant is dropped and the drop is noted in the delivery
--     log (through `report_schedule_delivery_note`, which writes to `report_deliveries` once R1-1 has created it and is a
--     no-op until then). An empty list means the owner only.
--   * `kind` (P1-11): the schedule type — `report` (a register view or Master export, as before) or one of the three
--     scheduled PMO packs (`pmo_portfolio_pack`, `pmo_gate_pack`, `pmo_benefits_pack`). A pack runs through the same start
--     path; while its backing content has not landed, the run records the dependency (`report_pmo_pack_ready`) instead of
--     starting an export that cannot be built.
--   * `deleted` (m-17): soft delete; the list keeps deleted items with `deleted: true` so they can be restored, and a
--     deleted schedule never runs. Pause/resume is the existing `enabled` switch.
--   * retry once, then notify the owner (m-16): `export_schedule_mark_attempt` keeps a failed schedule due for one retry
--     and, on the second failure, records the error and notifies the owner (`report_schedule_failed`; the KINDS entry is
--     R1-1's, the row is written here).
--   * ownership transfer and auto-stop (m-24): `export_schedule_transfer` (owner or System Admin, the new owner must be
--     active and hold `reports.view`, audited) and `export_schedule_autopause_inactive` (the hourly job pauses the
--     schedules of owners who are no longer active).
--   * the alert slot on a schedule (m-19 fallback): `alert` (metric/op/value/pending/cooldown/channels) is stored by
--     `export_schedule_save` and evaluated by `report_schedule_alert_evaluate`; the evaluation itself lives in 0900.
-- The 5-schedules-per-user cap of 0251 is unchanged: the research lists 20 as a design value, but the live cap is 5
-- and no must-have of this PR changes it.
-- DEPENDENCIES. The delivery log (`report_deliveries`) is R1-1's (migration 0813); until it lands, the delivery notes
-- are no-ops and nothing fails. The PMO packs need the intelligence content of R1-6/R1-7 and the J-1 dictionary.

-- The delivery note: one row per event in the delivery log once R1-1 has created it (its columns are R1-1's 0813
-- contract: schedule_id, kind, detail); an audit row is always written, so the event is never lost even while the
-- log table is absent or its columns differ.
CREATE OR REPLACE FUNCTION report_schedule_delivery_note(p_schedule_id uuid, p_kind text, p_detail text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE landed boolean := false;
BEGIN
  IF to_regclass('public.report_deliveries') IS NOT NULL THEN
    BEGIN
      EXECUTE 'INSERT INTO public.report_deliveries (schedule_id, kind, detail) VALUES ($1, $2, $3)'
        USING p_schedule_id, p_kind, left(p_detail, 1000);
      landed := true;
    EXCEPTION WHEN undefined_table OR undefined_column THEN
      landed := false;
    END;
  END IF;
  PERFORM public.log_audit_write('report_schedule_delivery_note', 'export_schedule', p_schedule_id::text, NULL,
    jsonb_build_object('kind', p_kind, 'detail', left(p_detail, 1000), 'logged', landed), 'report schedule delivery note');
  RETURN landed;
END $$;

-- Whether a PMO pack can be built now (P1-11): its backing content has landed. Until then the run records the
-- dependency instead of starting an export that cannot be built.
CREATE OR REPLACE FUNCTION report_pmo_pack_ready(p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_kind = 'pmo_portfolio_pack' THEN
    RETURN jsonb_build_object('ready', to_regclass('public.pmo_metric_definitions') IS NOT NULL,
      'dependency', 'J-1 metric dictionary');
  ELSIF p_kind = 'pmo_gate_pack' THEN
    RETURN jsonb_build_object('ready', to_regclass('public.pmo_gates') IS NOT NULL, 'dependency', '#3871 stage gates');
  ELSIF p_kind = 'pmo_benefits_pack' THEN
    RETURN jsonb_build_object('ready', to_regclass('public.pmo_benefit_reviews') IS NOT NULL,
      'dependency', 'J-1 benefit reviews (#3864 benefits register)');
  ELSE
    RETURN jsonb_build_object('ready', true, 'dependency', NULL::text);
  END IF;
END $$;

-- Drop the recipients who no longer hold read grants on the report, note the drop, and return who is left.
CREATE OR REPLACE FUNCTION export_schedule_prune_recipients(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); items jsonb; x jsonb; kept jsonb := '[]'::jsonb; dropped int := 0; r text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM 1 FROM public.settings WHERE key = 'master_export.schedules' FOR UPDATE;
  SELECT value -> 'items' INTO items FROM public.settings WHERE key = 'master_export.schedules';
  SELECT y INTO x FROM jsonb_array_elements(coalesce(items, '[]'::jsonb)) y WHERE y ->> 'id' = p_id::text AND y ->> 'owner_id' = me::text;
  IF x IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF x -> 'recipients' IS NULL THEN RETURN '[]'::jsonb; END IF;
  FOR r IN SELECT jsonb_array_elements_text(x -> 'recipients') LOOP
    IF r ~ '^[0-9a-fA-F-]{36}$' AND EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = r AND u.status = 'active' AND u.deleted_at IS NULL)
       AND public.app_has_permission(r::uuid, 'reports', 'view'::"PermissionAction") THEN
      kept := kept || to_jsonb(r);
    ELSE
      dropped := dropped + 1;
    END IF;
  END LOOP;
  IF dropped > 0 THEN
    UPDATE public.settings SET value = jsonb_build_object('items', (SELECT coalesce(jsonb_agg(
        CASE WHEN y ->> 'id' = p_id::text THEN y || jsonb_build_object('recipients', kept) ELSE y END), '[]'::jsonb)
        FROM jsonb_array_elements(value -> 'items') y)),
      updated_by = me, updated_at = clock_timestamp() WHERE key = 'master_export.schedules';
    PERFORM public.report_schedule_delivery_note(p_id, 'recipients_pruned',
      dropped || ' recipient(s) no longer hold read grants on the report and were dropped.');
  END IF;
  RETURN kept;
END $$;

-- The owner notification of a failed schedule (m-16; the KINDS entry is R1-1's, the row is written here).
CREATE OR REPLACE FUNCTION report_schedule_notify_owner(p_id uuid, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE owner uuid; nm text;
BEGIN
  SELECT (x ->> 'owner_id')::uuid, x ->> 'name' INTO owner, nm FROM public.settings s, jsonb_array_elements(s.value -> 'items') x
    WHERE s.key = 'master_export.schedules' AND x ->> 'id' = p_id::text;
  IF owner IS NULL THEN RETURN; END IF;
  PERFORM public.notify_emit(ARRAY[owner], 'report_schedule_failed',
    'Scheduled report failed: ' || coalesce(nm, p_id::text),
    'The scheduled report ' || coalesce(nm, p_id::text) || ' failed twice. Last error: ' || left(coalesce(p_error, 'failed'), 300),
    '/admin/settings/data/export', NULL, NULL, 'reports');
END $$;

-- Record an attempt: a first failure keeps the schedule due for one silent retry; the second failure records the
-- error, clears the retry and notifies the owner. A success clears the retry and records the job.
CREATE OR REPLACE FUNCTION export_schedule_mark_attempt(p_id uuid, p_job uuid, p_error text, p_retry boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cur_retries int := 0;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM 1 FROM public.settings WHERE key = 'master_export.schedules' FOR UPDATE;
  SELECT coalesce((x ->> 'retries')::int, 0) INTO cur_retries FROM public.settings s, jsonb_array_elements(s.value -> 'items') x
    WHERE s.key = 'master_export.schedules' AND x ->> 'id' = p_id::text AND x ->> 'owner_id' = me::text;
  IF p_error IS NOT NULL AND p_retry AND cur_retries < 1 THEN
    -- first failure: one silent retry, the schedule stays due
    UPDATE public.settings SET value = jsonb_build_object('items', (SELECT coalesce(jsonb_agg(
        CASE WHEN x ->> 'id' = p_id::text AND x ->> 'owner_id' = me::text
             THEN x || jsonb_build_object('retries', 1, 'last_error', left(p_error, 300)) ELSE x END), '[]'::jsonb)
        FROM jsonb_array_elements(value -> 'items') x)),
      updated_by = me, updated_at = clock_timestamp() WHERE key = 'master_export.schedules';
  ELSE
    UPDATE public.settings SET value = jsonb_build_object('items', (SELECT coalesce(jsonb_agg(
        CASE WHEN x ->> 'id' = p_id::text AND x ->> 'owner_id' = me::text
             THEN x || jsonb_build_object('retries', 0, 'last_started_at', clock_timestamp()::text, 'last_job_id', p_job, 'last_error', left(p_error, 300)) ELSE x END), '[]'::jsonb)
        FROM jsonb_array_elements(value -> 'items') x)),
      updated_by = me, updated_at = clock_timestamp() WHERE key = 'master_export.schedules';
    IF p_error IS NOT NULL THEN
      -- the owner notification and the delivery note must never abort the mark itself
      BEGIN PERFORM public.report_schedule_notify_owner(p_id, p_error); EXCEPTION WHEN OTHERS THEN NULL; END;
      BEGIN PERFORM public.report_schedule_delivery_note(p_id, 'failed', p_error); EXCEPTION WHEN OTHERS THEN NULL; END;
    END IF;
  END IF;
END $$;

-- Transfer a schedule to a new owner (m-24): the owner or a System Admin; the new owner must be active and hold
-- read grants on the report. Audited.
CREATE OR REPLACE FUNCTION export_schedule_transfer(p_id uuid, p_new_owner uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old jsonb; nw jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_new_owner IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_new_owner AND u.status = 'active' AND u.deleted_at IS NULL) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/new_owner_id', 'invalid', 'An active user.')));
  END IF;
  IF NOT public.app_has_permission(p_new_owner, 'reports', 'view'::"PermissionAction") THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/new_owner_id', 'invalid', 'The new owner must hold read grants on the report.')));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'master_export.schedules' FOR UPDATE;
  SELECT x INTO old FROM public.settings s, jsonb_array_elements(s.value -> 'items') x
    WHERE s.key = 'master_export.schedules' AND x ->> 'id' = p_id::text;
  IF old IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF (old ->> 'owner_id')::uuid <> me AND NOT public.app_actor_is_system_admin() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the owner or a System Admin transfers a schedule.'));
  END IF;
  nw := old || jsonb_build_object('owner_id', p_new_owner, 'retries', 0);
  UPDATE public.settings SET value = jsonb_build_object('items', (SELECT coalesce(jsonb_agg(
      CASE WHEN x ->> 'id' = p_id::text THEN nw ELSE x END), '[]'::jsonb) FROM jsonb_array_elements(value -> 'items') x)),
    updated_by = me, updated_at = clock_timestamp() WHERE key = 'master_export.schedules';
  PERFORM public.log_audit_write('export_schedule_transfer', 'export_schedule', p_id::text, old - 'owner_id', nw - 'owner_id', btrim(p_reason));
  RETURN public.export_schedules_json();
END $$;

-- Pause the schedules whose owner is no longer active (m-24, auto-stop): the hourly job calls this before the pass.
CREATE OR REPLACE FUNCTION export_schedule_autopause_inactive() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int := 0;
BEGIN
  IF public.app_actor() IS NOT NULL THEN RAISE EXCEPTION 'job only' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT count(*) INTO n FROM public.settings s, jsonb_array_elements(s.value -> 'items') x
    WHERE s.key = 'master_export.schedules' AND coalesce((x ->> 'enabled')::boolean, false)
      AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (x ->> 'owner_id')::uuid AND u.status = 'active' AND u.deleted_at IS NULL);
  IF n = 0 THEN RETURN 0; END IF;
  PERFORM 1 FROM public.settings WHERE key = 'master_export.schedules' FOR UPDATE;
  UPDATE public.settings SET value = jsonb_build_object('items', (SELECT coalesce(jsonb_agg(
      CASE WHEN coalesce((x ->> 'enabled')::boolean, false)
                AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (x ->> 'owner_id')::uuid AND u.status = 'active' AND u.deleted_at IS NULL)
           THEN x || jsonb_build_object('enabled', false, 'last_error', 'Owner is no longer active; transfer the schedule to resume it.') ELSE x END), '[]'::jsonb)
      FROM jsonb_array_elements(value -> 'items') x)),
    updated_at = clock_timestamp() WHERE key = 'master_export.schedules';
  RETURN n;
END $$;

-- export_schedule_next: a schedule with a send time is due at that hour of its due day (Libya time); without one,
-- the old midnight semantics stand, so nothing already scheduled moves.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.export_schedule_next(jsonb,timestamptz)'::regprocedure);
  IF position('send_time' IN def) = 0 THEN
    IF (length(def) - length(replace(def, 'RETURN (d::timestamp) AT TIME ZONE tz;', ''))) / length('RETURN (d::timestamp) AT TIME ZONE tz;') <> 1 THEN
      RAISE EXCEPTION 'export_schedule_next: the return was not found';
    END IF;
    def := replace(def, 'RETURN (d::timestamp) AT TIME ZONE tz;',
      'IF (p_item ->> ''send_time'') IS NOT NULL THEN RETURN ((d::timestamp + make_interval(hours => (p_item ->> ''send_time'')::int)) AT TIME ZONE tz); END IF;' || E'\n  RETURN (d::timestamp) AT TIME ZONE tz;');
    EXECUTE def;
  END IF;
END $$;

-- export_schedules_json: deleted schedules are listed with deleted: true (so they can be restored) and never due.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.export_schedules_json()'::regprocedure);
  IF position('deleted' IN def) = 0 THEN
    IF position('''due'', (x ->> ''enabled'')::boolean AND now() >= public.export_schedule_next(x, coalesce((x ->> ''last_started_at'')::timestamptz, (x ->> ''created_at'')::timestamptz))' IN def) = 0 THEN
      RAISE EXCEPTION 'export_schedules_json: the due expression was not found';
    END IF;
    def := replace(def, '''due'', (x ->> ''enabled'')::boolean AND now() >= public.export_schedule_next(x, coalesce((x ->> ''last_started_at'')::timestamptz, (x ->> ''created_at'')::timestamptz))',
      '''due'', (x ->> ''enabled'')::boolean AND NOT coalesce((x ->> ''deleted'')::boolean, false) AND now() >= public.export_schedule_next(x, coalesce((x ->> ''last_started_at'')::timestamptz, (x ->> ''created_at'')::timestamptz)), ''deleted'', coalesce((x ->> ''deleted'')::boolean, false)');
    EXECUTE def;
  END IF;
END $$;

-- export_schedules_due_unattended: deleted schedules never run.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.export_schedules_due_unattended()'::regprocedure);
  IF position('deleted' IN def) = 0 THEN
    IF position('AND now() >= public.export_schedule_next(x, coalesce((x ->> ''last_started_at'')::timestamptz, (x ->> ''created_at'')::timestamptz))' IN def) = 0 THEN
      RAISE EXCEPTION 'export_schedules_due_unattended: the due expression was not found';
    END IF;
    def := replace(def, 'AND now() >= public.export_schedule_next(x, coalesce((x ->> ''last_started_at'')::timestamptz, (x ->> ''created_at'')::timestamptz))',
      'AND NOT coalesce((x ->> ''deleted'')::boolean, false) AND now() >= public.export_schedule_next(x, coalesce((x ->> ''last_started_at'')::timestamptz, (x ->> ''created_at'')::timestamptz))');
    def := replace(def, '''next_due_at'', public.export_schedule_next(x, coalesce((x ->> ''last_started_at'')::timestamptz, (x ->> ''created_at'')::timestamptz))) ORDER BY x ->> ''created_at'')',
      '''next_due_at'', public.export_schedule_next(x, coalesce((x ->> ''last_started_at'')::timestamptz, (x ->> ''created_at'')::timestamptz)), ''kind'', coalesce(x ->> ''kind'', ''report''), ''recipients'', coalesce(x -> ''recipients'', ''[]''::jsonb), ''retries'', coalesce((x ->> ''retries'')::int, 0)) ORDER BY x ->> ''created_at'')');
    IF position('''kind'', coalesce(x ->> ''kind'', ''report'')' IN def) = 0 THEN
      RAISE EXCEPTION 'export_schedules_due_unattended: the returned row was not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;

-- export_schedule_save: accept send_time, recipients, kind, deleted and the alert slot (m-13..m-17, m-19 fallback, P1-11).
DO $$
DECLARE def text; a text;
BEGIN
  def := pg_get_functiondef('public.export_schedule_save(jsonb)'::regprocedure);
  IF position('send_time' IN def) = 0 THEN
    -- the top-level key list (0659 form, with the 0251 form as fallback)
    a := '''spec'', ''enabled'', ''mail'', ''unattended'') THEN';
    IF position(a IN def) = 0 THEN
      a := '''spec'', ''enabled'') THEN';
      IF position(a IN def) = 0 THEN RAISE EXCEPTION 'export_schedule_save: the key list was not found'; END IF;
      def := replace(def, a, '''spec'', ''enabled'', ''mail'', ''unattended'', ''send_time'', ''recipients'', ''kind'', ''deleted'', ''alert'') THEN');
    ELSE
      def := replace(def, a, '''spec'', ''enabled'', ''mail'', ''unattended'', ''send_time'', ''recipients'', ''kind'', ''deleted'', ''alert'') THEN');
    END IF;
    -- the spec key list: parts, regions, view, pack, format (extend whatever is there now; the top-level key
    -- list above is a different list and is never touched here)
    FOR a IN SELECT unnest(ARRAY[
      'IF k NOT IN (''parts'', ''regions'', ''view'', ''pack'', ''format'') THEN',
      'IF k NOT IN (''parts'', ''regions'', ''view'', ''pack'') THEN',
      'IF k NOT IN (''parts'', ''regions'', ''view'') THEN',
      'IF k NOT IN (''parts'', ''regions'') THEN']) LOOP
      IF position(a IN def) > 0 THEN
        def := replace(def, a, 'IF k NOT IN (''parts'', ''regions'', ''view'', ''pack'', ''format'') THEN');
        EXIT;
      END IF;
      IF a LIKE '%regions'') THEN' THEN RAISE EXCEPTION 'export_schedule_save: the spec key list was not found'; END IF;
    END LOOP;
    -- the item object: store the new fields after the unattended pair (0659 form) or the enabled pair (0251 form)
    IF position('''unattended'', coalesce((p_item ->> ''unattended'')::boolean, false),' IN def) > 0 THEN
      def := replace(def, '''unattended'', coalesce((p_item ->> ''unattended'')::boolean, false),',
        '''unattended'', coalesce((p_item ->> ''unattended'')::boolean, false), ''send_time'', (p_item ->> ''send_time'')::int, ''kind'', coalesce(p_item ->> ''kind'', ''report''), ''deleted'', coalesce((p_item ->> ''deleted'')::boolean, false), ''retries'', coalesce((old ->> ''retries'')::int, 0),');
    ELSE
      a := '''enabled'', coalesce((p_item ->> ''enabled'')::boolean, true),';
      IF position(a IN def) = 0 THEN RAISE EXCEPTION 'export_schedule_save: the item object was not found'; END IF;
      def := replace(def, a, a || E'\n    ''mail'', coalesce((p_item ->> ''mail'')::boolean, false), ''unattended'', coalesce((p_item ->> ''unattended'')::boolean, false), ''send_time'', (p_item ->> ''send_time'')::int, ''kind'', coalesce(p_item ->> ''kind'', ''report''), ''deleted'', coalesce((p_item ->> ''deleted'')::boolean, false), ''retries'', coalesce((old ->> ''retries'')::int, 0),');
    END IF;
    -- recipients and the alert slot ride on the item (validated below, before the update)
    def := replace(def, '''retries'', coalesce((old ->> ''retries'')::int, 0),',
      '''retries'', coalesce((old ->> ''retries'')::int, 0), ''recipients'', coalesce(p_item -> ''recipients'', old -> ''recipients'', ''[]''::jsonb), ''alert'', coalesce(p_item -> ''alert'', old -> ''alert''),');
    -- the new validations, before the row lock
    a := 'PERFORM 1 FROM public.settings WHERE key = ''master_export.schedules'' FOR UPDATE;';
    IF position(a IN def) = 0 THEN RAISE EXCEPTION 'export_schedule_save: the row lock was not found'; END IF;
    def := replace(def, a, $val$IF p_item ? 'send_time' AND (jsonb_typeof(p_item -> 'send_time') <> 'number' OR (p_item ->> 'send_time') !~ '^[0-9]+$' OR (p_item ->> 'send_time')::int NOT BETWEEN 0 AND 23) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/send_time', 'invalid', 'send_time is an hour from 0 to 23, Libya time.')));
  END IF;
  IF p_item ? 'kind' AND NOT (p_item ->> 'kind' IN ('report', 'pmo_portfolio_pack', 'pmo_gate_pack', 'pmo_benefits_pack')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'invalid', 'kind is report or a PMO pack.')));
  END IF;
  IF p_item ? 'deleted' AND jsonb_typeof(p_item -> 'deleted') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/deleted', 'invalid', 'true or false.')));
  END IF;
  IF p_item ? 'recipients' THEN
    IF jsonb_typeof(p_item -> 'recipients') <> 'array' OR jsonb_array_length(p_item -> 'recipients') > 20 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/recipients', 'invalid', 'At most 20 recipients.')));
    ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_item -> 'recipients') r
                  WHERE r !~ '^[0-9a-fA-F-]{36}$' OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = r AND u.status = 'active' AND u.deleted_at IS NULL)
                     OR NOT public.app_has_permission(r::uuid, 'reports', 'view'::"PermissionAction")) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/recipients', 'invalid', 'Recipients are active users holding read grants on the report.')));
    END IF;
  END IF;
  IF p_item ? 'alert' AND p_item -> 'alert' IS NOT NULL THEN
    IF jsonb_typeof(p_item -> 'alert') <> 'object' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/alert', 'invalid', 'The alert is an object.')));
    ELSIF NOT (p_item -> 'alert' ->> 'metric' IN ('count') OR (p_item -> 'alert' ->> 'metric') ~ '^[a-z][a-z0-9_]{0,39}$') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/alert/metric', 'invalid', 'metric is count or a numeric column code.')));
    ELSIF NOT (p_item -> 'alert' ->> 'op' IN ('gt', 'gte', 'lt', 'lte')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/alert/op', 'invalid', 'op is gt, gte, lt or lte.')));
    ELSIF jsonb_typeof(p_item -> 'alert' -> 'value') <> 'number' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/alert/value', 'invalid', 'value is a number.')));
    ELSIF (p_item -> 'alert' ? 'pending_minutes') AND ((p_item -> 'alert' ->> 'pending_minutes') !~ '^[0-9]+$' OR (p_item -> 'alert' ->> 'pending_minutes')::int NOT BETWEEN 0 AND 1440) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/alert/pending_minutes', 'invalid', 'pending_minutes is 0 to 1440.')));
    ELSIF (p_item -> 'alert' ? 'cooldown_hours') AND ((p_item -> 'alert' ->> 'cooldown_hours') !~ '^[0-9]+$' OR (p_item -> 'alert' ->> 'cooldown_hours')::int NOT BETWEEN 1 AND 720) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/alert/cooldown_hours', 'invalid', 'cooldown_hours is 1 to 720.')));
    ELSIF (p_item -> 'alert' ? 'channels') AND NOT (p_item -> 'alert' ->> 'channels' IN ('in_app', 'mail', 'both')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/alert/channels', 'invalid', 'channels is in_app, mail or both.')));
    END IF;
  END IF;
  $val$ || a);
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_schedule_delivery_note(uuid,text,text)', 'report_pmo_pack_ready(text)',
    'export_schedule_prune_recipients(uuid)', 'report_schedule_notify_owner(uuid,text)',
    'export_schedule_mark_attempt(uuid,uuid,text,boolean)', 'export_schedule_transfer(uuid,uuid,text)',
    'export_schedule_autopause_inactive()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_schedule_delivery_note(uuid, text, text), report_pmo_pack_ready(text),
      export_schedule_prune_recipients(uuid), report_schedule_notify_owner(uuid, text),
      export_schedule_mark_attempt(uuid, uuid, text, boolean), export_schedule_transfer(uuid, uuid, text),
      export_schedule_autopause_inactive() TO pmis_app;
  END IF;
END $$;

-- The kind joins the governed catalogue, so the type x method matrix governs it like every other type.
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''report_schedule_failed''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (92, ''report_schedule_failed'', ''reports'', ''Scheduled report failed'', ''فشل التقرير المجدول'', ''report_schedule_failed'', ARRAY[''holder''], false, false, true, false)' || anchor);
  END IF;
END $$;
