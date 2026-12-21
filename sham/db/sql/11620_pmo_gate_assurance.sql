-- 11620_pmo_gate_assurance: gate assurance register + unified decision register
-- settings (P1 points 20 and 25; rules in pmo/gate-assurance.rules.ts over the
-- stage gates and decision rights of 9795).
-- Mirror: prisma/migrations/11620_pmo_gate_assurance/migration.sql (byte-identical).
--
-- WHAT THIS ADDS.
--   1. pmo_gate_assurance: one row per gate criterion assurance — submitter,
--      independent assurer, outcome, conditions, date. Separation of duties is
--      checked in the rules and again by the table check below.
--   2. pmo_decision_register: one row per decision of any kind (gate, waiver,
--      reprioritization, investment, other) with decider, outcome, rationale,
--      evidence links and conditions — the single register gate analytics reads.
--   3. The settings document pmo.gate_assurance, off by default.
-- RESET. Register rows are records (DELETE with the project data); the setting
-- is configuration (KEEP).

CREATE TABLE IF NOT EXISTS public.pmo_gate_assurance (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gate_key      text NOT NULL CHECK (char_length(btrim(gate_key)) BETWEEN 1 AND 80),
  criterion_key text NOT NULL CHECK (char_length(btrim(criterion_key)) BETWEEN 1 AND 80),
  project_id    uuid,
  submitted_by  uuid NOT NULL REFERENCES public.users (id),
  assured_by    uuid REFERENCES public.users (id),
  assured_at    date,
  outcome       text CHECK (outcome IN ('assured', 'assured_with_conditions', 'not_assured')),
  conditions    text CHECK (conditions IS NULL OR char_length(conditions) <= 2000),
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (assured_by IS NULL OR assured_by <> submitted_by),
  CHECK (outcome <> 'assured_with_conditions' OR (conditions IS NOT NULL AND char_length(btrim(conditions)) > 0))
);
CREATE INDEX IF NOT EXISTS pmo_gate_assurance_gate_idx ON public.pmo_gate_assurance (gate_key, project_id);

CREATE TABLE IF NOT EXISTS public.pmo_decision_register (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind           text NOT NULL CHECK (kind IN ('gate', 'waiver', 'reprioritization', 'investment', 'other')),
  subject_key    text NOT NULL CHECK (char_length(btrim(subject_key)) BETWEEN 1 AND 120),
  project_id     uuid,
  decided_by     uuid NOT NULL REFERENCES public.users (id),
  decided_at     timestamptz NOT NULL DEFAULT now(),
  outcome        text NOT NULL CHECK (outcome IN ('approved', 'approved_with_conditions', 'rejected', 'deferred')),
  rationale      text NOT NULL CHECK (char_length(btrim(rationale)) >= 10),
  evidence_links jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence_links) = 'array'),
  conditions     text CHECK (conditions IS NULL OR char_length(conditions) <= 2000),
  CHECK (outcome <> 'approved_with_conditions' OR (conditions IS NOT NULL AND char_length(btrim(conditions)) > 0))
);
CREATE INDEX IF NOT EXISTS pmo_decision_register_kind_idx ON public.pmo_decision_register (kind, decided_at);

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('pmo.gate_assurance',
  '{"enabled":false,"require_independent_assurer":true,"assurance_expiry_days":90,"evidence_require_hash":true,"decision_register":{"enabled":false,"require_rationale":true,"require_evidence_link":true}}'::jsonb,
  'Gate assurance and unified decision register (migration 11620). Off by default.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

-- Row security (RLS coverage gate): deny-all to the app roles; only the
-- definer owner may reach the registers, as with the 9795 stage-gate tables.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_gate_assurance', 'pmo_decision_register'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_definer', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t || '_definer', t);
    EXECUTE format('ALTER TABLE %I OWNER TO pmis_definer', t);
  END LOOP;
END $$;

-- projects is created by a later-sorting migration (2640), so the project
-- foreign key is added only where the table already exists; on a fresh
-- database the column stays a plain uuid until a later carrier binds it.
DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_constraint WHERE conname = 'pmo_gate_assurance_project_id_fk') THEN
    ALTER TABLE public.pmo_gate_assurance ADD CONSTRAINT pmo_gate_assurance_project_id_fk
      FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
  END IF;
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_constraint WHERE conname = 'pmo_decision_register_project_id_fk') THEN
    ALTER TABLE public.pmo_decision_register ADD CONSTRAINT pmo_decision_register_project_id_fk
      FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
  END IF;
END $$;
