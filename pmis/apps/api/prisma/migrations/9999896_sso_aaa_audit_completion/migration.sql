-- 9999896_sso_aaa_audit_completion (packages 10 SSO / 57 RADIUS-TACACS):
-- central catalogue tab 3 (identity_security) in settings_registry
-- (ar/en, OFF by default, web/report/mobile consumers), inbound identity
-- application onto the existing sso_identities link (real FK to users, no
-- parallel links table) + custom field map + conflict policy, the ONE
-- automation_event_outbox for SSO/AAA events (dedupe, retry via
-- available_at, dead-letter, delivery log), and FORCE RLS on the SSO tables.
-- Sealed secrets only, never env.
-- Mirror: db/sql/9999896_sso_aaa_audit_completion.sql (byte-identical).

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers)
    SELECT 'integrations.' || x.kind, 'integrations', 'object',
      '{"enabled": false, "tab": 3}'::jsonb, x.door, '/settings/sso',
      x.label || ' (package ' || x.pkg || '), central catalogue tab 3 identity_security. Off by default; sealed secret only, never env; Test fingerprint before activation; full delete from the same screen.',
      'sso/aaa audit completion (9999896)', now(), ARRAY['global'],
      '{"required_keys":["enabled","tab"]}'::jsonb,
      jsonb_build_object('control', 'json', 'section', 'integrations/identity_security', 'tab', 3,
        'tab_key', 'identity_security', 'label_en', x.label, 'label_ar', x.label_ar, 'order', x.ord),
      '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
      jsonb_build_array(
        jsonb_build_object('surface', 'web', 'route', '/admin/settings/sso', 'en', x.label || ' settings', 'ar', 'إعدادات ' || x.label_ar),
        jsonb_build_object('surface', 'report', 'route', '/reports', 'en', 'SSO report', 'ar', 'تقرير الدخول الموحد'),
        jsonb_build_object('surface', 'mobile', 'route', 'sso-status', 'en', x.label || ' status', 'ar', 'حالة ' || x.label_ar))
    FROM (VALUES
      ('sso', 'SSO (OIDC / SAML / LDAP / Entra / Passkeys)', 'الدخول الموحد', 10, 250, 'sso_config_delete'),
      ('radius', 'RADIUS', 'راديوس', 57, 251, 'aaa_config_delete'),
      ('tacacs', 'TACACS+', 'تاكاكس', 57, 252, 'aaa_config_delete')
    ) AS x(kind, label, label_ar, pkg, ord, door)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;

-- FORCE RLS (literal) on every SSO/AAA table that exists.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sso_identities','sso_auth_states','sso_signin_proofs',
    'sso_saml_group_links','sso_ldap_group_links','sso_used_assertions',
    'sso_oidc_group_links','saml_idps'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;
ALTER TABLE public.sso_identities FORCE ROW LEVEL SECURITY;
ALTER TABLE public.sso_auth_states FORCE ROW LEVEL SECURITY;
ALTER TABLE public.sso_signin_proofs FORCE ROW LEVEL SECURITY;

-- One outbox door for SSO/AAA events: dedupe, retry, dead-letter, log.
CREATE OR REPLACE FUNCTION public.sso_outbox_record(
  p_source text, p_event text, p_subject jsonb, p_dedupe text,
  p_status text, p_attempts integer, p_available timestamptz, p_error text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_id uuid;
BEGIN
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts, available_at, last_error, created_at, updated_at, processed_at)
  VALUES (left(p_dedupe, 200), p_source, p_event,
    coalesce(p_subject, '{}'::jsonb) || jsonb_build_object('sso_delivery', true),
    left(p_dedupe, 200), p_status, coalesce(p_attempts, 0),
    coalesce(p_available, now()), p_error, now(), now(),
    CASE WHEN p_status IN ('done','dead') THEN now() END)
  ON CONFLICT (dedupe_key) DO UPDATE
    SET status = EXCLUDED.status, attempts = EXCLUDED.attempts,
        available_at = EXCLUDED.available_at, last_error = EXCLUDED.last_error,
        subject = EXCLUDED.subject, updated_at = now(), processed_at = EXCLUDED.processed_at
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.sso_inbound_apply(
  p_protocol text, p_external_id text, p_mapped jsonb, p_policy text,
  p_status text, p_outbox_status text, p_delay_seconds integer,
  p_attempt integer, p_user uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_protocol NOT IN ('oidc','saml','ldap','entra','radius','tacacs')
     OR p_policy NOT IN ('manual','external_wins','local_wins','newest_wins')
     OR p_status NOT IN ('applied','conflict','skipped')
     OR p_outbox_status NOT IN ('pending','done','dead') THEN
    RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  -- The one identity link store: an applied row for a known local user
  -- upserts sso_identities (provider+external_id); no parallel links table.
  IF p_status = 'applied' AND p_user IS NOT NULL
     AND p_protocol IN ('oidc','saml','ldap') THEN
    UPDATE public.sso_identities
       SET user_id = p_user,
           email = coalesce(NULLIF(p_mapped->>'email',''), email),
           display_name = coalesce(NULLIF(p_mapped->>'display_name',''),
             NULLIF(p_mapped->>'name',''), display_name)
     WHERE provider = p_protocol AND external_id = p_external_id
     RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      INSERT INTO public.sso_identities (user_id, provider, external_id, email, display_name)
      VALUES (p_user, p_protocol, p_external_id,
        coalesce(p_mapped->>'email',''),
        coalesce(p_mapped->>'display_name', p_mapped->>'name',''))
      RETURNING id INTO v_id;
    END IF;
  END IF;
  PERFORM public.sso_outbox_record(
    CASE WHEN p_protocol IN ('radius','tacacs') THEN p_protocol ELSE 'sso' END,
    'sso_inbound_' || p_status,
    jsonb_build_object('protocol', p_protocol, 'external_id', p_external_id,
      'status', p_status, 'conflict_policy', p_policy, 'mapped', p_mapped),
    'sso-inbound:' || p_protocol || ':' || p_external_id,
    p_outbox_status, coalesce(p_attempt, 1),
    now() + make_interval(secs => coalesce(p_delay_seconds, 0)), NULL);
  PERFORM public.log_audit_write('sso_inbound_apply','setting','security.m365_sso',NULL,
    jsonb_build_object('protocol',p_protocol,'external_id',p_external_id,'status',p_status),btrim(p_reason));
  RETURN jsonb_build_object('id', v_id, 'protocol', p_protocol,
    'external_id', p_external_id, 'status', p_status, 'conflict_policy', p_policy,
    'outbox_status', p_outbox_status);
END $$;

CREATE OR REPLACE FUNCTION public.sso_report_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  RETURN jsonb_build_object('tab', 3, 'tab_key', 'identity_security',
    'states', jsonb_build_object(
      'sso', jsonb_build_object('enabled',
        coalesce((SELECT (value->>'enabled')::boolean FROM public.settings WHERE key='security.m365_sso'), false),
        'deadLetters', (SELECT count(*) FROM public.automation_event_outbox WHERE source='sso' AND status='dead')),
      'radius', jsonb_build_object('enabled',
        coalesce((SELECT (value->'radius'->>'enabled')::boolean FROM public.settings WHERE key='security.aaa'), false),
        'deadLetters', (SELECT count(*) FROM public.automation_event_outbox WHERE source='radius' AND status='dead')),
      'tacacs', jsonb_build_object('enabled',
        coalesce((SELECT (value->'tacacs'->>'enabled')::boolean FROM public.settings WHERE key='security.aaa'), false),
        'deadLetters', (SELECT count(*) FROM public.automation_event_outbox WHERE source='tacacs' AND status='dead'))),
    'inbound', (SELECT jsonb_build_object(
        'applied', count(*) FILTER (WHERE event='sso_inbound_applied'),
        'conflict', count(*) FILTER (WHERE event='sso_inbound_conflict'),
        'skipped', count(*) FILTER (WHERE event='sso_inbound_skipped'))
      FROM public.automation_event_outbox
      WHERE source IN ('sso','radius','tacacs')
        AND event IN ('sso_inbound_applied','sso_inbound_conflict','sso_inbound_skipped')),
    'outbox', (SELECT jsonb_build_object(
        'pending', count(*) FILTER (WHERE status='pending'),
        'dead', count(*) FILTER (WHERE status='dead'),
        'done', count(*) FILTER (WHERE status='done'))
      FROM public.automation_event_outbox WHERE source IN ('sso','radius','tacacs')));
END $$;

REVOKE ALL ON FUNCTION public.sso_outbox_record(text,text,jsonb,text,text,integer,timestamptz,text),
  public.sso_inbound_apply(text,text,jsonb,text,text,text,integer,integer,uuid,text),
  public.sso_report_json() FROM PUBLIC;
DO $$
DECLARE f text; roles text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO roles FROM pg_roles
   WHERE rolname IN ('sham_app', 'pmis_app');
  IF roles IS NOT NULL THEN
    FOREACH f IN ARRAY ARRAY[
      'sso_outbox_record(text,text,jsonb,text,text,integer,timestamptz,text)',
      'sso_inbound_apply(text,text,jsonb,text,text,text,integer,integer,uuid,text)',
      'sso_report_json()'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %s', f, roles);
    END LOOP;
  END IF;
END $$;
