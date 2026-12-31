-- 202612311830_dom21_wbs_template_apply (DOM-21): applying a WBS template
-- creates a real dated tree. Distinct content per template type (parent,
-- predecessors, durations), one definer door wbs_template_apply(site,
-- template, start_date, reason) checking the WBS write scope/region,
-- idempotent per site+template (a second apply is refused, never a silent
-- created:0), plus an admin template editor door. Mirror: db/sql identical.
DELETE FROM public.wbs_template_nodes
 WHERE template_code IN ('greenfield_tower','rooftop','fibre_route','site_upgrade','dismantle','om_contract');
INSERT INTO public.wbs_template_nodes
  (template_code,parent_code,node_code,kind,name_en,name_ar,dictionary,acceptance,duration_days,raci_role,predecessors,sort_order) VALUES
 ('greenfield_tower',NULL,'root','work_package','Greenfield tower build','إنشاء برج جديد','Whole greenfield build.','FAC signed.',1,'project_manager','{}',0),
 ('greenfield_tower','root','acquisition','milestone','Site acquisition','استحواذ الموقع','Land/lease secured.','Lease signed.',30,'project_manager','{}',1),
 ('greenfield_tower','root','design','work_package','Design','التصميم','Civil and RF design.','Design approved.',20,'engineer',ARRAY['acquisition'],2),
 ('greenfield_tower','root','civil','work_package','Civil works','الأعمال المدنية','Foundations and shelter.','Civil accepted.',45,'contractor',ARRAY['design'],3),
 ('greenfield_tower','root','tower','work_package','Tower erection','تركيب البرج','Steel erected.','Torque report.',20,'contractor',ARRAY['civil'],4),
 ('greenfield_tower','root','installation','work_package','Equipment installation','تركيب المعدات','RAN and power installed.','Install checklist.',25,'contractor',ARRAY['tower'],5),
 ('greenfield_tower','root','rfc','milestone','Ready for commissioning','جاهز للتشغيل التجريبي','Ready to commission.','RFC signed.',5,'engineer',ARRAY['installation'],6),
 ('greenfield_tower','root','rfi','milestone','Ready for integration','جاهز للتكامل','Ready to integrate.','RFI signed.',5,'engineer',ARRAY['rfc'],7),
 ('greenfield_tower','root','on_air','milestone','On air','في الخدمة','Site on air.','On-air report.',3,'project_manager',ARRAY['rfi'],8),
 ('greenfield_tower','root','pac','milestone','Provisional acceptance','القبول المؤقت','PAC.','PAC signed.',10,'pmo',ARRAY['on_air'],9),
 ('greenfield_tower','root','fac','milestone','Final acceptance','القبول النهائي','FAC.','FAC signed.',15,'pmo',ARRAY['pac'],10),
 ('rooftop',NULL,'root','work_package','Rooftop build','إنشاء موقع سطح','Whole rooftop build.','PAC signed.',1,'project_manager','{}',0),
 ('rooftop','root','survey','work_package','Site survey','مسح الموقع','Survey and photos.','Survey report.',7,'engineer','{}',1),
 ('rooftop','root','structural','work_package','Structural check','الفحص الإنشائي','Load check.','Structural approval.',10,'engineer',ARRAY['survey'],2),
 ('rooftop','root','lease','milestone','Lease signed','توقيع الإيجار','Rooftop lease.','Lease signed.',15,'project_manager',ARRAY['structural'],3),
 ('rooftop','root','installation','work_package','Equipment installation','تركيب المعدات','Mounts, antennas, RAN.','Install checklist.',15,'contractor',ARRAY['lease'],4),
 ('rooftop','root','rfc','milestone','Ready for commissioning','جاهز للتشغيل التجريبي','Ready to commission.','RFC signed.',4,'engineer',ARRAY['installation'],5),
 ('rooftop','root','rfi','milestone','Ready for integration','جاهز للتكامل','Ready to integrate.','RFI signed.',4,'engineer',ARRAY['rfc'],6),
 ('rooftop','root','on_air','milestone','On air','في الخدمة','Site on air.','On-air report.',3,'project_manager',ARRAY['rfi'],7),
 ('rooftop','root','pac','milestone','Provisional acceptance','القبول المؤقت','PAC.','PAC signed.',10,'pmo',ARRAY['on_air'],8),
 ('fibre_route',NULL,'root','work_package','Fibre route build','إنشاء مسار ألياف','Whole fibre route.','Handover signed.',1,'project_manager','{}',0),
 ('fibre_route','root','route_survey','work_package','Route survey','مسح المسار','Route walked and marked.','Survey report.',10,'engineer','{}',1),
 ('fibre_route','root','permits','milestone','Permits','التصاريح','Municipal permits.','Permits issued.',20,'project_manager',ARRAY['route_survey'],2),
 ('fibre_route','root','trenching','work_package','Trenching','الحفر','Trench dug.','Trench inspection.',30,'contractor',ARRAY['permits'],3),
 ('fibre_route','root','duct','work_package','Duct laying','مد القنوات','Ducts and chambers.','Duct test.',15,'contractor',ARRAY['trenching'],4),
 ('fibre_route','root','blowing','work_package','Fibre blowing','نفخ الألياف','Cable blown.','Blowing report.',10,'contractor',ARRAY['duct'],5),
 ('fibre_route','root','splicing','work_package','Splicing','اللحام','Splices done.','Splice records.',8,'engineer',ARRAY['blowing'],6),
 ('fibre_route','root','testing','milestone','OTDR testing','اختبار OTDR','Loss within budget.','OTDR traces.',5,'engineer',ARRAY['splicing'],7),
 ('fibre_route','root','handover','milestone','Handover','التسليم','Route handed over.','Handover signed.',5,'pmo',ARRAY['testing'],8),
 ('site_upgrade',NULL,'root','work_package','Site upgrade','ترقية موقع','Whole upgrade.','PAC signed.',1,'project_manager','{}',0),
 ('site_upgrade','root','audit','work_package','Site audit','تدقيق الموقع','Existing kit audited.','Audit report.',7,'engineer','{}',1),
 ('site_upgrade','root','design','work_package','Upgrade design','تصميم الترقية','Swap design.','Design approved.',10,'engineer',ARRAY['audit'],2),
 ('site_upgrade','root','swap','work_package','Equipment swap','استبدال المعدات','Old out, new in.','Swap checklist.',12,'contractor',ARRAY['design'],3),
 ('site_upgrade','root','integration','milestone','Integration','التكامل','Integrated and tested.','Integration report.',5,'engineer',ARRAY['swap'],4),
 ('site_upgrade','root','optimization','work_package','Optimisation','التحسين','RF optimisation.','KPI report.',10,'engineer',ARRAY['integration'],5),
 ('site_upgrade','root','pac','milestone','Provisional acceptance','القبول المؤقت','PAC.','PAC signed.',10,'pmo',ARRAY['optimization'],6),
 ('dismantle',NULL,'root','work_package','Dismantle','تفكيك','Whole dismantle.','Closure signed.',1,'project_manager','{}',0),
 ('dismantle','root','inventory','work_package','Inventory','الجرد','Kit inventoried.','Inventory list.',5,'engineer','{}',1),
 ('dismantle','root','disconnect','milestone','Disconnect','الفصل','Power and traffic off.','Disconnect note.',3,'engineer',ARRAY['inventory'],2),
 ('dismantle','root','removal','work_package','Removal','الإزالة','Kit removed.','Removal photos.',15,'contractor',ARRAY['disconnect'],3),
 ('dismantle','root','transport','work_package','Transport to warehouse','النقل إلى المخزن','Kit returned.','Warehouse receipt.',5,'contractor',ARRAY['removal'],4),
 ('dismantle','root','site_restore','work_package','Site restoration','إعادة تأهيل الموقع','Site restored.','Restoration photos.',10,'contractor',ARRAY['transport'],5),
 ('dismantle','root','closure','milestone','Closure','الإغلاق','Lease closed.','Closure signed.',5,'pmo',ARRAY['site_restore'],6),
 ('om_contract',NULL,'root','work_package','O&M contract','عقد تشغيل وصيانة','Whole O&M term.','Renewal decided.',1,'project_manager','{}',0),
 ('om_contract','root','onboarding','work_package','Onboarding','التهيئة','Sites taken over.','Takeover list.',15,'project_manager','{}',1),
 ('om_contract','root','preventive','work_package','Preventive maintenance','الصيانة الوقائية','PM cycle.','PM reports.',90,'contractor',ARRAY['onboarding'],2),
 ('om_contract','root','corrective','work_package','Corrective maintenance','الصيانة التصحيحية','Faults cleared.','SLA report.',90,'contractor',ARRAY['preventive'],3),
 ('om_contract','root','spares','work_package','Spares replenishment','تجديد قطع الغيار','Spares stocked.','Stock report.',30,'contractor',ARRAY['corrective'],4),
 ('om_contract','root','reporting','milestone','Contract reporting','تقارير العقد','Periodic report.','Report accepted.',10,'pmo',ARRAY['spares'],5),
 ('om_contract','root','renewal','milestone','Renewal decision','قرار التجديد','Renew or exit.','Decision signed.',10,'project_manager',ARRAY['reporting'],6)
ON CONFLICT (template_code, node_code) DO UPDATE SET
  parent_code=EXCLUDED.parent_code, kind=EXCLUDED.kind, name_en=EXCLUDED.name_en,
  name_ar=EXCLUDED.name_ar, dictionary=EXCLUDED.dictionary, acceptance=EXCLUDED.acceptance,
  duration_days=EXCLUDED.duration_days, raci_role=EXCLUDED.raci_role,
  predecessors=EXCLUDED.predecessors, sort_order=EXCLUDED.sort_order;

CREATE OR REPLACE FUNCTION public.wbs_template_apply(p_site uuid, p_template text, p_start date, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor(); regs int[]; s public.sites%ROWTYPE;
  tpl public.wbs_templates%ROWTYPE; n record; start_d date := coalesce(p_start, current_date);
  ids jsonb := '{}'::jsonb; fins jsonb := '{}'::jsonb; created int := 0;
  nstart date; nfin date; pred text; root_id uuid; total int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF char_length(btrim(coalesce(p_reason,''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/reason','required','A reason of at least 3 characters.')));
  END IF;
  regs := public.pmo_wbs_scope(true);
  SELECT * INTO s FROM public.sites WHERE id = p_site AND is_active AND overall_status IS DISTINCT FROM 'cancelled';
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO tpl FROM public.wbs_templates WHERE code = p_template AND is_active;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.wbs_template_nodes WHERE template_code = p_template) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/template_code','empty','This template has no nodes; nothing was created.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_wbs_nodes
              WHERE site_id = p_site AND removed_at IS NULL
                AND (code = p_template OR code LIKE p_template || '.%')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/template_code','duplicate','This template was already applied to this site.')));
  END IF;
  SELECT coalesce(sum(duration_days),1) INTO total FROM public.wbs_template_nodes
   WHERE template_code = p_template AND parent_code IS NOT NULL;
  FOR n IN SELECT * FROM public.wbs_template_nodes WHERE template_code = p_template ORDER BY sort_order, node_code LOOP
    nstart := start_d;
    FOREACH pred IN ARRAY coalesce(n.predecessors, '{}'::text[]) LOOP
      IF fins ? pred THEN nstart := greatest(nstart, ((fins ->> pred)::date) + 1); END IF;
    END LOOP;
    IF n.parent_code IS NULL THEN
      nstart := start_d;
      nfin := public.cal_add_workdays(start_d, greatest(total,1) - 1, public.cal_default());
      INSERT INTO public.pmo_wbs_nodes (site_id,parent_id,code,name,name_ar,milestone_code,
        planned_start,planned_finish,duration_days,created_by,updated_by)
      VALUES (p_site,NULL,p_template,left(n.name_en,120),left(n.name_ar,120),NULL,
        nstart,nfin,greatest(total,1),actor,actor)
      RETURNING id INTO root_id;
      ids := ids || jsonb_build_object(n.node_code, root_id);
    ELSE
      nfin := public.cal_add_workdays(nstart, n.duration_days - 1, public.cal_default());
      INSERT INTO public.pmo_wbs_nodes (site_id,parent_id,code,name,name_ar,milestone_code,
        planned_start,planned_finish,duration_days,created_by,updated_by)
      VALUES (p_site, nullif(ids ->> n.parent_code,'')::uuid,
        left(p_template || '.' || n.node_code,40), left(n.name_en,120), left(n.name_ar,120),
        CASE WHEN n.kind = 'milestone' THEN left(n.node_code,60) END,
        nstart,nfin,n.duration_days,actor,actor)
      RETURNING id INTO root_id;
      ids := ids || jsonb_build_object(n.node_code, root_id);
      FOREACH pred IN ARRAY coalesce(n.predecessors, '{}'::text[]) LOOP
        IF ids ? pred THEN
          INSERT INTO public.pmo_wbs_dependencies (from_node_id,to_node_id,kind,lag_days,created_by,updated_by)
          VALUES ((ids ->> pred)::uuid, root_id, 'FS', 0, actor, actor)
          ON CONFLICT DO NOTHING;
        END IF;
      END LOOP;
    END IF;
    fins := fins || jsonb_build_object(n.node_code, nfin);
    created := created + 1;
  END LOOP;
  IF created = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/template_code','empty','This template has no nodes; nothing was created.')));
  END IF;
  PERFORM public.log_audit_write('wbs_template_apply','site',p_site::text,NULL,
    jsonb_build_object('template_code',p_template,'created',created,'start_date',start_d),
    NULL,NULL,p_reason);
  RETURN jsonb_build_object('template_code',p_template,'site_id',p_site,'created',created,
    'start_date',start_d,'root_id',ids ->> 'root');
END $$;

CREATE OR REPLACE FUNCTION public.wbs_template_save(p_code text, p_body jsonb, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); node jsonb; cnt int := 0;
BEGIN
  IF actor IS NULL OR NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF char_length(btrim(coalesce(p_reason,''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/reason','required','A reason of at least 3 characters.')));
  END IF;
  IF p_code !~ '^[a-z][a-z0-9_]{1,40}$' OR jsonb_typeof(p_body -> 'nodes') <> 'array'
     OR jsonb_array_length(p_body -> 'nodes') = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/nodes','required','A template needs at least one node.')));
  END IF;
  INSERT INTO public.wbs_templates (code,name_en,name_ar,is_active)
  VALUES (p_code, left(coalesce(nullif(btrim(p_body ->> 'name_en'),''),p_code),200),
          left(coalesce(nullif(btrim(p_body ->> 'name_ar'),''),p_code),200),
          coalesce((p_body ->> 'is_active')::boolean,true))
  ON CONFLICT (code) DO UPDATE SET name_en=EXCLUDED.name_en, name_ar=EXCLUDED.name_ar,
    is_active=EXCLUDED.is_active;
  DELETE FROM public.wbs_template_nodes WHERE template_code = p_code;
  FOR node IN SELECT value FROM jsonb_array_elements(p_body -> 'nodes') LOOP
    INSERT INTO public.wbs_template_nodes (template_code,parent_code,node_code,kind,name_en,name_ar,
      dictionary,acceptance,duration_days,raci_role,predecessors,sort_order)
    VALUES (p_code, nullif(node ->> 'parent_code',''), node ->> 'node_code',
      coalesce(nullif(node ->> 'kind',''),'work_package'),
      left(coalesce(nullif(btrim(node ->> 'name_en'),''),node ->> 'node_code'),200),
      left(coalesce(nullif(btrim(node ->> 'name_ar'),''),node ->> 'node_code'),200),
      node ->> 'dictionary', node ->> 'acceptance',
      least(greatest(coalesce((node ->> 'duration_days')::int,1),1),3650),
      node ->> 'raci_role',
      coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(node -> 'predecessors','[]'::jsonb))),'{}'),
      coalesce((node ->> 'sort_order')::int, cnt));
    cnt := cnt + 1;
  END LOOP;
  PERFORM public.log_audit_write('wbs_template_save','wbs_template',p_code,NULL,
    jsonb_build_object('nodes',cnt),NULL,NULL,p_reason);
  RETURN jsonb_build_object('code',p_code,'nodes',cnt);
END $$;

DO $$
DECLARE r text; sig text;
BEGIN
  FOREACH sig IN ARRAY ARRAY['public.wbs_template_apply(uuid,text,date,text)',
                             'public.wbs_template_save(text,jsonb,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', sig);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', sig, r);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', sig);
    END IF;
  END LOOP;
END $$;

-- DOM-21 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['wbs_template_apply','wbs_template_save'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['wbs_template_apply','wbs_template_save'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
