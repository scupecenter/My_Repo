-- 999745_om_core_custody_handover: O&M core -- dual custody + Batch Handover.
-- Mirror: db/sql/999745_om_core_custody_handover.sql (kept byte-identical).
-- Reservation: docs/reference/migration-reservations.md row 999745
-- (verified free on main ab8e521fad8e, in the registry and among open carriers
--  #4460-#4464 checked 2026-12-26; sorts after 9639 settings registry and
--  before the 9997 policy sweep and the 9998 definer patch).
--
-- WHAT. The site row and every historical register stay exactly where they
-- are: sites.project_id never changes at handover. Custody is a documented,
-- append-only transfer history keyed by (site_id, discipline) with two
-- independent axes, contract_owner and operational_custody (DELIVERY | OM).
-- Batch Handover (Send -> Review -> Confirm) lives in the same Handover
-- unit: handover_batches + handover_batch_items with an independent
-- ACCEPT / ACCEPT_WITH_SNAGS / REJECT decision per site and discipline
-- (CW may transfer while TE stays in DELIVERY, and the reverse), frozen
-- handover_dossiers (links + hashes + version, immutable after signing),
-- and an atomic confirm that transfers custody for accepted items only,
-- emits pac.approved / fac.approved / hoto through the one existing
-- Outbox, and is idempotent on re-confirm. PAC starts DLP and moves
-- operational_custody to OM while contract_owner stays DELIVERY until
-- FAC; HOTO is an explicit operational transfer with no silent financial
-- effect; FAC needs the O&M technical sign-off recorded on the batch and
-- zero open critical snags unless the setting allows an approved
-- exception. Legacy sites are LEGACY_UNVERIFIED with the safe
-- DELIVERY/DELIVERY default; no synthetic dates, no silent conversion --
-- only a signed LEGACY_HOTO_BACKFILL batch moves them. Identities reuse
-- what exists: contract_id -> pmo_contracts, customer_id ->
-- external_parties (new type 'customer'), asset_id -> warehouse_serials
-- (lifecycle_status + replaced_by_serial_id, old serial never deleted).
-- Spare parts ride the same batch as item_type='SPARE_PART' items over
-- the existing Warehouse; no parallel om_spare_parts table. Settings are
-- one guarded key om.core in the existing settings_registry, OFF by
-- default, changed only through admin_save_om_core (System Admin, reason,
-- step-up, If-Match, audited). On-premise only; project_id + contractors
-- + FORCE RLS; no tenant_id, no SaaS metering, no trigger is dropped, no
-- baseline or guard weakened, AI/Ask can_execute stays false.
--
-- GRANTS (complete and disclosed; nothing else is granted here):
--   * custody_transfers, handover_batches, handover_batch_items and
--     handover_dossiers are REVOKE ALL from PUBLIC, sham_app and pmis_app,
--     with ENABLE + FORCE ROW LEVEL SECURITY and a definer policy;
--     pmis_definer gets SELECT/INSERT (plus UPDATE only where a door must
--     move a batch/item state), pmis_reset_owner SELECT/DELETE when it
--     exists. Site-bound tables also carry the restrictive
--     project_isolation policy (9432 pattern).
--   * Internal helpers: EXECUTE to pmis_definer only. Doors: EXECUTE to
--     pmis_definer and the application roles sham_app/pmis_app when they
--     exist. Every door re-checks the actor, the setting and site rights.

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


-- ------------------------------------------------------------- identities
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ExternalPartyType') THEN
    ALTER TYPE public."ExternalPartyType" ADD VALUE IF NOT EXISTS 'customer';
  END IF;
END $$;

ALTER TABLE public.sites
  ADD COLUMN IF NOT EXISTS parent_site_id uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS root_site_id uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS node_class text NOT NULL DEFAULT 'HUB_SITE',
  ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES public.external_parties (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS acceptance_state text NOT NULL DEFAULT 'LEGACY_UNVERIFIED';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_node_class_check'
                   AND conrelid = 'public.sites'::regclass) THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_node_class_check
      CHECK (node_class IN ('HUB_SITE', 'CUSTOMER_SITE', 'REPEATER', 'EQUIPMENT_NODE'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_acceptance_state_check'
                   AND conrelid = 'public.sites'::regclass) THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_acceptance_state_check
      CHECK (acceptance_state IN ('LEGACY_UNVERIFIED', 'IN_EXECUTION', 'IN_DLP',
                                  'FAC_READY', 'FAC_APPROVED', 'PARTIAL_HANDOVER'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_parent_not_self'
                   AND conrelid = 'public.sites'::regclass) THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_parent_not_self
      CHECK (parent_site_id IS NULL OR parent_site_id <> id);
  END IF;
END $$;
UPDATE public.sites SET root_site_id = id WHERE root_site_id IS NULL;
CREATE INDEX IF NOT EXISTS sites_parent_idx ON public.sites (parent_site_id) WHERE parent_site_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS sites_customer_idx ON public.sites (customer_id) WHERE customer_id IS NOT NULL;

ALTER TABLE public.pmo_contracts
  ADD COLUMN IF NOT EXISTS contract_role text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_contracts_contract_role_check'
                   AND conrelid = 'public.pmo_contracts'::regclass) THEN
    ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_contract_role_check
      CHECK (contract_role IS NULL OR contract_role IN ('DELIVERY_EPC', 'OM_SLA', 'WARRANTY_DLP'));
  END IF;
END $$;

ALTER TABLE public.warehouse_serials
  ADD COLUMN IF NOT EXISTS lifecycle_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS replaced_by_serial_id uuid REFERENCES public.warehouse_serials (id) ON DELETE SET NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_serials_lifecycle_check'
                   AND conrelid = 'public.warehouse_serials'::regclass) THEN
    ALTER TABLE public.warehouse_serials ADD CONSTRAINT warehouse_serials_lifecycle_check
      CHECK (lifecycle_status IN ('active', 'replaced', 'retired'));
  END IF;
END $$;

-- ---------------------------------------------------------------- setting
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.core',
        '{"version": 0, "enabled": false, "default_transfer_trigger": "PAC", "default_dlp_months": 12, "dlp_expiry_alert_days": [60, 30, 7], "fac_requires_zero_critical_snags": true, "auto_route_dlp_fault_to_contractor": true, "enable_customer_sites_hierarchy": false}'::jsonb,
        'O&M core (999745): the switch (off by default), default transfer trigger, DLP months and expiry alerts, FAC critical-snag gate, DLP fault routing, customer-site hierarchy. Changed only through admin_save_om_core.',
        now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_core' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_core BEFORE INSERT ON public.settings FOR EACH ROW
      WHEN (NEW.key = 'om.core') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_core_update' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_core_update BEFORE UPDATE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.core' OR NEW.key = 'om.core') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_core_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_core_delete BEFORE DELETE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.core') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.core', 'data', 'object',
   '{"version": 0, "enabled": false, "default_transfer_trigger": "PAC", "default_dlp_months": 12, "dlp_expiry_alert_days": [60, 30, 7], "fac_requires_zero_critical_snags": true, "auto_route_dlp_fault_to_contractor": true, "enable_customer_sites_hierarchy": false}'::jsonb,
   'admin_save_om_core', '/admin/settings/om/core',
   'O&M core (999745): switch (off by default), transfer trigger, DLP months/alerts, FAC gate, fault routing, customer hierarchy.',
   'om core (999745): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","default_transfer_trigger","default_dlp_months","dlp_expiry_alert_days","fac_requires_zero_critical_snags","auto_route_dlp_fault_to_contractor","enable_customer_sites_hierarchy"]}'::jsonb,
   '{"control":"json","section":"om/core","label_en":"O&M core","label_ar":"نواة التشغيل والصيانة","order":119}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/om/core","en":"O&M core settings screen","ar":"شاشة إعدادات نواة التشغيل والصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ----------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.handover_batches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid REFERENCES public.projects (id) ON DELETE SET NULL,
  contract_id   uuid REFERENCES public.pmo_contracts (id) ON DELETE SET NULL,
  trigger_type  text NOT NULL CHECK (trigger_type IN ('PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL')),
  title         text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 300),
  status        text NOT NULL DEFAULT 'SUBMITTED_TO_OM'
                CHECK (status IN ('SUBMITTED_TO_OM', 'CONFIRMED', 'CANCELLED')),
  om_signed_by  uuid,
  om_signed_at  timestamptz,
  submitted_by  uuid,
  submitted_at  timestamptz NOT NULL DEFAULT now(),
  confirmed_by  uuid,
  confirmed_at  timestamptz,
  version       integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS handover_batches_status_idx ON public.handover_batches (status, submitted_at DESC);
CREATE INDEX IF NOT EXISTS handover_batches_project_idx ON public.handover_batches (project_id) WHERE project_id IS NOT NULL;
COMMENT ON TABLE public.handover_batches IS '999745: one Batch Handover (Send -> Review -> Confirm); definer doors only.';

CREATE TABLE IF NOT EXISTS public.handover_batch_items (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id              uuid NOT NULL REFERENCES public.handover_batches (id) ON DELETE CASCADE,
  site_id               uuid NOT NULL REFERENCES public.sites (id) ON DELETE CASCADE,
  project_id            uuid,
  discipline            text NOT NULL CHECK (discipline IN ('CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE')),
  item_type             text NOT NULL DEFAULT 'SITE' CHECK (item_type IN ('SITE', 'SPARE_PART')),
  spare_ref             text,
  open_critical_snags   integer NOT NULL DEFAULT 0 CHECK (open_critical_snags >= 0),
  snapshot              jsonb NOT NULL DEFAULT '{}'::jsonb,
  decision              text NOT NULL DEFAULT 'PENDING'
                        CHECK (decision IN ('PENDING', 'ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT')),
  reject_reason         text,
  decided_by            uuid,
  decided_at            timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT handover_batch_items_spare_ref CHECK (item_type <> 'SPARE_PART' OR nullif(btrim(spare_ref), '') IS NOT NULL),
  CONSTRAINT handover_batch_items_reject_reason CHECK (decision <> 'REJECT' OR nullif(btrim(reject_reason), '') IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS handover_batch_items_one
  ON public.handover_batch_items (batch_id, site_id, discipline, item_type, coalesce(spare_ref, ''));
CREATE INDEX IF NOT EXISTS handover_batch_items_site_idx ON public.handover_batch_items (site_id, discipline);
COMMENT ON TABLE public.handover_batch_items IS '999745: one independently decided site/discipline (or spare part) inside a handover batch.';

CREATE TABLE IF NOT EXISTS public.handover_dossiers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_item_id  uuid NOT NULL UNIQUE REFERENCES public.handover_batch_items (id) ON DELETE CASCADE,
  site_id        uuid NOT NULL REFERENCES public.sites (id) ON DELETE CASCADE,
  project_id     uuid,
  discipline     text NOT NULL CHECK (discipline IN ('CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE')),
  trigger_type   text NOT NULL CHECK (trigger_type IN ('PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL')),
  snapshot       jsonb NOT NULL DEFAULT '{}'::jsonb,
  snapshot_hash  text NOT NULL,
  status         text NOT NULL DEFAULT 'FROZEN' CHECK (status IN ('FROZEN')),
  signed_by      uuid,
  signed_at      timestamptz NOT NULL DEFAULT now(),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS handover_dossiers_site_idx ON public.handover_dossiers (site_id, discipline, signed_at DESC);
COMMENT ON TABLE public.handover_dossiers IS '999745: frozen signed handover snapshot (links + hashes + version); immutable after signing.';

CREATE TABLE IF NOT EXISTS public.custody_transfers (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id             uuid NOT NULL REFERENCES public.sites (id) ON DELETE CASCADE,
  project_id          uuid,
  discipline          text NOT NULL CHECK (discipline IN ('CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE')),
  item_type           text NOT NULL DEFAULT 'SITE' CHECK (item_type IN ('SITE', 'SPARE_PART')),
  spare_ref           text,
  contract_owner      text NOT NULL CHECK (contract_owner IN ('DELIVERY', 'OM')),
  operational_custody text NOT NULL CHECK (operational_custody IN ('DELIVERY', 'OM')),
  trigger_type        text NOT NULL CHECK (trigger_type IN ('PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL')),
  batch_id            uuid REFERENCES public.handover_batches (id) ON DELETE SET NULL,
  batch_item_id       uuid REFERENCES public.handover_batch_items (id) ON DELETE SET NULL,
  contract_id         uuid REFERENCES public.pmo_contracts (id) ON DELETE SET NULL,
  dlp_start_date      date,
  dlp_end_date        date,
  dlp_status          text CHECK (dlp_status IS NULL OR dlp_status IN ('UNKNOWN', 'ACTIVE', 'EXPIRED')),
  decided_by          uuid,
  decided_at          timestamptz NOT NULL DEFAULT now(),
  reason              text,
  idempotency_key     text NOT NULL UNIQUE,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS custody_transfers_site_idx
  ON public.custody_transfers (site_id, discipline, item_type, decided_at DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS custody_transfers_project_idx ON public.custody_transfers (project_id) WHERE project_id IS NOT NULL;
COMMENT ON TABLE public.custody_transfers IS '999745: append-only dual-custody history per (site_id, discipline); sites.project_id never changes.';

CREATE OR REPLACE VIEW public.om_custody_current AS
SELECT DISTINCT ON (site_id, discipline, item_type, coalesce(spare_ref, ''))
  site_id, project_id, discipline, item_type, spare_ref, contract_owner,
  operational_custody, trigger_type, contract_id, dlp_start_date, dlp_end_date,
  dlp_status, decided_by, decided_at, id AS transfer_id
FROM public.custody_transfers
ORDER BY site_id, discipline, item_type, coalesce(spare_ref, ''), decided_at DESC, created_at DESC, id DESC;

-- Append-only / frozen guards (new triggers only; nothing is dropped).
CREATE OR REPLACE FUNCTION public.om_append_only_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'om core: % is append-only and cannot be changed after signing', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_custody_transfers_append_only' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_custody_transfers_append_only BEFORE UPDATE OR DELETE ON public.custody_transfers
      FOR EACH ROW EXECUTE FUNCTION public.om_append_only_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_handover_dossiers_frozen' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_handover_dossiers_frozen BEFORE UPDATE OR DELETE ON public.handover_dossiers
      FOR EACH ROW EXECUTE FUNCTION public.om_append_only_guard();
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['handover_batches', 'handover_batch_items', 'handover_dossiers', 'custody_transfers'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'rls_definer') THEN
      EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
  END LOOP;
END $$;

-- Restrictive project isolation on the site-bound tables (9432 pattern).
DO $$
DECLARE roles text; t text;
BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
     AND to_regprocedure('public.app_site_project_visible(uuid)') IS NOT NULL
     AND to_regprocedure('public.app_is_seeding()') IS NOT NULL THEN
    SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
      FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                        'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                        'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
     WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
    IF roles IS NULL THEN
      RAISE EXCEPTION '999745: no application/owner role exists; refusing the isolation policy';
    END IF;
    FOREACH t IN ARRAY ARRAY['handover_batch_items', 'handover_dossiers', 'custody_transfers'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                      AND tablename = t AND policyname = 'project_isolation') THEN
        EXECUTE format('CREATE POLICY project_isolation ON public.%I AS RESTRICTIVE FOR ALL TO %s USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)) WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))', t, roles);
      END IF;
    END LOOP;
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON public.handover_batches TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON public.handover_batch_items TO pmis_definer;
GRANT SELECT, INSERT ON public.handover_dossiers TO pmis_definer;
GRANT SELECT, INSERT ON public.custody_transfers TO pmis_definer;
GRANT SELECT ON public.om_custody_current TO pmis_definer;
DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    FOREACH t IN ARRAY ARRAY['handover_batches', 'handover_batch_items', 'handover_dossiers', 'custody_transfers'] LOOP
      EXECUTE format('GRANT SELECT, DELETE ON public.%I TO pmis_reset_owner', t);
    END LOOP;
  END IF;
END $$;

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION public.om_core_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.core';
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'default_transfer_trigger', coalesce(nullif(v ->> 'default_transfer_trigger', ''), 'PAC'),
    'default_dlp_months', coalesce((v ->> 'default_dlp_months')::int, 12),
    'dlp_expiry_alert_days', coalesce(v -> 'dlp_expiry_alert_days', '[60,30,7]'::jsonb),
    'fac_requires_zero_critical_snags', coalesce((v ->> 'fac_requires_zero_critical_snags')::boolean, true),
    'auto_route_dlp_fault_to_contractor', coalesce((v ->> 'auto_route_dlp_fault_to_contractor')::boolean, true),
    'enable_customer_sites_hierarchy', coalesce((v ->> 'enable_customer_sites_hierarchy')::boolean, false),
    'version', coalesce((v ->> 'version')::int, 0));
END $$;

CREATE OR REPLACE FUNCTION public.om_core_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_core_cfg();
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'O&M core is switched off in Settings.'));
  END IF;
  RETURN cfg;
END $$;

-- May the actor act on this site? System Admin, or the sites module right
-- in the site region plus project membership when the site has a project.
-- om_actor_can_site is the 999721 door (break-glass refusal kept);
-- this carrier does not redefine it.

CREATE OR REPLACE FUNCTION public.om_emit(p_event text, p_subject jsonb, p_dedupe text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE prior text := coalesce(current_setting('app.automation_emit', true), '');
BEGIN
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN RETURN; END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN RETURN; END IF;
  BEGIN
    PERFORM public.automation_emit_event('om_core', p_event, p_subject, p_dedupe);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.automation_event_outbox (source, event, subject, subject_key, dedupe_key, status, attempts, last_error, available_at)
    VALUES ('om_core', p_event, p_subject, public.automation_event_subject_key(p_subject, p_dedupe), p_dedupe, 'pending', 0, left(SQLERRM, 500), now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END;
  PERFORM set_config('app.automation_emit', prior, true);
END $$;

CREATE OR REPLACE FUNCTION public.om_batch_json(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.handover_batches%ROWTYPE; items jsonb;
BEGIN
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'site_id', i.site_id, 'project_id', i.project_id,
      'discipline', i.discipline, 'item_type', i.item_type, 'spare_ref', i.spare_ref,
      'open_critical_snags', i.open_critical_snags, 'decision', i.decision,
      'reject_reason', i.reject_reason, 'decided_by', i.decided_by, 'decided_at', i.decided_at,
      'snapshot', i.snapshot) ORDER BY i.created_at, i.id), '[]'::jsonb)
    INTO items FROM public.handover_batch_items i WHERE i.batch_id = b.id;
  RETURN jsonb_build_object(
    'id', b.id, 'project_id', b.project_id, 'contract_id', b.contract_id,
    'trigger_type', b.trigger_type, 'title', b.title, 'status', b.status,
    'om_signed_by', b.om_signed_by, 'om_signed_at', b.om_signed_at,
    'submitted_by', b.submitted_by, 'submitted_at', b.submitted_at,
    'confirmed_by', b.confirmed_by, 'confirmed_at', b.confirmed_at,
    'version', b.version, 'items', items);
END $$;

-- ------------------------------------------------------------ settings door
CREATE OR REPLACE FUNCTION public.om_core_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'om.core';
  RETURN public.om_core_cfg() || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_om_core(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'om core: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'om.core' FOR UPDATE;
  cur := public.om_core_cfg();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object'
     OR jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean'
     OR coalesce(p_config ->> 'default_transfer_trigger', '') NOT IN ('PAC', 'HOTO', 'FAC')
     OR coalesce((p_config ->> 'default_dlp_months')::int, 0) NOT BETWEEN 1 AND 120
     OR jsonb_typeof(p_config -> 'dlp_expiry_alert_days') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_config -> 'fac_requires_zero_critical_snags') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_config -> 'auto_route_dlp_fault_to_contractor') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_config -> 'enable_customer_sites_hierarchy') IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/', 'invalid', 'A complete om.core object with a valid trigger and DLP months.')));
  END IF;
  before := cur;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('om.core', jsonb_build_object('version', v + 1,
          'enabled', p_config -> 'enabled',
          'default_transfer_trigger', p_config -> 'default_transfer_trigger',
          'default_dlp_months', p_config -> 'default_dlp_months',
          'dlp_expiry_alert_days', p_config -> 'dlp_expiry_alert_days',
          'fac_requires_zero_critical_snags', p_config -> 'fac_requires_zero_critical_snags',
          'auto_route_dlp_fault_to_contractor', p_config -> 'auto_route_dlp_fault_to_contractor',
          'enable_customer_sites_hierarchy', p_config -> 'enable_customer_sites_hierarchy'),
          'O&M core (999745): the switch (off by default), transfer trigger, DLP months/alerts, FAC gate, fault routing, customer hierarchy. Changed only through admin_save_om_core.',
          public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.om_core_json();
  PERFORM public.log_audit_write('om_core_settings_update', 'setting', 'om.core', before,
    after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- ------------------------------------------------------------- batch doors
-- Send: create a submitted batch. Items carry site/discipline (or a spare
-- part reference over the existing Warehouse) and the attested open
-- critical-snag count; the site facts are snapshotted server-side.
CREATE OR REPLACE FUNCTION public.om_handover_batch_create(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_core_require_enabled();
  trig text := coalesce(nullif(p_payload ->> 'trigger_type', ''), cfg ->> 'default_transfer_trigger');
  b public.handover_batches%ROWTYPE; it jsonb; s public.sites%ROWTYPE; n int := 0;
BEGIN
  IF trig NOT IN ('PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL')
     OR nullif(btrim(coalesce(p_payload ->> 'title', '')), '') IS NULL
     OR jsonb_typeof(p_payload -> 'items') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_payload -> 'items') NOT BETWEEN 1 AND 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/', 'invalid', 'A title, a trigger_type and 1..500 items.')));
  END IF;
  INSERT INTO public.handover_batches
    (code, project_id, contract_id, trigger_type, trigger_kind, title, status, submitted_by, submitted_at, created_by)
  VALUES ('om-' || gen_random_uuid()::text,
          nullif(p_payload ->> 'project_id', '')::uuid,
          nullif(p_payload ->> 'contract_id', '')::uuid,
          trig, trig, btrim(p_payload ->> 'title'), 'SUBMITTED_TO_OM',
          public.app_actor(), now(), public.app_actor())
  RETURNING * INTO b;
  FOR it IN SELECT value FROM jsonb_array_elements(p_payload -> 'items') LOOP
    SELECT * INTO s FROM public.sites WHERE id = nullif(it ->> 'site_id', '')::uuid;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT public.om_actor_can_site(s.id, 'edit') THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not submit this site for handover.'));
    END IF;
    IF coalesce(it ->> 'discipline', '') NOT IN ('CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE')
       OR coalesce(it ->> 'item_type', 'SITE') NOT IN ('SITE', 'SPARE_PART') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/items', 'invalid', 'Unknown discipline or item_type.')));
    END IF;
    INSERT INTO public.handover_batch_items
      (batch_id, site_id, project_id, discipline, item_type, spare_ref, open_critical_snags, snapshot)
    VALUES (b.id, s.id, s.project_id, it ->> 'discipline',
            coalesce(it ->> 'item_type', 'SITE'), nullif(btrim(coalesce(it ->> 'spare_ref', '')), ''),
            greatest(coalesce((it ->> 'open_critical_snags')::int, 0), 0),
            jsonb_build_object('site_code', s.site_code, 'site_name', s.name,
              'project_id', s.project_id, 'region_id', s.region_id,
              'node_class', s.node_class, 'acceptance_state', s.acceptance_state,
              'links', coalesce(it -> 'links', '[]'::jsonb),
              'quantity', it -> 'quantity', 'dlp_status', it ->> 'dlp_status'))
    ON CONFLICT (batch_id, site_id, discipline, item_type, coalesce(spare_ref, '')) DO NOTHING;
    n := n + 1;
  END LOOP;
  PERFORM public.log_audit_write('om_handover_batch_submitted', 'handover_batch', b.id::text, NULL,
    jsonb_build_object('trigger_type', trig, 'items', n, 'project_id', b.project_id), NULL);
  PERFORM public.om_emit('handover_batch_submitted',
    jsonb_build_object('event_name', 'om.handover_batch_submitted', 'record_id', b.id::text,
      'batch_id', b.id::text, 'trigger_type', trig, 'project_id', b.project_id),
    'om:batch_submitted:' || b.id::text);
  RETURN public.om_batch_json(b.id);
END $$;

-- Review: independent decision per item. REJECT needs a reason; the O&M
-- technical sign-off for FAC is recorded here (om_signed_by/at).
CREATE OR REPLACE FUNCTION public.om_handover_batch_decide(p_batch uuid, p_decisions jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.handover_batches%ROWTYPE; d jsonb; i public.handover_batch_items%ROWTYPE;
BEGIN
  PERFORM public.om_core_require_enabled();
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF b.status NOT IN ('SUBMITTED_TO_OM', 'OPEN', 'open', 'DECIDED', 'decided')
     OR b.confirmed_at IS NOT NULL THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This batch is no longer under review.'));
  END IF;
  IF jsonb_typeof(p_decisions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_decisions) < 1 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/', 'invalid', 'A non-empty decisions list.')));
  END IF;
  FOR d IN SELECT value FROM jsonb_array_elements(p_decisions) LOOP
    SELECT * INTO i FROM public.handover_batch_items
     WHERE id = nullif(d ->> 'item_id', '')::uuid AND batch_id = b.id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT public.om_actor_can_site(i.site_id, 'edit') THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not decide this handover item.'));
    END IF;
    IF coalesce(d ->> 'decision', '') NOT IN ('ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT')
       OR (d ->> 'decision' = 'REJECT' AND nullif(btrim(coalesce(d ->> 'reject_reason', '')), '') IS NULL) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/decision', 'invalid', 'ACCEPT, ACCEPT_WITH_SNAGS, or REJECT with a reason.')));
    END IF;
    UPDATE public.handover_batch_items
       SET decision = d ->> 'decision',
           reject_reason = CASE WHEN d ->> 'decision' = 'REJECT' THEN btrim(d ->> 'reject_reason') END,
           decision_reason = CASE WHEN d ->> 'decision' IN ('REJECT', 'ACCEPT_WITH_SNAGS')
                                  THEN btrim(d ->> 'reject_reason') END,
           decided_by = public.app_actor(), decided_at = now()
     WHERE id = i.id;
  END LOOP;
  UPDATE public.handover_batches
     SET om_signed_by = public.app_actor(), om_signed_at = now(),
         version = version + 1, updated_at = now()
   WHERE id = b.id;
  PERFORM public.log_audit_write('om_handover_batch_decided', 'handover_batch', b.id::text, NULL,
    jsonb_build_object('trigger_type', b.trigger_type, 'decisions', jsonb_array_length(p_decisions)), NULL);
  RETURN public.om_batch_json(b.id);
END $$;

-- Confirm: one atomic transaction. Accepted items freeze a dossier and
-- append a custody transfer; rejected items stay in DELIVERY untouched.
-- Re-confirming a confirmed batch returns it unchanged (idempotent).
CREATE OR REPLACE FUNCTION public.om_handover_batch_confirm(p_batch uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_core_require_enabled();
  b public.handover_batches%ROWTYPE; i public.handover_batch_items%ROWTYPE;
  cur record; co text; oc text; dlp_start date; dlp_end date; ev text; moved int := 0; kept int := 0;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF b.status = 'CONFIRMED' OR b.confirmed_at IS NOT NULL THEN RETURN public.om_batch_json(b.id); END IF;
  IF b.status NOT IN ('SUBMITTED_TO_OM', 'OPEN', 'open', 'DECIDED', 'decided') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This batch cannot be confirmed.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.handover_batch_items WHERE batch_id = b.id AND coalesce(decision, 'PENDING') = 'PENDING') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/items', 'invalid', 'Every item needs a decision before confirm.')));
  END IF;
  IF b.trigger_type = 'FAC' AND b.om_signed_by IS NULL THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'FAC needs the O&M technical sign-off first.'));
  END IF;
  FOR i IN SELECT * FROM public.handover_batch_items WHERE batch_id = b.id ORDER BY created_at, id FOR UPDATE LOOP
    IF i.decision = 'REJECT' THEN kept := kept + 1; CONTINUE; END IF;
    IF NOT public.om_actor_can_site(i.site_id, 'edit') THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not confirm this handover item.'));
    END IF;
    IF b.trigger_type = 'FAC' AND (cfg ->> 'fac_requires_zero_critical_snags')::boolean
       AND i.open_critical_snags > 0 THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
        'FAC is blocked while critical snags are open on this item.'));
    END IF;
    SELECT * INTO cur FROM public.om_custody_current
     WHERE site_id = i.site_id AND discipline = i.discipline AND item_type = i.item_type
       AND coalesce(spare_ref, '') = coalesce(i.spare_ref, '');
    co := coalesce(cur.contract_owner, 'DELIVERY');
    oc := coalesce(cur.operational_custody, 'DELIVERY');
    dlp_start := cur.dlp_start_date; dlp_end := cur.dlp_end_date;
    IF b.trigger_type = 'PAC' THEN
      oc := 'OM'; co := 'DELIVERY';
      dlp_start := current_date;
      dlp_end := (current_date + ((cfg ->> 'default_dlp_months')::int || ' months')::interval)::date;
      ev := 'pac_approved';
    ELSIF b.trigger_type = 'FAC' THEN
      oc := 'OM'; co := 'OM'; ev := 'fac_approved';
    ELSE
      oc := 'OM'; ev := 'hoto_confirmed';
    END IF;
    INSERT INTO public.handover_dossiers
      (batch_id, batch_item_id, site_id, project_id, discipline, trigger_type, snapshot, snapshot_hash,
       signed_by, signed_at, version, manifest, links, hashes, dossier_hash, frozen_by)
    VALUES (b.id, i.id, i.site_id, i.project_id, i.discipline, b.trigger_type,
            i.snapshot || jsonb_build_object('decision', i.decision,
              'open_critical_snags', i.open_critical_snags, 'item_type', i.item_type,
              'spare_ref', i.spare_ref, 'version', 1),
            md5((i.snapshot || jsonb_build_object('decision', i.decision, 'item', i.id::text))::text),
            public.app_actor()::text, now(), 1,
            jsonb_build_array(i.snapshot),
            CASE WHEN jsonb_typeof(i.snapshot -> 'links') = 'array' THEN i.snapshot -> 'links' ELSE '[]'::jsonb END,
            '[]'::jsonb,
            encode(sha256(convert_to((i.snapshot || jsonb_build_object('decision', i.decision, 'item', i.id::text))::text, 'UTF8')), 'hex'),
            public.app_actor())
    ON CONFLICT (batch_item_id) DO NOTHING;
    INSERT INTO public.custody_transfers
      (site_id, project_id, discipline, item_type, spare_ref, contract_owner, operational_custody,
       trigger_type, batch_id, batch_item_id, contract_id, dlp_start_date, dlp_end_date, dlp_status,
       decided_by, decided_at, reason, idempotency_key,
       custody_phase, verification, evidence_ref, effective_at, recorded_by)
    VALUES (i.site_id, i.project_id, i.discipline, i.item_type, i.spare_ref, co, oc,
            b.trigger_type, b.id, i.id, b.contract_id, dlp_start, dlp_end,
            CASE WHEN b.trigger_type = 'LEGACY_HOTO_BACKFILL'
                 THEN coalesce(i.snapshot ->> 'dlp_status', 'UNKNOWN')
                 WHEN dlp_end IS NOT NULL AND dlp_end >= current_date THEN 'ACTIVE'
                 WHEN dlp_end IS NOT NULL THEN 'EXPIRED' END,
            public.app_actor(), now(), btrim(p_reason), 'om:confirm:' || i.id::text,
            oc, 'VERIFIED', 'handover_batch:' || b.id::text, now(), public.app_actor())
    ON CONFLICT (idempotency_key) DO NOTHING;
    UPDATE public.sites
       SET acceptance_state = CASE
             WHEN b.trigger_type = 'FAC' THEN 'FAC_APPROVED'
             WHEN b.trigger_type = 'PAC' THEN 'IN_DLP'
             ELSE acceptance_state END
     WHERE id = i.site_id AND i.item_type = 'SITE';
    PERFORM public.om_emit(ev,
      jsonb_build_object('event_name', 'om.' || ev, 'record_id', i.id::text,
        'batch_id', b.id::text, 'site_id', i.site_id::text, 'discipline', i.discipline,
        'item_type', i.item_type, 'project_id', i.project_id,
        'contract_owner', co, 'operational_custody', oc),
      'om:' || ev || ':' || i.id::text);
    moved := moved + 1;
  END LOOP;
  UPDATE public.handover_batches
     SET status = 'CONFIRMED', confirmed_by = public.app_actor(), confirmed_at = now(),
         version = version + 1, updated_at = now()
   WHERE id = b.id;
  PERFORM public.log_audit_write('om_handover_batch_confirmed', 'handover_batch', b.id::text, NULL,
    jsonb_build_object('trigger_type', b.trigger_type, 'moved', moved, 'kept_in_delivery', kept),
    btrim(p_reason));
  RETURN public.om_batch_json(b.id) || jsonb_build_object('moved', moved, 'kept_in_delivery', kept);
END $$;

CREATE OR REPLACE FUNCTION public.om_handover_batch_get(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  PERFORM public.om_core_require_enabled();
  r := public.om_batch_json(p_batch);
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

-- Current custody for one site (safe DELIVERY/DELIVERY default, legacy).
CREATE OR REPLACE FUNCTION public.om_custody_for_site(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  PERFORM public.om_core_require_enabled();
  IF NOT public.om_actor_can_site(p_site, 'view') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not view custody for this site.'));
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.discipline, c.item_type), '[]'::jsonb)
    INTO rows FROM public.om_custody_current c WHERE c.site_id = p_site;
  RETURN jsonb_build_object('site_id', p_site,
    'default', jsonb_build_object('contract_owner', 'DELIVERY', 'operational_custody', 'DELIVERY',
                                  'acceptance_state', 'LEGACY_UNVERIFIED'),
    'custody', rows);
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_core_cfg()', 'om_core_require_enabled()',
    'om_emit(text,jsonb,text)', 'om_batch_json(uuid)', 'om_append_only_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'om_core_json()', 'admin_save_om_core(jsonb,text,integer)',
    'om_handover_batch_create(jsonb)', 'om_handover_batch_decide(uuid,jsonb)',
    'om_handover_batch_confirm(uuid,text)', 'om_handover_batch_get(uuid)',
    'om_custody_for_site(uuid)'] LOOP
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

-- Data-reset classification (docs/ops/data-reset.md lists these tables):
-- project data, deleted with the sites part, patched in place idempotently.
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['custody_transfers', 'handover_dossiers', 'handover_batch_items', 'handover_batches'] LOOP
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
SELECT 'om_core_applied', 'setting', 'om.core',
        jsonb_build_object('migration', 999745, 'enabled', false),
        'Migration 999745: O&M core dual custody and Batch Handover; off by default.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_core_applied');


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

