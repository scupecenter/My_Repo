-- 999726: O&M PR7/8 folded carrier -- FAC/O&M recommendation/Delivery
-- financial approval/retention release, contractor access withdrawal, DLP
-- routing with origin_project_id and asset_id -> warehouse_serials,
-- CAPEX/OPEX, contractual spare parts inside the one Warehouse and material
-- reconciliation (Ahmed, Coding priority 1, 2026-12-26).
-- Folds #4475 (999727) and #4474 (999730) into the one 999726 carrier
-- without duplication; those duplicates close only after this carrier
-- merges with a 100% no-loss proof. 999726 verified free on main
-- ab8e521fad8e tree, in migration-reservations.md and in open O&M PRs
-- #4461-#4475 file lists on 2026-12-26. No parallel table/register/engine,
-- FORCE RLS, no trigger dropped, no baseline weakening, can_execute hard
-- false (HITL). Mirror: db/sql/999726_om_fac_spare_reconciliation.sql
-- (byte-identical; check-mirrors.sh enforces it).
-- 999726: O&M 7/8 -- FAC-linked retention release over pmo_contracts
-- contract_role, DLP fault routing to the executing contractor, CAPEX/OPEX,
-- final account, bonds and asset capitalization over warehouse_serials
-- lifecycle/replaced_by (Ahmed, Coding priority 1, 2026-12-26).
--
-- Built only over the existing tables/registers, no parallel table, register
-- or engine, following the #4452 payment-milestone pattern (999997):
--   * pmo_contracts gains contract_role ('delivery' | 'om' | 'supply' |
--     'other', default 'delivery'), cost_class (capex/opex; delivery/supply
--     default CAPEX, om default OPEX in the API rules), retention_pct,
--     fac_ref/fac_date, bond_kind/bond_amount/bond_expiry_date/
--     bond_released_date, final_account_amount/final_account_date and
--     om_contract_id (the O&M contract a delivery contract hands over to).
--   * A retention release / final account is an existing Invoices register
--     record (new InvoiceKind values RetentionRelease / FinalAccount)
--     carrying the existing contract_id link (999997) plus fac_ref/fac_date/
--     cost_class; the API validates it against the delivery contract's FAC
--     and retention held and emits deduped through the one
--     automation_emit_event Outbox (finance/fac_retention_release,
--     finance/fac_final_account).
--   * A DLP fault is a warranty_dlp claim (new contract_id field) routed to
--     the executing (delivery) contractor; its corrective work order carries
--     dlp_contract_id and the same contractor (999999 effect inherits it).
--   * warehouse_serials gains lifecycle_state, replaced_by_serial_id
--     (self link), capitalized_at/capitalized_value and cost_class.
-- Optional from Settings: finance_hub.om_fac_retention (default OFF, fields
-- inert, nothing validated or emitted). When ON, the API and the two guard
-- triggers below refuse: an O&M contract releasing retention/bond alone, a
-- delivery contract closing without an O&M contract, a release before FAC
-- or above the retention held, a DLP fault routed away from the executing
-- contractor, a final account before FAC/bond settlement, and a replaced /
-- capitalized serial that breaks its lifecycle. can_execute stays hard
-- false (HITL). Only ui_features_seed()/ui_features_validate() are patched
-- in place (idempotent, anchors checked, written to survive the 999997
-- finance_hub patch, which replays after this number). No new table, no
-- permission change. Contract 0.15.999726.
-- Mirror: db/sql/999726_om_fac_retention_final_account.sql (byte-identical;
-- check-mirrors.sh enforces it).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE src text; blk text := $blk$
      IF s ? 'om_fac_retention' AND jsonb_typeof(s -> 'om_fac_retention') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/finance_hub/om_fac_retention', 'invalid', 'On or off.');
      END IF;
$blk$;
BEGIN
  src := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('om_fac_retention' IN src) = 0 THEN
    IF position('"block_payment": false' IN src) > 0 THEN
      src := replace(src, '"block_payment": false',
        '"block_payment": false, "om_fac_retention": false');
    ELSIF position('"block_payment": true' IN src) > 0 THEN
      src := replace(src, '"block_payment": true',
        '"block_payment": true, "om_fac_retention": false');
    ELSE
      RAISE EXCEPTION 'ui_features_seed(): the finance_hub block_payment seed is missing';
    END IF;
    EXECUTE src;
  END IF;
  src := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('om_fac_retention' IN src) = 0 THEN
    IF position('''settle_warn_days'', ''aging_days'',' IN src) = 0
       OR position(E'      IF s ? ''settle_warn_days'' THEN' IN src) = 0 THEN
      RAISE EXCEPTION 'ui_features_validate(): the finance_hub block is missing';
    END IF;
    -- Insert after aging_days so the 999997 anchor
    -- ('match_tolerance_pct', 'block_payment') stays intact for its replay.
    src := replace(src, '''settle_warn_days'', ''aging_days'',',
      '''settle_warn_days'', ''aging_days'', ''om_fac_retention'',');
    src := replace(src, E'      IF s ? ''settle_warn_days'' THEN', blk || E'      IF s ? ''settle_warn_days'' THEN');
    EXECUTE src;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

-- ------------------------------------------------------------ pmo_contracts
ALTER TABLE public.pmo_contracts
  ADD COLUMN IF NOT EXISTS contract_role text NOT NULL DEFAULT 'delivery',
  ADD COLUMN IF NOT EXISTS cost_class text,
  ADD COLUMN IF NOT EXISTS retention_pct numeric(5, 2),
  ADD COLUMN IF NOT EXISTS fac_ref text,
  ADD COLUMN IF NOT EXISTS fac_date date,
  ADD COLUMN IF NOT EXISTS bond_kind text,
  ADD COLUMN IF NOT EXISTS bond_amount numeric(19, 2),
  ADD COLUMN IF NOT EXISTS bond_expiry_date date,
  ADD COLUMN IF NOT EXISTS bond_released_date date,
  ADD COLUMN IF NOT EXISTS final_account_amount numeric(19, 2),
  ADD COLUMN IF NOT EXISTS final_account_date date,
  ADD COLUMN IF NOT EXISTS om_contract_id uuid REFERENCES public.pmo_contracts (id) ON DELETE SET NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_contracts_contract_role_check') THEN
    ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_contract_role_check
      CHECK (contract_role IN ('delivery', 'om', 'supply', 'other'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_contracts_cost_class_check') THEN
    ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_cost_class_check
      CHECK (cost_class IS NULL OR cost_class IN ('capex', 'opex'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_contracts_retention_pct_check') THEN
    ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_retention_pct_check
      CHECK (retention_pct IS NULL OR (retention_pct >= 0 AND retention_pct <= 100));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_contracts_bond_kind_check') THEN
    ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_bond_kind_check
      CHECK (bond_kind IS NULL OR bond_kind IN ('performance', 'advance_payment', 'retention', 'other'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_contracts_bond_amount_check') THEN
    ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_bond_amount_check
      CHECK (bond_amount IS NULL OR bond_amount >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_contracts_final_account_amount_check') THEN
    ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_final_account_amount_check
      CHECK (final_account_amount IS NULL OR final_account_amount >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_contracts_om_contract_not_self_check') THEN
    ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_om_contract_not_self_check
      CHECK (om_contract_id IS NULL OR om_contract_id <> id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS pmo_contracts_role_idx ON public.pmo_contracts (contract_role, state);
CREATE INDEX IF NOT EXISTS pmo_contracts_om_contract_idx ON public.pmo_contracts (om_contract_id);

-- --------------------------------------------------------- warehouse_serials
ALTER TABLE public.warehouse_serials
  ADD COLUMN IF NOT EXISTS lifecycle_state text,
  ADD COLUMN IF NOT EXISTS replaced_by_serial_id uuid REFERENCES public.warehouse_serials (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS capitalized_at timestamptz,
  ADD COLUMN IF NOT EXISTS capitalized_value numeric(19, 2),
  ADD COLUMN IF NOT EXISTS cost_class text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_serials_lifecycle_check') THEN
    ALTER TABLE public.warehouse_serials ADD CONSTRAINT warehouse_serials_lifecycle_check
      CHECK (lifecycle_state IS NULL OR lifecycle_state IN
        ('in_stock', 'dispatched', 'installed', 'in_service', 'replaced', 'retired', 'disposed'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_serials_replaced_by_check') THEN
    ALTER TABLE public.warehouse_serials ADD CONSTRAINT warehouse_serials_replaced_by_check
      CHECK (replaced_by_serial_id IS NULL OR replaced_by_serial_id <> id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_serials_capitalized_value_check') THEN
    ALTER TABLE public.warehouse_serials ADD CONSTRAINT warehouse_serials_capitalized_value_check
      CHECK (capitalized_value IS NULL OR capitalized_value >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_serials_cost_class_check') THEN
    ALTER TABLE public.warehouse_serials ADD CONSTRAINT warehouse_serials_cost_class_check
      CHECK (cost_class IS NULL OR cost_class IN ('capex', 'opex'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS warehouse_serials_lifecycle_idx
  ON public.warehouse_serials (lifecycle_state) WHERE lifecycle_state IS NOT NULL;
CREATE INDEX IF NOT EXISTS warehouse_serials_replaced_by_idx
  ON public.warehouse_serials (replaced_by_serial_id) WHERE replaced_by_serial_id IS NOT NULL;

-- ------------------------------------------------------------- register kinds
-- Retention release / final account over the existing Invoices register: a
-- kind, not a new register (the IPC pattern of 999997).
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('InvoiceKind', 'RetentionRelease', 'Retention release (FAC)', 'تحرير الاحتجاز (FAC)', 60),
  ('InvoiceKind', 'FinalAccount', 'Final account', 'الحساب النهائي', 70)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('CostClass', 'Cost class (CAPEX/OPEX)', 'تصنيف التكلفة (CAPEX/OPEX)', false, 'pending', false,
   'Capital or operating expenditure (O&M 7/8, 999726).')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('CostClass', 'capex', 'CAPEX', 'نفقات رأسمالية (CAPEX)', 10),
  ('CostClass', 'opex', 'OPEX', 'نفقات تشغيلية (OPEX)', 20)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- The optional link fields on the existing registers (form is generated).
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('invoices', 'fac_ref',    'FAC reference',        'مرجع FAC',              'text',      false, false, false, NULL, true,  'FAC retention', 180, NULL),
  ('invoices', 'fac_date',   'FAC date',             'تاريخ FAC',             'date',      false, true,  false, NULL, true,  'FAC retention', 190, NULL),
  ('invoices', 'cost_class', 'Cost class',           'تصنيف التكلفة',         'list_code', false, false, false, NULL, true,  'FAC retention', 200, 'CostClass'),
  ('warranty_dlp', 'contract_id', 'Delivery contract (id)', 'عقد التنفيذ (المعرف)', 'text', false, false, false, NULL, false, 'Links', 135, NULL),
  ('corrective_work_orders', 'dlp_contract_id', 'DLP delivery contract (id)', 'عقد تنفيذ DLP (المعرف)', 'text', false, false, false, NULL, false, 'Contract', 169, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- ------------------------------------------------------------------- guards
CREATE OR REPLACE FUNCTION public.om_fac_retention_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(
    (public.ui_features_json() -> 'sections' -> 'finance_hub' ->> 'om_fac_retention')::boolean,
    false)
$$;

-- Delivery never closes without O&M; O&M never releases a bond alone; a bond
-- releases only after FAC; the final account settles only after FAC with the
-- bond released (or no bond held). Inert while the Settings switch is OFF.
CREATE OR REPLACE FUNCTION public.pmo_contract_om_fac_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.om_fac_retention_enabled() THEN RETURN NEW; END IF;
  IF NEW.state = 'closed' AND OLD.state IS DISTINCT FROM 'closed'
     AND NEW.contract_role = 'delivery' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.pmo_contracts o
       WHERE o.contract_role = 'om'
         AND o.state IN ('awarded', 'active', 'suspended', 'renewal_pending', 'expired', 'closed')
         AND (o.id = NEW.om_contract_id
              OR (NEW.site_id IS NOT NULL AND o.site_id = NEW.site_id)
              OR (NEW.project_label IS NOT NULL AND o.project_label = NEW.project_label))
    ) THEN
      RAISE EXCEPTION 'delivery_close_without_om: delivery contract % cannot close without an O&M contract to hand over to', NEW.contract_ref;
    END IF;
  END IF;
  IF NEW.bond_released_date IS NOT NULL
     AND NEW.bond_released_date IS DISTINCT FROM OLD.bond_released_date THEN
    IF NEW.contract_role = 'om' THEN
      RAISE EXCEPTION 'om_cannot_release_alone: O&M contract % cannot release a bond alone; the bond releases on the delivery contract against FAC', NEW.contract_ref;
    END IF;
    IF NEW.fac_date IS NULL OR NEW.bond_released_date < NEW.fac_date THEN
      RAISE EXCEPTION 'bond_release_before_fac: contract % releases its bond only after FAC', NEW.contract_ref;
    END IF;
  END IF;
  IF NEW.final_account_date IS NOT NULL
     AND NEW.final_account_date IS DISTINCT FROM OLD.final_account_date THEN
    IF NEW.fac_date IS NULL THEN
      RAISE EXCEPTION 'final_account_before_fac: contract % settles its final account only after FAC', NEW.contract_ref;
    END IF;
    IF coalesce(NEW.bond_amount, 0) > 0 AND NEW.bond_released_date IS NULL THEN
      RAISE EXCEPTION 'bond_not_released: contract % settles its final account only after the bond is released', NEW.contract_ref;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'pmo_contract_om_fac_guard_tg' AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER pmo_contract_om_fac_guard_tg BEFORE UPDATE ON public.pmo_contracts FOR EACH ROW EXECUTE FUNCTION public.pmo_contract_om_fac_guard()';
  END IF;
END $$;

-- Serial lifecycle: a replaced serial names a same-item replacement (never
-- itself); capitalization is a CAPEX act on an installed/in-service serial.
-- Inert while the Settings switch is OFF.
CREATE OR REPLACE FUNCTION public.warehouse_serial_lifecycle_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE replacement_item uuid;
BEGIN
  IF NOT public.om_fac_retention_enabled() THEN RETURN NEW; END IF;
  IF NEW.lifecycle_state = 'replaced' AND NEW.replaced_by_serial_id IS NULL THEN
    RAISE EXCEPTION 'serial_replaced_by_required: serial % is replaced and names no replacement', NEW.serial_no;
  END IF;
  IF NEW.replaced_by_serial_id IS NOT NULL THEN
    IF NEW.lifecycle_state NOT IN ('replaced', 'retired') THEN
      RAISE EXCEPTION 'serial_replaced_lifecycle: serial % with replaced_by_serial_id is replaced (or retired)', NEW.serial_no;
    END IF;
    SELECT item_id INTO replacement_item FROM public.warehouse_serials
     WHERE id = NEW.replaced_by_serial_id;
    IF replacement_item IS NULL OR replacement_item <> NEW.item_id THEN
      RAISE EXCEPTION 'serial_replacement_item_mismatch: the replacement of serial % is the same warehouse item', NEW.serial_no;
    END IF;
  END IF;
  IF NEW.capitalized_at IS NOT NULL THEN
    IF NEW.lifecycle_state NOT IN ('installed', 'in_service') THEN
      RAISE EXCEPTION 'serial_capitalize_lifecycle: only an installed / in-service serial is capitalized (%)', NEW.serial_no;
    END IF;
    IF NEW.cost_class IS NOT NULL AND NEW.cost_class <> 'capex' THEN
      RAISE EXCEPTION 'serial_capitalize_capex: asset capitalization is CAPEX (%)', NEW.serial_no;
    END IF;
    IF NEW.capitalized_value IS NULL THEN
      RAISE EXCEPTION 'serial_capitalize_value: capitalized serial % carries capitalized_value', NEW.serial_no;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'warehouse_serial_lifecycle_guard_tg' AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER warehouse_serial_lifecycle_guard_tg BEFORE INSERT OR UPDATE ON public.warehouse_serials FOR EACH ROW EXECUTE FUNCTION public.warehouse_serial_lifecycle_guard()';
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_fac_retention_enabled()',
    'pmo_contract_om_fac_guard()',
    'warehouse_serial_lifecycle_guard()'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
END $$;

-- 999726_spare_parts_material_reconciliation: contractual spare parts and material
-- reconciliation inside the existing Warehouse, Contract Quantities (BOQ), movements,
-- serials, lots, audit and Outbox engines. No parallel spare-parts register or stock copy.
-- Mirror: db/sql/999726_spare_parts_material_reconciliation.sql (kept byte-identical).
--
-- WHAT THIS CHANGES
--   * Setting `om.spare_parts` = {"version":0,"enabled":false,
--     "require_contract":true,"require_site":false,"low_stock_alert":true}.
--     OFF by default; while off every spare-parts door refuses (fail closed).
--     Changed only through admin_save_om_spare_parts (System Admin, reason,
--     step-up, If-Match, audited), declared in settings_registry and guarded.
--   * warehouse_items gains spare identity only: is_spare, part_number,
--     criticality, min_stock, max_stock, reorder_point, lead_time_days.
--     Existing rows stay is_spare=false; nothing is reclassified silently.
--   * contract_boq gains material_class, contract_id, site_id and discipline
--     fields, so a BOQ line can state that it is a contractual spare for one
--     pmo_contracts row, site and discipline. Existing lines stay unclassified.
--   * warehouse_spare_allocations is the custody allocation over the existing
--     item/contract/site/project identities. It stores allocated, reserved,
--     consumed, returned and damaged quantities and the owning unit
--     (DELIVERY or OM); physical stock remains derived from wh_movements,
--     warehouse_site_qty, warehouse_serials and wh_movement_lots.
--   * warehouse_spare_transfers is append-only custody history. A transfer is
--     atomic, carries trigger_type PAC/HOTO/FAC/LEGACY_HOTO_BACKFILL, a signed
--     reference and a reason, and moves only the accepted quantity. A partial
--     transfer splits the allocation; the rejected remainder stays DELIVERY.
--   * Material reconciliation is derived live from BOQ, posted receipts,
--     issues and returns, warehouse_site_qty.installed, allocations and
--     consumption. Finalizing freezes one immutable snapshot and its lines in
--     warehouse_material_reconciliations/_lines; it never rewrites movements.
--   * Every write is audited and emitted through automation_emit_event, the one
--     existing Outbox intake. Identifiers and quantities only.
--
-- GRANTS (complete and disclosed; nothing else is granted)
--   * pmis_definer: SELECT/INSERT/UPDATE on allocations and reconciliations;
--     SELECT/INSERT on transfers and reconciliation lines; EXECUTE on doors.
--   * pmis_reset_owner: SELECT/DELETE on the four new tables (project data).
--   * sham_app/pmis_app when present: EXECUTE on doors only, no table grant.
--     All four tables have ENABLE + FORCE RLS and a definer-only policy, plus
--     restrictive project isolation on the site-bound tables.
-- 999726 verified free on main ab8e521fad8e, in migration-reservations.md and
-- among feat/om* branches on 2026-12-26. It sorts after 999711 and before the
-- 9997 policy sweep / 9998 definer patch in lexicographic order. Additive and
-- safe to repeat. No trigger is dropped and no baseline or guard is weakened.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------- setting
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.spare_parts',
        '{"version": 0, "enabled": false, "require_contract": true, "require_site": false, "low_stock_alert": true}'::jsonb,
        'O&M spare parts (999726): switch (off by default), contract/site requirements and low-stock alerts. Changed only through admin_save_om_spare_parts.',
        now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_spare_parts' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_spare_parts BEFORE INSERT ON public.settings FOR EACH ROW
      WHEN (NEW.key = 'om.spare_parts') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_spare_parts_update' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_spare_parts_update BEFORE UPDATE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.spare_parts' OR NEW.key = 'om.spare_parts') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_spare_parts_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_spare_parts_delete BEFORE DELETE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.spare_parts') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.spare_parts', 'data', 'object',
   '{"version": 0, "enabled": false, "require_contract": true, "require_site": false, "low_stock_alert": true}'::jsonb,
   'admin_save_om_spare_parts', '/warehouse',
   'O&M spare parts (999726): switch (off by default), contract/site requirements, low-stock alerts.',
   'spare parts (999726): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","require_contract","require_site","low_stock_alert"]}'::jsonb,
   '{"control":"json","section":"warehouse/spare-parts","label_en":"Spare parts","label_ar":"قطع الغيار","order":119}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/warehouse","en":"Warehouse spare parts and material reconciliation","ar":"قطع الغيار وتسوية المواد في المخزن"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- item + BOQ identity
ALTER TABLE public.warehouse_items
  ADD COLUMN IF NOT EXISTS is_spare boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS part_number text,
  ADD COLUMN IF NOT EXISTS criticality text,
  ADD COLUMN IF NOT EXISTS min_stock numeric(14,3),
  ADD COLUMN IF NOT EXISTS max_stock numeric(14,3),
  ADD COLUMN IF NOT EXISTS reorder_point numeric(14,3),
  ADD COLUMN IF NOT EXISTS lead_time_days integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_items_spare_criticality_check') THEN
    ALTER TABLE public.warehouse_items ADD CONSTRAINT warehouse_items_spare_criticality_check
      CHECK (criticality IS NULL OR criticality IN ('critical','major','minor'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_items_spare_levels_check') THEN
    ALTER TABLE public.warehouse_items ADD CONSTRAINT warehouse_items_spare_levels_check
      CHECK ((min_stock IS NULL OR min_stock >= 0) AND (max_stock IS NULL OR max_stock >= 0)
         AND (reorder_point IS NULL OR reorder_point >= 0)
         AND (min_stock IS NULL OR max_stock IS NULL OR max_stock >= min_stock)
         AND (lead_time_days IS NULL OR lead_time_days >= 0));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS warehouse_items_spare_idx
  ON public.warehouse_items (is_spare, criticality) WHERE is_spare;

INSERT INTO public.register_fields
  (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('contract_boq', 'material_class', 'Material Class', 'تصنيف المادة', 'list', false, false, false,
   '["Project material", "Spare part", "Consumable", "Tool"]'::jsonb, true, 'Links', 130),
  ('contract_boq', 'contract_id', 'Contract', 'العقد', 'text', false, false, false, NULL, false, 'Contract', 135),
  ('contract_boq', 'site_id', 'Site', 'الموقع', 'text', false, false, false, NULL, false, 'Links', 140),
  ('contract_boq', 'discipline', 'Discipline', 'التخصص', 'list', false, false, false,
   '["CW", "TE", "POWER", "FIBER", "FULL_SITE"]'::jsonb, true, 'Links', 150)
ON CONFLICT (register_key, code) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.warehouse_spare_allocations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id        uuid NOT NULL REFERENCES public.warehouse_items (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  contract_id    uuid REFERENCES public.pmo_contracts (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  site_id        uuid,
  region_id      integer,
  project_id     uuid REFERENCES public.projects (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  discipline     text NOT NULL DEFAULT 'FULL_SITE'
                 CHECK (discipline IN ('CW','TE','POWER','FIBER','FULL_SITE')),
  owning_unit    text NOT NULL DEFAULT 'DELIVERY' CHECK (owning_unit IN ('DELIVERY','OM')),
  allocated_qty  numeric(14,3) NOT NULL CHECK (allocated_qty > 0),
  reserved_qty   numeric(14,3) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  consumed_qty   numeric(14,3) NOT NULL DEFAULT 0 CHECK (consumed_qty >= 0),
  returned_qty   numeric(14,3) NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  damaged_qty    numeric(14,3) NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
  transferred_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (transferred_qty >= 0),
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  version        integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT warehouse_spare_allocations_site_fkey
    FOREIGN KEY (site_id, region_id) REFERENCES public.sites (id, region_id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT warehouse_spare_allocations_site_region_check
    CHECK ((site_id IS NULL AND region_id IS NULL) OR (site_id IS NOT NULL AND region_id IS NOT NULL)),
  CONSTRAINT warehouse_spare_allocations_quantities_check
    CHECK (reserved_qty + consumed_qty + damaged_qty + transferred_qty <= allocated_qty + returned_qty)
);
CREATE UNIQUE INDEX IF NOT EXISTS warehouse_spare_allocations_active_key
  ON public.warehouse_spare_allocations
     (item_id, coalesce(contract_id::text,''), coalesce(site_id::text,''),
      discipline, owning_unit)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS warehouse_spare_allocations_site_idx
  ON public.warehouse_spare_allocations (site_id, owning_unit, status);
CREATE INDEX IF NOT EXISTS warehouse_spare_allocations_contract_idx
  ON public.warehouse_spare_allocations (contract_id, status);
CREATE INDEX IF NOT EXISTS warehouse_spare_allocations_project_idx
  ON public.warehouse_spare_allocations (project_id, status);
COMMENT ON TABLE public.warehouse_spare_allocations IS
  '999726: contractual spare custody allocation over Warehouse items; physical stock stays derived from movements.';

CREATE TABLE IF NOT EXISTS public.warehouse_spare_transfers (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  allocation_id     uuid NOT NULL REFERENCES public.warehouse_spare_allocations (id) ON DELETE RESTRICT,
  new_allocation_id uuid REFERENCES public.warehouse_spare_allocations (id) ON DELETE RESTRICT,
  site_id           uuid,
  region_id         integer,
  project_id        uuid,
  from_unit         text NOT NULL CHECK (from_unit IN ('DELIVERY','OM')),
  to_unit           text NOT NULL CHECK (to_unit IN ('DELIVERY','OM')),
  qty               numeric(14,3) NOT NULL CHECK (qty > 0),
  trigger_type      text NOT NULL CHECK (trigger_type IN ('PAC','HOTO','FAC','LEGACY_HOTO_BACKFILL')),
  reference         text NOT NULL CHECK (char_length(btrim(reference)) BETWEEN 1 AND 500),
  reason            text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 2000),
  actor_id          uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (from_unit <> to_unit)
);
CREATE INDEX IF NOT EXISTS warehouse_spare_transfers_allocation_idx
  ON public.warehouse_spare_transfers (allocation_id, created_at DESC);
COMMENT ON TABLE public.warehouse_spare_transfers IS
  '999726: append-only spare custody transfer history; accepted quantity only.';

CREATE TABLE IF NOT EXISTS public.warehouse_material_reconciliations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id       uuid,
  region_id     integer,
  project_id    uuid REFERENCES public.projects (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  contract_id   uuid REFERENCES public.pmo_contracts (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  discipline    text CHECK (discipline IS NULL OR discipline IN ('CW','TE','POWER','FIBER','FULL_SITE')),
  spare_only    boolean NOT NULL DEFAULT false,
  status        text NOT NULL DEFAULT 'final' CHECK (status IN ('final')),
  totals        jsonb NOT NULL DEFAULT '{}'::jsonb,
  variance_qty  numeric(14,3) NOT NULL DEFAULT 0,
  reason        text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 2000),
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT warehouse_material_reconciliations_site_fkey
    FOREIGN KEY (site_id, region_id) REFERENCES public.sites (id, region_id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT warehouse_material_reconciliations_site_region_check
    CHECK ((site_id IS NULL AND region_id IS NULL) OR (site_id IS NOT NULL AND region_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS warehouse_material_reconciliations_site_idx
  ON public.warehouse_material_reconciliations (site_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.warehouse_material_reconciliation_lines (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reconciliation_id uuid NOT NULL REFERENCES public.warehouse_material_reconciliations (id) ON DELETE RESTRICT,
  site_id          uuid,
  region_id        integer,
  project_id       uuid,
  item_id          uuid NOT NULL REFERENCES public.warehouse_items (id) ON DELETE RESTRICT,
  boq_qty          numeric(14,3) NOT NULL DEFAULT 0,
  ordered_qty      numeric(14,3) NOT NULL DEFAULT 0,
  received_qty     numeric(14,3) NOT NULL DEFAULT 0,
  issued_qty       numeric(14,3) NOT NULL DEFAULT 0,
  returned_qty     numeric(14,3) NOT NULL DEFAULT 0,
  installed_qty    numeric(14,3) NOT NULL DEFAULT 0,
  consumed_qty     numeric(14,3) NOT NULL DEFAULT 0,
  damaged_qty      numeric(14,3) NOT NULL DEFAULT 0,
  on_hand_qty      numeric(14,3) NOT NULL DEFAULT 0,
  spare_allocated_qty numeric(14,3) NOT NULL DEFAULT 0,
  spare_remaining_qty numeric(14,3) NOT NULL DEFAULT 0,
  variance_qty     numeric(14,3) NOT NULL DEFAULT 0,
  contractual_qty  numeric(14,3) NOT NULL DEFAULT 0,
  remaining_qty    numeric(14,3) NOT NULL DEFAULT 0,
  surplus_qty      numeric(14,3) NOT NULL DEFAULT 0,
  flags            jsonb NOT NULL DEFAULT '[]'::jsonb,
  UNIQUE (reconciliation_id, item_id)
);
CREATE INDEX IF NOT EXISTS warehouse_material_reconciliation_lines_item_idx
  ON public.warehouse_material_reconciliation_lines (item_id);

-- Immutable finalized snapshots and append-only transfers.
CREATE OR REPLACE FUNCTION public.om_spare_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_is_seeding() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  RAISE EXCEPTION 'spare parts history and finalized reconciliations are immutable'
    USING ERRCODE = 'insufficient_privilege';
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['warehouse_spare_transfers',
                           'warehouse_material_reconciliations',
                           'warehouse_material_reconciliation_lines'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger
                    WHERE tgname = 'b_' || t || '_immutable' AND NOT tgisinternal) THEN
      EXECUTE format(
        'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.om_spare_immutable()',
        'b_' || t || '_immutable', t);
    END IF;
  END LOOP;
END $$;

-- FORCE RLS, definer-only tables, restrictive project isolation where site-bound.
DO $$
DECLARE t text; roles text;
BEGIN
  FOREACH t IN ARRAY ARRAY['warehouse_spare_allocations','warehouse_spare_transfers',
                           'warehouse_material_reconciliations',
                           'warehouse_material_reconciliation_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
                     AND tablename=t AND policyname='rls_definer') THEN
      EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
    IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
       AND to_regprocedure('public.app_site_project_visible(uuid)') IS NOT NULL
       AND to_regprocedure('public.app_is_seeding()') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
                         AND tablename=t AND policyname='project_isolation') THEN
      SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
        FROM unnest(ARRAY['sham_app','pmis_app','sham_migrator','pmis_migrator',
                          'sham_reset_owner','pmis_reset_owner','sham_definer','pmis_definer',
                          'sham_identity_owner','pmis_identity_owner'])
             WITH ORDINALITY AS want(rolname, ord)
       WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname=want.rolname);
      IF roles IS NULL THEN
        RAISE EXCEPTION '999726: no application/owner role exists for project isolation';
      END IF;
      EXECUTE format(
        'CREATE POLICY project_isolation ON public.%I AS RESTRICTIVE FOR ALL TO %s '
        'USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() '
        'OR site_id IS NULL OR public.app_site_project_visible(site_id)) '
        'WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() '
        'OR site_id IS NULL OR public.app_site_project_visible(site_id))', t, roles);
    END IF;
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON public.warehouse_spare_allocations,
  public.warehouse_material_reconciliations TO pmis_definer;
GRANT SELECT, INSERT ON public.warehouse_spare_transfers,
  public.warehouse_material_reconciliation_lines TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, DELETE ON public.warehouse_spare_allocations, '
      || 'public.warehouse_spare_transfers, public.warehouse_material_reconciliations, '
      || 'public.warehouse_material_reconciliation_lines TO pmis_reset_owner';
  END IF;
END $$;

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION public.om_spare_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key='om.spare_parts';
  RETURN jsonb_build_object(
    'enabled', coalesce((v->>'enabled')::boolean,false),
    'require_contract', coalesce((v->>'require_contract')::boolean,true),
    'require_site', coalesce((v->>'require_site')::boolean,false),
    'low_stock_alert', coalesce((v->>'low_stock_alert')::boolean,true),
    'version', coalesce((v->>'version')::int,0));
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_spare_cfg();
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege';
  END IF;
  IF NOT (cfg->>'enabled')::boolean THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail','Spare parts are switched off in Settings.'));
  END IF;
  RETURN cfg;
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_actor_can(
  p_region integer, p_project uuid, p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  regs := public.wf_actor_regions('warehouse', p_action::"PermissionAction");
  IF regs IS NOT NULL THEN
    IF p_region IS NOT NULL AND NOT (p_region = ANY(regs)) THEN RETURN false; END IF;
    IF p_region IS NULL AND cardinality(regs)=0 THEN RETURN false; END IF;
  END IF;
  IF p_project IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.project_members pm
     WHERE pm.project_id=p_project AND pm.user_id=public.app_actor()) THEN
    RETURN false;
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_emit(
  p_event text, p_subject jsonb, p_dedupe text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE prior text := coalesce(current_setting('app.automation_emit',true),'');
BEGIN
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN RETURN; END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'),'')='' THEN RETURN; END IF;
  BEGIN
    PERFORM public.automation_emit_event('om_spare_parts', p_event, p_subject, p_dedupe);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.automation_event_outbox
      (source,event,subject,subject_key,dedupe_key,status,attempts,last_error,available_at)
    VALUES ('om_spare_parts',p_event,p_subject,
            public.automation_event_subject_key(p_subject,p_dedupe),p_dedupe,
            'pending',0,left(SQLERRM,500),now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END;
  PERFORM set_config('app.automation_emit',prior,true);
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_allocation_json(
  a public.warehouse_spare_allocations) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id',a.id,'item_id',a.item_id,'item_code',i.item_code,'item_name',i.name,
    'part_number',i.part_number,'criticality',i.criticality,'unit',i.unit,
    'contract_id',a.contract_id,'site_id',a.site_id,'region_id',a.region_id,
    'project_id',a.project_id,'discipline',a.discipline,'owning_unit',a.owning_unit,
    'allocated_qty',a.allocated_qty,'reserved_qty',a.reserved_qty,
    'consumed_qty',a.consumed_qty,'returned_qty',a.returned_qty,
    'damaged_qty',a.damaged_qty,'transferred_qty',a.transferred_qty,
    'remaining_qty',a.allocated_qty+a.returned_qty-a.consumed_qty-a.damaged_qty-a.transferred_qty,
    'available_qty',a.allocated_qty+a.returned_qty-a.reserved_qty-a.consumed_qty-a.damaged_qty-a.transferred_qty,
    'reorder_point',i.reorder_point,'min_stock',i.min_stock,'max_stock',i.max_stock,
    'lead_time_days',i.lead_time_days,
    'low_stock', i.reorder_point IS NOT NULL AND
      (a.allocated_qty+a.returned_qty-a.reserved_qty-a.consumed_qty-a.damaged_qty-a.transferred_qty) <= i.reorder_point,
    'status',a.status,'version',a.version,'created_at',a.created_at,'updated_at',a.updated_at)
  FROM public.warehouse_items i WHERE i.id=a.item_id
$$;

-- ---------------------------------------------------------------- settings doors
CREATE OR REPLACE FUNCTION public.om_spare_parts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key='om.spare_parts';
  RETURN public.om_spare_cfg() || jsonb_build_object(
    'updated_at',s.updated_at,'updated_by',s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_om_spare_parts(
  p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; before jsonb; after jsonb; kk text; errs jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'spare parts: System Admin only' USING ERRCODE='insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key='om.spare_parts' FOR UPDATE;
  cur := public.om_spare_cfg(); v := (cur->>'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('errors',public.reg_err_item('/','invalid','An object.')));
  END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled','require_contract','require_site','low_stock_alert') THEN
      errs := errs || public.reg_err_item('/'||kk,'unknown_key','Unknown key.');
    END IF;
  END LOOP;
  FOREACH kk IN ARRAY ARRAY['enabled','require_contract','require_site','low_stock_alert'] LOOP
    IF jsonb_typeof(p_config->kk) IS DISTINCT FROM 'boolean' THEN
      errs := errs || public.reg_err_item('/'||kk,'required','true or false.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs)>0 THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',errs));
  END IF;
  before := cur;
  INSERT INTO public.settings(key,value,description,updated_by,updated_at)
  VALUES ('om.spare_parts',jsonb_build_object(
      'version',v+1,'enabled',p_config->'enabled',
      'require_contract',p_config->'require_contract',
      'require_site',p_config->'require_site',
      'low_stock_alert',p_config->'low_stock_alert'),
    'O&M spare parts (999726): switch (off by default), contract/site requirements and low-stock alerts. Changed only through admin_save_om_spare_parts.',
    public.app_actor(),now())
  ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,
    updated_by=EXCLUDED.updated_by, updated_at=EXCLUDED.updated_at;
  after := public.om_spare_parts_json();
  PERFORM public.log_audit_write('om_spare_parts_settings_update','setting','om.spare_parts',
    before,after-'updated_at'-'updated_by',btrim(p_reason));
  RETURN after;
END $$;

-- ---------------------------------------------------------------- allocation doors
CREATE OR REPLACE FUNCTION public.om_spare_allocations_json(p_filters jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_spare_cfg(); rows jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege';
  END IF;
  IF NOT (cfg->>'enabled')::boolean THEN
    RETURN jsonb_build_object('enabled',false,'items','[]'::jsonb,'total',0);
  END IF;
  SELECT coalesce(jsonb_agg(public.om_spare_allocation_json(a)
                            ORDER BY a.owning_unit,a.created_at,a.id),'[]'::jsonb)
    INTO rows
    FROM public.warehouse_spare_allocations a
   WHERE a.status='active'
     AND (nullif(p_filters->>'site_id','') IS NULL OR a.site_id=(p_filters->>'site_id')::uuid)
     AND (nullif(p_filters->>'contract_id','') IS NULL OR a.contract_id=(p_filters->>'contract_id')::uuid)
     AND (nullif(p_filters->>'project_id','') IS NULL OR a.project_id=(p_filters->>'project_id')::uuid)
     AND (nullif(p_filters->>'owning_unit','') IS NULL OR a.owning_unit=p_filters->>'owning_unit')
     AND (nullif(p_filters->>'discipline','') IS NULL OR a.discipline=p_filters->>'discipline')
     AND public.om_spare_actor_can(a.region_id,a.project_id,'view');
  RETURN jsonb_build_object('enabled',true,'items',rows,
    'total',jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_allocation_save(
  p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_spare_require_enabled();
  a public.warehouse_spare_allocations%ROWTYPE;
  item public.warehouse_items%ROWTYPE;
  site_row public.sites%ROWTYPE;
  alloc_id uuid := nullif(p_body->>'id','')::uuid;
  qty numeric := nullif(p_body->>'allocated_qty','')::numeric;
  reserved numeric := coalesce(nullif(p_body->>'reserved_qty','')::numeric,0);
  contract uuid := nullif(p_body->>'contract_id','')::uuid;
  site uuid := nullif(p_body->>'site_id','')::uuid;
  project uuid := nullif(p_body->>'project_id','')::uuid;
  discipline text := coalesce(nullif(p_body->>'discipline',''),'FULL_SITE');
  unit text := coalesce(nullif(p_body->>'owning_unit',''),'DELIVERY');
  before jsonb;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO item FROM public.warehouse_items
   WHERE id=nullif(p_body->>'item_id','')::uuid;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT item.is_spare THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/item_id','not_spare','The warehouse item is not marked as a spare part.')));
  END IF;
  IF qty IS NULL OR qty <= 0 OR reserved < 0 OR reserved > qty THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/allocated_qty','invalid','Allocated quantity must be positive and cover the reservation.')));
  END IF;
  IF discipline NOT IN ('CW','TE','POWER','FIBER','FULL_SITE')
     OR unit NOT IN ('DELIVERY','OM') THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/discipline','invalid','Unknown discipline or owning unit.')));
  END IF;
  IF (cfg->>'require_contract')::boolean AND contract IS NULL THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/contract_id','required','A contract is required for a spare allocation.')));
  END IF;
  IF (cfg->>'require_site')::boolean AND site IS NULL THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/site_id','required','A site is required for a spare allocation.')));
  END IF;
  IF contract IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.pmo_contracts WHERE id=contract) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF site IS NOT NULL THEN
    SELECT * INTO site_row FROM public.sites WHERE id=site;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF project IS NOT NULL AND site_row.project_id IS DISTINCT FROM project THEN
      PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
        public.reg_err_item('/project_id','mismatch','The site belongs to another project.')));
    END IF;
    project := coalesce(project,site_row.project_id);
  END IF;
  IF NOT public.om_spare_actor_can(site_row.region_id,project,'edit') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail','You may not allocate spare parts in this scope.'));
  END IF;

  IF alloc_id IS NULL THEN
    INSERT INTO public.warehouse_spare_allocations
      (item_id,contract_id,site_id,region_id,project_id,discipline,owning_unit,
       allocated_qty,reserved_qty,created_by)
    VALUES (item.id,contract,site,site_row.region_id,project,discipline,unit,
            qty,reserved,public.app_actor())
    RETURNING * INTO a;
  ELSE
    SELECT * INTO a FROM public.warehouse_spare_allocations
     WHERE id=alloc_id AND status='active' FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF a.item_id <> item.id THEN
      PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
        public.reg_err_item('/item_id','immutable','The spare item of an allocation cannot change.')));
    END IF;
    IF p_version IS NOT NULL AND p_version <> a.version THEN
      PERFORM public.wf_err('precondition_failed');
    END IF;
    IF qty + a.returned_qty < a.consumed_qty + a.damaged_qty + a.transferred_qty + reserved THEN
      PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
        public.reg_err_item('/allocated_qty','below_used','Allocated quantity is below consumed, damaged and reserved quantity.')));
    END IF;
    before := public.om_spare_allocation_json(a);
    UPDATE public.warehouse_spare_allocations SET
      contract_id=contract,site_id=site,region_id=site_row.region_id,
      project_id=project,discipline=discipline,owning_unit=unit,
      allocated_qty=qty,reserved_qty=reserved,version=version+1,updated_at=now()
     WHERE id=a.id RETURNING * INTO a;
  END IF;
  PERFORM public.log_audit_write(
    CASE WHEN alloc_id IS NULL THEN 'om_spare_allocation_created'
         ELSE 'om_spare_allocation_updated' END,
    'warehouse_spare_allocation',a.id::text,before,
    public.om_spare_allocation_json(a),btrim(p_reason));
  PERFORM public.om_spare_emit('spare_allocation_saved',
    jsonb_build_object('event_name','om.spare_allocation_saved','record_id',a.id::text,
      'allocation_id',a.id,'item_id',a.item_id,'contract_id',a.contract_id,
      'site_id',a.site_id,'project_id',a.project_id,'owning_unit',a.owning_unit,
      'allocated_qty',a.allocated_qty,'version',a.version),
    'om-spare:allocation:'||a.id::text||':'||a.version::text);
  RETURN public.om_spare_allocation_json(a);
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_allocation_consume(
  p_id uuid, p_qty numeric, p_work_order_ref text, p_reason text,
  p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.warehouse_spare_allocations%ROWTYPE; before jsonb; low boolean;
BEGIN
  PERFORM public.om_spare_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  IF p_qty IS NULL OR p_qty <= 0 OR char_length(btrim(coalesce(p_work_order_ref,''))) < 1 THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/qty','invalid','A positive quantity and work-order reference are required.')));
  END IF;
  SELECT * INTO a FROM public.warehouse_spare_allocations
   WHERE id=p_id AND status='active' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> a.version THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  IF NOT public.om_spare_actor_can(a.region_id,a.project_id,'edit') THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF p_qty > a.allocated_qty + a.returned_qty - a.consumed_qty - a.damaged_qty - a.transferred_qty THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/qty','over_remaining','Consumption exceeds the remaining spare quantity.')));
  END IF;
  before := public.om_spare_allocation_json(a);
  UPDATE public.warehouse_spare_allocations SET
    consumed_qty=consumed_qty+p_qty,
    reserved_qty=greatest(reserved_qty-p_qty,0),
    version=version+1,updated_at=now()
   WHERE id=a.id RETURNING * INTO a;
  low := (public.om_spare_allocation_json(a)->>'low_stock')::boolean;
  PERFORM public.log_audit_write('om_spare_consumed','warehouse_spare_allocation',
    a.id::text,before,public.om_spare_allocation_json(a) ||
      jsonb_build_object('work_order_ref',btrim(p_work_order_ref)),btrim(p_reason));
  PERFORM public.om_spare_emit(
    CASE WHEN low THEN 'spare_low_stock' ELSE 'spare_consumed' END,
    jsonb_build_object('event_name',
      CASE WHEN low THEN 'om.spare_low_stock' ELSE 'om.spare_consumed' END,
      'record_id',a.id::text,'allocation_id',a.id,'item_id',a.item_id,
      'site_id',a.site_id,'project_id',a.project_id,'owning_unit',a.owning_unit,
      'qty',p_qty,'work_order_ref',btrim(p_work_order_ref),'version',a.version),
    'om-spare:consume:'||a.id::text||':'||a.version::text);
  RETURN public.om_spare_allocation_json(a);
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_custody_transfer(
  p_id uuid, p_to_unit text, p_qty numeric, p_trigger text,
  p_reference text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a public.warehouse_spare_allocations%ROWTYPE;
  moved public.warehouse_spare_allocations%ROWTYPE;
  remaining numeric; transfer_id uuid; before jsonb;
BEGIN
  PERFORM public.om_spare_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  IF p_to_unit NOT IN ('DELIVERY','OM')
     OR p_trigger NOT IN ('PAC','HOTO','FAC','LEGACY_HOTO_BACKFILL')
     OR p_qty IS NULL OR p_qty <= 0
     OR char_length(btrim(coalesce(p_reference,''))) < 1 THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/qty','invalid','Unit, trigger, positive quantity and signed reference are required.')));
  END IF;
  SELECT * INTO a FROM public.warehouse_spare_allocations
   WHERE id=p_id AND status='active' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> a.version THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  IF a.owning_unit = p_to_unit THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/to_unit','same_unit','The allocation already belongs to that unit.')));
  END IF;
  IF NOT public.om_spare_actor_can(a.region_id,a.project_id,'edit') THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  remaining := a.allocated_qty + a.returned_qty - a.consumed_qty - a.damaged_qty - a.transferred_qty;
  IF p_qty > remaining - a.reserved_qty THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/qty','over_available','Transfer exceeds unreserved remaining spare quantity.')));
  END IF;
  before := public.om_spare_allocation_json(a);
  UPDATE public.warehouse_spare_allocations SET
    transferred_qty=transferred_qty+p_qty,version=version+1,updated_at=now()
   WHERE id=a.id RETURNING * INTO a;
  BEGIN
    INSERT INTO public.warehouse_spare_allocations
      (item_id,contract_id,site_id,region_id,project_id,discipline,owning_unit,
       allocated_qty,created_by)
    VALUES (a.item_id,a.contract_id,a.site_id,a.region_id,a.project_id,
            a.discipline,p_to_unit,p_qty,public.app_actor())
    ON CONFLICT (item_id,coalesce(contract_id::text,''),coalesce(site_id::text,''),
                 discipline,owning_unit) WHERE status='active'
    DO UPDATE SET allocated_qty=warehouse_spare_allocations.allocated_qty+EXCLUDED.allocated_qty,
                  version=warehouse_spare_allocations.version+1,updated_at=now()
    RETURNING * INTO moved;
  END;
  INSERT INTO public.warehouse_spare_transfers
    (allocation_id,new_allocation_id,site_id,region_id,project_id,
     from_unit,to_unit,qty,trigger_type,reference,reason,actor_id)
  VALUES (a.id,moved.id,a.site_id,a.region_id,a.project_id,
          before->>'owning_unit',p_to_unit,p_qty,p_trigger,
          btrim(p_reference),btrim(p_reason),public.app_actor())
  RETURNING id INTO transfer_id;
  PERFORM public.log_audit_write('om_spare_custody_transferred',
    'warehouse_spare_allocation',moved.id::text,before,
    public.om_spare_allocation_json(moved) || jsonb_build_object(
      'transfer_id',transfer_id,'trigger_type',p_trigger,'reference',btrim(p_reference)),
    btrim(p_reason));
  PERFORM public.om_spare_emit('spare_custody_transferred',
    jsonb_build_object('event_name','om.spare_custody_transferred',
      'record_id',transfer_id::text,'transfer_id',transfer_id,
      'allocation_id',a.id,'new_allocation_id',moved.id,'item_id',a.item_id,
      'site_id',a.site_id,'project_id',a.project_id,'from_unit',before->>'owning_unit',
      'to_unit',p_to_unit,'qty',p_qty,'trigger_type',p_trigger),
    'om-spare:transfer:'||transfer_id::text);
  RETURN jsonb_build_object('transfer_id',transfer_id,
    'source',public.om_spare_allocation_json(a),
    'moved',public.om_spare_allocation_json(moved));
END $$;

-- ---------------------------------------------------------------- reconciliation
CREATE OR REPLACE FUNCTION public.om_material_reconciliation_json(
  p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_spare_cfg();
  site uuid := nullif(p_filters->>'site_id','')::uuid;
  contract uuid := nullif(p_filters->>'contract_id','')::uuid;
  project uuid := nullif(p_filters->>'project_id','')::uuid;
  discipline text := nullif(p_filters->>'discipline','');
  spare_only boolean := coalesce((p_filters->>'spare_only')::boolean,false);
  site_region integer; rows jsonb; totals jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege';
  END IF;
  IF NOT (cfg->>'enabled')::boolean THEN
    RETURN jsonb_build_object('enabled',false,'rows','[]'::jsonb,'totals','{}'::jsonb);
  END IF;
  IF site IS NOT NULL THEN
    SELECT region_id, coalesce(project,project_id) INTO site_region, project
      FROM public.sites WHERE id=site;
    IF site_region IS NULL AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id=site) THEN
      PERFORM public.wf_err('not_found');
    END IF;
  END IF;
  IF NOT public.om_spare_actor_can(site_region,project,'view') THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;

  WITH boq AS (
    SELECT r.data->>'warehouse_item_id' AS item_id,
      sum(CASE WHEN r.data->>'contract_qty' ~ '^-?[0-9]+(\.[0-9]+)?$'
               THEN (r.data->>'contract_qty')::numeric ELSE 0 END) AS boq_qty,
      sum(CASE WHEN nullif(r.data->>'procurement_record_id','') IS NOT NULL
                AND r.data->>'contract_qty' ~ '^-?[0-9]+(\.[0-9]+)?$'
               THEN (r.data->>'contract_qty')::numeric ELSE 0 END) AS ordered_qty
    FROM public.register_records r
    WHERE r.register_key='contract_boq' AND r.is_current AND r.state <> 'voided'
      AND nullif(r.data->>'warehouse_item_id','') IS NOT NULL
      AND (contract IS NULL OR r.data->>'contract_id'=contract::text)
      AND (site IS NULL OR r.data->>'site_id'=site::text)
      AND (discipline IS NULL OR r.data->>'discipline'=discipline)
      AND (NOT spare_only OR r.data->>'material_class'='Spare part')
    GROUP BY 1
  ), mov AS (
    SELECT l.item_id::text AS item_id,
      sum(CASE WHEN m.kind='receipt' THEN abs(l.qty) ELSE 0 END) AS received_qty,
      sum(CASE WHEN m.kind='issue' THEN abs(l.qty) ELSE 0 END) AS issued_qty,
      sum(CASE WHEN m.kind='return' THEN abs(l.qty) ELSE 0 END) AS returned_qty
    FROM public.wh_movements m
    JOIN public.wh_movement_lines l ON l.movement_id=m.id
    WHERE m.status='posted' AND m.kind IN ('receipt','issue','return')
      AND (site IS NULL OR m.site_id=site OR m.is_global)
      AND (site_region IS NULL OR m.is_global OR m.region_id=site_region)
    GROUP BY 1
  ), inst AS (
    SELECT q.item_id::text AS item_id, sum(q.installed) AS installed_qty
    FROM public.warehouse_site_qty q
    WHERE site IS NULL OR q.site_id=site
    GROUP BY 1
  ), alloc AS (
    SELECT a.item_id::text AS item_id,
      sum(a.allocated_qty) AS allocated_qty,
      sum(a.consumed_qty) AS consumed_qty,
      sum(a.damaged_qty) AS damaged_qty,
      sum(a.allocated_qty+a.returned_qty-a.consumed_qty-a.damaged_qty-a.transferred_qty) AS remaining_qty
    FROM public.warehouse_spare_allocations a
    WHERE a.status='active'
      AND (site IS NULL OR a.site_id=site)
      AND (contract IS NULL OR a.contract_id=contract)
      AND (project IS NULL OR a.project_id=project)
      AND (discipline IS NULL OR a.discipline=discipline)
    GROUP BY 1
  ), ids AS (
    SELECT item_id FROM boq UNION SELECT item_id FROM mov
    UNION SELECT item_id FROM inst UNION SELECT item_id FROM alloc
  ), calc AS (
    SELECT i.id AS item_id,i.item_code,i.name,i.name_ar,i.unit,i.is_spare,
      coalesce(b.boq_qty,0) AS boq_qty,coalesce(b.ordered_qty,0) AS ordered_qty,
      coalesce(m.received_qty,0) AS received_qty,
      coalesce(m.issued_qty,0) AS issued_qty,
      coalesce(m.returned_qty,0) AS returned_qty,
      coalesce(n.installed_qty,0) AS installed_qty,
      coalesce(a.consumed_qty,0) AS consumed_qty,
      coalesce(a.damaged_qty,0) AS damaged_qty,
      coalesce(m.received_qty,0)-coalesce(m.issued_qty,0)+coalesce(m.returned_qty,0)
        AS on_hand_qty,
      coalesce(a.allocated_qty,0) AS spare_allocated_qty,
      coalesce(a.remaining_qty,0) AS spare_remaining_qty,
      coalesce(b.boq_qty,0) AS contractual_qty,
      coalesce(m.received_qty,0)-coalesce(n.installed_qty,0)-coalesce(a.consumed_qty,0)
        -coalesce(a.damaged_qty,0)-coalesce(m.returned_qty,0) AS remaining_qty,
      greatest(coalesce(m.received_qty,0)-coalesce(b.boq_qty,0),0) AS surplus_qty,
      (coalesce(m.received_qty,0)-coalesce(m.issued_qty,0)+coalesce(m.returned_qty,0))
        - coalesce(n.installed_qty,0)-coalesce(a.consumed_qty,0)-coalesce(a.damaged_qty,0)
        AS variance_qty
    FROM ids JOIN public.warehouse_items i ON i.id::text=ids.item_id
    LEFT JOIN boq b ON b.item_id=ids.item_id
    LEFT JOIN mov m ON m.item_id=ids.item_id
    LEFT JOIN inst n ON n.item_id=ids.item_id
    LEFT JOIN alloc a ON a.item_id=ids.item_id
    WHERE NOT spare_only OR i.is_spare OR a.item_id IS NOT NULL
  ), flagged AS (
    SELECT c.*,
      (SELECT coalesce(jsonb_agg(f),'[]'::jsonb) FROM unnest(ARRAY[
        CASE WHEN c.boq_qty>0 AND c.received_qty>c.boq_qty THEN 'received_over_boq' END,
        CASE WHEN c.ordered_qty>0 AND c.received_qty<c.ordered_qty THEN 'received_short' END,
        CASE WHEN c.issued_qty>c.received_qty+c.returned_qty THEN 'issued_over_received' END,
        CASE WHEN c.installed_qty>c.issued_qty-c.returned_qty AND c.installed_qty>0
             THEN 'installed_over_issued' END,
        CASE WHEN c.spare_remaining_qty<0 THEN 'spare_negative' END,
        CASE WHEN c.variance_qty<>0 THEN 'variance' END
      ]) AS f WHERE f IS NOT NULL) AS flags
    FROM calc c
  )
  SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY f.item_code),'[]'::jsonb),
         jsonb_build_object(
           'items',count(*),'flagged',count(*) FILTER (WHERE jsonb_array_length(f.flags)>0),
           'boq_qty',coalesce(sum(f.boq_qty),0),'received_qty',coalesce(sum(f.received_qty),0),
           'issued_qty',coalesce(sum(f.issued_qty),0),'returned_qty',coalesce(sum(f.returned_qty),0),
           'installed_qty',coalesce(sum(f.installed_qty),0),
           'consumed_qty',coalesce(sum(f.consumed_qty),0),
           'damaged_qty',coalesce(sum(f.damaged_qty),0),
           'on_hand_qty',coalesce(sum(f.on_hand_qty),0),
           'spare_allocated_qty',coalesce(sum(f.spare_allocated_qty),0),
           'spare_remaining_qty',coalesce(sum(f.spare_remaining_qty),0),
           'contractual_qty',coalesce(sum(f.contractual_qty),0),
           'remaining_qty',coalesce(sum(f.remaining_qty),0),
           'surplus_qty',coalesce(sum(f.surplus_qty),0),
           'variance_qty',coalesce(sum(f.variance_qty),0))
    INTO rows, totals FROM flagged f;
  RETURN jsonb_build_object('enabled',true,'site_id',site,'contract_id',contract,
    'project_id',project,'discipline',discipline,'spare_only',spare_only,
    'rows',rows,'totals',totals);
END $$;

CREATE OR REPLACE FUNCTION public.om_material_reconciliation_finalize(
  p_filters jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  live jsonb; rec public.warehouse_material_reconciliations%ROWTYPE;
  site uuid := nullif(p_filters->>'site_id','')::uuid;
  site_region integer; line jsonb;
BEGIN
  PERFORM public.om_spare_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  live := public.om_material_reconciliation_json(p_filters);
  IF site IS NOT NULL THEN SELECT region_id INTO site_region FROM public.sites WHERE id=site; END IF;
  IF NOT public.om_spare_actor_can(site_region,
      nullif(live->>'project_id','')::uuid,'edit') THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  INSERT INTO public.warehouse_material_reconciliations
    (site_id,region_id,project_id,contract_id,discipline,spare_only,totals,
     variance_qty,reason,created_by)
  VALUES (site,site_region,nullif(live->>'project_id','')::uuid,
    nullif(p_filters->>'contract_id','')::uuid,nullif(p_filters->>'discipline',''),
    coalesce((p_filters->>'spare_only')::boolean,false),live->'totals',
    coalesce((live->'totals'->>'variance_qty')::numeric,0),
    btrim(p_reason),public.app_actor())
  RETURNING * INTO rec;
  FOR line IN SELECT * FROM jsonb_array_elements(live->'rows') LOOP
    INSERT INTO public.warehouse_material_reconciliation_lines
      (reconciliation_id,site_id,region_id,project_id,item_id,boq_qty,ordered_qty,
       received_qty,issued_qty,returned_qty,installed_qty,consumed_qty,damaged_qty,
       on_hand_qty,spare_allocated_qty,spare_remaining_qty,variance_qty,flags,contractual_qty,remaining_qty,surplus_qty)
    VALUES (rec.id,site,site_region,rec.project_id,(line->>'item_id')::uuid,
      (line->>'boq_qty')::numeric,(line->>'ordered_qty')::numeric,
      (line->>'received_qty')::numeric,(line->>'issued_qty')::numeric,
      (line->>'returned_qty')::numeric,(line->>'installed_qty')::numeric,
      (line->>'consumed_qty')::numeric,(line->>'damaged_qty')::numeric,
      (line->>'on_hand_qty')::numeric,(line->>'spare_allocated_qty')::numeric,
      (line->>'spare_remaining_qty')::numeric,(line->>'variance_qty')::numeric,
      line->'flags',(line->>'contractual_qty')::numeric,(line->>'remaining_qty')::numeric,(line->>'surplus_qty')::numeric);
  END LOOP;
  PERFORM public.log_audit_write('om_material_reconciliation_finalized',
    'warehouse_material_reconciliation',rec.id::text,NULL,
    jsonb_build_object('site_id',rec.site_id,'contract_id',rec.contract_id,
      'project_id',rec.project_id,'totals',rec.totals),btrim(p_reason));
  PERFORM public.om_spare_emit('material_reconciliation_finalized',
    jsonb_build_object('event_name','om.material_reconciliation_finalized',
      'record_id',rec.id::text,'reconciliation_id',rec.id,'site_id',rec.site_id,
      'contract_id',rec.contract_id,'project_id',rec.project_id,
      'variance_qty',rec.variance_qty),
    'om-spare:reconciliation:'||rec.id::text);
  RETURN live || jsonb_build_object('id',rec.id,'status',rec.status,
    'created_at',rec.created_at);
END $$;

-- ---------------------------------------------------------------- function grants
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_spare_cfg()','om_spare_require_enabled()',
    'om_spare_actor_can(integer,uuid,text)',
    'om_spare_emit(text,jsonb,text)',
    'om_spare_allocation_json(public.warehouse_spare_allocations)',
    'om_spare_immutable()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer',f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer',f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'om_spare_parts_json()','admin_save_om_spare_parts(jsonb,text,integer)',
    'om_spare_allocations_json(jsonb)',
    'om_spare_allocation_save(jsonb,text,integer)',
    'om_spare_allocation_consume(uuid,numeric,text,text,integer)',
    'om_spare_custody_transfer(uuid,text,numeric,text,text,text,integer)',
    'om_material_reconciliation_json(jsonb)',
    'om_material_reconciliation_finalize(jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer',f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer',f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I',f,r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- Data-reset classification: project data, deleted with the sites part.
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['warehouse_spare_allocations','warehouse_spare_transfers',
                           'warehouse_material_reconciliations',
                           'warehouse_material_reconciliation_lines'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position(''''||t||'''' IN def)=0 THEN
      IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def)=0 THEN
        RAISE EXCEPTION 'data_reset_plan: the site_weather row was not found';
      END IF;
      def := replace(def,
        '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
        '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), ('''||t||''', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
      EXECUTE def;
    END IF;
    def := pg_get_functiondef(
      'public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
    IF position(''''||t||'''' IN def)=0 THEN
      IF position('''site_weather''' IN def)=0 THEN
        RAISE EXCEPTION 'data_reset_core: the site_weather anchor was not found';
      END IF;
      def := replace(def,'''site_weather'', ','''site_weather'', '''||t||''', ');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

INSERT INTO public.audit_log(action,entity_type,entity_id,after,reason)
SELECT 'om_spare_parts_applied','setting','om.spare_parts',
  jsonb_build_object('migration',999726,'enabled',false),
  'Migration 999726: spare parts and material reconciliation inside Warehouse; off by default.'
WHERE NOT EXISTS (
  SELECT 1 FROM public.audit_log WHERE action='om_spare_parts_applied');


-- ============================================================ 999726 extras
-- FAC sequence (O&M recommendation -> FAC -> Delivery financial approval ->
-- retention release / contractor access withdrawal), DLP origin_project_id
-- and asset_id -> warehouse_serials, spare serial/lot tag inside the one
-- Warehouse with custody for accepted spares only. No parallel table,
-- register or engine; contract_id -> pmo_contracts, asset_id ->
-- warehouse_serials. Inert while finance_hub.om_fac_retention is OFF.
ALTER TABLE public.pmo_contracts
  ADD COLUMN IF NOT EXISTS origin_project_id uuid REFERENCES public.projects (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS om_recommendation_ref text,
  ADD COLUMN IF NOT EXISTS om_recommendation_date date,
  ADD COLUMN IF NOT EXISTS delivery_financial_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivery_financial_approved_by uuid,
  ADD COLUMN IF NOT EXISTS contractor_access_withdrawn_at timestamptz,
  ADD COLUMN IF NOT EXISTS contractor_access_withdrawn_by uuid;
CREATE INDEX IF NOT EXISTS pmo_contracts_origin_project_idx
  ON public.pmo_contracts (origin_project_id) WHERE origin_project_id IS NOT NULL;
ALTER TABLE public.pmo_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_contracts FORCE ROW LEVEL SECURITY;

ALTER TABLE public.warehouse_serials
  ADD COLUMN IF NOT EXISTS contract_id uuid REFERENCES public.pmo_contracts (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_spare boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS qty numeric(14,3) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS lot_no text,
  ADD COLUMN IF NOT EXISTS spare_acceptance_state text,
  ADD COLUMN IF NOT EXISTS custody_holder_id uuid,
  ADD COLUMN IF NOT EXISTS custody_transferred_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_serials_spare_qty_check') THEN
    ALTER TABLE public.warehouse_serials ADD CONSTRAINT warehouse_serials_spare_qty_check CHECK (qty > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_serials_spare_acceptance_check') THEN
    ALTER TABLE public.warehouse_serials ADD CONSTRAINT warehouse_serials_spare_acceptance_check
      CHECK (spare_acceptance_state IS NULL OR spare_acceptance_state IN ('pending','accepted','rejected'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS warehouse_serials_contract_idx
  ON public.warehouse_serials (contract_id) WHERE contract_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS warehouse_serials_spare_idx
  ON public.warehouse_serials (is_spare, spare_acceptance_state) WHERE is_spare;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('warranty_dlp', 'origin_project_id', 'Origin project (id)', 'مشروع الأصل (المعرف)', 'text', false, false, false, NULL, false, 'Links', 136, NULL),
  ('warranty_dlp', 'asset_id', 'Asset (warehouse serial id)', 'الأصل (معرف تسلسلي المخزن)', 'text', false, false, false, NULL, false, 'Links', 137, NULL),
  ('corrective_work_orders', 'origin_project_id', 'Origin project (id)', 'مشروع الأصل (المعرف)', 'text', false, false, false, NULL, false, 'Contract', 170, NULL),
  ('corrective_work_orders', 'asset_id', 'Asset (warehouse serial id)', 'الأصل (معرف تسلسلي المخزن)', 'text', false, false, false, NULL, false, 'Contract', 171, NULL),
  ('invoices', 'om_recommendation_ref', 'O&M recommendation reference', 'مرجع توصية التشغيل والصيانة', 'text', false, false, false, NULL, false, 'FAC retention', 210, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.pmo_contract_fac_sequence_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.om_fac_retention_enabled() THEN RETURN NEW; END IF;
  IF (NEW.fac_ref IS NOT NULL OR NEW.fac_date IS NOT NULL)
     AND (NEW.om_recommendation_ref IS NULL OR NEW.om_recommendation_date IS NULL) THEN
    RAISE EXCEPTION 'fac_om_recommendation_required: FAC on contract % is linked to an O&M recommendation first', NEW.contract_ref;
  END IF;
  IF NEW.fac_date IS NOT NULL AND NEW.om_recommendation_date IS NOT NULL
     AND NEW.om_recommendation_date > NEW.fac_date THEN
    RAISE EXCEPTION 'fac_before_om_recommendation: O&M recommendation is on or before FAC (%)', NEW.contract_ref;
  END IF;
  IF NEW.delivery_financial_approved_at IS NOT NULL AND NEW.fac_date IS NULL THEN
    RAISE EXCEPTION 'financial_approval_before_fac: Delivery financial approval follows FAC (%)', NEW.contract_ref;
  END IF;
  IF NEW.contractor_access_withdrawn_at IS NOT NULL AND NEW.fac_date IS NULL THEN
    RAISE EXCEPTION 'access_withdrawal_before_fac: contractor access is withdrawn after FAC (%)', NEW.contract_ref;
  END IF;
  IF NEW.state = 'closed' AND OLD.state IS DISTINCT FROM 'closed'
     AND NEW.contract_role = 'delivery' AND NEW.contractor_access_withdrawn_at IS NULL THEN
    RAISE EXCEPTION 'contractor_access_not_withdrawn: contractor access is withdrawn before delivery contract % closes', NEW.contract_ref;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.warehouse_serial_spare_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.om_fac_retention_enabled() THEN RETURN NEW; END IF;
  IF NEW.is_spare THEN
    IF NEW.contract_id IS NULL THEN
      RAISE EXCEPTION 'spare_contract_required: spare serial % is tagged contract_id -> pmo_contracts', NEW.serial_no;
    END IF;
    IF NEW.site_id IS NULL THEN
      RAISE EXCEPTION 'spare_site_required: spare serial % is tagged with its site', NEW.serial_no;
    END IF;
    IF NEW.qty IS NULL OR NEW.qty <= 0 THEN
      RAISE EXCEPTION 'spare_qty_required: spare serial % carries qty above 0', NEW.serial_no;
    END IF;
    IF coalesce(btrim(NEW.serial_no),'') = '' AND coalesce(btrim(NEW.lot_no),'') = '' THEN
      RAISE EXCEPTION 'spare_serial_or_lot_required: spare is tagged by serial_no or lot_no';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.custody_holder_id IS NOT NULL
       AND NEW.custody_holder_id IS DISTINCT FROM OLD.custody_holder_id
       AND NEW.spare_acceptance_state IS DISTINCT FROM 'accepted' THEN
      RAISE EXCEPTION 'spare_custody_accepted_only: custody transfers only for an accepted spare (%); rejected/pending never takes custody', NEW.serial_no;
    END IF;
    IF TG_OP = 'INSERT' AND NEW.custody_holder_id IS NOT NULL
       AND NEW.spare_acceptance_state IS DISTINCT FROM 'accepted' THEN
      RAISE EXCEPTION 'spare_custody_accepted_only: custody transfers only for an accepted spare (%)', NEW.serial_no;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'pmo_contract_fac_sequence_guard_tg' AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER pmo_contract_fac_sequence_guard_tg BEFORE UPDATE ON public.pmo_contracts FOR EACH ROW EXECUTE FUNCTION public.pmo_contract_fac_sequence_guard()';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'warehouse_serial_spare_guard_tg' AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER warehouse_serial_spare_guard_tg BEFORE INSERT OR UPDATE ON public.warehouse_serials FOR EACH ROW EXECUTE FUNCTION public.warehouse_serial_spare_guard()';
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_contract_fac_sequence_guard()','warehouse_serial_spare_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
END $$;
