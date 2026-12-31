-- 202612312312_feat17_controlled_drawings (FEAT-17): controlled drawings:
-- revision, suitability and transmittals. document_files gains
-- revision_code, suitability_code, discipline and originator_party_id
-- (the file guard is widened only for these four control columns, the
-- reset path preserved); Suitability and Discipline lists are tables;
-- transmittals with items (file, revision, purpose) and receipts (party,
-- received_at, answer) prove who received which revision. Approving a
-- revision creates a transmittal to parties holding the older one, who
-- must confirm; opening a superseded revision shows the banner flag; an
-- open RFI blocks "for construction"; as-built approval closes the design
-- set; overdue answers escalate in the register KPI. QR payload on prints
-- checks the revision. Settings documents.control OFF by default; roles
-- DESIGN_ENG, QUALITY_MANAGER and the contractor portal in settings.
-- Depends #1921 transmittals, #4513 RFI/submittal, #3801 naming, #1923
-- mark-up (carriers read when merged; this carrier is self-contained).
-- Mirror: apps/api/prisma/migrations/202612312312_feat17_controlled_drawings/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

ALTER TABLE public.document_files
  ADD COLUMN IF NOT EXISTS revision_code text,
  ADD COLUMN IF NOT EXISTS suitability_code text,
  ADD COLUMN IF NOT EXISTS discipline text,
  ADD COLUMN IF NOT EXISTS originator_party_id uuid;
ALTER TABLE public.document_slots
  ADD COLUMN IF NOT EXISTS revision_code text,
  ADD COLUMN IF NOT EXISTS suitability_code text,
  ADD COLUMN IF NOT EXISTS discipline text,
  ADD COLUMN IF NOT EXISTS originator_party_id uuid;

-- File guard: content columns still never change and rows are never
-- deleted (reset path preserved); only the four FEAT-17 control columns
-- join the bookkeeping columns that may move.
CREATE OR REPLACE FUNCTION public.doc_files_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'pmis_reset_owner'
     AND public.data_reset_deleting() THEN RETURN OLD; END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a stored document file is never deleted (withdraw or supersede it)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (to_jsonb(NEW) - 'is_current' - 'superseded_by' - 'withdrawn_at' - 'withdrawn_by'
        - 'approved_date' - 'stored_name' - 'revision_code' - 'suitability_code'
        - 'discipline' - 'originator_party_id')
     IS DISTINCT FROM (to_jsonb(OLD) - 'is_current' - 'superseded_by' - 'withdrawn_at'
        - 'withdrawn_by' - 'approved_date' - 'stored_name' - 'revision_code'
        - 'suitability_code' - 'discipline' - 'originator_party_id') THEN
    RAISE EXCEPTION 'the content columns of a stored document file never change'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;

CREATE TABLE IF NOT EXISTS public.drawing_suitability_codes (
  code text PRIMARY KEY, label_en text NOT NULL, label_ar text NOT NULL,
  sort_order int NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true);
INSERT INTO public.drawing_suitability_codes (code, label_en, label_ar, sort_order) VALUES
  ('WIP','Work in progress','قيد العمل',1),
  ('FOR_COORDINATION','For coordination','للتنسيق',2),
  ('FOR_INFORMATION','For information','للعلم',3),
  ('FOR_REVIEW','For review and comment','للمراجعة والتعليق',4),
  ('FOR_CONSTRUCTION','For construction','للتنفيذ',5),
  ('AS_BUILT','As built','كما نُفّذ',6)
ON CONFLICT (code) DO NOTHING;
CREATE TABLE IF NOT EXISTS public.drawing_disciplines (
  code text PRIMARY KEY, label_en text NOT NULL, label_ar text NOT NULL,
  sort_order int NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true);
INSERT INTO public.drawing_disciplines (code, label_en, label_ar, sort_order) VALUES
  ('CIVIL','Civil','مدني',1), ('STRUCTURAL','Structural','إنشائي',2),
  ('ELECTRICAL','Electrical','كهرباء',3), ('TELECOM','Telecom','اتصالات',4),
  ('RF','Radio frequency','ترددات لاسلكية',5), ('MECHANICAL','Mechanical','ميكانيكا',6),
  ('ARCHITECTURAL','Architectural','معماري',7)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.drawing_revisions (
  file_id uuid PRIMARY KEY REFERENCES public.document_files(id) ON DELETE CASCADE,
  revision_code text NOT NULL, suitability_code text NOT NULL DEFAULT 'WIP',
  discipline text, originator_party_id uuid,
  state text NOT NULL DEFAULT 'draft'
    CHECK (state IN ('draft','approved','issued','superseded')),
  approved_by uuid, approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.transmittals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE, title text NOT NULL DEFAULT '',
  purpose text NOT NULL DEFAULT 'for_construction',
  state text NOT NULL DEFAULT 'draft'
    CHECK (state IN ('draft','sent','acknowledged','overdue','closed')),
  due_at date, created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.transmittal_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transmittal_id uuid NOT NULL REFERENCES public.transmittals(id) ON DELETE CASCADE,
  file_id uuid NOT NULL REFERENCES public.document_files(id) ON DELETE CASCADE,
  revision_code text, purpose text NOT NULL DEFAULT 'for_construction',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (transmittal_id, file_id));
CREATE TABLE IF NOT EXISTS public.transmittal_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transmittal_id uuid NOT NULL REFERENCES public.transmittals(id) ON DELETE CASCADE,
  party_id uuid NOT NULL, party_name text,
  received_at timestamptz, answer text NOT NULL DEFAULT 'pending'
    CHECK (answer IN ('pending','acknowledged','rejected')),
  answer_at timestamptz, answer_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (transmittal_id, party_id));
CREATE TABLE IF NOT EXISTS public.drawing_rfis (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  file_id uuid REFERENCES public.document_files(id) ON DELETE CASCADE,
  slot_id uuid REFERENCES public.document_slots(id) ON DELETE CASCADE,
  question text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','answered','closed')),
  raised_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz);

CREATE OR REPLACE FUNCTION public.documents_control_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('documents.control');
BEGIN
  RETURN '{"enabled":false,"revision_scheme":"letter","answer_due_days":7,"roles":["DESIGN_ENG","QUALITY_MANAGER","CONTRACTOR_PORTAL"],"approval_by_discipline":true}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.documents_control_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.documents_control_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.drawing_revise(p_file uuid, p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: documents door, audited.
DECLARE v record;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.documents_control_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.drawing_suitability_codes
                  WHERE code = coalesce(p ->> 'suitability_code','WIP') AND is_active) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'Unknown suitability code.'));
  END IF;
  UPDATE public.document_files SET
    revision_code = coalesce(p ->> 'revision_code', revision_code),
    suitability_code = coalesce(p ->> 'suitability_code', suitability_code),
    discipline = coalesce(p ->> 'discipline', discipline),
    originator_party_id = coalesce(nullif(p ->> 'originator_party_id','')::uuid,
      originator_party_id)
   WHERE id = p_file RETURNING * INTO v;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.drawing_revisions
    (file_id, revision_code, suitability_code, discipline, originator_party_id, state)
  VALUES (p_file, coalesce(v.revision_code, 'A'), coalesce(v.suitability_code, 'WIP'),
    v.discipline, v.originator_party_id, coalesce(p ->> 'state','draft'))
  ON CONFLICT (file_id) DO UPDATE SET revision_code = EXCLUDED.revision_code,
    suitability_code = EXCLUDED.suitability_code, discipline = EXCLUDED.discipline,
    originator_party_id = EXCLUDED.originator_party_id, updated_at = now();
  RETURN public.drawing_file_json(p_file);
END $$;

CREATE OR REPLACE FUNCTION public.drawing_file_json(p_file uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: documents read door; superseded banner and QR check payload.
BEGIN
  RETURN (SELECT jsonb_build_object(
      'file_id', f.id, 'slot_id', f.slot_id, 'site_id', s.site_id,
      'original_name', f.original_name, 'version', f.version,
      'is_current', f.is_current, 'revision_code', f.revision_code,
      'suitability_code', f.suitability_code, 'discipline', f.discipline,
      'originator_party_id', f.originator_party_id,
      'state', coalesce(r.state, 'draft'),
      'superseded', (NOT f.is_current OR coalesce(r.state,'') = 'superseded'),
      'banner', CASE WHEN NOT f.is_current OR coalesce(r.state,'') = 'superseded'
        THEN 'superseded' ELSE NULL END,
      'qr_check', '/documents/register?file=' || f.id::text
        || '&revision=' || coalesce(f.revision_code, ''),
      'open_rfis', (SELECT count(*) FROM public.drawing_rfis x
                     WHERE x.state = 'open' AND (x.file_id = f.id OR x.slot_id = f.slot_id)))
    FROM public.document_files f
    JOIN public.document_slots s ON s.id = f.slot_id
    LEFT JOIN public.drawing_revisions r ON r.file_id = f.id
   WHERE f.id = p_file);
END $$;

CREATE OR REPLACE FUNCTION public.transmittal_create(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: documents door, audited.
DECLARE v_id uuid; item jsonb; party jsonb;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.documents_control_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.transmittals (code, title, purpose, state, due_at, created_by)
  VALUES (coalesce(p ->> 'code', 'TRN-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    coalesce(p ->> 'title',''), coalesce(p ->> 'purpose','for_construction'),
    'sent',
    coalesce(nullif(p ->> 'due_at','')::date,
      current_date + coalesce((public.documents_control_cfg() ->> 'answer_due_days')::int, 7)),
    public.app_actor())
  ON CONFLICT (code) DO UPDATE SET title = EXCLUDED.title, purpose = EXCLUDED.purpose,
    state = 'sent', due_at = EXCLUDED.due_at, updated_at = now()
  RETURNING id INTO v_id;
  FOR item IN SELECT jsonb_array_elements(coalesce(p -> 'items','[]'::jsonb)) LOOP
    INSERT INTO public.transmittal_items (transmittal_id, file_id, revision_code, purpose)
    VALUES (v_id, (item ->> 'file_id')::uuid,
      coalesce(item ->> 'revision_code',
        (SELECT revision_code FROM public.document_files WHERE id = (item ->> 'file_id')::uuid)),
      coalesce(item ->> 'purpose', p ->> 'purpose', 'for_construction'))
    ON CONFLICT (transmittal_id, file_id) DO UPDATE SET
      revision_code = EXCLUDED.revision_code, purpose = EXCLUDED.purpose;
  END LOOP;
  FOR party IN SELECT jsonb_array_elements(coalesce(p -> 'parties','[]'::jsonb)) LOOP
    INSERT INTO public.transmittal_receipts (transmittal_id, party_id, party_name)
    VALUES (v_id, (party ->> 'party_id')::uuid, party ->> 'party_name')
    ON CONFLICT (transmittal_id, party_id) DO NOTHING;
  END LOOP;
  RETURN public.transmittal_json(v_id);
END $$;

CREATE OR REPLACE FUNCTION public.transmittal_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: documents read door.
BEGIN
  RETURN (SELECT to_jsonb(t) || jsonb_build_object(
      'items', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.created_at)
        FROM public.transmittal_items i WHERE i.transmittal_id = t.id), '[]'::jsonb),
      'receipts', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at)
        FROM public.transmittal_receipts r WHERE r.transmittal_id = t.id), '[]'::jsonb),
      'overdue', (t.due_at IS NOT NULL AND t.due_at < current_date AND EXISTS (
        SELECT 1 FROM public.transmittal_receipts r
         WHERE r.transmittal_id = t.id AND r.answer = 'pending')))
    FROM public.transmittals t WHERE t.id = p_id);
END $$;

-- Issue/approve a revision: open RFI blocks for-construction; approval
-- auto-creates a transmittal to parties holding the older revision of the
-- same slot (they must confirm); as-built closes the design set.
CREATE OR REPLACE FUNCTION public.drawing_issue(p_file uuid, p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: documents approve door, audited.
DECLARE f record; v_open int; v_parties jsonb; v_transmittal jsonb;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.documents_control_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT df.*, ds.site_id INTO f FROM public.document_files df
    JOIN public.document_slots ds ON ds.id = df.slot_id WHERE df.id = p_file;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce(p ->> 'suitability_code', f.suitability_code) = 'FOR_CONSTRUCTION' THEN
    SELECT count(*) INTO v_open FROM public.drawing_rfis
     WHERE state = 'open' AND (file_id = p_file OR slot_id = f.slot_id);
    IF v_open > 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        'An open RFI blocks issuing this drawing for construction.'));
    END IF;
  END IF;
  PERFORM public.drawing_revise(p_file,
    jsonb_build_object('suitability_code',
      coalesce(p ->> 'suitability_code', f.suitability_code, 'FOR_CONSTRUCTION'),
      'revision_code', coalesce(p ->> 'revision_code', f.revision_code)), p_reason);
  UPDATE public.drawing_revisions SET state = 'approved',
    approved_by = public.app_actor(), approved_at = now(), updated_at = now()
   WHERE file_id = p_file;
  UPDATE public.drawing_revisions r SET state = 'superseded', updated_at = now()
    FROM public.document_files o
   WHERE r.file_id = o.id AND o.slot_id = f.slot_id AND o.id <> p_file
     AND r.state IN ('approved','issued');
  IF coalesce(p ->> 'suitability_code', f.suitability_code) = 'AS_BUILT' THEN
    UPDATE public.drawing_revisions r SET state = 'superseded', updated_at = now()
      FROM public.document_files o
     WHERE r.file_id = o.id AND o.slot_id = f.slot_id AND o.id <> p_file;
  END IF;
  SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object(
      'party_id', r.party_id, 'party_name', r.party_name)), '[]'::jsonb)
    INTO v_parties
    FROM public.transmittal_receipts r
    JOIN public.transmittal_items i ON i.transmittal_id = r.transmittal_id
    JOIN public.document_files o ON o.id = i.file_id
   WHERE o.slot_id = f.slot_id AND o.id <> p_file;
  IF jsonb_array_length(v_parties) > 0 THEN
    v_transmittal := public.transmittal_create(jsonb_build_object(
      'code', 'TRN-' || to_char(now(), 'YYYYMMDDHH24MISS') || '-' || left(p_file::text, 8),
      'title', 'Revision ' || coalesce(p ->> 'revision_code', f.revision_code, '')
        || ' of ' || f.original_name,
      'purpose', coalesce(p ->> 'suitability_code', f.suitability_code, 'for_construction'),
      'items', jsonb_build_array(jsonb_build_object('file_id', p_file,
        'revision_code', coalesce(p ->> 'revision_code', f.revision_code))),
      'parties', v_parties), p_reason);
  END IF;
  RETURN public.drawing_file_json(p_file)
    || jsonb_build_object('transmittal', v_transmittal);
END $$;

CREATE OR REPLACE FUNCTION public.transmittal_acknowledge(p_id uuid, p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: contractor portal / documents door, audited.
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.documents_control_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  UPDATE public.transmittal_receipts SET
    received_at = coalesce(received_at, now()),
    answer = coalesce(p ->> 'answer', 'acknowledged'),
    answer_at = now(), answer_note = p ->> 'note'
   WHERE transmittal_id = p_id AND party_id = (p ->> 'party_id')::uuid;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.transmittals SET state = CASE WHEN EXISTS (
      SELECT 1 FROM public.transmittal_receipts
       WHERE transmittal_id = p_id AND answer = 'pending')
    THEN 'sent' ELSE 'acknowledged' END, updated_at = now()
   WHERE id = p_id;
  RETURN public.transmittal_json(p_id);
END $$;

CREATE OR REPLACE FUNCTION public.drawing_rfi_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: documents door, audited.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.documents_control_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.drawing_rfis (code, file_id, slot_id, question, state, raised_by, closed_at)
  VALUES (coalesce(p ->> 'code', 'RFI-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    nullif(p ->> 'file_id','')::uuid, nullif(p ->> 'slot_id','')::uuid,
    coalesce(p ->> 'question',''), coalesce(p ->> 'state','open'), public.app_actor(),
    CASE WHEN coalesce(p ->> 'state','open') = 'closed' THEN now() END)
  ON CONFLICT (code) DO UPDATE SET state = EXCLUDED.state,
    question = EXCLUDED.question,
    closed_at = CASE WHEN EXCLUDED.state = 'closed' THEN now() ELSE drawing_rfis.closed_at END
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.drawing_rfis x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.drawing_register_json(p_site uuid, p_latest_only boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: documents read door; latest approved only by default.
BEGIN
  RETURN jsonb_build_object(
    'settings', public.documents_control_cfg(),
    'suitability_codes', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.sort_order)
      FROM public.drawing_suitability_codes c WHERE c.is_active), '[]'::jsonb),
    'disciplines', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.sort_order)
      FROM public.drawing_disciplines c WHERE c.is_active), '[]'::jsonb),
    'drawings', coalesce((SELECT jsonb_agg(public.drawing_file_json(f.id)
        ORDER BY f.uploaded_at DESC)
      FROM public.document_files f
      JOIN public.document_slots s ON s.id = f.slot_id
      LEFT JOIN public.drawing_revisions r ON r.file_id = f.id
     WHERE (p_site IS NULL OR s.site_id = p_site)
       AND (NOT coalesce(p_latest_only, true)
         OR (f.is_current AND coalesce(r.state,'draft') IN ('approved','issued')))), '[]'::jsonb),
    'transmittals', coalesce((SELECT jsonb_agg(public.transmittal_json(t.id)
        ORDER BY t.created_at DESC) FROM public.transmittals t), '[]'::jsonb),
    'rfis', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM public.drawing_rfis x), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'overdue_answers', (SELECT count(*) FROM public.transmittal_receipts r
        JOIN public.transmittals t ON t.id = r.transmittal_id
       WHERE r.answer = 'pending' AND t.due_at < current_date),
      'escalated_transmittals', (SELECT count(*) FROM public.transmittals t
       WHERE t.due_at < current_date AND EXISTS (
         SELECT 1 FROM public.transmittal_receipts r
          WHERE r.transmittal_id = t.id AND r.answer = 'pending')),
      'works_on_superseded', (SELECT count(*) FROM public.transmittal_items i
        JOIN public.document_files f ON f.id = i.file_id WHERE NOT f.is_current),
      'open_rfis', (SELECT count(*) FROM public.drawing_rfis WHERE state = 'open')));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['drawing_suitability_codes','drawing_disciplines','drawing_revisions','transmittals','transmittal_items','transmittal_receipts','drawing_rfis'] LOOP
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
  ('documents.control','documents','object',
   '{"enabled":false,"revision_scheme":"letter","answer_due_days":7,"roles":["DESIGN_ENG","QUALITY_MANAGER","CONTRACTOR_PORTAL"],"approval_by_discipline":true}'::jsonb,
   NULL,'/settings/documents/control',
   'Controlled drawings: revision scheme, suitability codes, approval by discipline and transmittal answer days.',
   '202612312312 FEAT-17',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"documents/control","label_en":"Controlled drawings","label_ar":"الرسومات المضبوطة","order":47}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/library/archive","en":"Library archive","ar":"أرشيف المكتبة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['documents_control_cfg()','documents_control_gate(boolean)','drawing_revise(uuid,jsonb,text)','drawing_file_json(uuid)','transmittal_create(jsonb,text)','transmittal_json(uuid)','drawing_issue(uuid,jsonb,text)','transmittal_acknowledge(uuid,jsonb,text)','drawing_rfi_save(jsonb,text)','drawing_register_json(uuid,boolean)'] LOOP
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
