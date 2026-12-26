-- 999721_om_site_hierarchy_custody (O&M PR 2/8): Site Hub hierarchy and custody
-- foundation over the existing sites / external_parties / roles / settings engines.
-- Mirror: db/sql/999721_om_site_hierarchy_custody.sql (kept byte-identical).
--
-- WHAT THIS CHANGES
--   * external_parties gains the 'customer' party type (enum value only; no new
--     parties table). sites.customer_id references external_parties and a guard
--     trigger refuses any party whose type is not 'customer' (or inactive), and
--     refuses re-typing a party away from 'customer' while sites name it.
--   * Site hierarchy on the existing sites table (no parallel site table, and
--     sites.project_id is neither moved nor redefined): parent_site_id,
--     root_site_id (derived by trigger, cascaded to descendants), node_class
--     ('root' | 'branch' | 'site' | 'sub_site'; 'root' exactly when there is no
--     parent), customer_id. The guard refuses self-parenting, cycles, a parent
--     in another project (unless om.hierarchy.allow_cross_project is switched
--     on), a customer that disagrees with the parent's effective customer, and
--     depth beyond om.hierarchy.max_depth. The hierarchy columns are not
--     writable by the app role (column grant revoked here and excluded in
--     app_grants.sql); they change only through om_site_hierarchy_set.
--   * Legacy default: every existing (and every new) site starts
--     hierarchy_verification = 'LEGACY_UNVERIFIED' and om_custody_phase =
--     'DELIVERY'. Nothing is silently treated as verified O&M custody: only the
--     audited doors below move a site to 'VERIFIED' / another phase, and any
--     hierarchy change outside the door drops verification back to
--     'LEGACY_UNVERIFIED'.
--   * custody_transfers: the one append-only custody ledger, keyed by
--     (site_id, discipline). Each row records BOTH custody axes after the
--     transfer -- contract_owner_party_id and operational_custody_party_id
--     (external_parties) -- plus the previous holders, phase, verification,
--     effective time, evidence reference, reason and actor. UPDATE and DELETE
--     are refused by trigger (the data-reset owner alone may delete, as part of
--     a reset); a correction is a new row naming supersedes_id. The latest
--     state per (site_id, discipline) is the custody_current view and
--     om_custody_state_json, which answers the LEGACY_UNVERIFIED / DELIVERY
--     default when no transfer exists yet. ENABLE + FORCE row-level security,
--     definer-only policy, restrictive project isolation (9432 pattern), no
--     grant at all to PUBLIC / sham_app / pmis_app: doors only.
--   * Settings om.* in the central settings_registry (9639), each guarded by
--     settings_guarded_keys and changed only through admin_save_om_settings
--     (System Admin, reason, step-up, If-Match, audited): om.enabled (off by
--     default; the O&M doors fail closed while off), om.hierarchy, om.custody,
--     om.roles, om.default_transfer_trigger, om.default_dlp_months,
--     om.dlp_expiry_alert_days, om.fac_requires_zero_critical_snags,
--     om.auto_route_dlp_fault_to_contractor, om.work_types_catalog,
--     om.cost_class_rules, om.workspace_default_by_role and
--     om.enable_customer_sites_hierarchy. (om.sla_policies is registered by
--     999728 in O&M carrier 5/8, not duplicated here.)
--   * O&M role seeds in the existing dynamic roles engine (no parallel roles
--     table): OM_MANAGER, OM_CUSTODY_OFFICER, OM_ENGINEER, OM_VIEWER,
--     OM_TECHNICIAN, OM_DISPATCHER, DLP_COORDINATOR, DELIVERY_PM,
--     EXECUTING_CONTRACTOR (can_hold_matrix_levels=false, data-entry cap) and
--     EXTERNAL_CUSTOMER (view only, can_hold_matrix_levels=false) with
--     narrow om_* permission profiles (sites module only), no all-regions /
--     all-modules default, narrow role_default_modules. Dynamic-role guards:
--     an OM_* role may not default to all regions/modules, may not point at
--     the system_admin profile or any profile holding administer /
--     manage_users / view_security_log, and an om_* profile may not gain those
--     actions or an admin* module. Escalation guards: a break-glass account
--     may hold no OM_* assignment and may not join System Admins; an OM_*
--     holder may not join System Admins and a System Admin may not take an
--     OM_* assignment (separation both ways); an OM_* assignment may not be
--     all-regions / all-modules / all-projects; turning an OM_* holder or a
--     System Admin into the break-glass account is refused.
--
-- GRANTS (complete and disclosed; nothing else is granted by this migration)
--   * pmis_definer: SELECT, INSERT on custody_transfers; SELECT on
--     custody_current; SELECT, UPDATE on sites (hierarchy/custody doors);
--     SELECT, INSERT, UPDATE on settings (the om.* door); EXECUTE on every
--     om_* / admin_save_om_settings function below (owner pmis_definer).
--   * pmis_reset_owner: SELECT, DELETE on custody_transfers (project data,
--     deleted with the sites part of a data reset; docs/ops/data-reset.md).
--   * sham_app and pmis_app (when present): EXECUTE on the doors only, and
--     the UPDATE column grant on the six hierarchy/custody columns of sites is
--     revoked. No table grant on custody_transfers.
-- 999721 verified free on main ea7bfb3e611b and in
-- docs/reference/migration-reservations.md; it sorts after 9639 (settings
-- registry) and before the 9997 policy sweep and the 9998 definer patch in
-- lexicographic order, so both stay final. Additive and safe to repeat.

SELECT set_config('app.region_ids', '*', true);

-- =====================================================================
-- O&M handover/custody UNION block (fold of #4468/999721 into #4466
-- 999721+999721 and #4470/999722 into #4481 999722+999722, 2026-12-26).
-- The same idempotent block runs at the top and tail of 999721, 999722,
-- 999722 and 999721: whichever carrier creates a shared table first,
-- the union columns/checks land before any index, view or door uses
-- them, and no carrier's rows, doors or vocabulary are lost. Tables:
-- custody_transfers (999721 ledger + 999722 finalize rows + 999721
-- dual axes), handover_batches / handover_dossiers (999722 + 999722 +
-- 999721), handover_batch_items (999722 + 999721). sites.project_id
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
    -- status vocabulary union (999722 OPEN.., 999722 draft.., 999721 SUBMITTED_TO_OM..)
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
    -- 999722 decided/closed reason gate would refuse 999722/999721 status moves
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
    -- code length union (999722 60, 999722 80)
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
      ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN IF NOT EXISTS frozen_by uuid,
      ADD COLUMN IF NOT EXISTS frozen_at timestamptz,
      ADD COLUMN IF NOT EXISTS dossier_hash text,
      ADD COLUMN IF NOT EXISTS signed_by text';
    EXECUTE 'ALTER TABLE public.handover_dossiers
      ALTER COLUMN batch_id DROP NOT NULL,
      ALTER COLUMN manifest DROP NOT NULL,
      ALTER COLUMN frozen_by DROP NOT NULL,
      ALTER COLUMN version DROP NOT NULL';
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS handover_dossiers_batch_item_key
               ON public.handover_dossiers (batch_item_id)';
    -- signed_by is text (999722 sign-off name) beside uuid (999721 actor)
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


-- Supplemental union columns (survivor #4481 fold): carrier/code/title and
-- entity-item fields whichever carrier created the shared table first.
DO $$ BEGIN
  IF to_regclass('public.handover_batches') IS NOT NULL THEN
    ALTER TABLE public.handover_batches
      ADD COLUMN IF NOT EXISTS carrier text NOT NULL DEFAULT 'om_handover',
      ADD COLUMN IF NOT EXISTS code text,
      ADD COLUMN IF NOT EXISTS title text;
  END IF;
  IF to_regclass('public.handover_batch_items') IS NOT NULL THEN
    ALTER TABLE public.handover_batch_items
      ADD COLUMN IF NOT EXISTS entity_type text,
      ADD COLUMN IF NOT EXISTS entity_id text,
      ADD COLUMN IF NOT EXISTS entity_ref text,
      ADD COLUMN IF NOT EXISTS name text,
      ADD COLUMN IF NOT EXISTS scope text,
      ADD COLUMN IF NOT EXISTS snag_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS custody_status text NOT NULL DEFAULT 'RETAINED';
  END IF;
END $$;


-- ---------------------------------------------------------------- customer party type
-- The new enum value is never used as an enum literal in this transaction
-- (PostgreSQL forbids that); every comparison below goes through ::text.
ALTER TYPE public."ExternalPartyType" ADD VALUE IF NOT EXISTS 'customer';

-- ---------------------------------------------------------------- site hierarchy columns
ALTER TABLE public.sites
  ADD COLUMN IF NOT EXISTS parent_site_id uuid,
  ADD COLUMN IF NOT EXISTS root_site_id uuid,
  ADD COLUMN IF NOT EXISTS node_class text NOT NULL DEFAULT 'root',
  ADD COLUMN IF NOT EXISTS customer_id uuid,
  ADD COLUMN IF NOT EXISTS hierarchy_verification text NOT NULL DEFAULT 'LEGACY_UNVERIFIED',
  ADD COLUMN IF NOT EXISTS om_custody_phase text NOT NULL DEFAULT 'DELIVERY',
  ADD COLUMN IF NOT EXISTS acceptance_state text NOT NULL DEFAULT 'LEGACY_UNVERIFIED';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_parent_site_fk') THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_parent_site_fk
      FOREIGN KEY (parent_site_id) REFERENCES public.sites (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_root_site_fk') THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_root_site_fk
      FOREIGN KEY (root_site_id) REFERENCES public.sites (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_customer_fk') THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_customer_fk
      FOREIGN KEY (customer_id) REFERENCES public.external_parties (id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_node_class_check') THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_node_class_check
      CHECK (node_class IN ('root', 'branch', 'site', 'sub_site', 'HUB_SITE', 'CUSTOMER_SITE', 'REPEATER', 'EQUIPMENT_NODE'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_node_class_parent_check') THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_node_class_parent_check
      CHECK ((parent_site_id IS NULL AND node_class IN ('root', 'HUB_SITE', 'CUSTOMER_SITE'))
          OR (parent_site_id IS NOT NULL AND node_class <> 'root'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_hierarchy_verification_check') THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_hierarchy_verification_check
      CHECK (hierarchy_verification IN ('LEGACY_UNVERIFIED', 'VERIFIED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_om_custody_phase_check') THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_om_custody_phase_check
      CHECK (om_custody_phase IN ('DELIVERY', 'OM', 'HANDED_BACK'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_acceptance_state_check') THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_acceptance_state_check
      CHECK (acceptance_state IN ('LEGACY_UNVERIFIED', 'IN_EXECUTION', 'IN_DLP', 'FAC_READY', 'FAC_APPROVED', 'PARTIAL_HANDOVER'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sites_parent_not_self_check') THEN
    ALTER TABLE public.sites ADD CONSTRAINT sites_parent_not_self_check
      CHECK (parent_site_id IS NULL OR parent_site_id <> id);
  END IF;
END $$;

-- Legacy backfill: every pre-existing site is its own root, LEGACY_UNVERIFIED,
-- phase DELIVERY, until the audited doors say otherwise.
UPDATE public.sites SET root_site_id = id WHERE root_site_id IS NULL;
ALTER TABLE public.sites ALTER COLUMN root_site_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS sites_parent_site_idx ON public.sites (parent_site_id) WHERE parent_site_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS sites_root_site_idx ON public.sites (root_site_id);
CREATE INDEX IF NOT EXISTS sites_customer_idx ON public.sites (customer_id) WHERE customer_id IS NOT NULL;

COMMENT ON COLUMN public.sites.parent_site_id IS '999721 (O&M 2/8): Site Hub hierarchy parent; NULL at a root. Changed only through om_site_hierarchy_set.';
COMMENT ON COLUMN public.sites.root_site_id IS '999721 (O&M 2/8): derived hierarchy root, maintained by trigger and cascaded to descendants.';
COMMENT ON COLUMN public.sites.node_class IS '999721 (O&M 2/8): root | branch | site | sub_site | HUB_SITE | CUSTOMER_SITE | REPEATER | EQUIPMENT_NODE; a parentless site is a root/HUB_SITE/CUSTOMER_SITE and root_site_id is itself.';
COMMENT ON COLUMN public.sites.customer_id IS '999721 (O&M 2/8): the customer external party (type customer) owning this hierarchy; children inherit the root customer when NULL.';
COMMENT ON COLUMN public.sites.hierarchy_verification IS '999721 (O&M 2/8): LEGACY_UNVERIFIED by default; VERIFIED only through the audited O&M doors.';
COMMENT ON COLUMN public.sites.om_custody_phase IS '999721 (O&M 2/8): DELIVERY by default; OM / HANDED_BACK only through an audited custody transfer (discipline all).';

-- The hierarchy/custody columns are door-only for the app role.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE UPDATE (parent_site_id, root_site_id, node_class, customer_id,
                   hierarchy_verification, om_custody_phase) ON public.sites FROM sham_app, pmis_app;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.sites TO pmis_definer;

-- ---------------------------------------------------------------- settings om.*
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('om.enabled', '{"version": 0, "enabled": false}'::jsonb,
   'O&M (999721): the master switch, off by default. While off, the O&M hierarchy and custody doors fail closed. Changed only through admin_save_om_settings.', now()),
  ('om.hierarchy', '{"version": 0, "max_depth": 6, "require_customer_at_root": true, "allow_cross_project": false}'::jsonb,
   'O&M (999721): Site Hub hierarchy limits -- maximum depth, a customer required at a verified root, cross-project parents refused by default. Changed only through admin_save_om_settings.', now()),
  ('om.custody', '{"version": 0, "disciplines": ["all", "CW", "TE", "POWER", "FIBER", "FULL_SITE", "civil", "te", "power", "fiber", "rf", "mw", "ip", "facilities"], "require_evidence": true, "allow_backdating": false, "default_phase": "DELIVERY", "legacy_state": "LEGACY_UNVERIFIED"}'::jsonb,
   'O&M (999721): custody disciplines, evidence required for an OM transfer, backdating refused by default, and the LEGACY_UNVERIFIED / DELIVERY default state. Changed only through admin_save_om_settings.', now()),
  ('om.roles', '{"version": 0, "allow_dynamic": true, "forbid_admin_escalation": true, "forbid_break_glass": true}'::jsonb,
   'O&M (999721): dynamic O&M roles stay allowed inside the guard triggers; admin and break-glass escalation stay forbidden (the guards do not read this switch off). Changed only through admin_save_om_settings.', now()),
  ('om.default_transfer_trigger', '{"version": 0, "trigger": "PAC"}'::jsonb,
   'O&M (999721): default custody transfer trigger (PAC, HOTO or FAC); a contract may override it. Changed only through admin_save_om_settings.', now()),
  ('om.default_dlp_months', '{"version": 0, "months": 12}'::jsonb,
   'O&M (999721): default DLP length in months when a contract does not state one. Changed only through admin_save_om_settings.', now()),
  ('om.dlp_expiry_alert_days', '{"version": 0, "days": [60, 30, 7]}'::jsonb,
   'O&M (999721): DLP expiry alert offsets in days before dlp_end_date. Changed only through admin_save_om_settings.', now()),
  ('om.fac_requires_zero_critical_snags', '{"version": 0, "required": true}'::jsonb,
   'O&M (999721): FAC requires zero open critical snags unless a steering exception is recorded. Changed only through admin_save_om_settings.', now()),
  ('om.auto_route_dlp_fault_to_contractor', '{"version": 0, "enabled": true}'::jsonb,
   'O&M (999721): a fault reported inside DLP routes to the executing contractor; after DLP it routes to O&M. Changed only through admin_save_om_settings.', now()),
  ('om.work_types_catalog', '{"version": 0, "work_types": ["New Build", "Swap", "Expansion", "Relocation", "Dismantle", "PM", "CM", "EM", "CPE_INSTALL"]}'::jsonb,
   'O&M (999721): the shared work_type catalogue for Delivery and O&M work orders. Changed only through admin_save_om_settings.', now()),
  ('om.cost_class_rules', '{"version": 0, "DELIVERY": "CAPEX", "OM": "OPEX"}'::jsonb,
   'O&M (999721): default cost class by owning unit. Changed only through admin_save_om_settings.', now()),
  ('om.workspace_default_by_role', '{"version": 0, "OM_MANAGER": "OM", "OM_ENGINEER": "OM", "OM_TECHNICIAN": "OM", "OM_DISPATCHER": "OM", "DLP_COORDINATOR": "OM", "DELIVERY_PM": "DELIVERY", "EXECUTING_CONTRACTOR": "DELIVERY", "EXTERNAL_CUSTOMER": "OM"}'::jsonb,
   'O&M (999721): default workspace by role; UX routing only, isolation stays FORCE RLS. Changed only through admin_save_om_settings.', now()),
  ('om.enable_customer_sites_hierarchy', '{"version": 0, "enabled": false}'::jsonb,
   'O&M (999721): CUSTOMER_SITE hierarchy under a HUB_SITE, off by default. Changed only through admin_save_om_settings.', now())
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['om.enabled', 'om.hierarchy', 'om.custody', 'om.roles', 'om.default_transfer_trigger', 'om.default_dlp_months', 'om.dlp_expiry_alert_days', 'om.fac_requires_zero_critical_snags', 'om.auto_route_dlp_fault_to_contractor', 'om.work_types_catalog', 'om.cost_class_rules', 'om.workspace_default_by_role', 'om.enable_customer_sites_hierarchy'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_' || replace(k, '.', '_') AND NOT tgisinternal) THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE INSERT ON public.settings FOR EACH ROW WHEN (NEW.key = %L) EXECUTE FUNCTION public.settings_guarded_keys()',
                     'b_settings_' || replace(k, '.', '_'), k);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_' || replace(k, '.', '_') || '_update' AND NOT tgisinternal) THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.settings FOR EACH ROW WHEN (OLD.key = %L OR NEW.key = %L) EXECUTE FUNCTION public.settings_guarded_keys()',
                     'b_settings_' || replace(k, '.', '_') || '_update', k, k);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_' || replace(k, '.', '_') || '_delete' AND NOT tgisinternal) THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON public.settings FOR EACH ROW WHEN (OLD.key = %L) EXECUTE FUNCTION public.settings_guarded_keys()',
                     'b_settings_' || replace(k, '.', '_') || '_delete', k);
    END IF;
  END LOOP;
END $$;

INSERT INTO public.settings_registry (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
  ('om.enabled', 'om', 'object', '{"version": 0, "enabled": false}'::jsonb, 'admin_save_om_settings', 'no screen',
   'O&M master switch, off by default; the hierarchy and custody doors fail closed while off.', '999721 O&M PR 2/8', now()),
  ('om.hierarchy', 'om', 'object', '{"version": 0, "max_depth": 6, "require_customer_at_root": true, "allow_cross_project": false}'::jsonb, 'admin_save_om_settings', 'no screen',
   'Site Hub hierarchy limits: max depth, customer at a verified root, cross-project parents.', '999721 O&M PR 2/8', now()),
  ('om.custody', 'om', 'object', '{"version": 0, "disciplines": ["all", "CW", "TE", "POWER", "FIBER", "FULL_SITE", "civil", "te", "power", "fiber", "rf", "mw", "ip", "facilities"], "require_evidence": true, "allow_backdating": false, "default_phase": "DELIVERY", "legacy_state": "LEGACY_UNVERIFIED"}'::jsonb, 'admin_save_om_settings', 'no screen',
   'Custody disciplines, evidence and backdating rules, LEGACY_UNVERIFIED / DELIVERY default.', '999721 O&M PR 2/8', now()),
  ('om.roles', 'om', 'object', '{"version": 0, "allow_dynamic": true, "forbid_admin_escalation": true, "forbid_break_glass": true}'::jsonb, 'admin_save_om_settings', 'no screen',
   'Dynamic O&M roles inside the guard triggers; admin / break-glass escalation forbidden.', '999721 O&M PR 2/8', now()),
  ('om.default_transfer_trigger', 'om', 'object', '{"version": 0, "trigger": "PAC"}'::jsonb, 'admin_save_om_settings', 'no screen',
   'Default custody transfer trigger (PAC, HOTO or FAC); contract override allowed.', '999721 O&M PR 2/8', now()),
  ('om.default_dlp_months', 'om', 'object', '{"version": 0, "months": 12}'::jsonb, 'admin_save_om_settings', 'no screen',
   'Default DLP length in months.', '999721 O&M PR 2/8', now()),
  ('om.dlp_expiry_alert_days', 'om', 'object', '{"version": 0, "days": [60, 30, 7]}'::jsonb, 'admin_save_om_settings', 'no screen',
   'DLP expiry alert offsets in days.', '999721 O&M PR 2/8', now()),
  ('om.fac_requires_zero_critical_snags', 'om', 'object', '{"version": 0, "required": true}'::jsonb, 'admin_save_om_settings', 'no screen',
   'FAC requires zero open critical snags unless a steering exception is recorded.', '999721 O&M PR 2/8', now()),
  ('om.auto_route_dlp_fault_to_contractor', 'om', 'object', '{"version": 0, "enabled": true}'::jsonb, 'admin_save_om_settings', 'no screen',
   'Route a DLP fault to the executing contractor; after DLP route to O&M.', '999721 O&M PR 2/8', now()),
  ('om.work_types_catalog', 'om', 'object', '{"version": 0, "work_types": ["New Build", "Swap", "Expansion", "Relocation", "Dismantle", "PM", "CM", "EM", "CPE_INSTALL"]}'::jsonb, 'admin_save_om_settings', 'no screen',
   'Shared Delivery and O&M work_type catalogue.', '999721 O&M PR 2/8', now()),
  ('om.cost_class_rules', 'om', 'object', '{"version": 0, "DELIVERY": "CAPEX", "OM": "OPEX"}'::jsonb, 'admin_save_om_settings', 'no screen',
   'Default cost class by owning unit.', '999721 O&M PR 2/8', now()),
  ('om.workspace_default_by_role', 'om', 'object', '{"version": 0, "OM_MANAGER": "OM", "OM_ENGINEER": "OM", "OM_TECHNICIAN": "OM", "OM_DISPATCHER": "OM", "DLP_COORDINATOR": "OM", "DELIVERY_PM": "DELIVERY", "EXECUTING_CONTRACTOR": "DELIVERY", "EXTERNAL_CUSTOMER": "OM"}'::jsonb, 'admin_save_om_settings', 'no screen',
   'Default workspace by role; UX routing only, isolation stays FORCE RLS.', '999721 O&M PR 2/8', now()),
  ('om.enable_customer_sites_hierarchy', 'om', 'object', '{"version": 0, "enabled": false}'::jsonb, 'admin_save_om_settings', 'no screen',
   'CUSTOMER_SITE hierarchy under a HUB_SITE, off by default.', '999721 O&M PR 2/8', now())
ON CONFLICT (key) DO NOTHING;

GRANT SELECT, INSERT, UPDATE ON public.settings TO pmis_definer;

-- The om.* settings, normalised. Internal: no grant to the app role.
CREATE OR REPLACE FUNCTION public.om_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e jsonb; h jsonb; c jsonb; r jsonb; tt jsonb; dm jsonb; da jsonb; fz jsonb; ar jsonb; wt jsonb; cr jsonb; ws jsonb; ch jsonb;
BEGIN
  SELECT value INTO e FROM public.settings WHERE key = 'om.enabled';
  SELECT value INTO h FROM public.settings WHERE key = 'om.hierarchy';
  SELECT value INTO c FROM public.settings WHERE key = 'om.custody';
  SELECT value INTO r FROM public.settings WHERE key = 'om.roles';
  SELECT value INTO tt FROM public.settings WHERE key = 'om.default_transfer_trigger';
  SELECT value INTO dm FROM public.settings WHERE key = 'om.default_dlp_months';
  SELECT value INTO da FROM public.settings WHERE key = 'om.dlp_expiry_alert_days';
  SELECT value INTO fz FROM public.settings WHERE key = 'om.fac_requires_zero_critical_snags';
  SELECT value INTO ar FROM public.settings WHERE key = 'om.auto_route_dlp_fault_to_contractor';
  SELECT value INTO wt FROM public.settings WHERE key = 'om.work_types_catalog';
  SELECT value INTO cr FROM public.settings WHERE key = 'om.cost_class_rules';
  SELECT value INTO ws FROM public.settings WHERE key = 'om.workspace_default_by_role';
  SELECT value INTO ch FROM public.settings WHERE key = 'om.enable_customer_sites_hierarchy';
  RETURN jsonb_build_object(
    'enabled', coalesce((e ->> 'enabled')::boolean, false),
    'version', coalesce((e ->> 'version')::int, 0),
    'hierarchy', jsonb_build_object(
      'max_depth', least(32, greatest(1, coalesce((h ->> 'max_depth')::int, 6))),
      'require_customer_at_root', coalesce((h ->> 'require_customer_at_root')::boolean, true),
      'allow_cross_project', coalesce((h ->> 'allow_cross_project')::boolean, false)),
    'custody', jsonb_build_object(
      'disciplines', coalesce(c -> 'disciplines',
        '["all","civil","te","power","fiber","rf","mw","ip","facilities"]'::jsonb),
      'require_evidence', coalesce((c ->> 'require_evidence')::boolean, true),
      'allow_backdating', coalesce((c ->> 'allow_backdating')::boolean, false),
      'default_phase', coalesce(c ->> 'default_phase', 'DELIVERY'),
      'legacy_state', coalesce(c ->> 'legacy_state', 'LEGACY_UNVERIFIED')),
    'roles', jsonb_build_object(
      'allow_dynamic', coalesce((r ->> 'allow_dynamic')::boolean, true),
      'forbid_admin_escalation', true,
      'forbid_break_glass', true),
    'default_transfer_trigger',
      CASE WHEN tt ->> 'trigger' IN ('PAC', 'HOTO', 'FAC') THEN tt ->> 'trigger' ELSE 'PAC' END,
    'default_dlp_months', least(60, greatest(1, coalesce((dm ->> 'months')::int, 12))),
    'dlp_expiry_alert_days', coalesce(da -> 'days', '[60, 30, 7]'::jsonb),
    'fac_requires_zero_critical_snags', coalesce((fz ->> 'required')::boolean, true),
    'auto_route_dlp_fault_to_contractor', coalesce((ar ->> 'enabled')::boolean, true),
    'work_types_catalog', coalesce(wt -> 'work_types',
      '["New Build", "Swap", "Expansion", "Relocation", "Dismantle", "PM", "CM", "EM", "CPE_INSTALL"]'::jsonb),
    'cost_class_rules', coalesce(cr - 'version', '{"DELIVERY": "CAPEX", "OM": "OPEX"}'::jsonb),
    'workspace_default_by_role', coalesce(ws - 'version',
      '{"OM_MANAGER": "OM", "OM_ENGINEER": "OM", "OM_TECHNICIAN": "OM", "OM_DISPATCHER": "OM", "DLP_COORDINATOR": "OM", "DELIVERY_PM": "DELIVERY", "EXECUTING_CONTRACTOR": "DELIVERY", "EXTERNAL_CUSTOMER": "OM"}'::jsonb),
    'enable_customer_sites_hierarchy', coalesce((ch ->> 'enabled')::boolean, false));
END $$;

-- ---------------------------------------------------------------- custody ledger
CREATE TABLE IF NOT EXISTS public.custody_transfers (
  id                            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq                           bigint GENERATED ALWAYS AS IDENTITY,
  site_id                       uuid NOT NULL REFERENCES public.sites (id) ON DELETE RESTRICT,
  project_id                    uuid,
  discipline                    text NOT NULL CHECK (discipline IN ('CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE', 'ALL')
                                  OR discipline ~ '^[a-z][a-z0-9_]{1,40}$'),
  item_type                     text NOT NULL DEFAULT 'SITE' CHECK (item_type IN ('SITE', 'SPARE_PART')),
  spare_ref                     text,
  contract_owner_party_id       uuid REFERENCES public.external_parties (id) ON DELETE RESTRICT,
  operational_custody_party_id  uuid REFERENCES public.external_parties (id) ON DELETE RESTRICT,
  prev_contract_owner_party_id  uuid REFERENCES public.external_parties (id) ON DELETE RESTRICT,
  prev_operational_custody_party_id uuid REFERENCES public.external_parties (id) ON DELETE RESTRICT,
  contract_owner                text CHECK (contract_owner IS NULL OR contract_owner IN ('DELIVERY', 'OM')),
  operational_custody           text CHECK (operational_custody IS NULL OR operational_custody IN ('DELIVERY', 'OM')),
  custody_kind                  text CHECK (custody_kind IS NULL OR custody_kind IN ('OPERATIONAL', 'CONTRACT')),
  custody_phase                 text NOT NULL DEFAULT 'DELIVERY'
                                CHECK (custody_phase IN ('DELIVERY', 'OM', 'HANDED_BACK')),
  verification                  text NOT NULL DEFAULT 'LEGACY_UNVERIFIED'
                                CHECK (verification IN ('LEGACY_UNVERIFIED', 'VERIFIED', 'DISPUTED')),
  supersedes_id                 uuid REFERENCES public.custody_transfers (id) ON DELETE RESTRICT,
  evidence_ref                  text CHECK (evidence_ref IS NULL OR char_length(btrim(evidence_ref)) BETWEEN 1 AND 500),
  batch_id                      uuid,
  item_id                       uuid,
  batch_item_id                 uuid,
  contract_id                   uuid REFERENCES public.pmo_contracts (id) ON DELETE SET NULL,
  entity_type                   text,
  entity_id                     text,
  entity_ref                    text,
  from_holder                   text,
  to_holder                     text,
  from_kind                     text CHECK (from_kind IS NULL OR from_kind IN ('DELIVERY', 'OM', 'CUSTOMER')),
  to_kind                       text CHECK (to_kind IS NULL OR to_kind IN ('DELIVERY', 'OM', 'CUSTOMER')),
  trigger_type                  text CHECK (trigger_type IS NULL OR trigger_type IN ('PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL')),
  decision                      text CHECK (decision IS NULL OR decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT')),
  dlp_start_date                date,
  dlp_end_date                  date,
  dlp_status                    text CHECK (dlp_status IS NULL OR dlp_status IN ('UNKNOWN', 'ACTIVE', 'EXPIRED')),
  decided_by                    uuid,
  decided_at                    timestamptz NOT NULL DEFAULT now(),
  transferred_by                uuid,
  transferred_at                timestamptz NOT NULL DEFAULT now(),
  idempotency_key               text UNIQUE,
  reason                        text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 2000),
  effective_at                  timestamptz NOT NULL DEFAULT now(),
  recorded_by                   uuid REFERENCES public.users (id) ON DELETE RESTRICT,
  created_at                    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS custody_transfers_item_kind_key ON public.custody_transfers (item_id, custody_kind);
CREATE INDEX IF NOT EXISTS custody_transfers_key_idx
  ON public.custody_transfers (site_id, discipline, effective_at DESC, seq DESC);
CREATE INDEX IF NOT EXISTS custody_transfers_site_idx
  ON public.custody_transfers (site_id, discipline, custody_kind, transferred_at DESC);
CREATE INDEX IF NOT EXISTS custody_transfers_project_idx ON public.custody_transfers (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS custody_transfers_contract_owner_idx
  ON public.custody_transfers (contract_owner_party_id) WHERE contract_owner_party_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS custody_transfers_operational_idx
  ON public.custody_transfers (operational_custody_party_id) WHERE operational_custody_party_id IS NOT NULL;
COMMENT ON TABLE public.custody_transfers IS 'Union append-only dual-custody ledger (999721+999722+999721): keyed by (site_id, discipline CW/TE/POWER/FIBER/FULL_SITE); both axes contract_owner/operational_custody (party ids and DELIVERY/OM) per row; latest row per key is current state; accepted items only.';

-- Latest state per (site_id, discipline).
CREATE OR REPLACE VIEW public.custody_current
WITH (security_invoker = true) AS
SELECT DISTINCT ON (t.site_id, t.discipline) t.*
FROM public.custody_transfers t
ORDER BY t.site_id, t.discipline, t.effective_at DESC, t.seq DESC;
COMMENT ON VIEW public.custody_current IS '999721 (O&M 2/8): latest custody transfer per (site_id, discipline).';

DO $$ BEGIN
  EXECUTE 'ALTER TABLE public.custody_transfers ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.custody_transfers FORCE ROW LEVEL SECURITY';
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                  AND tablename = 'custody_transfers' AND policyname = 'rls_definer') THEN
    EXECUTE 'CREATE POLICY rls_definer ON public.custody_transfers TO pmis_definer USING (true) WITH CHECK (true)';
  END IF;
  EXECUTE 'REVOKE ALL ON public.custody_transfers FROM PUBLIC';
  EXECUTE 'REVOKE ALL ON public.custody_current FROM PUBLIC';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'REVOKE ALL ON public.custody_transfers FROM sham_app, pmis_app';
    EXECUTE 'REVOKE ALL ON public.custody_current FROM sham_app, pmis_app';
  END IF;
END $$;
-- Restrictive project isolation, the 9432 pattern (named roles only, never PUBLIC).
DO $$
DECLARE roles text;
BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
     AND to_regprocedure('public.app_site_project_visible(uuid)') IS NOT NULL
     AND to_regprocedure('public.app_is_seeding()') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                      AND tablename = 'custody_transfers' AND policyname = 'project_isolation') THEN
    SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
      FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                        'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                        'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
     WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
    IF roles IS NULL THEN
      RAISE EXCEPTION '999721: no application/owner role exists; refusing to create the custody_transfers isolation policy';
    END IF;
    EXECUTE format('CREATE POLICY project_isolation ON public.custody_transfers AS RESTRICTIVE FOR ALL TO %s USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)) WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))', roles);
  END IF;
END $$;
GRANT SELECT, INSERT ON public.custody_transfers TO pmis_definer;
GRANT SELECT ON public.custody_current TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, DELETE ON public.custody_transfers TO pmis_reset_owner';
  END IF;
END $$;

-- Append-only: no UPDATE ever; DELETE only for the data-reset owner / seeding.
CREATE OR REPLACE FUNCTION public.om_custody_append_only() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND (current_user IN ('pmis_reset_owner', 'sham_reset_owner')
                           OR public.app_is_seeding()) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'custody_transfers is append-only: record a correction as a new row (supersedes_id)'
    USING ERRCODE = 'insufficient_privilege';
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_custody_transfers_append_only' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_custody_transfers_append_only
      BEFORE UPDATE OR DELETE ON public.custody_transfers
      FOR EACH ROW EXECUTE FUNCTION public.om_custody_append_only();
  END IF;
END $$;

-- ---------------------------------------------------------------- hierarchy guard
CREATE OR REPLACE FUNCTION public.om_site_effective_customer(p_site uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(s.customer_id, r.customer_id)
  FROM public.sites s LEFT JOIN public.sites r ON r.id = s.root_site_id
  WHERE s.id = p_site
$$;

CREATE OR REPLACE FUNCTION public.om_site_hierarchy_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  parent public.sites%ROWTYPE;
  cfg jsonb := public.om_cfg();
  depth int := 1;
  walk uuid;
  seen uuid[] := ARRAY[NEW.id];
  eff_customer uuid;
BEGIN
  -- The descendant root cascade writes root_site_id only, under its marker.
  IF TG_OP = 'UPDATE'
     AND coalesce(current_setting('app.om_cascade', true), '') = '1'
     AND NEW.parent_site_id IS NOT DISTINCT FROM OLD.parent_site_id
     AND NEW.customer_id IS NOT DISTINCT FROM OLD.customer_id THEN
    RETURN NEW;
  END IF;

  IF NEW.customer_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.customer_id IS DISTINCT FROM OLD.customer_id)
     AND NOT EXISTS (
    SELECT 1 FROM public.external_parties p
    WHERE p.id = NEW.customer_id AND p.type::text = 'customer' AND p.is_active
  ) THEN
    RAISE EXCEPTION 'sites.customer_id must name an active external party of type customer'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.parent_site_id IS NULL THEN
    IF NEW.node_class NOT IN ('root', 'HUB_SITE', 'CUSTOMER_SITE') THEN
      RAISE EXCEPTION 'a site without a parent is a hierarchy root (root, HUB_SITE or CUSTOMER_SITE)'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.root_site_id := NEW.id;
  ELSE
    IF NEW.node_class = 'root' THEN
      RAISE EXCEPTION 'a site with a parent cannot be node_class root'
        USING ERRCODE = 'check_violation';
    END IF;
    SELECT * INTO parent FROM public.sites WHERE id = NEW.parent_site_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'parent site not found' USING ERRCODE = 'foreign_key_violation';
    END IF;
    IF NOT coalesce((cfg -> 'hierarchy' ->> 'allow_cross_project')::boolean, false)
       AND NEW.project_id IS DISTINCT FROM parent.project_id THEN
      RAISE EXCEPTION 'a hierarchy parent must belong to the same project (project_id is unchanged by O&M)'
        USING ERRCODE = 'check_violation';
    END IF;
    -- Cycle + depth walk up the ancestor chain.
    walk := NEW.parent_site_id;
    WHILE walk IS NOT NULL LOOP
      IF walk = ANY (seen) THEN
        RAISE EXCEPTION 'site hierarchy cycle refused' USING ERRCODE = 'check_violation';
      END IF;
      seen := seen || walk;
      depth := depth + 1;
      IF depth > coalesce((cfg -> 'hierarchy' ->> 'max_depth')::int, 6) THEN
        RAISE EXCEPTION 'site hierarchy depth exceeds om.hierarchy.max_depth'
          USING ERRCODE = 'check_violation';
      END IF;
      SELECT parent_site_id INTO walk FROM public.sites WHERE id = walk;
    END LOOP;
    NEW.root_site_id := coalesce(parent.root_site_id, parent.id);
    eff_customer := public.om_site_effective_customer(parent.id);
    IF NEW.customer_id IS NOT NULL AND eff_customer IS NOT NULL
       AND NEW.customer_id <> eff_customer THEN
      RAISE EXCEPTION 'a child site customer must match the hierarchy customer'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  -- Any hierarchy change outside the audited door loses verification.
  IF TG_OP = 'UPDATE'
     AND coalesce(current_setting('app.om_hierarchy_door', true), '') <> '1'
     AND (NEW.parent_site_id IS DISTINCT FROM OLD.parent_site_id
          OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
          OR NEW.node_class IS DISTINCT FROM OLD.node_class) THEN
    NEW.hierarchy_verification := 'LEGACY_UNVERIFIED';
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_sites_om_hierarchy_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_sites_om_hierarchy_guard
      BEFORE INSERT OR UPDATE OF parent_site_id, root_site_id, node_class, customer_id, project_id
      ON public.sites FOR EACH ROW EXECUTE FUNCTION public.om_site_hierarchy_guard();
  END IF;
END $$;

-- Cascade a changed root to every descendant.
CREATE OR REPLACE FUNCTION public.om_site_root_cascade() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.root_site_id IS DISTINCT FROM OLD.root_site_id THEN
    PERFORM set_config('app.om_cascade', '1', true);
    WITH RECURSIVE d(id) AS (
      SELECT id FROM public.sites WHERE parent_site_id = NEW.id
      UNION ALL
      SELECT s.id FROM public.sites s JOIN d ON s.parent_site_id = d.id
    )
    UPDATE public.sites s SET root_site_id = NEW.root_site_id
    FROM d WHERE s.id = d.id AND s.root_site_id IS DISTINCT FROM NEW.root_site_id;
    PERFORM set_config('app.om_cascade', '', true);
  END IF;
  RETURN NULL;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'a_sites_om_root_cascade' AND NOT tgisinternal) THEN
    CREATE TRIGGER a_sites_om_root_cascade
      AFTER UPDATE OF root_site_id ON public.sites
      FOR EACH ROW EXECUTE FUNCTION public.om_site_root_cascade();
  END IF;
END $$;

-- A party named as a site customer stays a customer.
CREATE OR REPLACE FUNCTION public.om_customer_party_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.type::text <> 'customer'
     AND EXISTS (SELECT 1 FROM public.sites s WHERE s.customer_id = NEW.id) THEN
    RAISE EXCEPTION 'an external party named as a site customer cannot be re-typed away from customer'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_external_parties_om_customer_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_external_parties_om_customer_guard
      BEFORE UPDATE OF type ON public.external_parties
      FOR EACH ROW EXECUTE FUNCTION public.om_customer_party_guard();
  END IF;
END $$;

-- ---------------------------------------------------------------- O&M role seeds
DROP TABLE IF EXISTS pg_temp._om_new_profile;
CREATE TEMP TABLE _om_new_profile AS
  WITH i AS (
    INSERT INTO public.permission_profiles (code, name_en, name_ar, description, reason) VALUES
      ('om_manager', 'O&M manager', 'مدير التشغيل والصيانة',
       'O&M manager: view, enter, edit and approve site hierarchy and custody inside the named regions, modules and projects of the assignment. No administer, no user management, no security log.', 'seed'),
      ('om_custody_officer', 'O&M custody officer', 'مسؤول عهدة التشغيل والصيانة',
       'Records custody transfers and hierarchy verification (entry level, no approval) inside the assignment scope; may read the audit trail of those records.', 'seed'),
      ('om_engineer', 'O&M engineer', 'مهندس تشغيل وصيانة',
       'O&M field engineer: view and enter O&M site data inside the assignment scope; no approval.', 'seed'),
      ('om_viewer', 'O&M viewer', 'مشاهد التشغيل والصيانة',
       'Read-only O&M counterpart inside the assignment scope; no entry, no approval, no export by default.', 'seed'),
      ('om_technician', 'O&M technician', 'فني التشغيل والصيانة',
       'O&M field technician: view and enter work inside the assignment scope; no approval.', 'seed'),
      ('om_dispatcher', 'O&M dispatcher', 'منسق إرسال التشغيل والصيانة',
       'Dispatches O&M work inside the assignment scope; no approval of own dispatch.', 'seed'),
      ('dlp_coordinator', 'DLP coordinator', 'منسق فترة الضمان',
       'Coordinates DLP faults, FAC readiness and warranty evidence inside the assignment scope.', 'seed'),
      ('delivery_pm', 'Delivery project manager', 'مدير مشروع التسليم',
       'Delivery project manager: entry, review and approval inside the named assignment scope only.', 'seed'),
      ('executing_contractor', 'Executing contractor', 'المقاول المنفذ',
       'Executing contractor at data-entry level on assigned work only; never holds matrix levels.', 'seed'),
      ('external_customer', 'External customer', 'العميل الخارجي',
       'External customer, view only on own customer sites; no AI/Ask, no steering vote, no entry.', 'seed')
    ON CONFLICT (code) DO NOTHING RETURNING id, code)
  SELECT id, code FROM i;
INSERT INTO public.permission_grants (profile_id, module_key, action)
SELECT p.id, 'sites', a.action::"PermissionAction"
FROM pg_temp._om_new_profile p
JOIN (VALUES
  ('om_manager', 'view'), ('om_manager', 'create'), ('om_manager', 'edit'),
  ('om_manager', 'approve'), ('om_manager', 'view_audit'),
  ('om_custody_officer', 'view'), ('om_custody_officer', 'create'),
  ('om_custody_officer', 'edit'), ('om_custody_officer', 'view_audit'),
  ('om_engineer', 'view'), ('om_engineer', 'create'), ('om_engineer', 'edit'),
  ('om_viewer', 'view'),
  ('om_technician', 'view'), ('om_technician', 'create'), ('om_technician', 'edit'),
  ('om_dispatcher', 'view'), ('om_dispatcher', 'create'), ('om_dispatcher', 'edit'),
  ('dlp_coordinator', 'view'), ('dlp_coordinator', 'create'),
  ('dlp_coordinator', 'edit'), ('dlp_coordinator', 'view_audit'),
  ('delivery_pm', 'view'), ('delivery_pm', 'create'), ('delivery_pm', 'edit'),
  ('delivery_pm', 'approve'), ('delivery_pm', 'view_audit'),
  ('executing_contractor', 'view'), ('executing_contractor', 'create'),
  ('executing_contractor', 'edit'),
  ('external_customer', 'view')
) AS a(code, action) ON a.code = p.code
ON CONFLICT DO NOTHING;
DROP TABLE pg_temp._om_new_profile;

DROP TABLE IF EXISTS pg_temp._om_new_role;
CREATE TEMP TABLE _om_new_role AS
  WITH i AS (
    INSERT INTO public.roles (code, name_en, name_ar, description_en, description_ar, team,
                              default_profile_id, default_all_regions, default_all_modules,
                              can_hold_matrix_levels, sort, dashboard_tabs, capabilities, hide_messages_inbox)
    SELECT v.code, v.name_en, v.name_ar, v.desc_en, v.desc_ar, 'none'::"TeamKind",
           (SELECT id FROM public.permission_profiles WHERE code = v.profile),
           false, false, v.can_hold, v.sort, ARRAY['cw', 'te'], ARRAY[]::text[], false
    FROM (VALUES
      ('OM_MANAGER', 'O&M Manager', 'مدير التشغيل والصيانة',
       'Owns O&M site hierarchy and custody for the assigned scope: entry, review and approval inside named regions/modules/projects only; never a System Admin by this role.',
       'يملك هرمية مواقع التشغيل والصيانة والعهدة ضمن النطاق المكلف به: إدخال ومراجعة واعتماد داخل المناطق والوحدات والمشاريع المسماة فقط دون صفة مسؤول نظام.',
       'om_manager', 810, true),
      ('OM_CUSTODY_OFFICER', 'O&M Custody Officer', 'مسؤول عهدة التشغيل والصيانة',
       'Records append-only custody transfers on both axes (contract owner, operational custody) with evidence; no approval of own transfers.',
       'يسجل تحويلات العهدة بالإضافة فقط على المحورين (مالك العقد والعهدة التشغيلية) مع الدليل دون اعتماد تحويلاته.',
       'om_custody_officer', 820, true),
      ('OM_ENGINEER', 'O&M Engineer', 'مهندس تشغيل وصيانة',
       'O&M field work at entry level inside the assigned scope.',
       'أعمال التشغيل والصيانة الميدانية بمستوى إدخال ضمن النطاق المكلف به.',
       'om_engineer', 830, true),
      ('OM_VIEWER', 'O&M Viewer', 'مشاهد التشغيل والصيانة',
       'Read-only O&M visibility inside the assigned scope.',
       'اطلاع للقراءة فقط على التشغيل والصيانة ضمن النطاق المكلف به.',
       'om_viewer', 840, true),
      ('OM_TECHNICIAN', 'O&M Technician', 'فني التشغيل والصيانة',
       'O&M field technician at entry level inside the assigned scope.',
       'فني تشغيل وصيانة ميداني بمستوى إدخال ضمن النطاق المكلف به.',
       'om_technician', 850, false),
      ('OM_DISPATCHER', 'O&M Dispatcher', 'منسق إرسال التشغيل والصيانة',
       'Dispatches O&M work orders inside the assigned scope.',
       'ينسق إرسال أوامر عمل التشغيل والصيانة ضمن النطاق المكلف به.',
       'om_dispatcher', 860, false),
      ('DLP_COORDINATOR', 'DLP Coordinator', 'منسق فترة الضمان',
       'Coordinates DLP faults and FAC readiness inside the assigned scope.',
       'ينسق أعطال فترة الضمان وجاهزية الاستلام النهائي ضمن النطاق المكلف به.',
       'dlp_coordinator', 870, true),
      ('DELIVERY_PM', 'Delivery Project Manager', 'مدير مشروع التسليم',
       'Delivery project manager inside the named assignment scope only.',
       'مدير مشروع تسليم ضمن نطاق التكليف المسمى فقط.',
       'delivery_pm', 880, true),
      ('EXECUTING_CONTRACTOR', 'Executing Contractor', 'المقاول المنفذ',
       'Executing contractor at data-entry level on assigned work only; can_hold_matrix_levels is false.',
       'مقاول منفذ بمستوى إدخال بيانات على العمل المكلف به فقط دون مستويات مصفوفة.',
       'executing_contractor', 890, false),
      ('EXTERNAL_CUSTOMER', 'External Customer', 'العميل الخارجي',
       'External customer, view only on own customer sites; no AI/Ask and no steering vote.',
       'عميل خارجي للاطلاع فقط على مواقع عملائه دون ذكاء اصطناعي ودون تصويت لجنة.',
       'external_customer', 900, false)
    ) AS v(code, name_en, name_ar, desc_en, desc_ar, profile, sort, can_hold)
    WHERE EXISTS (SELECT 1 FROM public.permission_profiles WHERE code = v.profile)
    ON CONFLICT (code) DO NOTHING RETURNING id, code)
  SELECT id, code FROM i;
INSERT INTO public.role_default_modules (role_id, module_key)
SELECT r.id, 'sites' FROM pg_temp._om_new_role r
ON CONFLICT DO NOTHING;
DROP TABLE pg_temp._om_new_role;

-- ---------------------------------------------------------------- dynamic-role + escalation guards
CREATE OR REPLACE FUNCTION public.om_profile_is_forbidden(p_profile uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.permission_profiles p
    WHERE p.id = p_profile
      AND (p.code = 'system_admin'
           OR EXISTS (SELECT 1 FROM public.permission_grants g
                      WHERE g.profile_id = p.id
                        AND (g.action::text IN ('administer', 'manage_users', 'view_security_log')
                             OR g.module_key LIKE 'admin%'))))
$$;

CREATE OR REPLACE FUNCTION public.om_role_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.code LIKE 'OM\_%' OR NEW.code IN ('DLP_COORDINATOR', 'DELIVERY_PM', 'EXECUTING_CONTRACTOR', 'EXTERNAL_CUSTOMER') THEN
    IF NEW.default_all_regions OR NEW.default_all_modules THEN
      RAISE EXCEPTION 'an OM_* role may not default to all regions or all modules'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.default_profile_id IS NOT NULL AND public.om_profile_is_forbidden(NEW.default_profile_id) THEN
      RAISE EXCEPTION 'an OM_* role may not use an admin profile (administer / manage_users / view_security_log / admin module)'
        USING ERRCODE = 'check_violation';
    END IF;
    IF coalesce(NEW.capabilities, ARRAY[]::text[]) && ARRAY['system_admin', 'break_glass', 'admin'] THEN
      RAISE EXCEPTION 'an OM_* role may not carry an admin or break-glass capability'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_roles_om_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_roles_om_guard
      BEFORE INSERT OR UPDATE ON public.roles
      FOR EACH ROW EXECUTE FUNCTION public.om_role_guard();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_permission_grant_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (NEW.action::text IN ('administer', 'manage_users', 'view_security_log')
      OR NEW.module_key LIKE 'admin%')
     AND EXISTS (SELECT 1 FROM public.permission_profiles p
                 WHERE p.id = NEW.profile_id
                   AND (p.code LIKE 'om\_%'
                        OR EXISTS (SELECT 1 FROM public.roles r
                                   WHERE r.default_profile_id = p.id AND r.code LIKE 'OM\_%'))) THEN
    RAISE EXCEPTION 'an O&M profile may not gain administer / manage_users / view_security_log or an admin module'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_permission_grants_om_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_permission_grants_om_guard
      BEFORE INSERT OR UPDATE ON public.permission_grants
      FOR EACH ROW EXECUTE FUNCTION public.om_permission_grant_guard();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_assignment_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE role_code text; bg boolean;
BEGIN
  SELECT code INTO role_code FROM public.roles WHERE id = NEW.role_id;
  IF role_code LIKE 'OM\_%' OR role_code IN ('DLP_COORDINATOR', 'DELIVERY_PM', 'EXECUTING_CONTRACTOR', 'EXTERNAL_CUSTOMER') THEN
    SELECT is_break_glass INTO bg FROM public.users WHERE id = NEW.user_id;
    IF coalesce(bg, false) THEN
      RAISE EXCEPTION 'the break-glass account may not hold an OM_* assignment'
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.all_regions OR NEW.all_modules OR NEW.all_projects THEN
      RAISE EXCEPTION 'an OM_* assignment names its regions, modules and projects explicitly (no all-*)'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM public.group_members gm
               JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
               WHERE gm.user_id = NEW.user_id) THEN
      RAISE EXCEPTION 'a System Admin may not also hold an OM_* assignment (separation of duties)'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_user_role_assignments_om_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_user_role_assignments_om_guard
      BEFORE INSERT OR UPDATE ON public.user_role_assignments
      FOR EACH ROW EXECUTE FUNCTION public.om_assignment_guard();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_group_member_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.groups g WHERE g.id = NEW.group_id AND g.is_system_admins) THEN
    IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.user_id AND u.is_break_glass) THEN
      RAISE EXCEPTION 'the break-glass account may not join System Admins'
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM public.user_role_assignments a
               JOIN public.roles r ON r.id = a.role_id AND (r.code LIKE 'OM\_%' OR r.code IN ('DLP_COORDINATOR', 'DELIVERY_PM', 'EXECUTING_CONTRACTOR', 'EXTERNAL_CUSTOMER'))
               WHERE a.user_id = NEW.user_id
                 AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())) THEN
      RAISE EXCEPTION 'an OM_* holder may not join System Admins (separation of duties)'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_group_members_om_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_group_members_om_guard
      BEFORE INSERT OR UPDATE ON public.group_members
      FOR EACH ROW EXECUTE FUNCTION public.om_group_member_guard();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_break_glass_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.is_break_glass AND NOT coalesce(OLD.is_break_glass, false) THEN
    IF EXISTS (SELECT 1 FROM public.user_role_assignments a
               JOIN public.roles r ON r.id = a.role_id AND (r.code LIKE 'OM\_%' OR r.code IN ('DLP_COORDINATOR', 'DELIVERY_PM', 'EXECUTING_CONTRACTOR', 'EXTERNAL_CUSTOMER'))
               WHERE a.user_id = NEW.id
                 AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now()))
       OR EXISTS (SELECT 1 FROM public.group_members gm
                  JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
                  WHERE gm.user_id = NEW.id) THEN
      RAISE EXCEPTION 'an OM_* holder or System Admin cannot become the break-glass account'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_users_om_break_glass_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_users_om_break_glass_guard
      BEFORE UPDATE OF is_break_glass ON public.users
      FOR EACH ROW EXECUTE FUNCTION public.om_break_glass_guard();
  END IF;
END $$;

-- ---------------------------------------------------------------- doors
-- May the signed-in actor act on this site? Never the break-glass account.
CREATE OR REPLACE FUNCTION public.om_actor_can_site(p_site uuid, p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s public.sites%ROWTYPE; regs integer[];
BEGIN
  IF a IS NULL THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = a AND u.is_break_glass) THEN
    RETURN false;
  END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  regs := public.wf_actor_regions('sites', p_action::"PermissionAction");
  IF regs IS NULL OR NOT (s.region_id = ANY (regs)) THEN RETURN false; END IF;
  IF s.project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.project_members pm WHERE pm.project_id = s.project_id AND pm.user_id = a
  ) THEN RETURN false; END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.om_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.app_actor() AND u.is_break_glass) THEN
    RAISE EXCEPTION 'the break-glass account may not use the O&M doors'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'O&M is switched off in Settings (om.enabled).'));
  END IF;
  RETURN cfg;
END $$;

CREATE OR REPLACE FUNCTION public.om_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.om_cfg();
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_om_settings(p_config jsonb, p_reason text, p_version integer)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'om settings: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = public.app_actor() AND u.is_break_glass) THEN
    RAISE EXCEPTION 'om settings: the break-glass account may not change O&M settings'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'om.enabled' FOR UPDATE;
  cur := public.om_cfg();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'hierarchy', 'custody', 'roles', 'default_transfer_trigger', 'default_dlp_months', 'dlp_expiry_alert_days', 'fac_requires_zero_critical_snags', 'auto_route_dlp_fault_to_contractor', 'work_types_catalog', 'cost_class_rules', 'workspace_default_by_role', 'enable_customer_sites_hierarchy') THEN
      errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.');
  END IF;
  IF p_config ? 'hierarchy' AND jsonb_typeof(p_config -> 'hierarchy') <> 'object' THEN
    errs := errs || public.reg_err_item('/hierarchy', 'invalid', 'An object.');
  END IF;
  IF p_config ? 'custody' AND jsonb_typeof(p_config -> 'custody') <> 'object' THEN
    errs := errs || public.reg_err_item('/custody', 'invalid', 'An object.');
  END IF;
  IF p_config ? 'roles' AND jsonb_typeof(p_config -> 'roles') <> 'object' THEN
    errs := errs || public.reg_err_item('/roles', 'invalid', 'An object.');
  END IF;
  IF p_config ? 'default_transfer_trigger'
     AND coalesce(p_config ->> 'default_transfer_trigger', '') NOT IN ('PAC', 'HOTO', 'FAC') THEN
    errs := errs || public.reg_err_item('/default_transfer_trigger', 'invalid', 'PAC, HOTO or FAC.');
  END IF;
  IF p_config ? 'default_dlp_months' AND jsonb_typeof(p_config -> 'default_dlp_months') <> 'number' THEN
    errs := errs || public.reg_err_item('/default_dlp_months', 'invalid', 'A number of months.');
  END IF;
  IF p_config ? 'dlp_expiry_alert_days' AND jsonb_typeof(p_config -> 'dlp_expiry_alert_days') <> 'array' THEN
    errs := errs || public.reg_err_item('/dlp_expiry_alert_days', 'invalid', 'An array of day offsets.');
  END IF;
  IF p_config ? 'fac_requires_zero_critical_snags'
     AND jsonb_typeof(p_config -> 'fac_requires_zero_critical_snags') <> 'boolean' THEN
    errs := errs || public.reg_err_item('/fac_requires_zero_critical_snags', 'invalid', 'true or false.');
  END IF;
  IF p_config ? 'auto_route_dlp_fault_to_contractor'
     AND jsonb_typeof(p_config -> 'auto_route_dlp_fault_to_contractor') <> 'boolean' THEN
    errs := errs || public.reg_err_item('/auto_route_dlp_fault_to_contractor', 'invalid', 'true or false.');
  END IF;
  IF p_config ? 'work_types_catalog' AND jsonb_typeof(p_config -> 'work_types_catalog') <> 'array' THEN
    errs := errs || public.reg_err_item('/work_types_catalog', 'invalid', 'An array of work types.');
  END IF;
  IF p_config ? 'cost_class_rules' AND jsonb_typeof(p_config -> 'cost_class_rules') <> 'object' THEN
    errs := errs || public.reg_err_item('/cost_class_rules', 'invalid', 'An object.');
  END IF;
  IF p_config ? 'workspace_default_by_role' AND jsonb_typeof(p_config -> 'workspace_default_by_role') <> 'object' THEN
    errs := errs || public.reg_err_item('/workspace_default_by_role', 'invalid', 'An object.');
  END IF;
  IF p_config ? 'enable_customer_sites_hierarchy'
     AND jsonb_typeof(p_config -> 'enable_customer_sites_hierarchy') <> 'boolean' THEN
    errs := errs || public.reg_err_item('/enable_customer_sites_hierarchy', 'invalid', 'true or false.');
  END IF;
  -- The escalation guards are not switchable off from Settings.
  IF coalesce((p_config -> 'roles' ->> 'forbid_admin_escalation')::boolean, true) = false
     OR coalesce((p_config -> 'roles' ->> 'forbid_break_glass')::boolean, true) = false THEN
    errs := errs || public.reg_err_item('/roles', 'forbidden',
      'Admin and break-glass escalation guards cannot be switched off.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  before := cur;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at) VALUES
    ('om.enabled', jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled'),
     'O&M (999721): the master switch, off by default. Changed only through admin_save_om_settings.',
     public.app_actor(), now()),
    ('om.hierarchy', coalesce(p_config -> 'hierarchy', cur -> 'hierarchy') || jsonb_build_object('version', v + 1),
     'O&M (999721): Site Hub hierarchy limits. Changed only through admin_save_om_settings.',
     public.app_actor(), now()),
    ('om.custody', coalesce(p_config -> 'custody', cur -> 'custody') || jsonb_build_object('version', v + 1),
     'O&M (999721): custody disciplines and rules. Changed only through admin_save_om_settings.',
     public.app_actor(), now()),
    ('om.roles', coalesce(p_config -> 'roles', cur -> 'roles')
       || jsonb_build_object('version', v + 1, 'forbid_admin_escalation', true, 'forbid_break_glass', true),
     'O&M (999721): dynamic O&M roles inside the guard triggers. Changed only through admin_save_om_settings.',
     public.app_actor(), now()),
    ('om.default_transfer_trigger',
     jsonb_build_object('version', v + 1, 'trigger',
       coalesce(p_config ->> 'default_transfer_trigger', cur ->> 'default_transfer_trigger')),
     'O&M (999721): default custody transfer trigger. Changed only through admin_save_om_settings.',
     public.app_actor(), now()),
    ('om.default_dlp_months',
     jsonb_build_object('version', v + 1, 'months',
       coalesce((p_config ->> 'default_dlp_months')::int, (cur ->> 'default_dlp_months')::int)),
     'O&M (999721): default DLP length in months. Changed only through admin_save_om_settings.',
     public.app_actor(), now()),
    ('om.dlp_expiry_alert_days',
     jsonb_build_object('version', v + 1, 'days',
       coalesce(p_config -> 'dlp_expiry_alert_days', cur -> 'dlp_expiry_alert_days')),
     'O&M (999721): DLP expiry alert offsets. Changed only through admin_save_om_settings.',
     public.app_actor(), now()),
    ('om.fac_requires_zero_critical_snags',
     jsonb_build_object('version', v + 1, 'required',
       coalesce((p_config ->> 'fac_requires_zero_critical_snags')::boolean,
                (cur ->> 'fac_requires_zero_critical_snags')::boolean)),
     'O&M (999721): FAC zero critical snags rule. Changed only through admin_save_om_settings.',
     public.app_actor(), now()),
    ('om.auto_route_dlp_fault_to_contractor',
     jsonb_build_object('version', v + 1, 'enabled',
       coalesce((p_config ->> 'auto_route_dlp_fault_to_contractor')::boolean,
                (cur ->> 'auto_route_dlp_fault_to_contractor')::boolean)),
     'O&M (999721): DLP fault routing. Changed only through admin_save_om_settings.',
     public.app_actor(), now()),
    ('om.work_types_catalog',
     jsonb_build_object('version', v + 1, 'work_types',
       coalesce(p_config -> 'work_types_catalog', cur -> 'work_types_catalog')),
     'O&M (999721): shared work_type catalogue. Changed only through admin_save_om_settings.',
     public.app_actor(), now()),
    ('om.cost_class_rules',
     coalesce(p_config -> 'cost_class_rules', cur -> 'cost_class_rules')
       || jsonb_build_object('version', v + 1),
     'O&M (999721): cost class rules. Changed only through admin_save_om_settings.',
     public.app_actor(), now()),
    ('om.workspace_default_by_role',
     coalesce(p_config -> 'workspace_default_by_role', cur -> 'workspace_default_by_role')
       || jsonb_build_object('version', v + 1),
     'O&M (999721): default workspace by role. Changed only through admin_save_om_settings.',
     public.app_actor(), now()),
    ('om.enable_customer_sites_hierarchy',
     jsonb_build_object('version', v + 1, 'enabled',
       coalesce((p_config ->> 'enable_customer_sites_hierarchy')::boolean,
                (cur ->> 'enable_customer_sites_hierarchy')::boolean)),
     'O&M (999721): CUSTOMER_SITE hierarchy switch. Changed only through admin_save_om_settings.',
     public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.om_cfg();
  PERFORM public.log_audit_write('om_settings_update', 'setting', 'om.enabled',
                                 before, after, btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.om_site_hierarchy_json(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.sites%ROWTYPE;
BEGIN
  IF NOT public.om_actor_can_site(p_site, 'view') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not see this site hierarchy.'));
  END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  RETURN jsonb_build_object(
    'site_id', s.id, 'site_code', s.site_code, 'project_id', s.project_id,
    'parent_site_id', s.parent_site_id, 'root_site_id', s.root_site_id,
    'node_class', s.node_class, 'customer_id', s.customer_id,
    'effective_customer_id', public.om_site_effective_customer(s.id),
    'hierarchy_verification', s.hierarchy_verification,
    'om_custody_phase', s.om_custody_phase,
    'children', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'site_id', c.id, 'site_code', c.site_code, 'node_class', c.node_class,
        'hierarchy_verification', c.hierarchy_verification) ORDER BY c.site_code)
      FROM public.sites c WHERE c.parent_site_id = s.id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.om_site_hierarchy_set(
  p_site uuid, p_parent uuid, p_node_class text, p_customer uuid,
  p_verify boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.sites%ROWTYPE; cfg jsonb; before jsonb;
BEGIN
  cfg := public.om_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.om_actor_can_site(p_site, 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not change this site hierarchy.'));
  END IF;
  IF p_parent IS NOT NULL AND NOT public.om_actor_can_site(p_parent, 'view') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not see the parent site.'));
  END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce(p_verify, false)
     AND coalesce((cfg -> 'hierarchy' ->> 'require_customer_at_root')::boolean, true)
     AND p_parent IS NULL AND p_customer IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/customer_id', 'required',
        'A verified hierarchy root names its customer (external party of type customer).')));
  END IF;
  before := public.om_site_hierarchy_json(p_site);
  PERFORM set_config('app.om_hierarchy_door', '1', true);
  UPDATE public.sites
     SET parent_site_id = p_parent,
         node_class = coalesce(nullif(btrim(p_node_class), ''),
                               CASE WHEN p_parent IS NULL THEN 'root' ELSE 'site' END),
         customer_id = p_customer,
         hierarchy_verification = CASE WHEN coalesce(p_verify, false)
                                       THEN 'VERIFIED' ELSE 'LEGACY_UNVERIFIED' END,
         updated_at = now()
   WHERE id = p_site;
  PERFORM set_config('app.om_hierarchy_door', '', true);
  PERFORM public.log_audit_write('om_site_hierarchy_set', 'site', p_site::text,
                                 before, public.om_site_hierarchy_json(p_site), btrim(p_reason));
  RETURN public.om_site_hierarchy_json(p_site);
END $$;

CREATE OR REPLACE FUNCTION public.om_custody_state_json(p_site uuid, p_discipline text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.custody_transfers%ROWTYPE; s public.sites%ROWTYPE;
BEGIN
  IF NOT public.om_actor_can_site(p_site, 'view') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not see this site custody.'));
  END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  SELECT * INTO t FROM public.custody_current
   WHERE site_id = p_site AND discipline = coalesce(nullif(btrim(p_discipline), ''), 'all');
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'site_id', p_site, 'discipline', coalesce(nullif(btrim(p_discipline), ''), 'all'),
      'contract_owner_party_id', NULL, 'operational_custody_party_id', NULL,
      'custody_phase', 'DELIVERY', 'verification', 'LEGACY_UNVERIFIED',
      'effective_at', NULL, 'transfer_id', NULL, 'is_default', true);
  END IF;
  RETURN jsonb_build_object(
    'site_id', t.site_id, 'discipline', t.discipline,
    'contract_owner_party_id', t.contract_owner_party_id,
    'operational_custody_party_id', t.operational_custody_party_id,
    'prev_contract_owner_party_id', t.prev_contract_owner_party_id,
    'prev_operational_custody_party_id', t.prev_operational_custody_party_id,
    'custody_phase', t.custody_phase, 'verification', t.verification,
    'effective_at', t.effective_at, 'transfer_id', t.id, 'is_default', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_custody_transfer_record(
  p_site uuid, p_discipline text, p_contract_owner uuid, p_operational_custody uuid,
  p_phase text, p_verification text, p_effective_at timestamptz,
  p_evidence_ref text, p_supersedes uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; prev public.custody_transfers%ROWTYPE; t public.custody_transfers%ROWTYPE;
  disc text := coalesce(nullif(btrim(p_discipline), ''), 'all');
  phase text := coalesce(nullif(btrim(p_phase), ''), 'DELIVERY');
  verif text := coalesce(nullif(btrim(p_verification), ''), 'LEGACY_UNVERIFIED');
  eff timestamptz := coalesce(p_effective_at, now());
BEGIN
  cfg := public.om_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.om_actor_can_site(p_site, 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not record custody for this site.'));
  END IF;
  IF NOT (cfg -> 'custody' -> 'disciplines' @> to_jsonb(disc)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/discipline', 'invalid', 'Unknown custody discipline: ' || disc)));
  END IF;
  IF phase NOT IN ('DELIVERY', 'OM', 'HANDED_BACK') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/custody_phase', 'invalid', 'DELIVERY, OM or HANDED_BACK.')));
  END IF;
  IF verif NOT IN ('LEGACY_UNVERIFIED', 'VERIFIED', 'DISPUTED') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/verification', 'invalid', 'LEGACY_UNVERIFIED, VERIFIED or DISPUTED.')));
  END IF;
  IF p_contract_owner IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.external_parties p WHERE p.id = p_contract_owner AND p.is_active) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/contract_owner_party_id', 'invalid', 'An active external party.')));
  END IF;
  IF p_operational_custody IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.external_parties p WHERE p.id = p_operational_custody AND p.is_active) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/operational_custody_party_id', 'invalid', 'An active external party.')));
  END IF;
  IF phase = 'OM' AND p_operational_custody IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/operational_custody_party_id', 'required',
        'An OM custody transfer names the operational custody party.')));
  END IF;
  IF phase = 'OM' AND coalesce((cfg -> 'custody' ->> 'require_evidence')::boolean, true)
     AND nullif(btrim(coalesce(p_evidence_ref, '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/evidence_ref', 'required', 'Evidence is required for an OM custody transfer.')));
  END IF;
  IF eff > now() + interval '1 day' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/effective_at', 'invalid', 'A custody transfer cannot take effect in the future.')));
  END IF;
  IF NOT coalesce((cfg -> 'custody' ->> 'allow_backdating')::boolean, false)
     AND eff < now() - interval '1 day' AND p_supersedes IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/effective_at', 'invalid',
        'Backdating is off (om.custody.allow_backdating); a correction names supersedes_id.')));
  END IF;
  SELECT * INTO prev FROM public.custody_current WHERE site_id = p_site AND discipline = disc;
  INSERT INTO public.custody_transfers (
    site_id, discipline, contract_owner_party_id, operational_custody_party_id,
    prev_contract_owner_party_id, prev_operational_custody_party_id,
    contract_owner, operational_custody,
    custody_phase, verification, supersedes_id, evidence_ref, reason,
    effective_at, recorded_by)
  VALUES (
    p_site, disc, p_contract_owner, p_operational_custody,
    prev.contract_owner_party_id, prev.operational_custody_party_id,
    CASE WHEN phase = 'OM' THEN 'OM' ELSE 'DELIVERY' END,
    CASE WHEN phase = 'OM' THEN 'OM' ELSE 'DELIVERY' END,
    phase, verif, p_supersedes, nullif(btrim(coalesce(p_evidence_ref, '')), ''),
    btrim(p_reason), eff, public.app_actor())
  RETURNING * INTO t;
  IF disc = 'all' THEN
    UPDATE public.sites
       SET om_custody_phase = phase,
           hierarchy_verification = CASE WHEN verif = 'VERIFIED'
                                         THEN 'VERIFIED' ELSE hierarchy_verification END,
           updated_at = now()
     WHERE id = p_site;
  END IF;
  PERFORM public.log_audit_write('om_custody_transfer_record', 'site', p_site::text,
    CASE WHEN prev.id IS NULL THEN NULL ELSE to_jsonb(prev) END, to_jsonb(t), btrim(p_reason));
  RETURN public.om_custody_state_json(p_site, disc);
END $$;

CREATE OR REPLACE FUNCTION public.om_custody_history_json(p_site uuid, p_discipline text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.om_actor_can_site(p_site, 'view_audit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not see this custody history.'));
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.effective_at DESC, x.seq DESC)
    FROM (SELECT * FROM public.custody_transfers
          WHERE site_id = p_site
            AND (nullif(btrim(coalesce(p_discipline, '')), '') IS NULL
                 OR discipline = btrim(p_discipline))
          ORDER BY effective_at DESC, seq DESC LIMIT 200) x), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- function grants
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_cfg()', 'om_site_effective_customer(uuid)', 'om_profile_is_forbidden(uuid)',
    'om_actor_can_site(uuid,text)', 'om_require_enabled()',
    'om_custody_append_only()', 'om_site_hierarchy_guard()', 'om_site_root_cascade()',
    'om_customer_party_guard()', 'om_role_guard()', 'om_permission_grant_guard()',
    'om_assignment_guard()', 'om_group_member_guard()', 'om_break_glass_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'om_settings_json()', 'admin_save_om_settings(jsonb,text,integer)',
    'om_site_hierarchy_json(uuid)',
    'om_site_hierarchy_set(uuid,uuid,text,uuid,boolean,text)',
    'om_custody_state_json(uuid,text)',
    'om_custody_transfer_record(uuid,text,uuid,uuid,text,text,timestamptz,text,uuid,text)',
    'om_custody_history_json(uuid,text)'] LOOP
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

-- Data-reset decision (docs/ops/data-reset.md): custody_transfers is project
-- data, deleted with the sites part; patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''custody_transfers''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the site_weather row was not found';
    END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''custody_transfers'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''custody_transfers''' IN def) = 0 THEN
    IF position('''site_weather''' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_core: the site_weather anchor was not found';
    END IF;
    def := replace(def, '''site_weather'', ', '''site_weather'', ''custody_transfers'', ');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'om_site_hierarchy_custody_applied', 'setting', 'om.enabled',
        jsonb_build_object('migration', 999721, 'enabled', false,
          'legacy_state', 'LEGACY_UNVERIFIED', 'default_phase', 'DELIVERY'),
        'Migration 999721 (O&M PR 2/8): Site Hub hierarchy, append-only custody ledger, om.* settings, O&M role seeds and escalation guards; off by default.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_site_hierarchy_custody_applied');

-- =====================================================================
-- Folded O&M core (dual custody + Batch Handover + frozen dossiers)
-- into this single 999721 migration: handover_batches /
-- handover_batch_items / handover_dossiers are created once here,
-- custody_transfers is created once above (superset), and every
-- om_core_* / om_handover_batch_* door, the om.core setting, guards,
-- view and grants from the folded carrier are preserved below.
-- =====================================================================
-- 999721_om_site_hierarchy_custody: O&M core -- dual custody + Batch Handover.
-- Mirror: db/sql/999721_om_site_hierarchy_custody.sql (kept byte-identical).
-- Reservation: docs/reference/migration-reservations.md row 999721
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
-- + FORCE RLS; no SaaS metering, no trigger is dropped, no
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
-- O&M handover/custody UNION block (fold of #4468/999721 into #4466
-- 999721+999721 and #4470/999722 into #4481 999722+999722, 2026-12-26).
-- The same idempotent block runs at the top and tail of 999721, 999722,
-- 999722 and 999721: whichever carrier creates a shared table first,
-- the union columns/checks land before any index, view or door uses
-- them, and no carrier's rows, doors or vocabulary are lost. Tables:
-- custody_transfers (999721 ledger + 999722 finalize rows + 999721
-- dual axes), handover_batches / handover_dossiers (999722 + 999722 +
-- 999721), handover_batch_items (999722 + 999721). sites.project_id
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
    -- status vocabulary union (999722 OPEN.., 999722 draft.., 999721 SUBMITTED_TO_OM..)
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
    -- 999722 decided/closed reason gate would refuse 999722/999721 status moves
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
    -- code length union (999722 60, 999722 80)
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
      ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN IF NOT EXISTS frozen_by uuid,
      ADD COLUMN IF NOT EXISTS frozen_at timestamptz,
      ADD COLUMN IF NOT EXISTS dossier_hash text,
      ADD COLUMN IF NOT EXISTS signed_by text';
    EXECUTE 'ALTER TABLE public.handover_dossiers
      ALTER COLUMN batch_id DROP NOT NULL,
      ALTER COLUMN manifest DROP NOT NULL,
      ALTER COLUMN frozen_by DROP NOT NULL,
      ALTER COLUMN version DROP NOT NULL';
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS handover_dossiers_batch_item_key
               ON public.handover_dossiers (batch_item_id)';
    -- signed_by is text (999722 sign-off name) beside uuid (999721 actor)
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
        'O&M core (999721): the switch (off by default), default transfer trigger, DLP months and expiry alerts, FAC critical-snag gate, DLP fault routing, customer-site hierarchy. Changed only through admin_save_om_core.',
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
   'O&M core (999721): switch (off by default), transfer trigger, DLP months/alerts, FAC gate, fault routing, customer hierarchy.',
   'om core (999721): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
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
COMMENT ON TABLE public.handover_batches IS '999721: one Batch Handover (Send -> Review -> Confirm); definer doors only.';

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
COMMENT ON TABLE public.handover_batch_items IS '999721: one independently decided site/discipline (or spare part) inside a handover batch.';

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
COMMENT ON TABLE public.handover_dossiers IS '999721: frozen signed handover snapshot (links + hashes + version); immutable after signing.';

-- custody_transfers: created once above in this same 999721 migration (superset ledger); not created again here.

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
      RAISE EXCEPTION '999721: no application/owner role exists; refusing the isolation policy';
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
          'O&M core (999721): the switch (off by default), transfer trigger, DLP months/alerts, FAC gate, fault routing, customer hierarchy. Changed only through admin_save_om_core.',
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
        jsonb_build_object('migration', 999721, 'enabled', false),
        'Migration 999721: O&M core dual custody and Batch Handover; off by default.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_core_applied');


-- =====================================================================
-- O&M handover/custody UNION block (fold of #4468/999721 into #4466
-- 999721+999721 and #4470/999722 into #4481 999722+999722, 2026-12-26).
-- The same idempotent block runs at the top and tail of 999721, 999722,
-- 999722 and 999721: whichever carrier creates a shared table first,
-- the union columns/checks land before any index, view or door uses
-- them, and no carrier's rows, doors or vocabulary are lost. Tables:
-- custody_transfers (999721 ledger + 999722 finalize rows + 999721
-- dual axes), handover_batches / handover_dossiers (999722 + 999722 +
-- 999721), handover_batch_items (999722 + 999721). sites.project_id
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
    -- status vocabulary union (999722 OPEN.., 999722 draft.., 999721 SUBMITTED_TO_OM..)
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
    -- 999722 decided/closed reason gate would refuse 999722/999721 status moves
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
    -- code length union (999722 60, 999722 80)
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
      ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN IF NOT EXISTS frozen_by uuid,
      ADD COLUMN IF NOT EXISTS frozen_at timestamptz,
      ADD COLUMN IF NOT EXISTS dossier_hash text,
      ADD COLUMN IF NOT EXISTS signed_by text';
    EXECUTE 'ALTER TABLE public.handover_dossiers
      ALTER COLUMN batch_id DROP NOT NULL,
      ALTER COLUMN manifest DROP NOT NULL,
      ALTER COLUMN frozen_by DROP NOT NULL,
      ALTER COLUMN version DROP NOT NULL';
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS handover_dossiers_batch_item_key
               ON public.handover_dossiers (batch_item_id)';
    -- signed_by is text (999722 sign-off name) beside uuid (999721 actor)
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

-- CMDB / asset identity (items 16+34): extend the one asset_lifecycle
-- register, never a parallel CMDB table. Text refs stay for compatibility;
-- site/serial/parent become real FKs, unmatched legacy rows stay NULL and
-- are reported by asset_cmdb_unmatched(), never guessed. Blast Radius reads
-- parent_asset_id through the one graph engine in the API layer.
DO $$ BEGIN
  IF to_regclass('public.asset_lifecycle') IS NOT NULL THEN
    ALTER TABLE public.asset_lifecycle
      ADD COLUMN IF NOT EXISTS site_id uuid REFERENCES public.sites (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      ADD COLUMN IF NOT EXISTS warehouse_serial_id uuid REFERENCES public.warehouse_serials (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      ADD COLUMN IF NOT EXISTS parent_asset_id uuid REFERENCES public.asset_lifecycle (id) ON DELETE RESTRICT ON UPDATE CASCADE,
      ADD COLUMN IF NOT EXISTS asset_class text,
      ADD COLUMN IF NOT EXISTS criticality text;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_lifecycle_criticality_check'
                     AND conrelid = 'public.asset_lifecycle'::regclass) THEN
      ALTER TABLE public.asset_lifecycle ADD CONSTRAINT asset_lifecycle_criticality_check
        CHECK (criticality IS NULL OR criticality IN ('critical','high','medium','low'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_lifecycle_parent_not_self'
                     AND conrelid = 'public.asset_lifecycle'::regclass) THEN
      ALTER TABLE public.asset_lifecycle ADD CONSTRAINT asset_lifecycle_parent_not_self
        CHECK (parent_asset_id IS NULL OR parent_asset_id <> id);
    END IF;
    -- Backfill only exact identity matches: site_ref as site id text, and
    -- asset_ref as warehouse serial number. Anything else stays NULL.
    UPDATE public.asset_lifecycle a SET site_id = s.id
      FROM public.sites s
     WHERE a.site_id IS NULL AND a.site_ref = s.id::text;
    UPDATE public.asset_lifecycle a SET warehouse_serial_id = w.id
      FROM public.warehouse_serials w
     WHERE a.warehouse_serial_id IS NULL AND a.asset_ref = w.serial_no;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS asset_lifecycle_site_idx ON public.asset_lifecycle (site_id) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS asset_lifecycle_parent_idx ON public.asset_lifecycle (parent_asset_id) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS asset_lifecycle_serial_idx ON public.asset_lifecycle (warehouse_serial_id) WHERE removed_at IS NULL;

CREATE OR REPLACE FUNCTION public.asset_cmdb_parent_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur uuid := NEW.parent_asset_id; hops integer := 0;
BEGIN
  WHILE cur IS NOT NULL LOOP
    IF cur = NEW.id THEN
      RAISE EXCEPTION 'asset_parent_cycle' USING ERRCODE = 'check_violation';
    END IF;
    hops := hops + 1;
    IF hops > 100 THEN
      RAISE EXCEPTION 'asset_parent_too_deep' USING ERRCODE = 'check_violation';
    END IF;
    SELECT parent_asset_id INTO cur FROM public.asset_lifecycle WHERE id = cur;
  END LOOP;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'asset_cmdb_parent_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER asset_cmdb_parent_guard BEFORE INSERT OR UPDATE OF parent_asset_id
      ON public.asset_lifecycle FOR EACH ROW EXECUTE FUNCTION public.asset_cmdb_parent_guard();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.asset_cmdb_unmatched() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'site_unmatched', (SELECT count(*) FROM public.asset_lifecycle
                        WHERE removed_at IS NULL AND site_ref IS NOT NULL AND site_id IS NULL),
    'serial_unmatched', (SELECT count(*) FROM public.asset_lifecycle
                          WHERE removed_at IS NULL AND warehouse_serial_id IS NULL))
$$;
REVOKE ALL ON FUNCTION public.asset_cmdb_unmatched() FROM PUBLIC;

-- Fail-closed RLS: replace the nominal USING (true) read policy with the
-- existing scope door; definer doors keep working, app role stays revoked
-- in app_grants.sql, and no actor means no rows.
DO $$ BEGIN
  IF to_regclass('public.asset_lifecycle') IS NOT NULL THEN
    ALTER TABLE public.asset_lifecycle ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.asset_lifecycle FORCE ROW LEVEL SECURITY;
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                 AND tablename = 'asset_lifecycle' AND policyname = 'rls_select') THEN
      -- replace the nominal read policy in place (same name, scoped predicate)
      EXECUTE 'ALTER POLICY rls_select ON public.asset_lifecycle '
           || 'TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner '
           || 'USING (public.app_actor() IS NOT NULL '
           || 'AND public.site_esg_asset_scope_visible(coalesce(site_id::text, site_ref)))';
    ELSE
      CREATE POLICY rls_select ON public.asset_lifecycle FOR SELECT
        TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner
        USING (public.app_actor() IS NOT NULL
               AND public.site_esg_asset_scope_visible(coalesce(site_id::text, site_ref)));
    END IF;
  END IF;
END $$;

-- CMDB read door (items 16+34): the one asset_lifecycle register for one
-- site, behind om.enabled and the site view right; tree order and Blast
-- Radius are computed in the API layer by the one graph engine.
CREATE OR REPLACE FUNCTION public.asset_cmdb_json(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.om_require_enabled();
  IF NOT public.om_actor_can_site(p_site, 'view') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail', 'You may not view the CMDB for this site.'));
  END IF;
  RETURN jsonb_build_object(
    'site_id', p_site,
    'assets', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', a.id, 'code', a.code, 'asset_ref', a.asset_ref,
               'title_en', a.title_en, 'title_ar', a.title_ar,
               'parent_asset_id', a.parent_asset_id, 'site_id', a.site_id,
               'warehouse_serial_id', a.warehouse_serial_id,
               'asset_class', a.asset_class, 'criticality', a.criticality,
               'status', a.status, 'condition', a.condition)
             ORDER BY a.code)
        FROM public.asset_lifecycle a
       WHERE a.removed_at IS NULL AND a.site_id = p_site), '[]'::jsonb),
    'unmatched', public.asset_cmdb_unmatched());
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['asset_cmdb_parent_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['asset_cmdb_json(uuid)', 'asset_cmdb_unmatched()'] LOOP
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

-- Register the O&M hierarchy/custody screen in the nav catalogue so a saved
-- layout is never refused for this real screen (999721).
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('sites.om_custody', 'site_register', (SELECT COALESCE(MAX(ord), 0) + 1 FROM nav_item_catalogue WHERE default_group = 'site_register'), '999721')
ON CONFLICT (key) DO NOTHING;
