-- 999722_om_pac_dlp_fac_handover (O&M/ALM PR3 of 8, union survivor #4470:
-- single handover superset migration (batch/dossiers/om-core doors folded in; spare parts in 999730); ONE handover_batches /
-- handover_batch_items / handover_dossiers / custody_transfers table set): PAC/DLP/FAC batch handover with an
-- independent per-item decision, a frozen dossier, atomic custody transfer for accepted
-- items only, DLP expiry alerts and Operational Readiness / Go-No-Go / Hypercare.
-- Mirror: db/sql/999722_om_pac_dlp_fac_handover.sql (kept byte-identical).
--
-- WHAT THIS CHANGES
--   * Setting `om.handover` = {"version":0,"enabled":false,"dlp_alert_days":[60,30,7],"dlp_months":12,
--     "hypercare_days":30,"readiness_threshold":80,"require_go_no_go":true,"require_dossier":true}. OFF by default:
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
-- DEPENDENCY: handover_batches / handover_batch_items / handover_dossiers /
-- custody_transfers are created once by #4466 migration 999721, which merges
-- before this carrier. This migration never re-creates them; it only adds
-- the PAC/DLP/FAC/Batch expansion columns, constraints, indexes and doors
-- over those tables, and refuses to run before 999721.
-- custody_transfers: the append-only dual-custody ledger (site + discipline,
--     custody_kind OPERATIONAL or CONTRACT). The asset-custody core (PR2) is not on main
--     yet, so this is the compatible integration point, not a copy of PR2: finalize
--     writes one transfer per ACCEPTED item in the same transaction as the batch
--     decision (atomic; a rejected item gets no transfer and keeps its custody), keyed
--     by (item_id, custody_kind) so a repeat finalize creates nothing twice. When the
--     custody core lands it reads this ledger; nothing here claims that merge.
--   * readiness (no parallel table): OPERATIONAL_READINESS checklist (score computed in the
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
--     handover_batches; SELECT/INSERT only on handover_dossiers, custody_transfers,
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

DO $$ BEGIN
  IF to_regclass('public.handover_batches') IS NULL
     OR to_regclass('public.handover_batch_items') IS NULL
     OR to_regclass('public.handover_dossiers') IS NULL
     OR to_regclass('public.custody_transfers') IS NULL THEN
    RAISE EXCEPTION '999722 requires the 999721 (#4466) handover/custody tables; merge/absorb #4466 first'
      USING ERRCODE = 'undefined_table';
  END IF;
END $$;

-- Fresh-install sequence fix (one status vocabulary, dossier NOT NULL):
-- 999721 creates handover_batches with status CHECK
-- (SUBMITTED_TO_OM/CONFIRMED/CANCELLED) and handover_dossiers with
-- batch_item_id/site_id/discipline/trigger_type/snapshot_hash NOT NULL,
-- because its union ALTER blocks only run when the tables pre-exist.
-- On a fresh install they never run, so this carrier widens the status
-- vocabulary to the one OPEN/DECIDED/CLOSED/CANCELLED lifecycle (the
-- 999721 SUBMITTED_TO_OM/CONFIRMED values stay legal for its core door),
-- normalizes legacy lowercase statuses, and drops the dossier NOT NULLs
-- that a batch-level frozen dossier cannot fill. Idempotent.
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.handover_batches'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%status%'
     AND pg_get_constraintdef(oid) NOT LIKE '%''OPEN''%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.handover_batches DROP CONSTRAINT %I', c);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'handover_batches_status_check'
                   AND conrelid = 'public.handover_batches'::regclass) THEN
    ALTER TABLE public.handover_batches ADD CONSTRAINT handover_batches_status_check
      CHECK (status IN ('OPEN', 'DECIDED', 'CLOSED', 'CANCELLED', 'SUBMITTED_TO_OM', 'CONFIRMED'));
  END IF;
  UPDATE public.handover_batches SET status = CASE lower(status)
      WHEN 'draft' THEN 'OPEN' WHEN 'open' THEN 'OPEN'
      WHEN 'decided' THEN 'DECIDED' WHEN 'closed' THEN 'CLOSED'
      WHEN 'cancelled' THEN 'CANCELLED' ELSE status END
   WHERE status IN ('draft', 'open', 'decided', 'closed', 'cancelled');
  ALTER TABLE public.handover_batches ALTER COLUMN status SET DEFAULT 'OPEN';
  ALTER TABLE public.handover_dossiers
    ALTER COLUMN batch_item_id DROP NOT NULL,
    ALTER COLUMN site_id DROP NOT NULL,
    ALTER COLUMN discipline DROP NOT NULL,
    ALTER COLUMN trigger_type DROP NOT NULL,
    ALTER COLUMN snapshot_hash DROP NOT NULL;
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.handover_dossiers'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%discipline%'
     AND pg_get_constraintdef(oid) NOT LIKE '%''ALL''%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.handover_dossiers DROP CONSTRAINT %I', c);
    ALTER TABLE public.handover_dossiers ADD CONSTRAINT handover_dossiers_discipline_check
      CHECK (discipline IS NULL OR discipline IN ('CW', 'TE', 'ALL', 'POWER', 'FIBER', 'FULL_SITE'));
  END IF;
  -- One decision-reason column: REJECT accepts decision_reason (the one
  -- door writes it) or the legacy reject_reason.
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.handover_batch_items'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%reject_reason%'
     AND pg_get_constraintdef(oid) NOT LIKE '%decision_reason%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.handover_batch_items DROP CONSTRAINT %I', c);
    ALTER TABLE public.handover_batch_items ADD CONSTRAINT handover_batch_items_reject_reason
      CHECK (decision <> 'REJECT' OR nullif(btrim(coalesce(decision_reason, reject_reason, '')), '') IS NOT NULL);
  END IF;
END $$;

-- The handover/custody union columns are owned and added by 999721
-- (#4466); they are not redefined here. Only the expansion columns
-- below (carrier/code and entity-item fields) are added by 999722.

-- Expansion columns over the 999721 tables: carrier/code/title and
-- entity-item fields for the PAC/DLP/FAC/Batch doors. Pre-existing
-- 999721 rows are carrier 'om_core'.
DO $$ BEGIN
  IF to_regclass('public.handover_batches') IS NOT NULL THEN
    ALTER TABLE public.handover_batches
      ADD COLUMN IF NOT EXISTS carrier text NOT NULL DEFAULT 'om_core',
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
        '{"version": 0, "enabled": false, "dlp_alert_days": [60, 30, 7], "dlp_months": 12, "hypercare_days": 30, "readiness_threshold": 80, "require_go_no_go": true, "require_dossier": true}'::jsonb,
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
   '{"version": 0, "enabled": false, "dlp_alert_days": [60, 30, 7], "dlp_months": 12, "hypercare_days": 30, "readiness_threshold": 80, "require_go_no_go": true, "require_dossier": true}'::jsonb,
   'admin_save_om_handover', '/om/handover',
   'O&M PAC/DLP/FAC handover (999722): switch (off by default), DLP alert days, hypercare days, Go/No-Go and dossier gates.',
   'om handover (999722): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","dlp_alert_days","dlp_months","hypercare_days","readiness_threshold","require_go_no_go","require_dossier"]}'::jsonb,
   '{"control":"json","section":"om/handover","label_en":"PAC/DLP/FAC handover","label_ar":"تسليم PAC/DLP/FAC","order":119}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/om/handover","en":"PAC/DLP/FAC handover","ar":"تسليم PAC/DLP/FAC"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- tables




-- Expansion over the ONE 999721 table set (no re-creation here): the
-- columns the PAC/DLP/FAC/Batch doors need that 999721 did not create,
-- plus this carrier's constraints, foreign keys and indexes.
ALTER TABLE public.handover_batches
  ADD COLUMN IF NOT EXISTS created_by uuid,
  ADD COLUMN IF NOT EXISTS readiness_record_id uuid
    REFERENCES public.register_records (id) ON DELETE SET NULL;
ALTER TABLE public.handover_dossiers
  ADD COLUMN IF NOT EXISTS readiness_record_id uuid
    REFERENCES public.register_records (id) ON DELETE SET NULL;
DO $$ BEGIN
  IF to_regclass('public.asset_lifecycle') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.handover_batch_items
               ADD COLUMN IF NOT EXISTS asset_lifecycle_id uuid
                 REFERENCES public.asset_lifecycle (id) ON DELETE SET NULL';
    EXECUTE 'CREATE INDEX IF NOT EXISTS handover_batch_items_asset_idx
               ON public.handover_batch_items (asset_lifecycle_id)
               WHERE asset_lifecycle_id IS NOT NULL';
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS handover_batches_readiness_record_idx
  ON public.handover_batches (readiness_record_id) WHERE readiness_record_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_dossiers_readiness_record_idx
  ON public.handover_dossiers (readiness_record_id) WHERE readiness_record_id IS NOT NULL;
COMMENT ON COLUMN public.handover_batches.readiness_record_id IS
  'Item 33: the readiness_handover register record (register_records) this batch was assessed by; NULL until linked.';
COMMENT ON COLUMN public.handover_dossiers.readiness_record_id IS
  'Item 33: readiness_handover register record frozen with this dossier version.';
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('handover_batches', 'handover_batches_carrier_check',
     'CHECK (carrier IN (''om_handover'', ''om_core''))'),
    ('handover_batches', 'handover_batches_outcome_check',
     'CHECK (outcome IS NULL OR outcome IN (''FULL_HANDOVER'', ''PARTIAL_HANDOVER'', ''NO_HANDOVER''))'),
    ('handover_batches', 'handover_batches_verification_check',
     'CHECK (verification_status IN (''VERIFIED'', ''LEGACY_UNVERIFIED''))'),
    ('handover_batches', 'handover_batches_dlp_dates_check',
     'CHECK (dlp_end IS NULL OR dlp_start IS NULL OR dlp_end >= dlp_start)'),
    ('handover_batches', 'handover_batches_site_fkey',
     'FOREIGN KEY (site_id) REFERENCES public.sites (id) ON DELETE RESTRICT'),
    ('handover_batches', 'handover_batches_parent_fkey',
     'FOREIGN KEY (parent_batch_id) REFERENCES public.handover_batches (id) ON DELETE RESTRICT'),
    ('handover_batch_items', 'handover_batch_items_kind_check',
     'CHECK (item_kind IN (''site'', ''spare''))'),
    ('handover_batch_items', 'handover_batch_items_entity_type_check',
     'CHECK (entity_type IS NULL OR entity_type IN (''SITE'', ''ASSET'', ''SYSTEM'', ''DOCUMENT'', ''SERIAL'', ''OTHER'', ''SPARE_PART''))'),
    ('handover_batch_items', 'handover_batch_items_custody_status_check',
     'CHECK (custody_status IN (''RETAINED'', ''TRANSFERRED''))'),
    ('handover_batch_items', 'handover_batch_items_spare_fkey',
     'FOREIGN KEY (spare_item_id) REFERENCES public.warehouse_items (id) ON DELETE SET NULL'),
    ('handover_batch_items', 'handover_batch_items_contract_fkey',
     'FOREIGN KEY (contract_id) REFERENCES public.pmo_contracts (id) ON DELETE SET NULL'),
    ('handover_batch_items', 'handover_batch_items_decided_check',
     'CHECK (decision IS NULL OR decision = ''PENDING'' OR decided_at IS NOT NULL)'),
    ('handover_batch_items', 'handover_batch_items_reason_check',
     'CHECK (decision NOT IN (''ACCEPT_WITH_SNAGS'', ''REJECT'') OR decision_reason IS NOT NULL OR reject_reason IS NOT NULL)'),
    ('handover_batch_items', 'handover_batch_items_snags_check',
     'CHECK (decision <> ''ACCEPT_WITH_SNAGS'' OR entity_type IS NULL OR jsonb_array_length(snag_refs) >= 1)'),
    ('handover_batch_items', 'handover_batch_items_transferred_check',
     'CHECK (custody_status <> ''TRANSFERRED'' OR decision IN (''ACCEPT'', ''ACCEPT_WITH_SNAGS''))'),
    ('handover_dossiers', 'handover_dossiers_batch_fkey',
     'FOREIGN KEY (batch_id) REFERENCES public.handover_batches (id) ON DELETE RESTRICT'),
    ('handover_dossiers', 'handover_dossiers_hash_check',
     'CHECK (dossier_hash IS NULL OR dossier_hash ~ ''^[0-9a-f]{64}$'')'),
    ('custody_transfers', 'custody_transfers_batch_fkey',
     'FOREIGN KEY (batch_id) REFERENCES public.handover_batches (id) ON DELETE SET NULL'),
    ('custody_transfers', 'custody_transfers_item_fkey',
     'FOREIGN KEY (item_id) REFERENCES public.handover_batch_items (id) ON DELETE SET NULL'),
    ('custody_transfers', 'custody_transfers_batch_item_fkey',
     'FOREIGN KEY (batch_item_id) REFERENCES public.handover_batch_items (id) ON DELETE SET NULL')
  ) AS v(tbl, con, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = c.con AND conrelid = ('public.' || c.tbl)::regclass) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s NOT VALID', c.tbl, c.con, c.def);
    END IF;
  END LOOP;
END $$;
-- FK validate: every foreign key added NOT VALID above is validated now,
-- in the same migration, so no unvalidated FK survives the install.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname, conrelid::regclass::text AS tbl FROM pg_constraint
            WHERE contype = 'f' AND NOT convalidated
              AND conrelid IN ('public.handover_batches'::regclass,
                               'public.handover_batch_items'::regclass,
                               'public.handover_dossiers'::regclass,
                               'public.custody_transfers'::regclass) LOOP
    EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', c.tbl, c.conname);
  END LOOP;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS handover_batches_code_unique
  ON public.handover_batches (code);
CREATE UNIQUE INDEX IF NOT EXISTS handover_batches_code_key
  ON public.handover_batches (project_id, lower(code)) WHERE code IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_batches_site_idx
  ON public.handover_batches (site_id, scope, status);
CREATE INDEX IF NOT EXISTS handover_batches_dlp_idx
  ON public.handover_batches (dlp_end) WHERE status = 'DECIDED' AND dlp_end IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_batches_status_trigger_idx
  ON public.handover_batches (status, trigger_kind);
CREATE UNIQUE INDEX IF NOT EXISTS handover_batch_items_site_key
  ON public.handover_batch_items (batch_id, site_id, discipline)
  WHERE item_kind = 'site' AND item_type = 'SITE' AND site_id IS NOT NULL AND entity_type IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS handover_batch_items_spare_key
  ON public.handover_batch_items (batch_id, coalesce(spare_item_id::text, ''), coalesce(spare_ref, ''))
  WHERE item_kind = 'spare' AND entity_type IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS handover_items_entity_key
  ON public.handover_batch_items (batch_id, entity_type, entity_id) WHERE entity_type IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_batch_items_batch_idx
  ON public.handover_batch_items (batch_id, decision);
CREATE INDEX IF NOT EXISTS handover_batch_items_contract_idx
  ON public.handover_batch_items (contract_id) WHERE contract_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_batch_items_spare_idx
  ON public.handover_batch_items (spare_item_id) WHERE spare_item_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS handover_dossiers_version_key
  ON public.handover_dossiers (batch_id, version) WHERE batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS handover_dossiers_item_idx
  ON public.handover_dossiers (batch_item_id);
CREATE UNIQUE INDEX IF NOT EXISTS custody_transfers_idempotency_key
  ON public.custody_transfers (idempotency_key) WHERE idempotency_key IS NOT NULL;
COMMENT ON TABLE public.handover_batches IS '999721 table, 999722 expansion: one Batch Handover table for PAC/HOTO/FAC/LEGACY_HOTO_BACKFILL; carrier names the creating door family; same site row and project_id, never changed.';
COMMENT ON TABLE public.handover_batch_items IS '999721 table, 999722 expansion: one independently decided line per site/discipline, spare line or entity; ACCEPT/ACCEPT_WITH_SNAGS/REJECT with mandatory reason for the last two; rejected lines keep custody.';
COMMENT ON TABLE public.handover_dossiers IS '999721 table, 999722 expansion: frozen versioned dossier (links + SHA-256 hashes + version + snapshot); append-only, a correction is a new version.';
COMMENT ON TABLE public.custody_transfers IS '999721 append-only dual-custody ledger, 999722 expansion: accepted items only, keyed by (item_id, custody_kind).';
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

-- Readiness has NO parallel table: the assessment is the mandatory
-- readiness_handover register record (readiness_record_id, guard below),
-- and the checklist score / Go-No-Go / hypercare state lives on the batch
-- row itself, written only by handover_readiness_save.
ALTER TABLE public.handover_batches
  ADD COLUMN IF NOT EXISTS readiness_checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS readiness_score_pct numeric(5, 2),
  ADD COLUMN IF NOT EXISTS go_no_go_decision text
    CHECK (go_no_go_decision IS NULL OR go_no_go_decision IN ('GO', 'CONDITIONAL_GO', 'NO_GO')),
  ADD COLUMN IF NOT EXISTS go_no_go_reason text,
  ADD COLUMN IF NOT EXISTS go_no_go_by uuid,
  ADD COLUMN IF NOT EXISTS go_no_go_at timestamptz,
  ADD COLUMN IF NOT EXISTS hypercare_status text
    CHECK (hypercare_status IS NULL OR hypercare_status IN ('DRAFT', 'ACTIVE', 'EXITED')),
  ADD COLUMN IF NOT EXISTS hypercare_start date,
  ADD COLUMN IF NOT EXISTS hypercare_end date,
  ADD COLUMN IF NOT EXISTS hypercare_exit_criteria text;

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
  FOREACH t IN ARRAY ARRAY['handover_batches', 'handover_batch_items', 'handover_dossiers', 'custody_transfers', 'handover_dlp_alerts'] LOOP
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
GRANT SELECT, INSERT ON public.handover_dlp_alerts TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, DELETE ON public.handover_dlp_alerts TO pmis_reset_owner';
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
    'dlp_months', coalesce((v ->> 'dlp_months')::int, 12),
    'readiness_threshold', coalesce((v ->> 'readiness_threshold')::int, 80),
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
    'parent_batch_id', p_batch.parent_batch_id, 'readiness_record_id', p_batch.readiness_record_id,
    'contract_owner', p_batch.contract_owner,
    'operational_custodian', p_batch.operational_custodian,
    'pac_date', p_batch.pac_date, 'dlp_start', p_batch.dlp_start, 'dlp_end', p_batch.dlp_end,
    'dlp_months', p_batch.dlp_months, 'fac_date', p_batch.fac_date, 'hoto_date', p_batch.hoto_date,
    'readiness_score_pct', p_batch.readiness_score_pct,
    'go_no_go_decision', p_batch.go_no_go_decision, 'go_no_go_reason', p_batch.go_no_go_reason,
    'hypercare_status', p_batch.hypercare_status, 'hypercare_start', p_batch.hypercare_start,
    'hypercare_end', p_batch.hypercare_end,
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
    IF kk NOT IN ('enabled', 'dlp_alert_days', 'dlp_months', 'hypercare_days', 'readiness_threshold', 'require_go_no_go', 'require_dossier') THEN
      errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'require_go_no_go') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/require_go_no_go', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'require_dossier') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/require_dossier', 'required', 'true or false.'); END IF;
  IF coalesce((p_config ->> 'dlp_months')::int, -1) NOT BETWEEN 1 AND 120 THEN
    errs := errs || public.reg_err_item('/dlp_months', 'invalid', '1 to 120 months.');
  END IF;
  IF coalesce((p_config ->> 'readiness_threshold')::int, -1) NOT BETWEEN 0 AND 100 THEN
    errs := errs || public.reg_err_item('/readiness_threshold', 'invalid', '0 to 100.');
  END IF;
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
          'dlp_alert_days', p_config -> 'dlp_alert_days', 'dlp_months', p_config -> 'dlp_months',
          'hypercare_days', p_config -> 'hypercare_days', 'readiness_threshold', p_config -> 'readiness_threshold',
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
  IF nullif(p_payload ->> 'readiness_record_id', '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/readiness_record_id', 'required',
        'Every handover batch is assessed by a readiness_handover register record; link it.')));
  END IF;
  IF trig = 'FAC' AND parent.id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/parent_batch_id', 'required', 'FAC closes the PAC batch of the same site and discipline.')));
  END IF;
  INSERT INTO public.handover_batches
    (carrier, status, project_id, site_id, region_id, code, title, trigger_type, scope, verification_status,
     parent_batch_id, readiness_record_id, contract_owner, operational_custodian, dlp_months, hypercare_days, created_by)
  VALUES ('om_handover', 'OPEN', site.project_id, site.id, site.region_id,
          btrim(p_payload ->> 'code'), btrim(p_payload ->> 'title'), trig, scp,
          CASE WHEN trig = 'LEGACY_HOTO_BACKFILL' THEN 'LEGACY_UNVERIFIED' ELSE 'VERIFIED' END,
          parent.id, nullif(p_payload ->> 'readiness_record_id', '')::uuid,
          btrim(p_payload ->> 'contract_owner'), btrim(p_payload ->> 'operational_custodian'),
          coalesce((p_payload ->> 'dlp_months')::int, (public.om_handover_cfg() ->> 'dlp_months')::int),
          coalesce((p_payload ->> 'hypercare_days')::int, (public.om_handover_cfg() ->> 'hypercare_days')::int), public.app_actor())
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
    'readiness', jsonb_build_array(
      jsonb_build_object('kind', 'OPERATIONAL_READINESS', 'checklist', b.readiness_checklist,
        'score_pct', b.readiness_score_pct, 'readiness_record_id', b.readiness_record_id),
      jsonb_build_object('kind', 'GO_NO_GO', 'decision', b.go_no_go_decision,
        'decision_reason', b.go_no_go_reason, 'decided_by', b.go_no_go_by, 'decided_at', b.go_no_go_at),
      jsonb_build_object('kind', 'HYPERCARE', 'status', b.hypercare_status,
        'hypercare_start', b.hypercare_start, 'hypercare_end', b.hypercare_end,
        'exit_criteria', b.hypercare_exit_criteria)),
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
    INSERT INTO public.handover_batch_items (batch_id, item_kind, item_type, entity_type, entity_id, entity_ref, name, scope, discipline, site_id, project_id, asset_lifecycle_id, spare_item_id, spare_ref, quantity, contract_id, retention_hold_amount, retention_currency, retention_status, verification_status, decision, created_by)
    VALUES (b.id,
            CASE WHEN coalesce(item ->> 'item_kind', 'site') = 'spare' THEN 'spare' ELSE 'site' END,
            CASE WHEN coalesce(item ->> 'item_kind', 'site') = 'spare' THEN 'SPARE_PART' ELSE 'SITE' END,
            coalesce(item ->> 'entity_type', CASE WHEN coalesce(item ->> 'item_kind', 'site') = 'spare' THEN 'SPARE_PART' ELSE 'SITE' END),
            coalesce(nullif(btrim(coalesce(item ->> 'entity_id', '')), ''), nullif(btrim(coalesce(item ->> 'spare_ref', '')), ''), item ->> 'spare_item_id'),
            coalesce(nullif(btrim(coalesce(item ->> 'entity_ref', '')), ''), nullif(btrim(coalesce(item ->> 'spare_ref', '')), '')),
            coalesce(nullif(btrim(coalesce(item ->> 'name', '')), ''), nullif(btrim(coalesce(item ->> 'spare_ref', '')), '')),
            b.scope, b.scope,
            coalesce(nullif(item ->> 'site_id', '')::uuid, b.site_id), b.project_id,
            nullif(item ->> 'asset_lifecycle_id', '')::uuid,
            nullif(item ->> 'spare_item_id', '')::uuid,
            nullif(btrim(coalesce(item ->> 'spare_ref', '')), ''),
            nullif(item ->> 'quantity', '')::numeric,
            nullif(item ->> 'contract_id', '')::uuid,
            coalesce(nullif(item ->> 'retention_hold_amount', '')::numeric, 0),
            coalesce(nullif(item ->> 'retention_currency', ''), 'LYD'),
            CASE WHEN coalesce(nullif(item ->> 'retention_hold_amount', '')::numeric, 0) > 0 THEN 'held' ELSE 'none' END,
            b.verification_status, 'PENDING', public.app_actor())
    ON CONFLICT (batch_id, entity_type, entity_id) DO NOTHING;
    n := n + 1;
  END LOOP;
  UPDATE public.handover_batches SET version = version + 1, updated_at = now() WHERE id = b.id RETURNING * INTO b;
  PERFORM public.log_audit_write('om_handover_items_added', 'handover_batch', b.id::text, NULL,
    jsonb_build_object('added', n), NULL);
  RETURN public.handover_batch_get_om(b.id);
END $$;

CREATE OR REPLACE FUNCTION public.handover_item_decide_om(p_item uuid, p_decision text, p_reason text, p_snag_refs jsonb DEFAULT '[]'::jsonb, p_signoff jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE i public.handover_batch_items%ROWTYPE; b public.handover_batches%ROWTYPE; crit int := 0; open_all int := 0; cfg jsonb;
BEGIN
  cfg := public.om_handover_require_enabled();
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
  -- One FAC/legacy system: acceptance needs the O&M sign-off, zero open
  -- critical snags in this discipline, and a frozen dossier first.
  SELECT count(*) FILTER (WHERE upper(coalesce(severity, '')) = 'CRITICAL'), count(*)
    INTO crit, open_all FROM public.snags
   WHERE site_id = coalesce(i.site_id, b.site_id)
     AND status IN ('open', 'fix_uploaded', 'in_review') AND scope = b.scope;
  IF p_decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS') AND crit > 0 THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail', 'Open critical snags block acceptance; fix them or REJECT.', 'critical_snags', crit));
  END IF;
  IF p_decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS') AND b.trigger_type IN ('FAC', 'LEGACY_HOTO_BACKFILL')
     AND (char_length(btrim(coalesce(p_signoff ->> 'name', ''))) < 3
          OR coalesce(p_signoff ->> 'date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/om_signoff', 'required', 'FAC/legacy acceptance needs the O&M sign-off name and date.')));
  END IF;
  IF p_decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS') AND b.trigger_type IN ('HOTO', 'FAC', 'LEGACY_HOTO_BACKFILL')
     AND NOT EXISTS (SELECT 1 FROM public.handover_dossiers d WHERE d.batch_id = b.id) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail', 'Freeze the handover dossier before accepting.'));
  END IF;
  UPDATE public.handover_batch_items
     SET decision = p_decision, decision_reason = btrim(p_reason),
         snag_refs = CASE WHEN p_decision = 'ACCEPT_WITH_SNAGS' THEN p_snag_refs ELSE '[]'::jsonb END,
         om_signoff_name = CASE WHEN b.trigger_type IN ('FAC', 'LEGACY_HOTO_BACKFILL')
             AND p_decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS') THEN btrim(p_signoff ->> 'name') ELSE om_signoff_name END,
         om_signoff_date = CASE WHEN b.trigger_type IN ('FAC', 'LEGACY_HOTO_BACKFILL')
             AND p_decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS') THEN (p_signoff ->> 'date')::date ELSE om_signoff_date END,
         readiness_score = greatest(0, 100 - 25 * crit - 10 * greatest(0, open_all - crit)),
         go_no_go = CASE WHEN crit = 0 AND greatest(0, 100 - 25 * crit - 10 * greatest(0, open_all - crit))
             >= (cfg ->> 'readiness_threshold')::int THEN 'GO' ELSE 'NO_GO' END,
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
    IF upper(coalesce(entry ->> 'kind', '')) = 'BIM_IFC'
       AND nullif(btrim(coalesce(p_signed_by, entry ->> 'signed_by', '')), '') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/signed_by', 'required', 'A BIM/IFC dossier entry is a signed engineering document: signed_by is required.')));
    END IF;
  END LOOP;
  SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'label', btrim(e ->> 'label'), 'url', btrim(e ->> 'url'),
           'sha256', e ->> 'sha256',
           'kind', nullif(btrim(coalesce(e ->> 'kind', '')), ''),
           'version', nullif(btrim(coalesce(e ->> 'version', '')), ''),
           'header_hex', nullif(lower(btrim(coalesce(e ->> 'header_hex', ''))), ''),
           'signed_by', nullif(btrim(coalesce(e ->> 'signed_by', p_signed_by, '')), '')))
         ORDER BY btrim(e ->> 'url'), btrim(e ->> 'label'))
    INTO canon FROM jsonb_array_elements(p_manifest) e;
  INSERT INTO public.handover_dossiers (batch_id, site_id, project_id, discipline, trigger_type, snapshot, snapshot_hash, readiness_record_id, version, manifest, links, hashes, dossier_hash, signed_by, frozen_by)
  VALUES (b.id, b.site_id, b.project_id, b.scope, b.trigger_type, canon,
          encode(sha256(convert_to(canon::text, 'UTF8')), 'hex'), b.readiness_record_id,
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
  b public.handover_batches%ROWTYPE;
  entry jsonb; total int := 0; passed int := 0; score numeric; st text; cfg jsonb;
BEGIN
  cfg := public.om_handover_require_enabled();
  IF p_kind NOT IN ('OPERATIONAL_READINESS', 'GO_NO_GO', 'HYPERCARE') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/kind', 'invalid', 'OPERATIONAL_READINESS, GO_NO_GO or HYPERCARE.')));
  END IF;
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF b.readiness_record_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/readiness_record_id', 'required',
        'Link the readiness_handover register record before saving readiness.')));
  END IF;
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
    UPDATE public.handover_batches SET readiness_checklist = p_payload -> 'checklist',
      readiness_score_pct = score, version = version + 1, updated_at = now()
     WHERE id = b.id RETURNING * INTO b;
  ELSIF p_kind = 'GO_NO_GO' THEN
    IF coalesce(p_payload ->> 'decision', '') NOT IN ('GO', 'CONDITIONAL_GO', 'NO_GO') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/decision', 'invalid', 'GO, CONDITIONAL_GO or NO_GO.')));
    END IF;
    PERFORM public.calc_require_reason(p_payload ->> 'reason');
    UPDATE public.handover_batches SET go_no_go_decision = p_payload ->> 'decision',
      go_no_go_reason = btrim(p_payload ->> 'reason'), go_no_go_by = public.app_actor(),
      go_no_go_at = now(), version = version + 1, updated_at = now()
     WHERE id = b.id RETURNING * INTO b;
    score := b.readiness_score_pct;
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
    UPDATE public.handover_batches SET hypercare_status = st,
      hypercare_start = coalesce(nullif(p_payload ->> 'hypercare_start', '')::date, hypercare_start),
      hypercare_end = coalesce(nullif(p_payload ->> 'hypercare_end', '')::date,
        coalesce(nullif(p_payload ->> 'hypercare_start', '')::date, public.cal_today())
        + coalesce(b.hypercare_days, (cfg ->> 'hypercare_days')::int)),
      hypercare_exit_criteria = nullif(btrim(coalesce(p_payload ->> 'exit_criteria', '')), ''),
      version = version + 1, updated_at = now()
     WHERE id = b.id RETURNING * INTO b;
  END IF;
  PERFORM public.log_audit_write('om_handover_readiness_saved', 'handover_batch', b.id::text, NULL,
    jsonb_build_object('kind', p_kind, 'score_pct', b.readiness_score_pct,
      'decision', b.go_no_go_decision, 'readiness_record_id', b.readiness_record_id),
    CASE WHEN p_kind = 'GO_NO_GO' THEN btrim(p_payload ->> 'reason') END);
  IF p_kind = 'GO_NO_GO' THEN
    PERFORM public.om_handover_emit('go_no_go_decided', b,
      jsonb_build_object('decision', b.go_no_go_decision, 'occurrence_key', b.go_no_go_decision || ':' || b.version::text));
  END IF;
  RETURN jsonb_build_object('batch_id', b.id, 'kind', p_kind,
    'status', CASE WHEN p_kind = 'HYPERCARE' THEN b.hypercare_status
                   WHEN p_kind = 'GO_NO_GO' AND b.go_no_go_decision = 'NO_GO' THEN 'NOT_READY'
                   WHEN p_kind = 'GO_NO_GO' THEN 'READY'
                   WHEN b.readiness_score_pct >= (cfg ->> 'readiness_threshold')::int THEN 'READY'
                   ELSE 'NOT_READY' END,
    'checklist', b.readiness_checklist, 'score_pct', b.readiness_score_pct,
    'decision', b.go_no_go_decision, 'decision_reason', b.go_no_go_reason,
    'readiness_record_id', b.readiness_record_id,
    'hypercare_start', b.hypercare_start, 'hypercare_end', b.hypercare_end,
    'exit_criteria', b.hypercare_exit_criteria, 'version', b.version);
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
  IF b.readiness_record_id IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
      'Link the readiness_handover register record before finalize.'));
  END IF;
  IF b.trigger_type = 'LEGACY_HOTO_BACKFILL' AND b.verification_status <> 'VERIFIED' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
      'Legacy backfill stays LEGACY_UNVERIFIED until a signed dossier freezes it.'));
  END IF;
  IF (cfg ->> 'require_go_no_go')::boolean AND b.trigger_type IN ('PAC', 'HOTO') THEN
    go := b.go_no_go_decision;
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
    (batch_id, item_id, batch_item_id, project_id, site_id, discipline, item_type, spare_ref, custody_kind, entity_type, entity_id,
     entity_ref, from_holder, to_holder, from_kind, to_kind, trigger_type, decision, transferred_by,
     contract_owner, operational_custody, custody_phase, verification, reason, idempotency_key, decided_by)
  SELECT b.id, i.id, i.id, b.project_id, coalesce(i.site_id, b.site_id), b.scope, i.item_type, i.spare_ref,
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
    UPDATE public.handover_batches SET hypercare_status = coalesce(hypercare_status, 'ACTIVE'),
      hypercare_start = coalesce(hypercare_start, eff),
      hypercare_end = coalesce(hypercare_end, eff + coalesce(b.hypercare_days, (cfg ->> 'hypercare_days')::int)),
      updated_at = now() WHERE id = b.id RETURNING * INTO b;
  END IF;
  -- One FAC/PAC system, folded from the deleted batch door: PAC starts DLP
  -- in the warranty_dlp register and moves operational responsibility only;
  -- FAC transfers the contract, releases retention and stamps fac_date;
  -- accepted spare lines stamp spare custody. All in this transaction.
  IF accepted > 0 AND b.trigger_type IN ('PAC', 'HOTO', 'LEGACY_HOTO_BACKFILL') THEN
    UPDATE public.sites SET operational_status = 'operational',
      operational_since = coalesce(operational_since, eff), updated_at = now()
     WHERE id = b.site_id;
    UPDATE public.handover_batch_items SET operational_transferred_at = now(),
      operational_custody = 'OM', updated_at = now()
     WHERE batch_id = b.id AND decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS') AND item_kind = 'site';
  END IF;
  IF accepted > 0 AND b.trigger_type = 'PAC' THEN
    INSERT INTO public.register_records
      (entity_id, register_key, site_id, region_id, is_global, is_current, state,
       current_level, levels_required, level_round, created_by, approved_by,
       approved_at, source, data)
    SELECT gen_random_uuid(), 'warranty_dlp', b.site_id, b.region_id, false, true,
           'approved', 1, 2, 0, public.app_actor(), public.app_actor(), now(), 'automation',
           jsonb_build_object('warranty_kind', 'SiteDlp', 'start_basis', 'PAC',
             'start_date', to_char(eff, 'YYYY-MM-DD'), 'months', b.dlp_months,
             'end_date', to_char(b.dlp_end, 'YYYY-MM-DD'), 'claim_status', 'None',
             'handover_batch_id', b.id)
     WHERE NOT EXISTS (SELECT 1 FROM public.register_records r
                        WHERE r.register_key = 'warranty_dlp' AND r.is_current
                          AND r.data ->> 'handover_batch_id' = b.id::text);
    UPDATE public.handover_batch_items i SET dlp_entity_id = r.entity_id, updated_at = now()
      FROM public.register_records r
     WHERE i.batch_id = b.id AND i.decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')
       AND r.register_key = 'warranty_dlp' AND r.data ->> 'handover_batch_id' = b.id::text;
  END IF;
  IF accepted > 0 AND b.trigger_type = 'FAC' THEN
    UPDATE public.pmo_contracts c SET om_transferred_at = coalesce(c.om_transferred_at, now()),
      om_transferred_by = coalesce(c.om_transferred_by, public.app_actor()),
      updated_at = now(), updated_by = public.app_actor()
     WHERE c.id IN (SELECT contract_id FROM public.handover_batch_items
                     WHERE batch_id = b.id AND decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')
                       AND contract_id IS NOT NULL);
    INSERT INTO public.pmo_contract_events (contract_id, event_type, actor_id, detail)
    SELECT i.contract_id, 'handover_transferred', public.app_actor(),
           jsonb_build_object('batch_id', b.id, 'batch_item_id', i.id,
                              'om_signoff_name', i.om_signoff_name, 'om_signoff_date', i.om_signoff_date)
      FROM public.handover_batch_items i
     WHERE i.batch_id = b.id AND i.decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')
       AND i.contract_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.pmo_contract_events e
                        WHERE e.contract_id = i.contract_id AND e.event_type = 'handover_transferred'
                          AND e.detail ->> 'batch_item_id' = i.id::text);
    UPDATE public.handover_batch_items SET
      contract_transferred_at = CASE WHEN contract_id IS NOT NULL THEN now() ELSE contract_transferred_at END,
      contract_custody = CASE WHEN contract_id IS NOT NULL THEN 'OM' ELSE contract_custody END,
      retention_status = CASE WHEN retention_status = 'held' THEN 'released' ELSE retention_status END,
      retention_released_at = CASE WHEN retention_status = 'held' THEN now() ELSE retention_released_at END,
      updated_at = now()
     WHERE batch_id = b.id AND decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS');
    UPDATE public.register_records SET
      data = jsonb_set(data, '{fac_date}', to_jsonb(to_char(eff, 'YYYY-MM-DD'))), updated_at = now()
     WHERE register_key = 'warranty_dlp' AND site_id = b.site_id AND is_current
       AND state = 'approved' AND coalesce(data ->> 'fac_date', '') = '';
  END IF;
  UPDATE public.handover_batch_items SET spare_transferred_at = now(), updated_at = now()
   WHERE batch_id = b.id AND decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS') AND item_kind = 'spare';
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
    'handover_item_decide_om(uuid,text,text,jsonb,jsonb)',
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
  FOREACH t IN ARRAY ARRAY['handover_dlp_alerts'] LOOP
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
-- One handover door only: the folded Batch Handover family
-- (its second settings key, doors, dispatchers and aliases) is deleted. Its unique behaviour lives in the one om.handover
-- door above: spare/site lines in handover_items_add, FAC/legacy sign-off
-- + critical-snag + dossier gates in handover_item_decide_om, and PAC DLP
-- register / operational transfer / FAC contract + retention release in
-- handover_batch_finalize. Only the shared columns and guards remain:
-- =====================================================================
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


-- =====================================================================
-- Deduplication vs #4466 (999721) + items 15/16/17/33 (2026-12-26):
-- the folded O&M core block that used to end this migration redefined
-- the om.core setting, om_core_* / om_handover_batch_* /
-- om_custody_for_site doors, the om_custody_current view and the
-- append-only guards. Every one of those definitions is owned once by
-- #4466 migration 999721, which merges before this carrier, so the
-- duplicate block is deleted here; this carrier keeps only its own
-- PAC/DLP/FAC/Batch expansion (the one om.handover door
-- over the one handover_batches / handover_batch_items /
-- handover_dossiers / custody_transfers table set). No table, door or
-- vocabulary of this carrier is lost: no API file of #4481 called the
-- deleted om.core doors (they live in #4466).
-- =====================================================================

-- Item 33: readiness_record_id is mandatory at create/finalize and the
-- guard below refuses any link that is not a readiness_handover register
-- record. No parallel readiness table; checklist/Go-No-Go/hypercare state
-- lives on the batch row.
CREATE OR REPLACE FUNCTION public.handover_readiness_link_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.readiness_record_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.register_records r
        WHERE r.id = NEW.readiness_record_id AND r.register_key = 'readiness_handover') THEN
    RAISE EXCEPTION 'readiness_record_id must reference a readiness_handover register record'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.handover_readiness_link_guard() FROM PUBLIC;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_handover_batches_readiness_link' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_handover_batches_readiness_link
      BEFORE INSERT OR UPDATE OF readiness_record_id ON public.handover_batches
      FOR EACH ROW EXECUTE FUNCTION public.handover_readiness_link_guard();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_handover_dossiers_readiness_link' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_handover_dossiers_readiness_link
      BEFORE INSERT OR UPDATE OF readiness_record_id ON public.handover_dossiers
      FOR EACH ROW EXECUTE FUNCTION public.handover_readiness_link_guard();
  END IF;
END $$;

-- Item 17: asset_lifecycle_id was added in the expansion block above
-- and is written by both item doors; handover items link to the real
-- asset row, not only to a free-text entity reference.

-- Item 15: BIM/IFC is a signed engineering document inside the frozen
-- handover dossier manifest/links, never a parallel BIM table. A
-- BIM_IFC entry must carry its SHA-256, a version, and the sniffed
-- IFC header bytes (ISO-10303-21, hex 49534f2d31303330332d3231);
-- freezing the dossier freezes the BIM entry with it.
CREATE OR REPLACE FUNCTION public.handover_dossier_bim_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE entry jsonb;
BEGIN
  FOR entry IN
    SELECT e FROM jsonb_array_elements(coalesce(NEW.manifest, '[]'::jsonb)) e
    UNION ALL
    SELECT e FROM jsonb_array_elements(coalesce(NEW.links, '[]'::jsonb)) e
  LOOP
    IF upper(coalesce(entry ->> 'kind', '')) = 'BIM_IFC' THEN
      IF coalesce(entry ->> 'sha256', '') !~ '^[0-9a-f]{64}$'
         OR nullif(btrim(coalesce(entry ->> 'version', '')), '') IS NULL
         OR nullif(btrim(coalesce(entry ->> 'signed_by', NEW.signed_by, '')), '') IS NULL
         OR lower(coalesce(entry ->> 'header_hex', '')) NOT LIKE '49534f2d31303330332d3231%' THEN
        RAISE EXCEPTION 'BIM_IFC dossier entry needs sha256, version, signed_by and the ISO-10303-21 header sniff'
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.handover_dossier_bim_guard() FROM PUBLIC;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_handover_dossiers_bim' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_handover_dossiers_bim
      BEFORE INSERT OR UPDATE ON public.handover_dossiers
      FOR EACH ROW EXECUTE FUNCTION public.handover_dossier_bim_guard();
  END IF;
END $$;

-- Item 16: asset State Machine on the existing asset_lifecycle.status
-- vocabulary (planned / in_service / under_maintenance /
-- warranty_claim / retired / disposed). Illegal jumps are refused in
-- the database, disposed is terminal, and retirement/disposal is
-- refused while a handover item for the asset is still PENDING or
-- accepted with custody not yet transferred (open custody).
CREATE OR REPLACE FUNCTION public.asset_lifecycle_state_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE allowed boolean;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  allowed := CASE OLD.status
    WHEN 'planned'           THEN NEW.status IN ('in_service', 'retired')
    WHEN 'in_service'        THEN NEW.status IN ('under_maintenance', 'warranty_claim', 'retired')
    WHEN 'under_maintenance' THEN NEW.status IN ('in_service', 'warranty_claim', 'retired')
    WHEN 'warranty_claim'    THEN NEW.status IN ('in_service', 'under_maintenance', 'retired')
    WHEN 'retired'           THEN NEW.status IN ('disposed')
    ELSE false END;
  IF NOT allowed THEN
    RAISE EXCEPTION 'illegal asset lifecycle transition % -> %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status IN ('retired', 'disposed') AND to_regclass('public.handover_batch_items') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.handover_batch_items i
                  WHERE (i.decision = 'PENDING'
                         OR (i.decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')
                             AND coalesce(i.custody_status, 'RETAINED') <> 'TRANSFERRED'))
                    AND ((i.entity_type = 'ASSET' AND i.entity_id IN (OLD.asset_ref, OLD.code))
                         OR i.asset_lifecycle_id = OLD.id)) THEN
    RAISE EXCEPTION 'asset cannot retire or be disposed with a pending handover item or open custody'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.asset_lifecycle_state_guard() FROM PUBLIC;
DO $$ BEGIN
  IF to_regclass('public.asset_lifecycle') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_asset_lifecycle_state' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_asset_lifecycle_state
      BEFORE UPDATE OF status ON public.asset_lifecycle
      FOR EACH ROW EXECUTE FUNCTION public.asset_lifecycle_state_guard();
  END IF;
END $$;

-- REL-23 closure (same final definitions as 12821_om_handover_unify, appended
-- here so a fresh install in byte order ends with them; 12821 is the
-- guarded forward path).
-- REL-23 (12821): one handover state machine. The 999722 family
-- (OPEN -> DECIDED/CLOSED) is canonical; legacy 999721 statuses are
-- mapped onto it, the DLP tick covers every decided PAC batch however
-- it was confirmed, and finalize gains the 999721 rules that were not
-- yet in it: zero open critical snags for FAC and a frozen dossier
-- hash per accepted item. DLP months/alert days read om.handover only
-- (REL-12 single source).
SELECT set_config('app.migration', '12821', true);

-- Legacy status mapping: CONFIRMED was the 999721 terminal state for a
-- decided batch; SUBMITTED_TO_OM was its open state.
UPDATE public.handover_batches SET status = 'DECIDED', updated_at = now()
 WHERE status = 'CONFIRMED' AND trigger_type IN ('PAC', 'HOTO');
UPDATE public.handover_batches SET status = 'CLOSED', updated_at = now()
 WHERE status = 'CONFIRMED' AND trigger_type IN ('FAC', 'LEGACY_HOTO_BACKFILL');
UPDATE public.handover_batches SET status = 'OPEN', updated_at = now()
 WHERE status IN ('SUBMITTED_TO_OM', 'open');
UPDATE public.handover_batches SET status = 'DECIDED', updated_at = now()
 WHERE status = 'decided';

-- DLP tick: DECIDED and any not-yet-mapped CONFIRMED PAC batch alike,
-- so every PAC batch with DLP end inside an alert threshold gets a row.
CREATE OR REPLACE FUNCTION public.om_dlp_alerts_tick() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_handover_cfg(); b public.handover_batches%ROWTYPE;
  th int; days int; n int := 0; u uuid;
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean THEN RETURN 0; END IF;
  FOR b IN SELECT * FROM public.handover_batches
            WHERE status IN ('DECIDED', 'CONFIRMED') AND trigger_type = 'PAC'
              AND dlp_end IS NOT NULL AND dlp_end >= public.cal_today()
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

-- FAC zero-critical-snags + dossier-hash freeze, enforced at the one
-- transition into DECIDED/CLOSED so no door can bypass them. The
-- snag count reads the snags register of the batch site/discipline
-- (the same source handover_item_decide_om gates on); the dossier
-- hash is stamped on the frozen dossier when it is missing.
CREATE OR REPLACE FUNCTION public.handover_finalize_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE crit int;
BEGIN
  IF OLD.status = 'OPEN' AND NEW.status IN ('DECIDED', 'CLOSED') THEN
    IF NEW.trigger_type = 'FAC' THEN
      SELECT count(*) INTO crit FROM public.snags s
       WHERE s.site_id = NEW.site_id AND s.scope = NEW.scope
         AND upper(coalesce(s.severity, '')) = 'CRITICAL'
         AND s.status IN ('open', 'fix_uploaded', 'in_review');
      IF crit > 0 THEN
        PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
          'FAC is blocked while ' || crit || ' critical snags are open on this site.'));
      END IF;
    END IF;
    UPDATE public.handover_dossiers d
       SET dossier_hash = encode(sha256(convert_to(
             coalesce(d.snapshot::text, '') || ':' || d.batch_id::text || ':' || d.version::text,
             'UTF8')), 'hex')
     WHERE d.batch_id = NEW.id AND d.dossier_hash IS NULL;
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'handover_finalize_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER handover_finalize_guard
      BEFORE UPDATE OF status ON public.handover_batches
      FOR EACH ROW EXECUTE FUNCTION public.handover_finalize_guard();
  END IF;
END $$;

-- Registry: om.handover is the one DLP/hypercare source (REL-12);
-- its screen is the REL-11 om tab section.
UPDATE public.settings_registry
   SET screen = '/admin/settings/om/handover-dlp',
       editor = coalesce(editor, '{}'::jsonb)
         || jsonb_build_object('control', 'om', 'section', 'om/handover-dlp'),
       updated_at = now()
 WHERE key = 'om.handover';
