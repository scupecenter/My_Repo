-- 202612311850_dom17_quorum_gate_editor (DOM-17, depends DOM-01/02/04):
-- policies become listable through approval_quorum_policies_json (the
-- GET /approval-quorum/policies door; before this the route answered
-- 405 and the policy form could not be built from real rows), and every
-- gate preset carries entry/exit evidence rows so loading a preset can
-- never create a gate without an evidence rule. Activation stays in
-- Settings > Workflow > Stage gates (advanced_ops approval_quorum
-- switch); no manual SQL, shell or environment step. Mirror: db/sql
-- byte-identical.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.approval_quorum_policies_json(p_area text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', p.id, 'area', p.area, 'register_key', p.register_key,
      'branch_key', p.branch_key, 'parallel_group', p.parallel_group,
      'name_en', p.name_en, 'name_ar', p.name_ar,
      'quorum_n', p.quorum_n, 'quorum_m', p.quorum_m, 'reject_n', p.reject_n,
      'value_field', p.value_field, 'value_min', p.value_min,
      'value_max', p.value_max, 'currency', p.currency,
      'eligible_user_ids', to_jsonb(p.eligible_user_ids),
      'eligible_voters', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', u.id, 'name', u.display_name)
                         ORDER BY u.display_name)
        FROM public.users u WHERE u.id = ANY (p.eligible_user_ids)), '[]'::jsonb),
      'is_active', p.is_active, 'created_at', p.created_at, 'updated_at', p.updated_at)
      ORDER BY p.area, p.name_en, p.id)
    FROM public.approval_quorum_policies p
    WHERE p_area IS NULL OR p.area = p_area), '[]'::jsonb));
END $$;

-- Presets with evidence rows: each preset gate names the entry evidence
-- a decision must present and the exit evidence it must leave behind.
UPDATE public.pmo_gate_presets SET gates = '[
 {"gate_key":"initiate","name_en":"Initiate","name_ar":"البدء","entry_evidence":[{"key":"business_case","label_en":"Business case","label_ar":"مبررات المشروع"}],"exit_evidence":[{"key":"charter_signed","label_en":"Charter signed","label_ar":"ميثاق موقع"}]},
 {"gate_key":"plan","name_en":"Plan","name_ar":"التخطيط","entry_evidence":[{"key":"charter_signed","label_en":"Charter signed","label_ar":"ميثاق موقع"}],"exit_evidence":[{"key":"plan_approved","label_en":"Plan approved","label_ar":"خطة معتمدة"},{"key":"budget_baseline","label_en":"Budget baseline","label_ar":"خط أساس الميزانية"}]},
 {"gate_key":"execute","name_en":"Execute","name_ar":"التنفيذ","entry_evidence":[{"key":"plan_approved","label_en":"Plan approved","label_ar":"خطة معتمدة"}],"exit_evidence":[{"key":"deliverables_accepted","label_en":"Deliverables accepted","label_ar":"مخرجات مقبولة"}]},
 {"gate_key":"monitor","name_en":"Monitor","name_ar":"المراقبة","entry_evidence":[{"key":"progress_report","label_en":"Progress report","label_ar":"تقرير تقدم"}],"exit_evidence":[{"key":"variance_reviewed","label_en":"Variance reviewed","label_ar":"انحراف مراجع"}]},
 {"gate_key":"close","name_en":"Close","name_ar":"الإغلاق","entry_evidence":[{"key":"deliverables_accepted","label_en":"Deliverables accepted","label_ar":"مخرجات مقبولة"}],"exit_evidence":[{"key":"lessons_learned","label_en":"Lessons learned","label_ar":"دروس مستفادة"},{"key":"benefits_handover","label_en":"Benefits handover","label_ar":"تسليم المنافع"}]}
]'::jsonb WHERE code = 'pmi5';
UPDATE public.pmo_gate_presets SET gates = '[
 {"gate_key":"starting_up","name_en":"Starting up","name_ar":"التهيئة","entry_evidence":[{"key":"mandate","label_en":"Project mandate","label_ar":"تفويض المشروع"}],"exit_evidence":[{"key":"brief_approved","label_en":"Project brief approved","label_ar":"موجز مشروع معتمد"}]},
 {"gate_key":"initiating","name_en":"Initiating","name_ar":"البدء","entry_evidence":[{"key":"brief_approved","label_en":"Project brief approved","label_ar":"موجز مشروع معتمد"}],"exit_evidence":[{"key":"pid_approved","label_en":"PID approved","label_ar":"وثيقة بدء معتمدة"}]},
 {"gate_key":"delivery","name_en":"Delivery","name_ar":"التسليم","entry_evidence":[{"key":"pid_approved","label_en":"PID approved","label_ar":"وثيقة بدء معتمدة"}],"exit_evidence":[{"key":"products_accepted","label_en":"Products accepted","label_ar":"منتجات مقبولة"}]},
 {"gate_key":"closing","name_en":"Closing","name_ar":"الإغلاق","entry_evidence":[{"key":"products_accepted","label_en":"Products accepted","label_ar":"منتجات مقبولة"}],"exit_evidence":[{"key":"closure_report","label_en":"Closure report","label_ar":"تقرير إغلاق"}]}
]'::jsonb WHERE code = 'prince2';
UPDATE public.pmo_gate_presets SET gates = '[
 {"gate_key":"site_acquisition","name_en":"Site acquisition","name_ar":"استحواذ الموقع","entry_evidence":[{"key":"site_survey","label_en":"Site survey","label_ar":"مسح الموقع"}],"exit_evidence":[{"key":"lease_signed","label_en":"Lease signed","label_ar":"عقد إيجار موقع"}]},
 {"gate_key":"rfc","name_en":"RFC","name_ar":"جاهز للتشغيل التجريبي","entry_evidence":[{"key":"lease_signed","label_en":"Lease signed","label_ar":"عقد إيجار موقع"},{"key":"design_approved","label_en":"Design approved","label_ar":"تصميم معتمد"}],"exit_evidence":[{"key":"civil_complete","label_en":"Civil works complete","label_ar":"أعمال مدنية مكتملة"}]},
 {"gate_key":"rfi","name_en":"RFI","name_ar":"جاهز للتكامل","entry_evidence":[{"key":"civil_complete","label_en":"Civil works complete","label_ar":"أعمال مدنية مكتملة"}],"exit_evidence":[{"key":"equipment_installed","label_en":"Equipment installed","label_ar":"معدات مركبة"}]},
 {"gate_key":"on_air","name_en":"On-Air","name_ar":"في الخدمة","entry_evidence":[{"key":"equipment_installed","label_en":"Equipment installed","label_ar":"معدات مركبة"},{"key":"integration_test","label_en":"Integration test passed","label_ar":"اختبار تكامل ناجح"}],"exit_evidence":[{"key":"kpi_baseline","label_en":"KPI baseline recorded","label_ar":"خط أساس مؤشرات مسجل"}]},
 {"gate_key":"pac","name_en":"PAC","name_ar":"القبول المؤقت","entry_evidence":[{"key":"kpi_baseline","label_en":"KPI baseline recorded","label_ar":"خط أساس مؤشرات مسجل"}],"exit_evidence":[{"key":"pac_certificate","label_en":"PAC certificate","label_ar":"شهادة قبول مؤقت"}]},
 {"gate_key":"fac","name_en":"FAC","name_ar":"القبول النهائي","entry_evidence":[{"key":"pac_certificate","label_en":"PAC certificate","label_ar":"شهادة قبول مؤقت"}],"exit_evidence":[{"key":"fac_certificate","label_en":"FAC certificate","label_ar":"شهادة قبول نهائي"},{"key":"as_built_docs","label_en":"As-built documents","label_ar":"وثائق كما نُفذ"}]}
]'::jsonb WHERE code = 'telecom_rollout';

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['approval_quorum_policies_json(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- DOM-17 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['approval_quorum_policies_json'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['approval_quorum_policies_json'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
