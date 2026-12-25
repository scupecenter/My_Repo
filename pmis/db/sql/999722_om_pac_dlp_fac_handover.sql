-- 999722_om_pac_dlp_fac_handover (O&M/ALM PR3 of 8): PAC/DLP/FAC batch handover with an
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
--   * handover_items: every item is decided independently ACCEPT / ACCEPT_WITH_SNAGS /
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
--   * pmis_definer: SELECT/INSERT/UPDATE on handover_batches, handover_items,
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
CREATE TABLE IF NOT EXISTS public.handover_batches (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id            uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  site_id               uuid NOT NULL REFERENCES public.sites (id) ON DELETE RESTRICT,
  region_id             integer,
  code                  text NOT NULL CHECK (char_length(btrim(code)) BETWEEN 1 AND 60),
  title                 text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 300),
  trigger_type          text NOT NULL CHECK (trigger_type IN ('PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL')),
  scope                 text NOT NULL CHECK (scope IN ('CW', 'TE')),
  status                text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'DECIDED', 'CLOSED', 'CANCELLED')),
  outcome               text CHECK (outcome IN ('FULL_HANDOVER', 'PARTIAL_HANDOVER', 'NO_HANDOVER')),
  verification_status   text NOT NULL DEFAULT 'VERIFIED' CHECK (verification_status IN ('VERIFIED', 'LEGACY_UNVERIFIED')),
  parent_batch_id       uuid REFERENCES public.handover_batches (id) ON DELETE RESTRICT,
  contract_owner        text NOT NULL CHECK (char_length(btrim(contract_owner)) BETWEEN 1 AND 200),
  operational_custodian text NOT NULL CHECK (char_length(btrim(operational_custodian)) BETWEEN 1 AND 200),
  pac_date              date,
  dlp_start             date,
  dlp_end               date,
  dlp_months            integer NOT NULL DEFAULT 12 CHECK (dlp_months BETWEEN 0 AND 120),
  fac_date              date,
  hoto_date             date,
  decided_at            timestamptz,
  decided_by            uuid,
  decision_reason       text,
  version               integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (dlp_end IS NULL OR dlp_start IS NULL OR dlp_end >= dlp_start),
  CHECK (status NOT IN ('DECIDED', 'CLOSED') OR (decided_at IS NOT NULL AND char_length(btrim(coalesce(decision_reason, ''))) >= 3))
);
CREATE UNIQUE INDEX IF NOT EXISTS handover_batches_code_key ON public.handover_batches (project_id, lower(code));
CREATE INDEX IF NOT EXISTS handover_batches_site_idx ON public.handover_batches (site_id, scope, status);
CREATE INDEX IF NOT EXISTS handover_batches_dlp_idx ON public.handover_batches (dlp_end) WHERE status = 'DECIDED' AND dlp_end IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_batches_project_idx ON public.handover_batches (project_id, status);
COMMENT ON TABLE public.handover_batches IS '999722: PAC/HOTO/FAC/LEGACY_HOTO_BACKFILL batch per site+discipline (CW/TE independent); same site row and project_id; definer doors only.';

CREATE TABLE IF NOT EXISTS public.handover_items (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id         uuid NOT NULL REFERENCES public.handover_batches (id) ON DELETE RESTRICT,
  entity_type      text NOT NULL CHECK (entity_type IN ('SITE', 'ASSET', 'SYSTEM', 'DOCUMENT', 'SERIAL', 'OTHER')),
  entity_id        text NOT NULL CHECK (char_length(btrim(entity_id)) BETWEEN 1 AND 200),
  entity_ref       text NOT NULL CHECK (char_length(btrim(entity_ref)) BETWEEN 1 AND 200),
  name             text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 300),
  scope            text NOT NULL CHECK (scope IN ('CW', 'TE')),
  decision         text NOT NULL DEFAULT 'PENDING' CHECK (decision IN ('PENDING', 'ACCEPT', 'ACCEPT_WITH_SNAGS', 'REJECT')),
  decision_reason  text,
  snag_refs        jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(snag_refs) = 'array'),
  decided_by       uuid,
  decided_at       timestamptz,
  custody_status   text NOT NULL DEFAULT 'RETAINED' CHECK (custody_status IN ('RETAINED', 'TRANSFERRED')),
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (decision = 'PENDING' OR (char_length(btrim(coalesce(decision_reason, ''))) >= 3 AND decided_by IS NOT NULL AND decided_at IS NOT NULL)),
  CHECK (decision <> 'ACCEPT_WITH_SNAGS' OR jsonb_array_length(snag_refs) >= 1),
  CHECK (custody_status <> 'TRANSFERRED' OR decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS'))
);
CREATE UNIQUE INDEX IF NOT EXISTS handover_items_entity_key ON public.handover_items (batch_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS handover_items_batch_idx ON public.handover_items (batch_id, decision);
COMMENT ON TABLE public.handover_items IS '999722: one independent ACCEPT/ACCEPT_WITH_SNAGS/REJECT decision per item, mandatory reason; custody moves for accepted items only.';

CREATE TABLE IF NOT EXISTS public.handover_dossiers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id     uuid NOT NULL REFERENCES public.handover_batches (id) ON DELETE RESTRICT,
  version      integer NOT NULL CHECK (version >= 1),
  manifest     jsonb NOT NULL CHECK (jsonb_typeof(manifest) = 'array' AND jsonb_array_length(manifest) >= 1),
  dossier_hash text NOT NULL CHECK (dossier_hash ~ '^[0-9a-f]{64}$'),
  signed_by    text CHECK (signed_by IS NULL OR char_length(btrim(signed_by)) BETWEEN 1 AND 200),
  frozen_by    uuid NOT NULL,
  frozen_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS handover_dossiers_version_key ON public.handover_dossiers (batch_id, version);
COMMENT ON TABLE public.handover_dossiers IS '999722: frozen versioned dossier manifest (links + SHA-256 hashes); append-only, a correction is a new version.';

CREATE TABLE IF NOT EXISTS public.custody_transfers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id       uuid NOT NULL REFERENCES public.handover_batches (id) ON DELETE RESTRICT,
  item_id        uuid NOT NULL REFERENCES public.handover_items (id) ON DELETE RESTRICT,
  project_id     uuid NOT NULL,
  site_id        uuid NOT NULL,
  discipline     text NOT NULL CHECK (discipline IN ('CW', 'TE')),
  custody_kind   text NOT NULL CHECK (custody_kind IN ('OPERATIONAL', 'CONTRACT')),
  entity_type    text NOT NULL,
  entity_id      text NOT NULL,
  entity_ref     text NOT NULL,
  from_holder    text NOT NULL,
  to_holder      text NOT NULL,
  from_kind      text NOT NULL CHECK (from_kind IN ('DELIVERY', 'OM', 'CUSTOMER')),
  to_kind        text NOT NULL CHECK (to_kind IN ('DELIVERY', 'OM', 'CUSTOMER')),
  trigger_type   text NOT NULL CHECK (trigger_type IN ('PAC', 'HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL')),
  decision       text NOT NULL CHECK (decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')),
  transferred_by uuid NOT NULL,
  transferred_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS custody_transfers_item_kind_key ON public.custody_transfers (item_id, custody_kind);
CREATE INDEX IF NOT EXISTS custody_transfers_site_idx ON public.custody_transfers (site_id, discipline, custody_kind, transferred_at DESC);
COMMENT ON TABLE public.custody_transfers IS '999722: append-only dual-custody ledger by site+discipline (OPERATIONAL/CONTRACT); accepted items only, written atomically at finalize. Integration point for the PR2 custody core, not a copy of it.';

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
  FOREACH t IN ARRAY ARRAY['handover_batches', 'handover_items', 'handover_dossiers',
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
GRANT SELECT, INSERT, UPDATE ON public.handover_batches, public.handover_items, public.handover_readiness TO pmis_definer;
GRANT SELECT, INSERT ON public.handover_dossiers, public.custody_transfers, public.handover_dlp_alerts TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, DELETE ON public.handover_batches, public.handover_items, public.handover_dossiers, public.custody_transfers, public.handover_readiness, public.handover_dlp_alerts TO pmis_reset_owner';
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
      FROM public.handover_items i WHERE i.batch_id = p_batch.id))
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
CREATE OR REPLACE FUNCTION public.handover_batch_create(p_payload jsonb) RETURNS jsonb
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
    (project_id, site_id, region_id, code, title, trigger_type, trigger_kind, scope, verification_status,
     parent_batch_id, contract_owner, operational_custodian, dlp_months, created_by)
  VALUES (site.project_id, site.id, site.region_id,
          btrim(p_payload ->> 'code'), btrim(p_payload ->> 'title'), trig, trig, scp,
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

CREATE OR REPLACE FUNCTION public.handover_batch_get(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.handover_batches%ROWTYPE;
BEGIN
  PERFORM public.om_handover_require_enabled();
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_handover_actor_can(b, 'view') THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.om_handover_batch_json(b) || jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.created_at) FROM public.handover_items i WHERE i.batch_id = b.id), '[]'::jsonb),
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
    INSERT INTO public.handover_items (batch_id, entity_type, entity_id, entity_ref, name, scope, created_by)
    VALUES (b.id, item ->> 'entity_type', btrim(item ->> 'entity_id'), btrim(item ->> 'entity_ref'),
            btrim(item ->> 'name'), b.scope, public.app_actor())
    ON CONFLICT (batch_id, entity_type, entity_id) DO NOTHING;
    n := n + 1;
  END LOOP;
  UPDATE public.handover_batches SET version = version + 1, updated_at = now() WHERE id = b.id RETURNING * INTO b;
  PERFORM public.log_audit_write('om_handover_items_added', 'handover_batch', b.id::text, NULL,
    jsonb_build_object('added', n), NULL);
  RETURN public.handover_batch_get(b.id);
END $$;

CREATE OR REPLACE FUNCTION public.handover_item_decide(p_item uuid, p_decision text, p_reason text, p_snag_refs jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE i public.handover_items%ROWTYPE; b public.handover_batches%ROWTYPE;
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
  SELECT * INTO i FROM public.handover_items WHERE id = p_item FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO b FROM public.handover_batches WHERE id = i.batch_id FOR UPDATE;
  IF NOT public.om_handover_actor_can(b, 'approve') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not decide handover items for this project.'));
  END IF;
  IF b.status <> 'OPEN' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Items are decided only while the batch is OPEN.'));
  END IF;
  UPDATE public.handover_items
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
  INSERT INTO public.handover_dossiers (batch_id, version, manifest, dossier_hash, signed_by, frozen_by)
  VALUES (b.id,
          coalesce((SELECT max(version) FROM public.handover_dossiers WHERE batch_id = b.id), 0) + 1,
          canon,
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
    FROM public.handover_items WHERE batch_id = b.id;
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
    (batch_id, item_id, project_id, site_id, discipline, custody_kind, entity_type, entity_id,
     entity_ref, from_holder, to_holder, from_kind, to_kind, trigger_type, decision, transferred_by,
     reason, recorded_by, contract_owner, operational_custody, custody_phase, verification,
     evidence_ref, effective_at, decided_by, decided_at, idempotency_key)
  SELECT b.id, i.id, b.project_id, b.site_id, b.scope,
         CASE WHEN b.trigger_type = 'FAC' THEN 'CONTRACT' ELSE 'OPERATIONAL' END,
         i.entity_type, i.entity_id, i.entity_ref,
         b.contract_owner, b.operational_custodian,
         CASE WHEN b.trigger_type = 'FAC' THEN 'CUSTOMER' ELSE 'DELIVERY' END,
         'OM', b.trigger_type, i.decision, public.app_actor(),
         btrim(p_reason), public.app_actor(),
         CASE WHEN b.trigger_type = 'FAC' THEN 'OM' ELSE 'DELIVERY' END, 'OM',
         'OM', 'VERIFIED', 'handover_batch:' || b.id::text, now(),
         public.app_actor(), now(),
         'om722:' || i.id::text || ':' || CASE WHEN b.trigger_type = 'FAC' THEN 'CONTRACT' ELSE 'OPERATIONAL' END
    FROM public.handover_items i
   WHERE i.batch_id = b.id AND i.decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')
  ON CONFLICT (item_id, custody_kind) DO NOTHING;
  GET DIAGNOSTICS moved = ROW_COUNT;
  UPDATE public.handover_items i SET custody_status = 'TRANSFERRED', updated_at = now()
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
  RETURN public.handover_batch_get(b.id);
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
    'handover_batch_create(jsonb)', 'handover_batch_list(uuid,uuid)',
    'handover_batch_get(uuid)', 'handover_items_add(uuid,jsonb)',
    'handover_item_decide(uuid,text,text,jsonb)',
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
  FOREACH t IN ARRAY ARRAY['handover_batches','handover_items','handover_dossiers',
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

