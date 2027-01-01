-- LINK-06: one owner per table (main), one widening. main created
-- om_pm_plans (999611), handover_batches and custody_transfers
-- (202612302015) with narrower schemas than the O&M carriers
-- (999724 / 999721), whose CREATE TABLE IF NOT EXISTS then silently kept
-- the wrong table and their functions failed on missing columns.
-- This migration widens the three main tables to the union schema so the
-- carrier migrations apply on top unchanged: every carrier column is
-- added (types/defaults/CHECKs/FKs copied from the carrier CREATE TABLE),
-- main-only NOT NULLs that carrier inserts cannot satisfy are dropped
-- (the definer doors keep enforcing their own required fields), and the
-- status CHECKs become the union of both vocabularies. No column is
-- dropped or renamed; next_due_at stays date (carrier timestamptz values
-- cast on assignment, date+interval arithmetic in carrier functions is
-- unchanged). FK CASCADE->RESTRICT is a separate decision, not done here.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relname='om_pm_plans' AND c.relkind IN ('r','p')) THEN
    ALTER TABLE public.om_pm_plans
      ADD COLUMN IF NOT EXISTS project_id uuid,
      ADD COLUMN IF NOT EXISTS name_en text CHECK (name_en IS NULL OR char_length(name_en) BETWEEN 1 AND 200),
      ADD COLUMN IF NOT EXISTS name_ar text CHECK (name_ar IS NULL OR char_length(name_ar) <= 200),
      ADD COLUMN IF NOT EXISTS job_title text CHECK (job_title IS NULL OR char_length(job_title) BETWEEN 3 AND 200),
      ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'P3' CHECK (priority IN ('P1','P2','P3','P4')),
      ADD COLUMN IF NOT EXISTS first_due_at timestamptz,
      ADD COLUMN IF NOT EXISTS last_generated_at timestamptz,
      ADD COLUMN IF NOT EXISTS required_skills text[] NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS safety_checks text[] NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS runbook_ref text CHECK (runbook_ref IS NULL OR char_length(runbook_ref) <= 120),
      ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true;
    -- carrier inserts name_en, not title_en: title_en can no longer be NOT NULL
    -- (only where the main-shaped column exists; a carrier-shaped table has none)
    IF EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = 'public.om_pm_plans'::regclass
               AND a.attname = 'title_en' AND NOT a.attisdropped) THEN
      ALTER TABLE public.om_pm_plans ALTER COLUMN title_en DROP NOT NULL;
      UPDATE public.om_pm_plans SET name_en = title_en WHERE name_en IS NULL AND title_en IS NOT NULL;
      UPDATE public.om_pm_plans SET title_en = name_en WHERE title_en IS NULL AND name_en IS NOT NULL;
    END IF;
  END IF;
END $$;
-- handover_batches: 29 carrier columns missing on main
ALTER TABLE public.handover_batches
  ADD COLUMN IF NOT EXISTS contract_id uuid REFERENCES public.pmo_contracts (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS trigger_type text CHECK (trigger_type IS NULL OR trigger_type IN ('PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL')),
  ADD COLUMN IF NOT EXISTS trigger_kind text CHECK (trigger_kind IS NULL OR trigger_kind IN ('PAC', 'HOTO', 'FAC', 'LEGACY', 'LEGACY_HOTO_BACKFILL')),
  ADD COLUMN IF NOT EXISTS title text CHECK (char_length(btrim(title)) BETWEEN 1 AND 300),
  ADD COLUMN IF NOT EXISTS code text,
  ADD COLUMN IF NOT EXISTS carrier text DEFAULT 'om_handover',
  ADD COLUMN IF NOT EXISTS scope text CHECK (scope IS NULL OR scope IN ('CW', 'TE', 'ALL', 'POWER', 'FIBER', 'FULL_SITE')),
  ADD COLUMN IF NOT EXISTS outcome text,
  ADD COLUMN IF NOT EXISTS verification_status text DEFAULT 'LEGACY_UNVERIFIED',
  ADD COLUMN IF NOT EXISTS parent_batch_id uuid,
  ADD COLUMN IF NOT EXISTS contract_owner text,
  ADD COLUMN IF NOT EXISTS operational_custodian text,
  ADD COLUMN IF NOT EXISTS pac_date date,
  ADD COLUMN IF NOT EXISTS dlp_start date,
  ADD COLUMN IF NOT EXISTS dlp_end date,
  ADD COLUMN IF NOT EXISTS dlp_months integer DEFAULT 12,
  ADD COLUMN IF NOT EXISTS fac_date date,
  ADD COLUMN IF NOT EXISTS hoto_date date,
  ADD COLUMN IF NOT EXISTS decision_reason text,
  ADD COLUMN IF NOT EXISTS region_id integer,
  ADD COLUMN IF NOT EXISTS hypercare_days integer,
  ADD COLUMN IF NOT EXISTS om_signed_by uuid,
  ADD COLUMN IF NOT EXISTS om_signed_at timestamptz,
  ADD COLUMN IF NOT EXISTS submitted_by uuid,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS confirmed_by uuid,
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS decided_by uuid,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz;

-- custody_transfers: 40 carrier columns missing on main
ALTER TABLE public.custody_transfers
  ADD COLUMN IF NOT EXISTS seq bigint GENERATED ALWAYS AS IDENTITY,
  ADD COLUMN IF NOT EXISTS site_id uuid REFERENCES public.sites (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS discipline text CHECK (discipline IN ('CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE', 'ALL') OR discipline ~ '^[a-z][a-z0-9_]{1,40}$'),
  ADD COLUMN IF NOT EXISTS item_type text DEFAULT 'SITE' CHECK (item_type IN ('SITE', 'SPARE_PART')),
  ADD COLUMN IF NOT EXISTS spare_ref text,
  ADD COLUMN IF NOT EXISTS contract_owner_party_id uuid REFERENCES public.external_parties (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS operational_custody_party_id uuid REFERENCES public.external_parties (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS prev_contract_owner_party_id uuid REFERENCES public.external_parties (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS prev_operational_custody_party_id uuid REFERENCES public.external_parties (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS contract_owner text CHECK (contract_owner IS NULL OR contract_owner IN ('DELIVERY', 'OM')),
  ADD COLUMN IF NOT EXISTS operational_custody text CHECK (operational_custody IS NULL OR operational_custody IN ('DELIVERY', 'OM')),
  ADD COLUMN IF NOT EXISTS custody_kind text CHECK (custody_kind IS NULL OR custody_kind IN ('OPERATIONAL', 'CONTRACT')),
  ADD COLUMN IF NOT EXISTS custody_phase text DEFAULT 'DELIVERY' CHECK (custody_phase IN ('DELIVERY', 'OM', 'HANDED_BACK')),
  ADD COLUMN IF NOT EXISTS verification text DEFAULT 'LEGACY_UNVERIFIED' CHECK (verification IN ('LEGACY_UNVERIFIED', 'VERIFIED', 'DISPUTED')),
  ADD COLUMN IF NOT EXISTS supersedes_id uuid REFERENCES public.custody_transfers (id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS evidence_ref text CHECK (evidence_ref IS NULL OR char_length(btrim(evidence_ref)) BETWEEN 1 AND 500),
  ADD COLUMN IF NOT EXISTS batch_id uuid,
  ADD COLUMN IF NOT EXISTS item_id uuid,
  ADD COLUMN IF NOT EXISTS batch_item_id uuid,
  ADD COLUMN IF NOT EXISTS contract_id uuid REFERENCES public.pmo_contracts (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS entity_type text,
  ADD COLUMN IF NOT EXISTS entity_id text,
  ADD COLUMN IF NOT EXISTS entity_ref text,
  ADD COLUMN IF NOT EXISTS from_holder text,
  ADD COLUMN IF NOT EXISTS to_holder text,
  ADD COLUMN IF NOT EXISTS from_kind text CHECK (from_kind IS NULL OR from_kind IN ('DELIVERY', 'OM', 'CUSTOMER')),
  ADD COLUMN IF NOT EXISTS to_kind text CHECK (to_kind IS NULL OR to_kind IN ('DELIVERY', 'OM', 'CUSTOMER')),
  ADD COLUMN IF NOT EXISTS trigger_type text CHECK (trigger_type IS NULL OR trigger_type IN ('PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL')),
  ADD COLUMN IF NOT EXISTS decision text CHECK (decision IS NULL OR decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT')),
  ADD COLUMN IF NOT EXISTS dlp_start_date date,
  ADD COLUMN IF NOT EXISTS dlp_end_date date,
  ADD COLUMN IF NOT EXISTS dlp_status text CHECK (dlp_status IS NULL OR dlp_status IN ('UNKNOWN', 'ACTIVE', 'EXPIRED')),
  ADD COLUMN IF NOT EXISTS decided_by uuid,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS transferred_by uuid,
  ADD COLUMN IF NOT EXISTS transferred_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS idempotency_key text UNIQUE,
  ADD COLUMN IF NOT EXISTS reason text CHECK (char_length(btrim(reason)) BETWEEN 3 AND 2000),
  ADD COLUMN IF NOT EXISTS effective_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS recorded_by uuid REFERENCES public.users (id) ON DELETE RESTRICT;

DO $$
DECLARE c record; t text; col text;
BEGIN
  -- Status vocabularies become the union of both sides. Drop every CHECK that
  -- constrains the status column itself, identified by the constrained column
  -- (pg_attribute), never by matching the constraint definition text: Postgres
  -- normalises `status IN (...)` to `status = ANY (ARRAY[...])`, so a text
  -- match on 'IN' silently drops nothing and the narrow check would keep
  -- rejecting carrier statuses next to the new union check. Other checks that
  -- merely mention a *_status column (verification_status, dlp_status) are
  -- not touched. to_regclass keeps this safe where a table does not exist yet.
  FOR c IN SELECT con.conname, con.conrelid::regclass AS tbl
             FROM pg_constraint con
             JOIN pg_attribute a ON a.attrelid = con.conrelid
                                AND a.attnum = ANY (con.conkey)
                                AND a.attname = 'status'
            WHERE con.contype = 'c'
              AND con.conrelid IN (to_regclass('public.handover_batches'),
                                   to_regclass('public.custody_transfers'))
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.tbl, c.conname);
  END LOOP;
  -- Main-only NOT NULLs carrier inserts cannot satisfy, dropped only where
  -- the column exists (a carrier-shaped table never had them).
  FOREACH t IN ARRAY ARRAY['handover_batches', 'custody_transfers'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      FOREACH col IN ARRAY (CASE t
        WHEN 'handover_batches' THEN ARRAY['project_id','batch_code','acceptance_stage','owner_id','due_at']
        ELSE ARRAY['handover_batch_id','project_id','from_user_id','to_user_id','asset_ref'] END) LOOP
        IF EXISTS (SELECT 1 FROM pg_attribute a
                    WHERE a.attrelid = to_regclass('public.' || t)
                      AND a.attname = col AND NOT a.attisdropped) THEN
          EXECUTE format('ALTER TABLE public.%I ALTER COLUMN %I DROP NOT NULL', t, col);
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  IF to_regclass('public.handover_batches') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'handover_batches_status_union_check') THEN
    ALTER TABLE public.handover_batches ADD CONSTRAINT handover_batches_status_union_check
      CHECK (status IN ('planned','ready','accepted','handed_over','rejected','SUBMITTED_TO_OM','CONFIRMED','CANCELLED'));
  END IF;
  IF to_regclass('public.custody_transfers') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'custody_transfers_status_union_check') THEN
    ALTER TABLE public.custody_transfers ADD CONSTRAINT custody_transfers_status_union_check
      CHECK (status IN ('pending','accepted','rejected'));
  END IF;
END $$;
