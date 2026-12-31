-- 202612312604_dom07_gate_evidence_key (DOM-07, depends DOM-01): one
-- evidence document can no longer satisfy the wrong key. The evidence
-- register gains evidence_key with unique (gate, subject, key, document);
-- the UI sends the key; the guard checks each required key by name, so
-- two files on one key leave the other keys reported as missing. The
-- guard function keeps its name and trigger (202612310601), replaced in
-- place. Settings stage_gates.evidence_per_key OFF by default; the stored
-- pmo.gate_assurance evidence_requires_document switch (off by default)
-- still binds the guard.
-- Mirror: apps/api/prisma/migrations/202612312604_dom07_gate_evidence_key/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.pmo_gate_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gate_code text NOT NULL,
  subject_kind text NOT NULL DEFAULT 'site'
    CHECK (subject_kind IN ('project','site')),
  subject_id uuid,
  project_id uuid,
  site_id uuid,
  evidence_key text,
  document_file_id uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.pmo_gate_evidence
  ADD COLUMN IF NOT EXISTS evidence_key text,
  ADD COLUMN IF NOT EXISTS subject_kind text NOT NULL DEFAULT 'site',
  ADD COLUMN IF NOT EXISTS subject_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS pmo_gate_evidence_gate_subject_key_doc
  ON public.pmo_gate_evidence
     (gate_code, subject_kind, subject_id, evidence_key, document_file_id)
  WHERE evidence_key IS NOT NULL AND document_file_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pmo_gate_evidence_lookup
  ON public.pmo_gate_evidence (gate_code, subject_id, evidence_key);

CREATE OR REPLACE FUNCTION public.pmo_gate_evidence_missing(
  p_gate_key text, p_subject_id uuid)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: read helper for the guard and the evidence door; a key is
  -- covered only by a document row naming that exact evidence_key.
DECLARE v_missing text[];
BEGIN
  SELECT coalesce(array_agg(req.key ORDER BY req.key), '{}') INTO v_missing
    FROM (
      SELECT DISTINCT e ->> 'key' AS key
        FROM public.pmo_stage_gate_definitions d,
             jsonb_array_elements(coalesce(d.entry_evidence, '[]'::jsonb)
               || coalesce(d.exit_evidence, '[]'::jsonb)) e
       WHERE d.gate_key = p_gate_key AND e ->> 'key' IS NOT NULL
    ) req
   WHERE NOT EXISTS (
     SELECT 1 FROM public.pmo_gate_evidence ge
      WHERE ge.gate_code = p_gate_key
        AND ge.evidence_key = req.key
        AND ge.document_file_id IS NOT NULL
        AND (ge.subject_id = p_subject_id
             OR ge.project_id = p_subject_id
             OR ge.site_id = p_subject_id));
  RETURN v_missing;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_gate_decision_guard_12860() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; missing text[] := '{}'; expiry int;
BEGIN
  IF NEW.decision <> 'go' THEN RETURN NEW; END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'pmo.gate_assurance';
  IF cfg IS NULL THEN RETURN NEW; END IF;
  expiry := coalesce((cfg ->> 'assurance_expiry_days')::int, 90);
  IF coalesce((cfg ->> 'enabled')::boolean, false)
     AND to_regclass('public.pmo_gate_assurance') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.pmo_gate_assurance a
      WHERE a.gate_key = NEW.gate_key
        AND (a.project_id IS NULL OR a.project_id = NEW.subject_id)
        AND a.outcome IN ('assured', 'assured_with_conditions')
        AND a.assured_by IS NOT NULL AND a.assured_by <> a.submitted_by
        AND a.assured_at IS NOT NULL
        AND a.assured_at >= (now()::date - expiry)
    ) THEN
      RAISE EXCEPTION 'gate assurance: no unexpired independent assurance pass for gate %', NEW.gate_key
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF coalesce((cfg ->> 'evidence_requires_document')::boolean, false) THEN
    -- DOM-07: per-key check. Four copies of one file cover one key only;
    -- every other required key is named as missing.
    missing := public.pmo_gate_evidence_missing(NEW.gate_key, NEW.subject_id);
    IF array_length(missing, 1) IS NOT NULL THEN
      RAISE EXCEPTION 'gate evidence document required for keys: %',
        array_to_string(missing, ', ') USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DO $$
BEGIN
  IF to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS pmo_gate_decision_guard_12860 ON public.pmo_stage_gate_decisions;
    CREATE TRIGGER pmo_gate_decision_guard_12860
      BEFORE INSERT ON public.pmo_stage_gate_decisions
      FOR EACH ROW EXECUTE FUNCTION public.pmo_gate_decision_guard_12860();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_gate_evidence_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings + reason; the UI sends the evidence key
  -- with the document, unique per gate, subject, key and document.
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p ->> 'evidence_key','') = '' THEN
    RAISE EXCEPTION 'evidence_key is required' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.pmo_gate_evidence
    (gate_code, subject_kind, subject_id, project_id, site_id,
     evidence_key, document_file_id, created_by)
  VALUES (p ->> 'gate_code', coalesce(p ->> 'subject_kind','site'),
    nullif(p ->> 'subject_id','')::uuid,
    CASE WHEN p ->> 'subject_kind' = 'project'
         THEN nullif(p ->> 'subject_id','')::uuid END,
    CASE WHEN coalesce(p ->> 'subject_kind','site') = 'site'
         THEN nullif(p ->> 'subject_id','')::uuid END,
    p ->> 'evidence_key', nullif(p ->> 'document_file_id','')::uuid,
    public.app_actor())
  ON CONFLICT (gate_code, subject_kind, subject_id, evidence_key, document_file_id)
    WHERE evidence_key IS NOT NULL AND document_file_id IS NOT NULL
  DO UPDATE SET updated_at = now()
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'gate_code', p ->> 'gate_code',
    'evidence_key', p ->> 'evidence_key',
    'missing_keys', to_jsonb(public.pmo_gate_evidence_missing(
      p ->> 'gate_code', nullif(p ->> 'subject_id','')::uuid)));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_gate_evidence_state_json(
  p_gate_key text, p_subject_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings read; required keys, covered keys and the
  -- exact missing keys for one gate and subject.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object(
    'gate_key', p_gate_key, 'subject_id', p_subject_id,
    'required_keys', coalesce((SELECT jsonb_agg(DISTINCT e ->> 'key')
      FROM public.pmo_stage_gate_definitions d,
           jsonb_array_elements(coalesce(d.entry_evidence, '[]'::jsonb)
             || coalesce(d.exit_evidence, '[]'::jsonb)) e
      WHERE d.gate_key = p_gate_key), '[]'::jsonb),
    'evidence', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.evidence_key)
      FROM public.pmo_gate_evidence x
      WHERE x.gate_code = p_gate_key
        AND (x.subject_id = p_subject_id OR x.project_id = p_subject_id
             OR x.site_id = p_subject_id)), '[]'::jsonb),
    'missing_keys', to_jsonb(public.pmo_gate_evidence_missing(
      p_gate_key, p_subject_id)));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_gate_evidence'] LOOP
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
  ('stage_gates.evidence_per_key','pmo','object',
   '{"enabled":false,"evidence_requires_document":false}'::jsonb,
   NULL,'/settings/stage-gates/evidence',
   'Gate evidence is checked per required key; one document cannot satisfy the wrong key.',
   '202612312604 DOM-07',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"stage-gates/evidence","label_en":"Gate evidence per key","label_ar":"أدلة البوابة لكل مفتاح","order":64}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/pmo/gates","en":"Stage gates","ar":"بوابات المراحل"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_gate_evidence_missing(text,uuid)','pmo_gate_evidence_save(jsonb,text)','pmo_gate_evidence_state_json(text,uuid)'] LOOP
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
