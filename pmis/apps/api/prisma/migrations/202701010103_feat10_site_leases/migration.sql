-- 202701010103_feat10_site_leases (FEAT-10/DOM-30): leases and tower sharing as money.
-- Owner decision 2026-12-31 cancels the PR #975 "rent payments not
-- included" decision: site_leases is the one legal lease record of truth,
-- rent schedule lines are generated from its terms, due lines draft rent
-- invoices, renewal tasks open lead_days before the end, rent feeds site
-- cost and O&M KPIs. Mirror: db/sql/202701010103_feat10_site_leases.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.site_leases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
  contract_no text, owner_name text NOT NULL, owner_party_id uuid,
  owner_contact text, owner_bank_name text, owner_bank_account text, owner_iban text,
  start_date date NOT NULL, end_date date NOT NULL,
  lease_termination_notice_date date,
  rent_amount numeric(19,2) NOT NULL CHECK (rent_amount > 0),
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  payment_frequency text NOT NULL DEFAULT 'quarterly'
    CHECK (payment_frequency IN ('monthly','quarterly','semiannual','annual')),
  escalation_type text NOT NULL DEFAULT 'fixed_pct'
    CHECK (escalation_type IN ('fixed_pct','cpi','none')),
  escalation_pct numeric(7,3) NOT NULL DEFAULT 0 CHECK (escalation_pct >= 0),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','active','renewed','terminated','expired')),
  approved_by uuid, approved_at timestamptz,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date > start_date));
CREATE INDEX IF NOT EXISTS site_leases_site ON public.site_leases (site_id, status);
CREATE INDEX IF NOT EXISTS site_leases_expiry ON public.site_leases (end_date, status);
CREATE TABLE IF NOT EXISTS public.lease_schedule_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES public.site_leases(id) ON DELETE CASCADE,
  seq_no int NOT NULL CHECK (seq_no >= 1),
  due_date date NOT NULL, period_start date NOT NULL, period_end date NOT NULL,
  amount numeric(19,2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  escalation_basis text NOT NULL DEFAULT 'fixed_pct',
  status text NOT NULL DEFAULT 'due'
    CHECK (status IN ('due','invoiced','paid','overdue','cancelled')),
  invoice_id uuid, invoice_draft jsonb, paid_amount numeric(19,2),
  paid_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lease_id, seq_no));
CREATE INDEX IF NOT EXISTS lease_schedule_due ON public.lease_schedule_lines (due_date, status);
CREATE TABLE IF NOT EXISTS public.site_sharing_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
  party_id uuid, party_name text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('in','out')),
  slots int CHECK (slots IS NULL OR slots >= 0), load_limit_kg numeric(12,2),
  power_included boolean NOT NULL DEFAULT false,
  fee_amount numeric(19,2) NOT NULL CHECK (fee_amount > 0),
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  payment_frequency text NOT NULL DEFAULT 'annual'
    CHECK (payment_frequency IN ('monthly','quarterly','semiannual','annual')),
  start_date date NOT NULL, end_date date NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','terminated','expired')),
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), CHECK (end_date > start_date));
CREATE TABLE IF NOT EXISTS public.sharing_recharges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL REFERENCES public.site_sharing_agreements(id) ON DELETE CASCADE,
  due_date date NOT NULL, amount numeric(19,2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'due' CHECK (status IN ('due','invoiced','paid','overdue','cancelled')),
  invoice_draft jsonb, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agreement_id, due_date));
CREATE TABLE IF NOT EXISTS public.lease_renewal_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lease_id uuid NOT NULL REFERENCES public.site_leases(id) ON DELETE CASCADE,
  due_date date NOT NULL, kind text NOT NULL DEFAULT 'renewal'
    CHECK (kind IN ('renewal','termination_notice','expiry_alert')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (lease_id, kind));

ALTER TABLE public.site_leases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_leases FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'site_leases' AND policyname = 'site_leases_definer') THEN
    CREATE POLICY site_leases_definer ON public.site_leases TO sham_definer
      USING (public.app_actor() IS NOT NULL OR nullif(public.app_ctx_get('job_name'), '') IS NOT NULL)
      WITH CHECK (public.app_actor() IS NOT NULL OR nullif(public.app_ctx_get('job_name'), '') IS NOT NULL);
  END IF;
END $$;
REVOKE ALL ON public.site_leases FROM PUBLIC;

ALTER TABLE public.lease_schedule_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lease_schedule_lines FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'lease_schedule_lines' AND policyname = 'lease_schedule_lines_definer') THEN
    CREATE POLICY lease_schedule_lines_definer ON public.lease_schedule_lines TO sham_definer
      USING (public.app_actor() IS NOT NULL OR nullif(public.app_ctx_get('job_name'), '') IS NOT NULL)
      WITH CHECK (public.app_actor() IS NOT NULL OR nullif(public.app_ctx_get('job_name'), '') IS NOT NULL);
  END IF;
END $$;
REVOKE ALL ON public.lease_schedule_lines FROM PUBLIC;

ALTER TABLE public.site_sharing_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_sharing_agreements FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'site_sharing_agreements' AND policyname = 'site_sharing_agreements_definer') THEN
    CREATE POLICY site_sharing_agreements_definer ON public.site_sharing_agreements TO sham_definer
      USING (public.app_actor() IS NOT NULL OR nullif(public.app_ctx_get('job_name'), '') IS NOT NULL)
      WITH CHECK (public.app_actor() IS NOT NULL OR nullif(public.app_ctx_get('job_name'), '') IS NOT NULL);
  END IF;
END $$;
REVOKE ALL ON public.site_sharing_agreements FROM PUBLIC;

ALTER TABLE public.sharing_recharges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sharing_recharges FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'sharing_recharges' AND policyname = 'sharing_recharges_definer') THEN
    CREATE POLICY sharing_recharges_definer ON public.sharing_recharges TO sham_definer
      USING (public.app_actor() IS NOT NULL OR nullif(public.app_ctx_get('job_name'), '') IS NOT NULL)
      WITH CHECK (public.app_actor() IS NOT NULL OR nullif(public.app_ctx_get('job_name'), '') IS NOT NULL);
  END IF;
END $$;
REVOKE ALL ON public.sharing_recharges FROM PUBLIC;

ALTER TABLE public.lease_renewal_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lease_renewal_tasks FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'lease_renewal_tasks' AND policyname = 'lease_renewal_tasks_definer') THEN
    CREATE POLICY lease_renewal_tasks_definer ON public.lease_renewal_tasks TO sham_definer
      USING (public.app_actor() IS NOT NULL OR nullif(public.app_ctx_get('job_name'), '') IS NOT NULL)
      WITH CHECK (public.app_actor() IS NOT NULL OR nullif(public.app_ctx_get('job_name'), '') IS NOT NULL);
  END IF;
END $$;
REVOKE ALL ON public.lease_renewal_tasks FROM PUBLIC;


INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('property.leases', '{"enabled": true, "rent_payments_included": true, "lead_days": 180, "notice_lead_days": 30, "escalation_types": ["fixed_pct", "cpi", "none"], "payment_frequencies": ["monthly", "quarterly", "semiannual", "annual"], "invoice_tolerance_pct": 1, "auto_draft_invoices": true, "auto_renewal_task": true, "expiry_radar_enabled": true, "default_currency": "LYD", "sharing_enabled": true, "require_bank_details": true, "grace_days": 0}'::jsonb, 'Site leases and tower sharing: rent payments included (PR 975 decision cancelled), renewal lead days, escalation types, invoice tolerance, expiry radar and sharing switch.', now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('property.leases','property','object','{"enabled": true, "rent_payments_included": true, "lead_days": 180, "notice_lead_days": 30, "escalation_types": ["fixed_pct", "cpi", "none"], "payment_frequencies": ["monthly", "quarterly", "semiannual", "annual"], "invoice_tolerance_pct": 1, "auto_draft_invoices": true, "auto_renewal_task": true, "expiry_radar_enabled": true, "default_currency": "LYD", "sharing_enabled": true, "require_bank_details": true, "grace_days": 0}'::jsonb,'admin_save_setting','/settings/property/leases',
   'Site leases and tower sharing: rent payments included (PR 975 decision cancelled), renewal lead days, escalation types, invoice tolerance, expiry radar and sharing switch.','202701010103 FEAT-10/DOM-30',now(),ARRAY['global'],
   '{"required_keys":["enabled", "rent_payments_included", "lead_days", "escalation_types", "payment_frequencies", "invoice_tolerance_pct"]}'::jsonb,
   '{"control":"json","section":"/settings/property/leases","label_en":"Site leases","label_ar":"إيجارات المواقع","order":40}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/finance-hub","en":"Finance hub","ar":"مركز المالية"},{"surface":"api","route":"/finance-hub","en":"Finance hub","ar":"مركز المالية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.setting_property_leases() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'property.leases'), '{"enabled": true, "rent_payments_included": true, "lead_days": 180, "notice_lead_days": 30, "escalation_types": ["fixed_pct", "cpi", "none"], "payment_frequencies": ["monthly", "quarterly", "semiannual", "annual"], "invoice_tolerance_pct": 1, "auto_draft_invoices": true, "auto_renewal_task": true, "expiry_radar_enabled": true, "default_currency": "LYD", "sharing_enabled": true, "require_bank_details": true, "grace_days": 0}'::jsonb)
$$;


CREATE OR REPLACE FUNCTION public.lease_periods_per_year(p_freq text) RETURNS int
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE p_freq WHEN 'monthly' THEN 12
  WHEN 'quarterly' THEN 4 WHEN 'semiannual' THEN 2 ELSE 1 END $$;

CREATE OR REPLACE FUNCTION public.lease_generate_schedule(p_lease uuid) RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: actor/job; regenerates unpaid lines from the lease terms.
DECLARE v record; v_n int := 0; v_seq int := 0; v_due date; v_amt numeric; v_years int;
BEGIN
  IF public.app_actor() IS NULL AND nullif(public.app_ctx_get('job_name'), '') IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a registered job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO v FROM public.site_leases WHERE id = p_lease FOR UPDATE;
  IF v IS NULL THEN RAISE EXCEPTION 'lease not found' USING ERRCODE = 'validation_failed'; END IF;
  DELETE FROM public.lease_schedule_lines
   WHERE lease_id = p_lease AND status IN ('due','overdue');
  SELECT coalesce(max(seq_no),0) INTO v_seq FROM public.lease_schedule_lines WHERE lease_id = p_lease;
  v_due := v.start_date;
  WHILE v_due < v.end_date LOOP
    v_seq := v_seq + 1;
    v_years := floor(extract(epoch FROM (v_due - v.start_date)) / (365.25 * 86400))::int;
    v_amt := round(v.rent_amount / public.lease_periods_per_year(v.payment_frequency)
      * power(1 + CASE WHEN v.escalation_type = 'none' THEN 0
                       ELSE v.escalation_pct END / 100.0, v_years), 2);
    INSERT INTO public.lease_schedule_lines
      (lease_id, seq_no, due_date, period_start, period_end, amount, currency, escalation_basis)
    VALUES (p_lease, v_seq, v_due, v_due,
      least(v.end_date, (v_due + CASE v.payment_frequency
        WHEN 'monthly' THEN interval '1 month' WHEN 'quarterly' THEN interval '3 months'
        WHEN 'semiannual' THEN interval '6 months' ELSE interval '1 year' END)::date - 1),
      v_amt, v.currency, v.escalation_type)
    ON CONFLICT (lease_id, seq_no) DO NOTHING;
    v_n := v_n + 1;
    v_due := (v_due + CASE v.payment_frequency
      WHEN 'monthly' THEN interval '1 month' WHEN 'quarterly' THEN interval '3 months'
      WHEN 'semiannual' THEN interval '6 months' ELSE interval '1 year' END)::date;
  END LOOP;
  RETURN v_n;
END $$;

CREATE OR REPLACE FUNCTION public.site_lease_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: actor + reason; Settings frequencies/escalations/bank rule.
DECLARE v_cfg jsonb := public.setting_property_leases(); v_id uuid := nullif(p ->> 'id','')::uuid;
BEGIN
  IF public.app_actor() IS NULL AND nullif(public.app_ctx_get('job_name'), '') IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a registered job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((v_cfg ->> 'enabled')::boolean, true)
     OR NOT coalesce((v_cfg ->> 'rent_payments_included')::boolean, true) THEN
    RAISE EXCEPTION 'site leases are disabled in Settings (property.leases)'
      USING ERRCODE = 'validation_failed';
  END IF;
  IF NOT (v_cfg -> 'payment_frequencies' @> to_jsonb(coalesce(nullif(p ->> 'payment_frequency',''),'quarterly')))
     OR NOT (v_cfg -> 'escalation_types' @> to_jsonb(coalesce(nullif(p ->> 'escalation_type',''),'fixed_pct'))) THEN
    RAISE EXCEPTION 'frequency or escalation type is not enabled in Settings'
      USING ERRCODE = 'validation_failed';
  END IF;
  IF coalesce((v_cfg ->> 'require_bank_details')::boolean, true)
     AND nullif(p ->> 'owner_bank_account','') IS NULL
     AND nullif(p ->> 'owner_iban','') IS NULL THEN
    RAISE EXCEPTION 'owner bank account or IBAN is required by Settings'
      USING ERRCODE = 'validation_failed';
  END IF;
  INSERT INTO public.site_leases (id, site_id, contract_no, owner_name, owner_party_id,
      owner_contact, owner_bank_name, owner_bank_account, owner_iban, start_date, end_date,
      lease_termination_notice_date, rent_amount, currency, payment_frequency,
      escalation_type, escalation_pct, status, created_by)
  VALUES (coalesce(v_id, gen_random_uuid()), (p ->> 'site_id')::uuid,
    nullif(p ->> 'contract_no',''), p ->> 'owner_name', nullif(p ->> 'owner_party_id','')::uuid,
    nullif(p ->> 'owner_contact',''), nullif(p ->> 'owner_bank_name',''),
    nullif(p ->> 'owner_bank_account',''), nullif(p ->> 'owner_iban',''),
    (p ->> 'start_date')::date, (p ->> 'end_date')::date,
    nullif(p ->> 'lease_termination_notice_date','')::date,
    (p ->> 'rent_amount')::numeric,
    coalesce(nullif(p ->> 'currency',''), v_cfg ->> 'default_currency', 'LYD'),
    coalesce(nullif(p ->> 'payment_frequency',''),'quarterly'),
    coalesce(nullif(p ->> 'escalation_type',''),'fixed_pct'),
    coalesce((p ->> 'escalation_pct')::numeric,0), 'draft', public.app_actor())
  ON CONFLICT (id) DO UPDATE SET contract_no = EXCLUDED.contract_no,
    owner_name = EXCLUDED.owner_name, owner_contact = EXCLUDED.owner_contact,
    owner_bank_name = EXCLUDED.owner_bank_name,
    owner_bank_account = EXCLUDED.owner_bank_account, owner_iban = EXCLUDED.owner_iban,
    start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date,
    lease_termination_notice_date = EXCLUDED.lease_termination_notice_date,
    rent_amount = EXCLUDED.rent_amount, currency = EXCLUDED.currency,
    payment_frequency = EXCLUDED.payment_frequency,
    escalation_type = EXCLUDED.escalation_type, escalation_pct = EXCLUDED.escalation_pct,
    updated_at = now()
  RETURNING id INTO v_id;
  RETURN public.site_lease_json(v_id);
END $$;

CREATE OR REPLACE FUNCTION public.site_lease_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND nullif(public.app_ctx_get('job_name'), '') IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a registered job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT to_jsonb(l) || jsonb_build_object('schedule', coalesce((
      SELECT jsonb_agg(to_jsonb(s) ORDER BY s.seq_no) FROM public.lease_schedule_lines s
      WHERE s.lease_id = l.id), '[]'::jsonb))
    FROM public.site_leases l WHERE l.id = p_id);
END $$;

CREATE OR REPLACE FUNCTION public.site_lease_approve(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: second person approves; approval generates the schedule.
DECLARE v_status text; v_creator uuid;
BEGIN
  IF public.app_actor() IS NULL AND nullif(public.app_ctx_get('job_name'), '') IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a registered job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT status, created_by INTO v_status, v_creator
    FROM public.site_leases WHERE id = p_id FOR UPDATE;
  IF v_status IS NULL THEN RAISE EXCEPTION 'lease not found' USING ERRCODE = 'validation_failed'; END IF;
  IF v_status <> 'draft' THEN
    RAISE EXCEPTION 'only a draft lease can be approved' USING ERRCODE = 'validation_failed';
  END IF;
  IF v_creator IS NOT NULL AND v_creator = public.app_actor() THEN
    RAISE EXCEPTION 'the lease must be approved by a second person' USING ERRCODE = 'validation_failed';
  END IF;
  UPDATE public.site_leases SET status = 'active', approved_by = public.app_actor(),
    approved_at = now(), updated_at = now() WHERE id = p_id;
  PERFORM public.lease_generate_schedule(p_id);
  RETURN public.site_lease_json(p_id);
END $$;

CREATE OR REPLACE FUNCTION public.site_lease_transition(p_id uuid, p_action text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_end date;
BEGIN
  IF public.app_actor() IS NULL AND nullif(public.app_ctx_get('job_name'), '') IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a registered job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_action = 'terminate' THEN
    UPDATE public.site_leases SET status = 'terminated', updated_at = now()
     WHERE id = p_id AND status = 'active' RETURNING end_date INTO v_end;
    IF v_end IS NULL THEN
      RAISE EXCEPTION 'only an active lease can be terminated' USING ERRCODE = 'validation_failed';
    END IF;
    UPDATE public.lease_schedule_lines SET status = 'cancelled'
     WHERE lease_id = p_id AND status IN ('due','overdue') AND due_date > current_date;
  ELSIF p_action = 'renew' THEN
    UPDATE public.site_leases SET status = 'renewed', updated_at = now()
     WHERE id = p_id AND status IN ('active','expired') RETURNING end_date INTO v_end;
    IF v_end IS NULL THEN
      RAISE EXCEPTION 'only an active or expired lease can be renewed' USING ERRCODE = 'validation_failed';
    END IF;
    UPDATE public.lease_renewal_tasks SET status = 'done' WHERE lease_id = p_id;
  ELSE
    RAISE EXCEPTION 'unknown lease action %', p_action USING ERRCODE = 'validation_failed';
  END IF;
  RETURN public.site_lease_json(p_id);
END $$;

CREATE OR REPLACE FUNCTION public.lease_line_pay(p_line uuid, p_amount numeric, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: actor + reason; payment updates the rent position/budget.
BEGIN
  IF public.app_actor() IS NULL AND nullif(public.app_ctx_get('job_name'), '') IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a registered job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  UPDATE public.lease_schedule_lines SET status = 'paid', paid_amount = p_amount,
    paid_at = now() WHERE id = p_line AND status IN ('due','invoiced','overdue');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'schedule line is not payable' USING ERRCODE = 'validation_failed';
  END IF;
  RETURN (SELECT to_jsonb(s) FROM public.lease_schedule_lines s WHERE s.id = p_line);
END $$;

CREATE OR REPLACE FUNCTION public.lease_owner_invoice_check(
  p_line uuid, p_invoice_amount numeric) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_cfg jsonb := public.setting_property_leases(); v_amt numeric; v_tol numeric;
BEGIN
  IF public.app_actor() IS NULL AND nullif(public.app_ctx_get('job_name'), '') IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a registered job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT amount INTO v_amt FROM public.lease_schedule_lines WHERE id = p_line;
  IF v_amt IS NULL THEN RAISE EXCEPTION 'schedule line not found' USING ERRCODE = 'validation_failed'; END IF;
  v_tol := v_amt * coalesce((v_cfg ->> 'invoice_tolerance_pct')::numeric, 1) / 100.0;
  RETURN jsonb_build_object('agreed_amount', v_amt, 'invoice_amount', p_invoice_amount,
    'difference', p_invoice_amount - v_amt, 'tolerance', v_tol,
    'within_tolerance', abs(p_invoice_amount - v_amt) <= v_tol);
END $$;

CREATE OR REPLACE FUNCTION public.lease_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: registered job or actor. Due lines draft rent invoices,
  -- renewal/notice tasks open inside Settings lead days, expired leases
  -- on sites raise expiry alerts (expiry radar).
DECLARE v_cfg jsonb := public.setting_property_leases();
  v_invoices int := 0; v_tasks int := 0; v_alerts int := 0;
BEGIN
  IF public.app_actor() IS NULL AND nullif(public.app_ctx_get('job_name'), '') IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a registered job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((v_cfg ->> 'auto_draft_invoices')::boolean, true) THEN
    UPDATE public.lease_schedule_lines s SET status = 'invoiced',
      invoice_draft = jsonb_build_object('kind','rent','lease_id',s.lease_id,
        'site_id',l.site_id,'amount',s.amount,'currency',s.currency,
        'due_date',s.due_date,'owner_name',l.owner_name,'state','Draft')
      FROM public.site_leases l
     WHERE l.id = s.lease_id AND l.status = 'active' AND s.status = 'due'
       AND s.due_date <= current_date + coalesce((v_cfg ->> 'notice_lead_days')::int, 30);
    GET DIAGNOSTICS v_invoices = ROW_COUNT;
  END IF;
  UPDATE public.lease_schedule_lines SET status = 'overdue'
   WHERE status IN ('due','invoiced')
     AND due_date < current_date - coalesce((v_cfg ->> 'grace_days')::int, 0);
  IF coalesce((v_cfg ->> 'auto_renewal_task')::boolean, true) THEN
    INSERT INTO public.lease_renewal_tasks (lease_id, due_date, kind)
    SELECT id, end_date - coalesce((v_cfg ->> 'lead_days')::int, 180), 'renewal'
      FROM public.site_leases
     WHERE status = 'active'
       AND end_date - coalesce((v_cfg ->> 'lead_days')::int, 180) <= current_date
    ON CONFLICT (lease_id, kind) DO NOTHING;
    GET DIAGNOSTICS v_tasks = ROW_COUNT;
    INSERT INTO public.lease_renewal_tasks (lease_id, due_date, kind)
    SELECT id, lease_termination_notice_date, 'termination_notice'
      FROM public.site_leases
     WHERE status = 'active' AND lease_termination_notice_date IS NOT NULL
       AND lease_termination_notice_date <= current_date
         + coalesce((v_cfg ->> 'notice_lead_days')::int, 30)
    ON CONFLICT (lease_id, kind) DO NOTHING;
  END IF;
  IF coalesce((v_cfg ->> 'expiry_radar_enabled')::boolean, true) THEN
    INSERT INTO public.lease_renewal_tasks (lease_id, due_date, kind)
    SELECT id, end_date, 'expiry_alert' FROM public.site_leases
     WHERE status = 'active' AND end_date < current_date
    ON CONFLICT (lease_id, kind) DO NOTHING;
    GET DIAGNOSTICS v_alerts = ROW_COUNT;
    UPDATE public.site_leases SET status = 'expired', updated_at = now()
     WHERE status = 'active' AND end_date < current_date;
  END IF;
  RETURN jsonb_build_object('draft_invoices', v_invoices,
    'renewal_tasks', v_tasks, 'expiry_alerts', v_alerts);
END $$;

CREATE OR REPLACE FUNCTION public.sharing_agreement_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_cfg jsonb := public.setting_property_leases(); v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND nullif(public.app_ctx_get('job_name'), '') IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a registered job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((v_cfg ->> 'sharing_enabled')::boolean, true) THEN
    RAISE EXCEPTION 'tower sharing is disabled in Settings (property.leases)'
      USING ERRCODE = 'validation_failed';
  END IF;
  INSERT INTO public.site_sharing_agreements (site_id, party_id, party_name, direction,
      slots, load_limit_kg, power_included, fee_amount, currency, payment_frequency,
      start_date, end_date, created_by)
  VALUES ((p ->> 'site_id')::uuid, nullif(p ->> 'party_id','')::uuid, p ->> 'party_name',
    p ->> 'direction', nullif(p ->> 'slots','')::int, nullif(p ->> 'load_limit_kg','')::numeric,
    coalesce((p ->> 'power_included')::boolean, false), (p ->> 'fee_amount')::numeric,
    coalesce(nullif(p ->> 'currency',''), v_cfg ->> 'default_currency', 'LYD'),
    coalesce(nullif(p ->> 'payment_frequency',''),'annual'),
    (p ->> 'start_date')::date, (p ->> 'end_date')::date, public.app_actor())
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(a) FROM public.site_sharing_agreements a WHERE a.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.leases_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: authenticated actor; rent in site cost and O&M KPIs.
BEGIN
  IF public.app_actor() IS NULL AND nullif(public.app_ctx_get('job_name'), '') IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a registered job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('settings', public.setting_property_leases(),
    'leases', coalesce((SELECT jsonb_agg(public.site_lease_json(l.id) ORDER BY l.end_date)
      FROM public.site_leases l WHERE l.status <> 'terminated'), '[]'::jsonb),
    'sharing', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.end_date)
      FROM public.site_sharing_agreements a WHERE a.status = 'active'), '[]'::jsonb),
    'renewal_tasks', coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.due_date)
      FROM public.lease_renewal_tasks t WHERE t.status = 'open'), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'annual_rent_total', (SELECT coalesce(sum(rent_amount),0) FROM public.site_leases
        WHERE status = 'active'),
      'rent_due_90d', (SELECT coalesce(sum(amount),0) FROM public.lease_schedule_lines
        WHERE status IN ('due','invoiced','overdue')
          AND due_date <= current_date + 90),
      'sharing_income_annual', (SELECT coalesce(sum(fee_amount),0)
        FROM public.site_sharing_agreements WHERE status = 'active' AND direction = 'in'),
      'leases_expired_in_use', (SELECT count(*) FROM public.site_leases
        WHERE status = 'expired')));
END $$;

DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
      ('lease_tick','Lease due notices, draft rent invoices, renewal tasks','إشعارات استحقاق الإيجار ومسودات الفواتير ومهام التجديد','daily',false)
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['setting_property_leases()','lease_periods_per_year(text)','lease_generate_schedule(uuid)','site_lease_save(jsonb,text)','site_lease_json(uuid)','site_lease_approve(uuid,text)','site_lease_transition(uuid,text,text)','lease_line_pay(uuid,numeric,text)','lease_owner_invoice_check(uuid,numeric)','lease_tick()','sharing_agreement_save(jsonb,text)','leases_json()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

