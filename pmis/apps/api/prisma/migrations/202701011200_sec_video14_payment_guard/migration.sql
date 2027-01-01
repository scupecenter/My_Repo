-- 202701011200_sec_video14_payment_guard (SEC-VIDEO14-P4, Ahmed decision 957):
-- server-side payable recalculation with payment blocking ON by default and a
-- dual-approval exception workflow. The client invoice amount is a claimed
-- value only; FinanceControlsService recomputes the payable from the canonical
-- contract (pmo_contracts), purchase order (procurement + contract_boq) and
-- receipt/acceptance (posted warehouse receipts) records and stamps
-- server_payable_amount on the invoice. Settings are the one registry key
-- finance.payment_guard (settings_registry is the source of truth, edited only
-- through the dedicated Settings panel via admin_save_setting, reason required
-- and audited). Exceptions need distinct qualified approvers (never the
-- requester, never one person twice), a recorded reason, expire, and are
-- single-invoice, amount-capped and single-use; every step writes audit_log.
-- The legacy ui.features finance_hub block_payment / payment_milestones seeds
-- flip to true so no surface still advertises the unsafe default.
-- Mirror: db/sql/202701011200_sec_video14_payment_guard.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- ------------------------------------------------------------ settings
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('finance.payment_guard',
   '{"block_payment": true, "require_order_or_contract": true, "require_receipt": true, "tolerance_amount": 0, "tolerance_pct": 0, "rounding_minor_units": 1, "require_currency_match": true, "default_currency": "LYD", "payment_milestones": true, "exception_enabled": true, "exception_required_approvals": 2, "exception_reason_min_length": 10, "exception_expiry_days": 7, "exception_approver_module": "admin.settings"}'::jsonb,
   'Payment guard (SEC-VIDEO14-P4): server-recalculated payable, block on mismatch by default, dual-approval exception. Edited only through the dedicated Settings panel (admin_save_setting).', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('finance.payment_guard', 'finance', 'object',
   '{"block_payment": true, "require_order_or_contract": true, "require_receipt": true, "tolerance_amount": 0, "tolerance_pct": 0, "rounding_minor_units": 1, "require_currency_match": true, "default_currency": "LYD", "payment_milestones": true, "exception_enabled": true, "exception_required_approvals": 2, "exception_reason_min_length": 10, "exception_expiry_days": 7, "exception_approver_module": "admin.settings"}'::jsonb,
   'admin_save_setting', '/settings/finance-hub',
   'Payment guard: server-side payable recalculation from contract + purchase order + receipt/acceptance, payment blocking on mismatch (default on), invoice without a valid order/contract blocked (default), payment milestones validated (default on), and the dual-approval exception rules (distinct qualified approvers, recorded reason, expiry, single use).',
   'settings registry payment guard key (SEC-VIDEO14-P4, Ahmed decision 957)', now(), ARRAY['global'],
   '{"required_keys":["block_payment","require_order_or_contract","require_receipt","tolerance_amount","tolerance_pct","rounding_minor_units","require_currency_match","default_currency","payment_milestones","exception_enabled","exception_required_approvals","exception_reason_min_length","exception_expiry_days","exception_approver_module"]}'::jsonb,
   '{"control":"dedicated","section":"finance/payment-guard","label_en":"Payment guard","label_ar":"حارس الدفع","order":41}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/finance-hub","en":"Finance hub settings: payment guard panel","ar":"إعدادات مركز المالية: لوحة حارس الدفع"},{"surface":"api","route":"finance-hub/payment-guard/settings","en":"Payment guard settings and exceptions API","ar":"واجهة إعدادات واستثناءات حارس الدفع"},{"surface":"api","route":"registers/invoices","en":"Invoice Paid save guard","ar":"حارس حفظ الفاتورة كمدفوعة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.payment_guard_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
  d jsonb := '{"block_payment": true, "require_order_or_contract": true, "require_receipt": true, "tolerance_amount": 0, "tolerance_pct": 0, "rounding_minor_units": 1, "require_currency_match": true, "default_currency": "LYD", "payment_milestones": true, "exception_enabled": true, "exception_required_approvals": 2, "exception_reason_min_length": 10, "exception_expiry_days": 7, "exception_approver_module": "admin.settings"}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'finance.payment_guard';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

-- Legacy ui.features seeds: advertise the safe default everywhere.
-- ui_features_seed() reads cat_ui_feature (202612282201), so the defaults
-- flip as catalogue rows (ARC-03), never by patching stored function text.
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

-- Server-derived invoice fields (the claimed amount stays a claim).
INSERT INTO public.register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('invoices', 'currency', 'Currency', 'العملة', 'text', false, false, false, NULL, true, 'Payment guard', 180, NULL),
  ('invoices', 'server_payable_amount', 'Server-recalculated payable', 'المبلغ المستحق المعاد حسابه خادميًا', 'number', false, false, true, NULL, true, 'Payment guard', 181, NULL),
  ('invoices', 'server_payable_currency', 'Payable currency', 'عملة المبلغ المستحق', 'text', false, false, true, NULL, false, 'Payment guard', 182, NULL),
  ('invoices', 'acceptance_record_id', 'Acceptance record (id)', 'سجل القبول (المعرف)', 'text', false, false, false, NULL, false, 'Payment guard', 184, NULL),
  ('invoices', 'payment_guard_status', 'Payment guard status', 'حالة حارس الدفع', 'text', false, false, true, NULL, true, 'Payment guard', 183, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- ------------------------------------------------------------ exceptions
CREATE TABLE IF NOT EXISTS public.payment_guard_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_entity_id uuid NOT NULL,
  max_amount numeric(19,2) NOT NULL CHECK (max_amount > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  reason text NOT NULL CHECK (length(btrim(reason)) >= 3),
  requested_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  required_approvals int NOT NULL CHECK (required_approvals >= 2),
  expiry_days int NOT NULL CHECK (expiry_days >= 1),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'used', 'expired')),
  approved_at timestamptz,
  expires_at timestamptz,
  used_at timestamptz,
  used_amount numeric(19,2),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'used' OR used_at IS NOT NULL),
  CHECK (status <> 'approved' OR (approved_at IS NOT NULL AND expires_at IS NOT NULL))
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

-- Request: any signed-in actor; the reason must meet the configured length.
CREATE OR REPLACE FUNCTION public.payment_guard_exception_request(
  p_invoice uuid, p_amount numeric, p_currency text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb := public.payment_guard_settings(); v_id uuid;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (cfg ->> 'exception_enabled')::boolean THEN
    RAISE EXCEPTION 'payment exceptions are disabled in Settings' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'a positive amount and a three-letter currency are required' USING ERRCODE = 'check_violation'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < (cfg ->> 'exception_reason_min_length')::int THEN
    RAISE EXCEPTION 'the exception reason is too short' USING ERRCODE = 'check_violation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_records r
                  WHERE r.register_key = 'invoices' AND r.entity_id = p_invoice AND r.is_current) THEN
    RAISE EXCEPTION 'the invoice does not exist' USING ERRCODE = 'foreign_key_violation'; END IF;
  INSERT INTO public.payment_guard_exceptions
    (invoice_entity_id, max_amount, currency, reason, requested_by, required_approvals, expiry_days)
  VALUES (p_invoice, p_amount, p_currency, btrim(p_reason), actor,
          greatest(2, (cfg ->> 'exception_required_approvals')::int),
          greatest(1, (cfg ->> 'exception_expiry_days')::int))
  RETURNING id INTO v_id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason)
  VALUES ('payment_guard_exception_requested', 'payment_guard_exception', v_id::text, actor,
          jsonb_build_object('invoice_entity_id', p_invoice, 'max_amount', p_amount, 'currency', p_currency),
          btrim(p_reason));
  RETURN jsonb_build_object('id', v_id, 'status', 'pending',
    'required_approvals', greatest(2, (cfg ->> 'exception_required_approvals')::int));
END $$;

-- Approve: a qualified approver, never the requester, never twice. The
-- exception activates only at the configured count of distinct approvers.
CREATE OR REPLACE FUNCTION public.payment_guard_exception_approve(
  p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb := public.payment_guard_settings();
  e public.payment_guard_exceptions%ROWTYPE; n int;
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
  INSERT INTO public.payment_guard_exception_approvals (exception_id, approver_id, reason)
  VALUES (p_id, actor, btrim(p_reason))
  ON CONFLICT (exception_id, approver_id) DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'this approver has already approved the exception' USING ERRCODE = 'check_violation'; END IF;
  SELECT count(*)::int INTO n FROM public.payment_guard_exception_approvals WHERE exception_id = p_id;
  IF n >= e.required_approvals THEN
    UPDATE public.payment_guard_exceptions
       SET status = 'approved', approved_at = now(),
           expires_at = now() + make_interval(days => e.expiry_days), updated_at = now()
     WHERE id = p_id;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason)
  VALUES ('payment_guard_exception_approved', 'payment_guard_exception', p_id::text, actor,
          jsonb_build_object('approvals', n, 'required_approvals', e.required_approvals,
                             'activated', n >= e.required_approvals),
          btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'approvals', n,
    'required_approvals', e.required_approvals,
    'status', CASE WHEN n >= e.required_approvals THEN 'approved' ELSE 'pending' END);
END $$;

-- Consume: one approved, unexpired exception, this invoice, amount within the
-- cap and currency equal; marked used atomically so it can never be reused.
CREATE OR REPLACE FUNCTION public.payment_guard_exception_consume(
  p_invoice uuid, p_amount numeric, p_currency text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); v_id uuid;
BEGIN
  IF actor IS NULL OR p_amount IS NULL OR p_amount <= 0 THEN RETURN false; END IF;
  UPDATE public.payment_guard_exceptions e
     SET status = 'used', used_at = now(), used_amount = p_amount, updated_at = now()
   WHERE e.id = (SELECT x.id FROM public.payment_guard_exceptions x
                  WHERE x.invoice_entity_id = p_invoice AND x.status = 'approved'
                    AND x.expires_at > now() AND x.max_amount >= p_amount
                    AND x.currency = p_currency
                  ORDER BY x.expires_at LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING e.id INTO v_id;
  IF v_id IS NULL THEN RETURN false; END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason)
  VALUES ('payment_guard_exception_used', 'payment_guard_exception', v_id::text, actor,
          jsonb_build_object('invoice_entity_id', p_invoice, 'amount', p_amount, 'currency', p_currency),
          'Dual-approved payment exception consumed for one invoice payment.');
  RETURN true;
END $$;

-- List: the requester sees their own; qualified approvers and System Admins see all.
CREATE OR REPLACE FUNCTION public.payment_guard_exceptions_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb := public.payment_guard_settings(); see_all boolean;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  see_all := public.app_actor_is_system_admin()
    OR public.app_actor_is_admin(cfg ->> 'exception_approver_module', 'approve'::"PermissionAction");
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', e.id, 'invoice_entity_id', e.invoice_entity_id, 'max_amount', e.max_amount,
      'currency', e.currency, 'reason', e.reason, 'requested_by', e.requested_by,
      'required_approvals', e.required_approvals,
      'approvals', (SELECT count(*)::int FROM public.payment_guard_exception_approvals a WHERE a.exception_id = e.id),
      'status', CASE WHEN e.status = 'approved' AND e.expires_at <= now() THEN 'expired' ELSE e.status END,
      'expires_at', e.expires_at, 'used_at', e.used_at, 'created_at', e.created_at)
      ORDER BY e.created_at DESC)
      FROM public.payment_guard_exceptions e
     WHERE see_all OR e.requested_by = actor), '[]'::jsonb));
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'payment_guard_settings()',
    'payment_guard_exception_request(uuid,numeric,text,text)',
    'payment_guard_exception_approve(uuid,text)',
    'payment_guard_exception_consume(uuid,numeric,text)',
    'payment_guard_exceptions_json()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('sec_video14_payment_guard_applied', 'migration', '202701011200_sec_video14_payment_guard',
        jsonb_build_object('migration', '202701011200_sec_video14_payment_guard',
          'settings_key', 'finance.payment_guard', 'block_payment_default', true,
          'payment_milestones_default', true, 'exception_required_approvals_default', 2),
        'SEC-VIDEO14-P4: server-recalculated payable, block by default, dual-approval exception (Ahmed decision 957).');
