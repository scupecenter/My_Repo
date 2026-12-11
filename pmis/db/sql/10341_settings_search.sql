-- 10341_settings_search: deep settings search (C2-2, contract 0.15.10341).
-- Mirror: db/sql/10341_settings_search.sql (kept byte-identical).
--
--   1. settings_search_catalogue(): the catalogue of setting keys the search covers:
--      key, group, section, whether the section is system-admin-only, title and
--      description in both languages, and synonyms in both languages. The same
--      entries live in apps/web/src/pages/settings/settingsRegistry.ts — keep the key
--      sets identical; test/settings-search.test.ts fails when they differ. A new
--      setting adds one row here and one entry there, nothing else.
--   2. settings_search(p_q, p_changed_only, p_is_admin, p_may_view_security,
--      p_limit, p_offset): the server search. Every word of the query must appear in
--      the folded haystack (key, group, section, titles, descriptions, synonyms;
--      folding is lower-case with tatweel removed and spaces collapsed, the same
--      folding the web search uses). `changed only` keeps the keys with an audit row
--      (entity_type 'setting'), so a setting changed and then cleared by retention
--      reads as unchanged — the retention caveat of the shipped-defaults note (m-4).
--      Admin-only sections are hidden unless the caller is a System Admin, and the
--      security group unless the caller may view the security settings, so the name
--      of a hidden setting never leaks through search. Answers {total, counts, items}
--      with a deep link per hit (`/admin/settings/<group>/<section>#setting:<key>`,
--      C2-1); counts are per group over all matches, before pagination.
-- Rights: the functions are SECURITY DEFINER, owned by pmis_definer, PUBLIC
-- revoked; pmis_app executes the search only. The definer reads the audit log
-- (changed-only) and the catalogue only. No table, no grant on data, no new
-- permission key.

GRANT SELECT ON audit_log TO pmis_definer;

CREATE OR REPLACE FUNCTION settings_search_fold(p_text text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT btrim(regexp_replace(translate(lower(coalesce(p_text, '')), 'ـ', ''), '\s+', ' ', 'g'))
$$;

CREATE OR REPLACE FUNCTION settings_search_catalogue()
RETURNS TABLE(key text, group_name text, section text, admin_only boolean, title_en text, title_ar text, desc_en text, desc_ar text, synonyms_en text, synonyms_ar text)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT * FROM (VALUES
    ('notifications.policy', 'alerts', 'policy', false, 'Notification policy', 'سياسة التنبيهات', 'Who is notified and how (in the app, mail, push) for each kind of event.', 'من يُبلَّغ وكيف (في التطبيق أو البريد أو الدفع) لكل نوع حدث.', 'notification notifications alert alerts channel channels digest email mail recipient recipients timezone threshold thresholds policy', 'تنبيه تنبيهات إشعار إشعارات قناة قنوات بريد مستلم مستلمون منطقة زمنية عتبة عتبات سياسة'),
    ('notifications.module', 'alerts', 'policy', false, 'Notifications switch', 'مفتاح الإشعارات', 'The switch that turns all notifications on or off for everyone.', 'مفتاح تشغيل كل الإشعارات أو إيقافها للجميع.', 'module switch notifications on off enable disable', 'مفتاح تشغيل إيقاف إشعارات وحدة'),
    ('tasks.idle_alert', 'workflow', 'idle', false, 'Idle-task alert', 'تنبيه المهمة الخاملة', 'The idle-task alert sent to owners and shown on My Work.', 'تنبيه المهمة الخاملة المرسل للمسؤولين والظاهر في عملي.', 'idle stale task tasks alert working days', 'خاملة مهمة مهام تنبيه أيام عمل'),
    ('dashboard.settings', 'screens', 'dashboard', false, 'Dashboard settings', 'إعدادات لوحة المعلومات', 'The dashboard: targets, KPI colours, the cards of each tab and their order, health bands, custom metrics.', 'لوحة المعلومات: المستهدفات وألوان المؤشرات وبطاقات كل تبويب وترتيبها وحدود الصحة والمؤشرات المخصصة.', 'dashboard stale idle days target targets kpi cards', 'لوحة معلومات هدف مستهدف مؤشر بطاقة'),
    ('dashboard.goals', 'screens', 'goals', false, 'Goals settings', 'إعدادات الأهداف', 'The goals and targets shown in the goals progress card.', 'الأهداف والمستهدفات في بطاقة تقدم الأهداف.', 'goals goal target targets progress', 'هدف أهداف تقدم مستهدف'),
    ('ui.features', 'screens', 'interface', false, 'Interface features', 'ميزات الواجهة', 'The initials avatar in the top bar and lists, and the New badges beside features.', 'صورة الأحرف الأولى في الشريط العلوي والقوائم وشارات جديد بجانب الميزات.', 'interface avatar avatars badge new features display', 'واجهة صورة شارة جديد ميزات عرض'),
    ('dlp.months.cw', 'security', 'dlp', false, 'Defects liability months (CW)', 'أشهر ضمان العيوب (CW)', 'The months of history covered by the data-leak rules on exports and downloads.', 'أشهر السجل التي تغطيها قواعد منع تسرب البيانات في التصدير والتنزيل.', 'dlp defects liability months warranty', 'ضمان عيوب أشهر فترة'),
    ('dlp.months.te', 'security', 'dlp', false, 'Defects liability months (TE)', 'أشهر ضمان العيوب (TE)', 'The months of history covered by the data-leak rules on exports and downloads.', 'أشهر السجل التي تغطيها قواعد منع تسرب البيانات في التصدير والتنزيل.', 'dlp defects liability months warranty', 'ضمان عيوب أشهر فترة'),
    ('meetings.carry_over', 'registers', 'meeting-carry', false, 'Carry open actions', 'ترحيل الإجراءات المفتوحة', 'Carry open actions: shows a Carry open actions button on a meeting in entry that copies the open actions of the previous meeting of the same title and region into it. Off by default.', 'ترحيل الإجراءات المفتوحة: يظهر زر ترحيل الإجراءات المفتوحة في اجتماع قيد الإدخال ينسخ إليه الإجراءات المفتوحة من الاجتماع السابق بالعنوان والمنطقة نفسيهما. متوقف افتراضيا.', 'meeting meetings carry actions open previous', 'اجتماع اجتماعات ترحيل إجراءات مفتوحة سابق'),
    ('calendar.holiday_import_existing', 'data', 'imports', false, 'Holiday import: existing dates', 'استيراد العطل: التواريخ الموجودة', 'What an import does with a date the calendar already holds: refuse the file or leave it.', 'ما يفعله الاستيراد بتاريخ موجود في التقويم: رفض الملف أو تركه كما هو.', 'holiday holidays import calendar existing reject skip', 'عطلة عطل استيراد تقويم موجود رفض تخطي'),
    ('invitations.expiry_hours', 'data', 'values', true, 'Invitation link lifetime (hours)', 'مدة صلاحية رابط الدعوة (ساعات)', 'How long an invitation link lasts.', 'مدة صلاحية رابط الدعوة.', 'invitation invitations link expiry hours lifetime', 'دعوة رابط صلاحية ساعات مدة'),
    ('drafts.retention_days', 'data', 'values', true, 'Draft retention (days)', 'مدة حفظ المسودات (أيام)', 'How long drafts are kept.', 'مدة حفظ المسودات.', 'draft drafts retention days keep', 'مسودة مسودات حفظ أيام مدة'),
    ('dashboard.snapshot_catchup_days', 'data', 'values', true, 'Dashboard snapshot catch-up (days)', 'استدراك لقطات لوحة المعلومات (أيام)', 'How many days back a missed dashboard snapshot is caught up.', 'عدد الأيام التي يُستدرك فيها لقطة لوحة معلومات فائتة.', 'snapshot snapshots catchup dashboard days', 'لقطة لقطات استدراك لوحة أيام'),
    ('mail.retry_minutes', 'data', 'values', true, 'Mail retry waits (minutes)', 'فترات إعادة محاولة البريد (دقائق)', 'The waits before a failed mail is tried again.', 'فترات الانتظار قبل إعادة محاولة بريد فاشل.', 'mail retry retries minutes wait waits', 'بريد إعادة محاولة دقائق انتظار'),
    ('pmo.type', 'pmo', 'type', false, 'PMO type', 'نوع مكتب إدارة المشاريع', 'The kind of PMO: Supportive, Controlling, Directive or Strategic. Every type has all features and all settings; the type starts in Controlling and can change at any time.', 'نوع مكتب إدارة المشاريع: داعم أو ضابط أو موجِّه أو استراتيجي. كل نوع فيه كل المزايا وكل الإعدادات؛ ويبدأ في الضابط ويمكن تغييره في أي وقت.', 'pmo type supportive controlling directive strategic portfolio', 'مكتب إدارة مشاريع نوع داعم ضابط موجه استراتيجي محفظة'),
    ('pmo.evm.thresholds', 'pmo', 'evm', false, 'EVM thresholds', 'عتبات القيمة المكتسبة', 'The cost and schedule thresholds that flag a project (earned value).', 'عتبات التكلفة والجدول التي تُنبّه على مشروع (القيمة المكتسبة).', 'evm earned value threshold thresholds cpi spi cost schedule', 'قيمة مكتسبة عتبة عتبات تكلفة جدول مؤشر'),
    ('pmo.gates.policy', 'pmo', 'gates', false, 'Gate policy', 'سياسة البوابات', 'The policy of the project gates: what a gate checks before a project passes.', 'سياسة بوابات المشاريع: ما تتحقق منه البوابة قبل عبور المشروع.', 'gate gates policy stage approval', 'بوابة بوابات سياسة مرحلة اعتماد'),
    ('pmo.benefits.tracking', 'pmo', 'benefits', false, 'Benefits tracking', 'تتبع المنافع', 'How project benefits are tracked against the plan.', 'كيفية تتبع منافع المشاريع مقابل الخطة.', 'benefit benefits tracking value plan', 'منفعة منافع تتبع قيمة خطة'),
    ('pmo.risks.thresholds', 'pmo', 'risks', false, 'Risk thresholds', 'عتبات المخاطر', 'The thresholds that raise a risk by score.', 'العتبات التي ترفع خطرًا حسب درجته.', 'risk risks threshold thresholds score', 'خطر مخاطر عتبة عتبات درجة')
  ) AS c(key, group_name, section, admin_only, title_en, title_ar, desc_en, desc_ar, synonyms_en, synonyms_ar)
$$;

CREATE OR REPLACE FUNCTION settings_search(p_q text, p_changed_only boolean, p_is_admin boolean, p_may_view_security boolean, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  words text[]; lim int := least(greatest(coalesce(p_limit, 20), 1), 50); off int := greatest(coalesce(p_offset, 0), 0);
  items jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF coalesce(btrim(p_q), '') = '' THEN
    RETURN jsonb_build_object('total', 0, 'counts', '{}'::jsonb, 'items', '[]'::jsonb);
  END IF;
  words := regexp_split_to_array(public.settings_search_fold(p_q), ' ');
  WITH matched AS (
    SELECT c.*,
           EXISTS (SELECT 1 FROM public.audit_log a WHERE a.entity_type = 'setting' AND a.entity_id = c.key) AS changed
      FROM public.settings_search_catalogue() c
     WHERE (NOT c.admin_only OR p_is_admin)
       AND (c.group_name <> 'security' OR p_may_view_security)
       AND (NOT p_changed_only OR EXISTS (SELECT 1 FROM public.audit_log a WHERE a.entity_type = 'setting' AND a.entity_id = c.key))
       AND NOT EXISTS (
             SELECT 1 FROM unnest(words) w
              WHERE position(w IN public.settings_search_fold(c.key || ' ' || c.group_name || ' ' || c.section || ' ' || c.title_en || ' ' || c.title_ar || ' ' || c.desc_en || ' ' || c.desc_ar || ' ' || c.synonyms_en || ' ' || c.synonyms_ar)) = 0)
  ),
  tot AS (SELECT count(*)::int AS total FROM matched),
  cnt AS (SELECT coalesce(jsonb_object_agg(group_name, n), '{}'::jsonb) AS counts FROM (SELECT group_name, count(*)::int AS n FROM matched GROUP BY group_name) g),
  page AS (SELECT * FROM matched ORDER BY key LIMIT lim OFFSET off)
  SELECT jsonb_build_object(
           'total', (SELECT total FROM tot),
           'counts', (SELECT counts FROM cnt),
           'items', coalesce((SELECT jsonb_agg(jsonb_build_object(
             'key', key,
             'group', group_name,
             'section', section,
             'title_en', title_en,
             'title_ar', title_ar,
             'desc_en', desc_en,
             'desc_ar', desc_ar,
             'changed', changed,
             'deep_link', '/admin/settings/' || group_name || '/' || section || '#setting:' || key)
           ORDER BY key) FROM page), '[]'::jsonb))
    INTO items FROM (SELECT 1) one;
  RETURN items;
END
$$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_search_applied', 'workflow', NULL,
        jsonb_build_object('search', 'settings_search over the registry catalogue (19 keys); changed-only from the audit log; per-group counts'),
        'Deep settings search (C2-2, migration 10341, contract 0.15.10341).');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'settings_search_fold(text)',
    'settings_search_catalogue()',
    'settings_search(text,boolean,boolean,boolean,integer,integer)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['settings_search(text,boolean,boolean,boolean,integer,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
