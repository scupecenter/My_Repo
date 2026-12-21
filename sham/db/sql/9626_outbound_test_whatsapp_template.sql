-- 9626_outbound_test_all_destinations_whatsapp_template (contract 0.15.9626): the test send covers every
-- destination kind, and WhatsApp gains the approved-template settings for outside the 24 hour window.
-- Mirror: db/sql/9626_outbound_test_all_destinations_whatsapp_template.sql (kept byte-identical).
--
-- Test send: webhook and chat queue one test delivery through the real worker path; email enqueues one
-- test mail through the mail outbox (the same path an email destination uses) and records the delivery;
-- whatsapp/sms/telegram/mock keep the channel test. All refused while the master switch is off, and the
-- channel kinds also while their channel is off. Nothing is activated.
-- WhatsApp approved template: the reserved template keys approved_template_name (^[a-z0-9_]{1,512}$) and
-- approved_template_language (for example en, ar, en_US) live in outbound_channels.templates, entered in
-- Settings, OFF/absent by default. When both are set the adapter sends a template message (the rendered
-- text as the first body parameter) instead of plain text, which is what a business-started message
-- outside the 24 hour window requires. Name without language (or the reverse) is refused on save.

CREATE OR REPLACE FUNCTION admin_outbound_test(p_destination uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d public.outbound_destinations; did uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO d FROM public.outbound_destinations WHERE id = p_destination;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT d.active OR d.archived_at IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/destination', 'invalid', 'An active destination.'))));
  END IF;
  IF NOT public.outbound_enabled_now() THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/channel', 'off', 'Turn on the master switch first.'))));
  END IF;
  IF d.kind IN ('whatsapp', 'sms', 'telegram', 'mock')
     AND NOT EXISTS (SELECT 1 FROM public.outbound_channels c WHERE c.channel = d.kind AND c.enabled) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/channel', 'off', 'Turn on the channel first.'))));
  END IF;
  INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)
  VALUES (d.id, 'test', gen_random_uuid(), jsonb_build_object('event', 'test', 'title', 'Test message', 'at', clock_timestamp()))
  RETURNING id INTO did;
  IF d.kind = 'email' THEN
    BEGIN
      PERFORM public.mail_enqueue_internal('outbound.test', d.target, NULL, 'Test message',
        'Test message from the notification settings.', 'outbound:' || did::text, false,
        jsonb_build_object('outbound_delivery', did));
      UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.outbound_deliveries SET status = 'dead', attempts = 1, last_error = left(SQLERRM, 300) WHERE id = did;
    END;
  END IF;
  PERFORM public.log_audit_write('outbound_test', 'outbound_destination', d.id::text, NULL,
    jsonb_build_object('delivery_id', did, 'kind', d.kind), btrim(p_reason));
  RETURN jsonb_build_object('delivery_id', did, 'kind', d.kind);
END $$;

-- The channel save door accepts the two reserved WhatsApp template keys (asserted, idempotent).
DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.admin_save_outbound_channel(text,boolean,text,text,text,boolean,jsonb,integer,integer[],text,integer)'::regprocedure);
  IF position('approved_template_name' IN def) = 0 THEN
    n := E'      IF t.k <> ''default'' AND t.k <> ALL (public.outbound_event_kinds()) THEN';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'admin_save_outbound_channel: the template key line is there % times, expected 1', cnt; END IF;
    def := replace(def, n,
      E'      IF t.k IN (''approved_template_name'', ''approved_template_language'') THEN\n'
      || E'        IF p_key <> ''whatsapp'' THEN errs := errs || public.reg_err_item(''/templates/'' || t.k, ''invalid'', ''Only WhatsApp has an approved template.''); CONTINUE; END IF;\n'
      || E'        IF jsonb_typeof(t.v) <> ''string'' OR (t.k = ''approved_template_name'' AND (t.v #>> ''{}'') !~ ''^[a-z0-9_]{1,512}$'')\n'
      || E'           OR (t.k = ''approved_template_language'' AND (t.v #>> ''{}'') !~ ''^[a-z]{2,3}(_[A-Z]{2})?$'') THEN\n'
      || E'          errs := errs || public.reg_err_item(''/templates/'' || t.k, ''invalid'', ''A template name (lower-case, digits, underscore) and a language such as en, ar or en_US.'');\n'
      || E'        END IF;\n'
      || E'        CONTINUE;\n'
      || E'      END IF;\n' || n);
    n := E'  haskey := CASE WHEN coalesce(p_clear_key, false) THEN false ELSE (p_secret_enc IS NOT NULL OR cur.secret_enc IS NOT NULL) END;';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'admin_save_outbound_channel: the haskey line is there % times, expected 1', cnt; END IF;
    def := replace(def, n,
      E'  IF (tpl ? ''approved_template_name'') <> (tpl ? ''approved_template_language'') THEN\n'
      || E'    errs := errs || public.reg_err_item(''/templates'', ''required'', ''The approved template name and language go together.'');\n'
      || E'  END IF;\n' || n);
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_outbound_test(uuid,text)',
    'admin_save_outbound_channel(text,boolean,text,text,text,boolean,jsonb,integer,integer[],text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_outbound_test(uuid, text),
      admin_save_outbound_channel(text, boolean, text, text, text, boolean, jsonb, integer, integer[], text, integer) TO pmis_app;
  END IF;
END $$;
