-- 9640_settings_engine (contract 0.15.9640): the settings engine over the central registry (9639).
-- Mirror: db/sql/9640_settings_engine.sql (kept byte-identical).
--
-- One declaration per key: settings_registry gains the full declaration every key is declared with exactly once —
-- scopes (the layers the key may be set at), validation (the value rule), editor (control, Settings section, label
-- keys, order), audit_policy (reason / step-up / confirmation), consumers (where the key is used: dashboard, PMO,
-- Report Center, mobile, Connect, web — with the screen to open), sensitive. Defaults stay default_value (9639);
-- kind stays the type. A per-key change contributes its registry row (schema) and its screen only.
--
-- One read door: settings_resolve (9152, replaced in place) is the only resolver — user, device, project, global,
-- system, then the registry default (scope 'default'), so a registered key always resolves and no read site needs
-- its own fallback default.
-- One write door: admin_save_setting / admin_delete_setting write every layer, the global layer (the settings
-- table) included, validating against the registry declaration (registered key, allowed scope, value rule),
-- requiring a reason, honouring If-Match on the target row version, and writing one audit row. The scoped doors
-- of 9152 become wrappers over this door, so there is one write path with one semantics.
-- Generated views: settings_where_used_json() and settings_defaults_json() are generated from the registry —
-- where-used and shipped-default/changed state are never maintained as a second catalogue in code.
-- Search: settings_registry_search(q) matches key, group, description, editor labels and consumers (en/ar).
-- No permission, role or grant change beyond the new functions; RLS on settings_registry is unchanged (9639).

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.settings_registry
  ADD COLUMN IF NOT EXISTS scopes text[] NOT NULL DEFAULT ARRAY['system','global'],
  ADD COLUMN IF NOT EXISTS validation jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS editor jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS audit_policy jsonb NOT NULL DEFAULT '{"reason_required":true,"step_up":false,"confirm":false}'::jsonb,
  ADD COLUMN IF NOT EXISTS consumers jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS sensitive boolean NOT NULL DEFAULT false;

ALTER TABLE public.settings_registry DROP CONSTRAINT IF EXISTS settings_registry_scopes_check;
ALTER TABLE public.settings_registry ADD CONSTRAINT settings_registry_scopes_check
  CHECK (scopes <@ ARRAY['system','global','project','user','device'] AND cardinality(scopes) >= 1);
ALTER TABLE public.settings_registry DROP CONSTRAINT IF EXISTS settings_registry_validation_check;
ALTER TABLE public.settings_registry ADD CONSTRAINT settings_registry_validation_check
  CHECK (jsonb_typeof(validation) = 'object' AND jsonb_typeof(editor) = 'object'
     AND jsonb_typeof(audit_policy) = 'object' AND jsonb_typeof(consumers) = 'array');

COMMENT ON COLUMN public.settings_registry.scopes IS '9640: layers this key may be set at (system, global, project, user, device).';
COMMENT ON COLUMN public.settings_registry.validation IS '9640: value rule {enum,min,max,pattern,max_length,required_keys} checked by settings_validate_value.';
COMMENT ON COLUMN public.settings_registry.editor IS '9640: editor declaration {control,section,label_en,label_ar,order}; section is the Settings tab/section.';
COMMENT ON COLUMN public.settings_registry.audit_policy IS '9640: {reason_required,step_up,confirm} enforced by the one write door and its API.';
COMMENT ON COLUMN public.settings_registry.consumers IS '9640: where-used [{surface,route,en,ar}] — dashboard, pmo, report, mobile, connect, web.';
COMMENT ON COLUMN public.settings_registry.sensitive IS '9640: value is masked in catalogue/defaults readers when true.';

-- Backfill the declaration for the seeded keys from the facts already declared (kind, screen, group): every key
-- gets an editor control for its kind, its section from its screen, and a web consumer for its screen. Keys whose
-- screen is unverified keep an empty section until their screen lands; nothing is guessed.
UPDATE public.settings_registry SET
  editor = jsonb_build_object(
    'control', CASE kind WHEN 'bool' THEN 'switch' WHEN 'int' THEN 'number' WHEN 'text' THEN 'text' ELSE 'json' END,
    'section', CASE WHEN screen LIKE '/settings/%' THEN substring(screen FROM 11) ELSE NULL END,
    'label_en', NULL, 'label_ar', NULL, 'order', 0),
  consumers = CASE WHEN screen IS NOT NULL AND screen <> 'no screen'
    THEN jsonb_build_array(jsonb_build_object('surface','web','route',screen,'en',description,'ar',NULL))
    ELSE '[]'::jsonb END
WHERE editor = '{}'::jsonb;


-- Precise section declaration: the verified key-to-section mapping lives in the registry editor declaration, so the
-- Changed dots and where-used are generated from here and no key-to-section catalogue is kept in code. Keys the
-- catalogue seed did not declare yet are declared here with their section; their owner door stays NULL (flagged by
-- the completeness check) until the owning door is verified, and nothing is guessed.
INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, consumers) VALUES
  ('access_request.texts', 'access_request', 'object', '{}'::jsonb, NULL, NULL, NULL, 'settings engine section declaration (9640)', now(), ARRAY['system','global'], '{}'::jsonb, jsonb_build_object('control','json','section','alerts/access-requests','label_en',NULL,'label_ar',NULL,'order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/alerts/access-requests','en',NULL,'ar',NULL))),
  ('dashboard.curve_source', 'dashboard', 'object', '{}'::jsonb, NULL, NULL, NULL, 'settings engine section declaration (9640)', now(), ARRAY['system','global'], '{}'::jsonb, jsonb_build_object('control','json','section','screens/dashboard','label_en',NULL,'label_ar',NULL,'order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/screens/dashboard','en',NULL,'ar',NULL))),
  ('dashboard.custom_widgets', 'dashboard', 'object', '{}'::jsonb, NULL, NULL, NULL, 'settings engine section declaration (9640)', now(), ARRAY['system','global'], '{}'::jsonb, jsonb_build_object('control','json','section','screens/dashboard','label_en',NULL,'label_ar',NULL,'order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/screens/dashboard','en',NULL,'ar',NULL))),
  ('dashboard.forecast_method', 'dashboard', 'object', '{}'::jsonb, NULL, NULL, NULL, 'settings engine section declaration (9640)', now(), ARRAY['system','global'], '{}'::jsonb, jsonb_build_object('control','json','section','screens/dashboard','label_en',NULL,'label_ar',NULL,'order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/screens/dashboard','en',NULL,'ar',NULL))),
  ('dashboard.forecast_window_weeks', 'dashboard', 'object', '{}'::jsonb, NULL, NULL, NULL, 'settings engine section declaration (9640)', now(), ARRAY['system','global'], '{}'::jsonb, jsonb_build_object('control','json','section','screens/dashboard','label_en',NULL,'label_ar',NULL,'order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/screens/dashboard','en',NULL,'ar',NULL))),
  ('dashboard.snapshot_weekday', 'dashboard', 'object', '{}'::jsonb, NULL, NULL, NULL, 'settings engine section declaration (9640)', now(), ARRAY['system','global'], '{}'::jsonb, jsonb_build_object('control','json','section','screens/dashboard','label_en',NULL,'label_ar',NULL,'order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/screens/dashboard','en',NULL,'ar',NULL))),
  ('dlp', 'dlp', 'object', '{}'::jsonb, NULL, NULL, NULL, 'settings engine section declaration (9640)', now(), ARRAY['system','global'], '{}'::jsonb, jsonb_build_object('control','json','section','security/dlp','label_en',NULL,'label_ar',NULL,'order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/security/dlp','en',NULL,'ar',NULL))),
  ('documents.ocr_enabled', 'documents', 'object', '{}'::jsonb, NULL, NULL, NULL, 'settings engine section declaration (9640)', now(), ARRAY['system','global'], '{}'::jsonb, jsonb_build_object('control','json','section','documents/search','label_en',NULL,'label_ar',NULL,'order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/documents/search','en',NULL,'ar',NULL))),
  ('progress.partial_credit', 'progress', 'object', '{}'::jsonb, NULL, NULL, NULL, 'settings engine section declaration (9640)', now(), ARRAY['system','global'], '{}'::jsonb, jsonb_build_object('control','json','section','screens/dashboard','label_en',NULL,'label_ar',NULL,'order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/screens/dashboard','en',NULL,'ar',NULL))),
  ('scope_flags', 'scope_flags', 'object', '{}'::jsonb, NULL, NULL, NULL, 'settings engine section declaration (9640)', now(), ARRAY['system','global'], '{}'::jsonb, jsonb_build_object('control','json','section','sla/scope-flags','label_en',NULL,'label_ar',NULL,'order',0), jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/sla/scope-flags','en',NULL,'ar',NULL)))
ON CONFLICT (key) DO NOTHING;

-- Confirmation preferences (9641) declared once like every other key: personal dimensions, user layer over the
-- organisation default, enum-validated, edited on the Interface section.
INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, consumers) VALUES
  ('ui.show_confirmations', 'ui', 'text', '"on"'::jsonb, NULL, '/settings/ui-features', 'Confirmation dialogs shown (on) or skipped for bulk actions (off).', 'settings engine declaration (9640)', now(), ARRAY['global','user','device'], '{"enum":["on","off"]}'::jsonb, '{"control":"select","section":"screens/interface","label_en":"Confirmation dialogs","label_ar":"حوارات التأكيد","order":0}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/interface","en":"Bulk-action confirmation","ar":"تأكيد إجراءات المجموعة"}]'::jsonb),
  ('ui.confirm_countdown', 'ui', 'text', '"0"'::jsonb, NULL, '/settings/ui-features', 'Seconds a destructive confirmation waits before its button works (0 = no wait).', 'settings engine declaration (9640)', now(), ARRAY['global','user','device'], '{"enum":["0","3","5","8","10","15","30"]}'::jsonb, '{"control":"select","section":"screens/interface","label_en":"Confirmation countdown","label_ar":"العد التنازلي للتأكيد","order":1}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/interface","en":"Destructive confirmation delay","ar":"انتظار تأكيد الإجراءات المتلِفة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- settings_changed event switch (off by default): when enabled, the one write door emits
-- automation engine_event {source: settings, event: settings_changed} through automation_emit_event
-- (automation carrier) so an enabled automation flow can react. Key/scope/action only, never the value.
INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, consumers) VALUES
  ('automation.settings_changed', 'automation', 'object', '{"enabled":false,"include_scopes":["global","system"],"exclude_keys":[]}'::jsonb, 'admin_save_setting', '/settings/alerts/automations', 'Emit a settings_changed automation event on every settings write (off by default; key, scope and action only, never the value).', 'settings engine event declaration (9640)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"alerts/automations","label_en":"Settings changed event","label_ar":"حدث تغيير الإعدادات","order":0}'::jsonb, '[{"surface":"web","route":"/admin/settings/alerts/automations","en":"Automation rules","ar":"قواعد الأتمتة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

UPDATE public.settings_registry r SET
  editor = jsonb_set(coalesce(r.editor, '{}'::jsonb), '{section}', to_jsonb(m.section)),
  consumers = CASE WHEN coalesce(r.consumers, '[]'::jsonb) = '[]'::jsonb
    THEN jsonb_build_array(jsonb_build_object('surface','web','route','/admin/settings/' || m.section,'en',r.description,'ar',NULL))
    ELSE r.consumers END
FROM (VALUES
    ('access_request.texts', 'alerts/access-requests'),
    ('calendar.engine', 'sla/calendar'),
    ('calendar.tentative_reminder_days', 'sla/calendar'),
    ('capacity.plan', 'screens/capacity'),
    ('comments.threads', 'alerts/threads'),
    ('contractors.performance', 'registers/contractors'),
    ('daily_plan.settings', 'screens/daily-plan'),
    ('dashboard.curve_source', 'screens/dashboard'),
    ('dashboard.custom_widgets', 'screens/dashboard'),
    ('dashboard.finance_readers', 'screens/dashboard'),
    ('dashboard.flow', 'screens/dashboard'),
    ('dashboard.forecast_method', 'screens/dashboard'),
    ('dashboard.forecast_window_weeks', 'screens/dashboard'),
    ('dashboard.goals', 'screens/goals'),
    ('dashboard.health_bands', 'screens/dashboard'),
    ('dashboard.progress_rag', 'screens/dashboard'),
    ('dashboard.settings', 'screens/dashboard'),
    ('dashboard.snapshot_weekday', 'screens/dashboard'),
    ('dashboard.tab_activities', 'screens/dashboard'),
    ('dashboard.target_policy', 'screens/dashboard'),
    ('data_quality.report', 'data/quality'),
    ('dlp', 'security/dlp'),
    ('documents.ocr_enabled', 'documents/search'),
    ('expiry.radar', 'alerts/expiry'),
    ('export.unattended', 'data/export'),
    ('field.forms', 'screens/field-forms'),
    ('files.limits', 'data/file-limits'),
    ('finance.budgets', 'screens/finance-hub'),
    ('imports.duplicate_rows', 'data/imports'),
    ('imports.match', 'data/imports'),
    ('imports.merge', 'data/imports'),
    ('imports.upload_policy', 'data/imports'),
    ('integrations.bi_feed', 'data/bi'),
    ('integrations.outbound_enabled', 'alerts/outbound'),
    ('kanban.wip_limits', 'workflow/board'),
    ('mail.email_in', 'alerts/inbound'),
    ('mail.notification_kinds', 'alerts/mail'),
    ('mail.policy', 'alerts/mail'),
    ('media.gallery', 'documents/media'),
    ('media.geotag', 'documents/media'),
    ('nav.layout', 'screens/interface'),
    ('notifications.escalation', 'alerts/rules'),
    ('notifications.module', 'alerts/overview'),
    ('notifications.policy', 'alerts/policy'),
    ('ops.limits', 'workflow/advanced-ops'),
    ('pm.schedules', 'screens/pm-schedules'),
    ('progress.partial_credit', 'screens/dashboard'),
    ('recycle_bin.settings', 'registers/recycle'),
    ('registers.ready_notify', 'registers/ready'),
    ('scope_flags', 'sla/scope-flags'),
    ('security.api_tokens', 'security/tokens'),
    ('security.download_locks', 'security/locks'),
    ('security.guest_access', 'security/guests'),
    ('security.locks', 'security/locks'),
    ('security.passkeys', 'security/passkeys'),
    ('security.settings_roles', 'security/pages'),
    ('security.signin_block', 'security/signinblock'),
    ('security.support_access', 'security/support'),
    ('security.view_log', 'security/viewlog'),
    ('table.display', 'screens/tables'),
    ('tasks.idle_alert', 'workflow/idle'),
    ('templates.change_notice', 'data/imports'),
    ('ui.features', 'screens/interface'),
    ('ui.identity', 'identity'),
    ('ui.login_page', 'screens/login'),
    ('ui.product_name', 'identity'),
    ('ui.training_mode', 'data/training'),
    ('weather.config', 'screens/weather'),
    ('wiki.pages', 'documents/pages')
) AS m(key, section)
WHERE r.key = m.key;

CREATE INDEX IF NOT EXISTS settings_registry_consumers_idx ON public.settings_registry USING gin (consumers);
CREATE INDEX IF NOT EXISTS settings_registry_editor_idx ON public.settings_registry USING gin (editor);

-- The value rule of one registered key: kind first, then the declared validation. Returns NULL when valid, else
-- the field error item the doors raise.
CREATE OR REPLACE FUNCTION settings_validate_value(p_key text, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.settings_registry%ROWTYPE; v jsonb; t text;
BEGIN
  SELECT * INTO r FROM public.settings_registry WHERE key = p_key;
  IF NOT FOUND THEN
    RETURN public.reg_err_item('/key', 'unregistered', 'this key is not declared in the settings registry; register it before setting it.');
  END IF;
  IF p_value IS NULL THEN
    RETURN public.reg_err_item('/value', 'required', 'value is required; delete the row to clear it.');
  END IF;
  t := jsonb_typeof(p_value); v := r.validation;
  IF (r.kind = 'bool' AND t <> 'boolean') OR (r.kind = 'int' AND (t <> 'number' OR p_value::text ~ '\.'))
     OR (r.kind = 'text' AND t <> 'string') OR (r.kind IN ('array','int_list') AND t <> 'array')
     OR (r.kind = 'object' AND t <> 'object') THEN
    RETURN public.reg_err_item('/value', 'invalid_type', 'value must be of kind ' || r.kind || ' as declared in the registry.');
  END IF;
  IF r.kind = 'int_list' AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_value) e WHERE jsonb_typeof(e) <> 'number') THEN
    RETURN public.reg_err_item('/value', 'invalid_type', 'every item must be a number.');
  END IF;
  IF v ? 'enum' AND NOT (v -> 'enum' @> jsonb_build_array(p_value)) THEN
    RETURN public.reg_err_item('/value', 'invalid', 'value is not one of the declared choices.');
  END IF;
  IF v ? 'min' AND t = 'number' AND (p_value #>> '{}')::numeric < (v ->> 'min')::numeric THEN
    RETURN public.reg_err_item('/value', 'invalid', 'value is below the declared minimum.');
  END IF;
  IF v ? 'max' AND t = 'number' AND (p_value #>> '{}')::numeric > (v ->> 'max')::numeric THEN
    RETURN public.reg_err_item('/value', 'invalid', 'value is above the declared maximum.');
  END IF;
  IF v ? 'max_length' AND t = 'string' AND length(p_value #>> '{}') > (v ->> 'max_length')::int THEN
    RETURN public.reg_err_item('/value', 'invalid', 'value is longer than the declared maximum length.');
  END IF;
  IF v ? 'pattern' AND t = 'string' AND (p_value #>> '{}') !~ (v ->> 'pattern') THEN
    RETURN public.reg_err_item('/value', 'invalid', 'value does not match the declared pattern.');
  END IF;
  IF v ? 'required_keys' AND t = 'object' AND EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(v -> 'required_keys') k WHERE NOT (p_value ? k)) THEN
    RETURN public.reg_err_item('/value', 'required', 'value is missing a declared required field.');
  END IF;
  RETURN NULL;
END $$;

-- The one read door (9152 replaced in place): user, device, project, global, system, registry default.
CREATE OR REPLACE FUNCTION settings_resolve(p_key text, p_project text DEFAULT NULL, p_user uuid DEFAULT NULL, p_device text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb; reg public.settings_registry%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings lists: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO reg FROM public.settings_registry WHERE key = p_key;
  IF p_user IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'user' AND scope_user = p_user;
    IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'user', 'registered', reg.key IS NOT NULL); END IF;
  END IF;
  IF p_device IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'device' AND scope_device = p_device;
    IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'device', 'registered', reg.key IS NOT NULL); END IF;
  END IF;
  IF p_project IS NOT NULL THEN
    SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'project' AND scope_project = p_project;
    IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'project', 'registered', reg.key IS NOT NULL); END IF;
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = p_key;
  IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'global', 'registered', reg.key IS NOT NULL); END IF;
  SELECT value INTO v FROM public.settings_scoped WHERE key = p_key AND scope = 'system';
  IF v IS NOT NULL THEN RETURN jsonb_build_object('found', true, 'value', v, 'scope', 'system', 'registered', reg.key IS NOT NULL); END IF;
  IF reg.key IS NOT NULL THEN
    RETURN jsonb_build_object('found', true, 'value', reg.default_value, 'scope', 'default', 'registered', true);
  END IF;
  RETURN jsonb_build_object('found', false, 'value', NULL, 'scope', NULL, 'registered', false);
END $$;

-- Shared owner-shape check of the write door (the 9152 rules, once).
CREATE OR REPLACE FUNCTION settings_scope_owner_check(p_scope text, p_project text, p_user uuid, p_device text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_scope NOT IN ('system', 'global', 'project', 'user', 'device') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'scope is system, global, project, user or device.')));
  END IF;
  IF (p_scope IN ('system','global') AND (p_project IS NOT NULL OR p_user IS NOT NULL OR p_device IS NOT NULL))
     OR (p_scope = 'project' AND (p_user IS NOT NULL OR p_device IS NOT NULL))
     OR (p_scope = 'user' AND (p_project IS NOT NULL OR p_device IS NOT NULL))
     OR (p_scope = 'device' AND (p_project IS NOT NULL OR p_user IS NOT NULL)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'a scope takes only its own owner: system and global none, project a project, user a user, device a device.')));
  END IF;
  IF p_scope = 'project' AND (p_project IS NULL OR btrim(p_project) = '' OR length(btrim(p_project)) > 32 OR btrim(p_project) !~ '^[A-Za-z0-9][A-Za-z0-9 _-]*$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/project', 'invalid', 'project is a project code, 2 to 32 characters.')));
  END IF;
  IF p_scope = 'user' AND (p_user IS NULL OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/user', 'not_found', 'no user with this id.')));
  END IF;
  IF p_scope = 'device' AND (p_device IS NULL OR btrim(p_device) = '' OR length(btrim(p_device)) > 128) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/device', 'invalid', 'device is a device id, 128 characters at most.')));
  END IF;
END $$;

-- settings_changed: the settings engine is an automation event source. Off by default
-- (automation.settings_changed.enabled); a failing or absent automation carrier never fails the
-- settings write, and the subject carries key/scope/action only (never a value, sensitive or not).
CREATE OR REPLACE FUNCTION settings_changed_emit(p_key text, p_scope text, p_action text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb; subj jsonb; dedupe text; result jsonb;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'automation.settings_changed';
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'off');
  END IF;
  IF cfg ? 'include_scopes' AND jsonb_typeof(cfg -> 'include_scopes') = 'array'
     AND NOT (cfg -> 'include_scopes' @> to_jsonb(p_scope)) THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'scope_not_included');
  END IF;
  IF cfg ? 'exclude_keys' AND jsonb_typeof(cfg -> 'exclude_keys') = 'array'
     AND (cfg -> 'exclude_keys' @> to_jsonb(p_key)) THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'key_excluded');
  END IF;
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NULL THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'automation_not_installed');
  END IF;
  dedupe := 'settings_changed:' || p_key || ':' || p_scope || ':' || p_action || ':'
    || floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint::text;
  subj := jsonb_build_object('key', p_key, 'scope', p_scope, 'action', p_action, 'occurrence_key', dedupe);
  BEGIN
    EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
      INTO result USING 'settings', 'settings_changed', subj, dedupe;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('status', 'error', 'detail', left(SQLERRM, 200));
  END;
  RETURN coalesce(result, jsonb_build_object('status', 'emitted'));
END $$;

-- The one write door: every layer, global included. Registered key, allowed scope, declared value rule, reason,
-- If-Match (epoch seconds of the target row; 0 when no row), one audit row `setting_update`.
CREATE OR REPLACE FUNCTION admin_save_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); reg public.settings_registry%ROWTYPE;
        err jsonb; before jsonb; cur_version int; proj text := nullif(btrim(coalesce(p_project, '')), '');
        dev text := nullif(btrim(coalesce(p_device, '')), '');
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.settings_scope_owner_check(p_scope, p_project, p_user, p_device);
  SELECT * INTO reg FROM public.settings_registry WHERE key = key_;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'unregistered', 'this key is not declared in the settings registry; register it before setting it.')));
  END IF;
  IF NOT (p_scope = ANY (reg.scopes)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'this key may not be set at the ' || p_scope || ' layer; its declared scopes are ' || array_to_string(reg.scopes, ', ') || '.')));
  END IF;
  err := public.settings_validate_value(key_, p_value);
  IF err IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', err));
  END IF;
  IF p_scope = 'global' THEN
    SELECT jsonb_build_object('value', value), coalesce(floor(extract(epoch FROM updated_at))::int, 0)
      INTO before, cur_version FROM public.settings WHERE key = key_;
  ELSE
    SELECT jsonb_build_object('value', value), coalesce(floor(extract(epoch FROM updated_at))::int, 0)
      INTO before, cur_version FROM public.settings_scoped
     WHERE key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
       AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  END IF;
  IF p_version IS NOT NULL AND p_version <> coalesce(cur_version, 0) THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_scope = 'global' THEN
    INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES (key_, p_value, reg.description, public.app_actor(), clock_timestamp())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  ELSE
    INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, scope_device, value, updated_by)
    VALUES (key_, p_scope, proj, p_user, dev, p_value, public.app_actor()) ON CONFLICT DO NOTHING;
    UPDATE public.settings_scoped SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()
     WHERE key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
       AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  END IF;
  PERFORM public.log_audit_write('setting_update', 'setting', key_, before,
    jsonb_build_object('key', key_, 'scope', p_scope, 'value', CASE WHEN reg.sensitive THEN '"[masked]"'::jsonb ELSE p_value END),
    btrim(p_reason));
  PERFORM public.settings_changed_emit(key_, p_scope, 'update');
  RETURN jsonb_build_object('key', key_, 'scope', p_scope, 'value', p_value,
    'requires_step_up', coalesce((reg.audit_policy ->> 'step_up')::boolean, false),
    'version', floor(extract(epoch FROM clock_timestamp()))::int);
END $$;

-- The one delete door: clearing a layer falls back to the next layer, then the registry default.
CREATE OR REPLACE FUNCTION admin_delete_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); before jsonb; deleted_ boolean := false;
        proj text := nullif(btrim(coalesce(p_project, '')), ''); dev text := nullif(btrim(coalesce(p_device, '')), '');
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.settings_scope_owner_check(p_scope, p_project, p_user, p_device);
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
  RETURN jsonb_build_object('key', key_, 'scope', p_scope, 'deleted', deleted_);
END $$;

-- The 9152 scoped doors keep their contract (the global layer is refused here; it is written through
-- admin_save_setting) and delegate registered keys to the one write door, so declared scopes and
-- validation apply. A key not yet declared in the registry keeps the 9152 behaviour (admin, reason,
-- audit) so existing scoped keys never break before they are registered; the completeness check flags
-- them until they are.
CREATE OR REPLACE FUNCTION admin_save_scoped_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); before jsonb;
        proj text := nullif(btrim(coalesce(p_project, '')), ''); dev text := nullif(btrim(coalesce(p_device, '')), '');
BEGIN
  IF p_scope = 'global' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'the global layer is written through the settings engine door, not the scoped door.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.settings_registry WHERE key = key_) THEN
    RETURN public.admin_save_setting(p_key, p_scope, p_project, p_user, p_device, p_value, p_reason, NULL);
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.settings_scope_owner_check(p_scope, p_project, p_user, p_device);
  IF key_ !~ '^[a-z][a-z0-9._-]{0,127}$' OR p_value IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'key is lowercase letters, digits, . - and _, 128 characters at most, and a value is required.')));
  END IF;
  SELECT jsonb_build_object('value', value) INTO before FROM public.settings_scoped
   WHERE key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
     AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, scope_device, value, updated_by)
  VALUES (key_, p_scope, proj, p_user, dev, p_value, public.app_actor()) ON CONFLICT DO NOTHING;
  UPDATE public.settings_scoped SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
     AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  PERFORM public.log_audit_write('setting_update', 'setting', key_, before,
    jsonb_build_object('key', key_, 'scope', p_scope, 'value', p_value), btrim(p_reason));
  PERFORM public.settings_changed_emit(key_, p_scope, 'update');
  RETURN jsonb_build_object('key', key_, 'scope', p_scope, 'value', p_value, 'registered', false);
END $$;
CREATE OR REPLACE FUNCTION admin_delete_scoped_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN RETURN public.admin_delete_setting(p_key, p_scope, p_project, p_user, p_device, p_reason); END $$;

-- Generated where-used: one entry per declared consumer, from the registry only.
CREATE OR REPLACE FUNCTION settings_where_used_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'key', r.key, 'group', r.group_name, 'section', r.editor ->> 'section', 'screen', r.screen,
      'consumers', r.consumers) ORDER BY r.group_name, r.key)
    FROM public.settings_registry r), '[]'::jsonb),
    'total', (SELECT count(*)::int FROM public.settings_registry));
END $$;

-- Generated shipped-defaults/changed state (the Changed dots reader): one row per declared key and per audit key.
-- Shipped is the value before the earliest audit row that carries a before (source audit), else the creation value
-- (source seed), else the default declared once in the registry (source registry); current is the value after the
-- latest audit row, else the global value in force, else shipped. Section, screen and group come from the registry
-- declaration only, so the dots need no key-to-section catalogue in code; a key with no declared section gets no
-- dot, never a wrong one. Sensitive values are masked. Limits are returned, not guessed by the reader.
CREATE OR REPLACE FUNCTION settings_defaults_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings defaults: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'key', k.key, 'group', r.group_name, 'section', r.editor ->> 'section', 'screen', r.screen,
        -- Some doors audit only the sections map of a {sections, version} value (ui.features): normalize
        -- both sides to the sections shape, version aside, so saving back to the shipped sections clears the dot.
        'shipped', CASE WHEN coalesce(r.sensitive, false) THEN NULL
                        WHEN k.cur_v ? 'sections' AND NOT (k.ship_v ? 'sections') THEN jsonb_build_object('sections', k.ship_v)
                        WHEN k.cur_v ? 'sections' THEN k.ship_v - 'version' ELSE k.ship_v END,
        'current', CASE WHEN coalesce(r.sensitive, false) THEN NULL
                        WHEN k.cur_v ? 'sections' THEN k.cur_v - 'version' ELSE k.cur_v END,
        'changed', (CASE WHEN k.cur_v ? 'sections' AND NOT (k.ship_v ? 'sections') THEN jsonb_build_object('sections', k.ship_v)
                         WHEN k.cur_v ? 'sections' THEN k.ship_v - 'version' ELSE k.ship_v END)
                   IS DISTINCT FROM (CASE WHEN k.cur_v ? 'sections' THEN k.cur_v - 'version' ELSE k.cur_v END),
        'source', k.source,
        'changed_at', k.changed_at, 'changed_by', k.changed_by, 'changes', k.changes
      ) ORDER BY k.key)
      FROM (
        SELECT e.key,
          CASE WHEN eb.before IS NOT NULL THEN eb.before WHEN ea.engine THEN r.default_value
               WHEN ea.after IS NOT NULL THEN ea.after ELSE r.default_value END AS ship_v,
          CASE WHEN s.value IS NOT NULL THEN s.value WHEN lat.after IS NOT NULL THEN lat.after
               WHEN eb.before IS NOT NULL THEN eb.before WHEN ea.after IS NOT NULL THEN ea.after ELSE r.default_value END AS cur_v,
          CASE WHEN eb.before IS NOT NULL THEN 'audit' WHEN ea.engine THEN 'registry'
               WHEN ea.after IS NOT NULL THEN 'seed' ELSE 'registry' END AS source,
          lat.at AS changed_at, lat.changed_by AS changed_by, coalesce(cnt.n, 0) AS changes
        FROM (SELECT key FROM public.settings_registry
              UNION SELECT entity_id FROM public.audit_log WHERE entity_type = 'setting') e
        LEFT JOIN public.settings_registry r ON r.key = e.key
        LEFT JOIN public.settings s ON s.key = e.key
        LEFT JOIN LATERAL (SELECT CASE WHEN a.after ? 'scope' AND a.after ->> 'key' = e.key THEN a.after -> 'value'
                                        WHEN a.after ? 'value' THEN a.after -> 'value' ELSE a.after END AS after,
                                  (a.after ? 'scope' AND a.after ->> 'key' = e.key) AS engine
                           FROM public.audit_log a
           WHERE a.entity_type = 'setting' AND a.entity_id = e.key ORDER BY a.id ASC LIMIT 1) ea ON true
        LEFT JOIN LATERAL (SELECT CASE WHEN a.before ? 'value' THEN a.before -> 'value' ELSE a.before END AS before FROM public.audit_log a
           WHERE a.entity_type = 'setting' AND a.entity_id = e.key AND a.before IS NOT NULL ORDER BY a.id ASC LIMIT 1) eb ON true
        LEFT JOIN LATERAL (SELECT CASE WHEN a.after ? 'scope' AND a.after ->> 'key' = e.key THEN a.after -> 'value'
                                        WHEN a.after ? 'value' THEN a.after -> 'value' ELSE a.after END AS after, a.at, u.display_name AS changed_by FROM public.audit_log a
            LEFT JOIN public.users u ON u.id = a.actor_id
           WHERE a.entity_type = 'setting' AND a.entity_id = e.key ORDER BY a.id DESC LIMIT 1) lat ON true
        LEFT JOIN LATERAL (SELECT count(*)::int AS n FROM public.audit_log a
           WHERE a.entity_type = 'setting' AND a.entity_id = e.key) cnt ON true
      ) k
      LEFT JOIN public.settings_registry r ON r.key = k.key), '[]'::jsonb),
    'limits', jsonb_build_object(
      'retention_note', 'Retention may delete the earliest audit rows; then shipped is the oldest kept before, not the true shipped value.',
      'never_saved_invisible', 'A setting that was never saved and is not declared in the registry does not appear here; a declared key appears with its registry default.',
      'creation_rows_excluded', 'A creation row with no before is excluded from the shipped basis; the declared registry default is the fallback basis.',
      'scoped_and_personal', 'Scoped settings and personal-appearance settings get no Changed dot; the section comes from the registry editor declaration.'));
END $$;

-- Registry search over key, group, description, editor labels and consumers (en/ar), for settings search on
-- web, mobile and Connect alike.
CREATE OR REPLACE FUNCTION settings_registry_search(p_q text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE q text := '%' || replace(replace(replace(btrim(coalesce(p_q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('key', r.key, 'group', r.group_name, 'kind', r.kind,
      'section', r.editor ->> 'section', 'screen', r.screen, 'description', r.description,
      'consumers', r.consumers) ORDER BY r.group_name, r.key)
    FROM public.settings_registry r
    WHERE btrim(coalesce(p_q, '')) = '' OR r.key ILIKE q OR r.group_name ILIKE q
       OR coalesce(r.description, '') ILIKE q OR coalesce(r.editor ->> 'label_en', '') ILIKE q
       OR coalesce(r.editor ->> 'label_ar', '') ILIKE q OR r.consumers::text ILIKE q), '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'settings_validate_value(text,jsonb)', 'settings_resolve(text,text,uuid,text)',
    'settings_scope_owner_check(text,text,uuid,text)',
    'admin_save_setting(text,text,text,uuid,text,jsonb,text,integer)',
    'admin_delete_setting(text,text,text,uuid,text,text)',
    'admin_save_scoped_setting(text,text,text,uuid,text,jsonb,text)',
    'admin_delete_scoped_setting(text,text,text,uuid,text,text)',
    'settings_where_used_json()', 'settings_defaults_json()', 'settings_registry_search(text)',
    'settings_changed_emit(text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- The delete door clears a layer: the definer needs DELETE on both value tables (app_grants narrows the app roles).
GRANT DELETE ON public.settings, public.settings_scoped TO pmis_definer;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_engine_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9640, 'registry', 'settings_registry'),
        'The settings engine over the central registry (migration 9640, contract 0.15.9640).');
