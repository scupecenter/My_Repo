-- 999733_batch_handover (O&M 3/8): Batch Handover over the existing engines only.
-- Mirror: apps/api/prisma/migrations/999733_batch_handover/migration.sql (byte-identical).
--
-- WHAT THIS CHANGES
--   * Setting `om.batch_handover` = {"version":0,"enabled":false,"dlp_months":12,
--     "hypercare_days":30,"readiness_threshold":80}. OFF by default; while off every
--     handover door refuses (fail closed). Changed only through
--     admin_save_batch_handover (System Admin, reason, step-up, If-Match, audited),
--     guarded by settings_guarded_keys and declared in the settings registry.
--   * handover_batches / handover_batch_items: one batch per handover wave with a
--     trigger_kind of PAC, HOTO, FAC or LEGACY. Every item (a site, or a spare part
--     line inside the same batch) carries its OWN independent decision:
--     ACCEPT, ACCEPT_WITH_SNAGS or REJECT, always with a reason for the last two.
--     Rejecting 1 of 5 never touches the other 4 (proven in the test).
--   * handover_dossiers: the frozen evidence pack per item. Links and per-document
--     sha256 hashes are frozen once, a dossier_hash covers the canonical pack, and
--     an immutability trigger refuses every later UPDATE/DELETE. Re-freezing the
--     identical pack is idempotent; a different pack is refused.
--   * PAC accept starts the DLP counter in the existing warranty_dlp register
--     (start_basis PAC, idempotent on the batch item) and transfers OPERATIONAL
--     responsibility only (sites.operational_status/since). It never transfers the
--     contract and never releases retention.
--   * FAC accept requires the O&M sign-off (name + date) and ZERO open critical
--     snags across both CW and TE scopes; only then does it transfer the contract
--     (pmo_contracts.om_transferred_at/by + a pmo_contract_events row), release the
--     retention hold (item retention_status held -> released) and stamp fac_date
--     on the DLP record. HOTO/LEGACY accept transfers operational responsibility
--     and requires a frozen dossier first.
--   * Readiness / Go-No-Go is computed live from the existing snags table (CW+TE),
--     the frozen dossier and the configured threshold; hypercare runs from the
--     acceptance date for the configured days. No parallel engine, register, queue
--     or notification surface: decisions write audit rows (log_audit_write) and one
--     idempotent row in the ONE existing automation_event_outbox
--     (source batch_handover, dedupe_key per item+decision) in the same
--     transaction, so a decision event is never lost while orchestration is off;
--     the existing drain consumes it later.
--   * Spare parts are a line inside the batch (item_kind spare, warehouse_items
--     link, quantity, serial/lot), decided independently like a site; a spare
--     acceptance transfers custody only, never site operational status or DLP.
--
-- GRANTS (complete and disclosed; nothing else is granted by this migration)
--   * pmis_definer: SELECT, INSERT, UPDATE on the three tables; EXECUTE on every
--     function below (owner pmis_definer). pmis_reset_owner: SELECT, DELETE
--     (project data). sham_app/pmis_app: EXECUTE on the doors only, no table
--     grant; ENABLE + FORCE RLS with a definer-only policy (9178/999685 pattern).
-- 999733 verified free on main ea7bfb3e611b and in migration-reservations.md;
-- sorts after 9639 (settings registry) and before the 9997 policy sweep and the
-- 9998 definer patch, so both stay final. Additive and safe to repeat.

SELECT set_config('app.region_ids', '*', true);


-- =====================================================================
-- O&M handover/custody UNION block (fold of #4468/999742 into #4466
-- 999721+999745 and #4470/999733 into #4481 999722+999733, 2026-12-26).
-- The same idempotent block runs at the top and tail of 999721, 999722,
-- 999733 and 999745: whichever carrier creates a shared table first,
-- the union columns/checks land before any index, view or door uses
-- them, and no carrier's rows, doors or vocabulary are lost. Tables:
-- custody_transfers (999721 ledger + 999722 finalize rows + 999745
-- dual axes), handover_batches / handover_dossiers (999722 + 999733 +
-- 999745), handover_batch_items (999733 + 999745). sites.project_id
-- never changes; no parallel table or engine is introduced.
-- =====================================================================
ALTER TABLE public.sites
  ADD COLUMN IF NOT EXISTS acceptance_state text NOT NULL DEFAULT 'LEGACY_UNVERIFIED';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_acceptance_state_check'
                   AND conrelid = 'public.sites'::regclass) THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_acceptance_state_check
      CHECK (acceptance_state IN ('LEGACY_UNVERIFIED', 'IN_EXECUTION', 'IN_DLP',
                                  'FAC_READY', 'FAC_APPROVED', 'PARTIAL_HANDOVER'));
  END IF;
END $$;
ALTER TABLE public.pmo_contracts ADD COLUMN IF NOT EXISTS contract_role text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_contracts_contract_role_check'
                   AND conrelid = 'public.pmo_contracts'::regclass) THEN
    ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_contract_role_check
      CHECK (contract_role IS NULL OR contract_role IN ('DELIVERY_EPC', 'OM_SLA', 'WARRANTY_DLP'));
  END IF;
END $$;
ALTER TABLE public.warehouse_serials
  ADD COLUMN IF NOT EXISTS lifecycle_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS replaced_by_serial_id uuid REFERENCES public.warehouse_serials (id) ON DELETE SET NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_serials_lifecycle_check'
                   AND conrelid = 'public.warehouse_serials'::regclass) THEN
    ALTER TABLE public.warehouse_serials ADD CONSTRAINT warehouse_serials_lifecycle_check
      CHECK (lifecycle_status IN ('active', 'replaced', 'retired'));
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.custody_transfers') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.custody_transfers
      ADD COLUMN IF NOT EXISTS seq bigint GENERATED ALWAYS AS IDENTITY,
      ADD COLUMN IF NOT EXISTS contract_owner_party_id uuid,
      ADD COLUMN IF NOT EXISTS operational_custody_party_id uuid,
      ADD COLUMN IF NOT EXISTS prev_contract_owner_party_id uuid,
      ADD COLUMN IF NOT EXISTS prev_operational_custody_party_id uuid,
      ADD COLUMN IF NOT EXISTS custody_phase text NOT NULL DEFAULT ''DELIVERY'',
      ADD COLUMN IF NOT EXISTS verification text NOT NULL DEFAULT ''LEGACY_UNVERIFIED'',
      ADD COLUMN IF NOT EXISTS supersedes_id uuid,
      ADD COLUMN IF NOT EXISTS evidence_ref text,
      ADD COLUMN IF NOT EXISTS reason text,
      ADD COLUMN IF NOT EXISTS effective_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN IF NOT EXISTS recorded_by uuid,
      ADD COLUMN IF NOT EXISTS project_id uuid,
      ADD COLUMN IF NOT EXISTS item_type text NOT NULL DEFAULT ''SITE'',
      ADD COLUMN IF NOT EXISTS spare_ref text,
      ADD COLUMN IF NOT EXISTS contract_owner text,
      ADD COLUMN IF NOT EXISTS operational_custody text,
      ADD COLUMN IF NOT EXISTS trigger_type text,
      ADD COLUMN IF NOT EXISTS batch_id uuid,
      ADD COLUMN IF NOT EXISTS batch_item_id uuid,
      ADD COLUMN IF NOT EXISTS item_id uuid,
      ADD COLUMN IF NOT EXISTS contract_id uuid,
      ADD COLUMN IF NOT EXISTS dlp_start_date date,
      ADD COLUMN IF NOT EXISTS dlp_end_date date,
      ADD COLUMN IF NOT EXISTS dlp_status text,
      ADD COLUMN IF NOT EXISTS decided_by uuid,
      ADD COLUMN IF NOT EXISTS decided_at timestamptz,
      ADD COLUMN IF NOT EXISTS idempotency_key text,
      ADD COLUMN IF NOT EXISTS custody_kind text,
      ADD COLUMN IF NOT EXISTS entity_type text,
      ADD COLUMN IF NOT EXISTS entity_id text,
      ADD COLUMN IF NOT EXISTS entity_ref text,
      ADD COLUMN IF NOT EXISTS from_holder text,
      ADD COLUMN IF NOT EXISTS to_holder text,
      ADD COLUMN IF NOT EXISTS from_kind text,
      ADD COLUMN IF NOT EXISTS to_kind text,
      ADD COLUMN IF NOT EXISTS decision text,
      ADD COLUMN IF NOT EXISTS transferred_by uuid,
      ADD COLUMN IF NOT EXISTS transferred_at timestamptz NOT NULL DEFAULT now()';
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS custody_transfers_idempotency_key_key
               ON public.custody_transfers (idempotency_key)';
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS custody_transfers_item_kind_key
               ON public.custody_transfers (item_id, custody_kind)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS custody_transfers_batch_idx
               ON public.custody_transfers (batch_id) WHERE batch_id IS NOT NULL';
    -- Cross-carrier inserts do not all carry every column; the doors
    -- validate what they write, so union columns stay nullable.
    EXECUTE 'ALTER TABLE public.custody_transfers
      ALTER COLUMN batch_id DROP NOT NULL,
      ALTER COLUMN item_id DROP NOT NULL,
      ALTER COLUMN project_id DROP NOT NULL,
      ALTER COLUMN custody_kind DROP NOT NULL,
      ALTER COLUMN entity_type DROP NOT NULL,
      ALTER COLUMN entity_id DROP NOT NULL,
      ALTER COLUMN entity_ref DROP NOT NULL,
      ALTER COLUMN from_holder DROP NOT NULL,
      ALTER COLUMN to_holder DROP NOT NULL,
      ALTER COLUMN from_kind DROP NOT NULL,
      ALTER COLUMN to_kind DROP NOT NULL,
      ALTER COLUMN decision DROP NOT NULL,
      ALTER COLUMN transferred_by DROP NOT NULL,
      ALTER COLUMN contract_owner DROP NOT NULL,
      ALTER COLUMN operational_custody DROP NOT NULL,
      ALTER COLUMN trigger_type DROP NOT NULL,
      ALTER COLUMN idempotency_key DROP NOT NULL';
  END IF;
END $$;
DO $$
DECLARE c text;
BEGIN
  IF to_regclass('public.custody_transfers') IS NOT NULL THEN
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.custody_transfers'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%discipline%';
    IF c IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_constraint
          WHERE conrelid = 'public.custody_transfers'::regclass
            AND pg_get_constraintdef(oid) LIKE '%FULL_SITE%'
            AND pg_get_constraintdef(oid) LIKE '%a-z%') THEN
      EXECUTE format('ALTER TABLE public.custody_transfers DROP CONSTRAINT %I', c);
      ALTER TABLE public.custody_transfers ADD CONSTRAINT custody_transfers_discipline_check
        CHECK (discipline IN ('CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE')
               OR discipline ~ '^[a-z][a-z0-9_]{1,40}$');
    END IF;
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.handover_batches') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.handover_batches
      ADD COLUMN IF NOT EXISTS site_id uuid,
      ADD COLUMN IF NOT EXISTS scope text,
      ADD COLUMN IF NOT EXISTS outcome text,
      ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT ''VERIFIED'',
      ADD COLUMN IF NOT EXISTS parent_batch_id uuid,
      ADD COLUMN IF NOT EXISTS contract_owner text,
      ADD COLUMN IF NOT EXISTS operational_custodian text,
      ADD COLUMN IF NOT EXISTS pac_date date,
      ADD COLUMN IF NOT EXISTS dlp_start date,
      ADD COLUMN IF NOT EXISTS dlp_end date,
      ADD COLUMN IF NOT EXISTS dlp_months integer NOT NULL DEFAULT 12,
      ADD COLUMN IF NOT EXISTS fac_date date,
      ADD COLUMN IF NOT EXISTS hoto_date date,
      ADD COLUMN IF NOT EXISTS decision_reason text,
      ADD COLUMN IF NOT EXISTS trigger_type text,
      ADD COLUMN IF NOT EXISTS trigger_kind text,
      ADD COLUMN IF NOT EXISTS region_id integer,
      ADD COLUMN IF NOT EXISTS hypercare_days integer,
      ADD COLUMN IF NOT EXISTS contract_id uuid,
      ADD COLUMN IF NOT EXISTS om_signed_by uuid,
      ADD COLUMN IF NOT EXISTS om_signed_at timestamptz,
      ADD COLUMN IF NOT EXISTS submitted_by uuid,
      ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
      ADD COLUMN IF NOT EXISTS confirmed_by uuid,
      ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
      ADD COLUMN IF NOT EXISTS decided_by uuid,
      ADD COLUMN IF NOT EXISTS decided_at timestamptz,
      ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1';
    EXECUTE 'ALTER TABLE public.handover_batches
      ALTER COLUMN project_id DROP NOT NULL,
      ALTER COLUMN site_id DROP NOT NULL,
      ALTER COLUMN scope DROP NOT NULL,
      ALTER COLUMN contract_owner DROP NOT NULL,
      ALTER COLUMN operational_custodian DROP NOT NULL,
      ALTER COLUMN trigger_type DROP NOT NULL,
      ALTER COLUMN dlp_months DROP NOT NULL';
  END IF;
END $$;
DO $$
DECLARE c text;
BEGIN
  IF to_regclass('public.handover_batches') IS NOT NULL THEN
    -- status vocabulary union (999722 OPEN.., 999733 draft.., 999745 SUBMITTED_TO_OM..)
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.handover_batches'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%status%OPEN%';
    IF c IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_constraint
          WHERE conrelid = 'public.handover_batches'::regclass
            AND pg_get_constraintdef(oid) LIKE '%SUBMITTED_TO_OM%'
            AND pg_get_constraintdef(oid) LIKE '%draft%') THEN
      EXECUTE format('ALTER TABLE public.handover_batches DROP CONSTRAINT %I', c);
      ALTER TABLE public.handover_batches ADD CONSTRAINT handover_batches_status_check
        CHECK (status IN ('OPEN', 'DECIDED', 'CLOSED', 'CANCELLED',
                           'draft', 'open', 'decided', 'closed', 'cancelled',
                           'SUBMITTED_TO_OM', 'CONFIRMED'));
    END IF;
    -- 999722 decided/closed reason gate would refuse 999733/999745 status moves
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.handover_batches'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%decision_reason%'
       AND pg_get_constraintdef(oid) LIKE '%DECIDED%';
    IF c IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.handover_batches DROP CONSTRAINT %I', c);
    END IF;
    -- scope vocabulary union
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.handover_batches'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%scope%CW%';
    IF c IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_constraint
          WHERE conrelid = 'public.handover_batches'::regclass
            AND pg_get_constraintdef(oid) LIKE '%FULL_SITE%') THEN
      EXECUTE format('ALTER TABLE public.handover_batches DROP CONSTRAINT %I', c);
      ALTER TABLE public.handover_batches ADD CONSTRAINT handover_batches_scope_check
        CHECK (scope IS NULL OR scope IN ('CW', 'TE', 'ALL', 'POWER', 'FIBER', 'FULL_SITE'));
    END IF;
    -- code length union (999722 60, 999733 80)
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.handover_batches'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%code%'
       AND pg_get_constraintdef(oid) LIKE '%60%';
    IF c IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.handover_batches DROP CONSTRAINT %I', c);
      ALTER TABLE public.handover_batches ADD CONSTRAINT handover_batches_code_check
        CHECK (char_length(btrim(code)) BETWEEN 1 AND 80);
    END IF;
    -- trigger_kind vocabulary (LEGACY beside LEGACY_HOTO_BACKFILL)
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'handover_batches_trigger_kind_check'
                     AND conrelid = 'public.handover_batches'::regclass) THEN
      ALTER TABLE public.handover_batches ADD CONSTRAINT handover_batches_trigger_kind_check
        CHECK (trigger_kind IS NULL OR trigger_kind IN ('PAC', 'HOTO', 'FAC', 'LEGACY', 'LEGACY_HOTO_BACKFILL'));
    END IF;
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.handover_dossiers') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.handover_dossiers
      ADD COLUMN IF NOT EXISTS batch_id uuid,
      ADD COLUMN IF NOT EXISTS version integer,
      ADD COLUMN IF NOT EXISTS manifest jsonb,
      ADD COLUMN IF NOT EXISTS batch_item_id uuid,
      ADD COLUMN IF NOT EXISTS links jsonb NOT NULL DEFAULT ''[]''::jsonb,
      ADD COLUMN IF NOT EXISTS hashes jsonb NOT NULL DEFAULT ''[]''::jsonb,
      ADD COLUMN IF NOT EXISTS site_id uuid,
      ADD COLUMN IF NOT EXISTS project_id uuid,
      ADD COLUMN IF NOT EXISTS discipline text,
      ADD COLUMN IF NOT EXISTS trigger_type text,
      ADD COLUMN IF NOT EXISTS snapshot jsonb NOT NULL DEFAULT ''{}''::jsonb,
      ADD COLUMN IF NOT EXISTS snapshot_hash text,
      ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT ''FROZEN'',
      ADD COLUMN IF NOT EXISTS signed_at timestamptz,
      ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now()';
    EXECUTE 'ALTER TABLE public.handover_dossiers
      ALTER COLUMN batch_id DROP NOT NULL,
      ALTER COLUMN manifest DROP NOT NULL,
      ALTER COLUMN frozen_by DROP NOT NULL,
      ALTER COLUMN version DROP NOT NULL';
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS handover_dossiers_batch_item_key
               ON public.handover_dossiers (batch_item_id)';
    -- signed_by is text (999722 sign-off name) beside uuid (999745 actor)
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'handover_dossiers'
                  AND column_name = 'signed_by' AND data_type = 'uuid') THEN
      EXECUTE 'ALTER TABLE public.handover_dossiers
                 ALTER COLUMN signed_by TYPE text USING signed_by::text';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'handover_dossiers'
                      AND column_name = 'signed_by') THEN
      EXECUTE 'ALTER TABLE public.handover_dossiers ADD COLUMN signed_by text';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'handover_dossiers'
                      AND column_name = 'frozen_by') THEN
      EXECUTE 'ALTER TABLE public.handover_dossiers ADD COLUMN frozen_by uuid';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'handover_dossiers'
                      AND column_name = 'frozen_at') THEN
      EXECUTE 'ALTER TABLE public.handover_dossiers
                 ADD COLUMN frozen_at timestamptz NOT NULL DEFAULT now()';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'handover_dossiers'
                      AND column_name = 'dossier_hash') THEN
      EXECUTE 'ALTER TABLE public.handover_dossiers ADD COLUMN dossier_hash text';
    END IF;
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.handover_batch_items') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.handover_batch_items
      ADD COLUMN IF NOT EXISTS project_id uuid,
      ADD COLUMN IF NOT EXISTS open_critical_snags integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS snapshot jsonb NOT NULL DEFAULT ''{}''::jsonb,
      ADD COLUMN IF NOT EXISTS item_kind text NOT NULL DEFAULT ''site'',
      ADD COLUMN IF NOT EXISTS item_type text NOT NULL DEFAULT ''SITE'',
      ADD COLUMN IF NOT EXISTS operational_custody text NOT NULL DEFAULT ''DELIVERY'',
      ADD COLUMN IF NOT EXISTS contract_custody text NOT NULL DEFAULT ''DELIVERY'',
      ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT ''VERIFIED'',
      ADD COLUMN IF NOT EXISTS spare_item_id uuid,
      ADD COLUMN IF NOT EXISTS quantity numeric(19, 3),
      ADD COLUMN IF NOT EXISTS contract_id uuid,
      ADD COLUMN IF NOT EXISTS decision_reason text,
      ADD COLUMN IF NOT EXISTS reject_reason text,
      ADD COLUMN IF NOT EXISTS om_signoff_name text,
      ADD COLUMN IF NOT EXISTS om_signoff_date date,
      ADD COLUMN IF NOT EXISTS readiness_score integer,
      ADD COLUMN IF NOT EXISTS go_no_go text,
      ADD COLUMN IF NOT EXISTS operational_transferred_at timestamptz,
      ADD COLUMN IF NOT EXISTS spare_transferred_at timestamptz,
      ADD COLUMN IF NOT EXISTS dlp_entity_id uuid,
      ADD COLUMN IF NOT EXISTS contract_transferred_at timestamptz,
      ADD COLUMN IF NOT EXISTS retention_hold_amount numeric(19, 2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS retention_currency text NOT NULL DEFAULT ''LYD'',
      ADD COLUMN IF NOT EXISTS retention_status text NOT NULL DEFAULT ''held'',
      ADD COLUMN IF NOT EXISTS retention_released_at timestamptz,
      ADD COLUMN IF NOT EXISTS hypercare_start date,
      ADD COLUMN IF NOT EXISTS hypercare_end date,
      ADD COLUMN IF NOT EXISTS created_by uuid,
      ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now()';
    EXECUTE 'ALTER TABLE public.handover_batch_items ALTER COLUMN site_id DROP NOT NULL';
    EXECUTE 'ALTER TABLE public.handover_batch_items ALTER COLUMN decision DROP NOT NULL';
  END IF;
END $$;
DO $$
DECLARE c text;
BEGIN
  IF to_regclass('public.handover_batch_items') IS NOT NULL THEN
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.handover_batch_items'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%decision%ACCEPT%'
       AND pg_get_constraintdef(oid) NOT LIKE '%decision_reason%'
       AND pg_get_constraintdef(oid) NOT LIKE '%reject_reason%';
    IF c IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_constraint
          WHERE conrelid = 'public.handover_batch_items'::regclass
            AND pg_get_constraintdef(oid) LIKE '%PENDING%'
            AND pg_get_constraintdef(oid) LIKE '%decision%') THEN
      EXECUTE format('ALTER TABLE public.handover_batch_items DROP CONSTRAINT %I', c);
      ALTER TABLE public.handover_batch_items ADD CONSTRAINT handover_batch_items_decision_check
        CHECK (decision IS NULL OR decision IN ('PENDING', 'ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT'));
    END IF;
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.handover_batch_items'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%discipline%CW%';
    IF c IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_constraint
          WHERE conrelid = 'public.handover_batch_items'::regclass
            AND pg_get_constraintdef(oid) LIKE '%FULL_SITE%'
            AND pg_get_constraintdef(oid) LIKE '%ALL%') THEN
      EXECUTE format('ALTER TABLE public.handover_batch_items DROP CONSTRAINT %I', c);
      ALTER TABLE public.handover_batch_items ADD CONSTRAINT handover_batch_items_discipline_check
        CHECK (discipline IN ('CW', 'TE', 'ALL', 'POWER', 'FIBER', 'FULL_SITE'));
    END IF;
  END IF;
END $$;
-- =====================================================================


-- ---------------------------------------------------------------- setting
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.batch_handover',
        '{"version": 0, "enabled": false, "dlp_months": 12, "hypercare_days": 30, "readiness_threshold": 80}'::jsonb,
        'Batch Handover (999733): the switch (off by default), DLP months started at PAC, hypercare days after acceptance and the readiness Go threshold. Changed only through admin_save_batch_handover.',
        now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_batch_handover' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_batch_handover BEFORE INSERT ON public.settings FOR EACH ROW
      WHEN (NEW.key = 'om.batch_handover') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_batch_handover_update' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_batch_handover_update BEFORE UPDATE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.batch_handover' OR NEW.key = 'om.batch_handover') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_batch_handover_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_batch_handover_delete BEFORE DELETE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.batch_handover') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.batch_handover', 'data', 'object',
   '{"version": 0, "enabled": false, "dlp_months": 12, "hypercare_days": 30, "readiness_threshold": 80}'::jsonb,
   'admin_save_batch_handover', '/admin/settings/registers/batch-handover',
   'Batch Handover (999733): switch (off by default), DLP months, hypercare days, readiness Go threshold.',
   'batch handover (999733): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","dlp_months","hypercare_days","readiness_threshold"]}'::jsonb,
   '{"control":"json","section":"registers/batch-handover","label_en":"Batch Handover","label_ar":"التسليم بالدفعات","order":119}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/registers/batch-handover","en":"Batch Handover settings screen","ar":"شاشة إعدادات التسليم بالدفعات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.handover_batches (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code            text NOT NULL UNIQUE CHECK (char_length(btrim(code)) BETWEEN 1 AND 80),
  title           text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 300),
  trigger_kind    text NOT NULL CHECK (trigger_kind IN ('PAC', 'HOTO', 'FAC', 'LEGACY')),
  project_id      uuid REFERENCES public.projects (id) ON DELETE SET NULL,
  region_id       integer,
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'decided', 'closed', 'cancelled')),
  hypercare_days  integer CHECK (hypercare_days IS NULL OR hypercare_days BETWEEN 0 AND 365),
  dlp_months      integer CHECK (dlp_months IS NULL OR dlp_months BETWEEN 1 AND 120),
  created_by      uuid,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  decided_at      timestamptz
);
CREATE INDEX IF NOT EXISTS handover_batches_project_idx ON public.handover_batches (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_batches_status_idx ON public.handover_batches (status, trigger_kind);
COMMENT ON TABLE public.handover_batches IS '999733: one Batch Handover wave (PAC/HOTO/FAC/LEGACY); items decide independently.';

CREATE TABLE IF NOT EXISTS public.handover_batch_items (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id                  uuid NOT NULL REFERENCES public.handover_batches (id) ON DELETE CASCADE,
  item_kind                 text NOT NULL DEFAULT 'site' CHECK (item_kind IN ('site', 'spare')),
  discipline                text NOT NULL DEFAULT 'ALL' CHECK (discipline IN ('CW', 'TE', 'ALL')),
  operational_custody       text NOT NULL DEFAULT 'DELIVERY' CHECK (operational_custody IN ('DELIVERY', 'OM')),
  contract_custody          text NOT NULL DEFAULT 'DELIVERY' CHECK (contract_custody IN ('DELIVERY', 'OM')),
  verification_status       text NOT NULL DEFAULT 'VERIFIED' CHECK (verification_status IN ('VERIFIED', 'LEGACY_UNVERIFIED')),
  site_id                   uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  spare_item_id             uuid REFERENCES public.warehouse_items (id) ON DELETE SET NULL,
  spare_ref                 text CHECK (spare_ref IS NULL OR char_length(btrim(spare_ref)) BETWEEN 1 AND 200),
  quantity                  numeric(19, 3) CHECK (quantity IS NULL OR quantity > 0),
  contract_id               uuid REFERENCES public.pmo_contracts (id) ON DELETE SET NULL,
  decision                  text CHECK (decision IS NULL OR decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT')),
  decision_reason           text CHECK (decision_reason IS NULL OR char_length(btrim(decision_reason)) BETWEEN 3 AND 2000),
  decided_by                uuid,
  decided_at                timestamptz,
  om_signoff_name           text,
  om_signoff_date           date,
  readiness_score           integer CHECK (readiness_score IS NULL OR readiness_score BETWEEN 0 AND 100),
  go_no_go                  text CHECK (go_no_go IS NULL OR go_no_go IN ('GO', 'NO_GO')),
  operational_transferred_at timestamptz,
  spare_transferred_at      timestamptz,
  dlp_entity_id             uuid,
  contract_transferred_at   timestamptz,
  retention_hold_amount     numeric(19, 2) NOT NULL DEFAULT 0 CHECK (retention_hold_amount >= 0),
  retention_currency        text NOT NULL DEFAULT 'LYD' CHECK (retention_currency ~ '^[A-Z]{3}$'),
  retention_status          text NOT NULL DEFAULT 'held' CHECK (retention_status IN ('held', 'released', 'none')),
  retention_released_at     timestamptz,
  hypercare_start           date,
  hypercare_end             date,
  created_by                uuid,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CHECK (item_kind <> 'site' OR site_id IS NOT NULL),
  CHECK (item_kind <> 'spare' OR spare_item_id IS NOT NULL OR spare_ref IS NOT NULL),
  CHECK (decision IS NULL OR decided_at IS NOT NULL),
  CHECK (decision NOT IN ('ACCEPT_WITH_SNAGS', 'REJECT') OR decision_reason IS NOT NULL),
  CHECK (hypercare_end IS NULL OR hypercare_start IS NULL OR hypercare_end >= hypercare_start)
);
CREATE UNIQUE INDEX IF NOT EXISTS handover_batch_items_site_key
  ON public.handover_batch_items (batch_id, site_id, discipline) WHERE item_kind = 'site' AND site_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS handover_batch_items_spare_key
  ON public.handover_batch_items (batch_id, coalesce(spare_item_id::text, ''), coalesce(spare_ref, ''))
  WHERE item_kind = 'spare';
CREATE INDEX IF NOT EXISTS handover_batch_items_batch_idx ON public.handover_batch_items (batch_id, decision);
CREATE INDEX IF NOT EXISTS handover_batch_items_site_idx ON public.handover_batch_items (site_id) WHERE site_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_batch_items_contract_idx ON public.handover_batch_items (contract_id) WHERE contract_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_batch_items_spare_idx ON public.handover_batch_items (spare_item_id) WHERE spare_item_id IS NOT NULL;
COMMENT ON TABLE public.handover_batch_items IS '999733: one independently decided line of a handover batch (site or spare part).';

CREATE TABLE IF NOT EXISTS public.handover_dossiers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_item_id uuid NOT NULL UNIQUE REFERENCES public.handover_batch_items (id) ON DELETE CASCADE,
  links         jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(links) = 'array'),
  hashes        jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(hashes) = 'array'),
  dossier_hash  text NOT NULL CHECK (dossier_hash ~ '^[0-9a-f]{64}$'),
  frozen_by     uuid,
  frozen_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS handover_dossiers_item_idx ON public.handover_dossiers (batch_item_id);
COMMENT ON TABLE public.handover_dossiers IS '999733: frozen handover evidence pack (links + sha256 hashes); immutable once frozen.';

-- Operational responsibility and contract transfer land on the existing rows.
ALTER TABLE public.sites ADD COLUMN IF NOT EXISTS operational_status text NOT NULL DEFAULT 'not_operational'
  CHECK (operational_status IN ('not_operational', 'operational', 'suspended'));
ALTER TABLE public.sites ADD COLUMN IF NOT EXISTS operational_since date;
ALTER TABLE public.pmo_contracts ADD COLUMN IF NOT EXISTS om_transferred_at timestamptz;
ALTER TABLE public.pmo_contracts ADD COLUMN IF NOT EXISTS om_transferred_by uuid;
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.pmo_contract_events'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%event_type%';
  IF c IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pmo_contract_events'::regclass
         AND pg_get_constraintdef(oid) LIKE '%handover_transferred%') THEN
    EXECUTE format('ALTER TABLE public.pmo_contract_events DROP CONSTRAINT %I', c);
    ALTER TABLE public.pmo_contract_events ADD CONSTRAINT pmo_contract_events_event_type_check
      CHECK (event_type IN ('created', 'awarded', 'activated', 'suspended', 'resumed',
        'amendment_applied', 'renewal_started', 'renewal_completed', 'expired',
        'closed', 'terminated', 'note', 'handover_transferred'));
  END IF;
END $$;

-- Frozen means frozen: no UPDATE, no DELETE, for any role through SQL.
CREATE OR REPLACE FUNCTION public.handover_dossier_immutable() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'handover dossier % is frozen and immutable', OLD.id
    USING ERRCODE = 'restrict_violation';
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'handover_dossiers_immutable' AND NOT tgisinternal) THEN
    CREATE TRIGGER handover_dossiers_immutable
      BEFORE UPDATE OR DELETE ON public.handover_dossiers
      FOR EACH ROW EXECUTE FUNCTION public.handover_dossier_immutable();
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['handover_batches', 'handover_batch_items', 'handover_dossiers'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'rls_definer') THEN
      EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('GRANT SELECT, DELETE ON public.%I TO pmis_reset_owner', t);
    END IF;
  END LOOP;
END $$;
-- Site-bound items carry the restrictive project_isolation policy (9432 pattern).
DO $$
DECLARE roles text;
BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
     AND to_regprocedure('public.app_site_project_visible(uuid)') IS NOT NULL
     AND to_regprocedure('public.app_is_seeding()') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                      AND tablename = 'handover_batch_items' AND policyname = 'project_isolation') THEN
    SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
      FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                        'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                        'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
     WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
    IF roles IS NULL THEN
      RAISE EXCEPTION '999733: no application/owner role exists; refusing to create the isolation policy';
    END IF;
    EXECUTE format('CREATE POLICY project_isolation ON public.handover_batch_items AS RESTRICTIVE FOR ALL TO %s USING (site_id IS NULL OR NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)) WITH CHECK (site_id IS NULL OR NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))', roles);
  END IF;
END $$;

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION public.batch_handover_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.batch_handover';
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'dlp_months', coalesce((v ->> 'dlp_months')::int, 12),
    'hypercare_days', coalesce((v ->> 'hypercare_days')::int, 30),
    'readiness_threshold', coalesce((v ->> 'readiness_threshold')::int, 80),
    'version', coalesce((v ->> 'version')::int, 0));
END $$;

CREATE OR REPLACE FUNCTION public.batch_handover_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.batch_handover_cfg();
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'Batch Handover is switched off in Settings.'));
  END IF;
  RETURN cfg;
END $$;

-- Readiness from the existing snags (CW and TE together), the frozen dossier
-- and the threshold. Critical open snags always mean NO_GO.
CREATE OR REPLACE FUNCTION public.handover_item_readiness(p_item public.handover_batch_items)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.batch_handover_cfg();
  crit int := 0; crit_cw int := 0; crit_te int := 0; open_all int := 0;
  has_dossier boolean; score int; reasons jsonb := '[]'::jsonb;
BEGIN
  IF p_item.site_id IS NOT NULL THEN
    SELECT count(*) FILTER (WHERE upper(coalesce(severity, '')) = 'CRITICAL'),
           count(*) FILTER (WHERE upper(coalesce(severity, '')) = 'CRITICAL' AND scope = 'CW'),
           count(*) FILTER (WHERE upper(coalesce(severity, '')) = 'CRITICAL' AND scope = 'TE'),
           count(*)
      INTO crit, crit_cw, crit_te, open_all
      FROM public.snags
     WHERE site_id = p_item.site_id AND status IN ('open', 'fix_uploaded', 'in_review')
       AND (p_item.discipline = 'ALL' OR scope = p_item.discipline);
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.handover_dossiers d WHERE d.batch_item_id = p_item.id)
    INTO has_dossier;
  score := greatest(0, 100 - 25 * crit - 10 * greatest(0, open_all - crit)
                      - CASE WHEN has_dossier THEN 0 ELSE 20 END);
  IF crit > 0 THEN reasons := reasons || jsonb_build_array('open_critical_snags'); END IF;
  IF open_all > crit THEN reasons := reasons || jsonb_build_array('open_snags'); END IF;
  IF NOT has_dossier THEN reasons := reasons || jsonb_build_array('dossier_not_frozen'); END IF;
  RETURN jsonb_build_object(
    'score', score,
    'go_no_go', CASE WHEN crit = 0 AND score >= (cfg ->> 'readiness_threshold')::int
                     THEN 'GO' ELSE 'NO_GO' END,
    'threshold', (cfg ->> 'readiness_threshold')::int,
    'open_snags', open_all, 'critical_snags', crit,
    'critical_cw', crit_cw, 'critical_te', crit_te,
    'dossier_frozen', has_dossier, 'reasons', reasons);
END $$;

CREATE OR REPLACE FUNCTION public.handover_item_json(p_item public.handover_batch_items)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.handover_dossiers%ROWTYPE;
BEGIN
  SELECT * INTO d FROM public.handover_dossiers WHERE batch_item_id = p_item.id;
  RETURN jsonb_build_object(
    'id', p_item.id, 'batch_id', p_item.batch_id, 'item_kind', p_item.item_kind,
    'discipline', p_item.discipline, 'operational_custody', p_item.operational_custody,
    'contract_custody', p_item.contract_custody, 'verification_status', p_item.verification_status,
    'site_id', p_item.site_id, 'spare_item_id', p_item.spare_item_id,
    'spare_ref', p_item.spare_ref, 'quantity', p_item.quantity,
    'contract_id', p_item.contract_id,
    'decision', p_item.decision, 'decision_reason', p_item.decision_reason,
    'decided_by', p_item.decided_by, 'decided_at', p_item.decided_at,
    'om_signoff_name', p_item.om_signoff_name, 'om_signoff_date', p_item.om_signoff_date,
    'readiness', public.handover_item_readiness(p_item),
    'operational_transferred_at', p_item.operational_transferred_at,
    'spare_transferred_at', p_item.spare_transferred_at,
    'dlp_entity_id', p_item.dlp_entity_id,
    'contract_transferred_at', p_item.contract_transferred_at,
    'retention_hold_amount', p_item.retention_hold_amount,
    'retention_currency', p_item.retention_currency,
    'retention_status', p_item.retention_status,
    'retention_released_at', p_item.retention_released_at,
    'hypercare_start', p_item.hypercare_start, 'hypercare_end', p_item.hypercare_end,
    'hypercare_active', p_item.hypercare_start IS NOT NULL
      AND CURRENT_DATE BETWEEN p_item.hypercare_start AND p_item.hypercare_end,
    'dossier', CASE WHEN d.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', d.id, 'links', d.links, 'hashes', d.hashes,
      'dossier_hash', d.dossier_hash, 'frozen_by', d.frozen_by, 'frozen_at', d.frozen_at) END);
END $$;

CREATE OR REPLACE FUNCTION public.handover_batch_json(p_batch public.handover_batches)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb; total int; decided int; accepted int; rejected int; go int;
BEGIN
  SELECT coalesce(jsonb_agg(public.handover_item_json(i) ORDER BY i.created_at, i.id), '[]'::jsonb),
         count(*), count(i.decision),
         count(*) FILTER (WHERE i.decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')),
         count(*) FILTER (WHERE i.decision = 'REJECT'),
         count(*) FILTER (WHERE (public.handover_item_readiness(i) ->> 'go_no_go') = 'GO')
    INTO items, total, decided, accepted, rejected, go
    FROM public.handover_batch_items i WHERE i.batch_id = p_batch.id;
  RETURN jsonb_build_object(
    'id', p_batch.id, 'code', p_batch.code, 'title', p_batch.title,
    'trigger_kind', p_batch.trigger_kind, 'project_id', p_batch.project_id,
    'region_id', p_batch.region_id, 'status', p_batch.status,
    'hypercare_days', p_batch.hypercare_days, 'dlp_months', p_batch.dlp_months,
    'created_by', p_batch.created_by, 'created_at', p_batch.created_at,
    'decided_at', p_batch.decided_at,
    'counts', jsonb_build_object('total', total, 'decided', decided,
      'pending', total - decided, 'accepted', accepted, 'rejected', rejected),
    'go_no_go', CASE WHEN total > 0 AND go = total THEN 'GO' ELSE 'NO_GO' END,
    'items', items);
END $$;

-- One idempotent Outbox row per occurrence in the ONE existing Outbox.
CREATE OR REPLACE FUNCTION public.batch_handover_emit(
  p_event text, p_item public.handover_batch_items, p_extra jsonb DEFAULT '{}'::jsonb)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  subj jsonb := jsonb_build_object(
    'event_name', 'handover.' || p_event, 'batch_id', p_item.batch_id,
    'batch_item_id', p_item.id, 'item_kind', p_item.item_kind,
    'site_id', p_item.site_id, 'decision', p_item.decision) || coalesce(p_extra, '{}'::jsonb);
  dedupe text := 'batch-handover:' || p_event || ':' || p_item.id::text
                 || ':' || coalesce(p_extra ->> 'occurrence_key', p_item.decision, 'none');
BEGIN
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (dedupe, 'batch_handover', 'handover_' || p_event, subj,
          public.automation_event_subject_key(subj, dedupe))
  ON CONFLICT (dedupe_key) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION public.batch_handover_actor_can(p_region integer, p_action text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  regs := public.wf_actor_regions('readiness', p_action::"PermissionAction");
  IF regs IS NULL THEN RETURN true; END IF;
  IF p_region IS NOT NULL THEN RETURN p_region = ANY (regs); END IF;
  RETURN cardinality(regs) > 0;
END $$;

-- ---------------------------------------------------------------- settings doors
CREATE OR REPLACE FUNCTION public.batch_handover_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'om.batch_handover';
  RETURN public.batch_handover_cfg()
         || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_batch_handover(
  p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'batch handover: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'om.batch_handover' FOR UPDATE;
  cur := public.batch_handover_cfg();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'dlp_months', 'hypercare_days', 'readiness_threshold') THEN
      errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.');
  END IF;
  IF coalesce(p_config ->> 'dlp_months', '') !~ '^[0-9]+$'
     OR (p_config ->> 'dlp_months')::int NOT BETWEEN 1 AND 120 THEN
    errs := errs || public.reg_err_item('/dlp_months', 'invalid', '1 to 120 months.');
  END IF;
  IF coalesce(p_config ->> 'hypercare_days', '') !~ '^[0-9]+$'
     OR (p_config ->> 'hypercare_days')::int NOT BETWEEN 0 AND 365 THEN
    errs := errs || public.reg_err_item('/hypercare_days', 'invalid', '0 to 365 days.');
  END IF;
  IF coalesce(p_config ->> 'readiness_threshold', '') !~ '^[0-9]+$'
     OR (p_config ->> 'readiness_threshold')::int NOT BETWEEN 0 AND 100 THEN
    errs := errs || public.reg_err_item('/readiness_threshold', 'invalid', '0 to 100.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  before := cur;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('om.batch_handover',
          jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled',
            'dlp_months', (p_config ->> 'dlp_months')::int,
            'hypercare_days', (p_config ->> 'hypercare_days')::int,
            'readiness_threshold', (p_config ->> 'readiness_threshold')::int),
          'Batch Handover (999733): the switch (off by default), DLP months started at PAC, hypercare days after acceptance and the readiness Go threshold. Changed only through admin_save_batch_handover.',
          public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
    updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.batch_handover_json();
  PERFORM public.log_audit_write('batch_handover_settings_update', 'setting', 'om.batch_handover',
    before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- ---------------------------------------------------------------- batch doors
CREATE OR REPLACE FUNCTION public.batch_handover_create(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.handover_batches%ROWTYPE; region int;
BEGIN
  PERFORM public.batch_handover_require_enabled();
  IF coalesce(p_body ->> 'trigger_kind', '') NOT IN ('PAC', 'HOTO', 'FAC', 'LEGACY') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/trigger_kind', 'invalid', 'PAC, HOTO, FAC or LEGACY.')));
  END IF;
  IF char_length(btrim(coalesce(p_body ->> 'code', ''))) NOT BETWEEN 1 AND 80
     OR char_length(btrim(coalesce(p_body ->> 'title', ''))) NOT BETWEEN 1 AND 300 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/code', 'invalid', 'A code and a title are required.')));
  END IF;
  region := nullif(p_body ->> 'region_id', '')::int;
  IF NOT public.batch_handover_actor_can(region, 'create') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'You may not create a handover batch here.'));
  END IF;
  INSERT INTO public.handover_batches
    (code, title, trigger_kind, trigger_type, project_id, region_id, status, hypercare_days, dlp_months, created_by)
  VALUES (btrim(p_body ->> 'code'), btrim(p_body ->> 'title'), p_body ->> 'trigger_kind',
          CASE WHEN p_body ->> 'trigger_kind' = 'LEGACY' THEN 'LEGACY_HOTO_BACKFILL'
               ELSE p_body ->> 'trigger_kind' END,
          nullif(p_body ->> 'project_id', '')::uuid, region, 'open',
          nullif(p_body ->> 'hypercare_days', '')::int,
          nullif(p_body ->> 'dlp_months', '')::int, public.app_actor())
  ON CONFLICT (code) DO NOTHING
  RETURNING * INTO b;
  IF b.id IS NULL THEN
    SELECT * INTO b FROM public.handover_batches WHERE code = btrim(p_body ->> 'code');
    RETURN public.handover_batch_json(b) || jsonb_build_object('created', false);
  END IF;
  PERFORM public.log_audit_write('handover_batch_created', 'handover_batch', b.id::text,
    NULL, jsonb_build_object('code', b.code, 'trigger_kind', b.trigger_kind),
    'Batch Handover created');
  RETURN public.handover_batch_json(b) || jsonb_build_object('created', true);
END $$;

-- Add site and/or spare lines. Duplicates return the existing line, never a copy.
CREATE OR REPLACE FUNCTION public.handover_batch_add_items(p_batch uuid, p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.handover_batches%ROWTYPE; e jsonb; it public.handover_batch_items%ROWTYPE;
  out_items jsonb := '[]'::jsonb; site_region int;
BEGIN
  PERFORM public.batch_handover_require_enabled();
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF b.status IN ('closed', 'cancelled') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'This handover batch is closed.'));
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/items', 'invalid', '1 to 500 items.')));
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF coalesce(e ->> 'item_kind', 'site') NOT IN ('site', 'spare') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/items/item_kind', 'invalid', 'site or spare.')));
    END IF;
    site_region := b.region_id;
    IF nullif(e ->> 'site_id', '') IS NOT NULL THEN
      SELECT region_id INTO site_region FROM public.sites WHERE id = (e ->> 'site_id')::uuid;
      IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    END IF;
    IF NOT public.batch_handover_actor_can(site_region, 'edit') THEN
      PERFORM public.wf_err('action_forbidden',
        jsonb_build_object('detail', 'You may not add handover items here.'));
    END IF;
    INSERT INTO public.handover_batch_items
      (batch_id, item_kind, discipline, verification_status, site_id, spare_item_id, spare_ref, quantity, contract_id, decision,
       retention_hold_amount, retention_currency, retention_status, created_by)
    VALUES (b.id, coalesce(e ->> 'item_kind', 'site'),
            coalesce(nullif(e ->> 'discipline', ''), 'ALL'),
            CASE WHEN b.trigger_kind = 'LEGACY' THEN 'LEGACY_UNVERIFIED' ELSE 'VERIFIED' END,
            nullif(e ->> 'site_id', '')::uuid,
            nullif(e ->> 'spare_item_id', '')::uuid,
            nullif(btrim(coalesce(e ->> 'spare_ref', '')), ''),
            nullif(e ->> 'quantity', '')::numeric,
            nullif(e ->> 'contract_id', '')::uuid,
            coalesce(nullif(e ->> 'retention_hold_amount', '')::numeric, 0),
            coalesce(nullif(e ->> 'retention_currency', ''), 'LYD'), NULL,
            CASE WHEN coalesce(nullif(e ->> 'retention_hold_amount', '')::numeric, 0) > 0
                 THEN 'held' ELSE 'none' END,
            public.app_actor())
    ON CONFLICT DO NOTHING
    RETURNING * INTO it;
    IF it.id IS NULL THEN
      SELECT * INTO it FROM public.handover_batch_items i
       WHERE i.batch_id = b.id AND i.item_kind = coalesce(e ->> 'item_kind', 'site')
         AND ((i.item_kind = 'site' AND i.site_id = nullif(e ->> 'site_id', '')::uuid
               AND i.discipline = coalesce(nullif(e ->> 'discipline', ''), 'ALL'))
           OR (i.item_kind = 'spare'
               AND coalesce(i.spare_item_id::text, '') = coalesce(e ->> 'spare_item_id', '')
               AND coalesce(i.spare_ref, '') = coalesce(nullif(btrim(coalesce(e ->> 'spare_ref', '')), ''), '')))
       LIMIT 1;
    END IF;
    out_items := out_items || jsonb_build_array(public.handover_item_json(it));
  END LOOP;
  UPDATE public.handover_batches SET updated_at = now() WHERE id = b.id;
  RETURN jsonb_build_object('batch_id', b.id, 'items', out_items);
END $$;

-- Freeze the evidence pack: links + per-document hashes, covered by one hash.
CREATE OR REPLACE FUNCTION public.handover_dossier_freeze(
  p_item uuid, p_links jsonb, p_hashes jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE it public.handover_batch_items%ROWTYPE; d public.handover_dossiers%ROWTYPE;
  h jsonb; pack_hash text;
BEGIN
  PERFORM public.batch_handover_require_enabled();
  SELECT * INTO it FROM public.handover_batch_items WHERE id = p_item FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF jsonb_typeof(coalesce(p_links, '[]'::jsonb)) IS DISTINCT FROM 'array'
     OR jsonb_typeof(coalesce(p_hashes, '[]'::jsonb)) IS DISTINCT FROM 'array'
     OR (jsonb_array_length(coalesce(p_links, '[]'::jsonb)) = 0
         AND jsonb_array_length(coalesce(p_hashes, '[]'::jsonb)) = 0) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/links', 'invalid', 'At least one link or hash.')));
  END IF;
  FOR h IN SELECT value FROM jsonb_array_elements(coalesce(p_hashes, '[]'::jsonb)) LOOP
    IF coalesce(h ->> 'sha256', '') !~ '^[0-9a-fA-F]{64}$'
       OR char_length(btrim(coalesce(h ->> 'ref', ''))) = 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/hashes', 'invalid', 'Each hash needs a ref and a sha256.')));
    END IF;
  END LOOP;
  pack_hash := encode(sha256(convert_to(
    jsonb_build_object('links', coalesce(p_links, '[]'::jsonb),
                       'hashes', coalesce(p_hashes, '[]'::jsonb))::text, 'UTF8')), 'hex');
  SELECT * INTO d FROM public.handover_dossiers WHERE batch_item_id = it.id;
  IF FOUND THEN
    IF d.dossier_hash = pack_hash THEN
      RETURN public.handover_item_json(it) || jsonb_build_object('created', false);
    END IF;
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail', 'The dossier is already frozen with different content.'));
  END IF;
  INSERT INTO public.handover_dossiers (batch_item_id, links, hashes, dossier_hash, frozen_by)
  VALUES (it.id, coalesce(p_links, '[]'::jsonb), coalesce(p_hashes, '[]'::jsonb),
          pack_hash, public.app_actor())
  RETURNING * INTO d;
  PERFORM public.log_audit_write('handover_dossier_frozen', 'handover_batch_item', it.id::text,
    NULL, jsonb_build_object('dossier_id', d.id, 'dossier_hash', d.dossier_hash,
      'links', jsonb_array_length(d.links), 'hashes', jsonb_array_length(d.hashes)),
    'Handover dossier frozen');
  PERFORM public.batch_handover_emit('dossier_frozen', it,
    jsonb_build_object('occurrence_key', d.dossier_hash, 'dossier_id', d.id));
  RETURN public.handover_item_json(it) || jsonb_build_object('created', true);
END $$;

-- The independent per-item decision and everything it triggers.
CREATE OR REPLACE FUNCTION public.batch_handover_item_decide(
  p_item uuid, p_decision text, p_reason text, p_signoff jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; b public.handover_batches%ROWTYPE; it public.handover_batch_items%ROWTYPE;
  ready jsonb; site_region int; months int; dlp_entity uuid; accept boolean;
BEGIN
  cfg := public.batch_handover_require_enabled();
  IF p_decision NOT IN ('ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/decision', 'invalid', 'ACCEPT, ACCEPT_WITH_SNAGS or REJECT.')));
  END IF;
  IF p_decision IN ('ACCEPT_WITH_SNAGS', 'REJECT')
     AND char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/reason', 'required', 'A reason is required for this decision.')));
  END IF;
  SELECT * INTO it FROM public.handover_batch_items WHERE id = p_item FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO b FROM public.handover_batches WHERE id = it.batch_id FOR UPDATE;
  IF b.status IN ('closed', 'cancelled') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'This handover batch is closed.'));
  END IF;
  site_region := b.region_id;
  IF it.site_id IS NOT NULL THEN
    SELECT region_id INTO site_region FROM public.sites WHERE id = it.site_id;
  END IF;
  IF NOT public.batch_handover_actor_can(site_region, 'approve') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'You may not decide this handover item.'));
  END IF;
  -- Idempotent replay: the same decision again changes nothing and emits nothing.
  IF it.decision IS NOT NULL AND it.decision <> 'PENDING' THEN
    IF it.decision = p_decision THEN
      RETURN public.handover_item_json(it) || jsonb_build_object('created', false);
    END IF;
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail', 'This item already carries a different decision.'));
  END IF;
  ready := public.handover_item_readiness(it);
  accept := p_decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS');
  IF accept AND (ready ->> 'critical_snags')::int > 0 THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail', 'Open critical snags (CW/TE) block acceptance; fix them or REJECT.',
      'critical_cw', (ready ->> 'critical_cw')::int,
      'critical_te', (ready ->> 'critical_te')::int));
  END IF;
  IF p_decision = 'ACCEPT_WITH_SNAGS' AND (ready ->> 'open_snags')::int = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/decision', 'invalid',
        'ACCEPT_WITH_SNAGS needs at least one open snag; use ACCEPT.')));
  END IF;
  IF accept AND b.trigger_kind IN ('HOTO', 'LEGACY', 'FAC')
     AND NOT (ready ->> 'dossier_frozen')::boolean THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail', 'Freeze the handover dossier before accepting.'));
  END IF;
  IF accept AND b.trigger_kind = 'LEGACY'
     AND (char_length(btrim(coalesce(p_signoff ->> 'name', ''))) < 3
          OR coalesce(p_signoff ->> 'date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/om_signoff', 'required',
        'LEGACY stays LEGACY_UNVERIFIED until the signed backfill sign-off.')));
  END IF;
  IF accept AND b.trigger_kind = 'FAC' THEN
    IF char_length(btrim(coalesce(p_signoff ->> 'name', ''))) < 3
       OR coalesce(p_signoff ->> 'date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/om_signoff', 'required',
          'FAC needs the O&M sign-off name and date.')));
    END IF;
    -- Zero critical is already enforced above for every acceptance; FAC names it.
  END IF;

  UPDATE public.handover_batch_items SET
    decision = p_decision,
    decision_reason = nullif(btrim(coalesce(p_reason, '')), ''),
    reject_reason = CASE WHEN p_decision = 'REJECT'
                         THEN nullif(btrim(coalesce(p_reason, '')), '') END,
    decided_by = public.app_actor(), decided_at = now(),
    om_signoff_name = CASE WHEN b.trigger_kind IN ('FAC', 'LEGACY') AND accept
                           THEN btrim(p_signoff ->> 'name') ELSE om_signoff_name END,
    om_signoff_date = CASE WHEN b.trigger_kind IN ('FAC', 'LEGACY') AND accept
                           THEN (p_signoff ->> 'date')::date ELSE om_signoff_date END,
    verification_status = CASE WHEN b.trigger_kind = 'LEGACY' AND accept
                               THEN 'VERIFIED' ELSE verification_status END,
    readiness_score = (ready ->> 'score')::int,
    go_no_go = ready ->> 'go_no_go',
    hypercare_start = CASE WHEN accept THEN CURRENT_DATE ELSE hypercare_start END,
    hypercare_end = CASE WHEN accept THEN CURRENT_DATE
      + coalesce(b.hypercare_days, (cfg ->> 'hypercare_days')::int) ELSE hypercare_end END,
    updated_at = now()
  WHERE id = it.id
  RETURNING * INTO it;

  IF accept AND it.item_kind = 'spare' THEN
    UPDATE public.handover_batch_items
       SET spare_transferred_at = now(), updated_at = now()
     WHERE id = it.id RETURNING * INTO it;
  ELSIF accept AND it.item_kind = 'site' THEN
    -- Operational responsibility moves on every site acceptance.
    UPDATE public.sites
       SET operational_status = 'operational',
           operational_since = coalesce(operational_since, CURRENT_DATE),
           updated_at = now()
     WHERE id = it.site_id;
    UPDATE public.handover_batch_items
       SET operational_transferred_at = now(), operational_custody = 'OM', updated_at = now()
     WHERE id = it.id RETURNING * INTO it;

    IF b.trigger_kind = 'PAC' THEN
      -- PAC starts DLP in the existing warranty_dlp register, idempotent on
      -- this batch item. Contract and retention deliberately do NOT move.
      months := coalesce(b.dlp_months, (cfg ->> 'dlp_months')::int);
      SELECT entity_id INTO dlp_entity FROM public.register_records
       WHERE register_key = 'warranty_dlp' AND is_current AND state <> 'voided'
         AND data ->> 'handover_batch_item_id' = it.id::text
       LIMIT 1;
      IF dlp_entity IS NULL THEN
        dlp_entity := gen_random_uuid();
        INSERT INTO public.register_records
          (entity_id, register_key, site_id, region_id, is_global, is_current, state,
           current_level, levels_required, level_round, created_by, approved_by,
           approved_at, source, data)
        VALUES (dlp_entity, 'warranty_dlp', it.site_id, site_region, false, true,
                'approved', 1, 2, 0, public.app_actor(), public.app_actor(), now(),
                'automation',
                jsonb_build_object(
                  'warranty_kind', 'SiteDlp', 'start_basis', 'PAC',
                  'start_date', to_char(CURRENT_DATE, 'YYYY-MM-DD'),
                  'months', months,
                  'end_date', to_char(CURRENT_DATE + (months || ' months')::interval, 'YYYY-MM-DD'),
                  'claim_status', 'None',
                  'handover_batch_id', b.id, 'handover_batch_item_id', it.id));
      END IF;
      UPDATE public.handover_batch_items SET dlp_entity_id = dlp_entity, updated_at = now()
       WHERE id = it.id RETURNING * INTO it;
    END IF;

    IF b.trigger_kind = 'FAC' THEN
      -- FAC only: transfer the contract and open the retention hold.
      IF it.contract_id IS NOT NULL THEN
        UPDATE public.pmo_contracts
           SET om_transferred_at = coalesce(om_transferred_at, now()),
               om_transferred_by = coalesce(om_transferred_by, public.app_actor()),
               updated_at = now(), updated_by = public.app_actor()
         WHERE id = it.contract_id;
        INSERT INTO public.pmo_contract_events (contract_id, event_type, actor_id, detail)
        SELECT it.contract_id, 'handover_transferred', public.app_actor(),
               jsonb_build_object('batch_id', b.id, 'batch_item_id', it.id,
                                  'om_signoff_name', it.om_signoff_name,
                                  'om_signoff_date', it.om_signoff_date)
         WHERE NOT EXISTS (SELECT 1 FROM public.pmo_contract_events e
                            WHERE e.contract_id = it.contract_id
                              AND e.event_type = 'handover_transferred'
                              AND e.detail ->> 'batch_item_id' = it.id::text);
        UPDATE public.handover_batch_items
           SET contract_transferred_at = now(), contract_custody = 'OM', updated_at = now()
         WHERE id = it.id RETURNING * INTO it;
      END IF;
      IF it.retention_status = 'held' THEN
        UPDATE public.handover_batch_items
           SET retention_status = 'released', retention_released_at = now(), updated_at = now()
         WHERE id = it.id RETURNING * INTO it;
      END IF;
      -- Stamp FAC on the running DLP record of this site, when one exists.
      UPDATE public.register_records
         SET data = jsonb_set(data, '{fac_date}', to_jsonb(to_char(CURRENT_DATE, 'YYYY-MM-DD'))),
             updated_at = now()
       WHERE register_key = 'warranty_dlp' AND site_id = it.site_id
         AND is_current AND state = 'approved'
         AND coalesce(data ->> 'fac_date', '') = '';
    END IF;
  END IF;

  -- Batch status follows its items; one rejection never blocks the rest.
  UPDATE public.handover_batches SET
    status = CASE WHEN NOT EXISTS (SELECT 1 FROM public.handover_batch_items i
                                    WHERE i.batch_id = b.id AND coalesce(i.decision, 'PENDING') = 'PENDING')
                  THEN 'decided' ELSE 'open' END,
    decided_at = CASE WHEN NOT EXISTS (SELECT 1 FROM public.handover_batch_items i
                                        WHERE i.batch_id = b.id AND coalesce(i.decision, 'PENDING') = 'PENDING')
                      THEN now() ELSE decided_at END,
    updated_at = now()
  WHERE id = b.id;

  PERFORM public.log_audit_write('handover_item_decided', 'handover_batch_item', it.id::text,
    NULL, jsonb_build_object('batch_id', b.id, 'trigger_kind', b.trigger_kind,
      'decision', it.decision, 'reason', it.decision_reason,
      'readiness_score', it.readiness_score, 'go_no_go', it.go_no_go,
      'dlp_entity_id', it.dlp_entity_id,
      'contract_transferred_at', it.contract_transferred_at,
      'retention_status', it.retention_status),
    coalesce(it.decision_reason, 'Batch Handover decision'));
  PERFORM public.batch_handover_emit('item_decided', it,
    jsonb_build_object('trigger_kind', b.trigger_kind,
      'retention_status', it.retention_status,
      'retention_hold_amount', it.retention_hold_amount,
      'dlp_entity_id', it.dlp_entity_id, 'contract_id', it.contract_id));
  RETURN public.handover_item_json(it) || jsonb_build_object('created', true);
END $$;

CREATE OR REPLACE FUNCTION public.batch_handover_get(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.handover_batches%ROWTYPE;
BEGIN
  PERFORM public.batch_handover_require_enabled();
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.batch_handover_actor_can(b.region_id, 'view') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'You may not view this handover batch.'));
  END IF;
  RETURN public.handover_batch_json(b);
END $$;

CREATE OR REPLACE FUNCTION public.handover_batch_list(p_trigger text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out_rows jsonb;
BEGIN
  PERFORM public.batch_handover_require_enabled();
  SELECT coalesce(jsonb_agg(public.handover_batch_json(b) - 'items'
                            ORDER BY b.created_at DESC), '[]'::jsonb)
    INTO out_rows
    FROM public.handover_batches b
   WHERE (p_trigger IS NULL OR b.trigger_kind = p_trigger)
     AND public.batch_handover_actor_can(b.region_id, 'view');
  RETURN jsonb_build_object('items', out_rows);
END $$;

-- Readiness / Go-No-Go / hypercare for one batch, live.
CREATE OR REPLACE FUNCTION public.handover_batch_readiness(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.handover_batches%ROWTYPE; j jsonb;
BEGIN
  j := public.batch_handover_get(p_batch);
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch;
  RETURN jsonb_build_object(
    'batch_id', b.id, 'code', b.code, 'trigger_kind', b.trigger_kind,
    'status', b.status, 'go_no_go', j ->> 'go_no_go', 'counts', j -> 'counts',
    'threshold', (public.batch_handover_cfg() ->> 'readiness_threshold')::int,
    'hypercare_days', coalesce(b.hypercare_days,
      (public.batch_handover_cfg() ->> 'hypercare_days')::int),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'item_kind', i.item_kind, 'site_id', i.site_id,
        'decision', i.decision, 'readiness', public.handover_item_readiness(i),
        'hypercare_start', i.hypercare_start, 'hypercare_end', i.hypercare_end,
        'hypercare_active', i.hypercare_start IS NOT NULL
          AND CURRENT_DATE BETWEEN i.hypercare_start AND i.hypercare_end,
        'hypercare_days_remaining', CASE WHEN i.hypercare_end IS NULL THEN NULL
          ELSE greatest(0, i.hypercare_end - CURRENT_DATE) END)
        ORDER BY i.created_at, i.id), '[]'::jsonb)
      FROM public.handover_batch_items i WHERE i.batch_id = b.id));
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'batch_handover_cfg()', 'batch_handover_require_enabled()',
    'handover_item_readiness(public.handover_batch_items)',
    'handover_item_json(public.handover_batch_items)',
    'handover_batch_json(public.handover_batches)',
    'batch_handover_emit(text,public.handover_batch_items,jsonb)',
    'batch_handover_actor_can(integer,text)', 'handover_dossier_immutable()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'batch_handover_json()', 'admin_save_batch_handover(jsonb,text,integer)',
    'batch_handover_create(jsonb)', 'handover_batch_add_items(uuid,jsonb)',
    'handover_dossier_freeze(uuid,jsonb,jsonb)',
    'batch_handover_item_decide(uuid,text,text,jsonb)',
    'batch_handover_get(uuid)', 'handover_batch_list(text)',
    'handover_batch_readiness(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- Data-reset decisions: project data, deleted with the sites part, patched into
-- the accumulating plan/core functions in place and idempotently (999685 pattern).
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['handover_dossiers', 'handover_batch_items', 'handover_batches'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN
        RAISE EXCEPTION 'data_reset_plan: the site_weather row was not found';
      END IF;
      def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
        '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''' || t || ''', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
      EXECUTE def;
    END IF;
    def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''site_weather''' IN def) = 0 THEN
        RAISE EXCEPTION 'data_reset_core: the site_weather anchor was not found';
      END IF;
      def := replace(def, '''site_weather'', ', '''site_weather'', ''' || t || ''', ');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'batch_handover_applied', 'setting', 'om.batch_handover',
        jsonb_build_object('migration', 999733, 'enabled', false),
        'Migration 999733: Batch Handover (PAC/HOTO/FAC/LEGACY), independent item decisions, frozen dossiers, PAC DLP + operational only, FAC sign-off + zero critical + contract transfer + retention release, spare lines, idempotent Outbox, readiness/Go-No-Go/hypercare; off by default.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'batch_handover_applied');


-- =====================================================================
-- O&M handover/custody UNION block (fold of #4468/999742 into #4466
-- 999721+999745 and #4470/999733 into #4481 999722+999733, 2026-12-26).
-- The same idempotent block runs at the top and tail of 999721, 999722,
-- 999733 and 999745: whichever carrier creates a shared table first,
-- the union columns/checks land before any index, view or door uses
-- them, and no carrier's rows, doors or vocabulary are lost. Tables:
-- custody_transfers (999721 ledger + 999722 finalize rows + 999745
-- dual axes), handover_batches / handover_dossiers (999722 + 999733 +
-- 999745), handover_batch_items (999733 + 999745). sites.project_id
-- never changes; no parallel table or engine is introduced.
-- =====================================================================
ALTER TABLE public.sites
  ADD COLUMN IF NOT EXISTS acceptance_state text NOT NULL DEFAULT 'LEGACY_UNVERIFIED';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_acceptance_state_check'
                   AND conrelid = 'public.sites'::regclass) THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_acceptance_state_check
      CHECK (acceptance_state IN ('LEGACY_UNVERIFIED', 'IN_EXECUTION', 'IN_DLP',
                                  'FAC_READY', 'FAC_APPROVED', 'PARTIAL_HANDOVER'));
  END IF;
END $$;
ALTER TABLE public.pmo_contracts ADD COLUMN IF NOT EXISTS contract_role text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_contracts_contract_role_check'
                   AND conrelid = 'public.pmo_contracts'::regclass) THEN
    ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_contract_role_check
      CHECK (contract_role IS NULL OR contract_role IN ('DELIVERY_EPC', 'OM_SLA', 'WARRANTY_DLP'));
  END IF;
END $$;
ALTER TABLE public.warehouse_serials
  ADD COLUMN IF NOT EXISTS lifecycle_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS replaced_by_serial_id uuid REFERENCES public.warehouse_serials (id) ON DELETE SET NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_serials_lifecycle_check'
                   AND conrelid = 'public.warehouse_serials'::regclass) THEN
    ALTER TABLE public.warehouse_serials ADD CONSTRAINT warehouse_serials_lifecycle_check
      CHECK (lifecycle_status IN ('active', 'replaced', 'retired'));
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.custody_transfers') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.custody_transfers
      ADD COLUMN IF NOT EXISTS seq bigint GENERATED ALWAYS AS IDENTITY,
      ADD COLUMN IF NOT EXISTS contract_owner_party_id uuid,
      ADD COLUMN IF NOT EXISTS operational_custody_party_id uuid,
      ADD COLUMN IF NOT EXISTS prev_contract_owner_party_id uuid,
      ADD COLUMN IF NOT EXISTS prev_operational_custody_party_id uuid,
      ADD COLUMN IF NOT EXISTS custody_phase text NOT NULL DEFAULT ''DELIVERY'',
      ADD COLUMN IF NOT EXISTS verification text NOT NULL DEFAULT ''LEGACY_UNVERIFIED'',
      ADD COLUMN IF NOT EXISTS supersedes_id uuid,
      ADD COLUMN IF NOT EXISTS evidence_ref text,
      ADD COLUMN IF NOT EXISTS reason text,
      ADD COLUMN IF NOT EXISTS effective_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN IF NOT EXISTS recorded_by uuid,
      ADD COLUMN IF NOT EXISTS project_id uuid,
      ADD COLUMN IF NOT EXISTS item_type text NOT NULL DEFAULT ''SITE'',
      ADD COLUMN IF NOT EXISTS spare_ref text,
      ADD COLUMN IF NOT EXISTS contract_owner text,
      ADD COLUMN IF NOT EXISTS operational_custody text,
      ADD COLUMN IF NOT EXISTS trigger_type text,
      ADD COLUMN IF NOT EXISTS batch_id uuid,
      ADD COLUMN IF NOT EXISTS batch_item_id uuid,
      ADD COLUMN IF NOT EXISTS item_id uuid,
      ADD COLUMN IF NOT EXISTS contract_id uuid,
      ADD COLUMN IF NOT EXISTS dlp_start_date date,
      ADD COLUMN IF NOT EXISTS dlp_end_date date,
      ADD COLUMN IF NOT EXISTS dlp_status text,
      ADD COLUMN IF NOT EXISTS decided_by uuid,
      ADD COLUMN IF NOT EXISTS decided_at timestamptz,
      ADD COLUMN IF NOT EXISTS idempotency_key text,
      ADD COLUMN IF NOT EXISTS custody_kind text,
      ADD COLUMN IF NOT EXISTS entity_type text,
      ADD COLUMN IF NOT EXISTS entity_id text,
      ADD COLUMN IF NOT EXISTS entity_ref text,
      ADD COLUMN IF NOT EXISTS from_holder text,
      ADD COLUMN IF NOT EXISTS to_holder text,
      ADD COLUMN IF NOT EXISTS from_kind text,
      ADD COLUMN IF NOT EXISTS to_kind text,
      ADD COLUMN IF NOT EXISTS decision text,
      ADD COLUMN IF NOT EXISTS transferred_by uuid,
      ADD COLUMN IF NOT EXISTS transferred_at timestamptz NOT NULL DEFAULT now()';
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS custody_transfers_idempotency_key_key
               ON public.custody_transfers (idempotency_key)';
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS custody_transfers_item_kind_key
               ON public.custody_transfers (item_id, custody_kind)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS custody_transfers_batch_idx
               ON public.custody_transfers (batch_id) WHERE batch_id IS NOT NULL';
    -- Cross-carrier inserts do not all carry every column; the doors
    -- validate what they write, so union columns stay nullable.
    EXECUTE 'ALTER TABLE public.custody_transfers
      ALTER COLUMN batch_id DROP NOT NULL,
      ALTER COLUMN item_id DROP NOT NULL,
      ALTER COLUMN project_id DROP NOT NULL,
      ALTER COLUMN custody_kind DROP NOT NULL,
      ALTER COLUMN entity_type DROP NOT NULL,
      ALTER COLUMN entity_id DROP NOT NULL,
      ALTER COLUMN entity_ref DROP NOT NULL,
      ALTER COLUMN from_holder DROP NOT NULL,
      ALTER COLUMN to_holder DROP NOT NULL,
      ALTER COLUMN from_kind DROP NOT NULL,
      ALTER COLUMN to_kind DROP NOT NULL,
      ALTER COLUMN decision DROP NOT NULL,
      ALTER COLUMN transferred_by DROP NOT NULL,
      ALTER COLUMN contract_owner DROP NOT NULL,
      ALTER COLUMN operational_custody DROP NOT NULL,
      ALTER COLUMN trigger_type DROP NOT NULL,
      ALTER COLUMN idempotency_key DROP NOT NULL';
  END IF;
END $$;
DO $$
DECLARE c text;
BEGIN
  IF to_regclass('public.custody_transfers') IS NOT NULL THEN
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.custody_transfers'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%discipline%';
    IF c IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_constraint
          WHERE conrelid = 'public.custody_transfers'::regclass
            AND pg_get_constraintdef(oid) LIKE '%FULL_SITE%'
            AND pg_get_constraintdef(oid) LIKE '%a-z%') THEN
      EXECUTE format('ALTER TABLE public.custody_transfers DROP CONSTRAINT %I', c);
      ALTER TABLE public.custody_transfers ADD CONSTRAINT custody_transfers_discipline_check
        CHECK (discipline IN ('CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE')
               OR discipline ~ '^[a-z][a-z0-9_]{1,40}$');
    END IF;
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.handover_batches') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.handover_batches
      ADD COLUMN IF NOT EXISTS site_id uuid,
      ADD COLUMN IF NOT EXISTS scope text,
      ADD COLUMN IF NOT EXISTS outcome text,
      ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT ''VERIFIED'',
      ADD COLUMN IF NOT EXISTS parent_batch_id uuid,
      ADD COLUMN IF NOT EXISTS contract_owner text,
      ADD COLUMN IF NOT EXISTS operational_custodian text,
      ADD COLUMN IF NOT EXISTS pac_date date,
      ADD COLUMN IF NOT EXISTS dlp_start date,
      ADD COLUMN IF NOT EXISTS dlp_end date,
      ADD COLUMN IF NOT EXISTS dlp_months integer NOT NULL DEFAULT 12,
      ADD COLUMN IF NOT EXISTS fac_date date,
      ADD COLUMN IF NOT EXISTS hoto_date date,
      ADD COLUMN IF NOT EXISTS decision_reason text,
      ADD COLUMN IF NOT EXISTS trigger_type text,
      ADD COLUMN IF NOT EXISTS trigger_kind text,
      ADD COLUMN IF NOT EXISTS region_id integer,
      ADD COLUMN IF NOT EXISTS hypercare_days integer,
      ADD COLUMN IF NOT EXISTS contract_id uuid,
      ADD COLUMN IF NOT EXISTS om_signed_by uuid,
      ADD COLUMN IF NOT EXISTS om_signed_at timestamptz,
      ADD COLUMN IF NOT EXISTS submitted_by uuid,
      ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
      ADD COLUMN IF NOT EXISTS confirmed_by uuid,
      ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
      ADD COLUMN IF NOT EXISTS decided_by uuid,
      ADD COLUMN IF NOT EXISTS decided_at timestamptz,
      ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1';
    EXECUTE 'ALTER TABLE public.handover_batches
      ALTER COLUMN project_id DROP NOT NULL,
      ALTER COLUMN site_id DROP NOT NULL,
      ALTER COLUMN scope DROP NOT NULL,
      ALTER COLUMN contract_owner DROP NOT NULL,
      ALTER COLUMN operational_custodian DROP NOT NULL,
      ALTER COLUMN trigger_type DROP NOT NULL,
      ALTER COLUMN dlp_months DROP NOT NULL';
  END IF;
END $$;
DO $$
DECLARE c text;
BEGIN
  IF to_regclass('public.handover_batches') IS NOT NULL THEN
    -- status vocabulary union (999722 OPEN.., 999733 draft.., 999745 SUBMITTED_TO_OM..)
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.handover_batches'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%status%OPEN%';
    IF c IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_constraint
          WHERE conrelid = 'public.handover_batches'::regclass
            AND pg_get_constraintdef(oid) LIKE '%SUBMITTED_TO_OM%'
            AND pg_get_constraintdef(oid) LIKE '%draft%') THEN
      EXECUTE format('ALTER TABLE public.handover_batches DROP CONSTRAINT %I', c);
      ALTER TABLE public.handover_batches ADD CONSTRAINT handover_batches_status_check
        CHECK (status IN ('OPEN', 'DECIDED', 'CLOSED', 'CANCELLED',
                           'draft', 'open', 'decided', 'closed', 'cancelled',
                           'SUBMITTED_TO_OM', 'CONFIRMED'));
    END IF;
    -- 999722 decided/closed reason gate would refuse 999733/999745 status moves
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.handover_batches'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%decision_reason%'
       AND pg_get_constraintdef(oid) LIKE '%DECIDED%';
    IF c IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.handover_batches DROP CONSTRAINT %I', c);
    END IF;
    -- scope vocabulary union
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.handover_batches'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%scope%CW%';
    IF c IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_constraint
          WHERE conrelid = 'public.handover_batches'::regclass
            AND pg_get_constraintdef(oid) LIKE '%FULL_SITE%') THEN
      EXECUTE format('ALTER TABLE public.handover_batches DROP CONSTRAINT %I', c);
      ALTER TABLE public.handover_batches ADD CONSTRAINT handover_batches_scope_check
        CHECK (scope IS NULL OR scope IN ('CW', 'TE', 'ALL', 'POWER', 'FIBER', 'FULL_SITE'));
    END IF;
    -- code length union (999722 60, 999733 80)
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.handover_batches'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%code%'
       AND pg_get_constraintdef(oid) LIKE '%60%';
    IF c IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.handover_batches DROP CONSTRAINT %I', c);
      ALTER TABLE public.handover_batches ADD CONSTRAINT handover_batches_code_check
        CHECK (char_length(btrim(code)) BETWEEN 1 AND 80);
    END IF;
    -- trigger_kind vocabulary (LEGACY beside LEGACY_HOTO_BACKFILL)
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'handover_batches_trigger_kind_check'
                     AND conrelid = 'public.handover_batches'::regclass) THEN
      ALTER TABLE public.handover_batches ADD CONSTRAINT handover_batches_trigger_kind_check
        CHECK (trigger_kind IS NULL OR trigger_kind IN ('PAC', 'HOTO', 'FAC', 'LEGACY', 'LEGACY_HOTO_BACKFILL'));
    END IF;
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.handover_dossiers') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.handover_dossiers
      ADD COLUMN IF NOT EXISTS batch_id uuid,
      ADD COLUMN IF NOT EXISTS version integer,
      ADD COLUMN IF NOT EXISTS manifest jsonb,
      ADD COLUMN IF NOT EXISTS batch_item_id uuid,
      ADD COLUMN IF NOT EXISTS links jsonb NOT NULL DEFAULT ''[]''::jsonb,
      ADD COLUMN IF NOT EXISTS hashes jsonb NOT NULL DEFAULT ''[]''::jsonb,
      ADD COLUMN IF NOT EXISTS site_id uuid,
      ADD COLUMN IF NOT EXISTS project_id uuid,
      ADD COLUMN IF NOT EXISTS discipline text,
      ADD COLUMN IF NOT EXISTS trigger_type text,
      ADD COLUMN IF NOT EXISTS snapshot jsonb NOT NULL DEFAULT ''{}''::jsonb,
      ADD COLUMN IF NOT EXISTS snapshot_hash text,
      ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT ''FROZEN'',
      ADD COLUMN IF NOT EXISTS signed_at timestamptz,
      ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now()';
    EXECUTE 'ALTER TABLE public.handover_dossiers
      ALTER COLUMN batch_id DROP NOT NULL,
      ALTER COLUMN manifest DROP NOT NULL,
      ALTER COLUMN frozen_by DROP NOT NULL,
      ALTER COLUMN version DROP NOT NULL';
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS handover_dossiers_batch_item_key
               ON public.handover_dossiers (batch_item_id)';
    -- signed_by is text (999722 sign-off name) beside uuid (999745 actor)
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'handover_dossiers'
                  AND column_name = 'signed_by' AND data_type = 'uuid') THEN
      EXECUTE 'ALTER TABLE public.handover_dossiers
                 ALTER COLUMN signed_by TYPE text USING signed_by::text';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'handover_dossiers'
                      AND column_name = 'signed_by') THEN
      EXECUTE 'ALTER TABLE public.handover_dossiers ADD COLUMN signed_by text';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'handover_dossiers'
                      AND column_name = 'frozen_by') THEN
      EXECUTE 'ALTER TABLE public.handover_dossiers ADD COLUMN frozen_by uuid';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'handover_dossiers'
                      AND column_name = 'frozen_at') THEN
      EXECUTE 'ALTER TABLE public.handover_dossiers
                 ADD COLUMN frozen_at timestamptz NOT NULL DEFAULT now()';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'handover_dossiers'
                      AND column_name = 'dossier_hash') THEN
      EXECUTE 'ALTER TABLE public.handover_dossiers ADD COLUMN dossier_hash text';
    END IF;
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.handover_batch_items') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.handover_batch_items
      ADD COLUMN IF NOT EXISTS project_id uuid,
      ADD COLUMN IF NOT EXISTS open_critical_snags integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS snapshot jsonb NOT NULL DEFAULT ''{}''::jsonb,
      ADD COLUMN IF NOT EXISTS item_kind text NOT NULL DEFAULT ''site'',
      ADD COLUMN IF NOT EXISTS item_type text NOT NULL DEFAULT ''SITE'',
      ADD COLUMN IF NOT EXISTS operational_custody text NOT NULL DEFAULT ''DELIVERY'',
      ADD COLUMN IF NOT EXISTS contract_custody text NOT NULL DEFAULT ''DELIVERY'',
      ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT ''VERIFIED'',
      ADD COLUMN IF NOT EXISTS spare_item_id uuid,
      ADD COLUMN IF NOT EXISTS quantity numeric(19, 3),
      ADD COLUMN IF NOT EXISTS contract_id uuid,
      ADD COLUMN IF NOT EXISTS decision_reason text,
      ADD COLUMN IF NOT EXISTS reject_reason text,
      ADD COLUMN IF NOT EXISTS om_signoff_name text,
      ADD COLUMN IF NOT EXISTS om_signoff_date date,
      ADD COLUMN IF NOT EXISTS readiness_score integer,
      ADD COLUMN IF NOT EXISTS go_no_go text,
      ADD COLUMN IF NOT EXISTS operational_transferred_at timestamptz,
      ADD COLUMN IF NOT EXISTS spare_transferred_at timestamptz,
      ADD COLUMN IF NOT EXISTS dlp_entity_id uuid,
      ADD COLUMN IF NOT EXISTS contract_transferred_at timestamptz,
      ADD COLUMN IF NOT EXISTS retention_hold_amount numeric(19, 2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS retention_currency text NOT NULL DEFAULT ''LYD'',
      ADD COLUMN IF NOT EXISTS retention_status text NOT NULL DEFAULT ''held'',
      ADD COLUMN IF NOT EXISTS retention_released_at timestamptz,
      ADD COLUMN IF NOT EXISTS hypercare_start date,
      ADD COLUMN IF NOT EXISTS hypercare_end date,
      ADD COLUMN IF NOT EXISTS created_by uuid,
      ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now()';
    EXECUTE 'ALTER TABLE public.handover_batch_items ALTER COLUMN site_id DROP NOT NULL';
    EXECUTE 'ALTER TABLE public.handover_batch_items ALTER COLUMN decision DROP NOT NULL';
  END IF;
END $$;
DO $$
DECLARE c text;
BEGIN
  IF to_regclass('public.handover_batch_items') IS NOT NULL THEN
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.handover_batch_items'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%decision%ACCEPT%'
       AND pg_get_constraintdef(oid) NOT LIKE '%decision_reason%'
       AND pg_get_constraintdef(oid) NOT LIKE '%reject_reason%';
    IF c IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_constraint
          WHERE conrelid = 'public.handover_batch_items'::regclass
            AND pg_get_constraintdef(oid) LIKE '%PENDING%'
            AND pg_get_constraintdef(oid) LIKE '%decision%') THEN
      EXECUTE format('ALTER TABLE public.handover_batch_items DROP CONSTRAINT %I', c);
      ALTER TABLE public.handover_batch_items ADD CONSTRAINT handover_batch_items_decision_check
        CHECK (decision IS NULL OR decision IN ('PENDING', 'ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT'));
    END IF;
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.handover_batch_items'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%discipline%CW%';
    IF c IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM pg_constraint
          WHERE conrelid = 'public.handover_batch_items'::regclass
            AND pg_get_constraintdef(oid) LIKE '%FULL_SITE%'
            AND pg_get_constraintdef(oid) LIKE '%ALL%') THEN
      EXECUTE format('ALTER TABLE public.handover_batch_items DROP CONSTRAINT %I', c);
      ALTER TABLE public.handover_batch_items ADD CONSTRAINT handover_batch_items_discipline_check
        CHECK (discipline IN ('CW', 'TE', 'ALL', 'POWER', 'FIBER', 'FULL_SITE'));
    END IF;
  END IF;
END $$;
-- =====================================================================

