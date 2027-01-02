-- 202701021251_om_fac_retention_warranty: O&M FAC only (Ahmed, Coding priority 1,
-- 2026-12-26). ONE superset migration in survivor #4482 folding the FAC
-- carriers #4471 (FAC recommendation / Delivery financial approval /
-- retention doors, warranty routing, CAPEX/OPEX), #4473 (FAC certificates,
-- append-only dual custody, retention releases over PO/IPC, CAPEX/OPEX cost
-- lines, financial material variance) and #4475 (FAC-linked retention
-- release, DLP routing, final account, bonds, asset capitalization) with no
-- loss; the former numbers 999726/999743/999747 are folded into 999737 and
-- must not be reused. Spare parts / warehouse material reconciliation are
-- NOT in this carrier: they live in survivor #4481 (999730/999812) only.
-- Built only over the existing tables/registers/engines (pmo_contracts,
-- warranty_dlp, corrective_work_orders, invoices, warehouse_serials
-- lifecycle/capitalization, settings_registry, audit_log,
-- automation_emit_event); no parallel table/register/engine, FORCE RLS on
-- every new table, no trigger dropped, no baseline weakening, can_execute
-- hard false (HITL). Settings om.fac (the sole operational FAC key, saved
-- only from its activation screen) is OFF by default (activation only). Mirror:
-- db/sql/202701021251_om_fac_retention_warranty.sql (byte-identical;
-- check-mirrors.sh enforces it). Contract 0.15.999737; info.version stays
-- 0.15.999997.
-- 999737: O&M 7/8 -- FAC-linked retention release over pmo_contracts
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
--   * warehouse_serials gains lifecycle_status, replaced_by_serial_id
--     (self link), capitalized_at/capitalized_value and cost_class.
-- Optional from Settings: om.fac enabled (default OFF, fields
-- inert, nothing validated or emitted). When ON, the API and the two guard
-- triggers below refuse: an O&M contract releasing retention/bond alone, a
-- delivery contract closing without an O&M contract, a release before FAC
-- or above the retention held, a DLP fault routed away from the executing
-- contractor, a final account before FAC/bond settlement, and a replaced /
-- capitalized serial that breaks its lifecycle. can_execute stays hard
-- false (HITL). Only ui_features_seed()/ui_features_validate() are patched
-- in place (idempotent, anchors checked, written to survive the 999997
-- finance_hub patch, which replays after this number). No new table, no
-- permission change. Contract 0.15.999737.
-- Mirror: db/sql/202701021251_om_fac_retention_warranty.sql (byte-identical;
-- check-mirrors.sh enforces it).
SELECT set_config('app.region_ids', '*', true);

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
  ADD COLUMN IF NOT EXISTS lifecycle_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS replaced_by_serial_id uuid REFERENCES public.warehouse_serials (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS capitalized_at timestamptz,
  ADD COLUMN IF NOT EXISTS capitalized_value numeric(19, 2),
  ADD COLUMN IF NOT EXISTS cost_class text;

DO $$ BEGIN
  ALTER TABLE public.warehouse_serials DROP CONSTRAINT IF EXISTS warehouse_serials_lifecycle_status_check;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_serials_lifecycle_check') THEN
    ALTER TABLE public.warehouse_serials ADD CONSTRAINT warehouse_serials_lifecycle_check
      CHECK (lifecycle_status IN
        ('active', 'in_stock', 'dispatched', 'installed', 'in_service', 'replaced', 'retired', 'disposed'));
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
  ON public.warehouse_serials (lifecycle_status);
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
   'Capital or operating expenditure (O&M 7/8, 999737).')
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
    ((SELECT value FROM public.settings WHERE key = 'om.fac') ->> 'enabled')::boolean,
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
  IF NEW.lifecycle_status = 'replaced' AND NEW.replaced_by_serial_id IS NULL THEN
    RAISE EXCEPTION 'serial_replaced_by_required: serial % is replaced and names no replacement', NEW.serial_no;
  END IF;
  IF NEW.replaced_by_serial_id IS NOT NULL THEN
    IF NEW.lifecycle_status NOT IN ('replaced', 'retired') THEN
      RAISE EXCEPTION 'serial_replaced_lifecycle: serial % with replaced_by_serial_id is replaced (or retired)', NEW.serial_no;
    END IF;
    SELECT item_id INTO replacement_item FROM public.warehouse_serials
     WHERE id = NEW.replaced_by_serial_id;
    IF replacement_item IS NULL OR replacement_item <> NEW.item_id THEN
      RAISE EXCEPTION 'serial_replacement_item_mismatch: the replacement of serial % is the same warehouse item', NEW.serial_no;
    END IF;
  END IF;
  IF NEW.capitalized_at IS NOT NULL THEN
    IF NEW.lifecycle_status NOT IN ('installed', 'in_service') THEN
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
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
END $$;

-- ============================================================ FAC sequence
-- O&M recommendation -> FAC -> Delivery financial approval -> retention
-- release / contractor access withdrawal; DLP origin_project_id and
-- asset_id -> warehouse_serials. Inert while om.fac is OFF.
ALTER TABLE public.pmo_contracts
  ADD COLUMN IF NOT EXISTS origin_project_id uuid REFERENCES public.projects (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS om_recommendation_ref text,
  ADD COLUMN IF NOT EXISTS om_recommendation_date date,
  ADD COLUMN IF NOT EXISTS delivery_financial_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivery_financial_approved_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS contractor_access_withdrawn_at timestamptz,
  ADD COLUMN IF NOT EXISTS contractor_access_withdrawn_by uuid REFERENCES public.users (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS pmo_contracts_origin_project_idx
  ON public.pmo_contracts (origin_project_id) WHERE origin_project_id IS NOT NULL;
ALTER TABLE public.pmo_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_contracts FORCE ROW LEVEL SECURITY;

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

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'pmo_contract_fac_sequence_guard_tg' AND NOT tgisinternal) THEN
    EXECUTE 'CREATE TRIGGER pmo_contract_fac_sequence_guard_tg BEFORE UPDATE ON public.pmo_contracts FOR EACH ROW EXECUTE FUNCTION public.pmo_contract_fac_sequence_guard()';
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_contract_fac_sequence_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
END $$;

-- ============================================================ folded #4471
-- Folded #4471 (999737): O&M pack 7/8. FAC recommendation by
-- O&M, financial approval by Delivery, retention eligibility/release, and
-- warranty-fault routing with CAPEX/OPEX classification.
-- Built only over pmo_contracts, warranty_dlp, quality, settings_registry,
-- audit_log and automation_emit_event. No parallel contract, warranty,
-- finance or O&M table/engine. project_id and Site Hub rows never move.
-- Settings om.fac is OFF by default (activation only).
-- Mirror: db/sql/202701021251_om_fac_retention_warranty.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- om.fac is the one FAC settings key (seeded below); no om.fac_retention key.

-- contract_role ('delivery'/'om'/'supply'/'other') and retention_pct are
-- already added by the FAC section above; only the retention-door columns
-- of folded #4471 are added here, so no second role vocabulary exists.
ALTER TABLE public.pmo_contracts
  ADD COLUMN IF NOT EXISTS retention_state text NOT NULL DEFAULT 'locked'
    CHECK (retention_state IN ('locked','eligible','released')),
  ADD COLUMN IF NOT EXISTS fac_recommended_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fac_recommended_at timestamptz,
  ADD COLUMN IF NOT EXISTS fac_approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS fac_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS fac_exception_ref text,
  ADD COLUMN IF NOT EXISTS retention_released_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS retention_released_at timestamptz;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_contracts_fac_retention_guard') THEN
    ALTER TABLE public.pmo_contracts ADD CONSTRAINT pmo_contracts_fac_retention_guard CHECK (
      (retention_state = 'locked')
      OR (retention_state = 'eligible'
          AND fac_recommended_by IS NOT NULL AND fac_recommended_at IS NOT NULL
          AND fac_approved_by IS NOT NULL AND fac_approved_at IS NOT NULL
          AND fac_approved_by <> fac_recommended_by)
      OR (retention_state = 'released'
          AND fac_recommended_by IS NOT NULL AND fac_recommended_at IS NOT NULL
          AND fac_approved_by IS NOT NULL AND fac_approved_at IS NOT NULL
          AND fac_approved_by <> fac_recommended_by
          AND retention_released_by IS NOT NULL AND retention_released_at IS NOT NULL
          AND retention_released_by <> fac_recommended_by
          AND retention_released_by <> fac_approved_by)
    );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS pmo_contracts_fac_retention_idx
  ON public.pmo_contracts (retention_state, site_id)
  WHERE contract_role IN ('delivery','supply');

-- Link fields on the existing warranty register; no second warranty register.
INSERT INTO public.register_fields
  (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('warranty_dlp','contract_id','Contract (id)','العقد (المعرف)','text',false,false,false,NULL,true,'Links',135,NULL),
  ('warranty_dlp','discipline','Discipline','التخصص','text',false,false,false,NULL,true,'Period',65,NULL),
  ('warranty_dlp','cost_class','Cost class','تصنيف التكلفة','text',false,false,false,NULL,true,'Claim',106,NULL)
ON CONFLICT (register_key, code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.om_fac_retention_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"enabled":false,"require_zero_critical_snags":true,"auto_route_dlp_fault_to_contractor":true,"default_retention_pct":0,"cost_class_rules":{"warranty":"OPEX","post_warranty":"OPEX","capital_replacement":"CAPEX"}}'::jsonb;
  v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.fac';
  RETURN d || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_contract_guard(p_contract uuid)
RETURNS public.pmo_contracts
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.pmo_contracts%ROWTYPE;
  actor uuid := public.app_actor();
  proj uuid;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO c FROM public.pmo_contracts WHERE id = p_contract;
  IF NOT FOUND THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','contract_not_found'));
  END IF;
  SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = c.site_id;
  IF NOT public.app_actor_is_system_admin()
     AND (proj IS NULL OR NOT public.app_project_visible(proj, 'warranty_dlp', 'view'::"PermissionAction")) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','contract_not_found'));
  END IF;
  RETURN c;
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_critical_snags(p_contract uuid) RETURNS int
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.pmo_contracts%ROWTYPE;
  n int;
BEGIN
  SELECT * INTO c FROM public.pmo_contracts WHERE id = p_contract;
  IF NOT FOUND OR c.site_id IS NULL THEN RETURN 0; END IF;
  SELECT count(*)::int INTO n
    FROM public.register_records r
   WHERE r.register_key = 'quality'
     AND r.site_id = c.site_id
     AND r.is_current
     AND r.state NOT IN ('approved','voided')
     AND lower(coalesce(r.data ->> 'severity','')) IN ('critical','crit')
     AND lower(coalesce(r.data ->> 'status','')) NOT IN ('closed','resolved','accepted');
  RETURN coalesce(n,0);
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_retention_status(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.pmo_contracts%ROWTYPE := public.om_fac_contract_guard(p_contract);
  cfg jsonb := public.om_fac_retention_settings();
  critical int := public.om_fac_critical_snags(p_contract);
  open_claims int;
  missing text[] := ARRAY[]::text[];
BEGIN
  SELECT count(*)::int INTO open_claims
    FROM public.register_records r
   WHERE r.register_key = 'warranty_dlp' AND r.is_current AND r.state <> 'voided'
     AND (r.data ->> 'contract_id' = c.id::text OR (c.site_id IS NOT NULL AND r.site_id = c.site_id))
     AND coalesce(r.data ->> 'claim_status','None') IN ('Raised','Accepted')
     AND nullif(r.data ->> 'fac_date','') IS NULL;
  IF NOT coalesce((cfg ->> 'enabled')::boolean,false) THEN missing := missing || 'disabled'::text; END IF;
  IF c.fac_recommended_by IS NULL THEN missing := missing || 'om_recommendation'::text; END IF;
  IF c.fac_approved_by IS NULL THEN missing := missing || 'delivery_approval'::text; END IF;
  IF coalesce((cfg ->> 'require_zero_critical_snags')::boolean,true)
     AND critical > 0 AND nullif(btrim(coalesce(c.fac_exception_ref,'')),'') IS NULL THEN
    missing := missing || 'zero_critical_snags'::text;
  END IF;
  RETURN jsonb_build_object(
    'contract_id', c.id, 'contract_ref', c.contract_ref, 'contract_role', c.contract_role,
    'site_id', c.site_id, 'state', c.state, 'currency', c.currency,
    'contract_value', c.contract_value, 'retention_pct', c.retention_pct,
    'retention_amount', round(c.contract_value * coalesce(c.retention_pct, 0) / 100, 2),
    'retention_state', c.retention_state,
    'fac_recommended_by', c.fac_recommended_by, 'fac_recommended_at', c.fac_recommended_at,
    'fac_approved_by', c.fac_approved_by, 'fac_approved_at', c.fac_approved_at,
    'fac_exception_ref', c.fac_exception_ref,
    'retention_released_by', c.retention_released_by,
    'retention_released_at', c.retention_released_at,
    'critical_snags_open', critical, 'open_warranty_claims', coalesce(open_claims,0),
    'missing', to_jsonb(missing), 'enabled', coalesce((cfg ->> 'enabled')::boolean,false),
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_emit(
  p_contract uuid, p_event text, p_actor uuid, p_reason text, p_payload jsonb
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.arc19_caller_check('om_fac_emit');
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason)
  VALUES ('om_' || p_event, 'pmo_contract', p_contract::text, p_actor,
          coalesce(p_payload,'{}'::jsonb) || jsonb_build_object('can_execute', false),
          btrim(p_reason));
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    PERFORM public.automation_emit_event('om', p_event,
      coalesce(p_payload,'{}'::jsonb) || jsonb_build_object(
        'contract_id', p_contract, 'actor_id', p_actor, 'can_execute', false),
      'om:' || p_event || ':' || p_contract::text || ':' ||
        md5(coalesce(p_payload,'{}'::jsonb)::text));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_recommend(
  p_contract uuid, p_reason text, p_exception_ref text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.pmo_contracts%ROWTYPE := public.om_fac_contract_guard(p_contract);
  cfg jsonb := public.om_fac_retention_settings();
  actor uuid := public.app_actor();
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean,false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','om_fac_retention_disabled'));
  END IF;
  IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','reason_required'));
  END IF;
  IF NOT public.app_actor_is_system_admin()
     AND NOT public.app_has_permission(actor, 'warranty_dlp', 'approve'::"PermissionAction") THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF c.state NOT IN ('awarded','active','suspended','expired','renewal_pending') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','contract_state_not_fac_ready','state',c.state));
  END IF;
  IF c.retention_state <> 'locked' OR c.fac_recommended_by IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','fac_already_recommended'));
  END IF;
  IF coalesce((cfg ->> 'require_zero_critical_snags')::boolean,true)
     AND public.om_fac_critical_snags(p_contract) > 0
     AND nullif(btrim(coalesce(p_exception_ref,'')),'') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','critical_snags_open'));
  END IF;
  UPDATE public.pmo_contracts
     SET fac_recommended_by = actor, fac_recommended_at = now(),
         fac_exception_ref = nullif(btrim(coalesce(p_exception_ref,'')),''),
         updated_by = actor
   WHERE id = p_contract;
  PERFORM public.om_fac_emit(p_contract, 'fac_recommended', actor, p_reason,
    jsonb_build_object('exception_ref', nullif(btrim(coalesce(p_exception_ref,'')),'')));
  RETURN public.om_fac_retention_status(p_contract);
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_approve(p_contract uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.pmo_contracts%ROWTYPE := public.om_fac_contract_guard(p_contract);
  cfg jsonb := public.om_fac_retention_settings();
  actor uuid := public.app_actor();
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean,false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','om_fac_retention_disabled'));
  END IF;
  IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','reason_required'));
  END IF;
  IF NOT public.app_actor_is_system_admin()
     AND NOT public.app_has_permission(actor, 'invoices', 'approve'::"PermissionAction") THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF c.fac_recommended_by IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','om_recommendation_required'));
  END IF;
  IF actor = c.fac_recommended_by THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','recommender_cannot_approve_fac'));
  END IF;
  IF c.retention_state <> 'locked' OR c.fac_approved_by IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','fac_already_approved'));
  END IF;
  IF coalesce((cfg ->> 'require_zero_critical_snags')::boolean,true)
     AND public.om_fac_critical_snags(p_contract) > 0
     AND nullif(btrim(coalesce(c.fac_exception_ref,'')),'') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','critical_snags_open'));
  END IF;
  UPDATE public.pmo_contracts
     SET fac_approved_by = actor, fac_approved_at = now(),
         retention_state = 'eligible', updated_by = actor
   WHERE id = p_contract;
  PERFORM public.om_fac_emit(p_contract, 'fac_approved', actor, p_reason,
    jsonb_build_object('retention_state','eligible'));
  RETURN public.om_fac_retention_status(p_contract);
END $$;

CREATE OR REPLACE FUNCTION public.om_retention_release(p_contract uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c public.pmo_contracts%ROWTYPE := public.om_fac_contract_guard(p_contract);
  cfg jsonb := public.om_fac_retention_settings();
  actor uuid := public.app_actor();
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean,false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','om_fac_retention_disabled'));
  END IF;
  IF nullif(btrim(coalesce(p_reason,'')),'') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','reason_required'));
  END IF;
  IF NOT public.app_actor_is_system_admin()
     AND NOT public.app_has_permission(actor, 'invoices', 'approve'::"PermissionAction") THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF c.retention_state <> 'eligible' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','retention_not_eligible'));
  END IF;
  IF actor = c.fac_recommended_by THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','om_recommender_cannot_release_retention'));
  END IF;
  IF actor = c.fac_approved_by THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail','fac_approver_cannot_release_retention'));
  END IF;
  UPDATE public.pmo_contracts
     SET retention_state = 'released', retention_released_by = actor,
         retention_released_at = now(), updated_by = actor
   WHERE id = p_contract;
  PERFORM public.om_fac_emit(p_contract, 'retention_released', actor, p_reason,
    jsonb_build_object('retention_amount', round(c.contract_value * coalesce(c.retention_pct, 0) / 100, 2),
                       'currency', c.currency));
  RETURN public.om_fac_retention_status(p_contract);
END $$;

CREATE OR REPLACE FUNCTION public.om_warranty_fault_route(
  p_warranty_entity uuid, p_fault_date date DEFAULT CURRENT_DATE
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r public.register_records%ROWTYPE;
  cfg jsonb := public.om_fac_retention_settings();
  actor uuid := public.app_actor();
  start_d date;
  end_d date;
  inside boolean;
  capital boolean;
  route text;
  cost_class text;
  result jsonb;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.register_records
   WHERE register_key = 'warranty_dlp' AND entity_id = p_warranty_entity AND is_current
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','warranty_record_not_found'));
  END IF;
  -- Scope: outside the record's project the record does not exist for the
  -- caller (no existence, contractor or DLP leakage across projects).
  IF NOT public.app_actor_is_system_admin()
     AND (r.site_id IS NULL
          OR NOT EXISTS (SELECT 1 FROM public.sites s
                          WHERE s.id = r.site_id
                            AND public.app_project_visible(s.project_id, 'warranty_dlp', 'view'::"PermissionAction"))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail','warranty_record_not_found'));
  END IF;
  start_d := nullif(r.data ->> 'start_date','')::date;
  end_d := coalesce(nullif(r.data ->> 'end_date','')::date,
    CASE WHEN start_d IS NOT NULL AND coalesce(nullif(r.data ->> 'months','')::numeric,0) > 0
         THEN (start_d + (nullif(r.data ->> 'months','')::int || ' months')::interval)::date END);
  inside := end_d IS NOT NULL AND p_fault_date <= end_d
            AND nullif(r.data ->> 'fac_date','') IS NULL;
  capital := lower(coalesce(r.data ->> 'capital_replacement','false')) IN ('true','1','yes');
  route := CASE WHEN inside THEN 'EXECUTING_CONTRACTOR' ELSE 'OM' END;
  cost_class := CASE
    WHEN capital THEN coalesce(cfg #>> '{cost_class_rules,capital_replacement}','CAPEX')
    WHEN inside THEN coalesce(cfg #>> '{cost_class_rules,warranty}','OPEX')
    ELSE coalesce(cfg #>> '{cost_class_rules,post_warranty}','OPEX') END;
  result := jsonb_build_object(
    'warranty_entity_id', r.entity_id, 'site_id', r.site_id,
    'contract_id', nullif(r.data ->> 'contract_id',''),
    'contractor_record_id', nullif(r.data ->> 'contractor_record_id',''),
    'discipline', nullif(r.data ->> 'discipline',''),
    'fault_date', p_fault_date, 'dlp_start_date', start_d, 'dlp_end_date', end_d,
    'inside_dlp', inside, 'route_to', route,
    'cost_class', cost_class, 'can_execute', false);
  IF coalesce((cfg ->> 'enabled')::boolean,false)
     AND coalesce((cfg ->> 'auto_route_dlp_fault_to_contractor')::boolean,true)
     AND to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    PERFORM public.automation_emit_event('om', 'warranty_fault_routed', result,
      'om:warranty-fault:' || r.entity_id::text || ':' || p_fault_date::text);
  END IF;
  RETURN result;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_fac_retention_settings()',
    'om_fac_contract_guard(uuid)',
    'om_fac_critical_snags(uuid)',
    'om_fac_retention_status(uuid)',
    'om_fac_emit(uuid,text,uuid,text,jsonb)',
    'om_fac_recommend(uuid,text,text)',
    'om_fac_approve(uuid,text)',
    'om_retention_release(uuid,text)',
    'om_warranty_fault_route(uuid,date)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'om_fac_retention_warranty_applied', 'setting', 'om.fac',
       jsonb_build_object('migration', 999737, 'pack', 'om 7/8', 'default_off', true,
                          'new_table', false, 'can_execute', false),
       'Migration 999737: O&M FAC recommendation, Delivery approval, retention release and warranty routing over existing contracts/registers.'
WHERE NOT EXISTS (
  SELECT 1 FROM public.audit_log WHERE action = 'om_fac_retention_warranty_applied');


-- ============================================================ folded #4473
-- Folded #4473 (999737, O&M PR7 of 8): FAC, retention release
-- (building on the payment-milestone PO/IPC carrier #4452 / 999997), warranty
-- fault routing, CAPEX/OPEX cost lines and financial material reconciliation.
-- OFF by default. Mirror: db/sql/202701021251_om_fac_retention_warranty.sql (identical).
--
-- WHAT
--   * om_fac_certificates: Final Acceptance per project/site/contractor.
--     Issuing requires no open critical fault in scope and DLP ended (or a
--     recorded waiver reason by a System Admin with step-up). FAC ends
--     contract custody: an append-only custody_transfers row (the one ledger) moves
--     contract custody to OM; site-less FAC writes no custody row.
--   * om_retention_releases: the retention (holdback) released against an
--     issued FAC, carrying the existing PO/IPC references from #4452
--     (procurement order + ipc_no) instead of a parallel finance ledger.
--     Creator never approves their own release; release emits via Outbox.
--   * Warranty routing: om_fault_warranty_route decides, for one fault,
--     whether it is a warranty/DLP fault (open warranty_dlp claim for the
--     site, or FAC not yet issued while DLP runs) and then creates exactly
--     one corrective_work_orders entry draft for the contractor (the 999999
--     pattern, idempotent), or an O&M fault that stays in om_faults.
--   * om_cost_lines: CAPEX/OPEX lines per project/fault/contractor with
--     custody holder; material reconciliation is financial: variance_qty =
--     issued - returned - consumed, variance_value = variance_qty x unit
--     cost; a line with non-zero variance cannot close without a reason and
--     a second-person approval recorded on the line.
-- Every door passes om_scope_check (O&M PR5) for its service surface
-- (documents for FAC, exports for retention, rules for routing, audit for
-- reconciliation reads): FORCE RLS + custody scope + project scope hold
-- unchanged. On-premise; project_id NOT NULL; contractors + custody holder
-- named wherever money or material moves; no tenant/SaaS; no trigger
-- dropped; AI can_execute hard false (AI proposes, a person approves).
-- Dependency: the O&M PR5/PR6 carriers (om_faults, om_scope_check,
-- om_require_actor) sort before 999737 in the unified O&M sequence, so
-- this section replays after them and before the 9997 sweep.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.fac',
        '{"version": 0, "enabled": false, "retention_release_pct": 100, "require_dlp_end": true, "require_zero_critical_snags": true, "auto_route_dlp_fault_to_contractor": true, "default_retention_pct": 0, "cost_class_rules": {"warranty": "OPEX", "post_warranty": "OPEX", "capital_replacement": "CAPEX"}, "material_variance_tolerance_qty": 0, "ai": {"can_execute": false}}'::jsonb,
        'O&M FAC and costs (999737): switch (off by default), retention release percent on FAC, DLP-end requirement and material variance tolerance. AI can_execute stays false. Changed only through admin_save_om_fac.',
        now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_fac' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_fac BEFORE INSERT ON public.settings FOR EACH ROW
      WHEN (NEW.key = 'om.fac') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_fac_update' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_fac_update BEFORE UPDATE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.fac' OR NEW.key = 'om.fac') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_fac_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_fac_delete BEFORE DELETE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.fac') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.fac', 'data', 'object',
   '{"version": 0, "enabled": false, "retention_release_pct": 100, "require_dlp_end": true, "require_zero_critical_snags": true, "auto_route_dlp_fault_to_contractor": true, "default_retention_pct": 0, "cost_class_rules": {"warranty": "OPEX", "post_warranty": "OPEX", "capital_replacement": "CAPEX"}, "material_variance_tolerance_qty": 0, "ai": {"can_execute": false}}'::jsonb,
   'admin_save_om_fac', '/admin/settings/screens/om-fac',
   'O&M FAC and costs (999737): switch (off by default), retention release percent, DLP-end requirement, material variance tolerance; AI can_execute hard false.',
   'om fac (999737): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","retention_release_pct","require_dlp_end","require_zero_critical_snags","auto_route_dlp_fault_to_contractor","default_retention_pct","cost_class_rules","material_variance_tolerance_qty","ai"]}'::jsonb,
   '{"control":"json","section":"screens/om-fac","label_en":"O&M FAC and costs","label_ar":"القبول النهائي والتكاليف","order":121}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/screens/om-fac","en":"O&M FAC settings screen","ar":"شاشة إعدادات القبول النهائي"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- One custody ledger only: public.custody_transfers (999721/999722); no parallel custody table.

CREATE TABLE IF NOT EXISTS public.om_fac_certificates (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  site_id              uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  contractor_record_id uuid NOT NULL,
  custody_holder_id    uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  status               text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','rejected')),
  dlp_end              date,
  waiver_reason        text CHECK (waiver_reason IS NULL OR char_length(btrim(waiver_reason)) BETWEEN 3 AND 1000),
  retention_total      numeric(18,2) NOT NULL DEFAULT 0 CHECK (retention_total >= 0),
  currency             text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  issued_by            uuid REFERENCES public.users (id) ON DELETE SET NULL,
  issued_at            timestamptz,
  ai_can_execute       boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  idempotency_key      text CHECK (idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 8 AND 200),
  version              integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by           uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'issued' OR (issued_by IS NOT NULL AND issued_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS om_fac_one_issued
  ON public.om_fac_certificates (project_id, coalesce(site_id, '00000000-0000-0000-0000-000000000000'::uuid), contractor_record_id)
  WHERE status = 'issued';
CREATE INDEX IF NOT EXISTS om_fac_project_idx ON public.om_fac_certificates (project_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS om_fac_idempotency_uq ON public.om_fac_certificates (idempotency_key) WHERE idempotency_key IS NOT NULL;
COMMENT ON TABLE public.om_fac_certificates IS '999737: Final Acceptance certificates; issuing ends contract custody and unlocks retention release.';

CREATE TABLE IF NOT EXISTS public.om_retention_releases (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fac_id               uuid NOT NULL REFERENCES public.om_fac_certificates (id) ON DELETE RESTRICT,
  project_id           uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  contractor_record_id uuid NOT NULL,
  custody_holder_id    uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  amount               numeric(18,2) NOT NULL CHECK (amount > 0),
  currency             text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  po_ref               text CHECK (po_ref IS NULL OR char_length(btrim(po_ref)) BETWEEN 1 AND 200),
  ipc_no               text CHECK (ipc_no IS NULL OR char_length(btrim(ipc_no)) BETWEEN 1 AND 200),
  status               text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','released','rejected')),
  requested_by         uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  approved_by          uuid REFERENCES public.users (id) ON DELETE SET NULL,
  released_by          uuid REFERENCES public.users (id) ON DELETE SET NULL,
  released_at          timestamptz,
  ai_can_execute       boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  idempotency_key      text CHECK (idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 8 AND 200),
  version              integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (approved_by IS NULL OR approved_by <> requested_by),
  CHECK (released_by IS NULL OR (released_by <> requested_by AND released_by <> approved_by)),
  CHECK (status <> 'released' OR (approved_by IS NOT NULL AND released_by IS NOT NULL AND released_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS om_retention_project_idx ON public.om_retention_releases (project_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS om_retention_idempotency_uq ON public.om_retention_releases (idempotency_key) WHERE idempotency_key IS NOT NULL;
COMMENT ON TABLE public.om_retention_releases IS '999737: retention (holdback) releases against an issued FAC, carrying PO/IPC references from #4452; creator never approves.';

CREATE TABLE IF NOT EXISTS public.om_cost_lines (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  fault_id             uuid, -- om_faults id (sibling carrier); existence validated in om_cost_line_create
  contractor_record_id uuid,
  custody_holder_id    uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  cost_class           text NOT NULL CHECK (cost_class IN ('CAPEX','OPEX')),
  description          text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 400),
  amount               numeric(18,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  currency             text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  material_ref         text CHECK (material_ref IS NULL OR char_length(btrim(material_ref)) BETWEEN 1 AND 200),
  qty_issued           numeric(18,4) NOT NULL DEFAULT 0 CHECK (qty_issued >= 0),
  qty_returned         numeric(18,4) NOT NULL DEFAULT 0 CHECK (qty_returned >= 0),
  qty_consumed         numeric(18,4) NOT NULL DEFAULT 0 CHECK (qty_consumed >= 0),
  unit_cost            numeric(18,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  variance_qty         numeric(18,4) GENERATED ALWAYS AS (qty_issued - qty_returned - qty_consumed) STORED,
  variance_value       numeric(18,2) GENERATED ALWAYS AS
    (round((qty_issued - qty_returned - qty_consumed) * unit_cost, 2)) STORED,
  status               text NOT NULL DEFAULT 'open' CHECK (status IN ('open','reconciled','closed')),
  variance_reason      text CHECK (variance_reason IS NULL OR char_length(btrim(variance_reason)) BETWEEN 3 AND 1000),
  variance_approved_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  ai_can_execute       boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  idempotency_key      text CHECK (idempotency_key IS NULL OR char_length(btrim(idempotency_key)) BETWEEN 8 AND 200),
  version              integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by           uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (qty_returned + qty_consumed <= qty_issued OR variance_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS om_cost_lines_project_idx
  ON public.om_cost_lines (project_id, cost_class, status);
CREATE INDEX IF NOT EXISTS om_cost_lines_fault_idx ON public.om_cost_lines (fault_id) WHERE fault_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS om_cost_lines_idempotency_uq ON public.om_cost_lines (idempotency_key) WHERE idempotency_key IS NOT NULL;
COMMENT ON TABLE public.om_cost_lines IS '999737: CAPEX/OPEX lines with financial material reconciliation (variance qty and value generated, never hand-written).';

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_fac_certificates','om_retention_releases','om_cost_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'rls_definer') THEN
      EXECUTE format('CREATE POLICY rls_definer ON public.%I TO sham_definer USING (true) WITH CHECK (true)', t);
    END IF;
    IF t = 'om_fac_certificates' AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'project_isolation') THEN
      EXECUTE format('CREATE POLICY project_isolation ON public.%I AS RESTRICTIVE TO sham_app, sham_app USING (public.app_project_visible(project_id)) WITH CHECK (public.app_project_visible(project_id))', t);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'om_project_scope') THEN
      EXECUTE format('CREATE POLICY om_project_scope ON public.%I AS RESTRICTIVE TO sham_app, sham_app USING (public.app_project_visible(project_id)) WITH CHECK (public.app_project_visible(project_id))', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON public.%I FROM %I', t, r);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO sham_definer', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
      EXECUTE format('GRANT SELECT, DELETE ON public.%I TO sham_reset_owner', t);
    END IF;
  END LOOP;
END $$;

-- Shared O&M doors (also defined by the O&M core carriers; CREATE OR REPLACE
-- keeps this carrier replayable on its own and identical when they merge).
CREATE OR REPLACE FUNCTION public.om_require_actor() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om: signed-in actor required' USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_scope_check(
  p_surface text, p_project uuid, p_contractor uuid, p_custody uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.om_require_actor();
  IF p_surface NOT IN ('documents','exports','rules','audit','reports') THEN RETURN false; END IF;
  IF p_project IS NULL OR NOT public.app_project_visible(p_project) THEN RETURN false; END IF;
  IF p_custody IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_custody) THEN
    RETURN false;
  END IF;
  -- Contractor scope: the identity must be a live contractors register
  -- record (never a free-text / invented uuid), and when the contractor is
  -- already linked to contracts it must be linked to this project (through
  -- the contract site or origin project); an unlinked live contractor may
  -- only enter through the FAC door that creates the first linkage.
  IF p_contractor IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.register_records r
                    WHERE r.register_key = 'contractors' AND r.entity_id = p_contractor
                      AND r.is_current AND r.state <> 'voided') THEN
      RETURN false;
    END IF;
    IF EXISTS (SELECT 1 FROM public.pmo_contracts c WHERE c.contractor_record_id = p_contractor)
       AND NOT EXISTS (SELECT 1 FROM public.pmo_contracts c
                        LEFT JOIN public.sites s ON s.id = c.site_id
                        WHERE c.contractor_record_id = p_contractor
                          AND (s.project_id = p_project OR c.origin_project_id = p_project)) THEN
      RETURN false;
    END IF;
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'om.fac'),
    '{"version":0,"enabled":false,"retention_release_pct":100,"require_dlp_end":true,"require_zero_critical_snags":true,"auto_route_dlp_fault_to_contractor":true,"default_retention_pct":0,"cost_class_rules":{"warranty":"OPEX","post_warranty":"OPEX","capital_replacement":"CAPEX"},"material_variance_tolerance_qty":0,"ai":{"can_execute":false}}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.om_fac_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_fac_cfg();
BEGIN
  PERFORM public.om_require_actor();
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'O&M FAC and costs are switched off in Settings.'));
  END IF;
  RETURN cfg;
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_emit(p_event text, p_subject jsonb, p_dedupe text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE prior text := coalesce(current_setting('app.automation_emit', true), '');
BEGIN
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN RETURN; END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN RETURN; END IF;
  BEGIN
    PERFORM public.automation_emit_event('om_fac', 'om_' || p_event, p_subject, p_dedupe);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.automation_event_outbox (source, event, subject, subject_key, dedupe_key, status, attempts, last_error, available_at)
    VALUES ('om_fac', 'om_' || p_event, p_subject, public.automation_event_subject_key(p_subject, p_dedupe), p_dedupe, 'pending', 0, left(SQLERRM, 500), now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END;
  PERFORM set_config('app.automation_emit', prior, true);
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  PERFORM public.om_require_actor();
  IF NOT public.app_actor_is_system_admin()
     AND NOT public.app_has_permission(public.app_actor(), 'admin.settings', 'view'::"PermissionAction") THEN
    RAISE EXCEPTION 'om fac settings: admin.settings view only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'om.fac';
  RETURN public.om_fac_cfg() || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_om_fac(p_config jsonb, p_reason text, p_version integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; k text; errs jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'om fac: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'om.fac' FOR UPDATE;
  cur := public.om_fac_cfg();
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_config) LOOP
    IF k NOT IN ('enabled','retention_release_pct','require_dlp_end','require_zero_critical_snags','auto_route_dlp_fault_to_contractor','default_retention_pct','cost_class_rules','material_variance_tolerance_qty','ai') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.');
  END IF;
  IF coalesce((p_config -> 'ai' ->> 'can_execute')::boolean, false) THEN
    errs := errs || public.reg_err_item('/ai/can_execute', 'invalid', 'AI can_execute stays false.');
  END IF;
  IF coalesce((p_config ->> 'retention_release_pct')::numeric, (cur ->> 'retention_release_pct')::numeric, -1) NOT BETWEEN 0 AND 100 THEN
    errs := errs || public.reg_err_item('/retention_release_pct', 'invalid', 'Between 0 and 100.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  UPDATE public.settings
     SET value = (cur || p_config || jsonb_build_object('version', v + 1, 'ai', jsonb_build_object('can_execute', false))),
         updated_by = public.app_actor(), updated_at = now()
   WHERE key = 'om.fac';
  PERFORM public.log_audit_write('om_fac_saved', 'setting', 'om.fac', cur, public.om_fac_cfg(), p_reason);
  RETURN public.om_fac_json();
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_create(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.om_fac_certificates%ROWTYPE;
  proj uuid := nullif(p_input ->> 'project_id', '')::uuid;
  contractor uuid := nullif(p_input ->> 'contractor_record_id', '')::uuid;
  custody uuid := nullif(p_input ->> 'custody_holder_id', '')::uuid;
BEGIN
  PERFORM public.om_fac_require_enabled();
  IF proj IS NULL OR contractor IS NULL OR custody IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'project_id, contractor and custody holder are required.'));
  END IF;
  IF NOT public.om_scope_check('documents', proj, contractor, custody) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  IF nullif(p_input ->> 'site_id', '') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.sites s
        WHERE s.id = (p_input ->> 'site_id')::uuid AND s.project_id = proj) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'site_id does not belong to project_id.'));
  END IF;
  IF nullif(btrim(coalesce(p_input ->> 'idempotency_key', '')), '') IS NOT NULL THEN
    SELECT * INTO f FROM public.om_fac_certificates
     WHERE idempotency_key = btrim(p_input ->> 'idempotency_key');
    IF FOUND THEN
      IF f.project_id <> proj OR f.contractor_record_id <> contractor THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'idempotency_key already used for another FAC.'));
      END IF;
      RETURN to_jsonb(f) || jsonb_build_object('ai_can_execute', false, 'idempotent_replay', true);
    END IF;
  END IF;
  INSERT INTO public.om_fac_certificates
    (project_id, site_id, contractor_record_id, custody_holder_id, dlp_end,
     retention_total, currency, created_by, idempotency_key)
  VALUES (proj, nullif(p_input ->> 'site_id', '')::uuid, contractor, custody,
     nullif(p_input ->> 'dlp_end', '')::date,
     coalesce((p_input ->> 'retention_total')::numeric, 0),
     coalesce(nullif(p_input ->> 'currency', ''), 'LYD'), public.app_actor(),
     nullif(btrim(coalesce(p_input ->> 'idempotency_key', '')), ''))
  ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
  RETURNING * INTO f;
  IF f.id IS NULL THEN
    SELECT * INTO f FROM public.om_fac_certificates
     WHERE idempotency_key = btrim(p_input ->> 'idempotency_key');
    RETURN to_jsonb(f) || jsonb_build_object('ai_can_execute', false, 'idempotent_replay', true);
  END IF;
  PERFORM public.log_audit_write('om_fac_created', 'om_fac', f.id::text, NULL,
    jsonb_build_object('project_id', proj, 'contractor_record_id', contractor), NULL);
  RETURN to_jsonb(f) || jsonb_build_object('ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_issue(p_fac uuid, p_waiver_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_fac_require_enabled(); f public.om_fac_certificates%ROWTYPE; crit_open boolean := false;
BEGIN
  SELECT * INTO f FROM public.om_fac_certificates WHERE id = p_fac FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_scope_check('documents', f.project_id, f.contractor_record_id, f.custody_holder_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  IF f.status = 'issued' THEN
    RETURN to_jsonb(f) || jsonb_build_object('ai_can_execute', false, 'idempotent_replay', true);
  END IF;
  IF f.status <> 'draft' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a draft FAC can be issued.'));
  END IF;
  IF public.app_actor() = f.created_by THEN
    PERFORM public.wf_err('self_approval_forbidden', jsonb_build_object('detail',
      'The FAC creator cannot issue their own FAC.'));
  END IF;
  IF coalesce((cfg ->> 'require_zero_critical_snags')::boolean, true)
     AND to_regclass('public.om_faults') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.om_faults x WHERE x.project_id = $1
               AND ($2::uuid IS NULL OR x.site_id = $2)
               AND x.severity = ''critical''
               AND x.status IN (''reported'',''assigned'',''dispatched'',''in_progress''))'
      INTO crit_open USING f.project_id, f.site_id;
    IF crit_open THEN
      PERFORM public.wf_err('open_snags', jsonb_build_object('detail', 'Open critical faults block FAC.'));
    END IF;
  END IF;
  IF coalesce((cfg ->> 'require_dlp_end')::boolean, true)
     AND f.dlp_end IS NOT NULL AND f.dlp_end > current_date THEN
    IF coalesce(btrim(p_waiver_reason), '') = '' OR NOT public.app_actor_is_system_admin()
       OR NOT public.app_ctx_stepup() THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
        'DLP has not ended; a System Admin waiver with reason and step-up is required.'));
    END IF;
  END IF;
  UPDATE public.om_fac_certificates
     SET status = 'issued', issued_by = public.app_actor(), issued_at = now(),
         waiver_reason = nullif(btrim(p_waiver_reason), ''), version = version + 1, updated_at = now()
   WHERE id = f.id RETURNING * INTO f;
  IF f.site_id IS NOT NULL AND to_regclass('public.custody_transfers') IS NOT NULL THEN
    EXECUTE 'INSERT INTO public.custody_transfers
      (site_id, project_id, discipline, contract_owner, operational_custody,
       custody_kind, custody_phase, verification, entity_type, entity_id,
       entity_ref, from_holder, to_holder, from_kind, to_kind, trigger_type,
       decision, idempotency_key, reason, recorded_by)
    VALUES ($1, $2, ''FULL_SITE'', ''OM'', ''OM'',
            ''CONTRACT'', ''OM'', ''VERIFIED'', ''om_fac_certificate'', $3,
            $4, ''contractor'', ''operational_custody:OM'',
            ''DELIVERY'', ''OM'', ''FAC'', ''ACCEPT'',
            ''om:fac:'' || $3,
            ''FAC issued: contract custody ends, operational custody (OM) begins.'',
            public.app_actor())
    ON CONFLICT (idempotency_key) DO NOTHING'
    USING f.site_id, f.project_id, f.id::text, f.contractor_record_id::text;
  END IF;
  PERFORM public.log_audit_write('om_fac_issued', 'om_fac', f.id::text, NULL,
    jsonb_build_object('project_id', f.project_id, 'retention_total', f.retention_total), p_waiver_reason);
  PERFORM public.om_fac_emit('fac_issued',
    jsonb_build_object('event_name', 'om.fac_issued', 'record_id', f.id::text, 'fac_id', f.id::text,
      'project_id', f.project_id, 'site_id', f.site_id, 'contractor_record_id', f.contractor_record_id),
    'om:fac_issued:' || f.id::text || ':' || f.version::text);
  RETURN to_jsonb(f) || jsonb_build_object('ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_retention_request(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_fac_require_enabled();
  f public.om_fac_certificates%ROWTYPE; r public.om_retention_releases%ROWTYPE;
  amt numeric := coalesce((p_input ->> 'amount')::numeric, 0); already numeric;
BEGIN
  SELECT * INTO f FROM public.om_fac_certificates
   WHERE id = nullif(p_input ->> 'fac_id', '')::uuid FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_scope_check('exports', f.project_id, f.contractor_record_id, f.custody_holder_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  IF f.status <> 'issued' THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Retention releases only against an issued FAC.'));
  END IF;
  IF nullif(btrim(coalesce(p_input ->> 'idempotency_key', '')), '') IS NOT NULL THEN
    SELECT * INTO r FROM public.om_retention_releases
     WHERE idempotency_key = btrim(p_input ->> 'idempotency_key');
    IF FOUND THEN
      IF r.fac_id <> f.id OR r.amount <> amt THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'idempotency_key already used for another retention release.'));
      END IF;
      RETURN to_jsonb(r) || jsonb_build_object('ai_can_execute', false, 'idempotent_replay', true);
    END IF;
  END IF;
  SELECT coalesce(sum(amount), 0) INTO already FROM public.om_retention_releases
   WHERE fac_id = f.id AND status IN ('requested','approved','released');
  IF amt <= 0 OR already + amt > f.retention_total * coalesce((cfg ->> 'retention_release_pct')::numeric, 100) / 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'Amount exceeds the releasable retention for this FAC.'));
  END IF;
  INSERT INTO public.om_retention_releases
    (fac_id, project_id, contractor_record_id, custody_holder_id, amount, currency, po_ref, ipc_no, requested_by, idempotency_key)
  VALUES (f.id, f.project_id, f.contractor_record_id, f.custody_holder_id, amt, f.currency,
          nullif(p_input ->> 'po_ref', ''), nullif(p_input ->> 'ipc_no', ''), public.app_actor(),
          nullif(btrim(coalesce(p_input ->> 'idempotency_key', '')), ''))
  ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
  RETURNING * INTO r;
  IF r.id IS NULL THEN
    SELECT * INTO r FROM public.om_retention_releases
     WHERE idempotency_key = btrim(p_input ->> 'idempotency_key');
    RETURN to_jsonb(r) || jsonb_build_object('ai_can_execute', false, 'idempotent_replay', true);
  END IF;
  PERFORM public.log_audit_write('om_retention_requested', 'om_retention', r.id::text, NULL,
    jsonb_build_object('project_id', f.project_id, 'amount', amt, 'ipc_no', r.ipc_no), NULL);
  RETURN to_jsonb(r) || jsonb_build_object('ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_retention_decide(p_release uuid, p_action text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_retention_releases%ROWTYPE; nxt text;
  f public.om_fac_certificates%ROWTYPE;
BEGIN
  PERFORM public.om_fac_require_enabled();
  SELECT * INTO r FROM public.om_retention_releases WHERE id = p_release FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_scope_check('exports', r.project_id, r.contractor_record_id, r.custody_holder_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  -- Invoice-approval independence includes the permission itself: only an
  -- invoices approver (or System Admin) decides, never any project viewer.
  IF NOT public.app_actor_is_system_admin()
     AND NOT public.app_has_permission(public.app_actor(), 'invoices', 'approve'::"PermissionAction") THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF (p_action = 'approve' AND r.status IN ('approved','released'))
     OR (p_action = 'release' AND r.status = 'released')
     OR (p_action = 'reject' AND r.status = 'rejected') THEN
    RETURN to_jsonb(r) || jsonb_build_object('ai_can_execute', false, 'idempotent_replay', true);
  END IF;
  nxt := CASE
    WHEN p_action = 'approve' AND r.status = 'requested' THEN 'approved'
    WHEN p_action = 'release' AND r.status = 'approved' THEN 'released'
    WHEN p_action = 'reject' AND r.status IN ('requested','approved') THEN 'rejected'
    ELSE NULL END;
  IF nxt IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
      'Cannot ' || coalesce(p_action, '?') || ' a retention release in status ' || r.status || '.'));
  END IF;
  SELECT * INTO f FROM public.om_fac_certificates WHERE id = r.fac_id;
  IF p_action IN ('approve','release') AND public.app_actor() IN
       (r.requested_by, f.issued_by, f.created_by) THEN
    PERFORM public.wf_err('self_approval_forbidden', jsonb_build_object('detail',
      'The requester and the FAC creator/issuer cannot approve or release this retention release.'));
  END IF;
  IF p_action = 'release' AND public.app_actor() = r.approved_by THEN
    PERFORM public.wf_err('self_approval_forbidden', jsonb_build_object('detail',
      'The approver cannot also release the retention; a third person releases.'));
  END IF;
  UPDATE public.om_retention_releases SET
    status = nxt,
    approved_by = CASE WHEN p_action = 'approve' THEN public.app_actor() ELSE approved_by END,
    released_by = CASE WHEN p_action = 'release' THEN public.app_actor() ELSE released_by END,
    released_at = CASE WHEN p_action = 'release' THEN now() ELSE released_at END,
    version = version + 1, updated_at = now()
  WHERE id = r.id RETURNING * INTO r;
  PERFORM public.log_audit_write('om_retention_' || nxt, 'om_retention', r.id::text, NULL,
    jsonb_build_object('project_id', r.project_id, 'amount', r.amount), NULL);
  IF nxt = 'released' THEN
    PERFORM public.om_fac_emit('retention_released',
      jsonb_build_object('event_name', 'om.retention_released', 'record_id', r.id::text,
        'project_id', r.project_id, 'amount', r.amount, 'currency', r.currency, 'ipc_no', r.ipc_no),
      'om:retention_released:' || r.id::text || ':' || r.version::text);
  END IF;
  RETURN to_jsonb(r) || jsonb_build_object('ai_can_execute', false);
END $$;

-- Warranty routing: DLP/warranty faults go to the contractor as exactly one
-- corrective_work_orders entry draft; everything else stays an O&M fault.
CREATE OR REPLACE FUNCTION public.om_fault_warranty_route(p_fault uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f record; warranty boolean; cwo_id uuid;
BEGIN
  PERFORM public.om_fac_require_enabled();
  IF to_regclass('public.om_faults') IS NULL THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'O&M faults are not installed in this deployment.'));
  END IF;
  EXECUTE 'SELECT * FROM public.om_faults WHERE id = $1 FOR UPDATE' INTO f USING p_fault;
  IF f IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_scope_check('rules', f.project_id, f.contractor_record_id, f.custody_holder_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  warranty := EXISTS (SELECT 1 FROM public.register_records r
                       WHERE r.register_key = 'warranty_dlp' AND r.is_current AND r.state <> 'voided'
                         AND coalesce(r.data ->> 'claim_status', '') IN ('Raised','Accepted')
                         AND (r.site_id = f.site_id OR r.data ->> 'project_id' = f.project_id::text))
           OR EXISTS (SELECT 1 FROM public.om_fac_certificates c
                       WHERE c.project_id = f.project_id
                         AND (f.site_id IS NULL OR c.site_id = f.site_id)
                         AND c.status <> 'issued' AND c.dlp_end IS NOT NULL AND c.dlp_end >= current_date);
  IF warranty AND f.contractor_record_id IS NOT NULL THEN
    SELECT id INTO cwo_id FROM public.register_records c
     WHERE c.register_key = 'corrective_work_orders'
       AND c.data ->> 'source_om_fault_id' = f.id::text AND c.state <> 'voided'
     LIMIT 1;
    IF cwo_id IS NULL THEN
      INSERT INTO public.register_records
        (entity_id, register_key, site_id, is_global, is_current, state, created_by, data, source)
      VALUES (gen_random_uuid(), 'corrective_work_orders', f.site_id, false, true, 'entry', public.app_actor(),
        jsonb_build_object('wo_no', 'CWO-OM-' || left(f.id::text, 8), 'title', f.title,
          'source', 'Warranty', 'priority', CASE f.severity WHEN 'critical' THEN 'High' ELSE 'Medium' END,
          'status', 'Reported', 'reported_date', to_char(current_date, 'YYYY-MM-DD'),
          'contractor_record_id', f.contractor_record_id::text,
          'source_register', 'om_faults', 'source_om_fault_id', f.id::text,
          'project_id', f.project_id::text),
        'automation')
      RETURNING id INTO cwo_id;
    END IF;
    PERFORM public.log_audit_write('om_fault_warranty_routed', 'om_fault', f.id::text, NULL,
      jsonb_build_object('project_id', f.project_id, 'corrective_work_order_id', cwo_id), NULL);
    RETURN jsonb_build_object('route', 'warranty_contractor', 'fault_id', f.id,
      'corrective_work_order_id', cwo_id, 'ai_can_execute', false);
  END IF;
  RETURN jsonb_build_object('route', 'om_operations', 'fault_id', f.id, 'ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_cost_line_create(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.om_cost_lines%ROWTYPE; fault_ok boolean := false;
  proj uuid := nullif(p_input ->> 'project_id', '')::uuid;
  contractor uuid := nullif(p_input ->> 'contractor_record_id', '')::uuid;
  custody uuid := nullif(p_input ->> 'custody_holder_id', '')::uuid;
BEGIN
  PERFORM public.om_fac_require_enabled();
  IF proj IS NULL OR custody IS NULL OR coalesce(p_input ->> 'cost_class', '') NOT IN ('CAPEX','OPEX') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'project_id, custody holder and CAPEX/OPEX class are required.'));
  END IF;
  IF NOT public.om_scope_check('audit', proj, contractor, custody) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  IF nullif(p_input ->> 'fault_id', '') IS NOT NULL THEN
    IF to_regclass('public.om_faults') IS NULL THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'O&M faults are not installed in this deployment.'));
    END IF;
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.om_faults WHERE id = $1 AND project_id = $2)'
      INTO fault_ok USING (p_input ->> 'fault_id')::uuid, proj;
    IF NOT fault_ok THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'fault_id does not belong to project_id.'));
    END IF;
  END IF;
  IF nullif(btrim(coalesce(p_input ->> 'idempotency_key', '')), '') IS NOT NULL THEN
    SELECT * INTO c FROM public.om_cost_lines
     WHERE idempotency_key = btrim(p_input ->> 'idempotency_key');
    IF FOUND THEN
      IF c.project_id <> proj OR c.cost_class <> (p_input ->> 'cost_class') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'idempotency_key already used for another cost line.'));
      END IF;
      RETURN to_jsonb(c) || jsonb_build_object('ai_can_execute', false, 'idempotent_replay', true);
    END IF;
  END IF;
  INSERT INTO public.om_cost_lines
    (project_id, fault_id, contractor_record_id, custody_holder_id, cost_class, description,
     amount, currency, material_ref, qty_issued, qty_returned, qty_consumed, unit_cost, created_by, idempotency_key)
  VALUES (proj, nullif(p_input ->> 'fault_id', '')::uuid, contractor, custody,
     p_input ->> 'cost_class', btrim(p_input ->> 'description'),
     coalesce((p_input ->> 'amount')::numeric, 0), coalesce(nullif(p_input ->> 'currency', ''), 'LYD'),
     nullif(p_input ->> 'material_ref', ''),
     coalesce((p_input ->> 'qty_issued')::numeric, 0), coalesce((p_input ->> 'qty_returned')::numeric, 0),
     coalesce((p_input ->> 'qty_consumed')::numeric, 0), coalesce((p_input ->> 'unit_cost')::numeric, 0),
     public.app_actor(), nullif(btrim(coalesce(p_input ->> 'idempotency_key', '')), ''))
  ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
  RETURNING * INTO c;
  PERFORM public.log_audit_write('om_cost_line_created', 'om_cost_line', c.id::text, NULL,
    jsonb_build_object('project_id', proj, 'cost_class', c.cost_class, 'variance_value', c.variance_value), NULL);
  RETURN to_jsonb(c) || jsonb_build_object('ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_cost_line_close(p_line uuid, p_variance_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_fac_require_enabled(); c public.om_cost_lines%ROWTYPE;
  tol numeric := coalesce((cfg ->> 'material_variance_tolerance_qty')::numeric, 0);
BEGIN
  SELECT * INTO c FROM public.om_cost_lines WHERE id = p_line FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_scope_check('audit', c.project_id, c.contractor_record_id, c.custody_holder_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  IF c.status = 'closed' THEN
    RETURN to_jsonb(c) || jsonb_build_object('ai_can_execute', false, 'idempotent_replay', true);
  END IF;
  IF abs(c.variance_qty) > tol THEN
    IF coalesce(btrim(p_variance_reason), '') = '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        'Material variance ' || c.variance_qty || ' (' || c.variance_value || ' ' || c.currency
        || ') needs a reason and second-person approval before closing.'));
    END IF;
    IF public.app_actor() = c.created_by THEN
      PERFORM public.wf_err('self_approval_forbidden', jsonb_build_object('detail',
        'The creator cannot approve their own material variance.'));
    END IF;
  END IF;
  UPDATE public.om_cost_lines SET
    status = 'closed',
    variance_reason = coalesce(nullif(btrim(p_variance_reason), ''), variance_reason),
    variance_approved_by = CASE WHEN abs(variance_qty) > tol THEN public.app_actor() ELSE variance_approved_by END,
    version = version + 1, updated_at = now()
  WHERE id = c.id RETURNING * INTO c;
  PERFORM public.log_audit_write('om_cost_line_closed', 'om_cost_line', c.id::text, NULL,
    jsonb_build_object('project_id', c.project_id, 'variance_qty', c.variance_qty,
      'variance_value', c.variance_value), p_variance_reason);
  RETURN to_jsonb(c) || jsonb_build_object('ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_cost_summary(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.om_fac_require_enabled();
  IF NOT public.om_scope_check('reports', p_project, NULL, NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  RETURN jsonb_build_object(
    'project_id', p_project,
    'capex_total', coalesce((SELECT sum(amount) FROM public.om_cost_lines
      WHERE project_id = p_project AND cost_class = 'CAPEX'), 0),
    'opex_total', coalesce((SELECT sum(amount) FROM public.om_cost_lines
      WHERE project_id = p_project AND cost_class = 'OPEX'), 0),
    'open_variance_value', coalesce((SELECT sum(variance_value) FROM public.om_cost_lines
      WHERE project_id = p_project AND status <> 'closed'), 0),
    'retention_released', coalesce((SELECT sum(amount) FROM public.om_retention_releases
      WHERE project_id = p_project AND status = 'released'), 0),
    'ai_can_execute', false);
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_require_actor()','om_scope_check(text,uuid,uuid,uuid)','om_fac_cfg()','om_fac_require_enabled()','om_fac_emit(text,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'om_fac_json()','admin_save_om_fac(jsonb,text,integer)','om_fac_create(jsonb)',
    'om_fac_issue(uuid,text)','om_retention_request(jsonb)','om_retention_decide(uuid,text)',
    'om_fault_warranty_route(uuid)','om_cost_line_create(jsonb)','om_cost_line_close(uuid,text)',
    'om_cost_summary(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_cost_lines','om_retention_releases','om_fac_certificates'] LOOP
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
SELECT 'om_fac_applied', 'setting', 'om.fac',
        jsonb_build_object('migration', 999737, 'enabled', false, 'ai_can_execute', false),
        'Migration 999737: FAC, retention release over PO/IPC (#4452), warranty fault routing, CAPEX/OPEX and financial material reconciliation; off by default.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_fac_applied');


-- Identity FKs, added NOT VALID then VALIDATE so existing rows are proven,
-- never assumed: actor identities on pmo_contracts, and the fault identity
-- when the operations carrier (om_faults) is present in the deployment.
DO $$
DECLARE spec text[];
BEGIN
  FOREACH spec SLICE 1 IN ARRAY ARRAY[
    ARRAY['pmo_contracts','delivery_financial_approved_by','users','om_fac_delivery_approver_fk'],
    ARRAY['pmo_contracts','contractor_access_withdrawn_by','users','om_fac_access_withdrawn_by_fk'],
    ARRAY['om_fac_certificates','custody_holder_id','users','om_fac_custody_holder_fk'],
    ARRAY['om_retention_releases','custody_holder_id','users','om_retention_custody_holder_fk'],
    ARRAY['om_cost_lines','custody_holder_id','users','om_cost_custody_holder_fk']
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = spec[4]) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.%I (id) ON DELETE SET NULL NOT VALID',
                     spec[1], spec[4], spec[2], spec[3]);
    END IF;
    EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', spec[1], spec[4]);
  END LOOP;
  IF to_regclass('public.om_faults') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'om_cost_lines_fault_fk') THEN
    ALTER TABLE public.om_cost_lines
      ADD CONSTRAINT om_cost_lines_fault_fk
      FOREIGN KEY (fault_id) REFERENCES public.om_faults (id) ON DELETE SET NULL NOT VALID;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'om_cost_lines_fault_fk') THEN
    ALTER TABLE public.om_cost_lines VALIDATE CONSTRAINT om_cost_lines_fault_fk;
  END IF;
END $$;

-- owning_unit was a free-text duplicate of the derived route/custody; the
-- route is derived (route_to) and custody lives in custody_transfers only.
DELETE FROM public.register_fields
 WHERE register_key = 'warranty_dlp' AND code = 'owning_unit';
UPDATE public.register_records
   SET data = data - 'owning_unit'
 WHERE register_key = 'warranty_dlp' AND data ? 'owning_unit';

-- Custody scope (999723) covers tables created after it; re-apply when present.
DO $$ BEGIN
  IF to_regprocedure('public.om_apply_custody_scope()') IS NOT NULL THEN
    PERFORM public.om_apply_custody_scope();
  END IF;
END $$;

-- AUTO batch1c 12846 appended body (same final definitions as 202701021248_om_escalation_cost)
-- appended here so a fresh install in byte order ends with them;
-- 12846 is the guarded forward path on an upgraded database.
-- 202701021248_om_escalation_cost: AUTO-16 on carrier #4482.
-- Escalation ladder om.operations.escalation [{after_pct,to,channel}]
-- (empty default = off): om_ticket_escalation_tick() runs inside the
-- 12840 SLA sweep when both carriers land, and from the daily
-- om_escalation_cost job seeded here. escalation_events(ticket,level)
-- is unique; the current on-call shift is notified first, then the
-- ladder role/group audience.
-- Ticket close -> cost lines in om_cost_lines, deduped by
-- idempotency_key (ticket,source): issued spares from warehouse
-- movements tagged to the ticket/work order, labour hours x the
-- om.fac labour_rate_per_hour setting, contractor invoice linked by
-- ticket/work-order reference, vendor SLA breach as a deduction draft
-- line. Classification reads om.fac cost_class_rules. Lines need a
-- project and a custody holder; without them the capture reports the
-- skip instead of inventing either.
-- Byte order runs 12846 before 999737 and before the #4463 ticket
-- tables: guarded body, same final doors appended to 999737; ticket
-- and on-call reads are inner-guarded so the tick activates when
-- #4463 lands.
-- Mirror: db/sql/202701021248_om_escalation_cost.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.escalation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL,
  level integer NOT NULL CHECK (level >= 1),
  after_pct numeric(8,2) NOT NULL DEFAULT 0,
  audience text NOT NULL DEFAULT '',
  channel text NOT NULL DEFAULT 'in_app',
  notified_user_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ticket_id, level)
);
ALTER TABLE public.escalation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escalation_events FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                  AND tablename = 'escalation_events'
                  AND policyname = 'escalation_events_door') THEN
    CREATE POLICY escalation_events_door ON public.escalation_events
      TO sham_app, pmis_app
  USING (public.app_actor() IS NOT NULL
             OR coalesce(public.app_ctx_get('job_name'), '') <> '')
      WITH CHECK (public.app_actor() IS NOT NULL
             OR coalesce(public.app_ctx_get('job_name'), '') <> '');
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE ON public.escalation_events TO sham_definer;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                    AND tablename = 'escalation_events'
                    AND policyname = 'escalation_events_door_sham') THEN
      CREATE POLICY escalation_events_door_sham ON public.escalation_events
        TO sham_definer USING (true) WITH CHECK (true);
    END IF;
  END IF;
END $$;
REVOKE ALL ON public.escalation_events FROM PUBLIC;

INSERT INTO public.job_registry (code, name_en, name_ar, cadence, is_active, description, updated_at)
VALUES ('om_escalation_cost', 'O&M escalation and ticket cost capture',
        'تصعيد التشغيل والصيانة والتقاط تكلفة التذاكر', 'daily', true,
        'AUTO-16 (12846): escalation ladder tick + closed-ticket cost lines. The ladder itself is off until om.operations.escalation is configured.',
        now())
ON CONFLICT (code) DO NOTHING;

-- om.fac gains the labour rate (0 = labour lines stay unpriced drafts).
DO $$ DECLARE v jsonb;
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    UPDATE public.settings_registry
       SET default_value = coalesce(default_value, '{}'::jsonb)
             || jsonb_build_object('labour_rate_per_hour', 0,
                                   'vendor_sla_deduction_pct', 0),
           updated_at = now()
     WHERE key = 'om.fac';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_escalation_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ops jsonb; fac jsonb;
BEGIN
  SELECT value INTO ops FROM public.settings WHERE key = 'om.operations';
  SELECT value INTO fac FROM public.settings WHERE key = 'om.fac';
  RETURN jsonb_build_object(
    'operations_enabled', coalesce((ops -> 'enabled') = 'true'::jsonb, false),
    'escalation', CASE WHEN jsonb_typeof(ops -> 'escalation') = 'array'
                       THEN ops -> 'escalation' ELSE '[]'::jsonb END,
    'resolution_minutes', coalesce(ops -> 'resolution_minutes', '{}'::jsonb),
    'cost_class_rules', coalesce(fac -> 'cost_class_rules',
      '{"warranty":"OPEX","post_warranty":"OPEX","capital_replacement":"CAPEX"}'::jsonb),
    'labour_rate_per_hour', coalesce((fac ->> 'labour_rate_per_hour')::numeric, 0),
    'vendor_sla_deduction_pct', coalesce((fac ->> 'vendor_sla_deduction_pct')::numeric, 0),
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_ticket_escalation_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_escalation_cfg();
  ladder jsonb := cfg -> 'escalation';
  t record; lvl record; idx int; pct numeric; target_min numeric;
  ids uuid[]; ev uuid; escalated int := 0; notified int := 0;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF to_regclass('public.om_tickets') IS NULL THEN
    RETURN jsonb_build_object('escalated', 0, 'skipped', 'om_tickets_absent',
      'can_execute', false);
  END IF;
  IF NOT coalesce((cfg ->> 'operations_enabled')::boolean, false)
     OR jsonb_array_length(ladder) = 0 THEN
    RETURN jsonb_build_object('escalated', 0, 'skipped', 'ladder_off',
      'can_execute', false);
  END IF;
  FOR t IN EXECUTE
    'SELECT id, priority, region_id, site_id, project_id, opened_at, title, '
    || 'assignee_user_id FROM public.om_tickets '
    || 'WHERE status IN (''open'',''in_progress'',''paused'')'
  LOOP
    target_min := coalesce((cfg -> 'resolution_minutes' ->> t.priority)::numeric, 0);
    IF target_min <= 0 THEN CONTINUE; END IF;
    pct := round(extract(epoch FROM (now() - t.opened_at)) / 60.0
                 / target_min * 100, 2);
    idx := 0;
    FOR lvl IN SELECT value AS v FROM jsonb_array_elements(ladder) LOOP
      idx := idx + 1;
      IF pct < coalesce((lvl.v ->> 'after_pct')::numeric, 100) THEN CONTINUE; END IF;
      INSERT INTO public.escalation_events
        (ticket_id, level, after_pct, audience, channel)
      VALUES (t.id, idx, coalesce((lvl.v ->> 'after_pct')::numeric, 100),
              coalesce(lvl.v ->> 'to', ''),
              coalesce(nullif(lvl.v ->> 'channel', ''), 'in_app'))
      ON CONFLICT (ticket_id, level) DO NOTHING
      RETURNING id INTO ev;
      IF ev IS NULL THEN CONTINUE; END IF;
      escalated := escalated + 1;
      ids := ARRAY[]::uuid[];
      -- On-call first: the current shift for the ticket scope.
      IF to_regclass('public.om_oncall_shifts') IS NOT NULL THEN
        EXECUTE 'SELECT coalesce(array_agg(DISTINCT user_id), ARRAY[]::uuid[]) '
          || 'FROM public.om_oncall_shifts WHERE user_id IS NOT NULL '
          || 'AND starts_at <= now() AND ends_at > now() '
          || 'AND (region_id IS NULL OR region_id = $1) '
          || 'AND (site_id IS NULL OR site_id = $2) '
          || 'AND (project_id IS NULL OR project_id = $3)'
          INTO ids USING t.region_id, t.site_id, t.project_id;
      END IF;
      IF cardinality(ids) = 0
         AND to_regprocedure('public.automation_flow_recipients(jsonb,integer,uuid,uuid)') IS NOT NULL
         AND coalesce(lvl.v ->> 'to', '') <> '' THEN
        SELECT coalesce(array_agg(DISTINCT r.user_id), ARRAY[]::uuid[]) INTO ids
          FROM public.automation_flow_recipients(
            CASE WHEN lvl.v ->> 'to' LIKE 'group:%'
                 THEN jsonb_build_object('type', 'group',
                        'group', substr(lvl.v ->> 'to', 7))
                 ELSE jsonb_build_object('type', 'role', 'role', lvl.v ->> 'to') END,
            t.region_id, NULL, NULL) r;
      END IF;
      IF cardinality(ids) = 0 AND t.assignee_user_id IS NOT NULL THEN
        ids := ARRAY[t.assignee_user_id];
      END IF;
      IF cardinality(ids) > 0 THEN
        BEGIN
          PERFORM public.notify_emit(ids, 'alert_rule',
            'O&M ticket escalated (level ' || idx || ')',
            'Ticket "' || coalesce(t.title, t.id::text) || '" is at ' || pct
              || '% of its resolution target.',
            '/om/tickets', NULL, t.region_id, 'om', 'none', NULL);
          notified := notified + cardinality(ids);
        EXCEPTION WHEN OTHERS THEN RAISE WARNING '[p1] swallowed SQL error: %', SQLERRM;
        END;
        UPDATE public.escalation_events SET notified_user_ids = ids WHERE id = ev;
      END IF;
      INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
      VALUES ('om-operations:ticket-escalated:' || t.id::text || ':' || idx,
              'om_operations', 'ticket_escalated',
              jsonb_build_object('ticket_id', t.id, 'level', idx, 'pct', pct,
                'audience', lvl.v ->> 'to', 'can_execute', false),
              public.automation_event_subject_key(
                jsonb_build_object('ticket_id', t.id::text),
                'om-operations:ticket-escalated:' || t.id::text || ':' || idx))
      ON CONFLICT (dedupe_key) DO NOTHING;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('escalated', escalated, 'notified', notified,
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_ticket_cost_capture(p_ticket uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_escalation_cfg();
  t jsonb; cwo jsonb; proj uuid; custody uuid; cls text; rule_key text;
  lines int := 0; skipped text[] := ARRAY[]::text[];
  r record; amt numeric; hours numeric; key text; breach boolean;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF to_regclass('public.om_tickets') IS NULL
     OR to_regclass('public.om_cost_lines') IS NULL THEN
    RETURN jsonb_build_object('lines', 0, 'skipped', 'tables_absent',
      'can_execute', false);
  END IF;
  EXECUTE 'SELECT to_jsonb(x) FROM public.om_tickets x WHERE id = $1'
    INTO t USING p_ticket;
  IF t IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce(t ->> 'status', '') NOT IN ('resolved', 'closed') THEN
    RETURN jsonb_build_object('lines', 0, 'skipped', 'ticket_open',
      'can_execute', false);
  END IF;
  proj := nullif(t ->> 'project_id', '')::uuid;
  IF proj IS NULL AND nullif(t ->> 'site_id', '') IS NOT NULL THEN
    SELECT s.project_id INTO proj FROM public.sites s
     WHERE s.id = (t ->> 'site_id')::uuid;
  END IF;
  custody := nullif(t ->> 'assignee_user_id', '')::uuid;
  IF custody IS NULL THEN custody := public.app_actor(); END IF;
  IF proj IS NULL OR custody IS NULL THEN
    RETURN jsonb_build_object('lines', 0,
      'skipped', CASE WHEN proj IS NULL THEN 'project_missing'
                      ELSE 'custody_holder_missing' END,
      'can_execute', false);
  END IF;
  SELECT to_jsonb(x) INTO cwo FROM public.register_records x
   WHERE x.register_key = 'corrective_work_orders' AND x.is_current
     AND x.entity_id::text = coalesce(t ->> 'work_order_record_id', '')
   ORDER BY x.version_no DESC LIMIT 1;
  rule_key := CASE WHEN coalesce(cwo -> 'data' ->> 'warranty_claim', '') = 'true'
                     OR coalesce(t ->> 'work_type', '') = 'CM' THEN 'warranty'
                   ELSE 'post_warranty' END;
  cls := CASE WHEN coalesce(cfg -> 'cost_class_rules' ->> rule_key, 'OPEX')
                   IN ('CAPEX', 'OPEX')
              THEN cfg -> 'cost_class_rules' ->> rule_key ELSE 'OPEX' END;

  -- Issued spares: warehouse movements tagged to ticket or work order.
  IF to_regclass('public.wh_movements') IS NOT NULL THEN
    FOR r IN
      SELECT m.id AS movement_id, l.item_id, i.item_code,
             sum(l.qty) AS qty
        FROM public.wh_movements m
        JOIN public.register_records w ON w.id = m.entity_id
        JOIN public.wh_movement_lines l ON l.movement_id = m.id
        JOIN public.warehouse_items i ON i.id = l.item_id
       WHERE m.kind = 'issue' AND m.status = 'posted'
         AND (w.data ->> 'ticket_id' = p_ticket::text
              OR w.data ->> 'work_order_record_id'
                   = coalesce(t ->> 'work_order_record_id', '')
              OR w.data ->> 'corrective_work_order_id'
                   = coalesce(t ->> 'work_order_record_id', ''))
       GROUP BY m.id, l.item_id, i.item_code
    LOOP
      key := 'om-ticket-cost:' || p_ticket::text || ':spare:' || r.movement_id::text
             || ':' || r.item_id::text;
      INSERT INTO public.om_cost_lines
        (project_id, fault_id, custody_holder_id, cost_class, description,
         amount, material_ref, qty_issued, qty_consumed, unit_cost,
         created_by, idempotency_key)
      VALUES (proj, p_ticket, custody, cls,
        left('Issued spare ' || r.item_code || ' for ticket '
             || coalesce(t ->> 'title', p_ticket::text), 400),
        0, r.item_code, r.qty, r.qty, 0, public.app_actor(), key)
      ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
      IF FOUND THEN lines := lines + 1; END IF;
    END LOOP;
  END IF;

  -- Labour: hours on the work order x the configured rate.
  hours := coalesce((cwo -> 'data' ->> 'labour_hours')::numeric,
                    (cwo -> 'data' ->> 'actual_hours')::numeric,
                    (t ->> 'labour_hours')::numeric, 0);
  IF hours > 0 THEN
    key := 'om-ticket-cost:' || p_ticket::text || ':labour';
    INSERT INTO public.om_cost_lines
      (project_id, fault_id, custody_holder_id, cost_class, description,
       amount, qty_issued, qty_consumed, unit_cost, created_by, idempotency_key)
    VALUES (proj, p_ticket, custody, cls,
      left('Labour ' || hours || ' h for ticket '
           || coalesce(t ->> 'title', p_ticket::text), 400),
      round(hours * coalesce((cfg ->> 'labour_rate_per_hour')::numeric, 0), 2),
      hours, hours, coalesce((cfg ->> 'labour_rate_per_hour')::numeric, 0),
      public.app_actor(), key)
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    IF FOUND THEN lines := lines + 1; END IF;
  ELSE
    skipped := skipped || 'labour_hours_missing';
  END IF;

  -- Contractor invoice linked by ticket / work-order reference.
  FOR r IN
    SELECT x.entity_id, coalesce((x.data ->> 'amount')::numeric, 0) AS amount,
           x.data ->> 'invoice_no' AS invoice_no
      FROM public.register_records x
     WHERE x.register_key = 'invoices' AND x.is_current AND x.state <> 'voided'
       AND (x.data ->> 'ticket_id' = p_ticket::text
            OR x.data ->> 'corrective_work_order_id'
                 = coalesce(t ->> 'work_order_record_id', ''))
  LOOP
    key := 'om-ticket-cost:' || p_ticket::text || ':invoice:' || r.entity_id::text;
    INSERT INTO public.om_cost_lines
      (project_id, fault_id, contractor_record_id, custody_holder_id, cost_class,
       description, amount, created_by, idempotency_key)
    VALUES (proj, p_ticket, r.entity_id, custody, cls,
      left('Contractor invoice ' || coalesce(r.invoice_no, r.entity_id::text)
           || ' for ticket ' || coalesce(t ->> 'title', p_ticket::text), 400),
      r.amount, public.app_actor(), key)
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    IF FOUND THEN lines := lines + 1; END IF;

    -- Vendor SLA breach -> deduction draft line (never auto-applied).
    breach := coalesce(t ->> 'sla_state', '') = 'BREACHED'
              OR nullif(t ->> 'breached_at', '') IS NOT NULL;
    IF breach AND coalesce((cfg ->> 'vendor_sla_deduction_pct')::numeric, 0) > 0 THEN
      key := 'om-ticket-cost:' || p_ticket::text || ':vendor-deduction:'
             || r.entity_id::text;
      INSERT INTO public.om_cost_lines
        (project_id, fault_id, contractor_record_id, custody_holder_id, cost_class,
         description, amount, status, created_by, idempotency_key)
      VALUES (proj, p_ticket, r.entity_id, custody, cls,
        left('DRAFT vendor SLA deduction ' || (cfg ->> 'vendor_sla_deduction_pct')
             || '% on invoice ' || coalesce(r.invoice_no, r.entity_id::text)
             || ' (breached ticket; human approval required)', 400),
        round(r.amount * (cfg ->> 'vendor_sla_deduction_pct')::numeric / 100, 2),
        'open', public.app_actor(), key)
      ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
      IF FOUND THEN lines := lines + 1; END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('lines', lines, 'cost_class', cls,
    'skipped', to_jsonb(skipped), 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_escalation_cost_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE esc jsonb; captured int := 0; lines int := 0; r record; one jsonb;
BEGIN
  esc := public.om_ticket_escalation_tick();
  IF to_regclass('public.om_tickets') IS NOT NULL THEN
    FOR r IN EXECUTE
      'SELECT id FROM public.om_tickets WHERE status IN (''resolved'',''closed'') '
      || 'AND coalesce(closed_at, resolved_at, now()) >= now() - interval ''30 days'''
    LOOP
      one := public.om_ticket_cost_capture(r.id);
      IF coalesce((one ->> 'lines')::int, 0) > 0 THEN
        captured := captured + 1;
        lines := lines + (one ->> 'lines')::int;
      END IF;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('escalation', esc, 'tickets_captured', captured,
    'cost_lines', lines, 'can_execute', false);
END $$;


-- om.fac reader/save gain the AUTO-16 rate keys (defaults 0).
CREATE OR REPLACE FUNCTION public.om_fac_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"version":0,"enabled":false,"retention_release_pct":100,"require_dlp_end":true,"require_zero_critical_snags":true,"auto_route_dlp_fault_to_contractor":true,"default_retention_pct":0,"cost_class_rules":{"warranty":"OPEX","post_warranty":"OPEX","capital_replacement":"CAPEX"},"material_variance_tolerance_qty":0,"labour_rate_per_hour":0,"vendor_sla_deduction_pct":0,"ai":{"can_execute":false}}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key = 'om.fac'), '{}'::jsonb)
$$;
CREATE OR REPLACE FUNCTION public.admin_save_om_fac(p_config jsonb, p_reason text, p_version integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; k text; errs jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'om fac: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'om.fac' FOR UPDATE;
  cur := public.om_fac_cfg();
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_config) LOOP
    IF k NOT IN ('enabled','retention_release_pct','require_dlp_end','require_zero_critical_snags','auto_route_dlp_fault_to_contractor','default_retention_pct','cost_class_rules','material_variance_tolerance_qty','labour_rate_per_hour','vendor_sla_deduction_pct','ai') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.');
  END IF;
  IF coalesce((p_config -> 'ai' ->> 'can_execute')::boolean, false) THEN
    errs := errs || public.reg_err_item('/ai/can_execute', 'invalid', 'AI can_execute stays false.');
  END IF;
  IF coalesce((p_config ->> 'retention_release_pct')::numeric, (cur ->> 'retention_release_pct')::numeric, -1) NOT BETWEEN 0 AND 100 THEN
    errs := errs || public.reg_err_item('/retention_release_pct', 'invalid', 'Between 0 and 100.');
  END IF;
  IF coalesce((p_config ->> 'labour_rate_per_hour')::numeric, 0) < 0
     OR coalesce((p_config ->> 'vendor_sla_deduction_pct')::numeric, 0) NOT BETWEEN 0 AND 100 THEN
    errs := errs || public.reg_err_item('/labour_rate_per_hour', 'invalid', 'Rate >= 0, deduction 0..100.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  UPDATE public.settings
     SET value = (cur || p_config || jsonb_build_object('version', v + 1, 'ai', jsonb_build_object('can_execute', false))),
         updated_by = public.app_actor(), updated_at = now()
   WHERE key = 'om.fac';
  PERFORM public.log_audit_write('om_fac_saved', 'setting', 'om.fac', cur, public.om_fac_cfg(), p_reason);
  RETURN public.om_fac_json();
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_escalation_cfg()','om_fac_cfg()','admin_save_om_fac(jsonb,text,integer)', 'om_ticket_escalation_tick()',
      'om_ticket_cost_capture(uuid)', 'om_escalation_cost_tick()'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  IF to_regclass('public.om_cost_lines') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE ON public.om_cost_lines TO sham_definer;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                    AND tablename = 'om_cost_lines'
                    AND policyname = 'om_cost_lines_door_sham') THEN
      CREATE POLICY om_cost_lines_door_sham ON public.om_cost_lines
        TO sham_definer USING (true) WITH CHECK (true);
    END IF;
  END IF;
END $$;

-- T2 12894 appended body (same final definitions as 202701021249_om_escalation_cost_tail;
-- 12894 is the guarded forward path on an upgraded database).
-- 202701021249_om_escalation_cost_tail: AUTO-16/REL-11/12 tail closure on carrier #4482.
-- Byte order runs 12894 before the O&M carriers on a fresh install: the
-- whole body is one guarded EXECUTE, a no-op until the carrier tables
-- exist (the carrier source migration carries the same final doors
-- appended). Mirror: db/sql/202701021249_om_escalation_cost_tail.sql (byte-identical).
DO $t12894$ BEGIN
  IF to_regclass('public.om_cost_lines') IS NULL OR to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  EXECUTE $t12894body$
SELECT set_config('app.region_ids', '*', true);

-- AUTO-16 idempotency defect: om_cost_line_create listed
-- idempotency_key among the INSERT columns but supplied no value for
-- it, so every manual cost line failed; a concurrent replay also
-- returned no row. Both are fixed in the one door.
CREATE OR REPLACE FUNCTION public.om_cost_line_create(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.om_cost_lines%ROWTYPE; fault_ok boolean := false;
  proj uuid := nullif(p_input ->> 'project_id', '')::uuid;
  contractor uuid := nullif(p_input ->> 'contractor_record_id', '')::uuid;
  custody uuid := nullif(p_input ->> 'custody_holder_id', '')::uuid;
BEGIN
  PERFORM public.om_fac_require_enabled();
  IF proj IS NULL OR custody IS NULL OR coalesce(p_input ->> 'cost_class', '') NOT IN ('CAPEX','OPEX') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'project_id, custody holder and CAPEX/OPEX class are required.'));
  END IF;
  IF NOT public.om_scope_check('audit', proj, contractor, custody) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  IF nullif(p_input ->> 'fault_id', '') IS NOT NULL THEN
    IF to_regclass('public.om_faults') IS NULL THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'O&M faults are not installed in this deployment.'));
    END IF;
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.om_faults WHERE id = $1 AND project_id = $2)'
      INTO fault_ok USING (p_input ->> 'fault_id')::uuid, proj;
    IF NOT fault_ok THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'fault_id does not belong to project_id.'));
    END IF;
  END IF;
  IF nullif(btrim(coalesce(p_input ->> 'idempotency_key', '')), '') IS NOT NULL THEN
    SELECT * INTO c FROM public.om_cost_lines
     WHERE idempotency_key = btrim(p_input ->> 'idempotency_key');
    IF FOUND THEN
      IF c.project_id <> proj OR c.cost_class <> (p_input ->> 'cost_class') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'idempotency_key already used for another cost line.'));
      END IF;
      RETURN to_jsonb(c) || jsonb_build_object('ai_can_execute', false, 'idempotent_replay', true);
    END IF;
  END IF;
  INSERT INTO public.om_cost_lines
    (project_id, fault_id, contractor_record_id, custody_holder_id, cost_class, description,
     amount, currency, material_ref, qty_issued, qty_returned, qty_consumed, unit_cost, created_by, idempotency_key)
  VALUES (proj, nullif(p_input ->> 'fault_id', '')::uuid, contractor, custody,
     p_input ->> 'cost_class', btrim(p_input ->> 'description'),
     coalesce((p_input ->> 'amount')::numeric, 0), coalesce(nullif(p_input ->> 'currency', ''), 'LYD'),
     nullif(p_input ->> 'material_ref', ''),
     coalesce((p_input ->> 'qty_issued')::numeric, 0), coalesce((p_input ->> 'qty_returned')::numeric, 0),
     coalesce((p_input ->> 'qty_consumed')::numeric, 0), coalesce((p_input ->> 'unit_cost')::numeric, 0),
     public.app_actor(), nullif(btrim(coalesce(p_input ->> 'idempotency_key', '')), ''))
  ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
  RETURNING * INTO c;
  IF c.id IS NULL THEN
    SELECT * INTO c FROM public.om_cost_lines
     WHERE idempotency_key = btrim(p_input ->> 'idempotency_key');
    RETURN to_jsonb(c) || jsonb_build_object('ai_can_execute', false,
      'idempotent_replay', true);
  END IF;
  PERFORM public.log_audit_write('om_cost_line_created', 'om_cost_line', c.id::text, NULL,
    jsonb_build_object('project_id', proj, 'cost_class', c.cost_class, 'variance_value', c.variance_value), NULL);
  RETURN to_jsonb(c) || jsonb_build_object('ai_can_execute', false);
END $$;

-- AUTO-16 source key + REL-12 one SLA source.
CREATE OR REPLACE FUNCTION public.om_escalation_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ops jsonb; fac jsonb; sla jsonb;
BEGIN
  SELECT value INTO ops FROM public.settings WHERE key = 'om.operations';
  SELECT value INTO fac FROM public.settings WHERE key = 'om.fac';
  SELECT value INTO sla FROM public.settings WHERE key = 'om.sla_policies';
  RETURN jsonb_build_object(
    'operations_enabled', coalesce((ops -> 'enabled') = 'true'::jsonb, false),
    'escalation', CASE WHEN jsonb_typeof(ops -> 'escalation') = 'array'
                       THEN ops -> 'escalation' ELSE '[]'::jsonb END,
    -- REL-12: om.sla_policies is the one SLA source; the deprecated
    -- om.operations copy is only the pre-merge fallback.
    'resolution_minutes', coalesce(
      (SELECT jsonb_object_agg(k, sla -> k -> 'resolution_minutes')
         FROM jsonb_object_keys(coalesce(sla, '{}'::jsonb)) k
        WHERE jsonb_typeof(sla -> k) = 'object'
          AND (sla -> k ->> 'resolution_minutes') IS NOT NULL),
      ops -> 'resolution_minutes', '{}'::jsonb),
    'cost_class_rules', coalesce(fac -> 'cost_class_rules',
      '{"warranty":"OPEX","post_warranty":"OPEX","capital_replacement":"CAPEX"}'::jsonb),
    'labour_rate_per_hour', coalesce((fac ->> 'labour_rate_per_hour')::numeric, 0),
    'vendor_sla_deduction_pct', coalesce((fac ->> 'vendor_sla_deduction_pct')::numeric, 0),
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_ticket_cost_capture(p_ticket uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_escalation_cfg();
  t jsonb; cwo jsonb; proj uuid; custody uuid; cls text; rule_key text;
  lines int := 0; skipped text[] := ARRAY[]::text[];
  r record; amt numeric; hours numeric; key text; breach boolean;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF to_regclass('public.om_tickets') IS NULL
     OR to_regclass('public.om_cost_lines') IS NULL THEN
    RETURN jsonb_build_object('lines', 0, 'skipped', 'tables_absent',
      'can_execute', false);
  END IF;
  EXECUTE 'SELECT to_jsonb(x) FROM public.om_tickets x WHERE id = $1'
    INTO t USING p_ticket;
  IF t IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce(t ->> 'status', '') NOT IN ('resolved', 'closed') THEN
    RETURN jsonb_build_object('lines', 0, 'skipped', 'ticket_open',
      'can_execute', false);
  END IF;
  proj := nullif(t ->> 'project_id', '')::uuid;
  IF proj IS NULL AND nullif(t ->> 'site_id', '') IS NOT NULL THEN
    SELECT s.project_id INTO proj FROM public.sites s
     WHERE s.id = (t ->> 'site_id')::uuid;
  END IF;
  custody := nullif(t ->> 'assignee_user_id', '')::uuid;
  IF custody IS NULL THEN custody := public.app_actor(); END IF;
  IF proj IS NULL OR custody IS NULL THEN
    RETURN jsonb_build_object('lines', 0,
      'skipped', CASE WHEN proj IS NULL THEN 'project_missing'
                      ELSE 'custody_holder_missing' END,
      'can_execute', false);
  END IF;
  SELECT to_jsonb(x) INTO cwo FROM public.register_records x
   WHERE x.register_key = 'corrective_work_orders' AND x.is_current
     AND x.entity_id::text = coalesce(t ->> 'work_order_record_id', '')
   ORDER BY x.version_no DESC LIMIT 1;
  rule_key := CASE WHEN coalesce(cwo -> 'data' ->> 'warranty_claim', '') = 'true'
                     OR coalesce(t ->> 'work_type', '') = 'CM' THEN 'warranty'
                   ELSE 'post_warranty' END;
  cls := CASE WHEN coalesce(cfg -> 'cost_class_rules' ->> rule_key, 'OPEX')
                   IN ('CAPEX', 'OPEX')
              THEN cfg -> 'cost_class_rules' ->> rule_key ELSE 'OPEX' END;

  -- Issued spares: warehouse movements tagged to ticket or work order.
  IF to_regclass('public.wh_movements') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns c
                  JOIN pg_class pc ON pc.relname = c.table_name
                  JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
                 WHERE c.table_schema = 'public' AND c.table_name = 'wh_movement_lines'
                   AND c.column_name = 'work_order_entity_id' AND pc.relkind IN ('r','p')) THEN
    FOR r IN
      -- AUTO-16 source key: issued spares are tagged on the movement
      -- line itself (wh_movement_lines.work_order_entity_id, 999729),
      -- not in register data keys that no writer produces.
      SELECT m.id AS movement_id, l.item_id, i.item_code,
             sum(abs(l.qty)) AS qty
        FROM public.wh_movements m
        JOIN public.wh_movement_lines l ON l.movement_id = m.id
        JOIN public.warehouse_items i ON i.id = l.item_id
       WHERE m.kind = 'issue' AND m.status = 'posted'
         AND l.work_order_entity_id IS NOT NULL
         AND l.work_order_entity_id::text IN (
               coalesce(t ->> 'work_order_record_id', ''),
               coalesce((SELECT x.entity_id::text FROM public.register_records x
                          WHERE x.id::text = coalesce(t ->> 'work_order_record_id', '')
                          LIMIT 1), ''))
       GROUP BY m.id, l.item_id, i.item_code
    LOOP
      key := 'om-ticket-cost:' || p_ticket::text || ':spare:' || r.movement_id::text
             || ':' || r.item_id::text;
      INSERT INTO public.om_cost_lines
        (project_id, fault_id, custody_holder_id, cost_class, description,
         amount, material_ref, qty_issued, qty_consumed, unit_cost,
         created_by, idempotency_key)
      VALUES (proj, p_ticket, custody, cls,
        left('Issued spare ' || r.item_code || ' for ticket '
             || coalesce(t ->> 'title', p_ticket::text), 400),
        0, r.item_code, r.qty, r.qty, 0, public.app_actor(), key)
      ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
      IF FOUND THEN lines := lines + 1; END IF;
    END LOOP;
  END IF;

  -- Labour: hours on the work order x the configured rate.
  hours := coalesce((cwo -> 'data' ->> 'labour_hours')::numeric,
                    (cwo -> 'data' ->> 'actual_hours')::numeric,
                    (t ->> 'labour_hours')::numeric, 0);
  IF hours > 0 THEN
    key := 'om-ticket-cost:' || p_ticket::text || ':labour';
    INSERT INTO public.om_cost_lines
      (project_id, fault_id, custody_holder_id, cost_class, description,
       amount, qty_issued, qty_consumed, unit_cost, created_by, idempotency_key)
    VALUES (proj, p_ticket, custody, cls,
      left('Labour ' || hours || ' h for ticket '
           || coalesce(t ->> 'title', p_ticket::text), 400),
      round(hours * coalesce((cfg ->> 'labour_rate_per_hour')::numeric, 0), 2),
      hours, hours, coalesce((cfg ->> 'labour_rate_per_hour')::numeric, 0),
      public.app_actor(), key)
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    IF FOUND THEN lines := lines + 1; END IF;
  ELSE
    skipped := skipped || 'labour_hours_missing';
  END IF;

  -- Contractor invoice linked by ticket / work-order reference.
  FOR r IN
    SELECT x.entity_id, coalesce((x.data ->> 'amount')::numeric, 0) AS amount,
           x.data ->> 'invoice_no' AS invoice_no
      FROM public.register_records x
     WHERE x.register_key = 'invoices' AND x.is_current AND x.state <> 'voided'
       AND (x.data ->> 'ticket_id' = p_ticket::text
            OR x.data ->> 'corrective_work_order_id'
                 = coalesce(t ->> 'work_order_record_id', ''))
  LOOP
    key := 'om-ticket-cost:' || p_ticket::text || ':invoice:' || r.entity_id::text;
    INSERT INTO public.om_cost_lines
      (project_id, fault_id, contractor_record_id, custody_holder_id, cost_class,
       description, amount, created_by, idempotency_key)
    VALUES (proj, p_ticket, r.entity_id, custody, cls,
      left('Contractor invoice ' || coalesce(r.invoice_no, r.entity_id::text)
           || ' for ticket ' || coalesce(t ->> 'title', p_ticket::text), 400),
      r.amount, public.app_actor(), key)
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
    IF FOUND THEN lines := lines + 1; END IF;

    -- Vendor SLA breach -> deduction draft line (never auto-applied).
    breach := coalesce(t ->> 'sla_state', '') = 'BREACHED'
              OR nullif(t ->> 'breached_at', '') IS NOT NULL;
    IF breach AND coalesce((cfg ->> 'vendor_sla_deduction_pct')::numeric, 0) > 0 THEN
      key := 'om-ticket-cost:' || p_ticket::text || ':vendor-deduction:'
             || r.entity_id::text;
      INSERT INTO public.om_cost_lines
        (project_id, fault_id, contractor_record_id, custody_holder_id, cost_class,
         description, amount, status, created_by, idempotency_key)
      VALUES (proj, p_ticket, r.entity_id, custody, cls,
        left('DRAFT vendor SLA deduction ' || (cfg ->> 'vendor_sla_deduction_pct')
             || '% on invoice ' || coalesce(r.invoice_no, r.entity_id::text)
             || ' (breached ticket; human approval required)', 400),
        round(r.amount * (cfg ->> 'vendor_sla_deduction_pct')::numeric / 100, 2),
        'open', public.app_actor(), key)
      ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING;
      IF FOUND THEN lines := lines + 1; END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('lines', lines, 'cost_class', cls,
    'skipped', to_jsonb(skipped), 'can_execute', false);
END $$;

-- REL-11/12: om.fac gets its O&M tab screen and typed properties on
-- its own carrier (12890 asserts the same from #4463).
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  UPDATE public.settings_registry
     SET screen = '/admin/settings/om/handover-dlp', group_name = 'om',
         editor = coalesce(editor, '{}'::jsonb)
           || jsonb_build_object('control', 'om', 'section', 'om/handover-dlp'),
         validation = coalesce(validation, '{}'::jsonb) || jsonb_build_object(
           'properties', jsonb_build_object(
             'enabled', jsonb_build_object('type','boolean','label_en','Enabled','label_ar','مفعّل'),
             'labour_rate_per_hour', jsonb_build_object('type','number','min',0,'label_en','Labour rate per hour','label_ar','أجرة ساعة العمل'),
             'vendor_sla_deduction_pct', jsonb_build_object('type','number','min',0,'max',100,'label_en','Vendor SLA deduction %','label_ar','نسبة خصم اتفاقية خدمة المورّد'))),
         updated_at = now()
   WHERE key = 'om.fac';
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_cost_line_create(jsonb)',
      'om_escalation_cfg()', 'om_ticket_cost_capture(uuid)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

$t12894body$;
END $t12894$;

-- ARC-08: row-level security on the new table(s) in the same migration (202701021251_om_fac_retention_warranty); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.om_fac_certificates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_fac_certificates FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_fac_certificates FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.om_retention_releases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_retention_releases FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_retention_releases FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.om_cost_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_cost_lines FORCE ROW LEVEL SECURITY;
