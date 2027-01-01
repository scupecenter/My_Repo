-- CORE-06 (202612312000): activation packs actually activate the product.
-- Apply merges target patches over the registry default and then the
-- current value (deep merge, other fields kept, declared required
-- fields always present even when the stored value predates them) and
-- writes every key through admin_save_setting with the owner-door transaction flag, so schema validation, step-up, one audit
-- row per key and the settings_changed event all fire. Undo refuses when
-- a value changed since apply. Every shipped-off key (default false or
-- object with enabled=false) is assigned to a pack or listed manual with
-- a bilingual reason; requires/test_door are filled for those keys.
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.activation_manual_keys (
  setting_key text PRIMARY KEY,
  reason_en text NOT NULL,
  reason_ar text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.activation_manual_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activation_manual_keys FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON public.activation_manual_keys;
CREATE POLICY rls_seed_write ON public.activation_manual_keys FOR ALL
  TO sham_app, pmis_app, sham_migrator, sham_reset_owner, sham_definer, sham_identity_owner
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
REVOKE ALL ON public.activation_manual_keys FROM PUBLIC;

INSERT INTO public.activation_packs (code,name_en,name_ar,description_en,description_ar) VALUES
 ('communications','Communications','الاتصالات','Mail, notifications and Connect switches on.','تفعيل البريد والإشعارات وConnect.'),
 ('security_access','Security and access','الأمن والوصول','Security controls that need no external identity provider.','ضوابط أمنية لا تحتاج موفر هوية خارجي.'),
 ('reports_analytics','Reports and analytics','التقارير والتحليلات','Report centre, dashboards and analytics on.','تفعيل مركز التقارير ولوحات المعلومات والتحليلات.'),
 ('assets_warehouse','Assets and warehouse','الأصول والمخازن','Asset register and warehouse automation on.','تفعيل سجل الأصول وأتمتة المخازن.'),
 ('governance_risk','Governance and risk','الحوكمة والمخاطر','Approvals, governance and risk controls on.','تفعيل الاعتمادات والحوكمة وضوابط المخاطر.'),
 ('platform_core','Platform core','نواة المنصة','Remaining platform switches on.','تفعيل مفاتيح المنصة المتبقية.')
ON CONFLICT (code) DO NOTHING;

-- core_pmo must not ship its automation switched off.
UPDATE public.activation_pack_items
   SET target_value = jsonb_set(target_value,'{automation,enabled}','true'::jsonb)
 WHERE pack_code='core_pmo' AND setting_key='pmo.path' AND target_value ? 'automation';

-- Manual list: sensitive keys, identity-provider/credential keys and keys
-- that cannot be set at the global layer stay manual, with the reason.
INSERT INTO public.activation_manual_keys (setting_key,reason_en,reason_ar)
SELECT r.key,
  CASE WHEN r.sensitive THEN 'Sensitive value: set it on its own screen so the secret is entered and masked there.'
       WHEN NOT ('global' = ANY(r.scopes)) THEN 'Not a global-layer key: set it at its declared scope on its own screen.'
       ELSE 'Needs an external identity provider or credential configured first on its own screen.' END,
  CASE WHEN r.sensitive THEN 'قيمة حساسة: تُضبط من شاشتها الخاصة حتى يُدخل السر ويُخفى هناك.'
       WHEN NOT ('global' = ANY(r.scopes)) THEN 'ليس مفتاح طبقة عامة: يُضبط في نطاقه المعلن من شاشته الخاصة.'
       ELSE 'يحتاج موفر هوية خارجي أو بيانات اعتماد تُهيأ أولًا من شاشته الخاصة.' END
  FROM public.settings_registry r
 WHERE (r.default_value='false'::jsonb OR coalesce((r.default_value->>'enabled')::boolean,true)=false)
   AND (r.sensitive OR NOT ('global' = ANY(r.scopes))
        OR r.key ~* '(sso|oidc|saml|secret|credential|password|mfa|two_factor|passkey)')
ON CONFLICT (setting_key) DO NOTHING;

-- Every other shipped-off key joins a pack by domain; the target is a
-- patch (enabled=true) merged into the current value at apply time.
INSERT INTO public.activation_pack_items (pack_code,setting_key,target_value,sort_order)
SELECT CASE
    WHEN r.key ~ '^(mail|notifications|connect|messaging)\.' THEN 'communications'
    WHEN r.key ~ '^(security|auth|access)\.' THEN 'security_access'
    WHEN r.key ~ '^(reports|dashboard|analytics)\.' THEN 'reports_analytics'
    WHEN r.key ~ '^(assets|warehouse|inventory)\.' THEN 'assets_warehouse'
    WHEN r.key ~ '^(approvals|governance|risk|compliance)\.' THEN 'governance_risk'
    WHEN r.key ~ '^(automation|engines|jobs)\.' THEN 'full_automation'
    WHEN r.key ~ '^pmo\.' THEN 'core_pmo'
    WHEN r.key ~ '^(om|maintenance)\.' THEN 'om'
    WHEN r.key ~ '^(ehs|hse|safety)\.' THEN 'hse'
    WHEN r.key ~ '^(finance|billing)\.' THEN 'finance_control'
    WHEN r.key ~ '^(portal|contractors)\.' THEN 'contractor_portal'
    WHEN r.key ~ '^ai\.' THEN 'ai_assistant'
    WHEN r.key ~ '^(launch|projects)\.' THEN 'telecom_rollout'
    ELSE 'platform_core' END,
  r.key,
  CASE WHEN r.default_value='false'::jsonb THEN 'true'::jsonb ELSE '{"enabled":true}'::jsonb END,
  100 + row_number() OVER (ORDER BY r.key)
  FROM public.settings_registry r
 WHERE (r.default_value='false'::jsonb OR coalesce((r.default_value->>'enabled')::boolean,true)=false)
   AND NOT EXISTS (SELECT 1 FROM public.activation_pack_items i WHERE i.setting_key=r.key)
   AND NOT EXISTS (SELECT 1 FROM public.activation_manual_keys m WHERE m.setting_key=r.key)
ON CONFLICT (pack_code,setting_key) DO NOTHING;

-- Prerequisites and test door for every shipped-off key.
UPDATE public.settings_registry r SET
  test_door = coalesce(r.test_door,'setting_activation_check'),
  requires = coalesce(r.requires,'{}'::jsonb) || jsonb_build_object(
    'keys', coalesce(r.requires->'keys','[]'::jsonb),
    'data', coalesce(r.requires->'data','[]'::jsonb),
    'connector', CASE WHEN r.key LIKE 'mail.%' THEN 'smtp'
                      WHEN r.key LIKE 'notifications.%' THEN 'push'
                      WHEN r.key ~* '(sso|oidc|saml)' THEN 'oidc'
                      WHEN r.key LIKE 'ai.%' THEN 'ai_provider' ELSE NULL END,
    'licence_module', split_part(r.key,'.',1))
 WHERE (r.default_value='false'::jsonb OR coalesce((r.default_value->>'enabled')::boolean,true)=false)
   AND (r.test_door IS NULL OR r.requires IS NULL OR NOT (r.requires ? 'keys')
        OR NOT (r.requires ? 'data') OR NOT (r.requires ? 'connector')
        OR NOT (r.requires ? 'licence_module'));

CREATE OR REPLACE FUNCTION public.jsonb_deep_merge(p_base jsonb, p_patch jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE k text; v jsonb; out_v jsonb;
BEGIN
  IF jsonb_typeof(p_base)<>'object' OR jsonb_typeof(p_patch)<>'object' THEN RETURN p_patch; END IF;
  out_v := p_base;
  FOR k,v IN SELECT key,value FROM jsonb_each(p_patch) LOOP
    out_v := jsonb_set(out_v, ARRAY[k],
      CASE WHEN jsonb_typeof(out_v->k)='object' AND jsonb_typeof(v)='object'
           THEN public.jsonb_deep_merge(out_v->k, v) ELSE v END);
  END LOOP;
  RETURN out_v;
END $$;

CREATE OR REPLACE FUNCTION public.setting_activation_check(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.settings_registry%ROWTYPE; unmet jsonb:='[]'::jsonb; dep text; cur jsonb;
BEGIN
  SELECT * INTO r FROM public.settings_registry WHERE key=p_key;
  IF NOT FOUND THEN RETURN jsonb_build_object('key',p_key,'ok',false,'unmet',jsonb_build_array(jsonb_build_object('kind','key','name',p_key,'reason','not_registered'))); END IF;
  FOR dep IN SELECT jsonb_array_elements_text(coalesce(r.requires->'keys','[]'::jsonb)) LOOP
    SELECT value INTO cur FROM public.settings WHERE key=dep;
    IF cur IS NULL OR cur='false'::jsonb OR coalesce((cur->>'enabled')::boolean,true)=false THEN
      unmet := unmet || jsonb_build_object('kind','key','name',dep,'link','/admin/settings/registry?key='||dep);
    END IF;
  END LOOP;
  FOR dep IN SELECT jsonb_array_elements_text(coalesce(r.requires->'data','[]'::jsonb)) LOOP
    IF to_regclass('public.'||dep) IS NULL THEN
      unmet := unmet || jsonb_build_object('kind','data','name',dep,'reason','table_missing');
    END IF;
  END LOOP;
  RETURN jsonb_build_object('key',p_key,'ok',jsonb_array_length(unmet)=0,'unmet',unmet,
    'requires',coalesce(r.requires,'{}'::jsonb),'test_door',r.test_door,'screen',r.screen);
END $$;

CREATE OR REPLACE FUNCTION public.activation_coverage_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  WITH off_keys AS (
    SELECT key FROM public.settings_registry
     WHERE default_value='false'::jsonb OR coalesce((default_value->>'enabled')::boolean,true)=false)
  SELECT jsonb_build_object(
    'off_keys',(SELECT count(*) FROM off_keys),
    'in_pack',(SELECT count(*) FROM off_keys o WHERE EXISTS (SELECT 1 FROM public.activation_pack_items i WHERE i.setting_key=o.key)),
    'manual',(SELECT count(*) FROM off_keys o WHERE EXISTS (SELECT 1 FROM public.activation_manual_keys m WHERE m.setting_key=o.key)),
    'uncovered',coalesce((SELECT jsonb_agg(o.key ORDER BY o.key) FROM off_keys o
      WHERE NOT EXISTS (SELECT 1 FROM public.activation_pack_items i WHERE i.setting_key=o.key)
        AND NOT EXISTS (SELECT 1 FROM public.activation_manual_keys m WHERE m.setting_key=o.key)),'[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION public.activation_pack_preview(p_pack text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE items jsonb; manual jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'key',i.setting_key,
      'current',(SELECT value FROM public.settings WHERE key=i.setting_key),
      'target',public.jsonb_deep_merge(
        CASE WHEN jsonb_typeof(coalesce((SELECT value FROM public.settings WHERE key=i.setting_key),'{}'::jsonb))='object'
             THEN public.jsonb_deep_merge(
               coalesce((SELECT default_value FROM public.settings_registry WHERE key=i.setting_key),'{}'::jsonb),
               coalesce((SELECT value FROM public.settings WHERE key=i.setting_key),'{}'::jsonb))
             WHEN jsonb_typeof(coalesce((SELECT default_value FROM public.settings_registry WHERE key=i.setting_key),'{}'::jsonb))='object'
             THEN (SELECT default_value FROM public.settings_registry WHERE key=i.setting_key)
             ELSE coalesce((SELECT value FROM public.settings WHERE key=i.setting_key),
                           (SELECT default_value FROM public.settings_registry WHERE key=i.setting_key),'{}'::jsonb) END,
        i.target_value),
      'registered',EXISTS (SELECT 1 FROM public.settings_registry WHERE key=i.setting_key),
      'check',public.setting_activation_check(i.setting_key)) ORDER BY i.sort_order),'[]'::jsonb)
    INTO items FROM public.activation_pack_items i WHERE i.pack_code=p_pack;
  SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.setting_key),'[]'::jsonb) INTO manual
    FROM public.activation_manual_keys m;
  RETURN jsonb_build_object('pack',p_pack,'items',items,'manual',manual,'coverage',public.activation_coverage_json());
END $$;

CREATE OR REPLACE FUNCTION public.activation_pack_apply(p_pack text,p_reason text,p_override_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE i record; prev jsonb:='{}'::jsonb; applied jsonb:='{}'::jsonb; skipped jsonb:='[]'::jsonb;
  chk jsonb; run_id uuid; cur jsonb; merged jsonb; owner text; deflt jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings',true);
  IF length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'activation pack: reason required' USING ERRCODE='check_violation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.activation_packs WHERE code=p_pack AND is_active) THEN
    RAISE EXCEPTION 'activation pack: unknown pack' USING ERRCODE='check_violation'; END IF;
  FOR i IN SELECT * FROM public.activation_pack_items WHERE pack_code=p_pack ORDER BY sort_order LOOP
    SELECT owner_door, default_value INTO owner, deflt FROM public.settings_registry WHERE key=i.setting_key;
    IF NOT FOUND THEN
      skipped := skipped || jsonb_build_object('key',i.setting_key,'reason','not_registered'); CONTINUE;
    END IF;
    chk := public.setting_activation_check(i.setting_key);
    IF NOT (chk->>'ok')::boolean AND nullif(btrim(coalesce(p_override_reason,'')),'') IS NULL THEN
      RAISE EXCEPTION 'activation pack: % blocked by %',i.setting_key,chk->'unmet' USING ERRCODE='check_violation';
    END IF;
    SELECT value INTO cur FROM public.settings WHERE key=i.setting_key;
    prev := prev || jsonb_build_object(i.setting_key,coalesce(cur,'null'::jsonb));
    merged := public.jsonb_deep_merge(
      CASE WHEN jsonb_typeof(coalesce(cur,'{}'::jsonb))='object'
           THEN public.jsonb_deep_merge(coalesce(deflt,'{}'::jsonb), coalesce(cur,'{}'::jsonb))
           WHEN jsonb_typeof(coalesce(deflt,'{}'::jsonb))='object' THEN deflt
           ELSE coalesce(cur,deflt,'{}'::jsonb) END,
      i.target_value);
    PERFORM set_config('app.settings_owner_door',coalesce(owner,'admin_save_setting'),true);
    PERFORM public.admin_save_setting(i.setting_key,'global',NULL,NULL,NULL,merged,
      btrim(p_reason)||' [activation pack '||p_pack||']',NULL);
    PERFORM set_config('app.settings_owner_door','',true);
    applied := applied || jsonb_build_object(i.setting_key,merged);
  END LOOP;
  INSERT INTO public.activation_pack_runs (pack_code,action,previous_values,applied_values,reason,created_by)
    VALUES (p_pack,'apply',prev,applied,btrim(p_reason),public.app_actor()) RETURNING id INTO run_id;
  RETURN jsonb_build_object('run_id',run_id,'pack',p_pack,'applied',applied,'skipped',skipped);
END $$;

CREATE OR REPLACE FUNCTION public.activation_pack_undo(p_run uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r public.activation_pack_runs%ROWTYPE; k text; v jsonb; cur jsonb; undo_id uuid; owner text; deflt jsonb; restored jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings',true);
  IF length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'activation pack: reason required' USING ERRCODE='check_violation'; END IF;
  SELECT * INTO r FROM public.activation_pack_runs WHERE id=p_run AND action='apply' AND undone_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'activation pack: run not undoable' USING ERRCODE='check_violation'; END IF;
  FOR k,v IN SELECT key,value FROM jsonb_each(r.applied_values) LOOP
    SELECT value INTO cur FROM public.settings WHERE key=k;
    IF cur IS DISTINCT FROM v THEN
      RAISE EXCEPTION 'activation pack: % changed since apply; undo refused',k USING ERRCODE='check_violation';
    END IF;
  END LOOP;
  FOR k,v IN SELECT key,value FROM jsonb_each(r.previous_values) LOOP
    SELECT owner_door, default_value INTO owner, deflt FROM public.settings_registry WHERE key=k;
    PERFORM set_config('app.settings_owner_door',coalesce(owner,'admin_save_setting'),true);
    IF v='null'::jsonb THEN
      PERFORM public.admin_delete_setting(k,'global',NULL,NULL,NULL,btrim(p_reason)||' [activation pack undo]');
    ELSE
      restored := CASE WHEN jsonb_typeof(v)='object'
                       THEN public.jsonb_deep_merge(coalesce(deflt,'{}'::jsonb), v) ELSE v END;
      PERFORM public.admin_save_setting(k,'global',NULL,NULL,NULL,restored,btrim(p_reason)||' [activation pack undo]',NULL);
    END IF;
    PERFORM set_config('app.settings_owner_door','',true);
  END LOOP;
  UPDATE public.activation_pack_runs SET undone_at=now() WHERE id=p_run;
  INSERT INTO public.activation_pack_runs (pack_code,action,previous_values,applied_values,reason,created_by)
    VALUES (r.pack_code,'undo',r.applied_values,r.previous_values,btrim(p_reason),public.app_actor()) RETURNING id INTO undo_id;
  RETURN jsonb_build_object('run_id',undo_id,'undone_run',p_run,'restored',r.previous_values);
END $$;

DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['activation_coverage_json()','jsonb_deep_merge(jsonb,jsonb)',
    'setting_activation_check(text)','activation_pack_preview(text)',
    'activation_pack_apply(text,text,text)','activation_pack_undo(uuid,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer',f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I',f,r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
