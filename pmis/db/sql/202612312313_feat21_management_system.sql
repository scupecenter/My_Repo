-- 202612312313_feat21_management_system (FEAT-21): management system:
-- audit programme, findings, obligations and management review.
-- Registers audit_programme (period, scope, practice area, lead, status),
-- audit_findings (audit, clause text typed by the user, grade, NCR link,
-- due, effectiveness), compliance_obligations (source, requirement,
-- owner, control, evidence, next check) and management_reviews (date,
-- inputs, decisions, actions). Checklists reuse field_forms by id.
-- A finding creates an NCR and a task action; overdue escalates in the
-- dashboard ladder; the review pack is generated in one call from KPI,
-- NCR, incidents, risks and complaints counts when those tables exist;
-- an obligation check pulls its evidence reference from the system.
-- An auditor cannot audit their own unit; a finding closes only after an
-- effectiveness check. The client's own standard texts are loaded by the
-- client into clause_text; no copied standard text ships here.
-- Settings ims.programme OFF by default; roles QUALITY_MANAGER,
-- HSE_MANAGER, RISK_MANAGER, QA_ASSURANCE. Depends: none.
-- Mirror: apps/api/prisma/migrations/202612312313_feat21_management_system/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.audit_programme (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  period_from date, period_to date,
  scope text NOT NULL DEFAULT '', practice_area text NOT NULL DEFAULT '',
  lead_auditor_id uuid, lead_unit text NOT NULL DEFAULT '',
  auditee_unit text NOT NULL DEFAULT '',
  checklist_form_id uuid,
  planned_at date,
  status text NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','in_progress','done','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_to IS NULL OR period_from IS NULL OR period_to >= period_from));
CREATE TABLE IF NOT EXISTS public.audit_findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  programme_id uuid REFERENCES public.audit_programme(id) ON DELETE SET NULL,
  clause_text text NOT NULL DEFAULT '',
  clause_ref text NOT NULL DEFAULT '',
  grade text NOT NULL DEFAULT 'minor'
    CHECK (grade IN ('major','minor','observation','opportunity')),
  description text NOT NULL DEFAULT '',
  ncr_record_id uuid, task_ref text,
  owner_id uuid, due_at date,
  state text NOT NULL DEFAULT 'open'
    CHECK (state IN ('open','action','effectiveness','closed')),
  corrective_action text, effectiveness_result text
    CHECK (effectiveness_result IS NULL OR effectiveness_result IN ('pass','fail')),
  effectiveness_by uuid, effectiveness_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.ims_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  finding_id uuid REFERENCES public.audit_findings(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('ncr','task')),
  title text NOT NULL, owner_id uuid, due_at date,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','done','overdue')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.compliance_obligations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  source text NOT NULL DEFAULT '', requirement text NOT NULL DEFAULT '',
  owner_id uuid, control_text text NOT NULL DEFAULT '',
  evidence_source text NOT NULL DEFAULT 'manual',
  evidence_ref text, interval_days int NOT NULL DEFAULT 90 CHECK (interval_days > 0),
  last_checked_at date, next_check_at date,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','overdue','closed')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.management_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE, review_date date NOT NULL DEFAULT current_date,
  chair_id uuid, inputs jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(inputs) = 'object'),
  decisions text NOT NULL DEFAULT '', actions jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(actions) = 'array'),
  pack jsonb, pack_generated_at timestamptz,
  status text NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','held','closed')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());

CREATE OR REPLACE FUNCTION public.ims_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('ims.programme');
BEGIN
  RETURN '{"enabled":false,"areas":["quality","safety","security","asset"],"grades":["major","minor","observation","opportunity"],"answer_due_days":30,"auditor_independence":true,"roles":["QUALITY_MANAGER","HSE_MANAGER","RISK_MANAGER","QA_ASSURANCE"]}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.ims_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.ims_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.audit_programme_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: quality door, audited; auditor independence enforced.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ims_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce((public.ims_cfg() ->> 'auditor_independence')::boolean, true)
     AND lower(btrim(coalesce(p ->> 'lead_unit',''))) <> ''
     AND lower(btrim(coalesce(p ->> 'lead_unit','')))
       = lower(btrim(coalesce(p ->> 'auditee_unit',''))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'An auditor cannot audit their own unit.'));
  END IF;
  INSERT INTO public.audit_programme
    (code, period_from, period_to, scope, practice_area, lead_auditor_id,
     lead_unit, auditee_unit, checklist_form_id, planned_at, status)
  VALUES (coalesce(p ->> 'code', 'AUD-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    nullif(p ->> 'period_from','')::date, nullif(p ->> 'period_to','')::date,
    coalesce(p ->> 'scope',''), coalesce(p ->> 'practice_area',''),
    nullif(p ->> 'lead_auditor_id','')::uuid, coalesce(p ->> 'lead_unit',''),
    coalesce(p ->> 'auditee_unit',''), nullif(p ->> 'checklist_form_id','')::uuid,
    nullif(p ->> 'planned_at','')::date, coalesce(p ->> 'status','planned'))
  ON CONFLICT (code) DO UPDATE SET period_from = EXCLUDED.period_from,
    period_to = EXCLUDED.period_to, scope = EXCLUDED.scope,
    practice_area = EXCLUDED.practice_area, lead_auditor_id = EXCLUDED.lead_auditor_id,
    lead_unit = EXCLUDED.lead_unit, auditee_unit = EXCLUDED.auditee_unit,
    checklist_form_id = EXCLUDED.checklist_form_id, planned_at = EXCLUDED.planned_at,
    status = EXCLUDED.status, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.audit_programme x WHERE x.id = v_id);
END $$;

-- A finding creates one NCR action and one task action, linked back.
CREATE OR REPLACE FUNCTION public.audit_finding_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: quality door, audited.
DECLARE v_id uuid; v_new boolean;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ims_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.audit_findings
    (code, programme_id, clause_text, clause_ref, grade, description,
     ncr_record_id, owner_id, due_at, state, corrective_action)
  VALUES (coalesce(p ->> 'code', 'FND-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    nullif(p ->> 'programme_id','')::uuid, coalesce(p ->> 'clause_text',''),
    coalesce(p ->> 'clause_ref',''), coalesce(p ->> 'grade','minor'),
    coalesce(p ->> 'description',''), nullif(p ->> 'ncr_record_id','')::uuid,
    nullif(p ->> 'owner_id','')::uuid,
    coalesce(nullif(p ->> 'due_at','')::date,
      current_date + coalesce((public.ims_cfg() ->> 'answer_due_days')::int, 30)),
    coalesce(p ->> 'state','open'), p ->> 'corrective_action')
  ON CONFLICT (code) DO UPDATE SET programme_id = EXCLUDED.programme_id,
    clause_text = EXCLUDED.clause_text, clause_ref = EXCLUDED.clause_ref,
    grade = EXCLUDED.grade, description = EXCLUDED.description,
    owner_id = EXCLUDED.owner_id, due_at = EXCLUDED.due_at,
    corrective_action = EXCLUDED.corrective_action, updated_at = now()
  RETURNING id, (xmax = 0) INTO v_id, v_new;
  IF v_new THEN
    INSERT INTO public.ims_actions (finding_id, kind, title, owner_id, due_at)
    VALUES (v_id, 'ncr', 'NCR for finding ' || coalesce(p ->> 'code', v_id::text),
      nullif(p ->> 'owner_id','')::uuid,
      coalesce(nullif(p ->> 'due_at','')::date, current_date + 30)),
      (v_id, 'task', 'Corrective action for finding ' || coalesce(p ->> 'code', v_id::text),
      nullif(p ->> 'owner_id','')::uuid,
      coalesce(nullif(p ->> 'due_at','')::date, current_date + 30));
    UPDATE public.audit_findings SET task_ref = 'ims_actions:' || v_id::text
     WHERE id = v_id;
  END IF;
  RETURN public.audit_finding_json(v_id);
END $$;

CREATE OR REPLACE FUNCTION public.audit_finding_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: quality read door.
BEGIN
  RETURN (SELECT to_jsonb(f) || jsonb_build_object(
      'actions', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.kind)
        FROM public.ims_actions a WHERE a.finding_id = f.id), '[]'::jsonb),
      'overdue', (f.state <> 'closed' AND f.due_at < current_date),
      'escalation_level', CASE WHEN f.state = 'closed' THEN 0
        WHEN f.due_at < current_date - 30 THEN 3
        WHEN f.due_at < current_date - 7 THEN 2
        WHEN f.due_at < current_date THEN 1 ELSE 0 END)
    FROM public.audit_findings f WHERE f.id = p_id);
END $$;

-- Close only after a passed effectiveness check by someone other than
-- the finding owner.
CREATE OR REPLACE FUNCTION public.audit_finding_close(p_id uuid, p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: quality approve door, audited.
DECLARE f record;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ims_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO f FROM public.audit_findings WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce(p ->> 'effectiveness_result', f.effectiveness_result) <> 'pass' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'A finding closes only after a passed effectiveness check.'));
  END IF;
  IF f.owner_id IS NOT NULL AND public.app_actor() = f.owner_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'The finding owner cannot check their own effectiveness.'));
  END IF;
  UPDATE public.audit_findings SET state = 'closed', effectiveness_result = 'pass',
    effectiveness_by = public.app_actor(), effectiveness_at = now(),
    corrective_action = coalesce(p ->> 'corrective_action', corrective_action),
    closed_at = now(), updated_at = now() WHERE id = p_id;
  UPDATE public.ims_actions SET state = 'done', updated_at = now()
   WHERE finding_id = p_id;
  RETURN public.audit_finding_json(p_id);
END $$;

CREATE OR REPLACE FUNCTION public.compliance_obligation_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: quality door, audited.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ims_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.compliance_obligations
    (code, source, requirement, owner_id, control_text, evidence_source,
     evidence_ref, interval_days, last_checked_at, next_check_at, state)
  VALUES (coalesce(p ->> 'code', 'OBL-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    coalesce(p ->> 'source',''), coalesce(p ->> 'requirement',''),
    nullif(p ->> 'owner_id','')::uuid, coalesce(p ->> 'control_text',''),
    coalesce(p ->> 'evidence_source','manual'), p ->> 'evidence_ref',
    coalesce(nullif(p ->> 'interval_days','')::int, 90),
    nullif(p ->> 'last_checked_at','')::date,
    coalesce(nullif(p ->> 'next_check_at','')::date,
      coalesce(nullif(p ->> 'last_checked_at','')::date, current_date)
        + coalesce(nullif(p ->> 'interval_days','')::int, 90)),
    coalesce(p ->> 'state','active'))
  ON CONFLICT (code) DO UPDATE SET source = EXCLUDED.source,
    requirement = EXCLUDED.requirement, owner_id = EXCLUDED.owner_id,
    control_text = EXCLUDED.control_text, evidence_source = EXCLUDED.evidence_source,
    evidence_ref = EXCLUDED.evidence_ref, interval_days = EXCLUDED.interval_days,
    next_check_at = EXCLUDED.next_check_at, state = EXCLUDED.state, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.compliance_obligations x WHERE x.id = v_id);
END $$;

-- Obligation check pulls evidence from the system where a source table
-- exists (access reviews, restore drills, audit programme), else the
-- recorded evidence reference stands.
CREATE OR REPLACE FUNCTION public.compliance_obligation_check(p_id uuid, p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: quality door, audited.
DECLARE o record; v_evidence text; v_count bigint;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ims_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO o FROM public.compliance_obligations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  v_evidence := coalesce(p ->> 'evidence_ref', o.evidence_ref);
  IF o.evidence_source = 'audit_programme' THEN
    SELECT count(*) INTO v_count FROM public.audit_programme WHERE status = 'done';
    v_evidence := 'audit_programme done=' || v_count;
  ELSIF o.evidence_source IN ('access_review','restore_drill')
        AND to_regclass('public.' || o.evidence_source || 's') IS NOT NULL THEN
    EXECUTE format('SELECT count(*) FROM public.%I', o.evidence_source || 's')
      INTO v_count;
    v_evidence := o.evidence_source || ' records=' || v_count;
  END IF;
  UPDATE public.compliance_obligations SET evidence_ref = v_evidence,
    last_checked_at = current_date,
    next_check_at = current_date + interval_days, state = 'active',
    updated_at = now() WHERE id = p_id;
  RETURN (SELECT to_jsonb(x) FROM public.compliance_obligations x WHERE x.id = p_id);
END $$;

CREATE OR REPLACE FUNCTION public.management_review_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: quality door, audited.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ims_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.management_reviews
    (code, review_date, chair_id, inputs, decisions, actions, status)
  VALUES (coalesce(p ->> 'code', 'MR-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    coalesce(nullif(p ->> 'review_date','')::date, current_date),
    nullif(p ->> 'chair_id','')::uuid, coalesce(p -> 'inputs', '{}'::jsonb),
    coalesce(p ->> 'decisions',''), coalesce(p -> 'actions', '[]'::jsonb),
    coalesce(p ->> 'status','planned'))
  ON CONFLICT (code) DO UPDATE SET review_date = EXCLUDED.review_date,
    chair_id = EXCLUDED.chair_id, inputs = EXCLUDED.inputs,
    decisions = EXCLUDED.decisions, actions = EXCLUDED.actions,
    status = EXCLUDED.status, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.management_reviews x WHERE x.id = v_id);
END $$;

-- One-click review pack from KPI, NCR, incidents, risks and complaints.
CREATE OR REPLACE FUNCTION public.management_review_pack(p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: quality door, audited.
DECLARE v_pack jsonb; v_incidents bigint := 0; v_risks bigint := 0; v_complaints bigint := 0;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ims_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF to_regclass('public.incidents') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.incidents' INTO v_incidents;
  END IF;
  IF to_regclass('public.risks') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.risks' INTO v_risks;
  END IF;
  IF to_regclass('public.complaints') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.complaints' INTO v_complaints;
  END IF;
  v_pack := jsonb_build_object(
    'generated_at', now(),
    'kpi', (public.ims_dashboard_json() -> 'kpi'),
    'ncr_open', (SELECT count(*) FROM public.ims_actions
                  WHERE kind = 'ncr' AND state = 'open'),
    'incidents', v_incidents, 'risks', v_risks, 'complaints', v_complaints,
    'findings_by_grade', coalesce((SELECT jsonb_object_agg(grade, n) FROM (
        SELECT grade, count(*) AS n FROM public.audit_findings GROUP BY grade) g),
      '{}'::jsonb),
    'obligations_overdue', (SELECT count(*) FROM public.compliance_obligations
                             WHERE next_check_at < current_date AND state <> 'closed'),
    'audits_done', (SELECT count(*) FROM public.audit_programme WHERE status = 'done'));
  UPDATE public.management_reviews SET pack = v_pack, pack_generated_at = now(),
    inputs = inputs || v_pack, updated_at = now() WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN (SELECT to_jsonb(x) FROM public.management_reviews x WHERE x.id = p_id);
END $$;

CREATE OR REPLACE FUNCTION public.ims_dashboard_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: quality read door; overdue escalation ladder included.
BEGIN
  RETURN jsonb_build_object(
    'settings', public.ims_cfg(),
    'programme', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.planned_at NULLS LAST)
      FROM public.audit_programme x), '[]'::jsonb),
    'findings', coalesce((SELECT jsonb_agg(public.audit_finding_json(f.id)
        ORDER BY f.due_at NULLS LAST) FROM public.audit_findings f), '[]'::jsonb),
    'obligations', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.next_check_at NULLS LAST)
      FROM public.compliance_obligations x), '[]'::jsonb),
    'reviews', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.review_date DESC)
      FROM public.management_reviews x), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'audits_on_plan', (SELECT count(*) FROM public.audit_programme
                          WHERE status = 'done' OR planned_at >= current_date),
      'audits_total', (SELECT count(*) FROM public.audit_programme),
      'findings_overdue', (SELECT count(*) FROM public.audit_findings
                            WHERE state <> 'closed' AND due_at < current_date),
      'repeat_findings', (SELECT count(*) FROM (
          SELECT clause_ref FROM public.audit_findings
           WHERE clause_ref <> '' GROUP BY clause_ref HAVING count(*) > 1) r),
      'obligations_overdue', (SELECT count(*) FROM public.compliance_obligations
                               WHERE next_check_at < current_date AND state <> 'closed')));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['audit_programme','audit_findings','ims_actions','compliance_obligations','management_reviews'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('ims.programme','quality','object',
   '{"enabled":false,"areas":["quality","safety","security","asset"],"grades":["major","minor","observation","opportunity"],"answer_due_days":30,"auditor_independence":true,"roles":["QUALITY_MANAGER","HSE_MANAGER","RISK_MANAGER","QA_ASSURANCE"]}'::jsonb,
   NULL,'/settings/quality/ims',
   'Management system audit programme areas, finding grades, answer days and auditor independence rule.',
   '202612312313 FEAT-21',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"quality/ims","label_en":"Management system","label_ar":"نظام الإدارة","order":48}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/registers/quality","en":"Quality","ar":"الجودة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ims_cfg()','ims_gate(boolean)','audit_programme_save(jsonb,text)','audit_finding_save(jsonb,text)','audit_finding_json(uuid)','audit_finding_close(uuid,jsonb,text)','compliance_obligation_save(jsonb,text)','compliance_obligation_check(uuid,jsonb,text)','management_review_save(jsonb,text)','management_review_pack(uuid,text)','ims_dashboard_json()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
