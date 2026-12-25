-- 999727: O&M 7/8 -- FAC-linked retention release over pmo_contracts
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
-- permission change. Contract 0.15.999727.
-- Mirror: db/sql/999727_om_fac_retention_final_account.sql (byte-identical;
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
   'Capital or operating expenditure (O&M 7/8, 999727).')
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

DROP TRIGGER IF EXISTS pmo_contract_om_fac_guard_tg ON public.pmo_contracts;
CREATE TRIGGER pmo_contract_om_fac_guard_tg
  BEFORE UPDATE ON public.pmo_contracts
  FOR EACH ROW EXECUTE FUNCTION public.pmo_contract_om_fac_guard();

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

DROP TRIGGER IF EXISTS warehouse_serial_lifecycle_guard_tg ON public.warehouse_serials;
CREATE TRIGGER warehouse_serial_lifecycle_guard_tg
  BEFORE INSERT OR UPDATE ON public.warehouse_serials
  FOR EACH ROW EXECUTE FUNCTION public.warehouse_serial_lifecycle_guard();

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
