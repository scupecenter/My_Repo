-- 999986_sso_aaa_gate (packages 10/57): Test Connection results for SSO
-- protocols and RADIUS/TACACS+ are recorded in the database for the exact
-- configuration fingerprint; AAA configuration (allowlisted host, sealed
-- shared secret) lives in settings security.aaa, OFF by default, enabling
-- refused without a fresh recorded test, complete delete removes config,
-- secret and recorded test. No parallel identity store.
-- Mirror: db/sql/999986_sso_aaa_gate.sql (byte-identical)
CREATE OR REPLACE FUNCTION public.sso_record_test(p_protocol text,p_fingerprint text,p_ok boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE rec jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_protocol NOT IN ('oidc','saml','ldap','scim','radius','tacacs')
     OR coalesce(p_fingerprint,'') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  rec:=jsonb_build_object('fingerprint',p_fingerprint,'ok',coalesce(p_ok,false),
    'at',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  INSERT INTO public.settings(key,value,description,updated_at,updated_by)
  VALUES('security.sso.test',jsonb_build_object(p_protocol,rec),
    'Packages 10/57: last SSO/AAA Test Connection per protocol.',now(),public.app_actor())
  ON CONFLICT(key) DO UPDATE SET value=jsonb_set(public.settings.value,ARRAY[p_protocol],rec,true),
    updated_at=clock_timestamp(),updated_by=public.app_actor();
  PERFORM public.log_audit_write('sso_test_connection','setting','security.m365_sso',NULL,
    jsonb_build_object('protocol',p_protocol,'ok',coalesce(p_ok,false),'fingerprint',p_fingerprint),btrim(p_reason));
  RETURN rec;
END $$;

CREATE OR REPLACE FUNCTION public.sso_last_test(p_protocol text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  RETURN (SELECT value->p_protocol FROM public.settings WHERE key='security.sso.test');
END $$;

CREATE OR REPLACE FUNCTION public.aaa_config_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v jsonb; p text; c jsonb; out jsonb:='{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  SELECT value INTO v FROM public.settings WHERE key='security.aaa';
  FOREACH p IN ARRAY ARRAY['radius','tacacs'] LOOP
    c:=coalesce(v->p,'{}'::jsonb);
    out:=out||jsonb_build_object(p,jsonb_build_object(
      'enabled',coalesce((c->>'enabled')::boolean,false),'host',coalesce(c->>'host',''),
      'port',coalesce((c->>'port')::int,CASE WHEN p='radius' THEN 1812 ELSE 49 END),
      'allowlist',coalesce(c->'allowlist','[]'::jsonb),
      'has_secret',NULLIF(c->>'secret_enc','') IS NOT NULL));
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.aaa_config_save(p_json jsonb,p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v jsonb; cur jsonb; nxt jsonb; t jsonb; prov text:=p_json->>'protocol';
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF prov NOT IN ('radius','tacacs') THEN RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  INSERT INTO public.settings(key,value,description,updated_at,updated_by)
  VALUES('security.aaa','{}'::jsonb,'Package 57: RADIUS/TACACS+ configuration, OFF by default.',now(),public.app_actor())
  ON CONFLICT(key) DO NOTHING;
  SELECT value INTO v FROM public.settings WHERE key='security.aaa' FOR UPDATE;
  cur:=coalesce(v->prov,'{}'::jsonb);
  nxt:=jsonb_build_object('enabled',coalesce((p_json->>'enabled')::boolean,false),
    'host',coalesce(p_json->>'host',''),
    'port',coalesce((p_json->>'port')::int,CASE WHEN prov='radius' THEN 1812 ELSE 49 END),
    'allowlist',coalesce(p_json->'allowlist','[]'::jsonb),
    'secret_enc',CASE WHEN p_json ? 'secret_enc' THEN NULLIF(p_json->>'secret_enc','') ELSE cur->>'secret_enc' END);
  IF (nxt->>'enabled')::boolean THEN
    IF NULLIF(nxt->>'host','') IS NULL OR NULLIF(nxt->>'secret_enc','') IS NULL
       OR NOT (nxt->'allowlist' @> jsonb_build_array(nxt->>'host')) THEN
      RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/host","code":"host_not_allowlisted","message":"An allowlisted host and a sealed shared secret are required."}]}';
    END IF;
    IF NOT coalesce((cur->>'enabled')::boolean,false)
       OR cur->>'host' IS DISTINCT FROM nxt->>'host' OR cur->>'port' IS DISTINCT FROM nxt->>'port'
       OR (p_json ? 'secret_enc' AND cur->>'secret_enc' IS DISTINCT FROM nxt->>'secret_enc') THEN
      SELECT value->prov INTO t FROM public.settings WHERE key='security.sso.test';
      IF t IS NULL OR coalesce((t->>'ok')::boolean,false) IS NOT TRUE
         OR coalesce(t->>'fingerprint','') IS DISTINCT FROM coalesce(p_json->>'test_fingerprint','')
         OR coalesce((t->>'at')::timestamptz,'-infinity'::timestamptz) <= now()-interval '24 hours' THEN
        RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/enabled","code":"test_connection_required","message":"Save off, run Test Connection, then enable."}]}';
      END IF;
    END IF;
  END IF;
  v:=jsonb_set(coalesce(v,'{}'::jsonb),ARRAY[prov],nxt,true);
  UPDATE public.settings SET value=v,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='security.aaa';
  PERFORM public.log_audit_write('aaa_config_save','setting','security.aaa',NULL,
    jsonb_build_object('protocol',prov,'enabled',(nxt->>'enabled')::boolean,'host',nxt->>'host',
      'port',(nxt->>'port')::int,'has_secret',NULLIF(nxt->>'secret_enc','') IS NOT NULL),btrim(p_reason));
  RETURN public.aaa_config_json();
END $$;

CREATE OR REPLACE FUNCTION public.aaa_config_for_test(p_protocol text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  RETURN (SELECT coalesce(value->p_protocol,'{}'::jsonb) FROM public.settings WHERE key='security.aaa');
END $$;

CREATE OR REPLACE FUNCTION public.aaa_config_delete(p_protocol text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_protocol NOT IN ('radius','tacacs') THEN RAISE EXCEPTION 'wf:validation_failed:{}'; END IF;
  UPDATE public.settings SET value=value-p_protocol,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='security.aaa';
  UPDATE public.settings SET value=value-p_protocol,updated_by=public.app_actor(),updated_at=clock_timestamp() WHERE key='security.sso.test';
  PERFORM public.log_audit_write('aaa_config_delete','setting','security.aaa',NULL,
    jsonb_build_object('protocol',p_protocol),btrim(p_reason));
  RETURN jsonb_build_object('deleted',true,'protocol',p_protocol);
END $$;


-- Complete SSO delete (packages 10/57): removes the SSO configuration row
-- (sealed OIDC secret, SAML certificate and LDAP bind password inside it),
-- recorded Test Connection results, identity links, pending auth states,
-- sign-in proofs, SAML/LDAP group links and used assertions. Local users,
-- local groups, SCIM provisioning and the audit log stay; with no row the
-- settings door serves the OFF-by-default preset again.
CREATE OR REPLACE FUNCTION public.sso_config_delete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n_id int; n_state int; n_proof int; n_saml int; n_ldap int; n_assert int; n_idp int:=0; n_oidc int:=0;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.sso_identities; GET DIAGNOSTICS n_id=ROW_COUNT;
  DELETE FROM public.sso_auth_states; GET DIAGNOSTICS n_state=ROW_COUNT;
  DELETE FROM public.sso_signin_proofs; GET DIAGNOSTICS n_proof=ROW_COUNT;
  DELETE FROM public.sso_saml_group_links; GET DIAGNOSTICS n_saml=ROW_COUNT;
  DELETE FROM public.sso_ldap_group_links; GET DIAGNOSTICS n_ldap=ROW_COUNT;
  DELETE FROM public.sso_used_assertions; GET DIAGNOSTICS n_assert=ROW_COUNT;
  IF to_regclass('public.sso_oidc_group_links') IS NOT NULL THEN
    DELETE FROM public.sso_oidc_group_links; GET DIAGNOSTICS n_oidc=ROW_COUNT; END IF;
  IF to_regclass('public.saml_idps') IS NOT NULL THEN
    DELETE FROM public.saml_idps; GET DIAGNOSTICS n_idp=ROW_COUNT; END IF;
  DELETE FROM public.settings WHERE key='security.m365_sso';
  UPDATE public.settings SET value=value-'oidc'-'saml'-'ldap'-'scim',
    updated_by=public.app_actor(),updated_at=clock_timestamp()
    WHERE key='security.sso.test';
  PERFORM public.log_audit_write('sso_config_delete','setting','security.m365_sso',NULL,
    jsonb_build_object('identities',n_id,'auth_states',n_state,'signin_proofs',n_proof,
      'saml_group_links',n_saml,'ldap_group_links',n_ldap,'used_assertions',n_assert,
      'saml_idps',n_idp,'oidc_group_links',n_oidc),
    btrim(p_reason));
  RETURN jsonb_build_object('deleted',true,'identities',n_id,'auth_states',n_state,
    'signin_proofs',n_proof,'saml_group_links',n_saml,'ldap_group_links',n_ldap,
    'used_assertions',n_assert,'saml_idps',n_idp,'oidc_group_links',n_oidc);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['sso_record_test(text,text,boolean,text)','sso_last_test(text)','sso_config_delete(text)',
    'aaa_config_json()','aaa_config_save(jsonb,text)','aaa_config_for_test(text)',
    'aaa_config_delete(text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer',f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer',f);
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app',f); END IF;
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app',f); END IF;
  END LOOP;
END $$;
