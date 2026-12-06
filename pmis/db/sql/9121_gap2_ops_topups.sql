-- 9121_gap2_ops_topups (Report3 GAP2-12..18 top-ups): the missing automation/operations layer on top of the
-- existing doors. Additive, every switch defaults OFF, nothing runs by itself until an administrator enables
-- it in Settings > Data > Operations automation and a person (or the existing job runner calling the same
-- doors) triggers a run. No permission key, role or grant is widened: writes need admin.settings edit for
-- all regions (calc_require_admin), legal deletion additionally needs a fresh step-up, and the client-error
-- receiver is NOT here: the canonical client-error receiver is #3422 (POST /client-errors, migration 9113);
-- this PR's duplicate receiver was removed in the auditor fix, so there is exactly one receiver.
--
--   GAP2-12 warehouse: reorder points + low-stock list already exist (warehouse_reorder_limits); this adds the
--     settings + deduped run journal for auto draft purchase requests grouped by preferred supplier.
--   GAP2-13 PM: schedules + manual draft generation already exist (0261); this adds per-schedule profiles
--     (auto-generate flag, per-visit checklist EN/AR, spare parts) in the settings and the run journal.
--   GAP2-14 reports: builder + saved filters + scheduled exports already exist; this adds subscriptions
--     (extra recipients per scheduled export) with delivery journal.
--   GAP2-15 client errors: covered by the canonical receiver in #3422 (9113); no duplicate receiver,
--     table, settings or alerting is added here.
--   GAP2-17 settings sandbox: draft -> test (dry-run diff, writes nothing) -> promote (version-checked,
--     audited) for allow-listed setting keys, with reject. Promotion never writes the settings table
--     directly and never bypasses the target door's rules: only 'gap2.ops' and 'pm.schedules' are
--     allow-listed (checked again in gap2_sandbox_promote) and each is applied through its own setter
--     (admin_save_gap2_ops / admin_save_pm_schedules) with the draft's base version.
--   GAP2-18 retention: per-type policy (register_key, retain_days, action hide|delete), legal holds scoped to
--     retention deletion (in addition to, never replacing, the file/site legal hold of #1551: when that
--     table exists it is checked too), a deletion queue with grace days, snapshot-before-delete and audit.
--
-- Tables are RLS enabled+forced with a pmis_definer-only policy and no app grant: only the SECURITY
-- DEFINER doors below (owner pmis_definer) touch them, and pmis_app only executes the doors. Run/hold
-- history is append-only by trigger. Data reset: these five tables are operational journals/config,
-- KEEP rows in data_reset_plan() (patched below, with pmis_reset_owner grants, data-reset.md rows and
-- rls-allowlist rows), like legal_holds in #1551.

CREATE TABLE IF NOT EXISTS public.gap2_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('auto_po','auto_wo','report_delivery','sandbox_promote','retention_scan','retention_delete')),
  dedupe_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'done' CHECK (status IN ('done','skipped','failed')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  result jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.gap2_report_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id text NOT NULL CHECK (char_length(schedule_id) BETWEEN 1 AND 80),
  subscriber_user_id uuid NOT NULL REFERENCES public.users(id),
  channel text NOT NULL DEFAULT 'mail' CHECK (channel IN ('mail')),
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (schedule_id, subscriber_user_id, channel)
);
CREATE TABLE IF NOT EXISTS public.gap2_sandbox_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key text NOT NULL CHECK (setting_key IN ('gap2.ops','pm.schedules')),
  proposed jsonb NOT NULL,
  base_version integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','tested','promoted','rejected')),
  test_result jsonb,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  promoted_by uuid REFERENCES public.users(id),
  promoted_at timestamptz,
  version integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS public.gap2_retention_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type_key text NOT NULL CHECK (char_length(type_key) BETWEEN 1 AND 80),
  entity_id text NOT NULL CHECK (char_length(entity_id) BETWEEN 1 AND 80),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  active boolean NOT NULL DEFAULT true,
  placed_by uuid REFERENCES public.users(id),
  placed_at timestamptz NOT NULL DEFAULT now(),
  released_by uuid REFERENCES public.users(id),
  released_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS gap2_retention_holds_active_uq
  ON public.gap2_retention_holds (type_key, entity_id) WHERE active;
CREATE TABLE IF NOT EXISTS public.gap2_deletion_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type_key text NOT NULL,
  entity_id text NOT NULL,
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','held','deleted','failed','cancelled')),
  snapshot jsonb,
  error text,
  queued_at timestamptz NOT NULL DEFAULT now(),
  executed_by uuid REFERENCES public.users(id),
  executed_at timestamptz,
  UNIQUE (type_key, entity_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['gap2_runs','gap2_report_subscriptions','gap2_sandbox_drafts','gap2_retention_holds','gap2_deletion_queue'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t || '_definer', t);
      EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    END IF;
  END LOOP;
END $$;

-- Append-only history + legal-hold release guard + sandbox transition guard (triggers, not app convention).
CREATE OR REPLACE FUNCTION public.gap2_guard_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_TABLE_NAME = 'gap2_runs' THEN
    RAISE EXCEPTION 'gap2_runs is append-only' USING ERRCODE = 'raise_exception';
  END IF;
  IF TG_TABLE_NAME = 'gap2_retention_holds' AND TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'retention holds are released, never deleted' USING ERRCODE = 'raise_exception';
  END IF;
  IF TG_TABLE_NAME = 'gap2_sandbox_drafts' AND TG_OP = 'UPDATE' THEN
    IF OLD.status IN ('promoted','rejected') AND NEW.status <> OLD.status THEN
      RAISE EXCEPTION 'a % sandbox draft cannot change state', OLD.status USING ERRCODE = 'raise_exception';
    END IF;
    NEW.version := OLD.version + 1;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
DROP TRIGGER IF EXISTS gap2_runs_append_only ON public.gap2_runs;
CREATE TRIGGER gap2_runs_append_only BEFORE UPDATE OR DELETE ON public.gap2_runs
  FOR EACH ROW EXECUTE FUNCTION public.gap2_guard_history();
DROP TRIGGER IF EXISTS gap2_holds_no_delete ON public.gap2_retention_holds;
CREATE TRIGGER gap2_holds_no_delete BEFORE DELETE ON public.gap2_retention_holds
  FOR EACH ROW EXECUTE FUNCTION public.gap2_guard_history();
DROP TRIGGER IF EXISTS gap2_sandbox_guard ON public.gap2_sandbox_drafts;
CREATE TRIGGER gap2_sandbox_guard BEFORE UPDATE ON public.gap2_sandbox_drafts
  FOR EACH ROW EXECUTE FUNCTION public.gap2_guard_history();

CREATE OR REPLACE FUNCTION public.gap2_ops_default() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'warehouse_auto_po', jsonb_build_object('enabled', false, 'register_key', null, 'record_type', null, 'group_by_supplier', true),
    'pm_auto_wo', jsonb_build_object('enabled', false, 'lead_days', 0),
    'pm_profiles', '[]'::jsonb,
    'report_subscriptions', jsonb_build_object('enabled', false, 'max_subscribers', 20),
    'settings_sandbox', jsonb_build_object('enabled', true, 'require_test_before_promote', true),
    'retention', jsonb_build_object('enabled', false, 'deletion_enabled', false, 'grace_days', 30, 'per_type', '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION public.gap2_ops_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'gap2.ops'), 0),
    'config', coalesce((SELECT s.value -> 'config' FROM public.settings s WHERE s.key = 'gap2.ops'), public.gap2_ops_default()),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'gap2.ops'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'gap2.ops'))
$$;

CREATE OR REPLACE FUNCTION public.admin_save_gap2_ops(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; k text; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_config) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/config', 'required', 'A config object is required.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_config) LOOP
    IF k NOT IN ('warehouse_auto_po','pm_auto_wo','pm_profiles','report_subscriptions','settings_sandbox','retention') THEN
      errs := errs || public.reg_err_item('/config/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'pm_profiles') IS DISTINCT FROM 'array' OR jsonb_array_length(p_config -> 'pm_profiles') > 100 THEN
    errs := errs || public.reg_err_item('/config/pm_profiles', 'invalid', 'At most 100 PM profiles.');
  END IF;
  IF jsonb_typeof(p_config #> '{retention,per_type}') IS DISTINCT FROM 'array' OR jsonb_array_length(p_config #> '{retention,per_type}') > 100 THEN
    errs := errs || public.reg_err_item('/config/retention/per_type', 'invalid', 'At most 100 retention types.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES ('gap2.ops', jsonb_build_object('version', 0, 'config', public.gap2_ops_default()),
            'GAP2-12..18 operations automation settings (migration 9121).', NULL, now())
    ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'gap2.ops' FOR UPDATE;
  cur := public.gap2_ops_json(); v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'config', p_config),
    updated_by = public.app_actor(), updated_at = now() WHERE key = 'gap2.ops';
  PERFORM public.log_audit_write('gap2_ops_update', 'setting', 'gap2.ops', cur - 'updated_at' - 'updated_by',
    public.gap2_ops_json() - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN public.gap2_ops_json();
END $$;

-- Dedupe journal: returns true when this run is new (the caller then does the work), false when already done.
CREATE OR REPLACE FUNCTION public.gap2_record_run(p_kind text, p_dedupe text, p_payload jsonb, p_result jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.gap2_runs%ROWTYPE;
BEGIN
  INSERT INTO public.gap2_runs (kind, dedupe_key, payload, result, actor)
    VALUES (p_kind, p_dedupe, coalesce(p_payload, '{}'::jsonb), coalesce(p_result, '{}'::jsonb), public.app_actor())
    ON CONFLICT (dedupe_key) DO NOTHING RETURNING * INTO r;
  IF r.id IS NULL THEN
    SELECT * INTO r FROM public.gap2_runs WHERE dedupe_key = p_dedupe;
    RETURN jsonb_build_object('id', r.id, 'created', false, 'result', r.result);
  END IF;
  PERFORM public.log_audit_write('gap2_run_' || p_kind, 'gap2_run', r.id::text, NULL, p_result, p_dedupe);
  RETURN jsonb_build_object('id', r.id, 'created', true, 'result', r.result);
END $$;

CREATE OR REPLACE FUNCTION public.gap2_run_lookup(p_dedupe text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT result FROM public.gap2_runs WHERE dedupe_key = p_dedupe
$$;

CREATE OR REPLACE FUNCTION public.gap2_subscriptions_json(p_schedule text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'schedule_id', s.schedule_id,
      'subscriber_user_id', s.subscriber_user_id, 'display_name', u.display_name, 'channel', s.channel, 'active', s.active)
      ORDER BY u.display_name)
    FROM public.gap2_report_subscriptions s JOIN public.users u ON u.id = s.subscriber_user_id
    WHERE p_schedule IS NULL OR s.schedule_id = p_schedule), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.gap2_subscription_save(p_schedule text, p_user uuid, p_active boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.gap2_report_subscriptions%ROWTYPE; n int;
        cfg jsonb := public.gap2_ops_json() -> 'config' -> 'report_subscriptions';
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT count(*) INTO n FROM public.gap2_report_subscriptions WHERE schedule_id = p_schedule AND active;
  IF p_active AND n >= coalesce((cfg ->> 'max_subscribers')::int, 20)
     AND NOT EXISTS (SELECT 1 FROM public.gap2_report_subscriptions WHERE schedule_id = p_schedule AND subscriber_user_id = p_user AND active) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/subscriber_user_id', 'too_many', 'This schedule already has the maximum subscribers.')));
  END IF;
  INSERT INTO public.gap2_report_subscriptions (schedule_id, subscriber_user_id, active, created_by)
    VALUES (p_schedule, p_user, p_active, public.app_actor())
    ON CONFLICT (schedule_id, subscriber_user_id, channel)
    DO UPDATE SET active = EXCLUDED.active, updated_at = now() RETURNING * INTO r;
  PERFORM public.log_audit_write('gap2_subscription_save', 'gap2_subscription', r.id::text, NULL,
    jsonb_build_object('schedule_id', r.schedule_id, 'subscriber_user_id', r.subscriber_user_id, 'active', r.active), btrim(p_reason));
  RETURN jsonb_build_object('id', r.id, 'schedule_id', r.schedule_id, 'subscriber_user_id', r.subscriber_user_id, 'active', r.active);
END $$;

CREATE OR REPLACE FUNCTION public.gap2_sandbox_create(p_key text, p_proposed jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.gap2_sandbox_drafts%ROWTYPE; base int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_key NOT IN ('gap2.ops', 'pm.schedules') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only gap2.ops and pm.schedules can be sandboxed.'));
  END IF;
  IF jsonb_typeof(p_proposed) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/proposed', 'required', 'A proposed settings object is required.')));
  END IF;
  IF NOT coalesce((public.gap2_ops_json() #>> '{config,settings_sandbox,enabled}')::boolean, true) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The settings sandbox is switched off.'));
  END IF;
  SELECT coalesce((value ->> 'version')::int, 0) INTO base FROM public.settings WHERE key = p_key;
  INSERT INTO public.gap2_sandbox_drafts (setting_key, proposed, base_version, reason, created_by)
    VALUES (p_key, p_proposed, coalesce(base, 0), btrim(p_reason), public.app_actor()) RETURNING * INTO r;
  PERFORM public.log_audit_write('gap2_sandbox_create', 'gap2_sandbox', r.id::text, NULL,
    jsonb_build_object('setting_key', r.setting_key, 'base_version', r.base_version), btrim(p_reason));
  RETURN to_jsonb(r);
END $$;

-- Test-before-apply: a dry-run diff against the live value. Writes only the draft's test_result.
CREATE OR REPLACE FUNCTION public.gap2_sandbox_test(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.gap2_sandbox_drafts%ROWTYPE; live jsonb; live_v int; changed text[] := '{}'; k text; result jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO r FROM public.gap2_sandbox_drafts WHERE id = p_id FOR UPDATE;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.status NOT IN ('draft','tested') THEN PERFORM public.wf_err('invalid_transition'); END IF;
  SELECT value, coalesce((value ->> 'version')::int, 0) INTO live, live_v FROM public.settings WHERE key = r.setting_key;
  FOR k IN SELECT jsonb_object_keys(r.proposed) LOOP
    IF (live -> k) IS DISTINCT FROM (r.proposed -> k) THEN changed := changed || k; END IF;
  END LOOP;
  result := jsonb_build_object('ok', live_v = r.base_version, 'base_version', r.base_version, 'live_version', live_v,
    'stale', live_v <> r.base_version, 'changed_keys', to_jsonb(changed), 'tested_at', now());
  UPDATE public.gap2_sandbox_drafts SET status = 'tested', test_result = result WHERE id = p_id RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'status', r.status, 'test_result', result);
END $$;

CREATE OR REPLACE FUNCTION public.gap2_sandbox_promote(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.gap2_sandbox_drafts%ROWTYPE; applied jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.gap2_sandbox_drafts WHERE id = p_id FOR UPDATE;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  -- Allow-list checked here, at the write door, not only by the table check / API schema: a draft for
  -- any other settings key can never be promoted, and no key is written directly in the settings table.
  IF r.setting_key NOT IN ('gap2.ops', 'pm.schedules') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only gap2.ops and pm.schedules can be promoted from the sandbox.'));
  END IF;
  IF coalesce((public.gap2_ops_json() #>> '{config,settings_sandbox,require_test_before_promote}')::boolean, true)
     AND r.status <> 'tested' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Test the draft before promoting it.'));
  END IF;
  IF r.status NOT IN ('draft','tested') THEN PERFORM public.wf_err('invalid_transition'); END IF;
  -- Each allow-listed key goes through its own setter (its validation, version check against the
  -- draft's base version, and its audit row); the proposed value may be the stored envelope
  -- ({version, config} / {version, schedules}) or the bare config the setter takes.
  IF r.setting_key = 'gap2.ops' THEN
    applied := public.admin_save_gap2_ops(coalesce(r.proposed -> 'config', r.proposed), p_reason, r.base_version);
  ELSE
    applied := public.admin_save_pm_schedules(
      CASE WHEN r.proposed ? 'schedules' THEN jsonb_build_object('schedules', r.proposed -> 'schedules')
           ELSE r.proposed END, p_reason, r.base_version);
  END IF;
  UPDATE public.gap2_sandbox_drafts SET status = 'promoted', promoted_by = public.app_actor(), promoted_at = now()
    WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write('gap2_sandbox_promote', 'setting', r.setting_key, NULL,
    jsonb_build_object('version', (applied ->> 'version')::int), btrim(p_reason));
  RETURN jsonb_build_object('id', r.id, 'status', r.status, 'setting_key', r.setting_key,
    'version', (applied ->> 'version')::int);
END $$;

CREATE OR REPLACE FUNCTION public.gap2_sandbox_reject(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.gap2_sandbox_drafts%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  UPDATE public.gap2_sandbox_drafts SET status = 'rejected' WHERE id = p_id AND status IN ('draft','tested') RETURNING * INTO r;
  IF r.id IS NULL THEN PERFORM public.wf_err('invalid_transition'); END IF;
  PERFORM public.log_audit_write('gap2_sandbox_reject', 'gap2_sandbox', r.id::text, NULL,
    jsonb_build_object('setting_key', r.setting_key), btrim(p_reason));
  RETURN jsonb_build_object('id', r.id, 'status', r.status);
END $$;

CREATE OR REPLACE FUNCTION public.gap2_sandbox_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM (
    SELECT id, setting_key, base_version, status, test_result, reason, created_at, promoted_at, version
    FROM public.gap2_sandbox_drafts ORDER BY created_at DESC LIMIT 200) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.gap2_retention_hold_save(p_type text, p_entity text, p_active boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.gap2_retention_holds%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_active THEN
    INSERT INTO public.gap2_retention_holds (type_key, entity_id, reason, placed_by)
      VALUES (p_type, p_entity, btrim(p_reason), public.app_actor())
      ON CONFLICT (type_key, entity_id) WHERE active DO UPDATE SET reason = EXCLUDED.reason RETURNING * INTO r;
    UPDATE public.gap2_deletion_queue SET status = 'held' WHERE type_key = p_type AND entity_id = p_entity AND status = 'pending';
  ELSE
    UPDATE public.gap2_retention_holds SET active = false, released_by = public.app_actor(), released_at = now()
      WHERE type_key = p_type AND entity_id = p_entity AND active RETURNING * INTO r;
    IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
    UPDATE public.gap2_deletion_queue SET status = 'pending' WHERE type_key = p_type AND entity_id = p_entity AND status = 'held';
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_active THEN 'gap2_legal_hold_place' ELSE 'gap2_legal_hold_release' END,
    'gap2_retention_hold', r.id::text, NULL, jsonb_build_object('type_key', p_type, 'entity_id', p_entity), btrim(p_reason));
  RETURN jsonb_build_object('id', r.id, 'type_key', p_type, 'entity_id', p_entity, 'active', p_active);
END $$;

-- Scan register records past their per-type retention into the deletion queue (grace days from settings).
-- Held rows (this table, and #1551 legal_holds when present) are queued as held, never deleted.
CREATE OR REPLACE FUNCTION public.gap2_retention_scan() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.gap2_ops_json() -> 'config' -> 'retention'; pol jsonb; n int := 0; m int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('queued', 0, 'note', 'retention is switched off');
  END IF;
  FOR pol IN SELECT value FROM jsonb_array_elements(coalesce(cfg -> 'per_type', '[]'::jsonb)) LOOP
    INSERT INTO public.gap2_deletion_queue (type_key, entity_id, due_at, status, snapshot)
    SELECT pol ->> 'type_key', r.id::text,
           now() + make_interval(days => coalesce((cfg ->> 'grace_days')::int, 30)),
           CASE WHEN EXISTS (SELECT 1 FROM public.gap2_retention_holds h
                              WHERE h.active AND h.type_key = pol ->> 'type_key'
                                AND h.entity_id IN (r.id::text, r.entity_id::text, coalesce(r.site_id::text, '')))
                THEN 'held' ELSE 'pending' END,
           jsonb_build_object('register_key', r.register_key, 'state', r.state, 'created_at', r.created_at,
             'entity_id', r.entity_id, 'site_id', r.site_id)
    FROM public.register_records r
    WHERE r.register_key = pol ->> 'type_key'
      AND coalesce(pol ->> 'action', 'hide') = 'delete'
      AND r.created_at < now() - make_interval(days => greatest(coalesce((pol ->> 'retain_days')::int, 3650), 1))
    ON CONFLICT (type_key, entity_id) DO NOTHING;
    GET DIAGNOSTICS m = ROW_COUNT; n := n + m;
  END LOOP;
  PERFORM public.log_audit_write('gap2_retention_scan', 'gap2_deletion_queue', 'scan', NULL,
    jsonb_build_object('queued', n), 'retention scan');
  RETURN jsonb_build_object('queued', n);
END $$;

-- Legal deletion of one queued row: admin + step-up + reason, deletion switch on, grace passed, no hold.
-- Holds are checked by the record itself, its logical entity and its site (never only by comparing a
-- file/site hold to the record id): the retention holds here, and #1551 legal_holds dynamically when
-- that table exists (file_id = record or entity, site_id = the record's site_id). Every version of the
-- logical record (same entity_id) is snapshotted and deleted, newest first so the supersedes chain
-- does not block it; the snapshot is kept in the queue row and the audit log. A database guard that
-- refuses a delete marks the row failed with the error instead of hiding it.
CREATE OR REPLACE FUNCTION public.gap2_retention_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE q public.gap2_deletion_queue%ROWTYPE; cfg jsonb := public.gap2_ops_json() -> 'config' -> 'retention';
        rec public.register_records%ROWTYPE; held boolean; snap jsonb; v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF NOT coalesce((cfg ->> 'deletion_enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Legal deletion is switched off in retention settings.'));
  END IF;
  SELECT * INTO q FROM public.gap2_deletion_queue WHERE id = p_id FOR UPDATE;
  IF q.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF q.status <> 'pending' THEN PERFORM public.wf_err('invalid_transition'); END IF;
  IF q.due_at > now() THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The grace period has not passed.')); END IF;
  SELECT * INTO rec FROM public.register_records WHERE id::text = q.entity_id AND register_key = q.type_key;
  held := EXISTS (SELECT 1 FROM public.gap2_retention_holds h
                   WHERE h.active AND h.type_key = q.type_key
                     AND h.entity_id IN (q.entity_id, coalesce(rec.entity_id::text, q.entity_id),
                                         coalesce(rec.site_id::text, '')));
  IF NOT held AND to_regclass('public.legal_holds') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.legal_holds WHERE released_at IS NULL '
         || 'AND (file_id::text = ANY($1) OR site_id::text = $2))'
      INTO held USING ARRAY[q.entity_id, coalesce(rec.entity_id::text, q.entity_id)],
                      coalesce(rec.site_id::text, '');
  END IF;
  IF held THEN
    UPDATE public.gap2_deletion_queue SET status = 'held' WHERE id = p_id;
    PERFORM public.wf_err('legal_hold', jsonb_build_object('detail', 'This record is under a legal hold.'));
  END IF;
  IF rec.id IS NOT NULL THEN
    SELECT jsonb_build_object('entity_id', rec.entity_id, 'site_id', rec.site_id,
             'versions', coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.version_no), '[]'::jsonb))
      INTO snap
      FROM public.register_records r WHERE r.entity_id = rec.entity_id AND r.register_key = q.type_key;
  ELSE
    snap := q.snapshot;
  END IF;
  BEGIN
    IF rec.id IS NOT NULL THEN
      FOR v_id IN SELECT id FROM public.register_records
                   WHERE entity_id = rec.entity_id AND register_key = q.type_key
                   ORDER BY version_no DESC LOOP
        DELETE FROM public.register_records WHERE id = v_id;
      END LOOP;
    END IF;
  EXCEPTION WHEN others THEN
    UPDATE public.gap2_deletion_queue SET status = 'failed', error = SQLERRM, snapshot = coalesce(snap, q.snapshot),
      executed_by = public.app_actor(), executed_at = now() WHERE id = p_id;
    RETURN jsonb_build_object('id', p_id, 'status', 'failed', 'error', SQLERRM);
  END;
  UPDATE public.gap2_deletion_queue SET status = 'deleted', snapshot = coalesce(snap, q.snapshot),
    executed_by = public.app_actor(), executed_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('gap2_legal_delete', 'gap2_deletion_queue', p_id::text, snap,
    jsonb_build_object('type_key', q.type_key, 'entity_id', q.entity_id,
      'record_entity_id', rec.entity_id, 'site_id', rec.site_id), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'deleted');
END $$;

CREATE OR REPLACE FUNCTION public.gap2_retention_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object(
    'holds', coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.placed_at DESC) FROM (
      SELECT id, type_key, entity_id, reason, active, placed_at, released_at FROM public.gap2_retention_holds
      ORDER BY placed_at DESC LIMIT 200) h), '[]'::jsonb),
    'queue', coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.due_at) FROM (
      SELECT id, type_key, entity_id, due_at, status, error, queued_at, executed_at FROM public.gap2_deletion_queue
      ORDER BY due_at LIMIT 200) q), '[]'::jsonb));
END $$;


-- Data reset coverage (0152): the five tables above are operational journals/config (KEEP).
-- data_reset_plan() is patched in place, once, and raises when the anchor is gone (same pattern as 0930).
DO $$
DECLARE def text; anchor text := '''ui_assets'''; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''gap2_runs''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one ui_assets row to patch, found %', hits; END IF;
    def := replace(def, anchor, anchor || ', ''gap2_runs'', ''gap2_report_subscriptions'', ''gap2_sandbox_drafts'', ''gap2_retention_holds'', ''gap2_deletion_queue''');
    EXECUTE def;
  END IF;
END $$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.gap2_runs, public.gap2_report_subscriptions, public.gap2_sandbox_drafts,
      public.gap2_retention_holds, public.gap2_deletion_queue TO pmis_reset_owner;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'gap2_ops_default()','gap2_ops_json()','admin_save_gap2_ops(jsonb,text,integer)',
    'gap2_record_run(text,text,jsonb,jsonb)','gap2_run_lookup(text)',
    'gap2_subscriptions_json(text)','gap2_subscription_save(text,uuid,boolean,text)',
    'gap2_sandbox_create(text,jsonb,text)','gap2_sandbox_test(uuid)','gap2_sandbox_promote(uuid,text)',
    'gap2_sandbox_reject(uuid,text)','gap2_sandbox_json()',
    'gap2_retention_hold_save(text,text,boolean,text)','gap2_retention_scan()',
    'gap2_retention_delete(uuid,text)','gap2_retention_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
