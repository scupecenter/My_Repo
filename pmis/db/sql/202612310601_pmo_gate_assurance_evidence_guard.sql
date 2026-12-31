-- 202612310601_pmo_gate_assurance_evidence_guard (PMO-05, PMO-04): the stored
-- pmo.gate_assurance document gains evidence_requires_document (default
-- false); while gate assurance is enabled a Go decision is refused unless
-- an unexpired independent assurance pass exists for that gate/project,
-- and while evidence_requires_document is on every required evidence key
-- needs a matching pmo_gate_evidence document row. Enforced by a BEFORE
-- INSERT trigger on pmo_stage_gate_decisions so every door (including
-- pmo_stage_gate_decide) is bound. Mirror: db/sql byte-identical.
-- RESET: setting KEEP; trigger/function are code.
INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('pmo.gate_assurance',
  '{"enabled":false,"require_independent_assurer":true,"assurance_expiry_days":90,"evidence_require_hash":true,"evidence_requires_document":false,"decision_register":{"enabled":false,"require_rationale":true,"require_evidence_link":true}}'::jsonb,
  'Gate assurance and unified decision register (11620, 202612310601). Off by default.', NULL, now())
ON CONFLICT (key) DO UPDATE
  SET value = '{"evidence_requires_document":false}'::jsonb || public.settings.value;

CREATE OR REPLACE FUNCTION public.pmo_gate_decision_guard_12860() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; missing text[] := '{}'; k text; expiry int;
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
    SELECT coalesce(array_agg(e ->> 'key'), '{}') INTO missing
    FROM public.pmo_stage_gate_definitions d,
      jsonb_array_elements(coalesce(d.entry_evidence, '[]'::jsonb)
        || coalesce(d.exit_evidence, '[]'::jsonb)) e
    WHERE d.gate_key = NEW.gate_key;
    -- The evidence register has no per-key column, so one document row per
    -- required key is required; fewer documents names the uncovered keys.
    DECLARE docs int := 0;
    BEGIN
      IF to_regclass('public.pmo_gate_evidence') IS NOT NULL THEN
        SELECT count(*) INTO docs FROM public.pmo_gate_evidence ge
        WHERE ge.gate_code = NEW.gate_key
          AND (ge.project_id = NEW.subject_id OR ge.site_id = NEW.subject_id)
          AND ge.document_file_id IS NOT NULL;
      END IF;
      IF docs < coalesce(array_length(missing, 1), 0) THEN
        RAISE EXCEPTION 'gate evidence document required for keys: %',
          array_to_string(missing[docs + 1:], ', ') USING ERRCODE = 'check_violation';
      END IF;
    END;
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
