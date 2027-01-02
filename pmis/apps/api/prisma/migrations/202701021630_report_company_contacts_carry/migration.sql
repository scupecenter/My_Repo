-- 202701021630_report_company_contacts_carry (m166 lineage carry on the 1871 door-table design). Additive. Every line of the original m166
-- migrations that 4121/4122 had to adapt for 1871 is carried here verbatim where it is safe and idempotent; what still differs is
-- only what the 1871 design itself changed (the setting read, the settings editor and the file form live in 4121 with the extra
-- keys, and every send logs on the 1871 door table). Lineage: 1113/1114/1115 (#1500, #2351), renumbered 1873/1874/1875 and then
-- 4902/1874/1875 (#1821), rebuilt as 4121/4122 (#2799); this migration carries the rest.
-- Mirror: db/sql/202701021630_report_company_contacts_carry.sql (kept identical to prisma/migrations/202701021630_report_company_contacts_carry/migration.sql).
--
-- Carried from part 1 (1873/1113/4902), verbatim:
-- 1873_report_company_contacts (m166, contract 0.15.1873). Additive. Reports to company contacts: a guarded setting (off by default), a mail kind, and one send door.
-- Mirror: db/sql/1873_report_company_contacts.sql (kept byte-identical).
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
--
-- Carried from part 2 (1874/1114), verbatim:
-- 1874 (contract 0.15.1874, m166 part 2): a file attached to a report mailed to a company contact, and the Settings options that govern it.
--   1. mail_attachments: one stored file per queued mail. The table has no grant for the application role: it is written only by report_contact_send below and read
--      only by mail_attachment_of(), the worker's read. It is deleted with its mail (purge, cascade). Hard cap 10 MB.
--   2. The setting reports.company_contacts gains text_enabled (default true), attachments_enabled (default false), allowed_types (default pdf), allow_upload (default false: the
--      sender may add a file of their own), allow_executables (default false) and max_attachment_kb (default 5120, 100 to 10240). The file types come from a closed catalogue
--      (report_contact_file_types()); executable types are in it, marked as such, and can be listed only while allow_executables is on. The name and the first bytes of a file
--      must match its type; a name with an executable extension anywhere in it is refused unless allow_executables is on.
--   3. report_contact_send gets a second form with the file. The old form keeps working and sends text only.
-- No existing role, row-level rule or grant changes. Nothing else in the mail door changes: mail_claim, mail_mark and the Mail policy are untouched.
--
-- Carried from part 3 (1875/1115), verbatim:
-- 1875 (contract 0.15.1875, m166 part 3): the executive weekly pack joins the reports that can be sent to a company contact.
--   Only the catalogue changes: report_contact_catalogue() lists weekly_pack next to company_score. The setting reports.company_contacts keeps its current list, so the pack is NOT
--   allowed anywhere until a System Admin adds it in Settings (guarded, audited). The pack is project-wide, not specific to the company; it is off by default.
-- No table, no role, row-level rule or grant changes.
SELECT set_config('app.region_ids', '*', true);

-- the default row of the switch (part 1, verbatim; 1871 created the row already, so this is a no-op there)
INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.company_contacts', '{"version": 0, "enabled": false, "reports": ["company_score"]}'::jsonb,
        'Reports to company contacts: the switch (off by default) and the reports that may be sent (see migration 1873).', now())
ON CONFLICT (key) DO NOTHING;

-- the kind joins the mail catalogue (patched in place, idempotent, like 0364)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''report_company_contact''' IN def) = 0 THEN
    IF def !~ E'\\n\\s*\\]\\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, E'(\\n\\s*)\\]\\) WITH ORDINALITY', E',\\1  ''report_company_contact''\\1]) WITH ORDINALITY');
    EXECUTE def;
  END IF;
END $$;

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

-- the picker (part 1, verbatim; 4121's switch guard kept)
CREATE OR REPLACE FUNCTION report_contact_options(p_party uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.report_contact_may_send() THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need the view and edit rights of Contractors to send a report to a contact.')); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.external_parties p WHERE p.id = p_party) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The company does not exist.')); END IF;
  -- 4121 kept: the picker lists nothing while the switch is off
  IF NOT coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings WHERE key = 'reports.company_contacts'), false) THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'role', c.role, 'email', c.email, 'is_primary', c.is_primary) ORDER BY c.is_primary DESC, c.name, c.id)
    FROM public.company_contacts c WHERE c.party_id = p_party AND c.is_active AND coalesce(btrim(c.email), '') <> '' AND public.mail_address_ok(lower(btrim(c.email)))), '[]'::jsonb);
END $$;

-- the text form of the send door (part 1, verbatim) with the 4121 text_enabled check and the 1871 door-table logging
CREATE OR REPLACE FUNCTION report_contact_send(p_party uuid, p_contact_ids uuid[], p_report text, p_subject text, p_body text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; ids uuid[]; c public.company_contacts%ROWTYPE; addr text; pol text; mid uuid; st text; out jsonb := '[]'::jsonb; a uuid := public.app_actor(); n int := 0;
  did uuid; cname text;
BEGIN
  IF NOT public.report_contact_may_send() THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You need the view and edit rights of Contractors to send a report to a contact.')); END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'reports.company_contacts';
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Sending reports to company contacts is switched off.')); END IF;
  -- 4121 kept: the text form needs the text_enabled option
  IF coalesce((cfg ->> 'text_enabled')::boolean, true) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/format', 'format_off', 'The text form is switched off in Settings.')));
  END IF;
  IF p_report IS NULL OR NOT (coalesce(cfg -> 'reports', '[]'::jsonb) ? p_report) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/report', 'not_allowed', 'This report may not be sent to contacts.')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.external_parties p WHERE p.id = p_party) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The company does not exist.')); END IF;
  SELECT p.name INTO cname FROM public.external_parties p WHERE p.id = p_party;
  SELECT array_agg(DISTINCT x) INTO ids FROM unnest(coalesce(p_contact_ids, ARRAY[]::uuid[])) x;
  IF ids IS NULL OR cardinality(ids) < 1 OR cardinality(ids) > 10 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contact_ids', 'invalid', 'Choose 1 to 10 contacts.')));
  END IF;
  -- every id must be a usable contact of this company: one bad id refuses the whole send
  IF (SELECT count(*) FROM public.company_contacts k WHERE k.id = ANY (ids) AND k.party_id = p_party AND k.is_active
        AND coalesce(btrim(k.email), '') <> '' AND public.mail_address_ok(lower(btrim(k.email)))) <> cardinality(ids) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contact_ids', 'contact_not_allowed', 'Each contact must be an active contact of this company with an email.')));
  END IF;
  -- the 1871 door-table row of this send
  INSERT INTO public.report_deliveries (report_key, params, as_of, row_count, snapshot, note, created_by)
  VALUES (p_report, jsonb_build_object('party_id', p_party, 'door', 'company_contacts'), now(), 0,
          jsonb_build_object('subject', p_subject, 'body', p_body, 'format', 'text'),
          NULL, public.app_actor())
  RETURNING id INTO did;
  FOR c IN SELECT * FROM public.company_contacts k WHERE k.id = ANY (ids) ORDER BY k.id LOOP
    addr := lower(btrim(c.email));
    pol := public.mail_policy_check('report_company_contact', addr, false);
    mid := public.mail_send_to_address('report_company_contact', addr, p_subject, p_body, NULL, false);
    SELECT m.status INTO st FROM public.mail_outbox m WHERE m.id = mid;
    st := coalesce(st, 'not_queued');
    INSERT INTO public.report_delivery_contacts (delivery_id, contact_id, contact_name, company_name, email, status, mail_id, error)
    VALUES (did, c.id, c.name, cname, addr, CASE WHEN st = 'queued' THEN 'queued' WHEN st = 'suppressed' THEN 'skipped' ELSE 'failed' END, mid::text,
            CASE WHEN st = 'suppressed' THEN left(coalesce(pol, 'hourly_cap'), 300) WHEN st <> 'queued' THEN left(st, 300) ELSE NULL END);
    out := out || jsonb_build_array(jsonb_build_object('contact_id', c.id, 'name', c.name, 'email', addr, 'result', st, 'reason', CASE WHEN st = 'suppressed' THEN coalesce(pol, 'hourly_cap') ELSE NULL END));
    PERFORM public.log_audit_write('report_company_contact_send', 'company', p_party::text, NULL,
      jsonb_build_object('contact_id', c.id, 'report', p_report, 'format', 'text', 'result', st, 'reason', CASE WHEN st = 'suppressed' THEN coalesce(pol, 'hourly_cap') ELSE NULL END, 'mail_id', mid),
      'report sent to a company contact');
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('sent', n, 'results', out);
END $$;

-- the table grant of the door (part 1, verbatim)
GRANT SELECT ON public.company_contacts, public.external_parties, public.mail_outbox TO sham_definer;

-- the function grants of part 1 (verbatim, idempotent)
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

-- the function grants of part 2 (verbatim, idempotent)
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['mail_attachment_of(uuid)', 'report_contact_file_types()', 'report_contact_file_check(text,bytea,jsonb)', 'report_contacts_json()', 'admin_save_report_contacts(jsonb,text,integer)',
                           'report_contact_send(uuid,uuid[],text,text,text)', 'report_contact_send(uuid,uuid[],text,text,text,text,bytea,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION mail_attachment_of(uuid), report_contact_file_types(), report_contact_file_check(text, bytea, jsonb), report_contact_send(uuid, uuid[], text, text, text, text, bytea, text) TO sham_app;
  END IF;
END $$;
