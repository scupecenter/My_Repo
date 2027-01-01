-- CORE-07 (99999995): the settings save door enforces the schema, the
-- owner door and optimistic concurrency. Restores the 999600 door rules
-- that 99999984 dropped, keeping its audit masking. Owner doors that call
-- admin_save_setting internally set app.settings_owner_door to their door
-- name for the transaction. Version is bigint, raised by the save door
-- on any value change and compared exactly; the legacy epoch-seconds
-- If-Match of pre-CORE-07 state readers is also accepted so existing
-- Settings screens keep working. This migration is named to run after
-- 99999984, which otherwise overwrites the door again; the five keys
-- 9999999 registers after it are pre-registered below with a schema so
-- its ON CONFLICT update (which never touches schema) keeps one. No new
-- trigger (engines guard trigger ratchet 445), and
-- direct table writes are already refused by the central guard.
SELECT set_config('app.region_ids','*',true);

ALTER TABLE public.settings ALTER COLUMN version TYPE bigint;
ALTER TABLE public.settings_scoped ALTER COLUMN version TYPE bigint;

-- Shipped defaults: the stored seed value is the shipped value (fixes the
-- 26 drifted defaults, e.g. mail.notification_kinds [] vs 6 kinds). Object
-- defaults merge over the declared shape so a stored seed that predates a
-- newer knob never drops that knob from the shipped default.
UPDATE public.settings_registry r SET default_value =
  CASE WHEN jsonb_typeof(r.default_value) = 'object'
        AND jsonb_typeof(s.value) = 'object'
       THEN r.default_value || s.value ELSE s.value END
  FROM public.settings s
 WHERE s.key = r.key AND NOT r.sensitive
   AND r.default_value IS DISTINCT FROM s.value;

-- Fill the remaining empty schemas from the (now shipped) default shape.
UPDATE public.settings_registry SET schema = CASE
    WHEN default_value = '{}'::jsonb THEN '{"type":"object"}'::jsonb
    WHEN default_value = '[]'::jsonb THEN '{"type":"array"}'::jsonb
    ELSE public.settings_schema_from_value(default_value) END
 WHERE (schema IS NULL OR schema = '{}'::jsonb)
   AND default_value IS NOT NULL AND default_value <> 'null'::jsonb;


-- Pre-register the keys 9999999 (orphan settings wired) declares after
-- this migration, with a schema derived from the same shipped default;
-- its later ON CONFLICT update corrects every other column and leaves
-- the schema in place. Existing rows are untouched.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description,
   source, updated_at, scopes, validation, editor, audit_policy, consumers, schema)
SELECT k.key, k.group_name, 'object', k.default_value, 'admin_save_setting',
       '/settings/registry', k.description,
       'settings save door (99999995): pre-registered with schema for 9999999',
       now(), ARRAY['global'], '{}'::jsonb,
       jsonb_build_object('control','json','section',k.section,
         'label_en',k.label_en,'label_ar',k.label_ar,'order',k.ord),
       '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
       '[]'::jsonb, public.settings_schema_from_value(k.default_value)
  FROM (VALUES
    ('engines.kill_switch','engines','{"enabled": false}'::jsonb,
     'Engines kill switch (9999999).','engines/switches','Engines kill switch','مفتاح إيقاف المحركات',10),
    ('engines.dry_run','engines','{"enabled": false}'::jsonb,
     'Engines dry-run (9999999).','engines/switches','Engines dry-run','التشغيل التجريبي للمحركات',11),
    ('engines.background_tick','engines','{"disabled_groups": []}'::jsonb,
     'Background tick disabled groups (9999999).','engines/switches','Background tick disabled groups','مجموعات نبضة الخلفية المعطلة',12),
    ('ai.actions.operator_lock','ai','{"restricted": false, "circuit_open": false, "cost_cap_per_day": null}'::jsonb,
     'AI actions operator lock (9999999).','ai/actions','AI actions operator lock','قفل مشغّل إجراءات الذكاء الاصطناعي',13),
    ('dashboard.cache_ttl_ms','dashboard','{"ttl_ms": 30000}'::jsonb,
     'Dashboard cache TTL (9999999).','dashboard/cache','Dashboard cache TTL (ms)','مدة ذاكرة لوحة المؤشرات (مللي ثانية)',14)
  ) AS k(key, group_name, default_value, description, section, label_en, label_ar, ord)
ON CONFLICT (key) DO NOTHING;

-- A schema refusal must name the field: the raw checker returns an
-- empty path for a root-level mismatch, which the API surfaced as a
-- field-less error. Wrap it once, normalising '' to '/value'.
DO $$ BEGIN
  IF to_regprocedure('public.settings_schema_check(text,jsonb)') IS NOT NULL
     AND to_regprocedure('public.settings_schema_check_raw(text,jsonb)') IS NULL THEN
    ALTER FUNCTION public.settings_schema_check(text, jsonb)
      RENAME TO settings_schema_check_raw;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.settings_schema_check(p_key text, p_value jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE err jsonb;
BEGIN
  err := public.settings_schema_check_raw(p_key, p_value);
  IF err IS NOT NULL AND jsonb_typeof(err) = 'object'
     AND coalesce(err ->> 'path', '') = '' THEN
    err := err || jsonb_build_object('path', '/value');
  END IF;
  RETURN err;
END $$;
DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.settings_schema_check(text, jsonb) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.settings_schema_check(text, jsonb) OWNER TO sham_definer;
    GRANT EXECUTE ON FUNCTION public.settings_schema_check_raw(text, jsonb) TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.settings_schema_check(text, jsonb) TO sham_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_setting(p_key text,p_scope text,p_project text,p_user uuid,p_device text,p_value jsonb,p_reason text,p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE key_ text := btrim(coalesce(p_key,'')); reg public.settings_registry%ROWTYPE;
  err jsonb; before jsonb; cur_version bigint; cur_epoch bigint; new_version bigint;
  proj text := nullif(btrim(coalesce(p_project,'')),'');
  dev text := nullif(btrim(coalesce(p_device,'')),'');
BEGIN
  PERFORM public.calc_require_admin('admin.settings',true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.settings_scope_owner_check(p_scope,p_project,p_user,p_device);
  SELECT * INTO reg FROM public.settings_registry WHERE key=key_;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',public.reg_err_item('/key','unregistered','this key is not declared in the settings registry; register it before setting it.')));
  END IF;
  IF reg.owner_door IS NOT NULL AND reg.owner_door <> 'admin_save_setting'
     AND coalesce(current_setting('app.settings_owner_door',true),'') <> reg.owner_door THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/key','use_owner_screen',
        'this setting is changed only from its own screen: '||coalesce(reg.screen,'/admin/settings/data/registry'))));
  END IF;
  IF NOT (p_scope = ANY(reg.scopes)) THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',public.reg_err_item('/scope','invalid','this key may not be set at the '||p_scope||' layer; its declared scopes are '||array_to_string(reg.scopes,', ')||'.')));
  END IF;
  err := coalesce(public.settings_validate_value(key_,p_value), public.settings_schema_check(key_,p_value));
  IF err IS NOT NULL AND coalesce(err ->> 'path', '') = '' THEN
    err := err || jsonb_build_object('path', '/value');
  END IF;
  IF err IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',err));
  END IF;
  IF p_scope='global' THEN
    SELECT jsonb_build_object('value',value), version,
           coalesce(floor(extract(epoch FROM updated_at))::bigint,0)
      INTO before,cur_version,cur_epoch
      FROM public.settings WHERE key=key_ FOR UPDATE;
  ELSE
    SELECT jsonb_build_object('value',value), version,
           coalesce(floor(extract(epoch FROM updated_at))::bigint,0)
      INTO before,cur_version,cur_epoch
      FROM public.settings_scoped
     WHERE key=key_ AND scope=p_scope AND scope_project IS NOT DISTINCT FROM proj
       AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev
     FOR UPDATE;
  END IF;
  IF p_version IS NOT NULL AND p_version::bigint <> coalesce(cur_version,0)
     AND p_version::bigint <> coalesce(cur_epoch,0) THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  new_version := coalesce(cur_version,0)+1;
  IF p_scope='global' THEN
    INSERT INTO public.settings (key,value,description,updated_by,updated_at,version)
    VALUES (key_,p_value,reg.description,public.app_actor(),clock_timestamp(),new_version)
    ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,updated_by=EXCLUDED.updated_by,
      updated_at=EXCLUDED.updated_at,version=EXCLUDED.version;
  ELSE
    INSERT INTO public.settings_scoped (key,scope,scope_project,scope_user,scope_device,value,updated_by,version)
    VALUES (key_,p_scope,proj,p_user,dev,p_value,public.app_actor(),new_version) ON CONFLICT DO NOTHING;
    UPDATE public.settings_scoped SET value=p_value,updated_by=public.app_actor(),
      updated_at=clock_timestamp(),version=new_version
     WHERE key=key_ AND scope=p_scope AND scope_project IS NOT DISTINCT FROM proj
       AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  END IF;
  PERFORM public.log_audit_write('setting_update','setting',key_,
    CASE WHEN before IS NULL THEN NULL ELSE jsonb_build_object('value',public.settings_audit_mask(before->'value',reg.sensitive)) END,
    jsonb_build_object('key',key_,'scope',p_scope,'value',public.settings_audit_mask(p_value,reg.sensitive)),
    btrim(p_reason));
  PERFORM public.settings_changed_emit(key_,p_scope,'update');
  RETURN jsonb_build_object('key',key_,'scope',p_scope,'value',p_value,
    'requires_step_up',coalesce((reg.audit_policy->>'step_up')::boolean,false),
    'version',new_version);
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_setting(p_key text,p_scope text,p_project text,p_user uuid,p_device text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE key_ text := btrim(coalesce(p_key,'')); reg public.settings_registry%ROWTYPE;
  before jsonb; deleted_ boolean := false;
  proj text := nullif(btrim(coalesce(p_project,'')),'');
  dev text := nullif(btrim(coalesce(p_device,'')),'');
BEGIN
  PERFORM public.calc_require_admin('admin.settings',true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.settings_scope_owner_check(p_scope,p_project,p_user,p_device);
  SELECT * INTO reg FROM public.settings_registry WHERE key=key_;
  IF FOUND AND reg.owner_door IS NOT NULL AND reg.owner_door <> 'admin_save_setting'
     AND coalesce(current_setting('app.settings_owner_door',true),'') <> reg.owner_door THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/key','use_owner_screen',
        'this setting is changed only from its own screen: '||coalesce(reg.screen,'/admin/settings/data/registry'))));
  END IF;
  IF p_scope='global' THEN
    DELETE FROM public.settings WHERE key=key_ RETURNING jsonb_build_object('value',value) INTO before;
  ELSE
    DELETE FROM public.settings_scoped WHERE key=key_ AND scope=p_scope
      AND scope_project IS NOT DISTINCT FROM proj AND scope_user IS NOT DISTINCT FROM p_user
      AND scope_device IS NOT DISTINCT FROM dev
    RETURNING jsonb_build_object('value',value) INTO before;
  END IF;
  deleted_ := FOUND;
  IF deleted_ THEN
    PERFORM public.log_audit_write('setting_delete','setting',key_,
      CASE WHEN before IS NULL THEN NULL ELSE jsonb_build_object('value',public.settings_audit_mask(before->'value',coalesce(reg.sensitive,false))) END,
      NULL,btrim(p_reason));
    PERFORM public.settings_changed_emit(key_,p_scope,'delete');
  END IF;
  RETURN jsonb_build_object('key',key_,'scope',p_scope,'deleted',deleted_,
    'falls_back_to',CASE WHEN reg.key IS NOT NULL THEN reg.default_value END);
END $$;

CREATE OR REPLACE FUNCTION public.admin_restore_setting_default(p_key text,p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE reg public.settings_registry%ROWTYPE; out_v jsonb;
BEGIN
  SELECT * INTO reg FROM public.settings_registry WHERE key=p_key;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF reg.default_value IS NULL OR reg.default_value='null'::jsonb THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/key','no_default','this key has no shipped default to restore.')));
  END IF;
  PERFORM set_config('app.settings_owner_door',coalesce(reg.owner_door,'admin_save_setting'),true);
  out_v := public.admin_save_setting(p_key,'global',NULL,NULL,NULL,reg.default_value,p_reason,NULL);
  PERFORM set_config('app.settings_owner_door','',true);
  RETURN out_v || jsonb_build_object('restored_default',true);
END $$;

-- Explicit door ACL: CREATE OR REPLACE keeps the old ACL, so state it.
-- The API connects as sham_app; PUBLIC gets nothing.
DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.admin_save_setting(text,text,text,uuid,text,jsonb,text,integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.admin_delete_setting(text,text,text,uuid,text,text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.admin_restore_setting_default(text,text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.admin_save_setting(text,text,text,uuid,text,jsonb,text,integer) TO sham_app;
    GRANT EXECUTE ON FUNCTION public.admin_delete_setting(text,text,text,uuid,text,text) TO sham_app;
    GRANT EXECUTE ON FUNCTION public.admin_restore_setting_default(text,text) TO sham_app;
  END IF;
END $$;
