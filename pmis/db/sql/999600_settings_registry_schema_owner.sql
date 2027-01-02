-- 999600_settings_registry_schema_owner: SET-04/09/10/12(retire)/15/19 registry core.
-- Mirror: apps/api/prisma/migrations/999600_settings_registry_schema_owner/migration.sql (byte-identical).
-- Schema per key (seeded from the shipped default shape, unknown object keys refused), owner-door
-- refusal in the general editor, every stored key registered, dead keys retired, screens mapped to
-- real /admin/settings routes, integer version for If-Match, restore-default / restore-to-date doors.
SELECT set_config('app.region_ids', '*', true);
SELECT set_config('app.settings_migration', 'on', true);

ALTER TABLE public.settings_registry ADD COLUMN IF NOT EXISTS schema jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.settings ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
ALTER TABLE public.settings_scoped ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
COMMENT ON COLUMN public.settings_registry.schema IS '999600: JSON schema (types, ranges, enums, const, unknown keys refused) checked by settings_schema_check on every settings door.';
COMMENT ON COLUMN public.settings.version IS '999600: integer version raised on every save; used for If-Match.';

CREATE OR REPLACE FUNCTION settings_schema_from_value(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE props jsonb := '{}'::jsonb; req jsonb := '[]'::jsonb; k text; v jsonb;
BEGIN
  IF p_value IS NULL OR p_value = 'null'::jsonb THEN RETURN '{}'::jsonb; END IF;
  CASE jsonb_typeof(p_value)
    WHEN 'boolean' THEN RETURN '{"type":"boolean"}'::jsonb;
    WHEN 'number' THEN
      RETURN CASE WHEN p_value::text ~ '^-?[0-9]+$' THEN '{"type":"integer"}'::jsonb ELSE '{"type":"number"}'::jsonb END;
    WHEN 'string' THEN RETURN '{"type":"string","maxLength":4000}'::jsonb;
    WHEN 'array' THEN
      RETURN jsonb_build_object('type','array','items',
        CASE WHEN jsonb_array_length(p_value) > 0 THEN public.settings_schema_from_value(p_value -> 0) ELSE '{}'::jsonb END);
    WHEN 'object' THEN
      FOR k, v IN SELECT key, value FROM jsonb_each(p_value) LOOP
        props := props || jsonb_build_object(k, public.settings_schema_from_value(v));
        req := req || to_jsonb(k);
      END LOOP;
      RETURN jsonb_build_object('type','object','properties',props,'required',req);
    ELSE RETURN '{}'::jsonb;
  END CASE;
END $$;

CREATE OR REPLACE FUNCTION settings_schema_check_value(p_schema jsonb, p_value jsonb, p_path text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE t text; k text; sub jsonb; item jsonb; idx int;
BEGIN
  IF p_schema IS NULL OR p_schema = '{}'::jsonb THEN RETURN NULL; END IF;
  IF p_schema ? 'const' AND p_value IS DISTINCT FROM (p_schema -> 'const') THEN
    RETURN public.reg_err_item(p_path, 'invalid', 'value is locked to ' || (p_schema -> 'const')::text || '.');
  END IF;
  IF p_schema ? 'enum' AND NOT ((p_schema -> 'enum') @> jsonb_build_array(p_value)) THEN
    RETURN public.reg_err_item(p_path, 'invalid', 'value is not one of the declared choices.');
  END IF;
  t := p_schema ->> 'type';
  IF t IS NOT NULL AND NOT (
       (t = 'boolean' AND jsonb_typeof(p_value) = 'boolean')
    OR (t = 'integer' AND jsonb_typeof(p_value) = 'number' AND p_value::text ~ '^-?[0-9]+$')
    OR (t = 'number' AND jsonb_typeof(p_value) = 'number')
    OR (t = 'string' AND jsonb_typeof(p_value) = 'string')
    OR (t = 'array' AND jsonb_typeof(p_value) = 'array')
    OR (t = 'object' AND jsonb_typeof(p_value) = 'object')
    OR (t = 'null' AND p_value = 'null'::jsonb)) THEN
    RETURN public.reg_err_item(p_path, 'invalid_type', 'value must be of type ' || t || '.');
  END IF;
  IF jsonb_typeof(p_value) = 'number' THEN
    IF p_schema ? 'minimum' AND (p_value #>> '{}')::numeric < (p_schema ->> 'minimum')::numeric THEN
      RETURN public.reg_err_item(p_path, 'invalid', 'value is below the declared minimum.'); END IF;
    IF p_schema ? 'maximum' AND (p_value #>> '{}')::numeric > (p_schema ->> 'maximum')::numeric THEN
      RETURN public.reg_err_item(p_path, 'invalid', 'value is above the declared maximum.'); END IF;
  END IF;
  IF jsonb_typeof(p_value) = 'string' THEN
    IF p_schema ? 'maxLength' AND length(p_value #>> '{}') > (p_schema ->> 'maxLength')::int THEN
      RETURN public.reg_err_item(p_path, 'invalid', 'value is longer than the declared maximum length.'); END IF;
    IF p_schema ? 'pattern' AND (p_value #>> '{}') !~ (p_schema ->> 'pattern') THEN
      RETURN public.reg_err_item(p_path, 'invalid', 'value does not match the declared pattern.'); END IF;
  END IF;
  IF jsonb_typeof(p_value) = 'object' AND p_schema ? 'properties' THEN
    FOR k IN SELECT jsonb_object_keys(p_value) LOOP
      IF NOT ((p_schema -> 'properties') ? k) THEN
        RETURN public.reg_err_item(p_path || '/' || k, 'unknown_key', 'unknown field; only the declared fields are accepted.');
      END IF;
      sub := public.settings_schema_check_value(p_schema -> 'properties' -> k, p_value -> k, p_path || '/' || k);
      IF sub IS NOT NULL THEN RETURN sub; END IF;
    END LOOP;
    IF p_schema ? 'required' THEN
      FOR k IN SELECT jsonb_array_elements_text(p_schema -> 'required') LOOP
        IF NOT (p_value ? k) THEN
          RETURN public.reg_err_item(p_path || '/' || k, 'required', 'declared required field is missing.');
        END IF;
      END LOOP;
    END IF;
  END IF;
  IF jsonb_typeof(p_value) = 'array' AND p_schema ? 'items' THEN
    idx := 0;
    FOR item IN SELECT e FROM jsonb_array_elements(p_value) e LOOP
      sub := public.settings_schema_check_value(p_schema -> 'items', item, p_path || '/' || idx::text);
      IF sub IS NOT NULL THEN RETURN sub; END IF;
      idx := idx + 1;
    END LOOP;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION settings_schema_check(p_key text, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE sch jsonb;
BEGIN
  SELECT schema INTO sch FROM public.settings_registry WHERE key = p_key;
  IF NOT FOUND THEN
    RETURN public.reg_err_item('/key', 'unregistered', 'this key is not declared in the settings registry; register it before setting it.');
  END IF;
  RETURN public.settings_schema_check_value(sch, p_value, '/value');
END $$;

-- Retire dead keys (SET-12): connector_sms/connector_calendar have no consumer in code or
-- database functions (the connector framework replaced them); sla.dlp_days.cw stays, it is
-- read by the DLPD start event (0017).
DELETE FROM public.settings_scoped WHERE key IN ('connector_sms','connector_calendar');
DELETE FROM public.settings WHERE key IN ('connector_sms','connector_calendar');
DELETE FROM public.settings_registry WHERE key IN ('connector_sms','connector_calendar');

-- Declared keys with no screen/consumer before (SET-09, SET-12 remaining, SET-06 switches).
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('automation.actions', '{"enabled":false,"allowed_actions":[],"webhook_hosts":[],"max_attempts":3}'::jsonb, 'Integration switches (999600).', now()),
  ('jobs.health', '{"enabled":true,"stale_minutes":120}'::jsonb, 'Integration switches (999600).', now()),
  ('links.entry_checks', '{"enabled":true}'::jsonb, 'Integration switches (999600).', now()),
  ('reports.embed', '{"enabled":false,"allowed_origins":[]}'::jsonb, 'Integration switches (999600).', now()),
  ('reports.seal', '{"enabled":false}'::jsonb, 'Integration switches (999600).', now()),
  ('rules_registry.write', '{"enabled":true}'::jsonb, 'Integration switches (999600).', now()),
  ('security.permission_precedence', '{"order":["deny","allow"],"trace_audience":"admins","deny_wins":true}'::jsonb, 'Integration switches (999600).', now()),
  ('reports.library.show_counts', 'true'::jsonb, 'Integration switches (999600).', now()),
  ('reports.library.suggest_tags', 'true'::jsonb, 'Integration switches (999600).', now()),
  ('pmo.gate_assurance', '{"enabled":false,"require_independent_assurer":true,"assurance_expiry_days":90,"evidence_require_hash":true}'::jsonb, 'Integration switches (999600).', now()),
  ('pmo.value_control', '{"enabled":false,"weight":1}'::jsonb, 'Integration switches (999600).', now()),
  ('pmo.telecom_metrics', '{"enabled":false,"weight":1}'::jsonb, 'Integration switches (999600).', now()),
  ('integrations.switches', '{"smtp":false,"web_push":false,"jobs":true}'::jsonb, 'Integration switches (999600).', now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, consumers, schema) VALUES
  ('automation.actions', 'automation', 'object', '{"enabled":false,"allowed_actions":[],"webhook_hosts":[],"max_attempts":3}'::jsonb, 'admin_save_setting', '/admin/settings/alerts/automations', 'Automation actions (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb, jsonb_build_object('control','json','section','data/registry','label_en','Automation actions','label_ar','إجراءات الأتمتة','order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/alerts/automations','en','Automation settings','ar','إعدادات الأتمتة')), '{"type":"object","properties":{"enabled":{"type":"boolean"},"allowed_actions":{"type":"array","items":{"type":"string"}},"webhook_hosts":{"type":"array","items":{"type":"string"}},"max_attempts":{"type":"integer","minimum":1,"maximum":10}},"required":["enabled","allowed_actions","webhook_hosts","max_attempts"]}'::jsonb),
  ('jobs.health', 'jobs', 'object', '{"enabled":true,"stale_minutes":120}'::jsonb, 'admin_save_setting', '/admin/settings/data/registry', 'Jobs health (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb, jsonb_build_object('control','json','section','data/registry','label_en','Jobs health','label_ar','صحة المهام','order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/data/registry','en','Background jobs health check','ar','فحص صحة المهام الخلفية')), '{"type":"object","properties":{"enabled":{"type":"boolean"},"stale_minutes":{"type":"integer","minimum":5,"maximum":10080}},"required":["enabled","stale_minutes"]}'::jsonb),
  ('links.entry_checks', 'links', 'object', '{"enabled":true}'::jsonb, 'admin_save_setting', '/admin/settings/data/registry', 'Link entry checks (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb, jsonb_build_object('control','json','section','data/registry','label_en','Link entry checks','label_ar','فحوص إدخال الروابط','order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/data/registry','en','Register link entry checks','ar','فحوص إدخال روابط السجلات')), '{"type":"object","properties":{"enabled":{"type":"boolean"}},"required":["enabled"]}'::jsonb),
  ('reports.embed', 'reports', 'object', '{"enabled":false,"allowed_origins":[]}'::jsonb, 'admin_save_setting', '/admin/settings/data/registry', 'Report embeds (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb, jsonb_build_object('control','json','section','data/registry','label_en','Report embeds','label_ar','تضمين التقارير','order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/data/registry','en','Reports settings','ar','إعدادات التقارير')), '{"type":"object","properties":{"enabled":{"type":"boolean"},"allowed_origins":{"type":"array","items":{"type":"string"}}},"required":["enabled","allowed_origins"]}'::jsonb),
  ('reports.seal', 'reports', 'object', '{"enabled":false}'::jsonb, 'admin_save_setting', '/admin/settings/data/registry', 'Report seal (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb, jsonb_build_object('control','json','section','data/registry','label_en','Report seal','label_ar','ختم التقارير','order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/data/registry','en','Reports settings','ar','إعدادات التقارير')), '{"type":"object","properties":{"enabled":{"type":"boolean"}},"required":["enabled"]}'::jsonb),
  ('rules_registry.write', 'rules_registry', 'object', '{"enabled":true}'::jsonb, 'admin_save_setting', '/admin/settings/data/registry', 'Rules registry write (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb, jsonb_build_object('control','json','section','data/registry','label_en','Rules registry write','label_ar','كتابة سجل القواعد','order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/data/registry','en','Rules registry','ar','سجل القواعد')), '{"type":"object","properties":{"enabled":{"type":"boolean"}},"required":["enabled"]}'::jsonb),
  ('security.permission_precedence', 'security', 'object', '{"order":["deny","allow"],"trace_audience":"admins","deny_wins":true}'::jsonb, 'admin_save_setting', '/admin/settings/data/registry', 'Permission precedence (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb, jsonb_build_object('control','json','section','data/registry','label_en','Permission precedence','label_ar','أسبقية الصلاحيات','order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/data/registry','en','Security settings','ar','إعدادات الأمان')), '{"type":"object","properties":{"order":{"type":"array","items":{"type":"string","enum":["deny","allow"]}},"trace_audience":{"type":"string","enum":["admins","auditors","none"]},"deny_wins":{"const":true}},"required":["order","trace_audience","deny_wins"]}'::jsonb),
  ('reports.library.show_counts', 'reports', 'bool', 'true'::jsonb, 'admin_save_setting', '/admin/settings/data/registry', 'Report library counts (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb, jsonb_build_object('control','switch','section','data/registry','label_en','Report library counts','label_ar','عدادات مكتبة التقارير','order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/data/registry','en','Report library','ar','مكتبة التقارير')), '{"type":"boolean"}'::jsonb),
  ('reports.library.suggest_tags', 'reports', 'bool', 'true'::jsonb, 'admin_save_setting', '/admin/settings/data/registry', 'Report library tag suggestions (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb, jsonb_build_object('control','switch','section','data/registry','label_en','Report library tag suggestions','label_ar','اقتراح وسوم مكتبة التقارير','order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/data/registry','en','Report library','ar','مكتبة التقارير')), '{"type":"boolean"}'::jsonb),
  ('pmo.gate_assurance', 'pmo', 'object', '{"enabled":false,"require_independent_assurer":true,"assurance_expiry_days":90,"evidence_require_hash":true}'::jsonb, 'admin_save_setting', '/admin/settings/data/registry', 'PMO gate assurance (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb, jsonb_build_object('control','json','section','data/registry','label_en','PMO gate assurance','label_ar','ضمان بوابات PMO','order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/data/registry','en','PMO gate assurance','ar','ضمان بوابات PMO')), '{"type":"object","properties":{"enabled":{"type":"boolean"},"require_independent_assurer":{"type":"boolean"},"assurance_expiry_days":{"type":"integer","minimum":1,"maximum":3650},"evidence_require_hash":{"type":"boolean"}},"required":["enabled","require_independent_assurer","assurance_expiry_days","evidence_require_hash"]}'::jsonb),
  ('pmo.value_control', 'pmo', 'object', '{"enabled":false,"weight":1}'::jsonb, 'admin_save_setting', '/admin/settings/data/registry', 'PMO value control (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb, jsonb_build_object('control','json','section','data/registry','label_en','PMO value control','label_ar','ضبط قيمة PMO','order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/data/registry','en','PMO control tower','ar','برج ضبط PMO')), '{"type":"object","properties":{"enabled":{"type":"boolean"},"weight":{"type":"number","minimum":0,"maximum":100}},"required":["enabled","weight"]}'::jsonb),
  ('pmo.telecom_metrics', 'pmo', 'object', '{"enabled":false,"weight":1}'::jsonb, 'admin_save_setting', '/admin/settings/data/registry', 'PMO telecom metrics (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb, jsonb_build_object('control','json','section','data/registry','label_en','PMO telecom metrics','label_ar','مقاييس اتصالات PMO','order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/data/registry','en','PMO rollout metrics','ar','مقاييس نشر PMO')), '{"type":"object","properties":{"enabled":{"type":"boolean"},"weight":{"type":"number","minimum":0,"maximum":100}},"required":["enabled","weight"]}'::jsonb),
  ('integrations.switches', 'integrations', 'object', '{"smtp":false,"web_push":false,"jobs":true}'::jsonb, 'admin_save_setting', '/admin/settings/data/schedules', 'Integration switches (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb, jsonb_build_object('control','json','section','data/registry','label_en','Integration switches','label_ar','مفاتيح التكامل','order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/data/schedules','en','Schedules settings','ar','إعدادات الجداول')), '{"type":"object","properties":{"smtp":{"type":"boolean"},"web_push":{"type":"boolean"},"jobs":{"type":"boolean"}},"required":["smtp","web_push","jobs"]}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Knowledge Base keys (2731): declared here with their owner doors, because the doors
-- insert the settings row on first save and the trigger below refuses unregistered keys.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, consumers, schema) VALUES
  ('knowledge_base.settings', 'knowledge_base', 'object', '{"enabled":false,"help_button":true}'::jsonb,
   'admin_set_kb_settings', '/admin/settings/screens/knowledge-base',
   'Knowledge Base switch and Help button (2731), off by default.', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb,
   jsonb_build_object('control','json','section','screens/knowledge-base','label_en','Knowledge Base','label_ar','قاعدة المعرفة','order',0),
   jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/screens/knowledge-base','en','Knowledge Base settings','ar','إعدادات قاعدة المعرفة')),
   '{"type":"object","properties":{"enabled":{"type":"boolean"},"help_button":{"type":"boolean"}},"required":["enabled","help_button"]}'::jsonb),
  ('knowledge_base.governance', 'knowledge_base', 'object',
   '{"enabled":false,"stale_after_days":180,"expiry_warning_days":30,"require_owner":true,"require_approval":true,"block_expired_citation":true,"block_conflicted_citation":true,"block_stale_citation":false}'::jsonb,
   'admin_set_kb_governance_settings', '/admin/settings/screens/knowledge-base',
   'Knowledge governance for AI sources (2731), off by default.', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb,
   jsonb_build_object('control','json','section','screens/knowledge-base','label_en','Knowledge governance','label_ar','حوكمة المعرفة','order',0),
   jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/screens/knowledge-base','en','Knowledge Base settings','ar','إعدادات قاعدة المعرفة')),
   '{"type":"object","properties":{"enabled":{"type":"boolean"},"stale_after_days":{"type":"integer","minimum":1,"maximum":3650},"expiry_warning_days":{"type":"integer","minimum":0,"maximum":365},"require_owner":{"type":"boolean"},"require_approval":{"type":"boolean"},"block_expired_citation":{"type":"boolean"},"block_conflicted_citation":{"type":"boolean"},"block_stale_citation":{"type":"boolean"}},"required":["enabled","stale_after_days","expiry_warning_days","require_owner","require_approval","block_expired_citation","block_conflicted_citation","block_stale_citation"]}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Every stored key gets a registry row (SET-10), declared from its shipped value.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, consumers, sensitive, schema)
SELECT s.key,
  left(regexp_replace(split_part(s.key, '.', 1), '[^a-z0-9_]', '_', 'g'), 30),
  CASE jsonb_typeof(s.value) WHEN 'boolean' THEN 'bool' WHEN 'number' THEN 'int'
       WHEN 'string' THEN 'text' WHEN 'array' THEN 'array' ELSE 'object' END,
  s.value, 'admin_save_setting', '/admin/settings/data/registry',
  'Registered from the stored setting (999600).', 'settings core 999600', now(), ARRAY['global'], '{}'::jsonb,
  jsonb_build_object('control','json','section','data/registry','label_en',s.key,'label_ar','إعداد ' || s.key,'order',0),
  jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/data/registry','en',s.key,'ar','إعداد ' || s.key)),
  s.key ~ '(secret|password|token|api_key)',
  public.settings_schema_from_value(s.value)
FROM public.settings s
LEFT JOIN public.settings_registry r ON r.key = s.key
WHERE r.key IS NULL AND s.key ~ '^[a-z][a-z0-9._-]*$'
  AND left(regexp_replace(split_part(s.key, '.', 1), '[^a-z0-9_]', '_', 'g'), 30) ~ '^[a-z][a-z0-9_]{1,30}$'
ON CONFLICT (key) DO NOTHING;

-- Schema for every row that has none, from its declared default shape (SET-04).
UPDATE public.settings_registry SET schema = public.settings_schema_from_value(default_value)
WHERE schema = '{}'::jsonb;

-- SET-19: the declared default stays the registry truth; the stored value
-- may lag newer declared fields (security_alerts) or carry another shape,
-- so it never overwrites default_value/schema here.

-- Real screens (SET-15): short /settings routes live under /admin/settings; raw-only keys open the registry.
-- The trigger keeps later-seeded rows (migrations after 999600) on the real route as well.
CREATE OR REPLACE FUNCTION settings_registry_screen_normalize() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.screen LIKE '/settings/%' THEN NEW.screen := '/admin' || NEW.screen; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS settings_registry_screen_normalize_trg ON public.settings_registry;
CREATE TRIGGER settings_registry_screen_normalize_trg BEFORE INSERT OR UPDATE OF screen
  ON public.settings_registry FOR EACH ROW EXECUTE FUNCTION public.settings_registry_screen_normalize();
UPDATE public.settings_registry SET screen = '/admin' || screen WHERE screen LIKE '/settings/%';
UPDATE public.settings_registry SET screen = '/admin/settings/data/registry'
WHERE screen IS NULL OR screen = 'no screen';
-- Owner doors that do not exist after all migrations fall back to the general door (SET-15).
UPDATE public.settings_registry r SET owner_door = 'admin_save_setting'
WHERE r.owner_door IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.proname = r.owner_door);
UPDATE public.settings_registry SET owner_door = 'admin_save_setting' WHERE owner_door IS NULL;
-- Bilingual labels and a consumer for every row.
UPDATE public.settings_registry SET
  editor = jsonb_set(jsonb_set(coalesce(editor,'{}'::jsonb), '{label_en}',
             coalesce(editor -> 'label_en', to_jsonb(key))),
             '{label_ar}', coalesce(editor -> 'label_ar', to_jsonb('إعداد ' || key)))
WHERE editor ->> 'label_en' IS NULL OR editor ->> 'label_ar' IS NULL;
UPDATE public.settings_registry SET consumers = jsonb_build_array(
  jsonb_build_object('surface','web','route',screen,'en',key,'ar','إعداد ' || key))
WHERE consumers = '[]'::jsonb;

-- Unregistered keys are refused outside migrations/seeding (SET-10).
CREATE OR REPLACE FUNCTION settings_require_registered() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF coalesce(current_setting('app.settings_migration', true), '') = 'on'
     OR public.app_is_seeding() THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.settings_registry WHERE key = NEW.key) THEN
    RAISE EXCEPTION 'setting % is not declared in settings_registry; register it first', NEW.key
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS settings_require_registered_trg ON public.settings;
CREATE TRIGGER settings_require_registered_trg BEFORE INSERT ON public.settings
  FOR EACH ROW EXECUTE FUNCTION public.settings_require_registered();

-- The one write door, replaced: owner-door refusal, schema check, integer version (SET-04/19).
CREATE OR REPLACE FUNCTION admin_save_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); reg public.settings_registry%ROWTYPE;
        err jsonb; before jsonb; cur_version int; cur_epoch int; new_version int;
        proj text := nullif(btrim(coalesce(p_project, '')), '');
        dev text := nullif(btrim(coalesce(p_device, '')), '');
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.settings_scope_owner_check(p_scope, p_project, p_user, p_device);
  SELECT * INTO reg FROM public.settings_registry WHERE key = key_;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'unregistered', 'this key is not declared in the settings registry; register it before setting it.')));
  END IF;
  IF reg.owner_door IS NOT NULL AND reg.owner_door <> 'admin_save_setting' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/key', 'use_owner_screen',
        'this setting is changed only from its own screen: ' || coalesce(reg.screen, '/admin/settings/data/registry'))));
  END IF;
  IF NOT (p_scope = ANY (reg.scopes)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'this key may not be set at the ' || p_scope || ' layer; its declared scopes are ' || array_to_string(reg.scopes, ', ') || '.')));
  END IF;
  err := public.settings_validate_value(key_, p_value);
  IF err IS NULL THEN err := public.settings_schema_check(key_, p_value); END IF;
  IF err IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', err));
  END IF;
  IF p_scope = 'global' THEN
    SELECT jsonb_build_object('value', value), version, coalesce(floor(extract(epoch FROM updated_at))::int, 0)
      INTO before, cur_version, cur_epoch FROM public.settings WHERE key = key_;
  ELSE
    SELECT jsonb_build_object('value', value), version, coalesce(floor(extract(epoch FROM updated_at))::int, 0)
      INTO before, cur_version, cur_epoch FROM public.settings_scoped
     WHERE key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
       AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  END IF;
  IF p_version IS NOT NULL AND p_version <> coalesce(cur_version, 0) AND p_version <> coalesce(cur_epoch, 0) THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  new_version := coalesce(cur_version, 0) + 1;
  IF p_scope = 'global' THEN
    INSERT INTO public.settings (key, value, description, updated_by, updated_at, version)
    VALUES (key_, p_value, reg.description, public.app_actor(), clock_timestamp(), new_version)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by,
      updated_at = EXCLUDED.updated_at, version = EXCLUDED.version;
  ELSE
    INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, scope_device, value, updated_by, version)
    VALUES (key_, p_scope, proj, p_user, dev, p_value, public.app_actor(), new_version) ON CONFLICT DO NOTHING;
    UPDATE public.settings_scoped SET value = p_value, updated_by = public.app_actor(),
      updated_at = clock_timestamp(), version = new_version
     WHERE key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
       AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  END IF;
  PERFORM public.log_audit_write('setting_update', 'setting', key_, before,
    jsonb_build_object('key', key_, 'scope', p_scope, 'value', CASE WHEN reg.sensitive THEN '"[masked]"'::jsonb ELSE p_value END),
    btrim(p_reason));
  PERFORM public.settings_changed_emit(key_, p_scope, 'update');
  RETURN jsonb_build_object('key', key_, 'scope', p_scope, 'value', p_value,
    'requires_step_up', coalesce((reg.audit_policy ->> 'step_up')::boolean, false),
    'version', new_version);
END $$;

CREATE OR REPLACE FUNCTION admin_delete_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); reg public.settings_registry%ROWTYPE;
        before jsonb; deleted_ boolean := false;
        proj text := nullif(btrim(coalesce(p_project, '')), ''); dev text := nullif(btrim(coalesce(p_device, '')), '');
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.settings_scope_owner_check(p_scope, p_project, p_user, p_device);
  SELECT * INTO reg FROM public.settings_registry WHERE key = key_;
  IF FOUND AND reg.owner_door IS NOT NULL AND reg.owner_door <> 'admin_save_setting' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/key', 'use_owner_screen',
        'this setting is changed only from its own screen: ' || coalesce(reg.screen, '/admin/settings/data/registry'))));
  END IF;
  IF p_scope = 'global' THEN
    DELETE FROM public.settings WHERE key = key_ RETURNING jsonb_build_object('value', value) INTO before;
  ELSE
    DELETE FROM public.settings_scoped WHERE key = key_ AND scope = p_scope
      AND scope_project IS NOT DISTINCT FROM proj AND scope_user IS NOT DISTINCT FROM p_user
      AND scope_device IS NOT DISTINCT FROM dev
    RETURNING jsonb_build_object('value', value) INTO before;
  END IF;
  deleted_ := FOUND;
  IF deleted_ THEN
    PERFORM public.log_audit_write('setting_delete', 'setting', key_, before, NULL, btrim(p_reason));
    PERFORM public.settings_changed_emit(key_, p_scope, 'delete');
  END IF;
  RETURN jsonb_build_object('key', key_, 'scope', p_scope, 'deleted', deleted_,
    'falls_back_to', CASE WHEN reg.key IS NOT NULL THEN reg.default_value END);
END $$;

-- Restore default: preview diff, then write the registry default through the general door (SET-19).
CREATE OR REPLACE FUNCTION settings_restore_preview(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE reg public.settings_registry%ROWTYPE; cur jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT * INTO reg FROM public.settings_registry WHERE key = p_key;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT value INTO cur FROM public.settings WHERE key = p_key;
  RETURN jsonb_build_object('key', p_key, 'current', CASE WHEN reg.sensitive THEN NULL ELSE cur END,
    'default', CASE WHEN reg.sensitive THEN NULL ELSE reg.default_value END,
    'changed', cur IS DISTINCT FROM reg.default_value, 'screen', reg.screen, 'owner_door', reg.owner_door);
END $$;

CREATE OR REPLACE FUNCTION admin_restore_setting_default(p_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE reg public.settings_registry%ROWTYPE;
BEGIN
  SELECT * INTO reg FROM public.settings_registry WHERE key = p_key;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.admin_save_setting(p_key, 'global', NULL, NULL, NULL, reg.default_value, p_reason, NULL)
         || jsonb_build_object('restored_default', true);
END $$;

-- Restore all settings to a date from audit rows, sensitive keys excluded (SET-19).
CREATE OR REPLACE FUNCTION admin_restore_settings_to_date(p_at timestamptz, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; restored int := 0; skipped text[] := ARRAY[]::text[];
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_at IS NULL OR p_at > clock_timestamp() THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/at', 'invalid', 'a past date is required.')));
  END IF;
  FOR r IN
    SELECT DISTINCT ON (a.entity_id) a.entity_id AS key,
      CASE WHEN a.after ? 'value' THEN a.after -> 'value' ELSE a.after END AS value
    FROM public.audit_log a
    JOIN public.settings_registry reg ON reg.key = a.entity_id AND NOT reg.sensitive
    WHERE a.entity_type = 'setting' AND a.at <= p_at AND a.after IS NOT NULL
      AND coalesce(a.after ->> 'scope', 'global') = 'global'
    ORDER BY a.entity_id, a.id DESC
  LOOP
    BEGIN
      PERFORM public.admin_save_setting(r.key, 'global', NULL, NULL, NULL, r.value, p_reason, NULL);
      restored := restored + 1;
    EXCEPTION WHEN OTHERS THEN
      skipped := skipped || r.key;
    END;
  END LOOP;
  RETURN jsonb_build_object('restored', restored, 'skipped', skipped, 'at', p_at);
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['settings_schema_check(text,jsonb)','settings_restore_preview(text)',
    'admin_restore_setting_default(text,text)','admin_restore_settings_to_date(timestamptz,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','pmis_definer','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_registry_schema_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999600),
        'Settings registry schema, owner-door refusal, full registration (migration 999600).');

-- notify_admins.cooldown_minutes is written through the general door from
-- Settings > Alerts > Policy; me_notify_admins is its consumer, not a
-- settings write door, so the owner-door refusal must not lock it.
UPDATE public.settings_registry SET owner_door = 'admin_save_setting'
WHERE key = 'notify_admins.cooldown_minutes';
