-- 202701021312_report_company_contacts (m166, contract 0.15.1113). Additive. Reports to company contacts: a guarded setting (off by default), a mail kind, and one send door.
-- Mirror: db/sql/202701021312_report_company_contacts.sql (kept byte-identical).
--
--   1. Setting `reports.company_contacts` = {"version": 0, "enabled": false, "reports": ["company_score"]}. enabled false means nothing can be sent. `reports` are the report codes
--      an admin allows to go to contacts (closed catalogue report_contact_catalogue()). admin_save_report_contacts(): System Admin, reason, step-up, If-Match, audited.
--   2. Mail kind `report_company_contact` joins mail_kind_catalogue() (patched in place). It is mailed to an outside address ONLY when the Mail policy sets that kind to
--      `internal_external` and the security lock `block_public_sharing` is off. mail_policy_check() is patched in place for this one kind so that its recipient is always
--      treated as external, even when no internal domain is listed (today an empty domain list makes every address count as internal). No other kind changes.
--   3. report_contact_send(party, contact_ids, report, subject, body): the one door. The caller must hold the view right and the edit right of the Contractors module (or be
--      a System Admin). Recipients are rows of company_contacts of that company, active, with an email, chosen by id; the address is read here at send time and no typed
--      address is accepted. The mail goes through mail_send_to_address -> mail_enqueue_internal, so the Mail policy decides. One audit row per recipient.
-- No table. No permission, role or grant of a role changes.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.company_contacts', '{"version": 0, "enabled": false, "reports": ["company_score"]}'::jsonb,
        'Reports to company contacts: the switch (off by default) and the reports that may be sent (see migration 1113).', now())
ON CONFLICT (key) DO NOTHING;
-- Reconcile with 0854 (the first writer of this key, shape {"enabled": ...}): when 0854 ran first the row above was skipped, so complete its shape here. The 1113 shape wins
-- (version, enabled, reports); an existing enabled/version is kept, the missing keys are added. Safe to run twice.
UPDATE settings SET value = '{"version": 0, "reports": ["company_score"]}'::jsonb || value
 WHERE key = 'reports.company_contacts' AND NOT (value ? 'version' AND value ? 'reports');

-- and the 0854 switch (admin_set_reports_company_contacts) must not wipe the other keys when it saves {"enabled": ...}: it merges the switch into the stored object
-- (patched in place; skipped when 0854 is not there or the patch is already applied).
DO $$
DECLARE def text;
BEGIN
  IF to_regprocedure('public.admin_set_reports_company_contacts(boolean,text,integer)') IS NOT NULL THEN
    def := pg_get_functiondef('public.admin_set_reports_company_contacts(boolean,text,integer)'::regprocedure);
    IF position('SET value = coalesce(value, ''{}''::jsonb) ||' IN def) = 0 THEN
      IF position('SET value = jsonb_build_object(''enabled'', p_enabled),' IN def) = 0 THEN RAISE EXCEPTION 'admin_set_reports_company_contacts: anchor not found'; END IF;
      def := replace(def, 'SET value = jsonb_build_object(''enabled'', p_enabled),', 'SET value = coalesce(value, ''{}''::jsonb) || jsonb_build_object(''enabled'', p_enabled),');
      EXECUTE def;
    END IF;
  END IF;
END $$;


CREATE OR REPLACE FUNCTION report_contact_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$ SELECT '["company_score"]'::jsonb $$;

-- the kind joins the mail catalogue (patched in place, idempotent, like 0364)
-- ARC-03: mail kind as a catalogue row (mail_kind_catalogue reads cat_enum_item).
INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
SELECT 'mail_kind_catalogue', 'report_company_contact',
       jsonb_build_object('kind', 'report_company_contact', 'recommended', false),
       COALESCE((SELECT max(ord) FROM public.cat_enum_item
                  WHERE catalogue = 'mail_kind_catalogue' AND key <> '__shape'), 0) + 1,
       '202701021312_report_company_contacts'
ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs;

-- the recipient of this kind is always external for the policy check (patched in place, idempotent)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_policy_check(text,text,boolean)'::regprocedure);
  IF position('report_company_contact' IN def) = 0 THEN
    IF position(E'  IF ext THEN\n    IF mode' IN def) = 0 THEN RAISE EXCEPTION 'mail_policy_check: the external test was not found'; END IF;
    def := replace(def, E'  IF ext THEN\n    IF mode', E'  IF k = ''report_company_contact'' THEN ext := true; END IF;\n  IF ext THEN\n    IF mode');
    EXECUTE def;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION report_contacts_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'reports', coalesce(s.value -> 'reports', '[]'::jsonb),
    'catalogue', public.report_contact_catalogue(), 'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'reports.company_contacts'
$$;

CREATE OR REPLACE FUNCTION admin_save_report_contacts(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; r jsonb; i int := 0; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'reports to contacts: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'reports.company_contacts' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'reports.company_contacts';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'reports') THEN errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'reports') IS DISTINCT FROM 'array' OR jsonb_array_length(p_config -> 'reports') > 20 THEN errs := errs || public.reg_err_item('/reports', 'invalid', 'A list of report codes.');
  ELSE
    FOR r IN SELECT * FROM jsonb_array_elements(p_config -> 'reports') LOOP
      IF jsonb_typeof(r) <> 'string' OR NOT (public.report_contact_catalogue() ? (r #>> '{}')) THEN errs := errs || public.reg_err_item('/reports/' || i, 'unknown_report', 'Not a report of the catalogue.'); END IF;
      i := i + 1;
    END LOOP;
    IF (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(p_config -> 'reports') x) <> jsonb_array_length(p_config -> 'reports') THEN errs := errs || public.reg_err_item('/reports', 'duplicate', 'A report is listed once.'); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.report_contacts_json() - 'catalogue' - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('reports.company_contacts', jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled', 'reports', p_config -> 'reports'),
          'Reports to company contacts: the switch (off by default) and the reports that may be sent (see migration 1113).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.report_contacts_json();
  PERFORM public.log_audit_write('report_contacts_update', 'setting', 'reports.company_contacts', before, after - 'catalogue' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- who may send: the view and the edit right of Contractors, or a System Admin
CREATE OR REPLACE FUNCTION report_contact_may_send() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_actor() IS NOT NULL AND (public.app_actor_is_system_admin()
    OR (public.app_has_permission(public.app_actor(), 'contractors', 'view'::"PermissionAction") AND public.app_has_permission(public.app_actor(), 'contractors', 'edit'::"PermissionAction")))
$$;

-- the contacts that can receive a report: active, with an email, of that company (the picker); needs the right and the switch
CREATE OR REPLACE FUNCTION report_contact_options(p_party uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.report_contact_may_send() THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need the view and edit rights of Contractors to send a report to a contact.')); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.external_parties p WHERE p.id = p_party) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The company does not exist.')); END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'role', c.role, 'email', c.email, 'is_primary', c.is_primary) ORDER BY c.is_primary DESC, c.name, c.id)
    FROM public.company_contacts c WHERE c.party_id = p_party AND c.is_active AND coalesce(btrim(c.email), '') <> '' AND public.mail_address_ok(lower(btrim(c.email)))), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION report_contact_send(p_party uuid, p_contact_ids uuid[], p_report text, p_subject text, p_body text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; ids uuid[]; c public.company_contacts%ROWTYPE; addr text; pol text; mid uuid; st text; out jsonb := '[]'::jsonb; a uuid := public.app_actor(); n int := 0;
BEGIN
  IF NOT public.report_contact_may_send() THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need the view and edit rights of Contractors to send a report to a contact.')); END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'reports.company_contacts';
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Sending reports to company contacts is switched off.')); END IF;
  IF p_report IS NULL OR NOT (coalesce(cfg -> 'reports', '[]'::jsonb) ? p_report) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/report', 'not_allowed', 'This report may not be sent to contacts.')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.external_parties p WHERE p.id = p_party) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The company does not exist.')); END IF;
  SELECT array_agg(DISTINCT x) INTO ids FROM unnest(coalesce(p_contact_ids, ARRAY[]::uuid[])) x;
  IF ids IS NULL OR cardinality(ids) < 1 OR cardinality(ids) > 10 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contact_ids', 'invalid', 'Choose 1 to 10 contacts.')));
  END IF;
  -- every id must be a usable contact of this company: one bad id refuses the whole send
  IF (SELECT count(*) FROM public.company_contacts k WHERE k.id = ANY (ids) AND k.party_id = p_party AND k.is_active
        AND coalesce(btrim(k.email), '') <> '' AND public.mail_address_ok(lower(btrim(k.email)))) <> cardinality(ids) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contact_ids', 'contact_not_allowed', 'Each contact must be an active contact of this company with an email.')));
  END IF;
  FOR c IN SELECT * FROM public.company_contacts k WHERE k.id = ANY (ids) ORDER BY k.id LOOP
    addr := lower(btrim(c.email));
    pol := public.mail_policy_check('report_company_contact', addr, false);
    mid := public.mail_send_to_address('report_company_contact', addr, p_subject, p_body, NULL, false);
    SELECT m.status INTO st FROM public.mail_outbox m WHERE m.id = mid;
    st := coalesce(st, 'not_queued');
    out := out || jsonb_build_array(jsonb_build_object('contact_id', c.id, 'name', c.name, 'email', addr, 'result', st, 'reason', CASE WHEN st = 'suppressed' THEN coalesce(pol, 'hourly_cap') ELSE NULL END));
    PERFORM public.log_audit_write('report_company_contact_send', 'company', p_party::text, NULL,
      jsonb_build_object('contact_id', c.id, 'report', p_report, 'format', 'text', 'result', st, 'reason', CASE WHEN st = 'suppressed' THEN coalesce(pol, 'hourly_cap') ELSE NULL END, 'mail_id', mid),
      'report sent to a company contact');
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('sent', n, 'results', out);
END $$;

GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;
GRANT SELECT ON public.company_contacts, public.external_parties, public.mail_outbox TO sham_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_contact_catalogue()', 'report_contacts_json()', 'admin_save_report_contacts(jsonb,text,integer)', 'report_contact_may_send()', 'report_contact_options(uuid)', 'report_contact_send(uuid,uuid[],text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION report_contacts_json(), admin_save_report_contacts(jsonb, text, integer), report_contact_may_send(), report_contact_options(uuid), report_contact_send(uuid, uuid[], text, text, text) TO sham_app;
  END IF;
END $$;
