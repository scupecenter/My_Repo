-- 9928_pmo_content_library: ready AI prompts, letters, minutes and reports package, and the common-mistakes
-- guide, hosted in the existing template carrier. Mirror: db/sql/9928_pmo_content_library.sql.
-- Additive only, stacked on 10423. Settings content.library default off; while off every function answers
-- not_found. Seeded system content is bilingual with {{variables}}; admins add their own through the same
-- door. Writes need admin.settings edit, a reason, and are audited; admins are notified centrally.
SELECT set_config('app.region_ids', '*', true);
CREATE TABLE public.pmo_content_library (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('prompt','letter','minutes','report','mistake')),
  code text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9._-]{0,59}$'),
  title_en text NOT NULL, title_ar text, category text, body_en text NOT NULL, body_ar text,
  is_system boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  version integer NOT NULL DEFAULT 1, created_by uuid REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX pmo_content_library_code_live_idx ON public.pmo_content_library (code) WHERE removed_at IS NULL;
ALTER TABLE public.pmo_content_library ENABLE ROW LEVEL SECURITY; ALTER TABLE public.pmo_content_library FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_content_library FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_content_library FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

INSERT INTO public.pmo_content_library (kind,code,title_en,title_ar,category,body_en,body_ar,is_system,status) VALUES
  ('prompt','prompt-risk-review','Risk review prompt','موجّه مراجعة المخاطر','planning','Review the project {{project}} risks. List the top five by exposure, the owner of each, and the next action with its date. Answer in a table.','راجع مخاطر المشروع {{project}}. اذكر أهم خمسة مخاطر حسب التعرض ومالك كل منها والإجراء التالي وتاريخه. أجب في جدول.',true,'active'),
  ('prompt','prompt-status-summary','Status summary prompt','موجّه ملخص الحالة','reporting','Summarize {{project}} for {{period}}: progress against plan, cost and schedule variance, red items with recovery plans, decisions needed. Be brief and factual.','لخّص {{project}} عن {{period}}: التقدم مقابل الخطة وانحراف التكلفة والجدول والبنود الحمراء مع خطط الاسترداد والقرارات المطلوبة. كن مختصرًا وواقعيًا.',true,'active'),
  ('prompt','prompt-delay-analysis','Delay analysis prompt','موجّه تحليل التأخير','construction','Analyse the delay on {{project}}: events, dates, critical path impact, concurrency, and the extension-of-time position. Separate facts from opinion.','حلّل التأخير في {{project}}: الأحداث والتواريخ وأثر المسار الحرج والتزامن وموقف تمديد المدة. افصل الحقائق عن الرأي.',true,'active'),
  ('prompt','prompt-meeting-actions','Meeting actions prompt','موجّه إجراءات الاجتماع','meetings','From these minutes extract decisions, actions with owner and due date, and open issues. Flag any action without an owner or date.','استخرج من هذا المحضر القرارات والإجراءات مع المالك وتاريخ الاستحقاق والقضايا المفتوحة. نبّه إلى أي إجراء بلا مالك أو تاريخ.',true,'active'),
  ('prompt','prompt-benefits-check','Benefits check prompt','موجّه فحص المنافع','benefits','Check the benefits of {{project}}: target, realized, negative benefits and mitigation, owner after closure, next review date.','افحص منافع {{project}}: المستهدف والمحقق والمنافع السلبية والتخفيف والمالك بعد الإغلاق وتاريخ المراجعة التالية.',true,'active'),
  ('prompt','prompt-lessons','Lessons learned prompt','موجّه الدروس المستفادة','lessons','Draft lessons learned for {{project}}: what worked, what failed, root causes, and what to change in the template or checklist.','صُغ الدروس المستفادة لـ{{project}}: ما نجح وما فشل والأسباب الجذرية وما يجب تغييره في القالب أو قائمة الفحص.',true,'active'),
  ('letter','letter-eot-notice','Extension of time notice letter','خطاب إشعار تمديد مدة','construction','Subject: Notice of delay and extension of time — {{project}}. Event on {{event_date}}: {{event}}. We give notice under the contract and will submit particulars by {{particulars_date}}. Days requested: {{days}}.','الموضوع: إشعار تأخير وتمديد مدة — {{project}}. الحدث بتاريخ {{event_date}}: {{event}}. نُشعركم بموجب العقد وسنقدم التفاصيل بحلول {{particulars_date}}. الأيام المطلوبة: {{days}}.',true,'active'),
  ('letter','letter-claim-notice','Claim notice letter','خطاب إشعار مطالبة','construction','Subject: Notice of claim — {{project}}. Event on {{event_date}}: {{event}}. Estimated effect: {{days}} days and {{amount}}. Particulars to follow by {{particulars_date}}.','الموضوع: إشعار مطالبة — {{project}}. الحدث بتاريخ {{event_date}}: {{event}}. الأثر التقديري: {{days}} يوم و{{amount}}. التفاصيل بحلول {{particulars_date}}.',true,'active'),
  ('letter','letter-handover','Handover letter','خطاب تسليم','construction','Subject: Handover of {{project}} on {{handover_date}}. Attached: as-built drawings, operation manuals, warranties, snag list and final account status.','الموضوع: تسليم {{project}} بتاريخ {{handover_date}}. مرفق: مخططات كما نُفذ وأدلة التشغيل والضمانات وقائمة الملاحظات وحالة الحساب الختامي.',true,'active'),
  ('letter','letter-delay-recovery','Delay recovery letter','خطاب استرداد التأخير','construction','Subject: Delay recovery plan — {{project}}. Current delay {{delay_days}} days. Recovery measures: {{measures}}. Forecast completion: {{forecast_date}}.','الموضوع: خطة استرداد التأخير — {{project}}. التأخير الحالي {{delay_days}} يوم. إجراءات الاسترداد: {{measures}}. الإنجاز المتوقع: {{forecast_date}}.',true,'active'),
  ('minutes','minutes-progress','Progress meeting minutes','محضر اجتماع تقدم','meetings','Project {{project}} — {{date}}. Attendees: {{attendees}}. Progress: {{progress}}. Issues: {{issues}}. Decisions: {{decisions}}. Actions (owner, due): {{actions}}.','المشروع {{project}} — {{date}}. الحضور: {{attendees}}. التقدم: {{progress}}. القضايا: {{issues}}. القرارات: {{decisions}}. الإجراءات (المالك، الاستحقاق): {{actions}}.',true,'active'),
  ('minutes','minutes-hse','HSE meeting minutes','محضر اجتماع السلامة','safety','Project {{project}} — {{date}}. Incidents since last meeting: {{incidents}}. LTIFR: {{ltifr}}. Inspections: {{inspections}}. Actions (owner, due): {{actions}}.','المشروع {{project}} — {{date}}. الحوادث منذ الاجتماع الماضي: {{incidents}}. معدل إصابات الوقت الضائع: {{ltifr}}. التفتيش: {{inspections}}. الإجراءات (المالك، الاستحقاق): {{actions}}.',true,'active'),
  ('report','report-weekly','Weekly progress report','تقرير تقدم أسبوعي','reporting','{{project}} week {{week}}: planned vs actual progress, manpower and equipment, delays and recovery, HSE, next week plan, decisions needed.','{{project}} الأسبوع {{week}}: التقدم المخطط مقابل الفعلي والعمالة والمعدات والتأخيرات والاسترداد والسلامة وخطة الأسبوع المقبل والقرارات المطلوبة.',true,'active'),
  ('report','report-monthly','Monthly executive report','تقرير تنفيذي شهري','reporting','{{project}} {{month}}: RAG by dimension with narrative for any red, EVM (CPI, SPI, EAC, VAC), risks and reserve, claims and EOT status, benefits.','{{project}} {{month}}: حالة كل بُعد مع سرد لأي أحمر وقيمة مكتسبة (CPI وSPI وEAC وVAC) والمخاطر والاحتياطي وحالة المطالبات والتمديد والمنافع.',true,'active'),
  ('report','report-final-account','Final account report','تقرير الحساب الختامي','construction','{{project}} final account: original value, variations, claims, deductions, retention, previously paid, balance due, handover and defects dates.','الحساب الختامي لـ{{project}}: القيمة الأصلية والتغييرات والمطالبات والخصومات والاحتفاظ والمدفوع سابقًا والرصيد المستحق وتواريخ التسليم والعيوب.',true,'active'),
  ('mistake','mistake-late-notice','Late EOT or claim notice','إشعار تمديد أو مطالبة متأخر','construction','Missing the contractual notice deadline can bar the claim. Record the event date, diary the deadline from settings, and notify before particulars are complete.','تفويت مهلة الإشعار التعاقدية قد يمنع المطالبة. سجّل تاريخ الحدث وجدوِل المهلة من الإعدادات وأشعِر قبل اكتمال التفاصيل.',true,'active'),
  ('mistake','mistake-no-baseline','No agreed baseline','لا خط أساس متفق عليه','planning','Working without an approved baseline makes variance and delay analysis indefensible. Approve the baseline with a cut-off date before measuring.','العمل بلا خط أساس معتمد يجعل تحليل الانحراف والتأخير غير قابل للدفاع. اعتمد خط الأساس بتاريخ قطع قبل القياس.',true,'active'),
  ('mistake','mistake-red-no-narrative','Red status without narrative','حالة حمراء بلا سرد','reporting','A red RAG without narrative, recovery plan and decision needed hides the problem. Require all three at the configured minimum length.','الحالة الحمراء بلا سرد وخطة استرداد وقرار مطلوب تخفي المشكلة. اطلب الثلاثة بالحد الأدنى المهيأ للطول.',true,'active'),
  ('mistake','mistake-benefit-no-owner','Benefit without owner after closure','منفعة بلا مالك بعد الإغلاق','benefits','Benefits realized after closure need a named owner who accepted the handover and a review cadence, or they are never measured.','المنافع المحققة بعد الإغلاق تحتاج مالكًا مسمى قبل التسليم وإيقاع مراجعة، وإلا لن تُقاس أبدًا.',true,'active'),
  ('mistake','mistake-hse-hours','HSE rates without man-hours','معدلات سلامة بلا ساعات عمل','safety','LTIFR without recorded man-hours is meaningless. Record man-hours with every period and compare with the configured target.','معدل إصابات الوقت الضائع بلا ساعات عمل مسجلة لا معنى له. سجّل ساعات العمل كل فترة وقارن بالهدف المهيأ.',true,'active')
ON CONFLICT (code) WHERE removed_at IS NULL DO NOTHING;

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('content.library', '{"enabled": false, "kinds": ["prompt", "letter", "minutes", "report", "mistake"], "allow_custom": true, "notify_admins": true}'::jsonb, 'Content library: AI prompts, letters, minutes, reports and common mistakes. Off by default.', now()) ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.content_library_settings() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "kinds": ["prompt", "letter", "minutes", "report", "mistake"], "allow_custom": true, "notify_admins": true}'::jsonb;
BEGIN SELECT s.value INTO v FROM public.settings s WHERE s.key = 'content.library';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF; RETURN d || v; END $$;
CREATE OR REPLACE FUNCTION public.content_library_settings_state() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.content_library_settings(), 'version', public.settings_etag('content.library'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'content.library')); END $$;
CREATE OR REPLACE FUNCTION public.admin_set_content_library_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true); PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"enabled": false, "kinds": ["prompt", "letter", "minutes", "report", "mistake"], "allow_custom": true, "notify_admins": true}'::jsonb)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/settings', 'invalid', 'Only the known settings keys and an enabled flag.'))); END IF;
  nxt := ('{"enabled": false, "kinds": ["prompt", "letter", "minutes", "report", "mistake"], "allow_custom": true, "notify_admins": true}'::jsonb) || p_body;
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('content.library', '{"enabled": false, "kinds": ["prompt", "letter", "minutes", "report", "mistake"], "allow_custom": true, "notify_admins": true}'::jsonb, 'Content library: AI prompts, letters, minutes, reports and common mistakes. Off by default.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'content.library' FOR UPDATE; cur := public.content_library_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('content.library') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'content.library';
  PERFORM public.log_audit_write('content_library_settings_update', 'setting', 'content.library', cur, nxt, btrim(p_reason));
  RETURN public.content_library_settings_state(); END $$;
CREATE OR REPLACE FUNCTION public.content_library_gate() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.content_library_settings() ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('not_found'); END IF; END $$;

CREATE OR REPLACE FUNCTION public.content_library_json(p_kind text DEFAULT NULL, p_q text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN PERFORM public.content_library_gate();
  RETURN jsonb_build_object('settings', public.content_library_settings(), 'items', coalesce((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.kind, x.code) FROM (
      SELECT id,kind,code,title_en,title_ar,category,body_en,body_ar,is_system,status,version
        FROM public.pmo_content_library WHERE removed_at IS NULL AND status = 'active'
         AND (p_kind IS NULL OR kind = p_kind)
         AND (p_q IS NULL OR title_en ILIKE '%' || p_q || '%' OR coalesce(title_ar,'') ILIKE '%' || p_q || '%' OR code ILIKE '%' || p_q || '%')) x), '[]'::jsonb));
END $$;
CREATE OR REPLACE FUNCTION public.content_library_save(p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); st jsonb := public.content_library_settings(); nid uuid; ver int; recipients uuid[];
BEGIN
  PERFORM public.content_library_gate(); PERFORM public.calc_require_admin('settings', true); PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((st->>'allow_custom')::boolean,true) AND NOT EXISTS (SELECT 1 FROM public.pmo_content_library WHERE code = p_body->>'code' AND removed_at IS NULL) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code','invalid','Custom content is switched off.'))); END IF;
  INSERT INTO public.pmo_content_library (kind,code,title_en,title_ar,category,body_en,body_ar,is_system,status,created_by,updated_by)
  VALUES (p_body->>'kind',p_body->>'code',p_body->>'title_en',nullif(p_body->>'title_ar',''),nullif(p_body->>'category',''),
    p_body->>'body_en',nullif(p_body->>'body_ar',''),false,coalesce(p_body->>'status','active'),actor,actor)
  ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET kind=EXCLUDED.kind,title_en=EXCLUDED.title_en,title_ar=EXCLUDED.title_ar,
    category=EXCLUDED.category,body_en=EXCLUDED.body_en,body_ar=EXCLUDED.body_ar,status=EXCLUDED.status,
    version=public.pmo_content_library.version+1,updated_by=actor,updated_at=now() RETURNING id,version INTO nid,ver;
  PERFORM public.log_audit_write('content_library_save','content_library',nid::text,NULL,jsonb_build_object('code',p_body->>'code','version',ver),btrim(p_reason));
  IF coalesce((st->>'notify_admins')::boolean,true) THEN
    SELECT coalesce(array_agg(u),'{}'::uuid[]) INTO recipients FROM (SELECT public.notify_admin_ids() AS u) s WHERE u IS NOT NULL AND u <> actor;
    IF cardinality(recipients) > 0 THEN
      PERFORM public.notify_emit(recipients,'content_library_update','Content library item saved: ' || coalesce(p_body->>'code',''),
        btrim(p_reason),'/settings/data/pmo-register-templates',NULL,NULL,'content_library','title',NULL); END IF; END IF;
  RETURN jsonb_build_object('id',nid,'version',ver); END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_content_library TO pmis_definer;
GRANT SELECT, UPDATE ON public.pmo_content_library TO pmis_reset_owner;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['content_library_settings()', 'content_library_settings_state()', 'admin_set_content_library_settings(jsonb,text,integer)', 'content_library_gate()', 'content_library_json(text,text)', 'content_library_save(jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f); END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.content_library_settings_state(), public.admin_set_content_library_settings(jsonb,text,integer), public.content_library_json(text,text), public.content_library_save(jsonb,text) TO pmis_app; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.pmo_content_library FROM sham_app, pmis_app; END IF; END $$;

-- The content.library key declared in the central settings registry (9639), so the completeness
-- check stays empty and an admin sees it with its owner door, screen and consumers.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('content.library', 'registers', 'object', '{"enabled": false, "kinds": ["prompt", "letter", "minutes", "report", "mistake"], "allow_custom": true, "notify_admins": true}'::jsonb, 'admin_set_content_library_settings', '/settings/registers/pmo-templates', 'Content library (migration 9928): AI prompts, letters, minutes, reports and the common-mistakes guide. Off by default.',
   'content library (9928): key seeded by this migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","kinds","allow_custom","notify_admins"]}'::jsonb, '{"control":"json","section":"registers/pmo-templates","label_en":"Content library","label_ar":"مكتبة المحتوى","order":110}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/registers/pmo-templates","en":"PMO register templates and content library screen","ar":"شاشة قوالب سجلات مكتب إدارة المشاريع ومكتبة المحتوى"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Data reset: the content library is configuration, kept and classified in data_reset_plan()
-- and listed in docs/ops/data-reset.md.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_content_library''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''pmo_content_library''');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('content_library_applied','workflow',NULL,jsonb_build_object('migration',9928,'note','AI prompts, letters, minutes, reports and common-mistakes content library, off by default.'),
 'Global-comparison gaps (migration 9928): content library, off by default.');

-- C3-8 templates (10423 replays before 8005, so the flag lands here where the column
-- exists): the risk number identifies one risk; flag it warn_duplicates so applying
-- a risk template again rejects rows whose risk_id already exists.
UPDATE public.register_fields SET warn_duplicates = true
 WHERE register_key = 'risks' AND code = 'risk_id';
