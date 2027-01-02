-- 202701021354_report_company_contact_notices (R1-5, #852): the company-contact notice flow on the R1-1 foundation.
--
-- What this builds (final-proposal.md, wave 3): m-12 (the reports.company_contacts settings — the key itself and its
-- setter are R1-1's, migration 10000; this migration only seeds the key when it is absent), m-37 (per-contact opt-in /
-- opt-out, stored and respected), m-38 (the notice template, ar/en, machine-checked to carry zero figures — the check
-- is R1-1's reports_template_placeholders_ok and is re-checked inline here), m-39 (per-contact failure handling: one
-- failure never drops the rest), m-40 (the per-contact notice log — company + contact snapshotted, not a live
-- reference), and P1-16 (the notice links to the stakeholder register and the communications plan).
--
-- Dependency: R1-1 (PR #3920, migration 10000) owns the delivery register (report_deliveries, report_run_snapshots,
-- report_delivery_contacts, report_alert_hits), the settings seed and setter, the six notification kinds and the five
-- reports permission actions. This PR branches from main, where R1-1 has not landed yet, so section 1 below carries
-- an INTERFACE COPY of R1-1's two tables this flow writes (CREATE TABLE IF NOT EXISTS, byte-identical to R1-1's
-- head 1074e55925916bc710f1e80d585195072ac2b56a): when R1-1 lands first (10000 < 10120, migrations run in name
-- order) the copy is a no-op and only the R1-5 columns of section 4 are added; when this PR is applied alone the
-- tables exist and the flow works end to end. Nothing else of R1-1 is duplicated: the settings setter, the template
-- checker and the record functions stay R1-1's, and this flow calls none of them — it writes the same tables and the
-- same audit actions directly, so the rows are identical whichever PR lands first.
--
-- Safety: the key is OFF by default (R1-1 seed); while OFF the send door refuses with action_forbidden and nothing
-- is queued. A notice carries the report name + as-of time + sender note only — no figures, no file — and the
-- template can never be saved with a figure in it (the placeholders are the closed set {report_name}, {as_of},
-- {sender_note}, {sender_name}). The sender is the System Admin or a holder of reports.export (the PermissionAction
-- enum has no notify_contacts value yet, so the catalogue action reports.notify_contacts of R1-1 cannot be checked
-- through app_can/app_has_permission today; the enum follow-up is recorded in the PR body — the gate used here,
-- reports.export + the key + per-contact opt-in + audit, is the safe superset the system can enforce now).
-- The stakeholder and plan links are plain uuid columns with no foreign key: the registers land with J-4 (#3915,
-- pmo_stakeholders / pmo_communication_plans / pmo_communication_items); until then the ids are stored as links
-- only, and the send function checks them for existence whenever the tables are present.
SELECT set_config('app.region_ids', '*', true);

-- 1. Interface copy of the R1-1 delivery register tables (see the header) ------------------------------------------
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
CREATE POLICY rls_select ON report_deliveries FOR SELECT TO sham_app, pmis_app
  USING (true);
DROP POLICY IF EXISTS rls_seed_write ON report_deliveries;
CREATE POLICY rls_seed_write ON report_deliveries FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());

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
CREATE POLICY rls_select ON report_delivery_contacts FOR SELECT TO sham_app, pmis_app
  USING (true);
DROP POLICY IF EXISTS rls_seed_write ON report_delivery_contacts;
CREATE POLICY rls_seed_write ON report_delivery_contacts FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- 2. Settings seed (m-12): the key and its setter are R1-1's; seed only when absent, with R1-1's exact value ---------
INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.company_contacts',
        '{"version": 0, "enabled": false, "max_contacts_per_send": 20, "require_contact_opt_in": true, "notify_sender_summary": true, "sender_identity": "system", "notice_template_ar": "إشعار بتقرير {report_name} كما في {as_of}.", "notice_template_en": "Notice about report {report_name} as of {as_of}."}'::jsonb,
        'Company-contact notices (10000, R1-1, #852): OFF by default; notice only — report name + as-of time + sender note, no figures, no file. Templates are machine-checked: only {report_name}, {as_of}, {sender_note}, {sender_name} may appear. Changed only through admin_set_reports_company_contacts.',
        now())
ON CONFLICT (key) DO NOTHING;

-- 3. Per-contact opt-in / opt-out (m-37) ----------------------------------------------------------------------------
-- require_contact_opt_in is true by default, so a contact receives a notice only after an explicit opt-in; when the
-- setting is switched off, every active contact with an address receives unless it opted out. Both flags are stored
-- so the choice survives either mode: opt_in = true clears opt_out, and opting out clears opt_in.
ALTER TABLE company_contacts ADD COLUMN IF NOT EXISTS report_notice_opt_in boolean NOT NULL DEFAULT false;
ALTER TABLE company_contacts ADD COLUMN IF NOT EXISTS report_notice_opt_out boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN company_contacts.report_notice_opt_in IS '10120 (R1-5, m-37): the contact agreed to receive report notices (opt-in).';
COMMENT ON COLUMN company_contacts.report_notice_opt_out IS '10120 (R1-5, m-37): the contact refused report notices (opt-out); an opt-out always wins over an opt-in.';
CREATE INDEX IF NOT EXISTS company_contacts_notice_idx ON company_contacts (party_id) WHERE is_active AND NOT report_notice_opt_out;

-- 4. Stakeholder / communications-plan links on the per-contact rows (P1-16) ----------------------------------------
-- No foreign keys: pmo_stakeholders / pmo_communication_plans / pmo_communication_items land with J-4 (#3915). The
-- send function checks the ids for existence whenever those tables are present, and records one communication item
-- on the plan for each send (best-effort) when the J-4 function exists.
ALTER TABLE report_delivery_contacts ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES company_contacts (id) ON DELETE SET NULL;
ALTER TABLE report_delivery_contacts ADD COLUMN IF NOT EXISTS company_id uuid REFERENCES external_parties (id) ON DELETE SET NULL;
ALTER TABLE report_delivery_contacts ADD COLUMN IF NOT EXISTS stakeholder_id uuid;
ALTER TABLE report_delivery_contacts ADD COLUMN IF NOT EXISTS communication_plan_id uuid;
ALTER TABLE report_delivery_contacts ADD COLUMN IF NOT EXISTS communication_item_id uuid;
COMMENT ON COLUMN report_delivery_contacts.stakeholder_id IS '10120 (R1-5, P1-16): the stakeholder-register row (pmo_stakeholders, J-4) this notice was sent for.';
COMMENT ON COLUMN report_delivery_contacts.communication_plan_id IS '10120 (R1-5, P1-16): the communications-plan row (pmo_communication_plans, J-4) this notice belongs to.';
COMMENT ON COLUMN report_delivery_contacts.communication_item_id IS '10120 (R1-5, P1-16): the plan item (pmo_communication_items, J-4) created for this send, when the plan function exists.';
CREATE INDEX IF NOT EXISTS report_delivery_contacts_contact_idx ON report_delivery_contacts (contact_id);
CREATE INDEX IF NOT EXISTS report_delivery_contacts_stakeholder_idx ON report_delivery_contacts (stakeholder_id) WHERE stakeholder_id IS NOT NULL;

-- 5. Eligibility (m-37): active, a well-formed address, not opted out, and opted in while the setting requires it ----
CREATE OR REPLACE FUNCTION report_contact_notice_eligible(p_contact_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.company_contacts c
    WHERE c.id = p_contact_id
      AND c.is_active
      AND c.email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
      AND NOT coalesce(c.report_notice_opt_out, false)
      AND (NOT coalesce((SELECT (value ->> 'require_contact_opt_in')::boolean FROM public.settings WHERE key = 'reports.company_contacts'), true)
           OR coalesce(c.report_notice_opt_in, false))
  )
$$;
COMMENT ON FUNCTION report_contact_notice_eligible(uuid) IS '10120 (R1-5, m-37): whether a company contact may receive a report notice right now.';

-- 6. Record one contact''s choice (m-37): opt in or out, audited ------------------------------------------------------
CREATE OR REPLACE FUNCTION report_contact_notice_opt_in(p_contact_id uuid, p_opt_in boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor();
  before jsonb;
BEGIN
  IF a IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_opt_in IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/opt_in', 'required', 'true or false.'))));
  END IF;
  SELECT jsonb_build_object('opt_in', c.report_notice_opt_in, 'opt_out', c.report_notice_opt_out) INTO before
    FROM public.company_contacts c WHERE c.id = p_contact_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such company contact.')); END IF;
  UPDATE public.company_contacts
     SET report_notice_opt_in = p_opt_in, report_notice_opt_out = NOT p_opt_in, updated_at = now()
   WHERE id = p_contact_id;
  PERFORM public.log_audit_write('report_contact_notice_opt_in', 'company_contact', p_contact_id::text, before,
    jsonb_build_object('opt_in', p_opt_in, 'opt_out', NOT p_opt_in), NULLIF(btrim(coalesce(p_reason, '')), ''));
  RETURN jsonb_build_object('contact_id', p_contact_id, 'opt_in', p_opt_in, 'opt_out', NOT p_opt_in);
END $$;
COMMENT ON FUNCTION report_contact_notice_opt_in(uuid, boolean, text) IS '10120 (R1-5, m-37): record a company contact''s opt-in / opt-out for report notices.';

-- 7. The send (m-38, m-39, m-40, P1-16) ------------------------------------------------------------------------------
-- One delivery row (run_kind contact_notice), then one notice per eligible contact: the template is rendered per
-- sender locale, the mail is queued through mail_enqueue_internal (the single mail door, so the mail policy and the
-- hourly cap apply), and the per-contact row is written with the company + contact + address as they were at send
-- time. Each contact runs in its own sub-transaction: a failure (suppressed mail, bad address, a record that will
-- not write) marks that contact failed and the loop goes on. Ineligible contacts are skipped, never failed. When
-- notify_sender_summary is on, a failure summary goes to the sender as an in-app notification
-- (report_contact_notice_failed, R1-1 kind). The function raises action_forbidden while the key is off and
-- validation_failed when no contact is eligible.
CREATE OR REPLACE FUNCTION report_contact_notice_send(p_report_key text, p_schedule_id uuid, p_sender_note text,
  p_contact_ids uuid[], p_stakeholder_id uuid, p_communication_plan_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor();
  cfg jsonb;
  key_on boolean := false;
  max_n int := 20;
  require_in boolean := true;
  summary_on boolean := true;
  sender_label text;
  actor_name text; actor_loc text;
  v_as_of timestamptz := now();
  v_template text; v_subject text; v_body text;
  ids uuid[] := ARRAY[]::uuid[];
  ct record;
  d uuid; s int := 0; f int := 0; sk int := 0;
  failures jsonb := '[]'::jsonb;
  skipped_ids jsonb := '[]'::jsonb;
  sent_mails text[] := '{}';
  v_ok boolean; v_err text; nid uuid; st text; v_exists boolean;
  v_contact_row_id uuid; v_first_company text;
BEGIN
  IF a IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'reports.company_contacts';
  key_on := coalesce((cfg ->> 'enabled')::boolean, false);
  IF NOT key_on THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Company-contact notices are off.')); END IF;
  IF NOT public.app_user_is_system_admin(a) AND NOT public.app_has_permission(a, 'reports', 'export'::"PermissionAction") THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF p_report_key IS NULL OR p_report_key !~ '^[a-z][a-z0-9_.-]{0,79}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/report_key', 'invalid', 'A report key.'))));
  END IF;
  IF p_sender_note IS NOT NULL AND char_length(p_sender_note) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/sender_note', 'invalid', 'At most 500 characters.'))));
  END IF;
  IF p_contact_ids IS NULL OR coalesce(array_length(p_contact_ids, 1), 0) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/contact_ids', 'required', 'At least one contact.'))));
  END IF;
  max_n := coalesce((cfg ->> 'max_contacts_per_send')::int, 20);
  SELECT array_agg(DISTINCT v) INTO ids FROM unnest(p_contact_ids) AS v;
  IF coalesce(array_length(ids, 1), 0) > max_n THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/contact_ids', 'invalid', 'At most ' || max_n || ' contacts per send.'))));
  END IF;
  IF (SELECT count(*) FROM public.company_contacts WHERE id = ANY(ids)) <> coalesce(array_length(ids, 1), 0) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/contact_ids', 'invalid', 'An unknown contact.'))));
  END IF;
  IF (SELECT count(*) FROM public.company_contacts ccx WHERE ccx.id = ANY(ids) AND public.report_contact_notice_eligible(ccx.id)) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/contact_ids', 'invalid', 'No eligible contact.'))));
  END IF;
  require_in := coalesce((cfg ->> 'require_contact_opt_in')::boolean, true);
  summary_on := coalesce((cfg ->> 'notify_sender_summary')::boolean, true);
  SELECT display_name, CASE WHEN locale = 'ar' THEN 'ar' ELSE 'en' END INTO actor_name, actor_loc FROM public.users WHERE id = a;
  sender_label := CASE WHEN coalesce(cfg ->> 'sender_identity', 'system') = 'system' THEN 'System' ELSE cfg ->> 'sender_identity' END;
  v_template := CASE WHEN coalesce(actor_loc, 'en') = 'ar' THEN cfg ->> 'notice_template_ar' ELSE cfg ->> 'notice_template_en' END;
  -- the template rule again, inline (R1-1's reports_template_placeholders_ok): only {report_name}, {as_of},
  -- {sender_note}, {sender_name} may appear, and {report_name} and {as_of} must both be present — so a template
  -- with a figure in it can never be rendered, whatever the stored value is.
  IF v_template IS NULL OR v_template NOT LIKE '%{report_name}%' OR v_template NOT LIKE '%{as_of}%'
     OR EXISTS (SELECT 1 FROM regexp_matches(v_template, '\{([a-z_]+)\}', 'g') m WHERE m[1] NOT IN ('report_name', 'as_of', 'sender_note', 'sender_name')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/notice_template', 'invalid', 'The notice template is not valid.'))));
  END IF;
  -- stakeholder / plan links (P1-16): checked for existence whenever the J-4 tables are present. The check is
  -- dynamic SQL: a static reference would fail to plan while the tables do not exist yet.
  IF p_stakeholder_id IS NOT NULL AND to_regclass('public.pmo_stakeholders') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_stakeholders WHERE id = $1)' INTO v_exists USING p_stakeholder_id;
    IF NOT v_exists THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such stakeholder.')); END IF;
  END IF;
  IF p_communication_plan_id IS NOT NULL AND to_regclass('public.pmo_communication_plans') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_communication_plans WHERE id = $1)' INTO v_exists USING p_communication_plan_id;
    IF NOT v_exists THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such communications plan.')); END IF;
  END IF;
  INSERT INTO public.report_deliveries (report_key, schedule_id, owner_id, run_kind, status, format, row_count, recipients, error, as_of)
  VALUES (p_report_key, p_schedule_id, a, 'contact_notice', 'sent', NULL, NULL, '[]'::jsonb, NULL, v_as_of) RETURNING id INTO d;
  v_subject := CASE WHEN coalesce(actor_loc, 'en') = 'ar' THEN 'إشعار بتقرير ' || p_report_key ELSE 'Report notice: ' || p_report_key END;
  FOR ct IN SELECT cc.*, ep.name AS company_name FROM public.company_contacts cc
           LEFT JOIN public.external_parties ep ON ep.id = cc.party_id WHERE cc.id = ANY(ids) LOOP
    IF v_first_company IS NULL THEN v_first_company := coalesce(ct.company_name, ct.name); END IF;
    IF NOT public.report_contact_notice_eligible(ct.id) THEN
      sk := sk + 1; skipped_ids := skipped_ids || jsonb_build_array(ct.id); CONTINUE;
    END IF;
    v_body := replace(replace(replace(replace(v_template, '{report_name}', p_report_key),
      '{as_of}', to_char(v_as_of AT TIME ZONE 'Africa/Tripoli', 'YYYY-MM-DD HH24:MI')),
      '{sender_note}', coalesce(p_sender_note, '')), '{sender_name}', sender_label);
    v_ok := true; v_err := NULL;
    BEGIN
      nid := public.mail_enqueue_internal('report_contact_notice', ct.email, NULL, v_subject, v_body,
        'rcn:' || d::text || ':' || ct.id::text, false,
        jsonb_build_object('delivery_id', d, 'report_key', p_report_key, 'via', 'report_contact_notice'));
      IF nid IS NOT NULL THEN
        SELECT status INTO st FROM public.mail_outbox WHERE id = nid;
        IF st = 'suppressed' THEN RAISE EXCEPTION 'mail suppressed by policy or hourly cap' USING ERRCODE = 'check_violation'; END IF;
      END IF;
      INSERT INTO public.report_delivery_contacts (delivery_id, company_name, contact_name, email, status, error, sent_at, contact_id, company_id, stakeholder_id, communication_plan_id)
      VALUES (d, left(ct.company_name, 120), left(ct.name, 120), ct.email, 'sent', NULL, now(), ct.id, ct.party_id, p_stakeholder_id, p_communication_plan_id)
      RETURNING id INTO v_contact_row_id;
      PERFORM public.log_audit_write('report_delivery_contact_record', 'report_delivery_contact', v_contact_row_id::text, NULL,
        jsonb_build_object('delivery_id', d, 'company_name', ct.company_name, 'contact_name', ct.name, 'email', ct.email, 'status', 'sent'), NULL);
    EXCEPTION WHEN others THEN
      v_ok := false; v_err := left(SQLERRM, 300);
    END;
    IF v_ok THEN
      s := s + 1; sent_mails := sent_mails || ct.email;
    ELSE
      BEGIN
        INSERT INTO public.report_delivery_contacts (delivery_id, company_name, contact_name, email, status, error, sent_at, contact_id, company_id, stakeholder_id, communication_plan_id)
        VALUES (d, left(ct.company_name, 120), left(ct.name, 120), ct.email, 'failed', v_err, NULL, ct.id, ct.party_id, p_stakeholder_id, p_communication_plan_id)
        RETURNING id INTO v_contact_row_id;
        PERFORM public.log_audit_write('report_delivery_contact_record', 'report_delivery_contact', v_contact_row_id::text, NULL,
          jsonb_build_object('delivery_id', d, 'company_name', ct.company_name, 'contact_name', ct.name, 'email', ct.email, 'status', 'failed', 'error', v_err), NULL);
      EXCEPTION WHEN others THEN RAISE WARNING 'operation failed: %', SQLERRM;
      END;
      f := f + 1; failures := failures || jsonb_build_object('contact_id', ct.id, 'email', ct.email, 'error', v_err);
    END IF;
  END LOOP;
  UPDATE public.report_deliveries
     SET status = CASE WHEN s = 0 AND f = 0 THEN 'skipped' WHEN s = 0 THEN 'failed' ELSE 'sent' END,
         recipients = to_jsonb(sent_mails),
         error = CASE WHEN s = 0 AND f = 0 THEN 'No eligible contact.' WHEN s = 0 THEN 'All contact notices failed.' ELSE NULL END
   WHERE id = d;
  PERFORM public.log_audit_write('report_contact_notice_send', 'report_delivery', d::text, NULL,
    jsonb_build_object('report_key', p_report_key, 'schedule_id', p_schedule_id, 'sent', s, 'failed', f, 'skipped', sk,
      'skipped_ids', skipped_ids, 'stakeholder_id', p_stakeholder_id, 'communication_plan_id', p_communication_plan_id), NULL);
  -- communications-plan trace (P1-16): one item on the plan for this send, best-effort — a plan failure never drops the notices.
  IF p_communication_plan_id IS NOT NULL AND EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_communication_item_save') THEN
    BEGIN
      PERFORM public.pmo_communication_item_save(p_communication_plan_id, coalesce(v_first_company, 'company contacts'),
        'email', 'once', p_report_key, NULL, 'Report contact notice ' || d::text);
    EXCEPTION WHEN others THEN RAISE WARNING 'operation failed: %', SQLERRM; END;
  END IF;
  -- sender summary (m-12 notify_sender_summary): only when something failed, so a routine send stays quiet.
  IF summary_on AND f > 0 THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
    VALUES (a, 'in_app', 'report_contact_notice_failed',
      CASE WHEN coalesce(actor_loc, 'en') = 'ar' THEN 'فشل إشعار جهات اتصال: ' || p_report_key ELSE 'Company contact notice failed: ' || p_report_key END,
      CASE WHEN coalesce(actor_loc, 'en') = 'ar' THEN 'أُرسل الإشعار إلى ' || s || ' جهة، وفشل ' || f || ' من ' || (s + f) || '.'
           ELSE 'Notice sent to ' || s || ' contact(s), ' || f || ' of ' || (s + f) || ' failed.' END,
      '/exports/deliveries/' || d::text, 'reports');
  END IF;
  RETURN jsonb_build_object('delivery_id', d, 'report_key', p_report_key, 'as_of', v_as_of, 'sent', s, 'failed', f, 'skipped', sk,
    'skipped_ids', skipped_ids, 'failures', failures, 'stakeholder_id', p_stakeholder_id, 'communication_plan_id', p_communication_plan_id);
END $$;
COMMENT ON FUNCTION report_contact_notice_send(text, uuid, text, uuid[], uuid, uuid) IS '10120 (R1-5, m-38/m-39/m-40, P1-16): send a notice-only report notice to company contacts — one delivery, one row per contact, one failure never drops the rest.';

-- 8. Reads: the per-contact rows of one delivery (owner or System Admin), and the picker list of one company --------
CREATE OR REPLACE FUNCTION report_contact_notices_json(p_delivery_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.report_deliveries d WHERE d.id = p_delivery_id
                 AND (d.owner_id = a OR public.app_user_is_system_admin(a))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such delivery.'));
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'company_name', c.company_name, 'contact_name', c.contact_name, 'email', c.email,
      'status', c.status, 'error', c.error, 'sent_at', c.sent_at,
      'contact_id', c.contact_id, 'company_id', c.company_id,
      'stakeholder_id', c.stakeholder_id, 'communication_plan_id', c.communication_plan_id,
      'communication_item_id', c.communication_item_id, 'created_at', c.created_at)
      ORDER BY c.created_at), '[]'::jsonb)
    FROM public.report_delivery_contacts c WHERE c.delivery_id = p_delivery_id);
END $$;
COMMENT ON FUNCTION report_contact_notices_json(uuid) IS '10120 (R1-5, m-40): the per-contact notice log of one delivery.';

CREATE OR REPLACE FUNCTION report_company_contacts_json(p_party_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF NOT public.app_user_is_system_admin(a) AND NOT public.app_has_permission(a, 'reports', 'view'::"PermissionAction") THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.external_parties WHERE id = p_party_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such company.'));
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'role', c.role, 'email', c.email, 'is_primary', c.is_primary,
      'opt_in', c.report_notice_opt_in, 'opt_out', c.report_notice_opt_out,
      'eligible', public.report_contact_notice_eligible(c.id))
      ORDER BY c.is_primary DESC, c.name), '[]'::jsonb)
    FROM public.company_contacts c WHERE c.party_id = p_party_id AND c.is_active);
END $$;
COMMENT ON FUNCTION report_company_contacts_json(uuid) IS '10120 (R1-5, m-37): the picker list of one company — active contacts with their opt-in state and eligibility.';

-- 9. The mail kind joins the catalogue (0364 pattern, patched in place) so an admin can set its mail-policy mode ----
-- (external contacts are refused by the policy while the kind is internal_only and internal domains are listed).
-- ARC-03: mail kind as a catalogue row (mail_kind_catalogue reads cat_enum_item).
INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
SELECT 'mail_kind_catalogue', 'report_contact_notice',
       jsonb_build_object('kind', 'report_contact_notice', 'recommended', false),
       COALESCE((SELECT max(ord) FROM public.cat_enum_item
                  WHERE catalogue = 'mail_kind_catalogue' AND key <> '__shape'), 0) + 1,
       '202701021354_report_company_contact_notices'
ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs;

-- 10. Grants (1097 pattern) -----------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.report_deliveries, public.report_delivery_contacts TO sham_definer;
  GRANT SELECT, UPDATE ON public.report_deliveries, public.report_delivery_contacts TO sham_reset_owner;
  FOREACH f IN ARRAY ARRAY['report_contact_notice_eligible(uuid)', 'report_contact_notice_opt_in(uuid,boolean,text)',
    'report_contact_notice_send(text,uuid,text,uuid[],uuid,uuid)', 'report_contact_notices_json(uuid)',
    'report_company_contacts_json(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION report_contact_notice_eligible(uuid), report_contact_notice_opt_in(uuid,boolean,text),
      report_contact_notice_send(text,uuid,text,uuid[],uuid,uuid), report_contact_notices_json(uuid),
      report_company_contacts_json(uuid) TO sham_app;
  END IF;
END $$;
