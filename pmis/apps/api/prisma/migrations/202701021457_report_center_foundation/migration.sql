-- 202701021457_report_center_foundation (R1-1, wave 0): Report Center foundation on the EXISTING export engine (Path B).
-- Mirror: db/sql/202701021457_report_center_foundation.sql (kept identical).
--
-- Items #672 (report scheduling), #834 (report alerts), #852 (company-contacts notice). Must-haves m-1, m-2, m-3, m-41, m-42, m-43.
-- No parallel reports/ module, no second scheduling/delivery engine: the delivery log, run snapshots, alert-hit log and
-- per-contact notice log sit on the scheduled export engine (0251) and the general alert-rules engine (0342); the centre
-- consumes and delivers on that one engine, and PMO-09 defines PMO reports and metrics (one engine, decision 8).
-- Signed embed is the default for executive sharing; a public link is REFUSED and is never built here (decision 2).
--
--   * report_deliveries (0813): the delivery register — every manual, scheduled, alert and contact-notice run, sent/failed/skipped.
--   * report_run_snapshots (E5): as-of stamp + saved snapshot per run, with retention and deletion rules.
--   * report_delivery_contacts: one row per company contact per delivery (name + address as sent, snapshot not a live reference).
--   * report_alert_hits: the alert hit log (when hit, the checked value, who received it).
--   * Settings keys reports.config and reports.company_contacts: guarded keys, System Admin or full settings delegate + reason +
--     step-up + If-Match + before/after audit. Everything that sends is OFF by default (company_contacts.enabled = false).
--   * Six notification kinds (m-41) in the closed central KINDS set and in notif_catalogue(): report_schedule_failed,
--     report_alert_hit, report_share_created, report_share_opened, report_contact_notice_failed, report_delivery_failed.
--   * Five permission actions (m-42) in the reports unit: reports.schedule, reports.share, reports.alert,
--     reports.notify_contacts, reports.configure (catalogue.ts).
--   * Full audit event log (m-43): settings changes, delivery records, per-contact notices, alert hits, purge.
--   * New tables are KEEP in the data-reset plan (patched in place, 1097 pattern); audit entities map to the reports module.
SELECT set_config('app.region_ids', '*', true);

-- 1. The delivery register (0813) -------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS report_deliveries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_key   text NOT NULL CHECK (report_key ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  schedule_id  uuid,
  owner_id     uuid NOT NULL REFERENCES users (id),
  run_kind     text NOT NULL CHECK (run_kind IN ('manual', 'scheduled', 'alert', 'contact_notice')),
  status       text NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
  format       text CHECK (format IS NULL OR format IN ('xlsx', 'pdf', 'csv')),
  as_of        timestamptz NOT NULL DEFAULT now(),
  row_count    integer CHECK (row_count IS NULL OR row_count >= 0),
  recipients   jsonb NOT NULL DEFAULT '[]'::jsonb,
  error        text CHECK (error IS NULL OR char_length(error) <= 300),
  snapshot_id  uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE report_deliveries IS '10000 (R1-1, 0813): the delivery register — every report run (manual, scheduled, alert, contact-notice) with its as-of stamp, recipients and failure, on the scheduled export engine.';
CREATE INDEX IF NOT EXISTS report_deliveries_owner_idx ON report_deliveries (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS report_deliveries_report_idx ON report_deliveries (report_key, created_at DESC);
CREATE INDEX IF NOT EXISTS report_deliveries_schedule_idx ON report_deliveries (schedule_id, created_at DESC) WHERE schedule_id IS NOT NULL;
ALTER TABLE report_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_deliveries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON report_deliveries;
CREATE POLICY rls_select ON report_deliveries FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON report_deliveries;
CREATE POLICY rls_seed_write ON report_deliveries FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- 2. Run snapshots (E5) -----------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS report_run_snapshots (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_key  text NOT NULL CHECK (report_key ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  as_of       timestamptz NOT NULL DEFAULT now(),
  row_count   integer CHECK (row_count IS NULL OR row_count >= 0),
  format      text CHECK (format IS NULL OR format IN ('xlsx', 'pdf', 'csv')),
  snapshot    jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at  timestamptz NOT NULL DEFAULT (now() + interval '90 days'),
  created_by  uuid REFERENCES users (id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE report_run_snapshots IS '10000 (R1-1, E5): a saved snapshot per report run — as-of stamp, the run spec (parts/regions/view source, filters, columns) and row count; the export file itself is the snapshot artifact. Deleted after snapshot_retention_days.';
-- The delivery points at its snapshot; the reference is added after both tables exist.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'report_deliveries_snapshot_fk') THEN
    ALTER TABLE report_deliveries ADD CONSTRAINT report_deliveries_snapshot_fk FOREIGN KEY (snapshot_id) REFERENCES report_run_snapshots (id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS report_run_snapshots_expiry_idx ON report_run_snapshots (expires_at);
CREATE INDEX IF NOT EXISTS report_run_snapshots_report_idx ON report_run_snapshots (report_key, as_of DESC);
ALTER TABLE report_run_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_run_snapshots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON report_run_snapshots;
CREATE POLICY rls_select ON report_run_snapshots FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON report_run_snapshots;
CREATE POLICY rls_seed_write ON report_run_snapshots FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- 3. Per-contact notice log (#852) -------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS report_delivery_contacts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id   uuid NOT NULL REFERENCES report_deliveries (id) ON DELETE CASCADE,
  company_name  text CHECK (company_name IS NULL OR char_length(btrim(company_name)) BETWEEN 1 AND 120),
  contact_name  text CHECK (contact_name IS NULL OR char_length(btrim(contact_name)) BETWEEN 1 AND 120),
  email         text NOT NULL CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  status        text NOT NULL CHECK (status IN ('pending', 'sent', 'failed')),
  error         text CHECK (error IS NULL OR char_length(error) <= 300),
  sent_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE report_delivery_contacts IS '10000 (R1-1, #852): one row per company contact per delivery — company + contact + address as they were at send time (a snapshot, not a live reference). A failure of one contact never drops the rest.';
CREATE INDEX IF NOT EXISTS report_delivery_contacts_delivery_idx ON report_delivery_contacts (delivery_id);
ALTER TABLE report_delivery_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_delivery_contacts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON report_delivery_contacts;
CREATE POLICY rls_select ON report_delivery_contacts FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON report_delivery_contacts;
CREATE POLICY rls_seed_write ON report_delivery_contacts FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- 4. Alert hit log (#834) ----------------------------------------------------------------------------------------
-- The ONE alert-hit log for every alert mode (canonical shape shared with the
-- alert-rules modes): mode/alert_key/report_key/rule/target/condition_id,
-- value jsonb, matched, status, channels/channel, recipients jsonb,
-- evaluated_at/fired_at. Schedule-slot checks also fill schedule_id, metric,
-- operator, threshold, hit and checked_at. One table, one recipients shape.
CREATE TABLE IF NOT EXISTS report_alert_hits (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mode           text NOT NULL DEFAULT 'scheduled' CHECK (mode IN ('instant', 'scheduled', 'condition')),
  alert_key      text,
  report_key     text CHECK (report_key ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  rule           uuid,
  target         text CHECK (target IS NULL OR char_length(btrim(target)) BETWEEN 1 AND 200),
  condition_id   uuid,
  schedule_id    uuid,
  metric         text CHECK (char_length(btrim(metric)) BETWEEN 1 AND 40),
  operator       text CHECK (operator IN ('gt', 'gte', 'lt', 'lte')),
  threshold      numeric,
  value          jsonb NOT NULL DEFAULT '{}'::jsonb,
  previous_value numeric,
  pct_change     numeric,
  matched        jsonb NOT NULL DEFAULT '[]'::jsonb,
  status         text NOT NULL DEFAULT 'fired' CHECK (status IN ('active', 'pending', 'muted', 'throttled', 'rate_limited', 'fired')),
  hit            boolean,
  channels       text CHECK (channels IN ('in_app', 'mail', 'both')),
  channel        text CHECK (channel IN ('in_app', 'email', 'both')),
  recipients     jsonb NOT NULL DEFAULT '[]'::jsonb,
  evaluated_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  fired_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  checked_at     timestamptz NOT NULL DEFAULT now(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  muted_until    timestamptz,
  note           text,
  CHECK (report_key IS NOT NULL OR rule IS NOT NULL OR alert_key IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS report_alert_hits_rule_idx ON report_alert_hits (rule, target, fired_at DESC) WHERE rule IS NOT NULL;
COMMENT ON TABLE report_alert_hits IS '10000 (R1-1, #834): the alert hit log — when checked, the checked value against its threshold, and who received it. Evaluated on the schedule cadence on the general alert-rules engine.';
CREATE INDEX IF NOT EXISTS report_alert_hits_schedule_idx ON report_alert_hits (schedule_id, checked_at DESC) WHERE schedule_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS report_alert_hits_report_idx ON report_alert_hits (report_key, checked_at DESC);
ALTER TABLE report_alert_hits ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_alert_hits FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON report_alert_hits;
CREATE POLICY rls_select ON report_alert_hits FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON report_alert_hits;
CREATE POLICY rls_seed_write ON report_alert_hits FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- 5. Settings keys (guarded, OFF by default where anything sends) --------------------------------------------------
INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.config',
        '{"version": 0, "retention_days": 365, "snapshot_retention_days": 90, "default_format": "pdf", "mail_language": "recipient", "row_limit": 5000, "hidden": [], "formats": {}, "favourites": {}, "default_recipients_per_team": {}, "logo": false, "header_en": "", "header_ar": ""}'::jsonb,
        'Report Center settings (10000, R1-1): delivery-log retention, snapshot retention, default send format and mail language, row limit, hidden reports, formats per role, favourites, default recipients per team, logo/header. Changed only through admin_set_reports_config.',
        now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.company_contacts',
        '{"version": 0, "enabled": false, "max_contacts_per_send": 20, "require_contact_opt_in": true, "notify_sender_summary": true, "sender_identity": "system", "notice_template_ar": "إشعار بتقرير {report_name} كما في {as_of}.", "notice_template_en": "Notice about report {report_name} as of {as_of}."}'::jsonb,
        'Company-contact notices (10000, R1-1, #852): OFF by default; notice only — report name + as-of time + sender note, no figures, no file. Templates are machine-checked: only {report_name}, {as_of}, {sender_note}, {sender_name} may appear. Changed only through admin_set_reports_company_contacts.',
        now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_reports_config ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_config_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_config_delete ON settings;
CREATE TRIGGER b_settings_reports_config BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.config') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_config_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.config' OR NEW.key = 'reports.config') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_config_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.config') EXECUTE FUNCTION settings_guarded_keys();

DROP TRIGGER IF EXISTS b_settings_reports_company_contacts ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_company_contacts_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_company_contacts_delete ON settings;
CREATE TRIGGER b_settings_reports_company_contacts BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.company_contacts') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_company_contacts_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.company_contacts' OR NEW.key = 'reports.company_contacts') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_company_contacts_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.company_contacts') EXECUTE FUNCTION settings_guarded_keys();

-- 6. Guarded settings doors (System Admin or full settings delegate + reason + step-up + If-Match + audit) ----------
CREATE OR REPLACE FUNCTION reports_config_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'reports settings: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE settings.key = 'reports.config';
  RETURN s.value || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION admin_set_reports_config(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int; cur jsonb; nxt jsonb; errs jsonb := '[]'::jsonb; k text; arr jsonb; e jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'reports.config' FOR UPDATE;
  cur := (SELECT value FROM public.settings WHERE key = 'reports.config');
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('', 'required', 'A settings object.'))));
  END IF;
  FOR k IN SELECT * FROM jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('retention_days', 'snapshot_retention_days', 'default_format', 'mail_language', 'row_limit', 'hidden', 'formats', 'favourites', 'default_recipients_per_team', 'logo', 'header_en', 'header_ar') THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'Not a reports setting.');
    END IF;
  END LOOP;
  IF p_body ? 'retention_days' THEN
    IF jsonb_typeof(p_body -> 'retention_days') <> 'number' OR (p_body ->> 'retention_days')::numeric <> trunc((p_body ->> 'retention_days')::numeric)
       OR (p_body ->> 'retention_days')::numeric NOT BETWEEN 30 AND 3650 THEN
      errs := errs || public.reg_err_item('/retention_days', 'out_of_range', 'From 30 to 3650 days.');
    END IF;
  END IF;
  IF p_body ? 'snapshot_retention_days' THEN
    IF jsonb_typeof(p_body -> 'snapshot_retention_days') <> 'number' OR (p_body ->> 'snapshot_retention_days')::numeric <> trunc((p_body ->> 'snapshot_retention_days')::numeric)
       OR (p_body ->> 'snapshot_retention_days')::numeric NOT BETWEEN 7 AND 3650 THEN
      errs := errs || public.reg_err_item('/snapshot_retention_days', 'out_of_range', 'From 7 to 3650 days.');
    END IF;
  END IF;
  IF p_body ? 'row_limit' THEN
    IF jsonb_typeof(p_body -> 'row_limit') <> 'number' OR (p_body ->> 'row_limit')::numeric <> trunc((p_body ->> 'row_limit')::numeric)
       OR (p_body ->> 'row_limit')::numeric NOT BETWEEN 100 AND 5000 THEN
      errs := errs || public.reg_err_item('/row_limit', 'out_of_range', 'From 100 to 5000 rows.');
    END IF;
  END IF;
  IF p_body ? 'default_format' AND NOT ((p_body ->> 'default_format') IN ('pdf', 'xlsx', 'csv')) THEN
    errs := errs || public.reg_err_item('/default_format', 'invalid', 'pdf, xlsx or csv.');
  END IF;
  IF p_body ? 'mail_language' AND NOT ((p_body ->> 'mail_language') IN ('ar', 'en', 'recipient')) THEN
    errs := errs || public.reg_err_item('/mail_language', 'invalid', 'ar, en or recipient.');
  END IF;
  IF p_body ? 'logo' AND jsonb_typeof(p_body -> 'logo') <> 'boolean' THEN
    errs := errs || public.reg_err_item('/logo', 'invalid', 'true or false.');
  END IF;
  FOR k IN SELECT * FROM (VALUES ('header_en'), ('header_ar')) AS t(k) LOOP
    IF p_body ? k AND (jsonb_typeof(p_body -> k) <> 'string' OR char_length(p_body ->> k) > 120) THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'At most 120 characters.');
    END IF;
  END LOOP;
  IF p_body ? 'hidden' THEN
    IF jsonb_typeof(p_body -> 'hidden') <> 'array' THEN
      errs := errs || public.reg_err_item('/hidden', 'invalid', 'A list of report keys.');
    ELSIF jsonb_array_length(p_body -> 'hidden') > 50
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_body -> 'hidden') x WHERE char_length(x) > 80 OR x !~ '^[a-z][a-z0-9_.-]*$') THEN
      errs := errs || public.reg_err_item('/hidden', 'invalid', 'At most 50 report keys.');
    END IF;
  END IF;
  IF p_body ? 'formats' THEN
    IF jsonb_typeof(p_body -> 'formats') <> 'object' THEN
      errs := errs || public.reg_err_item('/formats', 'invalid', 'A role maps to formats.');
    ELSIF EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'formats') f WHERE jsonb_typeof(f.value) <> 'array') THEN
      errs := errs || public.reg_err_item('/formats', 'invalid', 'A role maps to a list of formats.');
    ELSIF EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'formats') f, jsonb_array_elements_text(f.value) x WHERE x NOT IN ('csv', 'pdf', 'email')) THEN
      errs := errs || public.reg_err_item('/formats', 'invalid', 'A role maps to csv, pdf and email only.');
    END IF;
  END IF;
  IF p_body ? 'favourites' THEN
    IF jsonb_typeof(p_body -> 'favourites') <> 'object' THEN
      errs := errs || public.reg_err_item('/favourites', 'invalid', 'A user maps to report keys.');
    ELSIF EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'favourites') f WHERE jsonb_typeof(f.value) <> 'array') THEN
      errs := errs || public.reg_err_item('/favourites', 'invalid', 'A user maps to a list of report keys.');
    ELSIF EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'favourites') f WHERE jsonb_typeof(f.value) = 'array' AND jsonb_array_length(f.value) > 100) THEN
      errs := errs || public.reg_err_item('/favourites', 'invalid', 'A user maps to at most 100 report keys.');
    ELSIF EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'favourites') f, jsonb_array_elements_text(f.value) x WHERE char_length(x) > 80) THEN
      errs := errs || public.reg_err_item('/favourites', 'invalid', 'Report keys are at most 80 characters.');
    END IF;
  END IF;
  IF p_body ? 'default_recipients_per_team' THEN
    IF jsonb_typeof(p_body -> 'default_recipients_per_team') <> 'object' THEN
      errs := errs || public.reg_err_item('/default_recipients_per_team', 'invalid', 'A team maps to user ids.');
    ELSIF EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'default_recipients_per_team') f WHERE jsonb_typeof(f.value) <> 'array') THEN
      errs := errs || public.reg_err_item('/default_recipients_per_team', 'invalid', 'A team maps to a list of user ids.');
    ELSIF EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'default_recipients_per_team') f WHERE jsonb_typeof(f.value) = 'array' AND jsonb_array_length(f.value) > 20) THEN
      errs := errs || public.reg_err_item('/default_recipients_per_team', 'invalid', 'A team maps to at most 20 user ids.');
    ELSIF EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'default_recipients_per_team') f, jsonb_array_elements_text(f.value) x WHERE x !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
      errs := errs || public.reg_err_item('/default_recipients_per_team', 'invalid', 'User ids are uuids.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  nxt := jsonb_set(cur || p_body, '{version}', to_jsonb(v + 1));
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = now() WHERE key = 'reports.config';
  PERFORM public.log_audit_write('reports_config_update', 'setting', 'reports.config', cur, nxt, btrim(p_reason));
  RETURN public.reports_config_json();
END $$;

-- The machine check for a contact-notice template: only {report_name}, {as_of}, {sender_note}, {sender_name} may appear,
-- and {report_name} and {as_of} must both be present — a template with a figure in it can never be saved.
CREATE OR REPLACE FUNCTION reports_template_placeholders_ok(p_template text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT p_template IS NOT NULL
     AND p_template LIKE '%{report_name}%' AND p_template LIKE '%{as_of}%'
     AND NOT EXISTS (SELECT 1 FROM regexp_matches(p_template, '\{([a-z_]+)\}', 'g') m
                      WHERE m[1] NOT IN ('report_name', 'as_of', 'sender_note', 'sender_name'))
$$;

CREATE OR REPLACE FUNCTION reports_company_contacts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'reports settings: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE settings.key = 'reports.company_contacts';
  RETURN s.value || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION admin_set_reports_company_contacts(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int; cur jsonb; nxt jsonb; errs jsonb := '[]'::jsonb; k text;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'reports.company_contacts' FOR UPDATE;
  cur := (SELECT value FROM public.settings WHERE key = 'reports.company_contacts');
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('', 'required', 'A settings object.'))));
  END IF;
  FOR k IN SELECT * FROM jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'max_contacts_per_send', 'require_contact_opt_in', 'notify_sender_summary', 'sender_identity', 'notice_template_ar', 'notice_template_en') THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'Not a company-contacts setting.');
    END IF;
  END LOOP;
  FOR k IN SELECT * FROM (VALUES ('enabled'), ('require_contact_opt_in'), ('notify_sender_summary')) AS t(k) LOOP
    IF p_body ? k AND jsonb_typeof(p_body -> k) <> 'boolean' THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'true or false.');
    END IF;
  END LOOP;
  IF p_body ? 'max_contacts_per_send' THEN
    IF jsonb_typeof(p_body -> 'max_contacts_per_send') <> 'number' OR (p_body ->> 'max_contacts_per_send')::numeric <> trunc((p_body ->> 'max_contacts_per_send')::numeric)
       OR (p_body ->> 'max_contacts_per_send')::numeric NOT BETWEEN 1 AND 20 THEN
      errs := errs || public.reg_err_item('/max_contacts_per_send', 'out_of_range', 'From 1 to 20 contacts.');
    END IF;
  END IF;
  IF p_body ? 'sender_identity' AND NOT ((p_body ->> 'sender_identity') IN ('system', 'sender')) THEN
    errs := errs || public.reg_err_item('/sender_identity', 'invalid', 'system or sender.');
  END IF;
  FOR k IN SELECT * FROM (VALUES ('notice_template_ar'), ('notice_template_en')) AS t(k) LOOP
    IF p_body ? k THEN
      IF jsonb_typeof(p_body -> k) <> 'string' OR char_length(p_body ->> k) NOT BETWEEN 1 AND 2000 THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'From 1 to 2000 characters.');
      ELSIF NOT public.reports_template_placeholders_ok(p_body ->> k) THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'Only {report_name}, {as_of}, {sender_note} and {sender_name} may appear, and {report_name} and {as_of} are required — no figures.');
      END IF;
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  nxt := jsonb_set(cur || p_body, '{version}', to_jsonb(v + 1));
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = now() WHERE key = 'reports.company_contacts';
  PERFORM public.log_audit_write('reports_company_contacts_update', 'setting', 'reports.company_contacts', cur, nxt, btrim(p_reason));
  RETURN public.reports_company_contacts_json();
END $$;

-- 7. Delivery, contact-notice and alert-hit records (the doors the export engine and the alert engine write through) --
CREATE OR REPLACE FUNCTION report_delivery_record(p_report_key text, p_schedule_id uuid, p_owner_id uuid, p_run_kind text,
  p_status text, p_format text, p_row_count integer, p_recipients jsonb, p_error text, p_snapshot jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d uuid; s uuid; retention int;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF public.app_actor() <> p_owner_id AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'report delivery: the owner or a System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_report_key IS NULL OR p_report_key !~ '^[a-z][a-z0-9_.-]{0,79}$' THEN RAISE EXCEPTION 'report delivery: not a report key' USING ERRCODE = 'check_violation'; END IF;
  IF p_run_kind NOT IN ('manual', 'scheduled', 'alert', 'contact_notice') THEN RAISE EXCEPTION 'report delivery: not a run kind' USING ERRCODE = 'check_violation'; END IF;
  IF p_status NOT IN ('sent', 'failed', 'skipped') THEN RAISE EXCEPTION 'report delivery: not a status' USING ERRCODE = 'check_violation'; END IF;
  IF p_format IS NOT NULL AND p_format NOT IN ('xlsx', 'pdf', 'csv') THEN RAISE EXCEPTION 'report delivery: not a format' USING ERRCODE = 'check_violation'; END IF;
  IF p_row_count IS NOT NULL AND p_row_count < 0 THEN RAISE EXCEPTION 'report delivery: row count is negative' USING ERRCODE = 'check_violation'; END IF;
  IF p_recipients IS NOT NULL AND (jsonb_typeof(p_recipients) <> 'array' OR jsonb_array_length(p_recipients) > 20) THEN
    RAISE EXCEPTION 'report delivery: at most 20 recipients' USING ERRCODE = 'check_violation';
  END IF;
  IF p_error IS NOT NULL AND char_length(p_error) > 300 THEN RAISE EXCEPTION 'report delivery: error is at most 300 characters' USING ERRCODE = 'check_violation'; END IF;
  IF p_snapshot IS NOT NULL AND jsonb_typeof(p_snapshot) <> 'object' THEN RAISE EXCEPTION 'report delivery: snapshot is an object' USING ERRCODE = 'check_violation'; END IF;
  IF p_snapshot IS NOT NULL THEN
    retention := coalesce(((SELECT value FROM public.settings WHERE key = 'reports.config') ->> 'snapshot_retention_days')::int, 90);
    INSERT INTO public.report_run_snapshots (report_key, as_of, row_count, format, snapshot, expires_at, created_by)
    VALUES (p_report_key, now(), p_row_count, p_format, p_snapshot, now() + (retention || ' days')::interval, p_owner_id) RETURNING id INTO s;
  END IF;
  INSERT INTO public.report_deliveries (report_key, schedule_id, owner_id, run_kind, status, format, row_count, recipients, error, snapshot_id)
  VALUES (p_report_key, p_schedule_id, p_owner_id, p_run_kind, p_status, p_format, p_row_count, coalesce(p_recipients, '[]'::jsonb), p_error, s)
  RETURNING id INTO d;
  PERFORM public.log_audit_write('report_delivery_record', 'report_delivery', d::text, NULL,
    jsonb_build_object('report_key', p_report_key, 'schedule_id', p_schedule_id, 'run_kind', p_run_kind, 'status', p_status,
                       'format', p_format, 'row_count', p_row_count, 'snapshot_id', s), NULL);
  RETURN d;
END $$;

CREATE OR REPLACE FUNCTION report_delivery_contact_record(p_delivery_id uuid, p_company_name text, p_contact_name text,
  p_email text, p_status text, p_error text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c uuid; key_on boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_email IS NULL OR p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN RAISE EXCEPTION 'contact notice: not an address' USING ERRCODE = 'check_violation'; END IF;
  IF p_status NOT IN ('pending', 'sent', 'failed') THEN RAISE EXCEPTION 'contact notice: not a status' USING ERRCODE = 'check_violation'; END IF;
  IF p_error IS NOT NULL AND char_length(p_error) > 300 THEN RAISE EXCEPTION 'contact notice: error is at most 300 characters' USING ERRCODE = 'check_violation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.report_deliveries d WHERE d.id = p_delivery_id) THEN
    RAISE EXCEPTION 'contact notice: no such delivery' USING ERRCODE = 'no_data_found';
  END IF;
  -- A notice that was sent can only be logged while the key is ON: while OFF the send door refuses, so there is nothing to log.
  key_on := coalesce(((SELECT value FROM public.settings WHERE key = 'reports.company_contacts') ->> 'enabled')::boolean, false);
  IF p_status = 'sent' AND NOT key_on THEN RAISE EXCEPTION 'company contacts: the key is off' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.report_delivery_contacts (delivery_id, company_name, contact_name, email, status, error, sent_at)
  VALUES (p_delivery_id, nullif(btrim(coalesce(p_company_name, '')), ''), nullif(btrim(coalesce(p_contact_name, '')), ''),
          p_email, p_status, p_error, CASE WHEN p_status = 'sent' THEN now() ELSE NULL END)
  RETURNING id INTO c;
  PERFORM public.log_audit_write('report_delivery_contact_record', 'report_delivery_contact', c::text, NULL,
    jsonb_build_object('delivery_id', p_delivery_id, 'company_name', p_company_name, 'contact_name', p_contact_name,
                       'email', p_email, 'status', p_status), NULL);
  RETURN c;
END $$;

CREATE OR REPLACE FUNCTION report_alert_hit_record(p_schedule_id uuid, p_report_key text, p_metric text, p_operator text,
  p_threshold numeric, p_value numeric, p_hit boolean, p_recipients jsonb, p_channel text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE h uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_report_key IS NULL OR p_report_key !~ '^[a-z][a-z0-9_.-]{0,79}$' THEN RAISE EXCEPTION 'alert hit: not a report key' USING ERRCODE = 'check_violation'; END IF;
  IF p_metric IS NULL OR char_length(btrim(p_metric)) NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'alert hit: not a metric' USING ERRCODE = 'check_violation'; END IF;
  IF p_operator NOT IN ('gt', 'gte', 'lt', 'lte') THEN RAISE EXCEPTION 'alert hit: not an operator' USING ERRCODE = 'check_violation'; END IF;
  IF p_channel NOT IN ('in_app', 'email', 'both') THEN RAISE EXCEPTION 'alert hit: not a channel' USING ERRCODE = 'check_violation'; END IF;
  IF p_recipients IS NOT NULL AND (jsonb_typeof(p_recipients) <> 'array' OR jsonb_array_length(p_recipients) > 20) THEN
    RAISE EXCEPTION 'alert hit: at most 20 recipients' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.report_alert_hits (mode, schedule_id, report_key, metric, operator, threshold, value, hit, channel, channels, recipients, status)
  VALUES ('scheduled', p_schedule_id, p_report_key, p_metric, p_operator, p_threshold, to_jsonb(p_value), p_hit, p_channel,
          CASE p_channel WHEN 'email' THEN 'mail' ELSE p_channel END, coalesce(p_recipients, '[]'::jsonb),
          CASE WHEN p_hit THEN 'fired' ELSE 'active' END)
  RETURNING id INTO h;
  PERFORM public.log_audit_write('report_alert_hit', 'report_alert_hit', h::text, NULL,
    jsonb_build_object('schedule_id', p_schedule_id, 'report_key', p_report_key, 'metric', p_metric, 'operator', p_operator,
                       'threshold', p_threshold, 'value', p_value, 'hit', p_hit, 'channel', p_channel), NULL);
  RETURN h;
END $$;

-- Retention purge: expired snapshots go, and deliveries older than retention_days go (their per-contact rows go with them).
CREATE OR REPLACE FUNCTION report_delivery_purge() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE snaps int := 0; dels int := 0; contacts int := 0; retention int; cutoff timestamptz;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'report purge: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  retention := coalesce(((SELECT value FROM public.settings WHERE key = 'reports.config') ->> 'retention_days')::int, 365);
  cutoff := now() - (retention || ' days')::interval;
  DELETE FROM public.report_run_snapshots WHERE expires_at < now();
  GET DIAGNOSTICS snaps = ROW_COUNT;
  SELECT count(*)::int INTO contacts FROM public.report_delivery_contacts c
    WHERE c.delivery_id IN (SELECT d.id FROM public.report_deliveries d WHERE d.created_at < cutoff);
  DELETE FROM public.report_deliveries WHERE created_at < cutoff;
  GET DIAGNOSTICS dels = ROW_COUNT;
  PERFORM public.log_audit_write('report_delivery_purge', 'report_delivery', NULL, NULL,
    jsonb_build_object('snapshots_deleted', snaps, 'deliveries_deleted', dels, 'contacts_deleted', contacts,
                       'retention_days', retention), 'retention purge');
  RETURN jsonb_build_object('snapshots_deleted', snaps, 'deliveries_deleted', dels, 'contacts_deleted', contacts);
END $$;

-- 8. Six notification kinds (m-41) in the catalogue (0145), patched in place ---------------------------------------
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('report_schedule_failed' IN def) = 0 THEN
    IF position(') AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)' IN def) = 0 THEN
      RAISE EXCEPTION 'notif_catalogue: the VALUES tail was not found';
    END IF;
    def := replace(def, ') AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)',
      ',
    (26, ''report_schedule_failed'',      ''reports'', ''Scheduled report failed'',          ''فشل تقرير مجدول'',                ''report_schedule_failed'',      ARRAY[''holder''],        false, false, true,  true),
    (27, ''report_alert_hit'',            ''reports'', ''Report alert hit'',                ''تم إطلاق تنبيه تقرير'',            ''report_alert_hit'',            ARRAY[''holder''],        false, false, true,  true),
    (28, ''report_share_created'',        ''reports'', ''Report share created'',            ''تم إنشاء رابط تقرير'',             ''report_share_created'',        ARRAY[''system_admins''], true,  false, false, true),
    (29, ''report_share_opened'',         ''reports'', ''Report share opened'',             ''تم فتح رابط تقرير'',               ''report_share_opened'',         ARRAY[''holder''],        false, false, false, false),
    (30, ''report_contact_notice_failed'',''reports'', ''Company contact notice failed'',   ''فشل إشعار جهة اتصال شركة'',        ''report_contact_notice_failed'', ARRAY[''holder''],        false, false, true,  true),
    (31, ''report_delivery_failed'',      ''reports'', ''Report delivery failed'',          ''فشل تسليم تقرير'',                 ''report_delivery_failed'',      ARRAY[''holder''],        false, false, true,  true)
  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)');
    EXECUTE def;
  END IF;
END $$;

-- 9. The data-reset plan keeps the new tables (m-2; 1097 pattern, patched in place) ---------------------------------
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('report_deliveries' IN def) = 0 THEN
    IF position('''contractor_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no contractor_rules anchor'; END IF;
    def := replace(def, '''contractor_rules''', '''contractor_rules'', ''report_deliveries'', ''report_run_snapshots'', ''report_delivery_contacts'', ''report_alert_hits''');
    EXECUTE def;
  END IF;
END $$;

-- 10. Audit entities map to the reports module (1085 pattern) -------------------------------------------------------
UPDATE settings s
   SET value = n.add || s.value, updated_at = now()
  FROM (SELECT jsonb_strip_nulls(jsonb_build_object(
          'report_delivery', 'reports', 'report_run_snapshot', 'reports',
          'report_delivery_contact', 'reports', 'report_alert_hit', 'reports')) AS add) n
 WHERE s.key = 'logs.audit.entity_modules' AND jsonb_typeof(s.value) = 'object';

-- 11. Grants (1097 pattern) -----------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.report_deliveries, public.report_run_snapshots, public.report_delivery_contacts, public.report_alert_hits TO sham_definer;
  GRANT SELECT, UPDATE ON public.report_deliveries, public.report_run_snapshots, public.report_delivery_contacts, public.report_alert_hits TO pmis_reset_owner;
  FOREACH f IN ARRAY ARRAY['reports_config_json()', 'admin_set_reports_config(jsonb,text,integer)',
    'reports_company_contacts_json()', 'admin_set_reports_company_contacts(jsonb,text,integer)',
    'reports_template_placeholders_ok(text)',
    'report_delivery_record(text,uuid,uuid,text,text,text,integer,jsonb,text,jsonb)',
    'report_delivery_contact_record(uuid,text,text,text,text,text)',
    'report_alert_hit_record(uuid,text,text,text,numeric,numeric,boolean,jsonb,text)',
    'report_delivery_purge()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION reports_config_json(), admin_set_reports_config(jsonb,text,integer),
      reports_company_contacts_json(), admin_set_reports_company_contacts(jsonb,text,integer),
      reports_template_placeholders_ok(text),
      report_delivery_record(text,uuid,uuid,text,text,text,integer,jsonb,text,jsonb),
      report_delivery_contact_record(uuid,text,text,text,text,text),
      report_alert_hit_record(uuid,text,text,text,numeric,numeric,boolean,jsonb,text),
      report_delivery_purge() TO sham_app;
  END IF;
END $$;
