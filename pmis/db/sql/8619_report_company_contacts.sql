-- 8619_report_company_contacts: scheduled reports to the saved contacts of a company, behind a switch that is OFF (Report Center step 7, contract 0.15.8619).
-- Mirror: db/sql/8619_report_company_contacts.sql (kept identical to prisma/migrations/8619_report_company_contacts/migration.sql). Needs 0745 (company contacts) and 8617.
--
-- A report (a manual send or a schedule of step 4b) may also name saved contacts of a company (company_contacts, 0745). The mail to a contact is a NOTICE only: the
-- report name, the as-of time and the sender's note, with no figures and no file (a contact has no sign-in, so there is nothing to open). Nothing external is sent
-- unless a System Admin switches it ON in Settings > Data > Reports (setting reports.company_contacts, default OFF, a reason, If-Match, audited). While it is OFF the
-- send functions refuse (action_forbidden) and a schedule records "skipped" in its last error; the system users of the schedule still get their mail.
-- Additive. Door table report_delivery_contacts (RLS, KEEP in data_reset_plan, pmis_definer): one row per contact with the address as it was when sent.
--   1. setting reports.company_contacts + reports_company_contacts_json / admin_set_reports_company_contacts
--   2. report_company_prepare / report_company_delivery_send / report_company_delivery_mark
-- The delivery-log table and the schedule contact_ids column live in 9340: they need 8621 and 8622, which sort after
-- 8619, and migrations replay in number order (9340_report_delivery_fixes).

SELECT set_config('app.region_ids', '*', true);

-- 1. the switch -------------------------------------------------------------------------------------------------------------------------------------------------
INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.company_contacts', '{"enabled": false}'::jsonb,
        'Report Center (8619): send a report notice to the saved contacts of a company. OFF by default; nothing external is sent while OFF. Changed in Settings > Data > Reports.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION reports_company_contacts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.company_contacts';
  RETURN jsonb_build_object('enabled', coalesce((s.value ->> 'enabled')::boolean, false), 'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('reports.company_contacts'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_reports_company_contacts(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'true or false.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.company_contacts', '{"enabled": false}'::jsonb, 'Report Center (8619).', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.company_contacts' FOR UPDATE;
  cur := public.reports_company_contacts_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The switch is already ' || CASE WHEN p_enabled THEN 'ON' ELSE 'OFF' END || '.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.company_contacts';
  res := public.reports_company_contacts_json();
  PERFORM public.log_audit_write('reports_company_contacts_update', 'setting', 'reports.company_contacts',
    jsonb_build_object('enabled', cur -> 'enabled'), jsonb_build_object('enabled', res -> 'enabled'), btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_reports_company_contacts ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_company_contacts_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_company_contacts_delete ON settings;
CREATE TRIGGER b_settings_reports_company_contacts BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.company_contacts') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_company_contacts_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.company_contacts' OR NEW.key = 'reports.company_contacts') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_company_contacts_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.company_contacts') EXECUTE FUNCTION settings_guarded_keys();


-- The one gate: is the switch ON. Refuses with action_forbidden while OFF.
CREATE OR REPLACE FUNCTION report_company_require_on() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings WHERE key = 'reports.company_contacts'), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Sending to company contacts is switched off (Settings > Data > Reports).'));
  END IF;
END $$;

-- The contacts a send may name: 1 to 20 distinct saved contacts that are active, have an address and belong to an active company. Refuses while the switch is OFF.
CREATE OR REPLACE FUNCTION report_company_prepare(p_contacts uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r uuid[]; out jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.report_company_require_on();
  SELECT coalesce(array_agg(DISTINCT x), '{}') INTO r FROM unnest(coalesce(p_contacts, '{}')) x;
  IF cardinality(r) < 1 OR cardinality(r) > 20 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contact_ids', 'invalid', 'Pick 1 to 20 contacts.')));
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'email', c.email, 'company_id', p.id, 'company', p.name) ORDER BY p.name, c.name), '[]'::jsonb) INTO out
  FROM public.company_contacts c JOIN public.external_parties p ON p.id = c.party_id AND p.is_active
  WHERE c.id = ANY (r) AND c.is_active AND c.email IS NOT NULL;
  IF jsonb_array_length(out) <> cardinality(r) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contact_ids', 'invalid', 'Contacts must be active, with an email address, of an active company.')));
  END IF;
  RETURN out;
END $$;

-- One delivery to company contacts (the figures are saved as a snapshot like a send to users). Checks the switch again.
CREATE OR REPLACE FUNCTION report_company_delivery_send(p_key text, p_params jsonb, p_snapshot jsonb, p_as_of timestamptz, p_rows integer, p_contacts uuid[], p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); prep jsonb; did uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  prep := public.report_company_prepare(p_contacts);
  IF p_note IS NOT NULL AND char_length(p_note) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/note', 'too_long', 'A note is up to 500 characters.')));
  END IF;
  INSERT INTO public.report_deliveries (report_key, params, as_of, row_count, snapshot, note, created_by)
  VALUES (p_key, coalesce(p_params, '{}'::jsonb), p_as_of, greatest(coalesce(p_rows, 0), 0), p_snapshot, nullif(btrim(p_note), ''), a) RETURNING id INTO did;
  INSERT INTO public.report_delivery_contacts (delivery_id, contact_id, contact_name, company_name, email)
  SELECT did, (x ->> 'id')::uuid, x ->> 'name', x ->> 'company', x ->> 'email' FROM jsonb_array_elements(prep) x;
  PERFORM public.log_audit_write('report_company_delivery_send', 'report_delivery', did::text, NULL,
    jsonb_build_object('report', p_key, 'contacts', jsonb_array_length(prep), 'rows', p_rows), NULL);
  RETURN jsonb_build_object('id', did, 'contacts', prep);
END $$;

CREATE OR REPLACE FUNCTION report_company_delivery_mark(p_delivery uuid, p_contact uuid, p_status text, p_mail_id text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('queued', 'skipped', 'failed') THEN RAISE EXCEPTION 'bad status'; END IF;
  UPDATE public.report_delivery_contacts dc SET status = p_status, mail_id = p_mail_id, error = left(p_error, 300), updated_at = now()
  WHERE dc.delivery_id = p_delivery AND dc.contact_id = p_contact AND EXISTS (SELECT 1 FROM public.report_deliveries d WHERE d.id = p_delivery AND d.created_by = a);
END $$;



GRANT SELECT ON public.company_contacts, public.external_parties TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reports_company_contacts_json()', 'admin_set_reports_company_contacts(boolean,text,integer)', 'report_company_require_on()', 'report_company_prepare(uuid[])',
    'report_company_delivery_send(text,jsonb,jsonb,timestamptz,integer,uuid[],text)', 'report_company_delivery_mark(uuid,uuid,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reports_company_contacts_json(), admin_set_reports_company_contacts(boolean, text, integer), report_company_prepare(uuid[]),
      report_company_delivery_send(text, jsonb, jsonb, timestamptz, integer, uuid[], text), report_company_delivery_mark(uuid, uuid, text, text, text) TO pmis_app;
  END IF;
END $$;
