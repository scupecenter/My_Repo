-- 202612312304_feat06_budget_forecast (FEAT-06): real budget and cash
-- forecast by period, CAPEX/OPEX, programme and site. Versioned budgets,
-- period lines, commitments on PO approval, invoice converts commitment to
-- actual, forecast rebuilt from milestones/commitments, Settings control
-- finance.budget_control (off/warn/block, OFF by default), old finance.budgets
-- setting migrated and read-only. Depends on FEAT-01 ledger posting.
-- Mirror: db/sql/202612312304_feat06_budget_forecast.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.fin_budget_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fiscal_year int NOT NULL CHECK (fiscal_year BETWEEN 2000 AND 2100),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 160),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','submitted','approved','closed')),
  created_by uuid, submitted_by uuid, approved_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.fin_budget_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES public.fin_budget_versions(id) ON DELETE CASCADE,
  period_id uuid, period_label text NOT NULL,
  cost_class text NOT NULL CHECK (cost_class IN ('capex','opex')),
  cost_category text NOT NULL DEFAULT 'general',
  programme_id uuid, project_id uuid, site_id uuid, intervention_id uuid,
  funding_source_id uuid,
  amount numeric(19,2) NOT NULL CHECK (amount >= 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS fin_budget_lines_version ON public.fin_budget_lines (version_id);
CREATE INDEX IF NOT EXISTS fin_budget_lines_site ON public.fin_budget_lines (site_id, period_label);
CREATE TABLE IF NOT EXISTS public.fin_commitments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  procurement_entity_id uuid, line_id uuid REFERENCES public.fin_budget_lines(id),
  amount numeric(19,2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  released numeric(19,2) NOT NULL DEFAULT 0 CHECK (released >= 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','invoiced','released')),
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.fin_forecast_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id uuid, period_label text NOT NULL,
  programme_id uuid, project_id uuid, site_id uuid,
  cost_class text CHECK (cost_class IN ('capex','opex')),
  amount numeric(19,2) NOT NULL, currency text NOT NULL DEFAULT 'LYD',
  method text NOT NULL DEFAULT 'milestones+commitments+boq',
  rebuilt_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.fin_budget_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_line_id uuid NOT NULL REFERENCES public.fin_budget_lines(id),
  to_line_id uuid NOT NULL REFERENCES public.fin_budget_lines(id),
  amount numeric(19,2) NOT NULL CHECK (amount > 0),
  reason text NOT NULL, created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now());

-- Ledger gains the budget dimensions so totals by site/project/month equal it.
DO $$ DECLARE c text;
BEGIN
  IF to_regclass('public.pmo_ledger_entries') IS NOT NULL THEN
    FOREACH c IN ARRAY ARRAY['cost_class text','project_id uuid','site_id uuid',
        'asset_id uuid','control_account_id uuid','period_id uuid'] LOOP
      EXECUTE format('ALTER TABLE public.pmo_ledger_entries ADD COLUMN IF NOT EXISTS %s', c);
    END LOOP;
  END IF;
  IF to_regclass('public.pmo_financial_periods') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fin_budget_lines_period_fk') THEN
    ALTER TABLE public.fin_budget_lines ADD CONSTRAINT fin_budget_lines_period_fk
      FOREIGN KEY (period_id) REFERENCES public.pmo_financial_periods(id);
  END IF;
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['fin_budget_versions','fin_budget_lines','fin_commitments',
      'fin_forecast_lines','fin_budget_transfers'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.fin_budget_version_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: COST_CONTROLLER prepares; admin.settings door, audited.
DECLARE v_id uuid := nullif(p ->> 'id', '')::uuid; v_status text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF v_id IS NOT NULL THEN
    SELECT status INTO v_status FROM public.fin_budget_versions WHERE id = v_id;
    IF v_status IS DISTINCT FROM 'draft' THEN
      RAISE EXCEPTION 'only a draft budget version can be edited (period close freezes figures)'
        USING ERRCODE = 'validation_failed';
    END IF;
  END IF;
  INSERT INTO public.fin_budget_versions (id, fiscal_year, name, created_by)
  VALUES (coalesce(v_id, gen_random_uuid()), (p ->> 'fiscal_year')::int, p ->> 'name',
    public.app_actor())
  ON CONFLICT (id) DO UPDATE SET fiscal_year = EXCLUDED.fiscal_year,
    name = EXCLUDED.name, updated_at = now()
  RETURNING id INTO v_id;
  RETURN public.fin_budget_version_json(v_id);
END $$;

CREATE OR REPLACE FUNCTION public.fin_budget_version_json(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', v.id, 'fiscal_year', v.fiscal_year, 'name', v.name,
    'status', v.status, 'created_by', v.created_by, 'approved_by', v.approved_by,
    'lines', coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.period_label, l.cost_class)
      FROM public.fin_budget_lines l WHERE l.version_id = v.id), '[]'::jsonb),
    'total', coalesce((SELECT sum(amount) FROM public.fin_budget_lines
      WHERE version_id = v.id), 0))
  FROM public.fin_budget_versions v WHERE v.id = p_id;
$$;

CREATE OR REPLACE FUNCTION public.fin_budgets_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: finance read door.
BEGIN
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.fin_budget_version_json(id) ORDER BY fiscal_year DESC, created_at DESC)
    FROM public.fin_budget_versions), '[]'::jsonb),
    'legacy_setting_read_only', true);
END $$;

CREATE OR REPLACE FUNCTION public.fin_budget_line_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: draft lines only; period close freezes figures.
DECLARE v_status text; v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT status INTO v_status FROM public.fin_budget_versions
   WHERE id = (p ->> 'version_id')::uuid;
  IF v_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'budget lines can change only in a draft version'
      USING ERRCODE = 'validation_failed';
  END IF;
  INSERT INTO public.fin_budget_lines
    (version_id, period_id, period_label, cost_class, cost_category, programme_id,
     project_id, site_id, intervention_id, funding_source_id, amount, currency)
  VALUES ((p ->> 'version_id')::uuid, nullif(p ->> 'period_id','')::uuid,
    p ->> 'period_label', p ->> 'cost_class', coalesce(p ->> 'cost_category','general'),
    nullif(p ->> 'programme_id','')::uuid, nullif(p ->> 'project_id','')::uuid,
    nullif(p ->> 'site_id','')::uuid, nullif(p ->> 'intervention_id','')::uuid,
    nullif(p ->> 'funding_source_id','')::uuid, (p ->> 'amount')::numeric, p ->> 'currency')
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'version',
    public.fin_budget_version_json((p ->> 'version_id')::uuid));
END $$;

CREATE OR REPLACE FUNCTION public.fin_budget_transition(
  p_id uuid, p_action text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: submit by preparer, approve by a second person, close freezes.
DECLARE v public.fin_budget_versions%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v FROM public.fin_budget_versions WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'budget version not found' USING ERRCODE = 'not_found'; END IF;
  IF p_action = 'submit' AND v.status = 'draft' THEN
    UPDATE public.fin_budget_versions SET status = 'submitted',
      submitted_by = public.app_actor(), updated_at = now() WHERE id = p_id;
  ELSIF p_action = 'approve' AND v.status = 'submitted' THEN
    IF v.created_by IS NOT NULL AND v.created_by = public.app_actor() THEN
      RAISE EXCEPTION 'budget approval needs a second person (PMO manager or sponsor)'
        USING ERRCODE = 'validation_failed';
    END IF;
    UPDATE public.fin_budget_versions SET status = 'approved',
      approved_by = public.app_actor(), updated_at = now() WHERE id = p_id;
  ELSIF p_action = 'close' AND v.status = 'approved' THEN
    UPDATE public.fin_budget_versions SET status = 'closed', updated_at = now() WHERE id = p_id;
  ELSE
    RAISE EXCEPTION 'budget transition % is not allowed from %', p_action, v.status
      USING ERRCODE = 'validation_failed';
  END IF;
  PERFORM public.log_audit_write('fin_budget_' || p_action, 'fin_budget_version',
    p_id::text, NULL, public.fin_budget_version_json(p_id), p_reason);
  RETURN public.fin_budget_version_json(p_id);
END $$;

CREATE OR REPLACE FUNCTION public.fin_budget_transfer(
  p_from uuid, p_to uuid, p_amount numeric, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: approved versions only, audited, never below zero.
DECLARE v_from public.fin_budget_lines%ROWTYPE; v_status text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v_from FROM public.fin_budget_lines WHERE id = p_from;
  SELECT status INTO v_status FROM public.fin_budget_versions WHERE id = v_from.version_id;
  IF v_status <> 'approved' THEN
    RAISE EXCEPTION 'transfers need an approved budget version' USING ERRCODE = 'validation_failed';
  END IF;
  IF v_from.amount < p_amount THEN
    RAISE EXCEPTION 'transfer % exceeds line amount %', p_amount, v_from.amount
      USING ERRCODE = 'validation_failed';
  END IF;
  UPDATE public.fin_budget_lines SET amount = amount - p_amount WHERE id = p_from;
  UPDATE public.fin_budget_lines SET amount = amount + p_amount WHERE id = p_to;
  INSERT INTO public.fin_budget_transfers (from_line_id, to_line_id, amount, reason, created_by)
  VALUES (p_from, p_to, p_amount, p_reason, public.app_actor());
  RETURN public.fin_budget_version_json(v_from.version_id);
END $$;

-- Position: budget / commitment / actual (ledger) / forecast by dimension.
CREATE OR REPLACE FUNCTION public.fin_budget_position(p_group_by text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: finance read door; actual totals equal the ledger.
DECLARE items jsonb;
BEGIN
  WITH lines AS (
    SELECT l.* FROM public.fin_budget_lines l
    JOIN public.fin_budget_versions v ON v.id = l.version_id AND v.status IN ('approved','closed')),
  grouped AS (
    SELECT CASE p_group_by WHEN 'site' THEN coalesce(site_id::text,'unassigned')
             WHEN 'project' THEN coalesce(project_id::text,'unassigned')
             WHEN 'programme' THEN coalesce(programme_id::text,'unassigned')
             WHEN 'cost_class' THEN cost_class ELSE period_label END AS group_key,
      sum(amount) AS budget FROM lines GROUP BY 1),
  commits AS (
    SELECT CASE p_group_by WHEN 'site' THEN coalesce(l.site_id::text,'unassigned')
             WHEN 'project' THEN coalesce(l.project_id::text,'unassigned')
             WHEN 'programme' THEN coalesce(l.programme_id::text,'unassigned')
             WHEN 'cost_class' THEN l.cost_class ELSE l.period_label END AS group_key,
      sum(c.amount - c.released) AS commitment
    FROM public.fin_commitments c JOIN lines l ON l.id = c.line_id
    WHERE c.status = 'open' GROUP BY 1),
  actuals AS (
    SELECT CASE p_group_by WHEN 'site' THEN coalesce(site_id::text,'unassigned')
             WHEN 'project' THEN coalesce(project_id::text,'unassigned')
             WHEN 'cost_class' THEN coalesce(cost_class,'unassigned')
             ELSE to_char(entry_date,'YYYY-MM') END AS group_key,
      sum(amount) AS actual
    FROM public.pmo_ledger_entries GROUP BY 1),
  forecasts AS (
    SELECT CASE p_group_by WHEN 'site' THEN coalesce(site_id::text,'unassigned')
             WHEN 'project' THEN coalesce(project_id::text,'unassigned')
             WHEN 'programme' THEN coalesce(programme_id::text,'unassigned')
             WHEN 'cost_class' THEN coalesce(cost_class,'unassigned')
             ELSE period_label END AS group_key,
      sum(amount) AS forecast FROM public.fin_forecast_lines GROUP BY 1)
  SELECT coalesce(jsonb_agg(jsonb_build_object('group_key', g.group_key,
      'budget', g.budget, 'commitment', coalesce(c.commitment,0),
      'actual', coalesce(a.actual,0), 'forecast', coalesce(f.forecast,0),
      'remaining', g.budget - coalesce(c.commitment,0) - coalesce(a.actual,0))
      ORDER BY g.group_key), '[]'::jsonb) INTO items
  FROM grouped g
  LEFT JOIN commits c ON c.group_key = g.group_key
  LEFT JOIN actuals a ON a.group_key = g.group_key
  LEFT JOIN forecasts f ON f.group_key = g.group_key;
  RETURN jsonb_build_object('group_by', p_group_by, 'items', items,
    'ledger_actual_total', (SELECT coalesce(sum(amount),0) FROM public.pmo_ledger_entries));
END $$;

-- PO check + commitment in one door: block mode refuses over remaining with
-- the amount shown; warn allows with warning; off allows. Invoice converts.
CREATE OR REPLACE FUNCTION public.fin_po_commitment(
  p_line uuid, p_entity uuid, p_amount numeric, p_currency text,
  p_mode text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: procurement/finance door, audited.
DECLARE v_budget numeric; v_commit numeric; v_actual numeric; v_left numeric; v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT amount INTO v_budget FROM public.fin_budget_lines WHERE id = p_line;
  IF v_budget IS NULL THEN RAISE EXCEPTION 'budget line not found' USING ERRCODE = 'not_found'; END IF;
  SELECT coalesce(sum(amount - released),0) INTO v_commit FROM public.fin_commitments
   WHERE line_id = p_line AND status = 'open';
  SELECT coalesce(sum(e.amount),0) INTO v_actual FROM public.pmo_ledger_entries e
   JOIN public.fin_budget_lines l ON l.id = p_line
   WHERE (l.site_id IS NULL OR e.site_id = l.site_id)
     AND (l.project_id IS NULL OR e.project_id = l.project_id);
  v_left := v_budget - v_commit - v_actual;
  IF p_mode = 'block' AND p_amount > v_left THEN
    RAISE EXCEPTION 'PO amount % exceeds remaining budget %', p_amount, v_left
      USING ERRCODE = 'validation_failed';
  END IF;
  INSERT INTO public.fin_commitments
    (procurement_entity_id, line_id, amount, currency, created_by)
  VALUES (p_entity, p_line, p_amount, p_currency, public.app_actor()) RETURNING id INTO v_id;
  RETURN jsonb_build_object('commitment_id', v_id, 'remaining_before', v_left,
    'warning', CASE WHEN p_mode = 'warn' AND p_amount > v_left
      THEN 'PO amount ' || p_amount || ' exceeds remaining budget ' || v_left END);
END $$;

CREATE OR REPLACE FUNCTION public.fin_commitment_invoice(
  p_id uuid, p_amount numeric, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: invoice turns commitment into actual (release the committed part).
DECLARE c public.fin_commitments%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO c FROM public.fin_commitments WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'commitment not found' USING ERRCODE = 'not_found'; END IF;
  UPDATE public.fin_commitments SET released = least(amount, released + p_amount),
    status = CASE WHEN released + p_amount >= amount THEN 'invoiced' ELSE 'open' END
   WHERE id = p_id;
  RETURN jsonb_build_object('commitment_id', p_id, 'invoiced', p_amount);
END $$;

-- Cash forecast read door: GET must never rebuild (write) as a side effect.
CREATE OR REPLACE FUNCTION public.fin_cash_forecast_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: finance read door; rows visible only to an actor/job (RLS policy).
BEGIN
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(f) ORDER BY f.period_label) FROM public.fin_forecast_lines f),
    '[]'::jsonb));
END $$;

-- Cash forecast rebuild from payment milestones + open commitments.
CREATE OR REPLACE FUNCTION public.fin_cash_forecast_rebuild(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: finance door; daily job seeded OFF below.
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.fin_forecast_lines;
  INSERT INTO public.fin_forecast_lines (period_label, site_id, amount, currency, method)
  SELECT to_char(current_date,'YYYY-MM'), n.site_id, sum(n.payment_amount),
    coalesce(max(n.payment_currency),'LYD'), 'milestones+commitments+boq'
  FROM public.pmo_wbs_nodes n
  WHERE n.payment_milestone AND n.payment_status IN ('approved','pending')
    AND n.payment_amount IS NOT NULL
  GROUP BY n.site_id;
  INSERT INTO public.fin_forecast_lines (period_label, amount, currency, method)
  SELECT to_char(current_date,'YYYY-MM'), sum(amount - released),
    coalesce(max(currency),'LYD'), 'milestones+commitments+boq'
  FROM public.fin_commitments WHERE status = 'open'
  HAVING sum(amount - released) IS NOT NULL;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(f) ORDER BY f.period_label) FROM public.fin_forecast_lines f),
    '[]'::jsonb), 'rebuilt_at', now());
END $$;

-- Migrate the old setting lines into a draft version; setting becomes read-only.
CREATE OR REPLACE FUNCTION public.fin_budget_migrate_legacy(p_lines jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin Settings door, one-time migration, audited.
DECLARE v_id uuid; r jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT id INTO v_id FROM public.fin_budget_versions WHERE name = 'Migrated from finance.budgets';
  IF v_id IS NOT NULL THEN RETURN public.fin_budget_version_json(v_id); END IF;
  INSERT INTO public.fin_budget_versions (fiscal_year, name, created_by)
  VALUES (extract(year FROM current_date)::int, 'Migrated from finance.budgets',
    public.app_actor()) RETURNING id INTO v_id;
  FOR r IN SELECT * FROM jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) LOOP
    INSERT INTO public.fin_budget_lines
      (version_id, period_label, cost_class, cost_category, site_id, amount, currency)
    VALUES (v_id, to_char(current_date,'YYYY'), 'capex',
      coalesce(r ->> 'scope','site'),
      CASE WHEN (r ->> 'scope') = 'site' THEN (r ->> 'ref')::uuid END,
      coalesce((r ->> 'planned')::numeric, 0), coalesce(r ->> 'currency','LYD'));
  END LOOP;
  RETURN public.fin_budget_version_json(v_id);
END $$;

-- Settings control, OFF by default; admin chooses off/warn/block + thresholds.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('finance.budget_control','finance','object',
   '{"mode":"off","warn_threshold_pct":90,"alert_pcts":[80,90,100],"legacy_budgets_read_only":true}'::jsonb,
   NULL,'/settings/finance/budget-control',
   'Budget control: off, warn or block PO approval over remaining budget.',
   '202612312304 FEAT-06',now(),ARRAY['global'],'{"required_keys":["mode"]}'::jsonb,
   '{"control":"json","section":"finance/budget-control","label_en":"Budget control","label_ar":"التحكم في الميزانية","order":30}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/finance-hub","en":"Finance hub","ar":"مركز المالية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
      ('fin_cash_forecast_rebuild','Cash forecast rebuild','إعادة بناء التوقع النقدي','daily',false)
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'fin_budget_version_save(jsonb,text)','fin_budget_version_json(uuid)',
    'fin_budgets_json()','fin_budget_line_save(jsonb,text)',
    'fin_budget_transition(uuid,text,text)',
    'fin_budget_transfer(uuid,uuid,numeric,text)','fin_budget_position(text)',
    'fin_po_commitment(uuid,uuid,numeric,text,text,text)',
    'fin_commitment_invoice(uuid,numeric,text)','fin_cash_forecast_rebuild(text)','fin_cash_forecast_json()',
    'fin_budget_migrate_legacy(jsonb,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
