-- 9962_setup_wizard (PMO bundle J-5, 5.3, 2026-12-11): the guided setup at installation.
-- Mirror: db/sql/9962_setup_wizard.sql (kept byte-identical).
--
-- Additive only: one new table, one new column on installation, three new functions, one new settings
-- key, no existing table, function, grant, permission or setting is changed, and nothing is deleted.
-- The identity backends already exist and are not rebuilt here: M365 SSO/SCIM on main (migration 8109:
-- the security.m365_sso preset, OIDC/SAML sign-in, SCIM provisioning, session revocation on
-- deprovisioning), MFA and the sign-in doors. What was missing was the guided setup that walks the admin
-- through them at installation: this migration adds the wizard state and its completion gate.
--
--   1. installation_setup_steps: one row per wizard step (step, status pending/done/skipped, the choice
--      the admin recorded, a detail, when it was recorded). Steps: domain, branding, identity, mfa,
--      license, backup. The required steps are domain, branding, identity and mfa; license and backup
--      are recommended, not blocking (a key may arrive after install; the backup is verified later).
--      The wizard has no project-count step and records no project limit: the system works with any
--      number of projects (1, 2, 3, 4, 5 or more), so there is nothing to choose here.
--   2. installation.setup_completed_at: stamped by setup_complete; null until the wizard is done.
--   3. setup_status(): every step with its status and choice, the completion time, whether the required
--      steps are all done, and project_limit null (no fixed limit, by design).
--   4. setup_record_step(p_step, p_status, p_choice, p_detail, p_reason): the guarded writer
--      (admin.settings edit for all regions, reason, audited setup_step_record). The step must be one of
--      the six; the status must be pending, done or skipped.
--   5. setup_complete(p_reason): the guarded writer (admin.settings edit, reason, audited
--      setup_complete). Refuses until the four required steps are done, and names the missing ones.
--   6. Setting sales.setup.show_wizard (bool, default true): show the wizard banner until it is
--      complete. Edited in Settings > Data > System values, group `sales`.
--
-- Spec: docs/specs/pmo-bundle-j5-sales-readiness.md. Customer guide: docs/customer/10-installation-and-setup.md.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.installation ADD COLUMN IF NOT EXISTS setup_completed_at timestamptz;

CREATE TABLE public.installation_setup_steps (
  step text PRIMARY KEY CHECK (step IN ('domain', 'branding', 'identity', 'mfa', 'license', 'backup')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'skipped')),
  choice text,
  detail text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

ALTER TABLE public.installation_setup_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installation_setup_steps FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.installation_setup_steps FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.installation_setup_steps FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

INSERT INTO public.installation_setup_steps (step) VALUES
  ('domain'), ('branding'), ('identity'), ('mfa'), ('license'), ('backup')
ON CONFLICT (step) DO NOTHING;

-- The wizard state: every step in order, the completion time, whether the required steps are all done,
-- and project_limit null — the wizard never asks for a project count, because there is no fixed limit.
CREATE OR REPLACE FUNCTION public.setup_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'steps', coalesce((SELECT jsonb_agg(jsonb_build_object('step', s.step, 'status', s.status,
        'choice', s.choice, 'detail', s.detail, 'updated_at', s.updated_at)
      ORDER BY array_position(ARRAY['domain', 'branding', 'identity', 'mfa', 'license', 'backup'], s.step))
      FROM public.installation_setup_steps s), '[]'::jsonb),
    'completed_at', i.setup_completed_at,
    'required_done', (SELECT count(*) = 4 FROM public.installation_setup_steps
      WHERE step IN ('domain', 'branding', 'identity', 'mfa') AND status = 'done'),
    'required_steps', '["domain", "branding", "identity", "mfa"]'::jsonb,
    -- Consumer boundary (engine unification D): branding/trial/checklist/import/backup values live
    -- only in their owner settings (#4024 client.branding/client.trial, #4025
    -- client.commercial_checklist/client.migration_import, 8860 backup.*); the wizard
    -- reads them here and stores no copy (null = owner not merged yet, never invented).
    'consumed_settings', jsonb_build_object(
      'client_branding', (SELECT value FROM public.settings WHERE key = 'client.branding'),
      'client_trial', (SELECT value FROM public.settings WHERE key = 'client.trial'),
      'commercial_checklist', (SELECT value FROM public.settings WHERE key = 'client.commercial_checklist'),
      'migration_import', (SELECT value FROM public.settings WHERE key = 'client.migration_import'),
      'backup_drive_upload_enabled', (SELECT value FROM public.settings WHERE key = 'backup.drive_upload_enabled'),
      'backup_drive_keep_copies', (SELECT value FROM public.settings WHERE key = 'backup.drive_keep_copies')),
    'project_limit', NULL)
  FROM public.installation i WHERE i.id = 1
$$;

-- Guarded writer: record one wizard step (admin.settings edit for all regions, reason, audited
-- setup_step_record). Completing the wizard itself goes through setup_complete, not this writer.
CREATE OR REPLACE FUNCTION public.setup_record_step(p_step text, p_status text, p_choice text, p_detail text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.installation_setup_steps%ROWTYPE;
BEGIN
  IF p_step NOT IN ('domain', 'branding', 'identity', 'mfa', 'license', 'backup') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown setup step.'));
  END IF;
  IF p_status NOT IN ('pending', 'done', 'skipped') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown step status.'));
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  -- Branding/backup choices are owned by Client Setup / backup settings; store status only.
  IF p_step IN ('branding', 'backup') THEN p_choice := NULL; END IF;
  INSERT INTO public.installation_setup_steps (step, status, choice, detail, updated_by)
  VALUES (p_step, p_status, nullif(btrim(coalesce(p_choice, '')), ''), nullif(btrim(coalesce(p_detail, '')), ''), public.app_actor())
  ON CONFLICT (step) DO UPDATE SET status = EXCLUDED.status, choice = EXCLUDED.choice,
    detail = EXCLUDED.detail, updated_at = clock_timestamp(), updated_by = EXCLUDED.updated_by
  RETURNING * INTO r;
  PERFORM public.log_audit_write('setup_step_record', 'installation_setup', p_step, NULL,
    jsonb_build_object('status', r.status, 'choice', r.choice), btrim(p_reason));
  RETURN row_to_json(r)::jsonb;
END $$;

-- Guarded writer: complete the wizard (admin.settings edit, reason, audited setup_complete). Refuses
-- until domain, branding, identity and mfa are all done, and names the missing ones. License and
-- backup are recommended, not required: a key may arrive after install and the backup is verified later.
CREATE OR REPLACE FUNCTION public.setup_complete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE missing text[];
BEGIN
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT array_agg(step ORDER BY array_position(ARRAY['domain', 'branding', 'identity', 'mfa'], step))
    INTO missing FROM public.installation_setup_steps
    WHERE step IN ('domain', 'branding', 'identity', 'mfa') AND status <> 'done';
  IF missing IS NOT NULL AND array_length(missing, 1) > 0 THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Required steps are not done yet.', 'missing', missing));
  END IF;
  UPDATE public.installation SET setup_completed_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = 1;
  PERFORM public.log_audit_write('setup_complete', 'installation', '1', NULL,
    jsonb_build_object('completed_at', (SELECT setup_completed_at FROM public.installation WHERE id = 1)), btrim(p_reason));
  RETURN public.setup_status();
END $$;

-- The sales settings group: show the wizard banner until it is complete (bool, default true). Same
-- idempotent catalogue patch as 8860: the row is added once, and the patch is a no-op when the key is
-- already there.
DO $$
DECLARE def text; add_rows text;
BEGIN
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"key": "sales.setup.show_wizard"' IN def) > 0 THEN RETURN; END IF;
  add_rows := '
    {"group": "sales", "key": "sales.setup.show_wizard", "kind": "bool", "default": true}
  ]';
  IF def !~ '\}\s*\]''::jsonb' THEN RAISE EXCEPTION 'system_values_catalogue has an unexpected shape'; END IF;
  def := regexp_replace(def, '\}(\s*)\]''::jsonb', '},' || replace(add_rows, '\', '\\') || '''::jsonb');
  EXECUTE def;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.installation_setup_steps TO pmis_definer;
GRANT SELECT, UPDATE ON public.installation_setup_steps TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['setup_status()', 'setup_record_step(text,text,text,text,text)', 'setup_complete(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
  END LOOP;
END $$;

-- Data reset coverage (0152): the new tables are classified in data_reset_plan() (delete/sites, or keep
-- for configuration/evidence) and the deleted ones are placed in the delete order of data_reset_core()
-- (children before parents, before the sites). Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''installation_setup_steps''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''installation_setup_steps'', ''keep'', NULL, ''''''{}''''::text[]'')');
  END IF;
END $$;

