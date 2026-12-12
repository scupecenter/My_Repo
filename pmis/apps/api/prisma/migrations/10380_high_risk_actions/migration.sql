-- 10380_high_risk_actions (contract: C2-8, combined proposal v2): the central registry of high-risk actions that
-- deserve the countdown confirm, plus the setting for which actions are high-risk.
-- Mirror: apps/api/prisma/migrations/10380_high_risk_actions/migration.sql (kept byte-identical).
--
-- Design:
--   1. The table `high_risk_actions`: one row per action (action_key, e.g. 'settings.data_reset'), its risk level,
--      the countdown seconds for that row, and whether the confirm, a reason and a step-up are required. The
--      countdown default is per level (high 5 s, critical 10 s), not one duration for every action. A row is the
--      whole decision: no call site passes a `highRisk` flag any more — the confirm dialog reads the registry.
--      No such flag exists on main today (verified: zero `highRisk` / `CountdownConfirm` hits), so the seed below
--      is built from the destructive flows that do exist, not migrated from call sites.
--   2. The doors `high_risk_actions_json()` (read), `admin_set_high_risk_action(...)` (upsert, System Admin only,
--      reason, audited) and `admin_delete_high_risk_action(...)` (remove, System Admin only, reason, audited).
--      Reading needs view on admin.settings (checked in the API service); editing needs a System Admin (checked
--      in the door itself, as the other settings doors do).
--   3. Seed rows (verified destructive flows on main): settings.data_reset (clears test data before go-live),
--      registers.record_void (voids a record), settings.dlp_publish (publishes a new DLP version),
--      users.user_delete (deletes a user). The test in apps/api/test/high-risk-actions.test.ts fails when a seed
--      row is missing or when a registered action has no row.
-- Row-level security mirrors the reference tables: on and forced; every row stays readable by the definer only,
-- writes are the migration role only (`rls_seed_write`). The doors run as pmis_definer (BYPASSRLS), so they are
-- unaffected. No permission, role or grant change; pmis_app has no right on the new table at all (the doors are the
-- only way in). The definer role holds SELECT, INSERT, UPDATE, DELETE on the table so the doors can read and write it.

CREATE TABLE IF NOT EXISTS high_risk_actions (
  action_key text PRIMARY KEY CHECK (action_key ~ '^[a-z][a-z0-9_.]{1,79}$'),
  risk_level text NOT NULL CHECK (risk_level IN ('high', 'critical')),
  countdown_seconds int NOT NULL DEFAULT 5 CHECK (countdown_seconds >= 0 AND countdown_seconds <= 120),
  confirm_required boolean NOT NULL DEFAULT true,
  reason_required boolean NOT NULL DEFAULT true,
  step_up_required boolean NOT NULL DEFAULT false,
  title_en text NOT NULL,
  title_ar text NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The seed: the destructive flows that exist on main. The countdown default is per level (high 5 s, critical 10 s).
INSERT INTO high_risk_actions (action_key, risk_level, countdown_seconds, confirm_required, reason_required, step_up_required, title_en, title_ar) VALUES
  ('settings.data_reset', 'critical', 10, true, true, true, 'Clear test data', 'مسح بيانات التجربة'),
  ('registers.record_void', 'high', 5, true, true, false, 'Void the record', 'إلغاء السجل'),
  ('settings.dlp_publish', 'high', 5, true, true, true, 'Publish a new DLP version', 'نشر إصدار جديد من سياسة منع تسرب البيانات'),
  ('users.user_delete', 'critical', 10, true, true, true, 'Delete the user', 'حذف المستخدم')
ON CONFLICT (action_key) DO NOTHING;

-- Row-level security: on and forced. The API role (pmis_app) has no direct right on this table: it reads and writes only through the
-- doors below (owner pmis_definer, which bypasses row security). The only other readers are the owner of the data reset (KEEP decision)
-- and the definer. Writes by the migration role only (rls_seed_write).
ALTER TABLE high_risk_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE high_risk_actions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS high_risk_actions_read ON high_risk_actions;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'CREATE POLICY high_risk_actions_read ON high_risk_actions FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)';
  ELSE
    EXECUTE 'CREATE POLICY high_risk_actions_read ON high_risk_actions FOR SELECT TO pmis_definer USING (true)';
  END IF;
END $$;
DROP POLICY IF EXISTS rls_seed_write ON high_risk_actions;
CREATE POLICY rls_seed_write ON high_risk_actions FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- data reset (0152): the registry is configuration (KEEP). Patch the plan in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''high_risk_actions''' IN def) = 0 THEN
    IF position('''settings_scoped''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''settings_scoped''', '''settings_scoped'', ''high_risk_actions''');
  END IF;
  EXECUTE def;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.high_risk_actions TO pmis_reset_owner;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON high_risk_actions FROM pmis_app;
  END IF;
END $$;

-- The doors run as pmis_definer, so the definer needs direct table rights (without it the API hits
-- "permission denied for table high_risk_actions"). pmis_app takes nothing.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.high_risk_actions TO pmis_definer;

-- The read door: the whole registry, ordered by level then key. No argument: the caller filters client-side.
CREATE OR REPLACE FUNCTION high_risk_actions_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'action_key', action_key, 'risk_level', risk_level, 'countdown_seconds', countdown_seconds,
    'confirm_required', confirm_required, 'reason_required', reason_required, 'step_up_required', step_up_required,
    'title_en', title_en, 'title_ar', title_ar, 'updated_at', updated_at
  ) ORDER BY risk_level DESC, action_key), '[]'::jsonb)
  FROM public.high_risk_actions;
$$;

-- The guarded write: upsert one action (System Admin only, reason, audited `high_risk_action_update`).
-- A null countdown takes the default of its level (high 5 s, critical 10 s).
CREATE OR REPLACE FUNCTION admin_set_high_risk_action(p_action_key text, p_risk_level text, p_countdown_seconds int,
  p_confirm_required boolean, p_reason_required boolean, p_step_up_required boolean,
  p_title_en text, p_title_ar text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor();
  before jsonb;
  secs int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('forbidden', jsonb_build_object('detail', 'Only a System Admin changes the high-risk registry.'));
  END IF;
  IF p_action_key IS NULL OR p_action_key !~ '^[a-z][a-z0-9_.]{1,79}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/action_key', 'invalid', 'The action key is a lower-case dotted code.')));
  END IF;
  IF p_risk_level NOT IN ('high', 'critical') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/risk_level', 'invalid', 'The risk level is high or critical.')));
  END IF;
  secs := coalesce(p_countdown_seconds, CASE WHEN p_risk_level = 'critical' THEN 10 ELSE 5 END);
  IF secs < 0 OR secs > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/countdown_seconds', 'invalid', 'The countdown is 0 to 120 seconds.')));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF p_title_en IS NULL OR btrim(p_title_en) = '' OR p_title_ar IS NULL OR btrim(p_title_ar) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/title_en', 'required', 'The English and Arabic titles are required.')));
  END IF;
  SELECT to_jsonb(h) INTO before FROM public.high_risk_actions h WHERE h.action_key = p_action_key;
  INSERT INTO public.high_risk_actions (action_key, risk_level, countdown_seconds, confirm_required, reason_required, step_up_required, title_en, title_ar, updated_by)
  VALUES (p_action_key, p_risk_level, secs, coalesce(p_confirm_required, true), coalesce(p_reason_required, true), coalesce(p_step_up_required, false),
    p_title_en, p_title_ar, actor)
  ON CONFLICT (action_key) DO UPDATE SET
    risk_level = EXCLUDED.risk_level, countdown_seconds = EXCLUDED.countdown_seconds,
    confirm_required = EXCLUDED.confirm_required, reason_required = EXCLUDED.reason_required,
    step_up_required = EXCLUDED.step_up_required, title_en = EXCLUDED.title_en, title_ar = EXCLUDED.title_ar,
    updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('high_risk_action_update', 'setting', 'high-risk:' || p_action_key, before,
    (SELECT to_jsonb(h) FROM public.high_risk_actions h WHERE h.action_key = p_action_key), p_reason);
  RETURN jsonb_build_object('action_key', p_action_key, 'risk_level', p_risk_level, 'countdown_seconds', secs);
END
$$;

-- The guarded remove: an action leaves the registry, so its confirm goes back to the plain dialog (System Admin only, reason, audited).
CREATE OR REPLACE FUNCTION admin_delete_high_risk_action(p_action_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor();
  before jsonb;
  deleted_ boolean := false;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('forbidden', jsonb_build_object('detail', 'Only a System Admin changes the high-risk registry.'));
  END IF;
  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  SELECT to_jsonb(h) INTO before FROM public.high_risk_actions h WHERE h.action_key = p_action_key;
  DELETE FROM public.high_risk_actions WHERE action_key = p_action_key RETURNING true INTO deleted_;
  IF deleted_ THEN
    PERFORM public.log_audit_write('high_risk_action_delete', 'setting', 'high-risk:' || p_action_key, before, NULL, p_reason);
  END IF;
  RETURN jsonb_build_object('action_key', p_action_key, 'deleted', deleted_);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['high_risk_actions_json()', 'admin_set_high_risk_action(text,text,int,boolean,boolean,boolean,text,text,text)', 'admin_delete_high_risk_action(text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['high_risk_actions_json()', 'admin_set_high_risk_action(text,text,int,boolean,boolean,boolean,text,text,text)', 'admin_delete_high_risk_action(text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
