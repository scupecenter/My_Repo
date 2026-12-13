-- 11624_pmo_business_case_pir: business case, benefits leakage causes and
-- post-implementation review register + settings (P1 point 24; rules in
-- pmo-benefits/business-case.rules.ts over the benefits register of 9628).
-- Mirror: prisma/migrations/11624_pmo_business_case_pir/migration.sql (byte-identical).
-- RESET. Register rows are records; the setting is configuration (KEEP).

CREATE TABLE IF NOT EXISTS public.pmo_business_cases (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid,
  title_en        text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 200),
  title_ar        text CHECK (title_ar IS NULL OR char_length(title_ar) BETWEEN 1 AND 200),
  options         jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(options) = 'array'),
  recommended_key text,
  risks           jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(risks) = 'array'),
  rationale       text NOT NULL DEFAULT '',
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'rejected')),
  go_live_date    date,
  pir_closed_at   date,
  pir_lessons     text,
  pir_verdict     text CHECK (pir_verdict IN ('realised', 'partially_realised', 'not_realised')),
  created_by      uuid REFERENCES public.users (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (pir_closed_at IS NULL OR (pir_lessons IS NOT NULL AND char_length(btrim(pir_lessons)) > 0 AND pir_verdict IS NOT NULL))
);

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('pmo.business_case',
  '{"enabled":false,"pir_due_days_after_go_live":90,"leakage_warn_pct":20,"require_options":true,"require_do_nothing_option":true}'::jsonb,
  'Business case, benefits leakage and PIR (migration 11624). Off by default.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

-- Row security (RLS coverage gate): deny-all to the app roles; only the
-- definer owner may reach the register.
DO $$
BEGIN
  EXECUTE 'ALTER TABLE public.pmo_business_cases ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.pmo_business_cases FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS pmo_business_cases_definer ON public.pmo_business_cases';
  EXECUTE 'CREATE POLICY pmo_business_cases_definer ON public.pmo_business_cases FOR ALL TO pmis_definer USING (true) WITH CHECK (true)';
  EXECUTE 'ALTER TABLE public.pmo_business_cases OWNER TO pmis_definer';
END $$;

-- projects is created by a later-sorting migration (2640), so the project
-- foreign key is added only where the table already exists; on a fresh
-- database the column stays a plain uuid until a later carrier binds it.
DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_constraint WHERE conname = 'pmo_business_cases_project_id_fk') THEN
    ALTER TABLE public.pmo_business_cases ADD CONSTRAINT pmo_business_cases_project_id_fk
      FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
  END IF;
END $$;
