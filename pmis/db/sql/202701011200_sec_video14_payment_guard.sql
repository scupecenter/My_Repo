-- 202701011200_sec_video14_payment_guard (SEC-VIDEO14-P4, Ahmed decision 957):
-- server-side payable recalculation with payment blocking ON by default and a
-- dual-approval exception workflow. The client invoice amount is a claimed
-- value only. The payable ceiling is the lowest legal cap that exists:
-- contract value (awarded/active/renewal_pending, less the configured
-- advance/retention deductions), approved purchase-order BOQ value (approved
-- lines only, same site, same currency), and the received/accepted value
-- (posted warehouse receipts, or a linked approved Pass acceptance at its
-- recorded accepted amount), less amounts already paid on other invoices and
-- paid WBS milestones. A named order/contract that is unapproved, on another
-- site, or in another currency invalidates the canonical record. The
-- canonical currency is always known (contract, else order, else the
-- configured default), so PO-only invoices are currency-checked too.
-- Enforcement is a database trigger on register_records (invoices saved as
-- Approved or Paid) and on pmo_wbs_nodes (payment milestones paid/closed),
-- so every writer is covered: API, import, portal, automation and direct
-- register saves. An Approved invoice is stamped with the recalculated
-- payable bound to its claimed amount, currency, order, contract,
-- acceptance, milestone, supplier, site and state (the checkout stamp);
-- leaving Approved/Paid, or changing any bound field outside Paid, clears
-- or recomputes that stamp, so a stale stamp can never pay; an invoice that
-- was ever Paid carries a previously-paid marker the trigger never clears,
-- so Paid -> Approved never earns a fresh checkout stamp. One combined
-- verdict (main + milestone tranche) consumes a dual-approved exception
-- strictly once: a used exception is never accepted again for any later
-- payment or recheck, at any amount (a second WBS payment for the same IPC
-- and un-Paying then re-Paying both need a new exception); only the
-- continuous Paid event that consumed it, with every bound field unchanged,
-- is recognised by its stamp so approval transitions do not consume twice.
-- Warehouse receipt value and a linked acceptance amount are two evidences
-- of the same received value and are never added together: the greater
-- evidence counts, capped at the ordered legal ceiling.
-- Settings are the one registry key finance.payment_guard with a full
-- declared schema, so the generic settings-engine save validates every type,
-- range, pattern and enum exactly like the dedicated panel. Exceptions need
-- distinct qualified approvers (never the requester, never the invoice
-- creator, never one person twice), a recorded reason, expire, are
-- single-invoice, amount-capped at the claimed amount and single-use, can be
-- revoked, and every step writes audit_log with before/after figures.
-- Mirror: db/sql/202701011200_sec_video14_payment_guard.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);
SELECT set_config('app.settings_migration', 'on', true);

-- ------------------------------------------------------------ settings
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers, schema) VALUES
  ('finance.payment_guard', 'finance', 'object',
   '{"block_payment": true, "require_order_or_contract": true, "require_receipt": true, "tolerance_amount": 0, "tolerance_pct": 0, "rounding_minor_units": 1, "require_currency_match": true, "default_currency": "LYD", "payment_milestones": true, "exception_enabled": true, "exception_required_approvals": 2, "exception_reason_min_length": 10, "exception_expiry_days": 7, "exception_approver_module": "admin.settings", "deduct_advance": true, "retention_pct": 0}'::jsonb,
   'admin_save_setting', '/admin/settings/finance-hub',
   'Payment guard: server-side payable recalculation from contract + purchase order + receipt/acceptance, payment blocking on mismatch (default on), invoice without a valid order/contract blocked (default), payment milestones and WBS payments guarded (default on), advance/retention deductions, and the dual-approval exception rules (distinct qualified approvers, never the requester or invoice creator, recorded reason, expiry, single use).',
   'settings registry payment guard key (SEC-VIDEO14-P4, Ahmed decision 957)', now(), ARRAY['global'],
   '{"required_keys":["block_payment","require_order_or_contract","require_receipt","tolerance_amount","tolerance_pct","rounding_minor_units","require_currency_match","default_currency","payment_milestones","exception_enabled","exception_required_approvals","exception_reason_min_length","exception_expiry_days","exception_approver_module","deduct_advance","retention_pct"]}'::jsonb,
   '{"control":"dedicated","section":"finance/payment-guard","label_en":"Payment guard","label_ar":"حارس الدفع","order":41}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/finance-hub","en":"Finance hub settings: payment guard panel","ar":"إعدادات مركز المالية: لوحة حارس الدفع"},{"surface":"api","route":"finance-hub/payment-guard/settings","en":"Payment guard settings and exceptions API","ar":"واجهة إعدادات واستثناءات حارس الدفع"},{"surface":"api","route":"registers/invoices","en":"Invoice Paid save guard (database trigger, every writer)","ar":"حارس حفظ الفاتورة كمدفوعة (مشغّل قاعدة بيانات، كل كاتب)"},{"surface":"api","route":"pmo/wbs","en":"WBS payment milestone guard (database trigger)","ar":"حارس دفع مراحل WBS (مشغّل قاعدة بيانات)"}]'::jsonb,
   '{"type":"object","properties":{"block_payment":{"type":"boolean"},"require_order_or_contract":{"type":"boolean"},"require_receipt":{"type":"boolean"},"tolerance_amount":{"type":"number","minimum":0,"maximum":1000000},"tolerance_pct":{"type":"number","minimum":0,"maximum":100},"rounding_minor_units":{"type":"integer","minimum":0,"maximum":1000},"require_currency_match":{"type":"boolean"},"default_currency":{"type":"string","pattern":"^[A-Z]{3}$"},"payment_milestones":{"type":"boolean"},"exception_enabled":{"type":"boolean"},"exception_required_approvals":{"type":"integer","minimum":2,"maximum":5},"exception_reason_min_length":{"type":"integer","minimum":3,"maximum":500},"exception_expiry_days":{"type":"integer","minimum":1,"maximum":90},"exception_approver_module":{"type":"string","enum":["admin.settings","settings"]},"deduct_advance":{"type":"boolean"},"retention_pct":{"type":"number","minimum":0,"maximum":100}},"required":["block_payment","require_order_or_contract","require_receipt","tolerance_amount","tolerance_pct","rounding_minor_units","require_currency_match","default_currency","payment_milestones","exception_enabled","exception_required_approvals","exception_reason_min_length","exception_expiry_days","exception_approver_module","deduct_advance","retention_pct"]}'::jsonb)
ON CONFLICT (key) DO UPDATE SET
  group_name = EXCLUDED.group_name, kind = EXCLUDED.kind,
  default_value = EXCLUDED.default_value, owner_door = EXCLUDED.owner_door,
  screen = EXCLUDED.screen, description = EXCLUDED.description,
  scopes = EXCLUDED.scopes, validation = EXCLUDED.validation,
  editor = EXCLUDED.editor, audit_policy = EXCLUDED.audit_policy,
  consumers = EXCLUDED.consumers, schema = EXCLUDED.schema, updated_at = now();

-- The feature is new in this migration: any pre-seeded row is replaced by the
-- secure shipped defaults (blocking ON), never kept as an unsafe default.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('finance.payment_guard',
   '{"block_payment": true, "require_order_or_contract": true, "require_receipt": true, "tolerance_amount": 0, "tolerance_pct": 0, "rounding_minor_units": 1, "require_currency_match": true, "default_currency": "LYD", "payment_milestones": true, "exception_enabled": true, "exception_required_approvals": 2, "exception_reason_min_length": 10, "exception_expiry_days": 7, "exception_approver_module": "admin.settings", "deduct_advance": true, "retention_pct": 0}'::jsonb,
   'Payment guard (SEC-VIDEO14-P4): server-recalculated payable, block on mismatch by default, dual-approval exception. Edited only through the dedicated Settings panel (admin_save_setting).', now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
  description = EXCLUDED.description, updated_at = now();

-- The one settings write door, restored: 99999984 replaced admin_save_setting
-- from the 9640 text and silently dropped the 999600 semantics (owner-door
-- refusal, registry schema check, integer version), leaving an epoch-only
-- version check and no schema validation, so the dedicated payment-guard
-- panel (integer If-Match) was refused 412 and a generic save could bypass
-- the declared schema. This redefinition merges the 999600 door with the
-- 99999984 audit masking and the 99999981 domain='' registry rows: owner-door
-- refusal, settings_validate_value + settings_schema_check, integer version
-- (epoch still accepted for older callers), version incremented on save.
CREATE OR REPLACE FUNCTION public.admin_save_setting(p_key text, p_scope text, p_project text, p_user uuid, p_device text, p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE key_ text := btrim(coalesce(p_key, '')); reg public.settings_registry%ROWTYPE;
        err jsonb; before jsonb; cur_version int; cur_epoch int; new_version int;
        proj text := nullif(btrim(coalesce(p_project, '')), '');
        dev text := nullif(btrim(coalesce(p_device, '')), '');
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.settings_scope_owner_check(p_scope, p_project, p_user, p_device);
  SELECT * INTO reg FROM public.settings_registry WHERE key = key_;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'unregistered', 'this key is not declared in the settings registry; register it before setting it.')));
  END IF;
  IF reg.owner_door IS NOT NULL AND reg.owner_door <> 'admin_save_setting' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/key', 'use_owner_screen',
        'this setting is changed only from its own screen: ' || coalesce(reg.screen, '/admin/settings/data/registry'))));
  END IF;
  IF NOT (p_scope = ANY (reg.scopes)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'this key may not be set at the ' || p_scope || ' layer; its declared scopes are ' || array_to_string(reg.scopes, ', ') || '.')));
  END IF;
  err := public.settings_validate_value(key_, p_value);
  IF err IS NULL THEN err := public.settings_schema_check(key_, p_value); END IF;
  IF err IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', err));
  END IF;
  IF p_scope = 'global' THEN
    SELECT jsonb_build_object('value', value), version, coalesce(floor(extract(epoch FROM updated_at))::int, 0)
      INTO before, cur_version, cur_epoch FROM public.settings WHERE key = key_;
  ELSE
    SELECT jsonb_build_object('value', value), version, coalesce(floor(extract(epoch FROM updated_at))::int, 0)
      INTO before, cur_version, cur_epoch FROM public.settings_scoped
     WHERE domain = '' AND key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
       AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  END IF;
  IF p_version IS NOT NULL AND p_version <> coalesce(cur_version, 0) AND p_version <> coalesce(cur_epoch, 0) THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  new_version := coalesce(cur_version, 0) + 1;
  IF p_scope = 'global' THEN
    INSERT INTO public.settings (key, value, description, updated_by, updated_at, version)
    VALUES (key_, p_value, reg.description, public.app_actor(), clock_timestamp(), new_version)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by,
      updated_at = EXCLUDED.updated_at, version = EXCLUDED.version;
  ELSE
    INSERT INTO public.settings_scoped (key, scope, scope_project, scope_user, scope_device, value, updated_by, version)
    VALUES (key_, p_scope, proj, p_user, dev, p_value, public.app_actor(), new_version) ON CONFLICT DO NOTHING;
    UPDATE public.settings_scoped SET value = p_value, updated_by = public.app_actor(),
      updated_at = clock_timestamp(), version = new_version
     WHERE domain = '' AND key = key_ AND scope = p_scope AND scope_project IS NOT DISTINCT FROM proj
       AND scope_user IS NOT DISTINCT FROM p_user AND scope_device IS NOT DISTINCT FROM dev;
  END IF;
  PERFORM public.log_audit_write('setting_update', 'setting', key_,
    CASE WHEN before IS NULL THEN NULL ELSE jsonb_build_object('value', public.settings_audit_mask(before -> 'value', reg.sensitive)) END,
    jsonb_build_object('key', key_, 'scope', p_scope, 'value', public.settings_audit_mask(p_value, reg.sensitive)),
    btrim(p_reason));
  PERFORM public.settings_changed_emit(key_, p_scope, 'update');
  RETURN jsonb_build_object('key', key_, 'scope', p_scope, 'value', p_value,
    'requires_step_up', coalesce((reg.audit_policy ->> 'step_up')::boolean, false),
    'version', new_version);
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.admin_save_setting(text,text,text,uuid,text,jsonb,text,integer) OWNER TO sham_definer;
    GRANT EXECUTE ON FUNCTION public.admin_save_setting(text,text,text,uuid,text,jsonb,text,integer) TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.admin_save_setting(text,text,text,uuid,text,jsonb,text,integer) TO sham_app;
  END IF;
END $$;

-- Sanitized settings read: every stored field is type/range/enum checked and
-- a malformed field falls back to the secure default, so no stored value can
-- crash a cast or silently widen the guard.
CREATE OR REPLACE FUNCTION public.payment_guard_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d jsonb := '{"block_payment": true, "require_order_or_contract": true, "require_receipt": true, "tolerance_amount": 0, "tolerance_pct": 0, "rounding_minor_units": 1, "require_currency_match": true, "default_currency": "LYD", "payment_milestones": true, "exception_enabled": true, "exception_required_approvals": 2, "exception_reason_min_length": 10, "exception_expiry_days": 7, "exception_approver_module": "admin.settings", "deduct_advance": true, "retention_pct": 0}'::jsonb;
  k text; out_v jsonb := d;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'finance.payment_guard';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  FOREACH k IN ARRAY ARRAY['block_payment','require_order_or_contract','require_receipt',
      'require_currency_match','payment_milestones','exception_enabled','deduct_advance'] LOOP
    IF jsonb_typeof(v -> k) = 'boolean' THEN out_v := jsonb_set(out_v, ARRAY[k], v -> k); END IF;
  END LOOP;
  IF jsonb_typeof(v -> 'tolerance_amount') = 'number'
     AND (v ->> 'tolerance_amount')::numeric BETWEEN 0 AND 1000000 THEN
    out_v := jsonb_set(out_v, '{tolerance_amount}', v -> 'tolerance_amount'); END IF;
  IF jsonb_typeof(v -> 'tolerance_pct') = 'number'
     AND (v ->> 'tolerance_pct')::numeric BETWEEN 0 AND 100 THEN
    out_v := jsonb_set(out_v, '{tolerance_pct}', v -> 'tolerance_pct'); END IF;
  IF jsonb_typeof(v -> 'retention_pct') = 'number'
     AND (v ->> 'retention_pct')::numeric BETWEEN 0 AND 100 THEN
    out_v := jsonb_set(out_v, '{retention_pct}', v -> 'retention_pct'); END IF;
  IF jsonb_typeof(v -> 'rounding_minor_units') = 'number'
     AND (v ->> 'rounding_minor_units') ~ '^[0-9]+$'
     AND (v ->> 'rounding_minor_units')::int BETWEEN 0 AND 1000 THEN
    out_v := jsonb_set(out_v, '{rounding_minor_units}', v -> 'rounding_minor_units'); END IF;
  IF jsonb_typeof(v -> 'exception_required_approvals') = 'number'
     AND (v ->> 'exception_required_approvals') ~ '^[0-9]+$'
     AND (v ->> 'exception_required_approvals')::int BETWEEN 2 AND 5 THEN
    out_v := jsonb_set(out_v, '{exception_required_approvals}', v -> 'exception_required_approvals'); END IF;
  IF jsonb_typeof(v -> 'exception_reason_min_length') = 'number'
     AND (v ->> 'exception_reason_min_length') ~ '^[0-9]+$'
     AND (v ->> 'exception_reason_min_length')::int BETWEEN 3 AND 500 THEN
    out_v := jsonb_set(out_v, '{exception_reason_min_length}', v -> 'exception_reason_min_length'); END IF;
  IF jsonb_typeof(v -> 'exception_expiry_days') = 'number'
     AND (v ->> 'exception_expiry_days') ~ '^[0-9]+$'
     AND (v ->> 'exception_expiry_days')::int BETWEEN 1 AND 90 THEN
    out_v := jsonb_set(out_v, '{exception_expiry_days}', v -> 'exception_expiry_days'); END IF;
  IF jsonb_typeof(v -> 'default_currency') = 'string'
     AND (v ->> 'default_currency') ~ '^[A-Z]{3}$' THEN
    out_v := jsonb_set(out_v, '{default_currency}', v -> 'default_currency'); END IF;
  IF (v ->> 'exception_approver_module') IN ('admin.settings', 'settings') THEN
    out_v := jsonb_set(out_v, '{exception_approver_module}', v -> 'exception_approver_module'); END IF;
  RETURN out_v;
END $$;

-- Legacy ui.features stored value: advertise the safe default. The registry
-- key above is the source of truth; this only flips the stored legacy flags.
-- ui_features_seed() reads cat_ui_feature (202612282201), so the seed
-- defaults flip as catalogue rows (ARC-03), never by patching function text.
INSERT INTO public.cat_ui_feature (section, key, type, default_value, ord, added_in) VALUES
  ('finance_hub', 'block_payment', 'boolean', 'true'::jsonb, 0, '202701011200'),
  ('finance_hub', 'payment_milestones', 'boolean', 'true'::jsonb, 0, '202701011200')
ON CONFLICT (section, key) DO UPDATE
  SET type = EXCLUDED.type, default_value = EXCLUDED.default_value;
UPDATE public.settings
   SET value = jsonb_set(jsonb_set(value, '{sections,finance_hub,block_payment}', 'true'::jsonb, true),
                         '{sections,finance_hub,payment_milestones}', 'true'::jsonb, true),
       updated_at = now()
 WHERE key = 'ui.features' AND value #> '{sections,finance_hub}' IS NOT NULL;

-- Server-derived invoice fields (the claimed amount stays a claim), the
-- acceptance link/amount fields, and canonical currency fields on the order
-- and BOQ registers.
INSERT INTO public.register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('invoices', 'currency', 'Currency', 'العملة', 'text', false, false, false, NULL, true, 'Payment guard', 180, NULL),
  ('invoices', 'server_payable_amount', 'Server-recalculated payable', 'المبلغ المستحق المعاد حسابه خادميًا', 'number', false, false, true, NULL, true, 'Payment guard', 181, NULL),
  ('invoices', 'server_payable_currency', 'Payable currency', 'عملة المبلغ المستحق', 'text', false, false, true, NULL, false, 'Payment guard', 182, NULL),
  ('invoices', 'payment_guard_status', 'Payment guard status', 'حالة حارس الدفع', 'text', false, false, true, NULL, true, 'Payment guard', 183, NULL),
  ('invoices', 'acceptance_record_id', 'Acceptance record (id)', 'سجل القبول (المعرف)', 'text', false, false, false, NULL, false, 'Payment guard', 184, NULL),
  ('invoices', 'payment_guard_stamp_state', 'Payment guard stamp state', 'حالة ختم حارس الدفع', 'text', false, false, true, NULL, false, 'Payment guard', 185, NULL),
  ('invoices', 'payment_guard_stamp_amount', 'Payment guard stamped claimed amount', 'المبلغ المطالب به المختوم لحارس الدفع', 'number', false, false, true, NULL, false, 'Payment guard', 186, NULL),
  ('invoices', 'payment_guard_stamp_currency', 'Payment guard stamped currency', 'عملة ختم حارس الدفع', 'text', false, false, true, NULL, false, 'Payment guard', 187, NULL),
  ('invoices', 'payment_guard_stamp_order_id', 'Payment guard stamped order (id)', 'أمر الشراء المختوم لحارس الدفع (المعرف)', 'text', false, false, true, NULL, false, 'Payment guard', 188, NULL),
  ('invoices', 'payment_guard_stamp_contract_id', 'Payment guard stamped contract (id)', 'العقد المختوم لحارس الدفع (المعرف)', 'text', false, false, true, NULL, false, 'Payment guard', 189, NULL),
  ('invoices', 'payment_guard_stamp_acceptance_id', 'Payment guard stamped acceptance (id)', 'القبول المختوم لحارس الدفع (المعرف)', 'text', false, false, true, NULL, false, 'Payment guard', 190, NULL),
  ('invoices', 'payment_guard_stamp_milestone_code', 'Payment guard stamped milestone code', 'رمز المعلم المختوم لحارس الدفع', 'text', false, false, true, NULL, false, 'Payment guard', 191, NULL),
  ('invoices', 'payment_guard_stamp_milestone_pct', 'Payment guard stamped milestone percent', 'نسبة المعلم المختومة لحارس الدفع', 'number', false, false, true, NULL, false, 'Payment guard', 192, NULL),
  ('invoices', 'payment_guard_stamp_supplier_id', 'Payment guard stamped supplier (id)', 'المورد المختوم لحارس الدفع (المعرف)', 'text', false, false, true, NULL, false, 'Payment guard', 193, NULL),
  ('invoices', 'payment_guard_stamp_site_id', 'Payment guard stamped site (id)', 'الموقع المختوم لحارس الدفع (المعرف)', 'text', false, false, true, NULL, false, 'Payment guard', 194, NULL),
  ('invoices', 'payment_guard_exception_id', 'Payment guard exception (id)', 'استثناء حارس الدفع (المعرف)', 'text', false, false, true, NULL, false, 'Payment guard', 195, NULL),
  ('invoices', 'payment_guard_stamp_exception_status', 'Payment guard stamped exception status', 'حالة استثناء ختم حارس الدفع', 'text', false, false, true, NULL, false, 'Payment guard', 196, NULL),
  ('invoices', 'payment_guard_previously_paid', 'Payment guard previously paid', 'دُفعت سابقًا لحارس الدفع', 'yes_no', false, false, true, NULL, false, 'Payment guard', 197, NULL),
  ('acceptance_tests', 'contract_id', 'Contract (id)', 'العقد (المعرف)', 'text', false, false, false, NULL, false, 'Links', 160, NULL),
  ('acceptance_tests', 'procurement_record_id', 'Purchase order (id)', 'أمر الشراء (المعرف)', 'text', false, false, false, NULL, false, 'Links', 161, NULL),
  ('acceptance_tests', 'accepted_amount', 'Accepted amount', 'المبلغ المقبول', 'number', false, false, false, NULL, true, 'Result', 162, NULL),
  ('acceptance_tests', 'currency', 'Currency', 'العملة', 'text', false, false, false, NULL, false, 'Result', 163, NULL),
  ('procurement', 'currency', 'Currency', 'العملة', 'text', false, false, false, NULL, true, 'Order', 190, NULL),
  ('contract_boq', 'currency', 'Currency', 'العملة', 'text', false, false, false, NULL, false, 'Quantity', 130, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- ------------------------------------------------------------ exceptions
CREATE TABLE IF NOT EXISTS public.payment_guard_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_entity_id uuid NOT NULL,
  max_amount numeric(19,2) NOT NULL CHECK (max_amount > 0),
  claimed_amount numeric(19,2),
  payable_before numeric(19,2),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  reason text NOT NULL CHECK (length(btrim(reason)) >= 3),
  requested_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  required_approvals int NOT NULL CHECK (required_approvals >= 2),
  expiry_days int NOT NULL CHECK (expiry_days >= 1),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'used', 'expired', 'revoked')),
  approved_at timestamptz,
  expires_at timestamptz,
  used_at timestamptz,
  used_amount numeric(19,2),
  revoked_at timestamptz,
  revoked_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'used' OR used_at IS NOT NULL),
  CHECK (status <> 'approved' OR (approved_at IS NOT NULL AND expires_at IS NOT NULL)),
  CHECK (status <> 'revoked' OR revoked_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS payment_guard_exceptions_invoice
  ON public.payment_guard_exceptions (invoice_entity_id, status, expires_at);

CREATE TABLE IF NOT EXISTS public.payment_guard_exception_approvals (
  exception_id uuid NOT NULL REFERENCES public.payment_guard_exceptions(id) ON DELETE RESTRICT,
  approver_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) >= 3),
  approved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (exception_id, approver_id)
);

ALTER TABLE public.payment_guard_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_guard_exceptions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.payment_guard_exception_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_guard_exception_approvals FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    DROP POLICY IF EXISTS payment_guard_exceptions_definer ON public.payment_guard_exceptions;
    CREATE POLICY payment_guard_exceptions_definer ON public.payment_guard_exceptions TO sham_definer
      USING (public.app_actor() IS NOT NULL)
      WITH CHECK (public.app_actor() IS NOT NULL);
    DROP POLICY IF EXISTS payment_guard_exception_approvals_definer ON public.payment_guard_exception_approvals;
    CREATE POLICY payment_guard_exception_approvals_definer ON public.payment_guard_exception_approvals TO sham_definer
      USING (public.app_actor() IS NOT NULL)
      WITH CHECK (public.app_actor() IS NOT NULL);
  END IF;
END $$;
REVOKE ALL ON public.payment_guard_exceptions FROM PUBLIC;
REVOKE ALL ON public.payment_guard_exception_approvals FROM PUBLIC;

-- Reset catalogue rows (upgrade path; on a fresh database the catalogue seed
-- reads docs/ops/data-reset.md, where both tables are declared KEEP/LOG).
DO $$ BEGIN
  IF to_regclass('public.cat_reset_table') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('payment_guard_exceptions', 'keep', NULL, NULL, 0, NULL,
      'SEC-VIDEO14-P4: dual-approval payment exceptions are a financial record; reset keeps them');
    PERFORM public.cat_reset_table_upsert('payment_guard_exception_approvals', 'keep', NULL, NULL, 0, NULL,
      'SEC-VIDEO14-P4: payment exception approvals are append-only evidence; reset keeps them');
  END IF;
END $$;

-- ------------------------------------------------------------ canonical
-- The one canonical recalculation, mirrored by FinanceControlsService for the
-- API preview. Returns {ordered, received, already_paid, currency, invalid}.
CREATE OR REPLACE FUNCTION public.payment_guard_canonical(
  p_entity uuid, p_site uuid, p_data jsonb, p_exclude_wbs uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.payment_guard_settings();
  order_id text := nullif(btrim(coalesce(p_data ->> 'procurement_record_id', '')), '');
  contract_id text := nullif(btrim(coalesce(p_data ->> 'contract_id', '')), '');
  contract_cap numeric; boq_value numeric; received numeric; cur text;
  invalid boolean := false; c record; po record; acc record;
  line_cur text; line_conflict boolean; line_cur_count int;
  acc_amount numeric; paid_total numeric; ordered_val numeric;
BEGIN
  IF contract_id IS NOT NULL THEN
    SELECT contract_value, advance_amount, currency, state::text AS state, site_id
      INTO c FROM public.pmo_contracts WHERE id::text = contract_id;
    IF NOT FOUND OR c.state NOT IN ('awarded', 'active', 'renewal_pending')
       OR (c.site_id IS NOT NULL AND p_site IS NOT NULL AND c.site_id <> p_site) THEN
      invalid := true;
    ELSE
      cur := c.currency;
      contract_cap := greatest(0,
        c.contract_value * (1 - (cfg ->> 'retention_pct')::numeric / 100)
        - CASE WHEN (cfg ->> 'deduct_advance')::boolean THEN c.advance_amount ELSE 0 END);
    END IF;
  END IF;
  IF order_id IS NOT NULL THEN
    SELECT site_id, state, data INTO po FROM public.register_records r
     WHERE r.register_key = 'procurement' AND r.entity_id::text = order_id AND r.is_current;
    IF NOT FOUND OR po.state <> 'approved'
       OR (p_site IS NOT NULL AND po.site_id IS DISTINCT FROM p_site)
       OR lower(coalesce(po.data ->> 'po_state', po.data ->> 'order_status', ''))
          IN ('draft', 'cancelled', 'canceled', 'rejected', 'voided') THEN
      invalid := true;
    ELSE
      line_cur := coalesce(nullif(po.data ->> 'currency', ''),
                           nullif(po.data ->> 'order_currency', ''),
                           nullif(po.data ->> 'po_currency', ''));
      IF line_cur ~ '^[A-Z]{3}$' THEN
        IF cur IS NOT NULL AND cur <> line_cur THEN invalid := true; END IF;
        cur := coalesce(cur, line_cur);
      END IF;
      SELECT sum(qty * price),
             bool_or(line_currency IS NOT NULL AND cur IS NOT NULL AND line_currency <> cur),
             count(DISTINCT line_currency), max(line_currency)
        INTO boq_value, line_conflict, line_cur_count, line_cur
        FROM (SELECT coalesce(nullif(r.data ->> 'contract_qty', '')::numeric, 0) AS qty,
                     nullif(r.data ->> 'unit_price', '')::numeric AS price,
                     CASE WHEN coalesce(r.data ->> 'currency', '') ~ '^[A-Z]{3}$'
                          THEN r.data ->> 'currency' END AS line_currency
                FROM public.register_records r
               WHERE r.register_key = 'contract_boq' AND r.is_current AND r.state = 'approved'
                 AND r.data ->> 'procurement_record_id' = order_id
                 AND coalesce(nullif(r.data ->> 'contract_qty', '')::numeric, 0) > 0
                 AND coalesce(nullif(r.data ->> 'unit_price', '')::numeric, 0) > 0) lines;
      IF coalesce(line_conflict, false) OR coalesce(line_cur_count, 0) > 1 THEN
        invalid := true;
      END IF;
      cur := coalesce(cur, line_cur);
      IF boq_value IS NOT NULL THEN
        SELECT sum(least(recv.qty, boq.qty) * boq.price) INTO received
          FROM (SELECT wl.item_id::text AS item, sum(wl.qty) AS qty
                  FROM public.register_records r
                  JOIN public.wh_movements m ON m.entity_id = r.entity_id
                       AND m.status = 'posted' AND m.kind = 'receipt'
                  JOIN public.wh_movement_lines wl ON wl.movement_id = m.id
                 WHERE r.register_key = 'warehouse' AND r.is_current AND r.state = 'approved'
                   AND coalesce(r.record_type, '') <> 'adj'
                   AND r.data ->> 'procurement_order_id' = order_id
                 GROUP BY 1) recv
          JOIN (SELECT nullif(r.data ->> 'warehouse_item_id', '') AS item,
                       sum(coalesce(nullif(r.data ->> 'contract_qty', '')::numeric, 0)) AS qty,
                       max(nullif(r.data ->> 'unit_price', '')::numeric) AS price
                  FROM public.register_records r
                 WHERE r.register_key = 'contract_boq' AND r.is_current AND r.state = 'approved'
                   AND r.data ->> 'procurement_record_id' = order_id
                   AND nullif(r.data ->> 'warehouse_item_id', '') IS NOT NULL
                 GROUP BY 1) boq ON boq.item = recv.item;
      END IF;
    END IF;
  END IF;
  -- Acceptance: linked, same site, approved Pass, recorded accepted amount.
  IF NOT invalid AND nullif(btrim(coalesce(p_data ->> 'acceptance_record_id', '')), '') IS NOT NULL THEN
    SELECT site_id, data INTO acc FROM public.register_records r
     WHERE r.register_key = 'acceptance_tests'
       AND r.entity_id::text = btrim(p_data ->> 'acceptance_record_id')
       AND r.is_current AND r.state = 'approved' AND r.data ->> 'result' = 'Pass';
    IF FOUND THEN
      acc_amount := CASE WHEN coalesce(acc.data ->> 'accepted_amount', '') ~ '^[0-9]+([.][0-9]+)?$'
                         THEN (acc.data ->> 'accepted_amount')::numeric END;
      line_cur := CASE WHEN coalesce(acc.data ->> 'currency', '') ~ '^[A-Z]{3}$'
                       THEN acc.data ->> 'currency' END;
      IF acc_amount IS NOT NULL AND acc_amount > 0
         AND (p_site IS NULL OR acc.site_id = p_site)
         AND ((contract_id IS NOT NULL AND acc.data ->> 'contract_id' = contract_id)
           OR (order_id IS NOT NULL AND acc.data ->> 'procurement_record_id' = order_id)
           OR (nullif(p_data ->> 'supplier_party_id', '') IS NOT NULL
               AND acc.data ->> 'contractor_record_id' = p_data ->> 'supplier_party_id'))
         AND (line_cur IS NULL OR cur IS NULL OR line_cur = cur) THEN
        cur := coalesce(cur, line_cur);
        -- Never added on top of the warehouse received value: receipt and
        -- acceptance evidence the same delivery, so the greater counts.
        received := CASE WHEN received IS NULL THEN acc_amount
                         ELSE greatest(received, acc_amount) END;
      END IF;
    END IF;
  END IF;
  SELECT coalesce((SELECT sum(CASE WHEN r.data ->> 'amount' ~ '^[0-9]+([.][0-9]+)?$'
                                    THEN (r.data ->> 'amount')::numeric ELSE 0 END)
                     FROM public.register_records r
                    WHERE r.register_key = 'invoices'
                      AND NOT EXISTS (SELECT 1 FROM public.register_records n
                                       WHERE n.entity_id = r.entity_id
                                         AND n.version_no > r.version_no)
                      AND r.entity_id IS DISTINCT FROM p_entity
                      AND r.data ->> 'invoice_state' = 'Paid'
                      AND ((order_id IS NOT NULL AND r.data ->> 'procurement_record_id' = order_id)
                        OR (contract_id IS NOT NULL AND r.data ->> 'contract_id' = contract_id))), 0)
       + coalesce((SELECT sum(n.payment_amount) FROM public.pmo_wbs_nodes n
                    WHERE n.payment_milestone AND n.payment_status IN ('paid', 'closed')
                      AND n.removed_at IS NULL AND order_id IS NOT NULL
                      AND n.po_record_id::text = order_id
                      AND (p_exclude_wbs IS NOT NULL AND n.id IS DISTINCT FROM p_exclude_wbs
                           OR p_exclude_wbs IS NULL
                              AND coalesce(n.ipc_record_id::text, '') <> coalesce(p_entity::text, ''))), 0)
    INTO paid_total;
  ordered_val := CASE WHEN invalid OR (contract_cap IS NULL AND boq_value IS NULL) THEN NULL
                      ELSE least(coalesce(contract_cap, boq_value),
                                 coalesce(boq_value, contract_cap)) END;
  RETURN jsonb_build_object(
    'ordered', ordered_val,
    'received', CASE WHEN invalid OR received IS NULL THEN NULL
                     WHEN ordered_val IS NULL THEN received
                     ELSE least(received, ordered_val) END,
    'already_paid', paid_total,
    'currency', coalesce(cur, cfg ->> 'default_currency'),
    'invalid', invalid);
END $$;

-- One combined verdict: main recalculation and milestone percent ceiling
-- together, so a single exception covers the one payment exactly once.
CREATE OR REPLACE FUNCTION public.payment_guard_verdict(
  p_claimed numeric, p_claimed_currency text, p_canonical jsonb, p_milestone_pct numeric)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.payment_guard_settings();
  ordered numeric := (p_canonical ->> 'ordered')::numeric;
  received numeric := (p_canonical ->> 'received')::numeric;
  already_paid numeric := coalesce((p_canonical ->> 'already_paid')::numeric, 0);
  cur text := coalesce(p_canonical ->> 'currency', cfg ->> 'default_currency');
  ceiling numeric; payable numeric; allowance numeric; ok boolean;
BEGIN
  IF p_claimed IS NULL OR p_claimed <= 0 THEN
    RETURN jsonb_build_object('payable', NULL, 'ceiling', NULL, 'ok', false, 'code', 'amount_missing');
  END IF;
  IF ordered IS NULL THEN
    RETURN jsonb_build_object('payable', NULL, 'ceiling', NULL, 'ok', false, 'code', 'no_canonical_record');
  END IF;
  IF (cfg ->> 'require_currency_match')::boolean
     AND coalesce(p_claimed_currency, cfg ->> 'default_currency') <> cur THEN
    RETURN jsonb_build_object('payable', NULL, 'ceiling', NULL, 'ok', false, 'code', 'currency_mismatch');
  END IF;
  IF (cfg ->> 'require_receipt')::boolean AND received IS NULL THEN
    RETURN jsonb_build_object('payable', 0, 'ceiling', 0, 'ok', false, 'code', 'no_receipt');
  END IF;
  ceiling := CASE WHEN (cfg ->> 'require_receipt')::boolean
                  THEN least(ordered, coalesce(received, 0)) ELSE ordered END;
  IF p_milestone_pct IS NOT NULL THEN
    ceiling := least(ceiling, ordered * p_milestone_pct / 100);
  END IF;
  payable := greatest(0, ceiling - already_paid);
  allowance := (cfg ->> 'tolerance_amount')::numeric
    + payable * (cfg ->> 'tolerance_pct')::numeric / 100
    + (cfg ->> 'rounding_minor_units')::numeric / 100;
  ok := p_claimed <= payable + allowance + 0.000000001;
  RETURN jsonb_build_object('payable', round(payable, 2), 'ceiling', round(ceiling, 2),
    'ok', ok, 'code', CASE WHEN ok THEN 'ok' ELSE 'amount_over_payable' END);
END $$;

-- ------------------------------------------------------------ exceptions
-- Cover: the id of an approved, unexpired exception covering this invoice,
-- amount and currency, or NULL. A used exception never covers anything
-- again, at any amount, and an expired or disabled exception never covers.
CREATE OR REPLACE FUNCTION public.payment_guard_exception_cover_id(
  p_invoice uuid, p_amount numeric, p_currency text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.payment_guard_settings(); v_id uuid;
BEGIN
  IF p_invoice IS NULL OR p_amount IS NULL OR p_amount <= 0
     OR NOT (cfg ->> 'exception_enabled')::boolean THEN
    RETURN NULL;
  END IF;
  SELECT e.id INTO v_id FROM public.payment_guard_exceptions e
   WHERE e.invoice_entity_id = p_invoice AND e.currency = p_currency
     AND e.status = 'approved' AND e.expires_at > now()
     AND e.max_amount >= p_amount
   ORDER BY e.expires_at LIMIT 1;
  RETURN v_id;
END $$;

-- Consume strictly once: only an approved, unexpired exception is consumed,
-- returning its id for the payment stamp. A used exception is never
-- accepted again for any later payment or recheck, even at or below the
-- used amount: a second WBS payment for the same IPC, and un-Paying then
-- re-Paying an invoice, both need a newly dual-approved exception.
CREATE OR REPLACE FUNCTION public.payment_guard_exception_consume(
  p_invoice uuid, p_amount numeric, p_currency text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb := public.payment_guard_settings(); v_id uuid;
BEGIN
  -- No actor requirement: the dual approvals are the control, and job/import
  -- writers consume in a job context. EXECUTE is definer-only (below), so an
  -- app session cannot burn an exception by calling this door directly.
  IF p_amount IS NULL OR p_amount <= 0 THEN RETURN NULL; END IF;
  IF NOT (cfg ->> 'exception_enabled')::boolean THEN RETURN NULL; END IF;
  UPDATE public.payment_guard_exceptions e
     SET status = 'used', used_at = now(), used_amount = p_amount, updated_at = now()
   WHERE e.id = (SELECT x.id FROM public.payment_guard_exceptions x
                  WHERE x.invoice_entity_id = p_invoice AND x.status = 'approved'
                    AND x.expires_at > now() AND x.max_amount >= p_amount
                    AND x.currency = p_currency
                  ORDER BY x.expires_at LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING e.id INTO v_id;
  IF v_id IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, before, after, reason)
  VALUES ('payment_guard_exception_used', 'payment_guard_exception', v_id::text, actor,
          jsonb_build_object('status', 'approved'),
          jsonb_build_object('status', 'used', 'invoice_entity_id', p_invoice,
                             'amount', p_amount, 'currency', p_currency),
          'Dual-approved payment exception consumed for one invoice payment.');
  RETURN v_id;
END $$;

-- Request: signed-in actor, recorded reason, capped at the invoice claimed
-- amount and bound to its currency; before/after figures are recorded.
CREATE OR REPLACE FUNCTION public.payment_guard_exception_request(
  p_invoice uuid, p_amount numeric, p_currency text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb := public.payment_guard_settings();
  v_id uuid; inv record; claimed numeric; canonical jsonb; verdict jsonb;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (cfg ->> 'exception_enabled')::boolean THEN
    RAISE EXCEPTION 'payment exceptions are disabled in Settings' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'a positive amount and a three-letter currency are required' USING ERRCODE = 'check_violation'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < (cfg ->> 'exception_reason_min_length')::int THEN
    RAISE EXCEPTION 'the exception reason is too short' USING ERRCODE = 'check_violation'; END IF;
  -- is_current is the latest APPROVED version; an invoice entered through
  -- the API is not current until its approval chain completes, so the
  -- exception door reads the latest version of the invoice instead.
  SELECT site_id, data INTO inv FROM public.register_records r
   WHERE r.register_key = 'invoices' AND r.entity_id = p_invoice
   ORDER BY r.version_no DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the invoice does not exist' USING ERRCODE = 'foreign_key_violation'; END IF;
  IF coalesce(inv.data ->> 'invoice_state', '') IN ('Paid', 'Cancelled') THEN
    RAISE EXCEPTION 'the invoice is already Paid or Cancelled' USING ERRCODE = 'check_violation'; END IF;
  claimed := CASE WHEN coalesce(inv.data ->> 'amount', '') ~ '^[0-9]+([.][0-9]+)?$'
                  THEN (inv.data ->> 'amount')::numeric END;
  IF claimed IS NULL OR p_amount > claimed THEN
    RAISE EXCEPTION 'the exception amount exceeds the invoice claimed amount' USING ERRCODE = 'check_violation'; END IF;
  canonical := public.payment_guard_canonical(p_invoice, inv.site_id, inv.data);
  IF p_currency <> coalesce(nullif(inv.data ->> 'currency', ''), canonical ->> 'currency') THEN
    RAISE EXCEPTION 'the exception currency differs from the invoice currency' USING ERRCODE = 'check_violation'; END IF;
  verdict := public.payment_guard_verdict(claimed, p_currency, canonical, NULL);
  INSERT INTO public.payment_guard_exceptions
    (invoice_entity_id, max_amount, claimed_amount, payable_before, currency, reason,
     requested_by, required_approvals, expiry_days)
  VALUES (p_invoice, p_amount, claimed, (verdict ->> 'payable')::numeric, p_currency,
          btrim(p_reason), actor,
          greatest(2, (cfg ->> 'exception_required_approvals')::int),
          greatest(1, (cfg ->> 'exception_expiry_days')::int))
  RETURNING id INTO v_id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, before, after, reason)
  VALUES ('payment_guard_exception_requested', 'payment_guard_exception', v_id::text, actor,
          jsonb_build_object('claimed_amount', claimed,
                             'payable_before', (verdict ->> 'payable')::numeric,
                             'verdict_code', verdict ->> 'code'),
          jsonb_build_object('invoice_entity_id', p_invoice, 'max_amount', p_amount,
                             'currency', p_currency, 'status', 'pending'),
          btrim(p_reason));
  RETURN jsonb_build_object('id', v_id, 'status', 'pending',
    'required_approvals', greatest(2, (cfg ->> 'exception_required_approvals')::int),
    'claimed_amount', claimed, 'payable_before', (verdict ->> 'payable')::numeric);
END $$;

-- Approve: a qualified approver, never the requester, never the invoice
-- creator, never twice. Activates only at the configured distinct count.
CREATE OR REPLACE FUNCTION public.payment_guard_exception_approve(
  p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb := public.payment_guard_settings();
  e public.payment_guard_exceptions%ROWTYPE; n int; creator uuid;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < (cfg ->> 'exception_reason_min_length')::int THEN
    RAISE EXCEPTION 'the approval reason is too short' USING ERRCODE = 'check_violation'; END IF;
  IF NOT (public.app_actor_is_system_admin()
          OR public.app_actor_is_admin(cfg ->> 'exception_approver_module', 'approve'::"PermissionAction")) THEN
    RAISE EXCEPTION 'a qualified payment exception approver is required' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO e FROM public.payment_guard_exceptions WHERE id = p_id FOR UPDATE;
  IF e.id IS NULL THEN
    RAISE EXCEPTION 'the exception does not exist' USING ERRCODE = 'foreign_key_violation'; END IF;
  IF e.status <> 'pending' THEN
    RAISE EXCEPTION 'the exception is not pending' USING ERRCODE = 'check_violation'; END IF;
  IF e.requested_by = actor THEN
    RAISE EXCEPTION 'the requester cannot approve their own exception' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT created_by INTO creator FROM public.register_records r
   WHERE r.register_key = 'invoices' AND r.entity_id = e.invoice_entity_id
   ORDER BY r.version_no LIMIT 1;
  IF creator IS NOT NULL AND creator = actor THEN
    RAISE EXCEPTION 'the invoice creator cannot approve its payment exception'
      USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT count(*)::int INTO n FROM public.payment_guard_exception_approvals WHERE exception_id = p_id;
  INSERT INTO public.payment_guard_exception_approvals (exception_id, approver_id, reason)
  VALUES (p_id, actor, btrim(p_reason))
  ON CONFLICT (exception_id, approver_id) DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'this approver has already approved the exception' USING ERRCODE = 'check_violation'; END IF;
  n := n + 1;
  IF n >= e.required_approvals THEN
    UPDATE public.payment_guard_exceptions
       SET status = 'approved', approved_at = now(),
           expires_at = now() + make_interval(days => e.expiry_days), updated_at = now()
     WHERE id = p_id;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, before, after, reason)
  VALUES ('payment_guard_exception_approved', 'payment_guard_exception', p_id::text, actor,
          jsonb_build_object('approvals', n - 1, 'required_approvals', e.required_approvals,
                             'claimed_amount', e.claimed_amount, 'payable_before', e.payable_before),
          jsonb_build_object('approvals', n, 'required_approvals', e.required_approvals,
                             'activated', n >= e.required_approvals),
          btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'approvals', n,
    'required_approvals', e.required_approvals,
    'status', CASE WHEN n >= e.required_approvals THEN 'approved' ELSE 'pending' END);
END $$;

-- Revoke: the requester or a qualified approver, with a recorded reason.
CREATE OR REPLACE FUNCTION public.payment_guard_exception_revoke(
  p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb := public.payment_guard_settings();
  e public.payment_guard_exceptions%ROWTYPE;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < (cfg ->> 'exception_reason_min_length')::int THEN
    RAISE EXCEPTION 'the revoke reason is too short' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO e FROM public.payment_guard_exceptions WHERE id = p_id FOR UPDATE;
  IF e.id IS NULL THEN
    RAISE EXCEPTION 'the exception does not exist' USING ERRCODE = 'foreign_key_violation'; END IF;
  IF e.status NOT IN ('pending', 'approved') THEN
    RAISE EXCEPTION 'only a pending or approved exception can be revoked' USING ERRCODE = 'check_violation'; END IF;
  IF e.requested_by <> actor
     AND NOT (public.app_actor_is_system_admin()
          OR public.app_actor_is_admin(cfg ->> 'exception_approver_module', 'approve'::"PermissionAction")) THEN
    RAISE EXCEPTION 'the requester or a qualified approver can revoke the exception'
      USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.payment_guard_exceptions
     SET status = 'revoked', revoked_at = now(), revoked_by = actor, updated_at = now()
   WHERE id = p_id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, before, after, reason)
  VALUES ('payment_guard_exception_revoked', 'payment_guard_exception', p_id::text, actor,
          jsonb_build_object('status', e.status),
          jsonb_build_object('status', 'revoked', 'invoice_entity_id', e.invoice_entity_id),
          btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'revoked');
END $$;

-- List: the requester sees their own; qualified approvers and System Admins
-- see all. can_approve is per item (qualified, not requester, not creator).
CREATE OR REPLACE FUNCTION public.payment_guard_exceptions_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb := public.payment_guard_settings();
  qualified boolean; see_all boolean;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  qualified := public.app_actor_is_system_admin()
    OR public.app_actor_is_admin(cfg ->> 'exception_approver_module', 'approve'::"PermissionAction");
  see_all := qualified;
  RETURN jsonb_build_object('can_approve', qualified, 'items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', e.id, 'invoice_entity_id', e.invoice_entity_id, 'max_amount', e.max_amount,
      'claimed_amount', e.claimed_amount, 'payable_before', e.payable_before,
      'currency', e.currency, 'reason', e.reason, 'requested_by', e.requested_by,
      'required_approvals', e.required_approvals,
      'approvals', (SELECT count(*)::int FROM public.payment_guard_exception_approvals a WHERE a.exception_id = e.id),
      'status', CASE WHEN e.status = 'approved' AND e.expires_at <= now() THEN 'expired' ELSE e.status END,
      'can_approve', qualified AND e.status = 'pending' AND e.requested_by <> actor
        AND NOT EXISTS (SELECT 1 FROM public.register_records r
                         WHERE r.register_key = 'invoices' AND r.entity_id = e.invoice_entity_id
                           AND r.created_by = actor)
        AND NOT EXISTS (SELECT 1 FROM public.payment_guard_exception_approvals a
                         WHERE a.exception_id = e.id AND a.approver_id = actor),
      'expires_at', e.expires_at, 'used_at', e.used_at, 'created_at', e.created_at)
      ORDER BY e.created_at DESC)
      FROM public.payment_guard_exceptions e
     WHERE see_all OR e.requested_by = actor), '[]'::jsonb));
END $$;


-- Paid WBS milestone total for one purchase order. pmo_wbs_nodes is a
-- Wave 0 closed table, so the API reads it only through this checked door
-- (signed actor, signed system job, or seeding), never by direct access.
CREATE OR REPLACE FUNCTION public.payment_guard_paid_milestones(
  p_order_id text, p_exclude_ipc text) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_system_job()
     AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_order_id IS NULL THEN RETURN 0; END IF;
  RETURN coalesce((SELECT sum(n.payment_amount) FROM public.pmo_wbs_nodes n
                    WHERE n.payment_milestone AND n.payment_status IN ('paid', 'closed')
                      AND n.removed_at IS NULL
                      AND n.po_record_id::text = p_order_id
                      AND coalesce(n.ipc_record_id::text, '') <> coalesce(p_exclude_ipc, '')), 0);
END $$;

-- ------------------------------------------------------------ enforcement
-- Invoice guard on every writer. Approved and Paid invoices carry a stamp
-- bound to every field the verdict read (claimed amount, currency, order,
-- contract, acceptance, milestone, supplier, site and invoice state); any
-- other invoice state clears the stamp, and a bound-field change outside
-- Paid recomputes it, so a Paid -> Approved return can never checkout on a
-- stale stamp. Paid is blocked unless the verdict passes or a dual-approved
-- exception is consumed strictly once. The only recognition of a used
-- exception is the continuous Paid event that consumed it: OLD and NEW are
-- both Paid, every bound field is unchanged, and the stamp names that used
-- exception at exactly this amount and currency (approval transitions and
-- unrelated edits of that one payment; never a new payment).
CREATE OR REPLACE FUNCTION public.payment_guard_invoice_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.payment_guard_settings();
  claimed numeric; claimed_cur text; canonical jsonb; verdict jsonb; pct numeric; k text;
  inv_state text := coalesce(NEW.data ->> 'invoice_state', '');
  bound_changed boolean := false; stamp_changed boolean := false;
  exc_id uuid; exc_status text; stamp jsonb; previously_paid boolean;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  previously_paid := coalesce(NEW.data ->> 'payment_guard_previously_paid', '') = 'true'
    OR (TG_OP = 'UPDATE' AND (coalesce(OLD.data ->> 'payment_guard_previously_paid', '') = 'true'
        OR coalesce(OLD.data ->> 'invoice_state', '') = 'Paid'));
  IF NEW.state = 'voided' OR inv_state NOT IN ('Approved', 'Paid')
     OR (inv_state = 'Approved' AND previously_paid) THEN
    NEW.data := NEW.data - 'server_payable_amount' - 'server_payable_currency'
      - 'payment_guard_status' - 'payment_guard_stamp_state'
      - 'payment_guard_stamp_amount' - 'payment_guard_stamp_currency'
      - 'payment_guard_stamp_order_id' - 'payment_guard_stamp_contract_id'
      - 'payment_guard_stamp_acceptance_id' - 'payment_guard_stamp_milestone_code'
      - 'payment_guard_stamp_milestone_pct' - 'payment_guard_stamp_supplier_id'
      - 'payment_guard_stamp_site_id' - 'payment_guard_exception_id'
      - 'payment_guard_stamp_exception_status';
    IF previously_paid THEN
      NEW.data := NEW.data || '{"payment_guard_previously_paid": true}'::jsonb;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.site_id IS DISTINCT FROM NEW.site_id THEN bound_changed := true; END IF;
    FOREACH k IN ARRAY ARRAY['amount','currency','procurement_record_id','contract_id',
        'acceptance_record_id','milestone_code','payment_milestone_pct','invoice_state',
        'supplier_party_id'] LOOP
      IF OLD.data -> k IS DISTINCT FROM NEW.data -> k THEN bound_changed := true; END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['server_payable_amount','server_payable_currency',
        'payment_guard_status','payment_guard_stamp_state','payment_guard_stamp_amount',
        'payment_guard_stamp_currency','payment_guard_stamp_order_id',
        'payment_guard_stamp_contract_id','payment_guard_stamp_acceptance_id',
        'payment_guard_stamp_milestone_code','payment_guard_stamp_milestone_pct',
        'payment_guard_stamp_supplier_id','payment_guard_stamp_site_id',
        'payment_guard_exception_id','payment_guard_stamp_exception_status'] LOOP
      IF OLD.data -> k IS DISTINCT FROM NEW.data -> k THEN stamp_changed := true; END IF;
    END LOOP;
    -- Unrelated edit of an Approved/Paid invoice: the bound stamp stands.
    IF NOT bound_changed AND NOT stamp_changed
       AND OLD.state IS NOT DISTINCT FROM NEW.state THEN
      RETURN NEW;
    END IF;
    -- Continuous Paid event that consumed its exception: approval-state
    -- transitions and stamp-only writes recognise that one payment by its
    -- stamp; they never consume or reuse the exception for a new payment.
    IF inv_state = 'Paid' AND coalesce(OLD.data ->> 'invoice_state', '') = 'Paid'
       AND NOT bound_changed
       AND coalesce(NEW.data ->> 'payment_guard_status', '') = 'exception'
       AND coalesce(NEW.data ->> 'payment_guard_stamp_exception_status', '') = 'used'
       AND coalesce(OLD.data ->> 'payment_guard_exception_id', '')
           = coalesce(NEW.data ->> 'payment_guard_exception_id', '')
       AND coalesce(NEW.data ->> 'payment_guard_exception_id', '')
           ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       AND EXISTS (SELECT 1 FROM public.payment_guard_exceptions e
                    WHERE e.id = (NEW.data ->> 'payment_guard_exception_id')::uuid
                      AND e.invoice_entity_id = NEW.entity_id AND e.status = 'used'
                      AND e.used_amount = CASE
                            WHEN coalesce(NEW.data ->> 'amount', '') ~ '^[0-9]+([.][0-9]+)?$'
                            THEN (NEW.data ->> 'amount')::numeric END
                      AND e.currency = coalesce(nullif(NEW.data ->> 'currency', ''),
                                                NEW.data ->> 'server_payable_currency')) THEN
      RETURN NEW;
    END IF;
  END IF;
  claimed := CASE WHEN coalesce(NEW.data ->> 'amount', '') ~ '^[0-9]+([.][0-9]+)?$'
                  THEN (NEW.data ->> 'amount')::numeric END;
  claimed_cur := nullif(NEW.data ->> 'currency', '');
  canonical := public.payment_guard_canonical(NEW.entity_id, NEW.site_id, NEW.data);
  pct := CASE WHEN (cfg ->> 'payment_milestones')::boolean
               AND nullif(btrim(coalesce(NEW.data ->> 'milestone_code', '')), '') IS NOT NULL
               AND coalesce(NEW.data ->> 'payment_milestone_pct', '') ~ '^[0-9]+([.][0-9]+)?$'
              THEN (NEW.data ->> 'payment_milestone_pct')::numeric END;
  verdict := public.payment_guard_verdict(claimed, claimed_cur, canonical, pct);
  exc_id := NULL; exc_status := NULL;
  IF inv_state = 'Paid' AND (cfg ->> 'block_payment')::boolean
     AND NOT (verdict ->> 'ok')::boolean
     AND NOT (NOT (cfg ->> 'require_order_or_contract')::boolean
              AND verdict ->> 'code' = 'no_canonical_record') THEN
    exc_id := public.payment_guard_exception_consume(
      NEW.entity_id, claimed, coalesce(claimed_cur, canonical ->> 'currency'));
    IF exc_id IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/data/amount', 'payment_blocked',
          'Payment blocked (' || (verdict ->> 'code') || '): the server-recalculated payable is '
          || coalesce(verdict ->> 'payable', 'none') || ' ' || (canonical ->> 'currency')
          || ', the claimed amount is ' || coalesce(claimed::text, 'missing')
          || '. Link a valid order or contract with a receipt, correct the amount, or obtain a dual-approved exception with a recorded reason.'))));
    END IF;
    exc_status := 'used';
  ELSIF NOT (verdict ->> 'ok')::boolean AND claimed IS NOT NULL THEN
    -- Approved (or blocking off): stamp the covering approved exception
    -- without consuming it; consumption happens only at the Paid save.
    exc_id := public.payment_guard_exception_cover_id(
      NEW.entity_id, claimed, coalesce(claimed_cur, canonical ->> 'currency'));
    IF exc_id IS NOT NULL THEN exc_status := 'approved'; END IF;
  END IF;
  stamp := jsonb_strip_nulls(jsonb_build_object(
    'server_payable_amount', (verdict ->> 'payable')::numeric,
    'server_payable_currency', canonical ->> 'currency',
    'payment_guard_status', CASE WHEN exc_id IS NOT NULL THEN 'exception'
                                 ELSE verdict ->> 'code' END,
    'payment_guard_stamp_state', inv_state,
    'payment_guard_stamp_amount', claimed,
    'payment_guard_stamp_currency', coalesce(claimed_cur, canonical ->> 'currency'),
    'payment_guard_stamp_order_id', nullif(btrim(coalesce(NEW.data ->> 'procurement_record_id', '')), ''),
    'payment_guard_stamp_contract_id', nullif(btrim(coalesce(NEW.data ->> 'contract_id', '')), ''),
    'payment_guard_stamp_acceptance_id', nullif(btrim(coalesce(NEW.data ->> 'acceptance_record_id', '')), ''),
    'payment_guard_stamp_milestone_code', nullif(btrim(coalesce(NEW.data ->> 'milestone_code', '')), ''),
    'payment_guard_stamp_milestone_pct', CASE
      WHEN coalesce(NEW.data ->> 'payment_milestone_pct', '') ~ '^[0-9]+([.][0-9]+)?$'
      THEN (NEW.data ->> 'payment_milestone_pct')::numeric END,
    'payment_guard_stamp_supplier_id', nullif(btrim(coalesce(NEW.data ->> 'supplier_party_id', '')), ''),
    'payment_guard_stamp_site_id', NEW.site_id::text,
    'payment_guard_exception_id', exc_id::text,
    'payment_guard_stamp_exception_status', exc_status,
    'payment_guard_previously_paid', CASE WHEN inv_state = 'Paid' OR previously_paid
                                          THEN true END));
  NEW.data := (NEW.data - 'server_payable_amount' - 'server_payable_currency'
    - 'payment_guard_status' - 'payment_guard_stamp_state'
    - 'payment_guard_stamp_amount' - 'payment_guard_stamp_currency'
    - 'payment_guard_stamp_order_id' - 'payment_guard_stamp_contract_id'
    - 'payment_guard_stamp_acceptance_id' - 'payment_guard_stamp_milestone_code'
    - 'payment_guard_stamp_milestone_pct' - 'payment_guard_stamp_supplier_id'
    - 'payment_guard_stamp_site_id' - 'payment_guard_exception_id'
    - 'payment_guard_stamp_exception_status') || stamp;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS payment_guard_invoice_guard ON public.register_records;
CREATE TRIGGER payment_guard_invoice_guard
  BEFORE INSERT OR UPDATE OF data, state, site_id ON public.register_records
  FOR EACH ROW WHEN (NEW.register_key = 'invoices')
  EXECUTE FUNCTION public.payment_guard_invoice_guard();

-- WBS payment guard: paying or closing a payment milestone recomputes the
-- payable from its approved PO/IPC canonical records; the entered
-- payment_amount is a claim only and a dual-approved exception for the IPC
-- invoice is the only bypass.
CREATE OR REPLACE FUNCTION public.payment_guard_wbs_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.payment_guard_settings();
  ipc record; po_entity text; canonical jsonb; verdict jsonb; pct numeric;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF NOT NEW.payment_milestone OR NEW.payment_status NOT IN ('paid', 'closed') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.payment_status IS NOT DISTINCT FROM NEW.payment_status
     AND OLD.payment_amount IS NOT DISTINCT FROM NEW.payment_amount
     AND OLD.payment_currency IS NOT DISTINCT FROM NEW.payment_currency
     AND OLD.po_record_id IS NOT DISTINCT FROM NEW.po_record_id
     AND OLD.ipc_record_id IS NOT DISTINCT FROM NEW.ipc_record_id
     AND OLD.site_id IS NOT DISTINCT FROM NEW.site_id THEN
    RETURN NEW;
  END IF;
  IF NOT (cfg ->> 'block_payment')::boolean THEN RETURN NEW; END IF;
  IF NEW.payment_amount IS NULL OR NEW.payment_amount <= 0
     OR NEW.po_record_id IS NULL OR NEW.ipc_record_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/payment_amount', 'payment_blocked',
        'Payment blocked (no_canonical_record): a WBS payment needs a positive amount, an approved purchase order and an approved IPC invoice.'))));
  END IF;
  SELECT entity_id::text AS entity_id INTO po_entity FROM public.register_records r
   WHERE r.register_key = 'procurement' AND (r.entity_id = NEW.po_record_id OR r.id = NEW.po_record_id)
   ORDER BY r.version_no DESC LIMIT 1;
  SELECT entity_id, site_id, data INTO ipc FROM public.register_records r
   WHERE r.register_key = 'invoices' AND (r.entity_id = NEW.ipc_record_id OR r.id = NEW.ipc_record_id)
     AND r.is_current;
  IF NOT FOUND OR po_entity IS NULL
     OR ipc.site_id IS DISTINCT FROM NEW.site_id
     OR coalesce(ipc.data ->> 'invoice_state', '') NOT IN ('Approved', 'Paid')
     OR coalesce(ipc.data ->> 'procurement_record_id', '') <> po_entity THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/payment_amount', 'payment_blocked',
        'Payment blocked (no_canonical_record): the IPC invoice must be Approved or Paid, on the same site, and linked to the purchase order.'))));
  END IF;
  canonical := public.payment_guard_canonical(ipc.entity_id, NEW.site_id,
    ipc.data || jsonb_build_object('procurement_record_id', po_entity), NEW.id);
  pct := CASE WHEN (cfg ->> 'payment_milestones')::boolean
               AND nullif(btrim(coalesce(ipc.data ->> 'milestone_code', '')), '') IS NOT NULL
               AND coalesce(ipc.data ->> 'payment_milestone_pct', '') ~ '^[0-9]+([.][0-9]+)?$'
              THEN (ipc.data ->> 'payment_milestone_pct')::numeric END;
  verdict := public.payment_guard_verdict(
    NEW.payment_amount, NEW.payment_currency, canonical, pct);
  IF (verdict ->> 'ok')::boolean THEN RETURN NEW; END IF;
  -- Strictly once: a used exception never pays a second WBS node for the
  -- same IPC, nor this node again after it leaves paid/closed.
  IF public.payment_guard_exception_consume(ipc.entity_id, NEW.payment_amount,
       coalesce(NEW.payment_currency, canonical ->> 'currency')) IS NOT NULL THEN
    RETURN NEW;
  END IF;
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
    jsonb_build_array(public.reg_err_item('/payment_amount', 'payment_blocked',
      'Payment blocked (' || (verdict ->> 'code') || '): the server-recalculated payable is '
      || coalesce(verdict ->> 'payable', 'none') || ' ' || (canonical ->> 'currency')
      || ', the claimed WBS payment amount is ' || NEW.payment_amount::text || '.'))));
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS payment_guard_wbs_guard ON public.pmo_wbs_nodes;
CREATE TRIGGER payment_guard_wbs_guard
  BEFORE INSERT OR UPDATE ON public.pmo_wbs_nodes
  FOR EACH ROW EXECUTE FUNCTION public.payment_guard_wbs_guard();

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'payment_guard_settings()',
    'payment_guard_canonical(uuid,uuid,jsonb,uuid)',
    'payment_guard_verdict(numeric,text,jsonb,numeric)',
    'payment_guard_exception_cover_id(uuid,numeric,text)',
    'payment_guard_exception_consume(uuid,numeric,text)',
    'payment_guard_exception_request(uuid,numeric,text,text)',
    'payment_guard_exception_approve(uuid,text)',
    'payment_guard_exception_revoke(uuid,text)',
    'payment_guard_exceptions_json()',
    'payment_guard_paid_milestones(text,text)',
    'payment_guard_invoice_guard()',
    'payment_guard_wbs_guard()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF f IN ('payment_guard_settings()', 'payment_guard_exception_cover_id(uuid,numeric,text)',
             'payment_guard_exception_request(uuid,numeric,text,text)',
             'payment_guard_exception_approve(uuid,text)',
             'payment_guard_exception_revoke(uuid,text)',
             'payment_guard_exceptions_json()',
             'payment_guard_paid_milestones(text,text)') THEN
      FOREACH r IN ARRAY ARRAY['sham_app', 'sham_definer'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
          EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
        END IF;
      END LOOP;
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('sec_video14_payment_guard_applied', 'migration', '202701011200_sec_video14_payment_guard',
        jsonb_build_object('migration', '202701011200_sec_video14_payment_guard',
          'settings_key', 'finance.payment_guard', 'block_payment_default', true,
          'payment_milestones_default', true, 'exception_required_approvals_default', 2,
          'db_enforcement', 'register_records + pmo_wbs_nodes triggers'),
        'SEC-VIDEO14-P4: server-recalculated payable, block by default, dual-approval exception (Ahmed decision 957).');
