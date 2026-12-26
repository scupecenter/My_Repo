-- 999722_om_pac_dlp_fac_handover (O&M/ALM PR3 of 8, union survivor #4470:
-- single handover superset migration (batch/dossiers/om-core doors folded in; spare parts in 999730); ONE handover_batches /
-- handover_batch_items / handover_dossiers / custody_transfers table set): PAC/DLP/FAC batch handover with an
-- independent per-item decision, a frozen dossier, atomic custody transfer for accepted
-- items only, DLP expiry alerts and Operational Readiness / Go-No-Go / Hypercare.
-- Mirror: db/sql/999722_om_pac_dlp_fac_handover.sql (kept byte-identical).
--
-- WHAT THIS CHANGES
--   * Setting `om.handover` = {"version":0,"enabled":false,"dlp_alert_days":[60,30,7],
--     "hypercare_days":30,"require_go_no_go":true,"require_dossier":true}. OFF by default:
--     while enabled is false every handover door refuses (fail closed). Guarded key
--     (triggers created only when absent; this migration drops no trigger), declared in
--     the central settings registry, changed only through admin_save_om_handover
--     (System Admin, reason, step-up, If-Match, audited).
--   * handover_batches: one batch per site + discipline (scope CW or TE, never mixed, so
--     a CW partial handover and a TE partial handover stay independent), on the same
--     site row and the same project_id (project_id is read from the site and never
--     changed by this carrier). trigger_type is PAC, HOTO, FAC or LEGACY_HOTO_BACKFILL.
--     contract_owner and operational_custodian are separate holders: PAC starts the DLP
--     and moves operational custody DELIVERY -> OM, FAC ends contract custody, HOTO is
--     the explicit operational hand-over, and a LEGACY_HOTO_BACKFILL batch stays
--     LEGACY_UNVERIFIED until a signed dossier freezes it (then VERIFIED).
--   * handover_batch_items: every item is decided independently ACCEPT / ACCEPT_WITH_SNAGS /
--     REJECT with a mandatory reason (a CHECK refuses a decided item without one);
--     ACCEPT_WITH_SNAGS needs at least one snag reference. Rejecting 1 of 5 leaves the
--     other 4 accepted and the batch outcome PARTIAL_HANDOVER.
--   * handover_dossiers: frozen, versioned manifest of links + SHA-256 hashes; the
--     dossier hash is computed in the database over the canonical manifest. Append-only
--     (the definer holds SELECT/INSERT only), so a frozen version can never be edited;
--     a correction is a new version.
--   * custody_transfers: the append-only dual-custody ledger (site + discipline,
--     custody_kind OPERATIONAL or CONTRACT). The asset-custody core (PR2) is not on main
--     yet, so this is the compatible integration point, not a copy of PR2: finalize
--     writes one transfer per ACCEPTED item in the same transaction as the batch
--     decision (atomic; a rejected item gets no transfer and keeps its custody), keyed
--     by (item_id, custody_kind) so a repeat finalize creates nothing twice. When the
--     custody core lands it reads this ledger; nothing here claims that merge.
--   * handover_readiness: OPERATIONAL_READINESS checklist (score computed in the
--     database), GO_NO_GO decision (GO / CONDITIONAL_GO / NO_GO, mandatory reason) and
--     HYPERCARE window with exit criteria. Finalize refuses while require_go_no_go is
--     on and the decision is missing or NO_GO.
--   * Outbox through the one existing intake (automation_emit_event, source om_handover):
--     pac_issued, fac_issued, handover_completed, item_decided, dossier_frozen,
--     go_no_go_decided and dlp_expiring. DLP alerts at 60/30/7 days (setting
--     dlp_alert_days) run in the daily job (om_dlp_alerts_tick, job_registry code
--     om_dlp_alerts), deduped per batch + threshold in handover_dlp_alerts, with an
--     in-app notification to the readiness holders of the region.
--   * AI stays proposal-only: capability om_handover_review is registered with
--     can_execute=false (ai-governance); no AI door writes here.
--
-- GRANTS (complete and disclosed; nothing else is granted by this migration)
--   * pmis_definer: SELECT/INSERT/UPDATE on handover_batches, handover_batch_items,
--     handover_readiness; SELECT/INSERT only on handover_dossiers, custody_transfers,
--     handover_dlp_alerts (append-only); EXECUTE on every om_handover_* / handover_* /
--     admin_save_om_handover function below (owner pmis_definer).
--   * pmis_reset_owner: SELECT, DELETE on the six tables (project data).
--   * sham_app and pmis_app (when present): EXECUTE on the doors only, no table grant.
--     Every table is REVOKE ALL from PUBLIC/sham_app/pmis_app with ENABLE + FORCE row
--     level security and one definer-only policy (9178 pattern). No grant on settings,
--     projects or sites is added.
-- 999722 verified free on main ab8e521fad8e (no 999722 migration, mirror, reservation or
-- open PR/branch), in docs/reference/migration-reservations.md and in open-PR search
-- 2026-12-26. It sorts after 99972_approval_escalation_wiring and before
-- 99973_pmo_settings_digest_doors and the 9997 policy sweep / 9998 definer patch in
-- lexicographic order, so both sweeps stay final. Additive and safe to repeat.

SELECT set_config('app.region_ids', '*', true);

-- =====================================================================
-- O&M handover/custody UNION block (fold of #4468/999722 into #4466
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
      ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now()';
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


-- ---------------------------------------------------------------- setting
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.handover',
        '{"version": 0, "enabled": false, "dlp_alert_days": [60, 30, 7], "hypercare_days": 30, "require_go_no_go": true, "require_dossier": true}'::jsonb,
        'O&M PAC/DLP/FAC handover (999722): switch (off by default), DLP alert days, hypercare days, Go/No-Go and dossier gates. Changed only through admin_save_om_handover.',
        now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_handover' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_handover BEFORE INSERT ON public.settings FOR EACH ROW
      WHEN (NEW.key = 'om.handover') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_handover_update' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_handover_update BEFORE UPDATE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.handover' OR NEW.key = 'om.handover') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_handover_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_handover_delete BEFORE DELETE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.handover') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.handover', 'om', 'object',
   '{"version": 0, "enabled": false, "dlp_alert_days": [60, 30, 7], "hypercare_days": 30, "require_go_no_go": true, "require_dossier": true}'::jsonb,
   'admin_save_om_handover', '/om/handover',
   'O&M PAC/DLP/FAC handover (999722): switch (off by default), DLP alert days, hypercare days, Go/No-Go and dossier gates.',
   'om handover (999722): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","dlp_alert_days","hypercare_days","require_go_no_go","require_dossier"]}'::jsonb,
   '{"control":"json","section":"om/handover","label_en":"PAC/DLP/FAC handover","label_ar":"تسليم PAC/DLP/FAC","order":119}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/om/handover","en":"PAC/DLP/FAC handover","ar":"تسليم PAC/DLP/FAC"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- tables




-- Union carrier table (fold of 999722 + 999722 + 999722 into survivor #4470):
-- ONE handover_batches table; carrier names the door family that created the
-- row, trigger_kind/trigger_type are kept in sync by trigger below.
CREATE TABLE IF NOT EXISTS public.handover_batches (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  carrier               text NOT NULL DEFAULT 'om_handover'
                        CHECK (carrier IN ('om_handover', 'batch_handover', 'om_core')),
  code                  text UNIQUE CHECK (code IS NULL OR char_length(btrim(code)) BETWEEN 1 AND 80),
  title                 text CHECK (title IS NULL OR char_length(btrim(title)) BETWEEN 1 AND 300),
  trigger_kind          text CHECK (trigger_kind IS NULL OR trigger_kind IN ('PAC', 'HOTO', 'FAC', 'LEGACY')),
  trigger_type          text CHECK (trigger_type IS NULL OR trigger_type IN ('PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL')),
  project_id            uuid REFERENCES public.projects (id) ON DELETE SET NULL,
  site_id               uuid REFERENCES public.sites (id) ON DELETE RESTRICT,
  region_id             integer,
  scope                 text CHECK (scope IS NULL OR scope IN ('CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE', 'ALL')),
  contract_id           uuid REFERENCES public.pmo_contracts (id) ON DELETE SET NULL,
  status                text NOT NULL DEFAULT 'OPEN'
                        CHECK (status IN ('OPEN', 'DECIDED', 'CLOSED', 'CANCELLED',
                                          'draft', 'open', 'decided', 'closed', 'cancelled',
                                          'SUBMITTED_TO_OM', 'CONFIRMED')),
  outcome               text CHECK (outcome IS NULL OR outcome IN ('FULL_HANDOVER', 'PARTIAL_HANDOVER', 'NO_HANDOVER')),
  verification_status   text NOT NULL DEFAULT 'VERIFIED'
                        CHECK (verification_status IN ('VERIFIED', 'LEGACY_UNVERIFIED')),
  parent_batch_id       uuid REFERENCES public.handover_batches (id) ON DELETE RESTRICT,
  contract_owner        text CHECK (contract_owner IS NULL OR char_length(btrim(contract_owner)) BETWEEN 1 AND 200),
  operational_custodian text CHECK (operational_custodian IS NULL OR char_length(btrim(operational_custodian)) BETWEEN 1 AND 200),
  pac_date              date,
  dlp_start             date,
  dlp_end               date,
  dlp_months            integer CHECK (dlp_months IS NULL OR dlp_months BETWEEN 0 AND 120),
  fac_date              date,
  hoto_date             date,
  hypercare_days        integer CHECK (hypercare_days IS NULL OR hypercare_days BETWEEN 0 AND 365),
  decided_at            timestamptz,
  decided_by            uuid,
  decision_reason       text,
  om_signed_by          uuid,
  om_signed_at          timestamptz,
  submitted_by          uuid,
  submitted_at          timestamptz NOT NULL DEFAULT now(),
  confirmed_by          uuid,
  confirmed_at          timestamptz,
  version               integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (dlp_end IS NULL OR dlp_start IS NULL OR dlp_end >= dlp_start)
);
CREATE UNIQUE INDEX IF NOT EXISTS handover_batches_code_key ON public.handover_batches (project_id, lower(code)) WHERE code IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_batches_site_idx ON public.handover_batches (site_id, scope, status);
CREATE INDEX IF NOT EXISTS handover_batches_dlp_idx ON public.handover_batches (dlp_end) WHERE status = 'DECIDED' AND dlp_end IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_batches_project_idx ON public.handover_batches (project_id, status);
CREATE INDEX IF NOT EXISTS handover_batches_status_idx ON public.handover_batches (status, trigger_kind);
COMMENT ON TABLE public.handover_batches IS 'Union (999722+999722+999722, survivor #4470): one Batch Handover table for PAC/HOTO/FAC/LEGACY_HOTO_BACKFILL; carrier names the creating door family; same site row and project_id, never changed.';
CREATE OR REPLACE FUNCTION public.handover_batches_trigger_sync() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.trigger_kind IS NULL AND NEW.trigger_type IS NOT NULL THEN
    NEW.trigger_kind := CASE WHEN NEW.trigger_type = 'LEGACY_HOTO_BACKFILL' THEN 'LEGACY' ELSE NEW.trigger_type END;
  ELSIF NEW.trigger_type IS NULL AND NEW.trigger_kind IS NOT NULL THEN
    NEW.trigger_type := CASE WHEN NEW.trigger_kind = 'LEGACY' THEN 'LEGACY_HOTO_BACKFILL' ELSE NEW.trigger_kind END;
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'a_handover_batches_trigger_sync' AND NOT tgisinternal) THEN
    CREATE TRIGGER a_handover_batches_trigger_sync BEFORE INSERT OR UPDATE ON public.handover_batches
      FOR EACH ROW EXECUTE FUNCTION public.handover_batches_trigger_sync();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.handover_batch_items (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id                  uuid NOT NULL REFERENCES public.handover_batches (id) ON DELETE CASCADE,
  item_kind                 text NOT NULL DEFAULT 'site' CHECK (item_kind IN ('site', 'spare')),
  item_type                 text NOT NULL DEFAULT 'SITE' CHECK (item_type IN ('SITE', 'SPARE_PART')),
  entity_type               text CHECK (entity_type IS NULL OR entity_type IN ('SITE', 'ASSET', 'SYSTEM', 'DOCUMENT', 'SERIAL', 'OTHER', 'SPARE_PART')),
  entity_id                 text CHECK (entity_id IS NULL OR char_length(btrim(entity_id)) BETWEEN 1 AND 200),
  entity_ref                text CHECK (entity_ref IS NULL OR char_length(btrim(entity_ref)) BETWEEN 1 AND 200),
  name                      text CHECK (name IS NULL OR char_length(btrim(name)) BETWEEN 1 AND 300),
  scope                     text CHECK (scope IS NULL OR scope IN ('CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE', 'ALL')),
  discipline                text NOT NULL DEFAULT 'ALL'
                            CHECK (discipline IN ('CW', 'TE', 'ALL', 'POWER', 'FIBER', 'FULL_SITE')),
  operational_custody       text NOT NULL DEFAULT 'DELIVERY' CHECK (operational_custody IN ('DELIVERY', 'OM')),
  contract_custody          text NOT NULL DEFAULT 'DELIVERY' CHECK (contract_custody IN ('DELIVERY', 'OM')),
  verification_status       text NOT NULL DEFAULT 'VERIFIED' CHECK (verification_status IN ('VERIFIED', 'LEGACY_UNVERIFIED')),
  site_id                   uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  project_id                uuid,
  spare_item_id             uuid REFERENCES public.warehouse_items (id) ON DELETE SET NULL,
  spare_ref                 text CHECK (spare_ref IS NULL OR char_length(btrim(spare_ref)) BETWEEN 1 AND 200),
  quantity                  numeric(19, 3) CHECK (quantity IS NULL OR quantity > 0),
  contract_id               uuid REFERENCES public.pmo_contracts (id) ON DELETE SET NULL,
  open_critical_snags       integer NOT NULL DEFAULT 0 CHECK (open_critical_snags >= 0),
  snapshot                  jsonb NOT NULL DEFAULT '{}'::jsonb,
  decision                  text CHECK (decision IS NULL OR decision IN ('PENDING', 'ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT')),
  decision_reason           text CHECK (decision_reason IS NULL OR char_length(btrim(decision_reason)) BETWEEN 3 AND 2000),
  reject_reason             text,
  snag_refs                 jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(snag_refs) = 'array'),
  decided_by                uuid,
  decided_at                timestamptz,
  custody_status            text NOT NULL DEFAULT 'RETAINED' CHECK (custody_status IN ('RETAINED', 'TRANSFERRED')),
  om_signoff_name           text,
  om_signoff_date           date,
  readiness_score           integer CHECK (readiness_score IS NULL OR readiness_score BETWEEN 0 AND 100),
  go_no_go                  text CHECK (go_no_go IS NULL OR go_no_go IN ('GO', 'NO_GO', 'CONDITIONAL_GO')),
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
  CHECK (item_kind <> 'site' OR entity_type IS NOT NULL OR site_id IS NOT NULL),
  CHECK (item_kind <> 'spare' OR spare_item_id IS NOT NULL OR spare_ref IS NOT NULL OR entity_type IS NOT NULL),
  CHECK (decision IS NULL OR decision = 'PENDING' OR decided_at IS NOT NULL),
  CHECK (decision NOT IN ('ACCEPT_WITH_SNAGS', 'REJECT') OR decision_reason IS NOT NULL OR reject_reason IS NOT NULL),
  CHECK (decision <> 'ACCEPT_WITH_SNAGS' OR entity_type IS NULL OR jsonb_array_length(snag_refs) >= 1),
  CHECK (custody_status <> 'TRANSFERRED' OR decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')),
  CHECK (hypercare_end IS NULL OR hypercare_start IS NULL OR hypercare_end >= hypercare_start)
);
CREATE UNIQUE INDEX IF NOT EXISTS handover_batch_items_site_key
  ON public.handover_batch_items (batch_id, site_id, discipline)
  WHERE item_kind = 'site' AND site_id IS NOT NULL AND entity_type IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS handover_batch_items_spare_key
  ON public.handover_batch_items (batch_id, coalesce(spare_item_id::text, ''), coalesce(spare_ref, ''))
  WHERE item_kind = 'spare' AND entity_type IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS handover_items_entity_key
  ON public.handover_batch_items (batch_id, entity_type, entity_id) WHERE entity_type IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS handover_batch_items_one
  ON public.handover_batch_items (batch_id, site_id, discipline, item_type, coalesce(spare_ref, ''))
  WHERE entity_type IS NULL AND item_kind = 'site' AND site_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_batch_items_batch_idx ON public.handover_batch_items (batch_id, decision);
CREATE INDEX IF NOT EXISTS handover_batch_items_site_idx ON public.handover_batch_items (site_id) WHERE site_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_batch_items_contract_idx ON public.handover_batch_items (contract_id) WHERE contract_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_batch_items_spare_idx ON public.handover_batch_items (spare_item_id) WHERE spare_item_id IS NOT NULL;
COMMENT ON TABLE public.handover_batch_items IS 'Union (999722 handover_batch_items + 999722 + 999722, survivor #4470): one independently decided line per site/discipline, spare line or entity; ACCEPT/ACCEPT_WITH_SNAGS/REJECT with mandatory reason for the last two; rejected lines keep custody.';

CREATE TABLE IF NOT EXISTS public.handover_dossiers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id      uuid REFERENCES public.handover_batches (id) ON DELETE RESTRICT,
  batch_item_id uuid UNIQUE REFERENCES public.handover_batch_items (id) ON DELETE CASCADE,
  site_id       uuid REFERENCES public.sites (id) ON DELETE CASCADE,
  project_id    uuid,
  discipline    text CHECK (discipline IS NULL OR discipline IN ('CW', 'TE', 'ALL', 'POWER', 'FIBER', 'FULL_SITE')),
  trigger_type  text CHECK (trigger_type IS NULL OR trigger_type IN ('PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL')),
  version       integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  manifest      jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(manifest) = 'array'),
  links         jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(links) = 'array'),
  hashes        jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(hashes) = 'array'),
  snapshot      jsonb NOT NULL DEFAULT '{}'::jsonb,
  snapshot_hash text,
  dossier_hash  text CHECK (dossier_hash IS NULL OR dossier_hash ~ '^[0-9a-f]{64}$'),
  status        text NOT NULL DEFAULT 'FROZEN' CHECK (status IN ('FROZEN')),
  signed_by     text CHECK (signed_by IS NULL OR char_length(btrim(signed_by)) BETWEEN 1 AND 200),
  signed_at     timestamptz NOT NULL DEFAULT now(),
  frozen_by     uuid,
  frozen_at     timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS handover_dossiers_version_key ON public.handover_dossiers (batch_id, version) WHERE batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_dossiers_item_idx ON public.handover_dossiers (batch_item_id);
CREATE INDEX IF NOT EXISTS handover_dossiers_site_idx ON public.handover_dossiers (site_id, discipline, signed_at DESC);
COMMENT ON TABLE public.handover_dossiers IS 'Union (999722+999722+999722, survivor #4470): frozen versioned dossier (links + SHA-256 hashes + version + snapshot); append-only, a correction is a new version.';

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
  batch_id                      uuid REFERENCES public.handover_batches (id) ON DELETE SET NULL,
  item_id                       uuid REFERENCES public.handover_batch_items (id) ON DELETE SET NULL,
  batch_item_id                 uuid REFERENCES public.handover_batch_items (id) ON DELETE SET NULL,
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
COMMENT ON TABLE public.custody_transfers IS 'Union append-only dual-custody ledger (999721+999722+999722): keyed by (site_id, discipline CW/TE/POWER/FIBER/FULL_SITE); both axes contract_owner/operational_custody (party ids and DELIVERY/OM) per row; latest row per key is current state; accepted items only.';

-- Union columns when the 999721 custody core landed first (additive only).
ALTER TABLE public.custody_transfers
  ADD COLUMN IF NOT EXISTS project_id uuid,
  ADD COLUMN IF NOT EXISTS item_type text NOT NULL DEFAULT 'SITE',
  ADD COLUMN IF NOT EXISTS spare_ref text,
  ADD COLUMN IF NOT EXISTS contract_owner text,
  ADD COLUMN IF NOT EXISTS operational_custody text,
  ADD COLUMN IF NOT EXISTS custody_kind text,
  ADD COLUMN IF NOT EXISTS batch_id uuid,
  ADD COLUMN IF NOT EXISTS item_id uuid,
  ADD COLUMN IF NOT EXISTS batch_item_id uuid,
  ADD COLUMN IF NOT EXISTS contract_id uuid,
  ADD COLUMN IF NOT EXISTS entity_type text,
  ADD COLUMN IF NOT EXISTS entity_id text,
  ADD COLUMN IF NOT EXISTS entity_ref text,
  ADD COLUMN IF NOT EXISTS from_holder text,
  ADD COLUMN IF NOT EXISTS to_holder text,
  ADD COLUMN IF NOT EXISTS from_kind text,
  ADD COLUMN IF NOT EXISTS to_kind text,
  ADD COLUMN IF NOT EXISTS trigger_type text,
  ADD COLUMN IF NOT EXISTS decision text,
  ADD COLUMN IF NOT EXISTS dlp_start_date date,
  ADD COLUMN IF NOT EXISTS dlp_end_date date,
  ADD COLUMN IF NOT EXISTS dlp_status text,
  ADD COLUMN IF NOT EXISTS decided_by uuid,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS transferred_by uuid,
  ADD COLUMN IF NOT EXISTS transferred_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS idempotency_key text;
CREATE UNIQUE INDEX IF NOT EXISTS custody_transfers_idempotency_key ON public.custody_transfers (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS custody_transfers_item_kind_key ON public.custody_transfers (item_id, custody_kind);

CREATE TABLE IF NOT EXISTS public.handover_readiness (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id         uuid NOT NULL REFERENCES public.handover_batches (id) ON DELETE RESTRICT,
  kind             text NOT NULL CHECK (kind IN ('OPERATIONAL_READINESS', 'GO_NO_GO', 'HYPERCARE')),
  status           text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'READY', 'NOT_READY', 'ACTIVE', 'EXITED')),
  checklist        jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(checklist) = 'array'),
  score_pct        numeric(5, 2) CHECK (score_pct IS NULL OR score_pct BETWEEN 0 AND 100),
  decision         text CHECK (decision IN ('GO', 'CONDITIONAL_GO', 'NO_GO')),
  decision_reason  text,
  hypercare_start  date,
  hypercare_end    date,
  exit_criteria    text,
  decided_by       uuid,
  decided_at       timestamptz,
  version          integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'GO_NO_GO' OR decision IS NULL OR (char_length(btrim(coalesce(decision_reason, ''))) >= 3 AND decided_by IS NOT NULL)),
  CHECK (hypercare_end IS NULL OR hypercare_start IS NULL OR hypercare_end >= hypercare_start)
);
CREATE UNIQUE INDEX IF NOT EXISTS handover_readiness_kind_key ON public.handover_readiness (batch_id, kind);
COMMENT ON TABLE public.handover_readiness IS '999722: Operational Readiness checklist, Go/No-Go decision and Hypercare window per handover batch.';

CREATE TABLE IF NOT EXISTS public.handover_dlp_alerts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id     uuid NOT NULL REFERENCES public.handover_batches (id) ON DELETE RESTRICT,
  threshold_days integer NOT NULL CHECK (threshold_days > 0),
  dlp_end      date NOT NULL,
  days_left    integer NOT NULL,
  alerted_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS handover_dlp_alerts_key ON public.handover_dlp_alerts (batch_id, threshold_days, dlp_end);
COMMENT ON TABLE public.handover_dlp_alerts IS '999722: one DLP expiry alert per batch + threshold (60/30/7) + dlp_end; append-only dedupe ledger.';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['handover_batches', 'handover_batch_items', 'handover_dossiers',
                           'custody_transfers', 'handover_readiness', 'handover_dlp_alerts'] LOOP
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
GRANT SELECT, INSERT, UPDATE ON public.handover_batches, public.handover_batch_items, public.handover_readiness TO pmis_definer;
GRANT SELECT, INSERT ON public.handover_dossiers, public.custody_transfers, public.handover_dlp_alerts TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, DELETE ON public.handover_batches, public.handover_batch_items, public.handover_dossiers, public.custody_transfers, public.handover_readiness, public.handover_dlp_alerts TO pmis_reset_owner';
  END IF;
END $$;

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION public.om_handover_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.handover';
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'dlp_alert_days', coalesce(v -> 'dlp_alert_days', '[60,30,7]'::jsonb),
    'hypercare_days', coalesce((v ->> 'hypercare_days')::int, 30),
    'require_go_no_go', coalesce((v ->> 'require_go_no_go')::boolean, true),
    'require_dossier', coalesce((v ->> 'require_dossier')::boolean, true),
    'version', coalesce((v ->> 'version')::int, 0));
END $$;

CREATE OR REPLACE FUNCTION public.om_handover_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_handover_cfg();
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'PAC/DLP/FAC handover is switched off in Settings.'));
  END IF;
  RETURN cfg;
END $$;

CREATE OR REPLACE FUNCTION public.om_handover_actor_can(p_batch public.handover_batches, p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); regs integer[];
BEGIN
  IF a IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.project_members pm WHERE pm.project_id = p_batch.project_id AND pm.user_id = a) THEN
    RETURN false;
  END IF;
  regs := public.wf_actor_regions('readiness', p_action::"PermissionAction");
  IF regs IS NOT NULL THEN
    IF p_batch.region_id IS NOT NULL AND NOT (p_batch.region_id = ANY (regs)) THEN RETURN false; END IF;
    IF p_batch.region_id IS NULL AND cardinality(regs) = 0 THEN RETURN false; END IF;
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.om_handover_emit(p_event text, p_batch public.handover_batches, p_extra jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  subj jsonb := jsonb_build_object(
    'event_name', 'om.' || p_event, 'record_id', p_batch.id::text, 'batch_id', p_batch.id::text,
    'project_id', p_batch.project_id, 'site_id', p_batch.site_id, 'scope', p_batch.scope,
    'trigger_type', p_batch.trigger_type, 'status', p_batch.status, 'outcome', p_batch.outcome,
    'pac_date', p_batch.pac_date, 'dlp_end', p_batch.dlp_end, 'fac_date', p_batch.fac_date)
    || coalesce(p_extra, '{}'::jsonb);
  dedupe text := 'om_handover:' || p_event || ':' || p_batch.id::text || ':'
                 || coalesce(p_extra ->> 'occurrence_key', md5(subj::text));
  prior text := coalesce(current_setting('app.automation_emit', true), '');
BEGIN
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN RETURN; END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN RETURN; END IF;
  BEGIN
    PERFORM public.automation_emit_event('om_handover', p_event, subj, dedupe);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.automation_event_outbox (source, event, subject, subject_key, dedupe_key, status, attempts, last_error, available_at)
    VALUES ('om_handover', p_event, subj, public.automation_event_subject_key(subj, dedupe), dedupe, 'pending', 0, left(SQLERRM, 500), now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END;
  PERFORM set_config('app.automation_emit', prior, true);
END $$;

CREATE OR REPLACE FUNCTION public.om_handover_batch_json(p_batch public.handover_batches) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'id', p_batch.id, 'project_id', p_batch.project_id, 'site_id', p_batch.site_id,
    'region_id', p_batch.region_id, 'code', p_batch.code, 'title', p_batch.title,
    'trigger_type', p_batch.trigger_type, 'scope', p_batch.scope, 'status', p_batch.status,
    'outcome', p_batch.outcome, 'verification_status', p_batch.verification_status,
    'parent_batch_id', p_batch.parent_batch_id, 'contract_owner', p_batch.contract_owner,
    'operational_custodian', p_batch.operational_custodian,
    'pac_date', p_batch.pac_date, 'dlp_start', p_batch.dlp_start, 'dlp_end', p_batch.dlp_end,
    'dlp_months', p_batch.dlp_months, 'fac_date', p_batch.fac_date, 'hoto_date', p_batch.hoto_date,
    'decided_at', p_batch.decided_at, 'decided_by', p_batch.decided_by,
    'decision_reason', p_batch.decision_reason, 'version', p_batch.version,
    'created_by', p_batch.created_by, 'created_at', p_batch.created_at, 'updated_at', p_batch.updated_at,
    'counts', (SELECT jsonb_build_object(
        'total', count(*), 'pending', count(*) FILTER (WHERE i.decision = 'PENDING'),
        'accept', count(*) FILTER (WHERE i.decision = 'ACCEPT'),
        'accept_with_snags', count(*) FILTER (WHERE i.decision = 'ACCEPT_WITH_SNAGS'),
        'reject', count(*) FILTER (WHERE i.decision = 'REJECT'),
        'transferred', count(*) FILTER (WHERE i.custody_status = 'TRANSFERRED'))
      FROM public.handover_batch_items i WHERE i.batch_id = p_batch.id))
$$;

-- ---------------------------------------------------------------- settings doors
CREATE OR REPLACE FUNCTION public.om_handover_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'om.handover';
  RETURN public.om_handover_cfg() || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_om_handover(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; d jsonb; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'om handover: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'om.handover' FOR UPDATE;
  cur := public.om_handover_cfg();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'dlp_alert_days', 'hypercare_days', 'require_go_no_go', 'require_dossier') THEN
      errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'require_go_no_go') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/require_go_no_go', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'require_dossier') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/require_dossier', 'required', 'true or false.'); END IF;
  IF coalesce((p_config ->> 'hypercare_days')::int, -1) NOT BETWEEN 0 AND 365 THEN
    errs := errs || public.reg_err_item('/hypercare_days', 'invalid', '0 to 365 days.');
  END IF;
  IF jsonb_typeof(p_config -> 'dlp_alert_days') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_config -> 'dlp_alert_days') NOT BETWEEN 1 AND 10 THEN
    errs := errs || public.reg_err_item('/dlp_alert_days', 'invalid', 'A list of alert days, e.g. [60,30,7].');
  ELSE
    FOR d IN SELECT * FROM jsonb_array_elements(p_config -> 'dlp_alert_days') LOOP
      IF jsonb_typeof(d) <> 'number' OR (d #>> '{}')::int NOT BETWEEN 1 AND 365 THEN
        errs := errs || public.reg_err_item('/dlp_alert_days', 'invalid', 'Each alert day is 1 to 365.');
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('om.handover', jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled',
          'dlp_alert_days', p_config -> 'dlp_alert_days', 'hypercare_days', p_config -> 'hypercare_days',
          'require_go_no_go', p_config -> 'require_go_no_go', 'require_dossier', p_config -> 'require_dossier'),
          'O&M PAC/DLP/FAC handover (999722): switch (off by default), DLP alert days, hypercare days, Go/No-Go and dossier gates. Changed only through admin_save_om_handover.',
          public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.om_handover_json();
  PERFORM public.log_audit_write('om_handover_settings_update', 'setting', 'om.handover', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- ---------------------------------------------------------------- batch doors
CREATE OR REPLACE FUNCTION public.handover_batch_create_om(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  site public.sites%ROWTYPE; b public.handover_batches%ROWTYPE; parent public.handover_batches%ROWTYPE;
  trig text := p_payload ->> 'trigger_type'; scp text := p_payload ->> 'scope';
BEGIN
  PERFORM public.om_handover_require_enabled();
  IF trig NOT IN ('PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/trigger_type', 'invalid', 'PAC, HOTO, FAC or LEGACY_HOTO_BACKFILL.')));
  END IF;
  IF scp NOT IN ('CW', 'TE') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'CW or TE; a batch is one discipline only.')));
  END IF;
  SELECT * INTO site FROM public.sites WHERE id = nullif(p_payload ->> 'site_id', '')::uuid;
  IF NOT FOUND OR site.project_id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF nullif(p_payload ->> 'project_id', '') IS NOT NULL
     AND (p_payload ->> 'project_id')::uuid IS DISTINCT FROM site.project_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/project_id', 'invalid', 'project_id is the site project and cannot be changed.')));
  END IF;
  IF nullif(p_payload ->> 'parent_batch_id', '') IS NOT NULL THEN
    SELECT * INTO parent FROM public.handover_batches WHERE id = (p_payload ->> 'parent_batch_id')::uuid;
    IF NOT FOUND OR parent.site_id <> site.id OR parent.scope <> scp THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  IF trig = 'FAC' AND parent.id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/parent_batch_id', 'required', 'FAC closes the PAC batch of the same site and discipline.')));
  END IF;
  INSERT INTO public.handover_batches
    (carrier, project_id, site_id, region_id, code, title, trigger_type, scope, verification_status,
     parent_batch_id, contract_owner, operational_custodian, dlp_months, created_by)
  VALUES ('om_handover', site.project_id, site.id, site.region_id,
          btrim(p_payload ->> 'code'), btrim(p_payload ->> 'title'), trig, scp,
          CASE WHEN trig = 'LEGACY_HOTO_BACKFILL' THEN 'LEGACY_UNVERIFIED' ELSE 'VERIFIED' END,
          parent.id, btrim(p_payload ->> 'contract_owner'), btrim(p_payload ->> 'operational_custodian'),
          coalesce((p_payload ->> 'dlp_months')::int, 12), public.app_actor())
  RETURNING * INTO b;
  IF NOT public.om_handover_actor_can(b, 'create') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not create a handover batch for this project.'));
  END IF;
  PERFORM public.log_audit_write('om_handover_batch_created', 'handover_batch', b.id::text, NULL,
    public.om_handover_batch_json(b) - 'counts', NULL);
  PERFORM public.om_handover_emit('batch_created', b);
  RETURN public.om_handover_batch_json(b);
END $$;

CREATE OR REPLACE FUNCTION public.handover_batch_list(p_project uuid DEFAULT NULL, p_site uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out jsonb;
BEGIN
  PERFORM public.om_handover_require_enabled();
  SELECT coalesce(jsonb_agg(public.om_handover_batch_json(b) ORDER BY b.created_at DESC), '[]'::jsonb) INTO out
    FROM (SELECT * FROM public.handover_batches
           WHERE (p_project IS NULL OR project_id = p_project)
             AND (p_site IS NULL OR site_id = p_site)
           ORDER BY created_at DESC LIMIT 200) b
   WHERE public.om_handover_actor_can(b, 'view');
  RETURN jsonb_build_object('items', out);
END $$;

CREATE OR REPLACE FUNCTION public.handover_batch_get_om(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.handover_batches%ROWTYPE;
BEGIN
  PERFORM public.om_handover_require_enabled();
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_handover_actor_can(b, 'view') THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.om_handover_batch_json(b) || jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.created_at) FROM public.handover_batch_items i WHERE i.batch_id = b.id), '[]'::jsonb),
    'dossiers', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.version DESC) FROM public.handover_dossiers d WHERE d.batch_id = b.id), '[]'::jsonb),
    'readiness', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.kind) FROM public.handover_readiness r WHERE r.batch_id = b.id), '[]'::jsonb),
    'custody_transfers', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.transferred_at) FROM public.custody_transfers c WHERE c.batch_id = b.id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.handover_items_add(p_batch uuid, p_items jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.handover_batches%ROWTYPE; item jsonb; n int := 0;
BEGIN
  PERFORM public.om_handover_require_enabled();
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_handover_actor_can(b, 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not edit this handover batch.'));
  END IF;
  IF b.status <> 'OPEN' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Items are added only while the batch is OPEN.'));
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/items', 'invalid', '1 to 500 items.')));
  END IF;
  FOR item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    IF coalesce(item ->> 'scope', b.scope) <> b.scope THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/items/scope', 'invalid', 'Item scope ' || coalesce(item ->> 'scope', '?') || ' does not match batch discipline ' || b.scope || '.')));
    END IF;
    INSERT INTO public.handover_batch_items (batch_id, item_kind, item_type, entity_type, entity_id, entity_ref, name, scope, discipline, site_id, project_id, decision, created_by)
    VALUES (b.id, 'site', 'SITE', item ->> 'entity_type', btrim(item ->> 'entity_id'), btrim(item ->> 'entity_ref'),
            btrim(item ->> 'name'), b.scope, b.scope, b.site_id, b.project_id, 'PENDING', public.app_actor())
    ON CONFLICT (batch_id, entity_type, entity_id) DO NOTHING;
    n := n + 1;
  END LOOP;
  UPDATE public.handover_batches SET version = version + 1, updated_at = now() WHERE id = b.id RETURNING * INTO b;
  PERFORM public.log_audit_write('om_handover_items_added', 'handover_batch', b.id::text, NULL,
    jsonb_build_object('added', n), NULL);
  RETURN public.handover_batch_get_om(b.id);
END $$;

CREATE OR REPLACE FUNCTION public.handover_item_decide_om(p_item uuid, p_decision text, p_reason text, p_snag_refs jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE i public.handover_batch_items%ROWTYPE; b public.handover_batches%ROWTYPE;
BEGIN
  PERFORM public.om_handover_require_enabled();
  IF p_decision NOT IN ('ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/decision', 'invalid', 'ACCEPT, ACCEPT_WITH_SNAGS or REJECT.')));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_decision = 'ACCEPT_WITH_SNAGS'
     AND (p_snag_refs IS NULL OR jsonb_typeof(p_snag_refs) <> 'array' OR jsonb_array_length(p_snag_refs) < 1) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/snag_refs', 'required', 'ACCEPT_WITH_SNAGS needs at least one snag reference.')));
  END IF;
  SELECT * INTO i FROM public.handover_batch_items WHERE id = p_item FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO b FROM public.handover_batches WHERE id = i.batch_id FOR UPDATE;
  IF NOT public.om_handover_actor_can(b, 'approve') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not decide handover items for this project.'));
  END IF;
  IF b.status <> 'OPEN' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Items are decided only while the batch is OPEN.'));
  END IF;
  UPDATE public.handover_batch_items
     SET decision = p_decision, decision_reason = btrim(p_reason),
         snag_refs = CASE WHEN p_decision = 'ACCEPT_WITH_SNAGS' THEN p_snag_refs ELSE '[]'::jsonb END,
         decided_by = public.app_actor(), decided_at = now(), updated_at = now()
   WHERE id = i.id RETURNING * INTO i;
  PERFORM public.log_audit_write('om_handover_item_decided', 'handover_item', i.id::text, NULL,
    jsonb_build_object('batch_id', b.id, 'decision', i.decision, 'scope', i.scope), btrim(p_reason));
  PERFORM public.om_handover_emit('item_decided', b,
    jsonb_build_object('item_id', i.id::text, 'decision', i.decision,
                       'occurrence_key', i.id::text || ':' || i.decision || ':' || md5(btrim(p_reason))));
  RETURN to_jsonb(i);
END $$;

CREATE OR REPLACE FUNCTION public.handover_dossier_freeze(p_batch uuid, p_manifest jsonb, p_signed_by text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.handover_batches%ROWTYPE; d public.handover_dossiers%ROWTYPE; entry jsonb; canon jsonb;
BEGIN
  PERFORM public.om_handover_require_enabled();
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_handover_actor_can(b, 'edit') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not freeze a dossier for this batch.'));
  END IF;
  IF p_manifest IS NULL OR jsonb_typeof(p_manifest) <> 'array' OR jsonb_array_length(p_manifest) NOT BETWEEN 1 AND 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/manifest', 'invalid', '1 to 500 frozen links.')));
  END IF;
  FOR entry IN SELECT * FROM jsonb_array_elements(p_manifest) LOOP
    IF char_length(btrim(coalesce(entry ->> 'label', ''))) < 1
       OR char_length(btrim(coalesce(entry ->> 'url', ''))) < 1
       OR coalesce(entry ->> 'sha256', '') !~ '^[0-9a-f]{64}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/manifest', 'invalid', 'Every frozen link needs a label, a url and a lowercase SHA-256 hash.')));
    END IF;
  END LOOP;
  SELECT jsonb_agg(jsonb_build_object('label', btrim(e ->> 'label'), 'url', btrim(e ->> 'url'),
                                      'sha256', e ->> 'sha256') ORDER BY btrim(e ->> 'url'), btrim(e ->> 'label'))
    INTO canon FROM jsonb_array_elements(p_manifest) e;
  INSERT INTO public.handover_dossiers (batch_id, version, manifest, links, hashes, dossier_hash, signed_by, frozen_by)
  VALUES (b.id,
          coalesce((SELECT max(version) FROM public.handover_dossiers WHERE batch_id = b.id), 0) + 1,
          canon,
          (SELECT coalesce(jsonb_agg(jsonb_build_object('label', e ->> 'label', 'url', e ->> 'url')), '[]'::jsonb) FROM jsonb_array_elements(canon) e),
          (SELECT coalesce(jsonb_agg(jsonb_build_object('ref', e ->> 'url', 'sha256', e ->> 'sha256')), '[]'::jsonb) FROM jsonb_array_elements(canon) e),
          encode(sha256(convert_to(canon::text, 'UTF8')), 'hex'),
          nullif(btrim(coalesce(p_signed_by, '')), ''), public.app_actor())
  RETURNING * INTO d;
  IF b.trigger_type = 'LEGACY_HOTO_BACKFILL' AND d.signed_by IS NOT NULL THEN
    UPDATE public.handover_batches SET verification_status = 'VERIFIED', updated_at = now()
     WHERE id = b.id RETURNING * INTO b;
  END IF;
  PERFORM public.log_audit_write('om_handover_dossier_frozen', 'handover_batch', b.id::text, NULL,
    jsonb_build_object('version', d.version, 'dossier_hash', d.dossier_hash, 'signed', d.signed_by IS NOT NULL), NULL);
  PERFORM public.om_handover_emit('dossier_frozen', b,
    jsonb_build_object('dossier_version', d.version, 'dossier_hash', d.dossier_hash,
                       'occurrence_key', 'v' || d.version::text));
  RETURN to_jsonb(d);
END $$;

CREATE OR REPLACE FUNCTION public.handover_readiness_save(p_batch uuid, p_kind text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  b public.handover_batches%ROWTYPE; r public.handover_readiness%ROWTYPE;
  entry jsonb; total int := 0; passed int := 0; score numeric; st text; cfg jsonb;
BEGIN
  cfg := public.om_handover_require_enabled();
  IF p_kind NOT IN ('OPERATIONAL_READINESS', 'GO_NO_GO', 'HYPERCARE') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/kind', 'invalid', 'OPERATIONAL_READINESS, GO_NO_GO or HYPERCARE.')));
  END IF;
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_handover_actor_can(b, CASE WHEN p_kind = 'GO_NO_GO' THEN 'approve' ELSE 'edit' END) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not save readiness for this batch.'));
  END IF;
  IF p_kind = 'OPERATIONAL_READINESS' THEN
    IF jsonb_typeof(p_payload -> 'checklist') IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_payload -> 'checklist') < 1 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/checklist', 'required', 'At least one readiness check.')));
    END IF;
    FOR entry IN SELECT * FROM jsonb_array_elements(p_payload -> 'checklist') LOOP
      IF coalesce(entry ->> 'state', '') NOT IN ('PASS', 'FAIL', 'NA')
         OR char_length(btrim(coalesce(entry ->> 'key', ''))) < 1 THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
          public.reg_err_item('/checklist', 'invalid', 'Every check needs a key and state PASS, FAIL or NA.')));
      END IF;
      IF entry ->> 'state' <> 'NA' THEN
        total := total + 1;
        IF entry ->> 'state' = 'PASS' THEN passed := passed + 1; END IF;
      END IF;
    END LOOP;
    score := CASE WHEN total = 0 THEN 100 ELSE round(100.0 * passed / total, 2) END;
    st := CASE WHEN passed = total THEN 'READY' ELSE 'NOT_READY' END;
  ELSIF p_kind = 'GO_NO_GO' THEN
    IF coalesce(p_payload ->> 'decision', '') NOT IN ('GO', 'CONDITIONAL_GO', 'NO_GO') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/decision', 'invalid', 'GO, CONDITIONAL_GO or NO_GO.')));
    END IF;
    PERFORM public.calc_require_reason(p_payload ->> 'reason');
    st := CASE WHEN p_payload ->> 'decision' = 'NO_GO' THEN 'NOT_READY' ELSE 'READY' END;
  ELSE
    st := coalesce(nullif(p_payload ->> 'status', ''), 'ACTIVE');
    IF st NOT IN ('DRAFT', 'ACTIVE', 'EXITED') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/status', 'invalid', 'DRAFT, ACTIVE or EXITED.')));
    END IF;
    IF st = 'EXITED' AND char_length(btrim(coalesce(p_payload ->> 'exit_criteria', ''))) < 3 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/exit_criteria', 'required', 'Hypercare exit needs its exit criteria.')));
    END IF;
  END IF;
  INSERT INTO public.handover_readiness
    (batch_id, kind, status, checklist, score_pct, decision, decision_reason,
     hypercare_start, hypercare_end, exit_criteria, decided_by, decided_at, updated_by)
  VALUES (b.id, p_kind, st, coalesce(p_payload -> 'checklist', '[]'::jsonb), score,
          CASE WHEN p_kind = 'GO_NO_GO' THEN p_payload ->> 'decision' END,
          CASE WHEN p_kind = 'GO_NO_GO' THEN btrim(p_payload ->> 'reason') END,
          nullif(p_payload ->> 'hypercare_start', '')::date,
          CASE WHEN p_kind = 'HYPERCARE' THEN coalesce(nullif(p_payload ->> 'hypercare_end', '')::date,
               coalesce(nullif(p_payload ->> 'hypercare_start', '')::date, public.cal_today())
               + (cfg ->> 'hypercare_days')::int) END,
          nullif(btrim(coalesce(p_payload ->> 'exit_criteria', '')), ''),
          CASE WHEN p_kind = 'GO_NO_GO' THEN public.app_actor() END,
          CASE WHEN p_kind = 'GO_NO_GO' THEN now() END,
          public.app_actor())
  ON CONFLICT (batch_id, kind) DO UPDATE SET
    status = EXCLUDED.status, checklist = EXCLUDED.checklist, score_pct = EXCLUDED.score_pct,
    decision = EXCLUDED.decision, decision_reason = EXCLUDED.decision_reason,
    hypercare_start = EXCLUDED.hypercare_start, hypercare_end = EXCLUDED.hypercare_end,
    exit_criteria = EXCLUDED.exit_criteria, decided_by = EXCLUDED.decided_by,
    decided_at = EXCLUDED.decided_at, version = public.handover_readiness.version + 1,
    updated_by = EXCLUDED.updated_by, updated_at = now()
  RETURNING * INTO r;
  PERFORM public.log_audit_write('om_handover_readiness_saved', 'handover_batch', b.id::text, NULL,
    jsonb_build_object('kind', p_kind, 'status', r.status, 'score_pct', r.score_pct, 'decision', r.decision),
    CASE WHEN p_kind = 'GO_NO_GO' THEN btrim(p_payload ->> 'reason') END);
  IF p_kind = 'GO_NO_GO' THEN
    PERFORM public.om_handover_emit('go_no_go_decided', b,
      jsonb_build_object('decision', r.decision, 'occurrence_key', r.decision || ':' || r.version::text));
  END IF;
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.handover_batch_finalize(p_batch uuid, p_reason text, p_effective_date date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  b public.handover_batches%ROWTYPE; cfg jsonb; eff date := coalesce(p_effective_date, public.cal_today());
  total int; pending int; accepted int; rejected int; moved int := 0; go text;
BEGIN
  cfg := public.om_handover_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_handover_actor_can(b, 'approve') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not finalize this handover batch.'));
  END IF;
  IF b.status <> 'OPEN' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an OPEN batch finalizes; a repeat creates nothing.'));
  END IF;
  SELECT count(*), count(*) FILTER (WHERE decision = 'PENDING'),
         count(*) FILTER (WHERE decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')),
         count(*) FILTER (WHERE decision = 'REJECT')
    INTO total, pending, accepted, rejected
    FROM public.handover_batch_items WHERE batch_id = b.id;
  IF total = 0 OR pending > 0 THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
      'Every item needs an independent decision before finalize (' || pending || ' pending of ' || total || ').'));
  END IF;
  IF (cfg ->> 'require_dossier')::boolean
     AND NOT EXISTS (SELECT 1 FROM public.handover_dossiers d WHERE d.batch_id = b.id) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Freeze the dossier before finalize.'));
  END IF;
  IF b.trigger_type = 'LEGACY_HOTO_BACKFILL' AND b.verification_status <> 'VERIFIED' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
      'Legacy backfill stays LEGACY_UNVERIFIED until a signed dossier freezes it.'));
  END IF;
  IF (cfg ->> 'require_go_no_go')::boolean AND b.trigger_type IN ('PAC', 'HOTO') THEN
    SELECT decision INTO go FROM public.handover_readiness
     WHERE batch_id = b.id AND kind = 'GO_NO_GO';
    IF go IS NULL OR go = 'NO_GO' THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
        'Go/No-Go must be GO or CONDITIONAL_GO before PAC/HOTO finalize.'));
    END IF;
  END IF;
  IF b.trigger_type = 'FAC' THEN
    IF NOT EXISTS (SELECT 1 FROM public.handover_batches p
                    WHERE p.id = b.parent_batch_id AND p.trigger_type = 'PAC'
                      AND p.status IN ('DECIDED', 'CLOSED')) THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
        'FAC needs its decided PAC parent batch.'));
    END IF;
    IF EXISTS (SELECT 1 FROM public.handover_batches p
                WHERE p.id = b.parent_batch_id AND p.dlp_end IS NOT NULL AND eff < p.dlp_end) THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
        'FAC cannot predate the DLP end of its PAC batch.'));
    END IF;
  END IF;
  INSERT INTO public.custody_transfers
    (batch_id, item_id, batch_item_id, project_id, site_id, discipline, custody_kind, entity_type, entity_id,
     entity_ref, from_holder, to_holder, from_kind, to_kind, trigger_type, decision, transferred_by,
     contract_owner, operational_custody, custody_phase, verification, reason, idempotency_key, decided_by)
  SELECT b.id, i.id, i.id, b.project_id, b.site_id, b.scope,
         CASE WHEN b.trigger_type = 'FAC' THEN 'CONTRACT' ELSE 'OPERATIONAL' END,
         i.entity_type, i.entity_id, i.entity_ref,
         b.contract_owner, b.operational_custodian,
         CASE WHEN b.trigger_type = 'FAC' THEN 'CUSTOMER' ELSE 'DELIVERY' END,
         'OM', b.trigger_type, i.decision, public.app_actor(),
         CASE WHEN b.trigger_type = 'FAC' THEN 'OM' ELSE 'DELIVERY' END, 'OM',
         CASE WHEN b.trigger_type = 'FAC' THEN 'OM' ELSE 'DELIVERY' END,
         b.verification_status, btrim(p_reason),
         'om-handover:' || i.id::text || ':' || CASE WHEN b.trigger_type = 'FAC' THEN 'CONTRACT' ELSE 'OPERATIONAL' END,
         public.app_actor()
    FROM public.handover_batch_items i
   WHERE i.batch_id = b.id AND i.decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')
  ON CONFLICT (item_id, custody_kind) DO NOTHING;
  GET DIAGNOSTICS moved = ROW_COUNT;
  UPDATE public.handover_batch_items i SET custody_status = 'TRANSFERRED', updated_at = now()
   WHERE i.batch_id = b.id AND i.decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS');
  UPDATE public.handover_batches SET
    status = CASE WHEN b.trigger_type IN ('FAC', 'LEGACY_HOTO_BACKFILL') THEN 'CLOSED' ELSE 'DECIDED' END,
    outcome = CASE WHEN rejected = 0 THEN 'FULL_HANDOVER'
                   WHEN accepted = 0 THEN 'NO_HANDOVER' ELSE 'PARTIAL_HANDOVER' END,
    pac_date = CASE WHEN b.trigger_type = 'PAC' THEN eff ELSE pac_date END,
    dlp_start = CASE WHEN b.trigger_type = 'PAC' THEN eff ELSE dlp_start END,
    dlp_end = CASE WHEN b.trigger_type = 'PAC' THEN (eff + (b.dlp_months || ' months')::interval)::date ELSE dlp_end END,
    fac_date = CASE WHEN b.trigger_type = 'FAC' THEN eff ELSE fac_date END,
    hoto_date = CASE WHEN b.trigger_type IN ('HOTO', 'LEGACY_HOTO_BACKFILL') THEN eff ELSE hoto_date END,
    decided_at = now(), decided_by = public.app_actor(), decision_reason = btrim(p_reason),
    version = version + 1, updated_at = now()
  WHERE id = b.id RETURNING * INTO b;
  IF b.trigger_type IN ('PAC', 'HOTO') AND accepted > 0 THEN
    INSERT INTO public.handover_readiness (batch_id, kind, status, hypercare_start, hypercare_end, updated_by)
    VALUES (b.id, 'HYPERCARE', 'ACTIVE', eff, eff + (cfg ->> 'hypercare_days')::int, public.app_actor())
    ON CONFLICT (batch_id, kind) DO NOTHING;
  END IF;
  PERFORM public.log_audit_write('om_handover_batch_finalized', 'handover_batch', b.id::text, NULL,
    jsonb_build_object('status', b.status, 'outcome', b.outcome, 'accepted', accepted,
                       'rejected', rejected, 'custody_moved', moved), btrim(p_reason));
  IF b.trigger_type = 'PAC' THEN
    PERFORM public.om_handover_emit('pac_issued', b, jsonb_build_object('occurrence_key', 'pac:' || b.pac_date::text));
  ELSIF b.trigger_type = 'FAC' THEN
    PERFORM public.om_handover_emit('fac_issued', b, jsonb_build_object('occurrence_key', 'fac:' || b.fac_date::text));
  END IF;
  PERFORM public.om_handover_emit('handover_completed', b,
    jsonb_build_object('accepted', accepted, 'rejected', rejected, 'custody_moved', moved,
                       'occurrence_key', 'final:' || b.version::text));
  RETURN public.handover_batch_get_om(b.id);
END $$;

CREATE OR REPLACE FUNCTION public.om_dlp_alerts_tick() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_handover_cfg(); b public.handover_batches%ROWTYPE;
  th int; days int; n int := 0; u uuid;
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean THEN RETURN 0; END IF;
  FOR b IN SELECT * FROM public.handover_batches
            WHERE status = 'DECIDED' AND trigger_type = 'PAC' AND dlp_end IS NOT NULL
              AND dlp_end >= public.cal_today()
            ORDER BY dlp_end LOOP
    days := b.dlp_end - public.cal_today();
    FOR th IN SELECT (x #>> '{}')::int FROM jsonb_array_elements(cfg -> 'dlp_alert_days') x LOOP
      IF days <= th THEN
        INSERT INTO public.handover_dlp_alerts (batch_id, threshold_days, dlp_end, days_left)
        VALUES (b.id, th, b.dlp_end, days)
        ON CONFLICT (batch_id, threshold_days, dlp_end) DO NOTHING;
        IF FOUND THEN
          n := n + 1;
          PERFORM public.om_handover_emit('dlp_expiring', b,
            jsonb_build_object('threshold_days', th, 'days_left', days,
                               'occurrence_key', 'dlp:' || th::text || ':' || b.dlp_end::text));
          FOR u IN SELECT DISTINCT h.user_id FROM public.reg_entry_holders('readiness_handover', b.region_id) h LOOP
            INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
            VALUES (u, 'in_app', 'om_dlp_expiring',
                    'DLP ends in ' || days || ' days: ' || b.code,
                    'PAC batch ' || b.code || ' (' || b.scope || ') DLP ends ' || b.dlp_end::text || '; plan FAC.',
                    '/om/handover');
          END LOOP;
          PERFORM public.log_audit_write('om_handover_dlp_alert', 'handover_batch', b.id::text, NULL,
            jsonb_build_object('threshold_days', th, 'days_left', days, 'dlp_end', b.dlp_end), NULL);
        END IF;
      END IF;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('om_dlp_alerts', 'O&M DLP expiry alerts (60/30/7)', 'تنبيهات انتهاء DLP (60/30/7)', 'daily', true)
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------- function grants
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_handover_cfg()', 'om_handover_require_enabled()',
    'om_handover_actor_can(public.handover_batches,text)',
    'om_handover_emit(text,public.handover_batches,jsonb)',
    'om_handover_batch_json(public.handover_batches)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'om_handover_json()', 'admin_save_om_handover(jsonb,text,integer)',
    'handover_batch_create_om(jsonb)', 'handover_batch_list(uuid,uuid)',
    'handover_batch_get_om(uuid)', 'handover_items_add(uuid,jsonb)',
    'handover_item_decide_om(uuid,text,text,jsonb)',
    'handover_dossier_freeze(uuid,jsonb,text)',
    'handover_readiness_save(uuid,text,jsonb)',
    'handover_batch_finalize(uuid,text,date)', 'om_dlp_alerts_tick()'] LOOP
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

DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['handover_batches','handover_batch_items','handover_dossiers',
                           'custody_transfers','handover_readiness','handover_dlp_alerts'] LOOP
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
SELECT 'om_handover_applied', 'setting', 'om.handover',
        jsonb_build_object('migration', 999722, 'enabled', false),
        'Migration 999722: O&M PAC/DLP/FAC batch handover, frozen dossier, atomic custody, DLP alerts, readiness/Go-No-Go/hypercare; off by default.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_handover_applied');

-- =====================================================================
-- Folded Batch Handover doors into this single 999722 migration:
-- om.batch_handover setting, batch_handover_* / handover_batch_* /
-- handover_item_* / handover_dossier_freeze doors, frozen-dossier
-- guard and grants are preserved below. handover_batches /
-- handover_batch_items / handover_dossiers / custody_transfers are
-- created once above; nothing is created again here.
-- =====================================================================
-- 999722_om_pac_dlp_fac_handover (O&M 3/8): Batch Handover over the existing engines only.
-- Mirror: apps/api/prisma/migrations/999722_om_pac_dlp_fac_handover/migration.sql (byte-identical).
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
-- 999722 verified free on main ea7bfb3e611b and in migration-reservations.md;
-- sorts after 9639 (settings registry) and before the 9997 policy sweep and the
-- 9998 definer patch, so both stay final. Additive and safe to repeat.

SELECT set_config('app.region_ids', '*', true);

-- =====================================================================
-- O&M handover/custody UNION block (fold of #4468/999722 into #4466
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
      ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now()';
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


-- ---------------------------------------------------------------- setting
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.batch_handover',
        '{"version": 0, "enabled": false, "dlp_months": 12, "hypercare_days": 30, "readiness_threshold": 80}'::jsonb,
        'Batch Handover (999722): the switch (off by default), DLP months started at PAC, hypercare days after acceptance and the readiness Go threshold. Changed only through admin_save_batch_handover.',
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
   'Batch Handover (999722): switch (off by default), DLP months, hypercare days, readiness Go threshold.',
   'batch handover (999722): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","dlp_months","hypercare_days","readiness_threshold"]}'::jsonb,
   '{"control":"json","section":"registers/batch-handover","label_en":"Batch Handover","label_ar":"التسليم بالدفعات","order":119}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/registers/batch-handover","en":"Batch Handover settings screen","ar":"شاشة إعدادات التسليم بالدفعات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- tables
-- handover_batches: union table created once above in this 999722 migration.

-- handover_batch_items: union table created once above in this 999722 migration.

-- handover_dossiers: union table created once above in this 999722 migration.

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
      RAISE EXCEPTION '999722: no application/owner role exists; refusing to create the isolation policy';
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
          'Batch Handover (999722): the switch (off by default), DLP months started at PAC, hypercare days after acceptance and the readiness Go threshold. Changed only through admin_save_batch_handover.',
          public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
    updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.batch_handover_json();
  PERFORM public.log_audit_write('batch_handover_settings_update', 'setting', 'om.batch_handover',
    before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- ---------------------------------------------------------------- batch doors
CREATE OR REPLACE FUNCTION public.handover_batch_create_batch(p_body jsonb) RETURNS jsonb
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
    (carrier, code, title, trigger_kind, project_id, region_id, status, hypercare_days, dlp_months, created_by)
  VALUES ('batch_handover', btrim(p_body ->> 'code'), btrim(p_body ->> 'title'), p_body ->> 'trigger_kind',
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
      (batch_id, item_kind, discipline, verification_status, site_id, spare_item_id, spare_ref, quantity, contract_id,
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
            coalesce(nullif(e ->> 'retention_currency', ''), 'LYD'),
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
  INSERT INTO public.handover_dossiers (batch_id, batch_item_id, site_id, discipline, version, links, hashes, manifest, dossier_hash, frozen_by)
  VALUES (it.batch_id, it.id, it.site_id, it.discipline, coalesce((SELECT max(version) FROM public.handover_dossiers WHERE batch_id = it.batch_id), 0) + 1, coalesce(p_links, '[]'::jsonb), coalesce(p_hashes, '[]'::jsonb), coalesce(p_links, '[]'::jsonb) || coalesce(p_hashes, '[]'::jsonb),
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
CREATE OR REPLACE FUNCTION public.handover_item_decide_batch(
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
  IF it.decision IS NOT NULL THEN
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
                                    WHERE i.batch_id = b.id AND i.decision IS NULL)
                  THEN 'decided' ELSE 'open' END,
    decided_at = CASE WHEN NOT EXISTS (SELECT 1 FROM public.handover_batch_items i
                                        WHERE i.batch_id = b.id AND i.decision IS NULL)
                      THEN now() ELSE decided_at END,
    updated_at = now()
  WHERE id = b.id;

  IF accept AND it.site_id IS NOT NULL THEN
    INSERT INTO public.custody_transfers
      (site_id, project_id, discipline, item_type, spare_ref, batch_id, item_id, batch_item_id,
       contract_id, contract_owner, operational_custody, custody_kind, custody_phase,
       verification, trigger_type, decision, reason, idempotency_key, decided_by, transferred_by)
    VALUES (it.site_id, b.project_id,
            CASE WHEN it.discipline IN ('CW','TE','POWER','FIBER','FULL_SITE') THEN it.discipline ELSE 'FULL_SITE' END,
            CASE WHEN it.item_kind = 'spare' THEN 'SPARE_PART' ELSE 'SITE' END, it.spare_ref,
            b.id, it.id, it.id, it.contract_id,
            CASE WHEN b.trigger_kind = 'FAC' THEN 'OM' ELSE 'DELIVERY' END, 'OM',
            CASE WHEN b.trigger_kind = 'FAC' THEN 'CONTRACT' ELSE 'OPERATIONAL' END,
            CASE WHEN b.trigger_kind = 'FAC' THEN 'OM' ELSE 'DELIVERY' END,
            it.verification_status,
            CASE WHEN b.trigger_kind = 'LEGACY' THEN 'LEGACY_HOTO_BACKFILL' ELSE b.trigger_kind END,
            p_decision, coalesce(it.decision_reason, 'Batch Handover decision'),
            'batch-handover:' || it.id::text, public.app_actor(), public.app_actor())
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;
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

CREATE OR REPLACE FUNCTION public.handover_batch_get_batch(p_batch uuid) RETURNS jsonb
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
  j := public.handover_batch_get_batch(p_batch);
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
    'handover_batch_create_batch(jsonb)', 'handover_batch_add_items(uuid,jsonb)',
    'handover_dossier_freeze(uuid,jsonb,jsonb)',
    'handover_item_decide_batch(uuid,text,text,jsonb)',
    'handover_batch_get_batch(uuid)', 'handover_batch_list(text)',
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
        jsonb_build_object('migration', 999722, 'enabled', false),
        'Migration 999722: Batch Handover (PAC/HOTO/FAC/LEGACY), independent item decisions, frozen dossiers, PAC DLP + operational only, FAC sign-off + zero critical + contract transfer + retention release, spare lines, idempotent Outbox, readiness/Go-No-Go/hypercare; off by default.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'batch_handover_applied');

-- ---------------------------------------------------------------- union dispatchers
-- One public door name per concern (fold into survivor #4470): create routes
-- by payload vocabulary, get/decide route by the batch carrier. Both door
-- families keep their own setting gate inside their implementation.
CREATE OR REPLACE FUNCTION public.handover_batch_create(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_payload ? 'trigger_type' THEN
    RETURN public.handover_batch_create_om(p_payload);
  END IF;
  RETURN public.handover_batch_create_batch(p_payload);
END $$;
CREATE OR REPLACE FUNCTION public.handover_batch_get(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c text;
BEGIN
  SELECT carrier INTO c FROM public.handover_batches WHERE id = p_batch;
  IF c = 'batch_handover' THEN
    RETURN public.handover_batch_get_batch(p_batch);
  END IF;
  RETURN public.handover_batch_get_om(p_batch);
END $$;
CREATE OR REPLACE FUNCTION public.handover_item_decide(
  p_item uuid, p_decision text, p_reason text, p_extra jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c text;
BEGIN
  SELECT b.carrier INTO c FROM public.handover_batch_items i
    JOIN public.handover_batches b ON b.id = i.batch_id WHERE i.id = p_item;
  IF c = 'batch_handover' THEN
    RETURN public.handover_item_decide_batch(p_item, p_decision, p_reason,
      CASE WHEN jsonb_typeof(coalesce(p_extra, '{}'::jsonb)) = 'object' THEN p_extra ELSE '{}'::jsonb END);
  END IF;
  RETURN public.handover_item_decide_om(p_item, p_decision, p_reason,
    CASE WHEN jsonb_typeof(coalesce(p_extra, '[]'::jsonb)) = 'array' THEN p_extra ELSE '[]'::jsonb END);
END $$;
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['handover_batch_create(jsonb)', 'handover_batch_get(uuid)',
                           'handover_item_decide(uuid,text,text,jsonb)'] LOOP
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

-- Aliases matching the parallel union naming (same doors, no second engine).
CREATE OR REPLACE FUNCTION public.batch_handover_create(p_body jsonb) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT public.handover_batch_create_batch(p_body) $$;
CREATE OR REPLACE FUNCTION public.batch_handover_get(p_batch uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT public.handover_batch_get_batch(p_batch) $$;
CREATE OR REPLACE FUNCTION public.batch_handover_item_decide(
  p_item uuid, p_decision text, p_reason text, p_signoff jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $$ SELECT public.handover_item_decide_batch(p_item, p_decision, p_reason, p_signoff) $$;
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['batch_handover_create(jsonb)', 'batch_handover_get(uuid)',
                           'batch_handover_item_decide(uuid,text,text,jsonb)'] LOOP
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

-- =====================================================================
-- Folded O&M core doors into this single 999722 migration: om.core
-- setting, om_core_* / om_handover_batch_* / om_custody_for_site
-- doors, om_custody_current view, append-only guards and grants are
-- preserved below (the duplicate om-core API files live in #4466).
-- =====================================================================
-- 999722_om_pac_dlp_fac_handover: O&M core -- dual custody + Batch Handover.
-- Mirror: db/sql/999722_om_pac_dlp_fac_handover.sql (kept byte-identical).
-- Reservation: docs/reference/migration-reservations.md row 999722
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
-- O&M handover/custody UNION block (fold of #4468/999722 into #4466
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
      ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now()';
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
      CHECK (node_class IN ('HUB_SITE', 'CUSTOMER_SITE', 'REPEATER', 'EQUIPMENT_NODE', 'root', 'branch', 'site', 'sub_site'));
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
        'O&M core (999722): the switch (off by default), default transfer trigger, DLP months and expiry alerts, FAC critical-snag gate, DLP fault routing, customer-site hierarchy. Changed only through admin_save_om_core.',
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
   'O&M core (999722): switch (off by default), transfer trigger, DLP months/alerts, FAC gate, fault routing, customer hierarchy.',
   'om core (999722): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","default_transfer_trigger","default_dlp_months","dlp_expiry_alert_days","fac_requires_zero_critical_snags","auto_route_dlp_fault_to_contractor","enable_customer_sites_hierarchy"]}'::jsonb,
   '{"control":"json","section":"om/core","label_en":"O&M core","label_ar":"نواة التشغيل والصيانة","order":119}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/om/core","en":"O&M core settings screen","ar":"شاشة إعدادات نواة التشغيل والصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ----------------------------------------------------------------- tables
-- handover_batches: union table created once above in this 999722 migration.

-- handover_batch_items: union table created once above in this 999722 migration.

-- handover_dossiers: union table created once above in this 999722 migration.

-- custody_transfers: union table created once above in this 999722 migration.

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
      RAISE EXCEPTION '999722: no application/owner role exists; refusing the isolation policy';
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
CREATE OR REPLACE FUNCTION public.om_core_actor_can_site(p_site uuid, p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s public.sites%ROWTYPE; regs integer[];
BEGIN
  IF a IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN RETURN false; END IF;
  regs := public.wf_actor_regions('sites', p_action::"PermissionAction");
  IF regs IS NOT NULL AND NOT (s.region_id = ANY (regs)) THEN RETURN false; END IF;
  IF s.project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.project_members pm WHERE pm.project_id = s.project_id AND pm.user_id = a
  ) THEN RETURN false; END IF;
  RETURN true;
END $$;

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
          'O&M core (999722): the switch (off by default), transfer trigger, DLP months/alerts, FAC gate, fault routing, customer hierarchy. Changed only through admin_save_om_core.',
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
  INSERT INTO public.handover_batches (carrier, status, project_id, contract_id, trigger_type, title, submitted_by)
  VALUES ('om_core', 'SUBMITTED_TO_OM', nullif(p_payload ->> 'project_id', '')::uuid,
          nullif(p_payload ->> 'contract_id', '')::uuid,
          trig, btrim(p_payload ->> 'title'), public.app_actor())
  RETURNING * INTO b;
  FOR it IN SELECT value FROM jsonb_array_elements(p_payload -> 'items') LOOP
    SELECT * INTO s FROM public.sites WHERE id = nullif(it ->> 'site_id', '')::uuid;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT public.om_core_actor_can_site(s.id, 'edit') THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not submit this site for handover.'));
    END IF;
    IF coalesce(it ->> 'discipline', '') NOT IN ('CW', 'TE', 'POWER', 'FIBER', 'FULL_SITE')
       OR coalesce(it ->> 'item_type', 'SITE') NOT IN ('SITE', 'SPARE_PART') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/items', 'invalid', 'Unknown discipline or item_type.')));
    END IF;
    INSERT INTO public.handover_batch_items
      (batch_id, site_id, project_id, discipline, scope, item_kind, item_type, spare_ref, open_critical_snags, snapshot, decision, verification_status)
    VALUES (b.id, s.id, s.project_id, it ->> 'discipline',
            CASE WHEN it ->> 'discipline' IN ('CW', 'TE') THEN it ->> 'discipline' END,
            CASE WHEN coalesce(it ->> 'item_type', 'SITE') = 'SPARE_PART' THEN 'spare' ELSE 'site' END,
            coalesce(it ->> 'item_type', 'SITE'), nullif(btrim(coalesce(it ->> 'spare_ref', '')), ''),
            greatest(coalesce((it ->> 'open_critical_snags')::int, 0), 0),
            jsonb_build_object('site_code', s.site_code, 'site_name', s.name,
              'project_id', s.project_id, 'region_id', s.region_id,
              'node_class', s.node_class, 'acceptance_state', s.acceptance_state,
              'links', coalesce(it -> 'links', '[]'::jsonb),
              'quantity', it -> 'quantity', 'dlp_status', it ->> 'dlp_status'),
            'PENDING',
            CASE WHEN trig = 'LEGACY_HOTO_BACKFILL' THEN 'LEGACY_UNVERIFIED' ELSE 'VERIFIED' END)
    ON CONFLICT DO NOTHING;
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
  IF b.status <> 'SUBMITTED_TO_OM' THEN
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
    IF NOT public.om_core_actor_can_site(i.site_id, 'edit') THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not decide this handover item.'));
    END IF;
    IF coalesce(d ->> 'decision', '') NOT IN ('ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT')
       OR (d ->> 'decision' = 'REJECT' AND nullif(btrim(coalesce(d ->> 'reject_reason', '')), '') IS NULL) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/decision', 'invalid', 'ACCEPT, ACCEPT_WITH_SNAGS, or REJECT with a reason.')));
    END IF;
    UPDATE public.handover_batch_items
       SET decision = d ->> 'decision',
           decision_reason = nullif(btrim(coalesce(d ->> 'reject_reason', d ->> 'reason', '')), ''),
           reject_reason = CASE WHEN d ->> 'decision' = 'REJECT' THEN btrim(d ->> 'reject_reason') END,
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
  IF b.status = 'CONFIRMED' THEN RETURN public.om_batch_json(b.id); END IF;
  IF b.status <> 'SUBMITTED_TO_OM' THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This batch cannot be confirmed.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.handover_batch_items WHERE batch_id = b.id AND decision = 'PENDING') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/items', 'invalid', 'Every item needs a decision before confirm.')));
  END IF;
  IF b.trigger_type = 'FAC' AND b.om_signed_by IS NULL THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'FAC needs the O&M technical sign-off first.'));
  END IF;
  FOR i IN SELECT * FROM public.handover_batch_items WHERE batch_id = b.id ORDER BY created_at, id FOR UPDATE LOOP
    IF i.decision = 'REJECT' THEN kept := kept + 1; CONTINUE; END IF;
    IF NOT public.om_core_actor_can_site(i.site_id, 'edit') THEN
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
      (batch_id, batch_item_id, site_id, project_id, discipline, trigger_type, version, manifest, links, hashes, snapshot, snapshot_hash, dossier_hash, signed_by, frozen_by)
    VALUES (b.id, i.id, i.site_id, i.project_id, i.discipline, b.trigger_type,
            coalesce((SELECT max(version) FROM public.handover_dossiers WHERE batch_id = b.id), 0) + 1,
            coalesce(i.snapshot -> 'links', '[]'::jsonb), coalesce(i.snapshot -> 'links', '[]'::jsonb),
            coalesce(i.snapshot -> 'hashes', '[]'::jsonb),
            i.snapshot || jsonb_build_object('decision', i.decision,
              'open_critical_snags', i.open_critical_snags, 'item_type', i.item_type,
              'spare_ref', i.spare_ref, 'version', 1),
            md5((i.snapshot || jsonb_build_object('decision', i.decision, 'item', i.id::text))::text),
            encode(sha256(convert_to((i.snapshot || jsonb_build_object('decision', i.decision, 'item', i.id::text))::text, 'UTF8')), 'hex'),
            public.app_actor()::text, public.app_actor())
    ON CONFLICT (batch_item_id) DO NOTHING;
    INSERT INTO public.custody_transfers
      (site_id, project_id, discipline, item_type, spare_ref, contract_owner, operational_custody,
       trigger_type, batch_id, item_id, batch_item_id, contract_id, dlp_start_date, dlp_end_date, dlp_status,
       decided_by, reason, idempotency_key, custody_kind, custody_phase, verification, decision, transferred_by)
    VALUES (i.site_id, i.project_id, i.discipline, i.item_type, i.spare_ref, co, oc,
            b.trigger_type, b.id, i.id, i.id, b.contract_id, dlp_start, dlp_end,
            CASE WHEN b.trigger_type = 'LEGACY_HOTO_BACKFILL'
                 THEN coalesce(i.snapshot ->> 'dlp_status', 'UNKNOWN')
                 WHEN dlp_end IS NOT NULL AND dlp_end >= current_date THEN 'ACTIVE'
                 WHEN dlp_end IS NOT NULL THEN 'EXPIRED' END,
            public.app_actor(), btrim(p_reason), 'om:confirm:' || i.id::text,
            CASE WHEN b.trigger_type = 'FAC' THEN 'CONTRACT' ELSE 'OPERATIONAL' END,
            CASE WHEN co = 'OM' THEN 'OM' ELSE 'DELIVERY' END,
            CASE WHEN b.trigger_type = 'LEGACY_HOTO_BACKFILL' THEN 'LEGACY_UNVERIFIED' ELSE 'VERIFIED' END,
            i.decision, public.app_actor())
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
  IF NOT public.om_core_actor_can_site(p_site, 'view') THEN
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
    'om_core_cfg()', 'om_core_require_enabled()', 'om_core_actor_can_site(uuid,text)',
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
        jsonb_build_object('migration', 999722, 'enabled', false),
        'Migration 999722: O&M core dual custody and Batch Handover; off by default.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_core_applied');
