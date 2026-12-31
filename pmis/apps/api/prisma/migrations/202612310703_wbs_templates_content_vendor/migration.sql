-- 202612310703 (PMO-16, PMO-17, PMO-22, PMO-26): WBS start-up templates, PMO content
-- library, vendor SLA rules/scorecards, and disabled example report schedules.
CREATE TABLE IF NOT EXISTS public.wbs_templates (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  name_en text NOT NULL, name_ar text NOT NULL, is_active boolean NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS public.wbs_template_nodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_code text NOT NULL REFERENCES public.wbs_templates(code) ON DELETE CASCADE,
  parent_code text, node_code text NOT NULL,
  kind text NOT NULL DEFAULT 'work_package',
  name_en text NOT NULL, name_ar text NOT NULL,
  dictionary text, acceptance text,
  duration_days integer NOT NULL DEFAULT 1 CHECK (duration_days BETWEEN 1 AND 3650),
  raci_role text, predecessors text[] NOT NULL DEFAULT '{}',
  sort_order integer NOT NULL DEFAULT 0,
  UNIQUE (template_code, node_code));
CREATE TABLE IF NOT EXISTS public.pmo_content_library (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('prompt','letter','minutes','report_text','mistakes_guide')),
  title_en text NOT NULL, title_ar text NOT NULL,
  body_en text NOT NULL DEFAULT '', body_ar text NOT NULL DEFAULT '',
  variables text[] NOT NULL DEFAULT '{}',
  is_archived boolean NOT NULL DEFAULT false,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  row_version integer NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS public.vendor_sla_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name_en text NOT NULL, name_ar text NOT NULL,
  metric text NOT NULL, threshold numeric NOT NULL,
  deduction_pct numeric NOT NULL DEFAULT 0 CHECK (deduction_pct BETWEEN 0 AND 100),
  period text NOT NULL DEFAULT 'monthly' CHECK (period IN ('weekly','monthly','quarterly')),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(), row_version integer NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS public.vendor_scorecards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_name text NOT NULL, period_label text NOT NULL,
  score numeric NOT NULL CHECK (score BETWEEN 0 AND 100),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  generated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (vendor_name, period_label));
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wbs_templates','wbs_template_nodes','pmo_content_library','vendor_sla_rules','vendor_scorecards'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
  END LOOP;
END $$;

INSERT INTO public.wbs_templates (code, name_en, name_ar) VALUES
 ('greenfield_tower','Greenfield tower','برج جديد'),('rooftop','Rooftop','سطح مبنى'),
 ('fibre_route','Fibre route','مسار ألياف'),('site_upgrade','Site upgrade','ترقية موقع'),
 ('dismantle','Dismantle','تفكيك'),('om_contract','O&M contract','عقد تشغيل وصيانة')
ON CONFLICT (code) DO NOTHING;
INSERT INTO public.wbs_template_nodes (template_code,node_code,kind,name_en,name_ar,dictionary,acceptance,duration_days,raci_role,sort_order)
SELECT t.code, n.node_code, n.kind, n.name_en, n.name_ar, n.name_en, 'Evidence attached and approved.', n.days, n.role, n.ord
FROM public.wbs_templates t
CROSS JOIN (VALUES
 ('acquisition','milestone','Site acquisition','استحواذ الموقع',30,'project_manager',1),
 ('design','work_package','Design','التصميم',20,'engineer',2),
 ('civil','work_package','Civil works','الأعمال المدنية',45,'contractor',3),
 ('installation','work_package','Installation','التركيب',25,'contractor',4),
 ('rfc','milestone','Ready for commissioning','جاهز للتشغيل التجريبي',5,'engineer',5),
 ('rfi','milestone','Ready for integration','جاهز للتكامل',5,'engineer',6),
 ('on_air','milestone','On air','في الخدمة',3,'project_manager',7),
 ('pac','milestone','Provisional acceptance','القبول المؤقت',10,'pmo',8),
 ('fac','milestone','Final acceptance','القبول النهائي',15,'pmo',9)
) AS n(node_code,kind,name_en,name_ar,days,role,ord)
ON CONFLICT (template_code, node_code) DO NOTHING;

INSERT INTO public.pmo_content_library (kind,title_en,title_ar,body_en,body_ar,variables) VALUES
 ('report_text','Weekly report','التقرير الأسبوعي','Project {{project}} week {{week}}: progress, risks, next steps.','مشروع {{project}} أسبوع {{week}}: التقدم والمخاطر والخطوات التالية.',ARRAY['project','week']),
 ('minutes','Meeting minutes','محضر اجتماع','Project {{project}} meeting {{date}}: decisions and actions.','اجتماع مشروع {{project}} بتاريخ {{date}}: القرارات والإجراءات.',ARRAY['project','date']),
 ('letter','Acceptance letter','خطاب قبول','Project {{project}} is accepted on {{date}}.','تم قبول مشروع {{project}} بتاريخ {{date}}.',ARRAY['project','date']),
 ('prompt','Risk review prompt','موجه مراجعة المخاطر','Review the top risks of {{project}} and propose owners.','راجع أهم مخاطر {{project}} واقترح المسؤولين.',ARRAY['project']),
 ('mistakes_guide','Common mistakes','الأخطاء الشائعة','Missing evidence at gates; late risk responses.','غياب الأدلة عند البوابات؛ تأخر الرد على المخاطر.',ARRAY[]::text[])
ON CONFLICT DO NOTHING;

-- PMO-16: three disabled example schedules + packs, seeded only when empty.
DO $$
DECLARE cur jsonb;
BEGIN
  SELECT value INTO cur FROM public.settings WHERE key = 'pmo.report_schedules';
  IF cur IS NULL OR coalesce(jsonb_array_length(cur -> 'items'), 0) = 0 THEN
    INSERT INTO public.settings (key, value, description, updated_at) VALUES
      ('pmo.report_schedules', '{"items":[
        {"id":"seed-weekly-pmo","name_en":"Weekly PMO status","name_ar":"حالة مكتب المشاريع الأسبوعية","cadence":"weekly","enabled":false,"recipients":[]},
        {"id":"seed-monthly-portfolio","name_en":"Monthly portfolio","name_ar":"المحفظة الشهرية","cadence":"monthly","enabled":false,"recipients":[]},
        {"id":"seed-quarterly-steering","name_en":"Quarterly steering pack","name_ar":"حزمة اللجنة التوجيهية ربع السنوية","cadence":"quarterly","enabled":false,"recipients":[]}]}'::jsonb,
       'PMO-16 example schedules (disabled).', now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
      WHERE coalesce(jsonb_array_length(public.settings.value -> 'items'),0) = 0;
  END IF;
  IF to_regclass('public.report_packs') IS NOT NULL THEN
    EXECUTE 'INSERT INTO public.report_packs (name) SELECT v FROM (VALUES (''Weekly PMO status''),(''Monthly portfolio''),(''Quarterly steering pack'')) s(v) WHERE NOT EXISTS (SELECT 1 FROM public.report_packs)';
  END IF;
EXCEPTION WHEN OTHERS THEN NULL; -- pack shape differs per install; schedules above still land
END $$;

CREATE OR REPLACE FUNCTION public.wbs_templates_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('code',t.code,'name_en',t.name_en,'name_ar',t.name_ar,
    'nodes',(SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.sort_order),'[]'::jsonb)
               FROM public.wbs_template_nodes n WHERE n.template_code=t.code)) ORDER BY t.code),'[]'::jsonb)
  FROM public.wbs_templates t WHERE t.is_active
$$;
CREATE OR REPLACE FUNCTION public.pmo_content_library_json(p_kind text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.kind, c.title_en),'[]'::jsonb)
  FROM public.pmo_content_library c
  WHERE NOT c.is_archived AND (p_kind IS NULL OR c.kind = p_kind)
$$;
