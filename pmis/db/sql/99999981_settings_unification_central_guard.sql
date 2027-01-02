-- 99999981_settings_unification_central_guard (items 336+345, ratchet-only remainder executed):
-- Mirror: db/sql/99999981_settings_unification_central_guard.sql (kept byte-identical).
--
-- 1. Central settings guard (was 375 per-key triggers: 125 keys x INSERT/UPDATE/DELETE,
--    measured on main 7391012dc86d, first installed by 0072:382): settings_registry gains
--    `guarded`; the 128 guarded keys are declared there once, the per-key triggers are
--    dropped, and ONE trigger on settings reads the guard and the declared validation
--    rule from the registry. A key becomes guarded by declaring it, never by adding
--    another trigger.
-- 2. Settings tables unified into the registry path (was 18 *settings* tables): the five
--    persisted domain pairs (ai48/plc15/plc22/plc28/perf57 _settings + _settings_history,
--    10 tables) are migrated into settings_scoped (domain column) and the one
--    settings_history, their resolve/save/rollback doors are rewritten over the unified
--    store with identical permissions, scopes, versions, audit and error text, and the
--    10 tables are dropped after the data move. The remaining secret-bearing tables
--    (automation_suite_settings, ext_integration_settings,
--    notification_transport_settings) and the per-committee steering pair keep their
--    sealed/per-committee storage -- secret_enc never enters a registry-readable value
--    -- and are declared in the registry with owner door and screen below.
-- 3. Labels: every registry key gets editor label_en/label_ar (backfill + a registry
--    trigger for future registrations), so no key renders as a bare key.
-- 4. Engine coverage doors: settings_engine_keys_json() and
--    settings_engine_coverage_json() feed GET /settings/engine/keys and
--    GET /settings/engine/coverage (Settings > Registry screen).
-- No permission, role or grant change beyond the new functions and settings_history
-- (FORCE RLS, definer-only, like the tables it replaces).

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------
-- 1. Registry declaration: guarded + labels
-- ---------------------------------------------------------------------------
ALTER TABLE public.settings_registry
  ADD COLUMN IF NOT EXISTS guarded boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.settings_registry.guarded IS
  '9999996: true when the key changes only through its audited door; enforced by the one central trigger on settings, never by a per-key trigger.';

-- Label generator: one place derives a missing label from the key, in both
-- languages, so a registration without labels still renders a name.
CREATE OR REPLACE FUNCTION public.settings_key_label(p_key text, p_locale text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN p_locale = 'ar' THEN
    (CASE split_part(p_key, '.', 1)
      WHEN 'ai' THEN 'الذكاء الاصطناعي' WHEN 'ask' THEN 'اسأل' WHEN 'automation' THEN 'الأتمتة'
      WHEN 'calendar' THEN 'التقويم' WHEN 'capacity' THEN 'السعة' WHEN 'channels' THEN 'القنوات'
      WHEN 'client' THEN 'العميل' WHEN 'comments' THEN 'التعليقات' WHEN 'connect' THEN 'التواصل'
      WHEN 'contractors' THEN 'المقاولون' WHEN 'dashboard' THEN 'لوحة المعلومات'
      WHEN 'data_quality' THEN 'جودة البيانات' WHEN 'data_reset' THEN 'تصفير البيانات'
      WHEN 'documents' THEN 'المستندات' WHEN 'engines' THEN 'المحركات' WHEN 'export' THEN 'التصدير'
      WHEN 'field' THEN 'الحقول' WHEN 'finance' THEN 'المالية' WHEN 'goals' THEN 'الأهداف'
      WHEN 'imports' THEN 'الاستيراد' WHEN 'integrations' THEN 'التكاملات'
      WHEN 'invitations' THEN 'الدعوات' WHEN 'kanban' THEN 'كانبان' WHEN 'knowledge_base' THEN 'قاعدة المعرفة'
      WHEN 'library' THEN 'المكتبة' WHEN 'mail' THEN 'البريد' WHEN 'media' THEN 'الوسائط'
      WHEN 'meetings' THEN 'الاجتماعات' WHEN 'messaging' THEN 'الرسائل' WHEN 'nav' THEN 'التنقل'
      WHEN 'notifications' THEN 'الإشعارات' WHEN 'ops' THEN 'التشغيل' WHEN 'pmo' THEN 'مكتب إدارة المشاريع'
      WHEN 'privacy' THEN 'الخصوصية' WHEN 'qr' THEN 'رمز QR' WHEN 'rag' THEN 'مؤشرات الحالة'
      WHEN 'recycle_bin' THEN 'سلة المحذوفات' WHEN 'registers' THEN 'السجلات' WHEN 'reports' THEN 'التقارير'
      WHEN 'security' THEN 'الأمن' WHEN 'settings' THEN 'الإعدادات' WHEN 'state_kinds' THEN 'أنواع الحالات'
      WHEN 'system' THEN 'النظام' WHEN 'table' THEN 'الجداول' WHEN 'tasks' THEN 'المهام'
      WHEN 'templates' THEN 'القوالب' WHEN 'ui' THEN 'الواجهة' WHEN 'warehouse' THEN 'المستودع'
      WHEN 'wiki' THEN 'الويكي' WHEN 'workflow' THEN 'سير العمل'
      ELSE 'إعدادات' END) || ': ' || replace(replace(p_key, '.', ' '), '_', ' ')
  ELSE initcap(replace(replace(p_key, '.', ' '), '_', ' ')) END
$$;

-- Future registrations get labels at write time; an explicit label always wins.
CREATE OR REPLACE FUNCTION public.settings_registry_labels() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.editor := coalesce(NEW.editor, '{}'::jsonb)
    || jsonb_build_object(
         'label_en', coalesce(nullif(NEW.editor ->> 'label_en', ''), public.settings_key_label(NEW.key, 'en')),
         'label_ar', coalesce(nullif(NEW.editor ->> 'label_ar', ''), public.settings_key_label(NEW.key, 'ar')));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_settings_registry_labels ON public.settings_registry;
CREATE TRIGGER b_settings_registry_labels BEFORE INSERT OR UPDATE ON public.settings_registry
  FOR EACH ROW EXECUTE FUNCTION public.settings_registry_labels();

-- Declare the guarded keys once in the registry (insert the undeclared, mark the rest).
INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, guarded)
SELECT k, split_part(k, '.', 1), 'object', '{}'::jsonb, 'settings_guarded_keys',
       CASE WHEN k LIKE 'knowledge_base.%' THEN '/settings/knowledge-base' ELSE '/settings/registry' END,
       'Guarded setting: changes only through its audited door (central guard, 9999996).',
       'central settings guard (9999996)', now(), true
FROM unnest(ARRAY[
    'advanced_ops',
    'ai.config',
    'ai.reader',
    'ai.semantic',
    'ai.visual',
    'ask.features',
    'calendar.engine',
    'calendar.official_confirmed',
    'capacity.plan',
    'channels.features',
    'client.branding',
    'client.commercial_checklist',
    'client.migration_import',
    'client.trial',
    'comments.threads',
    'connect.features.advanced',
    'connect.features.ask',
    'connect.features.channel_threads',
    'connect.features.drafts',
    'connect.features.external_channels',
    'connect.features.link_previews',
    'connect.features.pins',
    'connect.features.presence',
    'connect.features.search',
    'connect.policies',
    'contractors.performance',
    'contractors_portal',
    'daily_plan.settings',
    'dashboard.finance_readers',
    'dashboard.target_policy',
    'data_quality.anomaly',
    'data_quality.report',
    'data_quality.trends',
    'data_reset.settings',
    'document_engine',
    'documents.marks',
    'engines',
    'export.unattended',
    'field.forms',
    'finance.budgets',
    'goals.visibility',
    'imports.async_rows',
    'imports.duplicate_rows',
    'imports.excel_security',
    'imports.master_order_status_derived',
    'imports.match',
    'imports.merge',
    'imports.upload_policy',
    'integrations.bi_feed',
    'integrations.bi_odata',
    'invitations.allowed_domains',
    'kanban.wip_limits',
    'knowledge_base.governance',
    'knowledge_base.settings',
    'library.archive',
    'mail.email_in',
    'mail.module',
    'mail.notification_kinds',
    'master_export.schedules',
    'media.gallery',
    'media.geotag',
    'meetings.features',
    'messaging.features',
    'messaging.reactions',
    'nav.layout',
    'notifications.intelligence',
    'notifications.module',
    'notifications.pmi_communications',
    'notifications.policy',
    'notify_admins.cooldown_minutes',
    'ops.limits',
    'pmo.allocation',
    'pmo.business_case',
    'pmo.cross_filter_boards',
    'pmo.dashboard_defaults',
    'pmo.dashboard_templates',
    'pmo.finance',
    'pmo.hub_dashboard',
    'pmo.maturity',
    'pmo.metrics_dictionary',
    'pmo.pmi_uncertainty',
    'pmo.report_schedules',
    'pmo.reports',
    'pmo.reprioritization',
    'pmo.settings_digest',
    'pmo.workforce_planning',
    'pmo_exports',
    'privacy.masked_fields',
    'qr.labels',
    'rag.thresholds',
    'recycle_bin.settings',
    'registers.ready_notify',
    'registers.structure_change',
    'reports.advanced',
    'reports.board_pack',
    'reports.calendar_subscriptions',
    'reports.custom',
    'reports.designer',
    'reports.governance',
    'reports.pmi',
    'reports.source_index',
    'require_mfa',
    'security.api_tokens',
    'security.download_locks',
    'security.external_gateway',
    'security.guest_access',
    'security.locks',
    'security.m365_sso',
    'security.new_device_code',
    'security.passkeys',
    'security.settings_roles',
    'security.signin_block',
    'security.support_access',
    'security.view_log',
    'settings.system',
    'state_kinds.colours',
    'system.footer',
    'table.display',
    'tasks.idle_alert',
    'templates.change_notice',
    'ui.features',
    'ui.identity',
    'ui.login_page',
    'ui.product_name',
    'ui.training_mode',
    'warehouse.lots',
    'wiki.pages',
    'workflow.structural_freeze'
  ]) AS k
ON CONFLICT (key) DO UPDATE SET guarded = true;

-- Backfill labels for every key that has none (the 207-key remainder and beyond).
UPDATE public.settings_registry
SET editor = coalesce(editor, '{}'::jsonb)
  || jsonb_build_object(
       'label_en', coalesce(nullif(editor ->> 'label_en', ''), public.settings_key_label(key, 'en')),
       'label_ar', coalesce(nullif(editor ->> 'label_ar', ''), public.settings_key_label(key, 'ar')))
WHERE nullif(editor ->> 'label_en', '') IS NULL OR nullif(editor ->> 'label_ar', '') IS NULL;

-- ---------------------------------------------------------------------------
-- 2. One central guard trigger, reading guard + validation from the registry
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.settings_guarded_keys() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k text;
  reg public.settings_registry%ROWTYPE;
  err jsonb;
BEGIN
  FOREACH k IN ARRAY ARRAY[coalesce(NEW.key, OLD.key), coalesce(OLD.key, NEW.key)] LOOP
    SELECT * INTO reg FROM public.settings_registry WHERE key = k;
    IF FOUND AND reg.guarded AND NOT public.app_in_admin_path() AND NOT public.app_is_seeding() AND session_user NOT IN ('postgres', 'pmis_migrator', 'sham_migrator') THEN
      RAISE EXCEPTION 'permission denied: the setting % changes only through its audited function (central guard, 9999996)', k
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END LOOP;
  -- Declared validation rules are enforced at the table for direct writes, so
  -- a write outside the audited door cannot store a value the registry
  -- forbids; the audited door validates with its own schema in admin path,
  -- and the migration/seeding role is exempt (fresh-install seeds predate
  -- declarations). SECURITY DEFINER: the registry read runs as the function
  -- owner, never as the application role (which has no registry access).
  IF TG_OP IN ('INSERT', 'UPDATE') AND NOT public.app_is_seeding() AND NOT public.app_in_admin_path() THEN
    SELECT * INTO reg FROM public.settings_registry WHERE key = NEW.key;
    IF FOUND AND coalesce(reg.validation, '{}'::jsonb) <> '{}'::jsonb THEN
      err := public.settings_validate_value(NEW.key, NEW.value);
      IF err IS NOT NULL THEN
        RAISE EXCEPTION 'setting % rejected by its registry validation rule: %', NEW.key, err ->> 'message'
          USING ERRCODE = 'raise_exception';
      END IF;
    END IF;
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;

-- Drop every per-key guard trigger (375 measured), then install the one trigger.
DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT tg.tgname
    FROM pg_trigger tg
    JOIN pg_class c ON c.oid = tg.tgrelid
    JOIN pg_proc p ON p.oid = tg.tgfoid
    WHERE c.relname = 'settings' AND p.proname = 'settings_guarded_keys' AND NOT tg.tgisinternal
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.settings', t.tgname);
  END LOOP;
END $$;
CREATE TRIGGER b_settings_central_guard BEFORE INSERT OR UPDATE OR DELETE ON public.settings
  FOR EACH ROW EXECUTE FUNCTION public.settings_guarded_keys();

-- ---------------------------------------------------------------------------
-- 3. Unified domain settings store: settings_scoped (domain) + settings_history
-- ---------------------------------------------------------------------------
ALTER TABLE public.settings_scoped
  ADD COLUMN IF NOT EXISTS domain text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS scope_id text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS reason text;
COMMENT ON COLUMN public.settings_scoped.domain IS
  '9999996: empty for registry keys; the persisted domain (ai48/plc15/plc22/plc28/perf57) for unified domain settings.';
ALTER TABLE public.settings_scoped DROP CONSTRAINT IF EXISTS settings_scoped_scope_check;
ALTER TABLE public.settings_scoped DROP CONSTRAINT IF EXISTS settings_scoped_check;
DO $$ BEGIN
  ALTER TABLE public.settings_scoped ADD CONSTRAINT settings_scoped_scope_check
    CHECK (scope IN ('system', 'global', 'tenant', 'project', 'role', 'user', 'device'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  -- Registry rows keep the 9152 owner shape; domain rows carry scope_id instead.
  ALTER TABLE public.settings_scoped ADD CONSTRAINT settings_scoped_owner_check CHECK (
    domain <> ''
    OR (scope = 'system' AND scope_project IS NULL AND scope_user IS NULL AND scope_device IS NULL)
    OR (scope = 'project' AND scope_project IS NOT NULL AND scope_user IS NULL AND scope_device IS NULL)
    OR (scope = 'user' AND scope_user IS NOT NULL AND scope_project IS NULL AND scope_device IS NULL)
    OR (scope = 'device' AND scope_device IS NOT NULL AND scope_project IS NULL AND scope_user IS NULL));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DROP INDEX IF EXISTS public.settings_scoped_system_idx;
DROP INDEX IF EXISTS public.settings_scoped_project_idx;
DROP INDEX IF EXISTS public.settings_scoped_user_idx;
DROP INDEX IF EXISTS public.settings_scoped_device_idx;
CREATE UNIQUE INDEX IF NOT EXISTS settings_scoped_domain_key_idx
  ON public.settings_scoped (domain, key, scope, scope_id,
     coalesce(scope_project, ''), coalesce(scope_user::text, ''), coalesce(scope_device, ''));
ALTER TABLE public.settings_scoped ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings_scoped FORCE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.settings_history (
  id bigserial PRIMARY KEY,
  domain text NOT NULL DEFAULT '',
  scope text NOT NULL,
  scope_id text NOT NULL DEFAULT '',
  key text NOT NULL,
  value jsonb NOT NULL,
  version integer NOT NULL,
  reason text,
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS settings_history_key_idx
  ON public.settings_history (domain, key, scope, scope_id, version DESC);
COMMENT ON TABLE public.settings_history IS
  '9999996: the one settings history (replaces the five per-domain *_settings_history tables).';
ALTER TABLE public.settings_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings_history FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS settings_history_definer_read ON public.settings_history;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'CREATE POLICY settings_history_definer_read ON public.settings_history FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)';
    EXECUTE 'GRANT SELECT, UPDATE ON public.settings_history TO pmis_reset_owner';
  ELSE
    EXECUTE 'CREATE POLICY settings_history_definer_read ON public.settings_history FOR SELECT TO pmis_definer USING (true)';
  END IF;
END $$;
DROP POLICY IF EXISTS rls_seed_write ON public.settings_history;
CREATE POLICY rls_seed_write ON public.settings_history FOR ALL
  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());
REVOKE ALL ON public.settings_history FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.settings_history FROM sham_app, pmis_app;
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.settings_history TO pmis_definer;
ALTER TABLE public.settings_history OWNER TO pmis_definer;

-- Migrate ai48: values and history into the unified store, then drop the pair.
DO $$ BEGIN
  IF to_regclass('public.ai48_settings') IS NOT NULL THEN
    INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, value, updated_by, updated_at, domain, scope_id, version, reason)
    SELECT s.key, s.scope, NULL, NULL,
           s.value, s.updated_by, s.updated_at, 'ai48', s.scope_id, s.version, s.reason
    FROM public.ai48_settings s
    ON CONFLICT (domain, key, scope, scope_id, coalesce(scope_project, ''), coalesce(scope_user::text, ''), coalesce(scope_device, ''))
    DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version, reason = EXCLUDED.reason,
                  updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
    INSERT INTO public.settings_history (domain, scope, scope_id, key, value, version, reason, changed_by, changed_at)
    SELECT 'ai48', h.scope, h.scope_id, h.key, h.value, h.version, h.reason, h.changed_by, h.changed_at
    FROM public.ai48_settings_history h;
    DROP TABLE public.ai48_settings_history;
    DROP TABLE public.ai48_settings;
  END IF;
END $$;

-- Migrate plc15: values and history into the unified store, then drop the pair.
DO $$ BEGIN
  IF to_regclass('public.plc15_settings') IS NOT NULL THEN
    INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, value, updated_by, updated_at, domain, scope_id, version, reason)
    SELECT s.key, s.scope, NULL, NULL,
           s.value, s.updated_by, s.updated_at, 'plc15', s.scope_id, s.version, s.reason
    FROM public.plc15_settings s
    ON CONFLICT (domain, key, scope, scope_id, coalesce(scope_project, ''), coalesce(scope_user::text, ''), coalesce(scope_device, ''))
    DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version, reason = EXCLUDED.reason,
                  updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
    INSERT INTO public.settings_history (domain, scope, scope_id, key, value, version, reason, changed_by, changed_at)
    SELECT 'plc15', h.scope, h.scope_id, h.key, h.value, h.version, h.reason, h.changed_by, h.changed_at
    FROM public.plc15_settings_history h;
    DROP TABLE public.plc15_settings_history;
    DROP TABLE public.plc15_settings;
  END IF;
END $$;

-- Migrate plc22: values and history into the unified store, then drop the pair.
DO $$ BEGIN
  IF to_regclass('public.plc22_settings') IS NOT NULL THEN
    INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, value, updated_by, updated_at, domain, scope_id, version, reason)
    SELECT s.key, s.scope, NULL, NULL,
           s.value, s.updated_by, s.updated_at, 'plc22', s.scope_id, s.version, s.reason
    FROM public.plc22_settings s
    ON CONFLICT (domain, key, scope, scope_id, coalesce(scope_project, ''), coalesce(scope_user::text, ''), coalesce(scope_device, ''))
    DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version, reason = EXCLUDED.reason,
                  updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
    INSERT INTO public.settings_history (domain, scope, scope_id, key, value, version, reason, changed_by, changed_at)
    SELECT 'plc22', h.scope, h.scope_id, h.key, h.value, h.version, h.reason, h.changed_by, h.changed_at
    FROM public.plc22_settings_history h;
    DROP TABLE public.plc22_settings_history;
    DROP TABLE public.plc22_settings;
  END IF;
END $$;

-- Migrate plc28: values and history into the unified store, then drop the pair.
DO $$ BEGIN
  IF to_regclass('public.plc28_settings') IS NOT NULL THEN
    INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, value, updated_by, updated_at, domain, scope_id, version, reason)
    SELECT s.key, s.scope, NULL, NULL,
           s.value, s.updated_by, s.updated_at, 'plc28', s.scope_id, s.version, s.reason
    FROM public.plc28_settings s
    ON CONFLICT (domain, key, scope, scope_id, coalesce(scope_project, ''), coalesce(scope_user::text, ''), coalesce(scope_device, ''))
    DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version, reason = EXCLUDED.reason,
                  updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
    INSERT INTO public.settings_history (domain, scope, scope_id, key, value, version, reason, changed_by, changed_at)
    SELECT 'plc28', h.scope, h.scope_id, h.key, h.value, h.version, h.reason, h.changed_by, h.changed_at
    FROM public.plc28_settings_history h;
    DROP TABLE public.plc28_settings_history;
    DROP TABLE public.plc28_settings;
  END IF;
END $$;

-- Migrate perf57: values and history into the unified store, then drop the pair.
DO $$ BEGIN
  IF to_regclass('public.perf57_settings') IS NOT NULL THEN
    INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, value, updated_by, updated_at, domain, scope_id, version, reason)
    SELECT s.key, s.scope, NULL, NULL,
           s.value, s.updated_by, s.updated_at, 'perf57', s.scope_id, s.version, s.reason
    FROM public.perf57_settings s
    ON CONFLICT (domain, key, scope, scope_id, coalesce(scope_project, ''), coalesce(scope_user::text, ''), coalesce(scope_device, ''))
    DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version, reason = EXCLUDED.reason,
                  updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
    INSERT INTO public.settings_history (domain, scope, scope_id, key, value, version, reason, changed_by, changed_at)
    SELECT 'perf57', h.scope, h.scope_id, h.key, h.value, h.version, h.reason, h.changed_by, h.changed_at
    FROM public.perf57_settings_history h;
    DROP TABLE public.perf57_settings_history;
    DROP TABLE public.perf57_settings;
  END IF;
END $$;

-- One core for the five domain doors: identical scopes, precedence, versions,
-- audit and error text as the per-domain doors they replace.
CREATE OR REPLACE FUNCTION public.domain_settings_resolve(p_domain text, p_module text, p_key text, p_project text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); layers jsonb := '[]'::jsonb; r record; roles text[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '%: signed-in actor required', p_domain USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_has_permission(actor, p_module, 'view'::"PermissionAction")
          OR public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")) THEN
    RAISE EXCEPTION '%: view on % required', p_domain, p_module USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(array_agg(DISTINCT ro.code), '{}') INTO roles FROM public.user_role_assignments a
    JOIN public.roles ro ON ro.id = a.role_id
    WHERE a.user_id = actor AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now());
  FOR r IN SELECT * FROM public.settings_scoped s WHERE s.domain = p_domain AND s.key = p_key AND (
      s.scope IN ('global','tenant')
      OR (s.scope = 'project' AND p_project IS NOT NULL AND s.scope_id = p_project)
      OR (s.scope = 'role' AND s.scope_id = ANY (roles))
      OR (s.scope = 'user' AND s.scope_id = actor::text))
    ORDER BY CASE s.scope WHEN 'global' THEN 1 WHEN 'tenant' THEN 2 WHEN 'project' THEN 3 WHEN 'role' THEN 4 ELSE 5 END
  LOOP layers := layers || jsonb_build_object('scope', r.scope, 'scope_id', r.scope_id,
      'value', CASE WHEN p_domain = 'plc22' AND r.scope IN ('role','user') AND p_key IN ('plc22.creation')
                    THEN r.value - 'initiation' ELSE r.value END,
      'version', r.version, 'updated_at', r.updated_at); END LOOP;
  RETURN jsonb_build_object('key', p_key, 'project', p_project, 'layers', layers,
    'found', jsonb_array_length(layers) > 0,
    'value', CASE WHEN jsonb_array_length(layers) > 0 THEN layers -> -1 -> 'value' ELSE NULL END,
    'scope', CASE WHEN jsonb_array_length(layers) > 0 THEN layers -> -1 ->> 'scope' ELSE NULL END);
END $$;

CREATE OR REPLACE FUNCTION public.domain_settings_save(p_domain text, p_module text, p_scope text, p_scope_id text, p_key text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); sid text := coalesce(p_scope_id, ''); old record; v int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '%: signed-in actor required', p_domain USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope NOT IN ('global','tenant','project','role','user') THEN RAISE EXCEPTION '%: bad scope', p_domain USING ERRCODE = 'raise_exception'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN RAISE EXCEPTION '%: reason required', p_domain USING ERRCODE = 'raise_exception'; END IF;
  IF p_scope = 'user' THEN
    sid := actor::text;
    IF NOT public.app_has_permission(actor, p_module, 'view'::"PermissionAction") THEN
      RAISE EXCEPTION '%: view on % required', p_domain, p_module USING ERRCODE = 'insufficient_privilege'; END IF;
  ELSIF NOT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction") THEN
    RAISE EXCEPTION '%: edit on admin.settings required for shared layers', p_domain USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_scope IN ('global','tenant') THEN sid := ''; END IF;
  -- Serialize first creation of this exact layer (the 12236 ai48 hardening,
  -- now for every domain): SELECT ... FOR UPDATE locks nothing while the
  -- row is absent, so concurrent first saves could both compute version 1.
  PERFORM pg_advisory_xact_lock(hashtext(p_domain || '_settings:' || p_scope || ':' || sid || ':' || p_key));
  SELECT * INTO old FROM public.settings_scoped
   WHERE domain = p_domain AND scope = p_scope AND scope_id = sid AND key = p_key FOR UPDATE;
  v := coalesce(old.version, 0) + 1;
  -- Domain rows carry identity in scope_id only: scope_project/scope_user
  -- stay NULL so the registry doors (domain = '') and the users FK cascade
  -- can never touch a domain row.
  INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, value, updated_by, updated_at, domain, scope_id, version, reason)
  VALUES (p_key, p_scope, NULL, NULL,
          p_value, actor, now(), p_domain, sid, v, p_reason)
  ON CONFLICT (domain, key, scope, scope_id, coalesce(scope_project, ''), coalesce(scope_user::text, ''), coalesce(scope_device, ''))
  DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version, reason = EXCLUDED.reason,
                updated_by = EXCLUDED.updated_by, updated_at = now();
  INSERT INTO public.settings_history (domain, scope, scope_id, key, value, version, reason, changed_by)
  VALUES (p_domain, p_scope, sid, p_key, p_value, v, p_reason, actor);
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, before, after, reason, module_key, via)
  VALUES (p_domain || '_settings_save', p_domain || '_setting', p_scope || ':' || sid || ':' || p_key, actor,
          CASE WHEN old IS NULL THEN NULL ELSE old.value END, p_value, p_reason,
          CASE WHEN p_domain = 'ai48' THEN 'ai' ELSE 'deliverables' END, 'api');
  RETURN jsonb_build_object('scope', p_scope, 'scope_id', sid, 'key', p_key, 'value', p_value, 'version', v);
END $$;

CREATE OR REPLACE FUNCTION public.domain_settings_rollback(p_domain text, p_module text, p_scope text, p_scope_id text, p_key text, p_to_version int, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); sid text := coalesce(p_scope_id, ''); h record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION '%: signed-in actor required', p_domain USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope IS NULL OR p_scope NOT IN ('global','tenant','project','role','user') THEN RAISE EXCEPTION '%: bad scope', p_domain USING ERRCODE = 'raise_exception'; END IF;
  -- Server-derived layer identity before any history read (12236): a forged
  -- scope_id must never select another user's history into the caller's layer.
  IF p_scope = 'user' THEN sid := actor::text;
  ELSIF p_scope IN ('global','tenant') THEN sid := ''; END IF;
  SELECT * INTO h FROM public.settings_history
   WHERE domain = p_domain AND scope = p_scope AND scope_id = sid AND key = p_key AND version = p_to_version
   ORDER BY id DESC LIMIT 1;
  IF h IS NULL THEN RAISE EXCEPTION '%: no such settings version', p_domain USING ERRCODE = 'raise_exception'; END IF;
  RETURN public.domain_settings_save(p_domain, p_module, p_scope, sid, p_key, h.value, p_reason);
END $$;

CREATE OR REPLACE FUNCTION public.ai48_settings_resolve(p_key text, p_project text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.domain_settings_resolve('ai48', 'ai', p_key, p_project)
$$;
CREATE OR REPLACE FUNCTION public.ai48_settings_save(p_scope text, p_scope_id text, p_key text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN public.domain_settings_save('ai48', 'ai', p_scope, p_scope_id, p_key, p_value, p_reason);
END $$;
CREATE OR REPLACE FUNCTION public.ai48_settings_rollback(p_scope text, p_scope_id text, p_key text, p_to_version int, p_reason text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.domain_settings_rollback('ai48', 'ai', p_scope, p_scope_id, p_key, p_to_version, p_reason)
$$;

CREATE OR REPLACE FUNCTION public.plc15_settings_resolve(p_key text, p_project text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.domain_settings_resolve('plc15', 'deliverables', p_key, p_project)
$$;
CREATE OR REPLACE FUNCTION public.plc15_settings_save(p_scope text, p_scope_id text, p_key text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN public.domain_settings_save('plc15', 'deliverables', p_scope, p_scope_id, p_key, p_value, p_reason);
END $$;
CREATE OR REPLACE FUNCTION public.plc15_settings_rollback(p_scope text, p_scope_id text, p_key text, p_to_version int, p_reason text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.domain_settings_rollback('plc15', 'deliverables', p_scope, p_scope_id, p_key, p_to_version, p_reason)
$$;

CREATE OR REPLACE FUNCTION public.plc22_settings_resolve(p_key text, p_project text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.domain_settings_resolve('plc22', 'deliverables', p_key, p_project)
$$;
CREATE OR REPLACE FUNCTION public.plc22_settings_save(p_scope text, p_scope_id text, p_key text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- plc22 initiation governance validation, preserved from its carrier door.
  -- Initiation/Steering governance policy is stored policy set under
  -- admin.settings.edit on global/tenant/project only; the role and user
  -- layers can never carry or relax it (one rule in every reader).
  IF p_key IN ('plc22.creation') AND p_value ? 'initiation' THEN
    IF p_scope IN ('role','user') THEN
      RAISE EXCEPTION 'plc22: initiation governance policy cannot be saved in the role or user settings layer'
        USING ERRCODE = 'insufficient_privilege'; END IF;
    IF coalesce(p_value #>> '{initiation,pmoMode}', '') NOT IN ('',
        'supportive','controlling','directive','strategic') THEN
      RAISE EXCEPTION 'plc22: initiation pmoMode is not a known mode' USING ERRCODE = 'raise_exception'; END IF;
    IF coalesce(p_value #>> '{initiation,quorumPercent}', '') <> ''
       AND ((p_value #>> '{initiation,quorumPercent}')::numeric < 1
         OR (p_value #>> '{initiation,quorumPercent}')::numeric > 100) THEN
      RAISE EXCEPTION 'plc22: initiation quorumPercent must be 1..100' USING ERRCODE = 'raise_exception'; END IF;
    IF coalesce(p_value #>> '{initiation,majorityRule}', '') NOT IN ('',
        'simple_majority_of_eligible_votes','simple_majority_of_quorum_base',
        'two_thirds_of_eligible_votes','two_thirds_of_quorum_base',
        'unanimous_of_eligible_votes') THEN
      RAISE EXCEPTION 'plc22: initiation majorityRule is not a known rule' USING ERRCODE = 'raise_exception'; END IF;
    IF coalesce(p_value #>> '{initiation,meetingCadence}', '') NOT IN ('',
        'weekly','monthly','quarterly','monthly_and_exception','exception_only') THEN
      RAISE EXCEPTION 'plc22: initiation meetingCadence is not a known cadence' USING ERRCODE = 'raise_exception'; END IF;
    IF jsonb_typeof(p_value #> '{initiation,vetoInterests}') = 'array'
       AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_value #> '{initiation,vetoInterests}') x
                   WHERE x NOT IN ('executive','senior_user','senior_supplier','finance',
                                   'risk','quality','operations','contractor','member')) THEN
      RAISE EXCEPTION 'plc22: initiation vetoInterests must be committee interests' USING ERRCODE = 'raise_exception'; END IF;
    -- A partial initiation document is accepted and deep-completed on
    -- read/merge (plc22_initiation_policy_complete); what is present must
    -- still be well-typed, so a malformed nested value can never relax a
    -- higher constraint by omission. Mirrors validateInitiationPolicy.
    IF p_value #> '{initiation,tolerances}' IS NOT NULL AND (
         jsonb_typeof(p_value #> '{initiation,tolerances}') <> 'object'
         OR EXISTS (SELECT 1 FROM jsonb_each(
              CASE WHEN jsonb_typeof(p_value #> '{initiation,tolerances}') = 'object'
                   THEN p_value #> '{initiation,tolerances}' ELSE '{}'::jsonb END) lvl
            WHERE lvl.key IN ('project','stage','workPackage') AND (
              jsonb_typeof(lvl.value) <> 'object'
              OR EXISTS (SELECT 1 FROM jsonb_each(
                   CASE WHEN jsonb_typeof(lvl.value) = 'object'
                        THEN lvl.value ELSE '{}'::jsonb END) m
                 WHERE (m.key IN ('costPct','scheduleDays','benefitShortfallPct')
                        AND (jsonb_typeof(m.value) <> 'number'
                             OR (m.value)::numeric < 0 OR (m.value)::numeric > 36500))
                    OR (m.key = 'riskExposure'
                        AND coalesce(m.value #>> '{}', '') NOT IN
                            ('low','medium','high','critical')))))) THEN
      RAISE EXCEPTION 'plc22: initiation tolerances must name non-negative metrics and a risk rank'
        USING ERRCODE = 'raise_exception'; END IF;
    IF p_value #> '{initiation,ai}' IS NOT NULL AND (
         jsonb_typeof(p_value #> '{initiation,ai}') <> 'object'
         OR EXISTS (SELECT 1 FROM jsonb_each(
              CASE WHEN jsonb_typeof(p_value #> '{initiation,ai}') = 'object'
                   THEN p_value #> '{initiation,ai}' ELSE '{}'::jsonb END) a
            WHERE (a.key IN ('enabled','requireSources','requireConfidence',
                             'partialDiff','undoBeforeApproval')
                   AND jsonb_typeof(a.value) <> 'boolean')
               OR (a.key IN ('surfaces','forbidden')
                   AND (jsonb_typeof(a.value) <> 'array'
                        OR EXISTS (SELECT 1 FROM jsonb_array_elements(a.value) x
                                   WHERE jsonb_typeof(x) <> 'string'))))) THEN
      RAISE EXCEPTION 'plc22: initiation ai safeguards must be booleans and surfaces/forbidden string arrays'
        USING ERRCODE = 'raise_exception'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(p_value -> 'initiation') e
        WHERE e.key IN ('steeringRequiredFor','businessCaseRequiredFor',
                        'assuranceRequiredFor','operationsRequiredFor') AND (
          jsonb_typeof(e.value) <> 'object'
          OR EXISTS (SELECT 1 FROM jsonb_each(
               CASE WHEN jsonb_typeof(e.value) = 'object'
                    THEN e.value ELSE '{}'::jsonb END) dim
             WHERE dim.key IN ('sizes','risks','types')
               AND (jsonb_typeof(dim.value) <> 'array'
                    OR EXISTS (SELECT 1 FROM jsonb_array_elements(dim.value) x
                               WHERE jsonb_typeof(x) <> 'string'))))) THEN
      RAISE EXCEPTION 'plc22: initiation required-for sets must be string arrays'
        USING ERRCODE = 'raise_exception'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_each(p_value -> 'initiation') e
        WHERE e.key IN ('charterRequired','sponsorDeputyRequired',
                        'seniorUserRequiredWhenSteering','seniorSupplierRequiredWhenSteering',
                        'qualityRequired','financeRequired','acceptanceRequired',
                        'contractorRequiredWhenExternal','conflictRecusal','deputyMayVote',
                        'delegationLimitsRequired','secretaryRequiredWhenSteering',
                        'directiveAdminActivated','enabled')
          AND jsonb_typeof(e.value) <> 'boolean') THEN
      RAISE EXCEPTION 'plc22: initiation governance flags must be booleans'
        USING ERRCODE = 'raise_exception'; END IF;
  END IF;

  RETURN public.domain_settings_save('plc22', 'deliverables', p_scope, p_scope_id, p_key, p_value, p_reason);
END $$;
CREATE OR REPLACE FUNCTION public.plc22_settings_rollback(p_scope text, p_scope_id text, p_key text, p_to_version int, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); sid text := coalesce(p_scope_id, ''); h record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'plc22: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope IS NULL OR p_scope NOT IN ('global','tenant','project','role','user') THEN RAISE EXCEPTION 'plc22: bad scope' USING ERRCODE = 'raise_exception'; END IF;
  IF p_scope = 'user' THEN sid := actor::text;
  ELSIF p_scope IN ('global','tenant') THEN sid := ''; END IF;
  SELECT * INTO h FROM public.settings_history
   WHERE domain = 'plc22' AND scope = p_scope AND scope_id = sid AND key = p_key AND version = p_to_version
   ORDER BY id DESC LIMIT 1;
  IF h IS NULL THEN RAISE EXCEPTION 'plc22: no such settings version' USING ERRCODE = 'raise_exception'; END IF;
  -- Through the validating plc22 save, never straight to the core.
  RETURN public.plc22_settings_save(p_scope, sid, p_key, h.value, p_reason);
END $$;

CREATE OR REPLACE FUNCTION public.plc28_settings_resolve(p_key text, p_project text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.domain_settings_resolve('plc28', 'deliverables', p_key, p_project)
$$;
CREATE OR REPLACE FUNCTION public.plc28_settings_save(p_scope text, p_scope_id text, p_key text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN public.domain_settings_save('plc28', 'deliverables', p_scope, p_scope_id, p_key, p_value, p_reason);
END $$;
CREATE OR REPLACE FUNCTION public.plc28_settings_rollback(p_scope text, p_scope_id text, p_key text, p_to_version int, p_reason text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.domain_settings_rollback('plc28', 'deliverables', p_scope, p_scope_id, p_key, p_to_version, p_reason)
$$;

CREATE OR REPLACE FUNCTION public.perf57_settings_resolve(p_key text, p_project text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.domain_settings_resolve('perf57', 'deliverables', p_key, p_project)
$$;
CREATE OR REPLACE FUNCTION public.perf57_settings_save(p_scope text, p_scope_id text, p_key text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN public.domain_settings_save('perf57', 'deliverables', p_scope, p_scope_id, p_key, p_value, p_reason);
END $$;
CREATE OR REPLACE FUNCTION public.perf57_settings_rollback(p_scope text, p_scope_id text, p_key text, p_to_version int, p_reason text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.domain_settings_rollback('perf57', 'deliverables', p_scope, p_scope_id, p_key, p_to_version, p_reason)
$$;

-- data reset classification: the dropped pairs leave the keep list, the one
-- history joins it (tolerant idempotent patch, the 12041 pattern).
DO $$ DECLARE def text; t text; BEGIN
  BEGIN def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  EXCEPTION WHEN OTHERS THEN RETURN; END;
  FOREACH t IN ARRAY ARRAY['ai48_settings','ai48_settings_history','plc15_settings','plc15_settings_history',
                           'plc22_settings','plc22_settings_history','plc28_settings','plc28_settings_history',
                           'perf57_settings','perf57_settings_history'] LOOP
    def := replace(def, ', ''' || t || '''', '');
    def := replace(def, '''' || t || ''', ', '');
  END LOOP;
  IF position('''settings_history''' IN def) = 0 AND position('''link_triggers''' IN def) > 0 THEN
    def := replace(def, '''link_triggers''', '''link_triggers'', ''settings_history''');
  END IF;
  EXECUTE def;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Remaining settings tables declared in the registry path
--    (sealed secrets and per-committee config keep their storage by design)
-- ---------------------------------------------------------------------------
INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, sensitive)
VALUES
  ('automation.suite', 'automation', 'object', '{}'::jsonb, 'auto_suite_settings_save', '/settings/automation-suite',
   'Automation suite configuration; its sealed secret stays in automation_suite_settings and never enters a registry value.', 'settings unification (9999996)', now(), true),
  ('integrations.external', 'integrations', 'object', '{}'::jsonb, 'ext_setting_save', '/settings/integrations',
   'External integration settings per kind; sealed secrets stay in ext_integration_settings.', 'settings unification (9999996)', now(), true),
  ('notifications.transport', 'notifications', 'object', '{}'::jsonb, 'admin_save_notification_transport', '/settings/notifications',
   'Notification transport settings per channel; sealed secrets stay in notification_transport_settings.', 'settings unification (9999996)', now(), true),
  ('steering.committee', 'steering', 'object', '{}'::jsonb, 'steering_settings_save', '/settings/steering',
   'Per-committee steering configuration with exceptions and expiry; stored per committee in steering_committee_settings.', 'settings unification (9999996)', now(), false)
ON CONFLICT (key) DO NOTHING;
-- Owner door and editor section declared for every remaining-table key, also
-- where the row already existed unverified: completeness must stay empty and
-- no key may count as screen-less.
UPDATE public.settings_registry r SET
  owner_door = coalesce(r.owner_door, m.door),
  editor = coalesce(r.editor, '{}'::jsonb) || jsonb_build_object(
    'control', coalesce(nullif(r.editor ->> 'control', ''), 'json'),
    'section', coalesce(nullif(r.editor ->> 'section', ''), m.section))
  FROM (VALUES
    ('automation.suite', 'auto_suite_settings_save', 'automation/suite'),
    ('integrations.external', 'ext_setting_save', 'integrations/external'),
    ('notifications.transport', 'admin_save_notification_transport', 'notifications/transport'),
    ('steering.committee', 'steering_settings_save', 'steering/committee')
  ) AS m(key, door, section)
 WHERE r.key = m.key;

-- ---------------------------------------------------------------------------
-- 5. Engine keys + coverage doors (Settings > Registry screen)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.settings_engine_keys_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings lists: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'key', r.key, 'group', r.group_name, 'kind', r.kind, 'guarded', r.guarded,
      'label_en', r.editor ->> 'label_en', 'label_ar', r.editor ->> 'label_ar',
      'section', r.editor ->> 'section', 'screen', r.screen, 'owner_door', r.owner_door,
      'scopes', to_jsonb(r.scopes), 'sensitive', r.sensitive) ORDER BY r.group_name, r.key)
    FROM public.settings_registry r), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.settings_engine_coverage_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE total int; labelled int; screened int; guarded_n int; owned int;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'settings lists: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT count(*),
         count(*) FILTER (WHERE nullif(editor ->> 'label_en', '') IS NOT NULL AND nullif(editor ->> 'label_ar', '') IS NOT NULL),
         count(*) FILTER (WHERE screen IS NOT NULL AND screen <> 'no screen'),
         count(*) FILTER (WHERE guarded),
         count(*) FILTER (WHERE owner_door IS NOT NULL)
    INTO total, labelled, screened, guarded_n, owned
  FROM public.settings_registry;
  RETURN jsonb_build_object('total_keys', total, 'labelled_keys', labelled,
    'screened_keys', screened, 'guarded_keys', guarded_n, 'owned_keys', owned,
    'central_guard_triggers', (SELECT count(*) FROM pg_trigger tg
      JOIN pg_class c ON c.oid = tg.tgrelid JOIN pg_proc p ON p.oid = tg.tgfoid
      WHERE c.relname = 'settings' AND p.proname = 'settings_guarded_keys' AND NOT tg.tgisinternal),
    'domain_settings_rows', (SELECT count(*) FROM public.settings_scoped WHERE domain <> ''),
    'settings_history_rows', (SELECT count(*) FROM public.settings_history));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'settings_key_label(text,text)', 'settings_engine_keys_json()', 'settings_engine_coverage_json()',
    'domain_settings_resolve(text,text,text,text)',
    'domain_settings_save(text,text,text,text,text,jsonb,text)',
    'domain_settings_rollback(text,text,text,text,text,integer,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 6. Registry doors read and write registry rows only (domain = '')
--    Domain rows now share settings_scoped; without this filter the one
--    write door's UPDATE/DELETE (key+scope+owner, no domain) would overwrite
--    or delete a domain row with the same key, and the registry catalogue
--    would list domain layers as registry layers. Patch the live definitions
--    in place (the data_reset_plan pattern) and fail loudly if a definition
--    no longer matches, instead of silently leaving a door unfiltered.
-- ---------------------------------------------------------------------------
DO $$
DECLARE f text; def text; patched text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.settings_resolve(text,text,uuid,text)',
    'public.settings_scoped_list(text,text,uuid,text)',
    'public.admin_save_setting(text,text,text,uuid,text,jsonb,text,integer)',
    'public.admin_delete_setting(text,text,text,uuid,text,text)',
    'public.admin_save_scoped_setting(text,text,text,uuid,text,jsonb,text)',
    'public.settings_registry_json()',
    'public.settings_registry_completeness_json()'] LOOP
    def := pg_get_functiondef(f::regprocedure);
    IF position('domain = ''''' IN def) > 0 OR position('sc.domain = ''''' IN def) > 0 THEN
      CONTINUE; -- already filtered (idempotent re-run)
    END IF;
    patched := def;
    patched := replace(patched, 'FROM public.settings_scoped WHERE',
                                'FROM public.settings_scoped WHERE domain = '''' AND');
    patched := replace(patched, 'FROM public.settings_scoped sc WHERE sc.key = r.key',
                                'FROM public.settings_scoped sc WHERE sc.domain = '''' AND sc.key = r.key');
    patched := replace(patched, 'FROM public.settings_scoped' || chr(10) || '  WHERE scope = p_scope',
                                'FROM public.settings_scoped' || chr(10) || '  WHERE domain = '''' AND scope = p_scope');
    patched := replace(patched, 'FROM public.settings_scoped' || chr(10) || '     WHERE key = key_',
                                'FROM public.settings_scoped' || chr(10) || '     WHERE domain = '''' AND key = key_');
    patched := replace(patched, 'FROM public.settings_scoped' || chr(10) || '   WHERE key = key_',
                                'FROM public.settings_scoped' || chr(10) || '   WHERE domain = '''' AND key = key_');
    patched := replace(patched, 'UPDATE public.settings_scoped SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()' || chr(10) || '     WHERE key = key_',
                                'UPDATE public.settings_scoped SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()' || chr(10) || '     WHERE domain = '''' AND key = key_');
    patched := replace(patched, 'UPDATE public.settings_scoped SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()' || chr(10) || '   WHERE key = key_',
                                'UPDATE public.settings_scoped SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()' || chr(10) || '   WHERE domain = '''' AND key = key_');
    patched := replace(patched, 'DELETE FROM public.settings_scoped WHERE key = key_',
                                'DELETE FROM public.settings_scoped WHERE domain = '''' AND key = key_');
    IF patched = def THEN
      RAISE EXCEPTION '9999996: % has no settings_scoped access to filter; refusing to leave it unfiltered', f;
    END IF;
    EXECUTE patched;
  END LOOP;
END $$;

-- plc22_initiation_policy (12083) reads the initiation policy layers from
-- the dropped plc22_settings pair: point its live definition at the unified
-- store (domain = 'plc22'), failing loudly if it still references the pair.
DO $$
DECLARE def text; patched text;
BEGIN
  BEGIN def := pg_get_functiondef('public.plc22_initiation_policy(text)'::regprocedure);
  EXCEPTION WHEN OTHERS THEN RETURN; END;
  IF position('plc22_settings' IN def) = 0 THEN RETURN; END IF;
  patched := replace(def, 'FROM public.plc22_settings', 'FROM public.settings_scoped');
  patched := replace(patched, 'WHERE key =',
                              'WHERE domain = ''plc22'' AND key =');
  IF position('plc22_settings' IN patched) > 0 OR patched = def THEN
    RAISE EXCEPTION '9999996: plc22_initiation_policy still references plc22_settings; refusing to leave it on the dropped pair';
  END IF;
  EXECUTE patched;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_unification_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9999996, 'central_guard', true,
                           'domain_tables_dropped', 10, 'history_table', 'settings_history'),
        'Central settings guard, unified domain settings store and registry labels (migration 9999996, items 336+345).');

-- The guard is a trigger function only; PUBLIC must not execute it
-- directly (public-execute gate).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.settings_guarded_keys() OWNER TO pmis_definer;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.settings_guarded_keys() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.settings_guarded_keys() TO pmis_definer;
