-- 9673_pmo_scheduled_ticks: PMO bundle J-2, item 2d (the scheduled ticks + the settlement link).
-- Mirror: db/sql/9673_pmo_scheduled_ticks.sql (kept byte-identical to prisma/migrations/9673_pmo_scheduled_ticks/migration.sql).
--
-- WHAT THIS ADDS. The six ticks, all OFF until a System Admin switches them on (pmo_ticks.enabled,
-- seeded false; the daily job calls pmo_tick_run_all(), the job itself is dormant until the isolated
-- test environment activates it — see the bundle spec):
--   risk_snapshot      — a daily risk-exposure snapshot per site and per portfolio;
--   contract_expiry    — expiry + renewal notice, and auto-termination only when the setting says so;
--   allocation_expiry  — committed allocations that ended, or end within seven days;
--   finance_overrun    — the scheduled reconciliation (ledger entries matched to invoices) and the
--                        overrun rule, which reports itself unchecked until the budget source lands;
--   benefit_review_due — benefit reviews whose next review date has come;
--   gate_due           — gate due dates, late and at-risk, from the due dates item 2d also adds;
--   portfolio_review   — the whole-portfolio scheduled review cycle (not only benefit reviews):
--                        one review per portfolio per cadence period (estate-wide while J-1 is
--                        unmerged), scoped over benefits/gates/finance/demands, notified to the
--                        admins and board, escalated when overdue, and closed only by a recorded
--                        decision (pmo_portfolio_review_decide, audited + decision register).
-- THE SETTLEMENT LINK (finding G-S3). pmo_alloc_commit() in #3868 writes only the allocation status —
-- nothing downstream ever saw a commitment. Here a trigger on pmo_allocations creates exactly one
-- pending pmo_settlements row the moment an allocation commits, and voids it when the allocation is
-- released or cancelled; pmo_settlement_settle() closes it with an amount. The settlement is the
-- record the ledger matching (pmo_ledger_matches, #3872's table, adopted here) reconciles against.
-- TABLES ADOPTED VERBATIM from their owning PRs, with this bundle's uniform RLS in place of each
-- PR's own grant shape (see the rebase notes in the bundle spec):
--   pmo_allocations            — #3868 migration 9612 (table only; NOT its a_wf_backstop trigger,
--                                 NOT its rls_select policy — the uniform block below replaces both);
--   pmo_contracts              — #3867 migration 9612, including the pmo_contract_state enum;
--   pmo_risk_exposure_snapshots — #3869 migration 9794 (portfolio_id carries no FK — the #3869
--                                 precedent, the portfolio table is J-1's and still unmerged);
--   pmo_ledger_entries, pmo_ledger_matches — #3872 migration 9613.
-- OPEN SEAMS, recorded not hidden. The risk tick calls #3869's pmo_risk_exposure_now() when it
-- exists and journals 'risk_source_not_merged' when it does not. The benefit tick calls the seam
-- pmo_benefit_reviews_due(date) — #3864 owns the benefit register and provides the seam at rebase —
-- and journals 'benefit_source_not_merged' until then. The overrun rule runs the reconciliation and
-- reports overrun unchecked until a budget source exists (J-4 finance work). None of the three
-- blocks the other ticks, and none of them fails the daily job.
-- DEPENDENCIES. #3868, #3867, #3869, #3872 (rebase onto these tables, IF NOT EXISTS), #3864
-- (benefit seam), J-1 (pmo_portfolios for portfolio-scope snapshots), 9670/9671 (demand/gate rows
-- the ticks read), 9677 (pmo.path parameters: notice days, auto-termination — read through the
-- guarded pmo_path_setting() call so this migration also applies on its own).
-- RESET. pmo_ticks is configuration (KEEP); the snapshots, tick runs and reconciliation runs are
-- journals (LOG); allocations, contracts, settlements and gate due dates are site data (DELETE);
-- ledger entries and matches are financial records (DELETE).

SELECT set_config('app.region_ids', '*', true);


DO $$ BEGIN
  IF to_regtype('pmo_contract_state') IS NULL THEN
    CREATE TYPE pmo_contract_state AS ENUM ('draft', 'awarded', 'active', 'suspended', 'expired', 'renewal_pending', 'closed', 'terminated');
  END IF;
END $$;


DO $g$ BEGIN
  IF to_regclass('public.pmo_risk_exposure_snapshots') IS NOT NULL THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS pmo_risk_exposure_snapshots_day ON public.pmo_risk_exposure_snapshots (snapshot_date, scope, COALESCE(site_id, ''00000000-0000-0000-0000-000000000000''::uuid), COALESCE(portfolio_id, ''00000000-0000-0000-0000-000000000000''::uuid))';
  END IF;
  IF to_regclass('public.pmo_ledger_entries') IS NOT NULL THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS pmo_ledger_entries_source_ref ON public.pmo_ledger_entries (source, entry_ref)';
  END IF;
  IF to_regclass('public.pmo_ledger_matches') IS NOT NULL THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS pmo_ledger_matches_entry_invoice ON public.pmo_ledger_matches (entry_id, invoice_entity_id)';
  END IF;
END $g$;

-- The six ticks: the registry. Every tick is OFF when seeded; a System Admin switches it on.
CREATE TABLE IF NOT EXISTS public.pmo_ticks (
  code text PRIMARY KEY CHECK (code ~ '^[a-z_]{3,30}$'),
  name_en text NOT NULL,
  name_ar text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  schedule text NOT NULL DEFAULT 'daily',
  last_run_at timestamptz,
  last_result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- The ONE scheduler registry (job_registry) registers the pmo_ticks loop once, here, OFF
-- (is_active=false): a missing registry row means ON in job_enabled(), so without this row the
-- loop would run before an admin switches it on, and the canonical code list in job-gate.ts
-- would have no seed. ON CONFLICT DO NOTHING keeps a later carrier's row (the engine carrier
-- planned the same registration) from duplicating it. Every tick below is also OFF when
-- seeded, so nothing runs before an admin switches both on.
INSERT INTO job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('pmo_ticks', 'PMO scheduled ticks', 'تكتات مكتب إدارة المشاريع المجدولة', 'daily', false)
ON CONFLICT (code) DO NOTHING;
INSERT INTO public.pmo_ticks (code, name_en, name_ar) VALUES
  ('risk_snapshot', 'Risk snapshot', 'لقطة المخاطر'),
  ('contract_expiry', 'Contract expiry', 'انتهاء العقود'),
  ('allocation_expiry', 'Allocation expiry', 'انتهاء التخصيصات'),
  ('finance_overrun', 'Financial overrun', 'تجاوز مالي'),
  ('benefit_review_due', 'Benefit review due', 'مراجعة المنافع المستحقة'),
  ('gate_due', 'Gate due', 'استحقاق البوابات'),
  ('portfolio_review', 'Portfolio review cycle', 'دورة مراجعة المحفظة')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.pmo_tick_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tick_code text NOT NULL REFERENCES public.pmo_ticks(code),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done', 'skipped', 'error')),
  result jsonb,
  error text,
  run_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_tick_runs_tick_idx ON public.pmo_tick_runs (tick_code, started_at DESC);

-- One pending settlement per committed allocation (the G-S3 link). A settlement is created by the
-- trigger below, never by hand; it is settled by pmo_settlement_settle() and voided when the
-- allocation is released or cancelled.
CREATE TABLE IF NOT EXISTS public.pmo_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  allocation_id uuid NOT NULL UNIQUE,
  site_id uuid NOT NULL REFERENCES public.sites(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'settled', 'voided')),
  amount numeric(19,2) CHECK (amount IS NULL OR amount > 0),
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  settled_at timestamptz,
  settled_by uuid REFERENCES public.users(id),
  void_reason text CHECK (void_reason IS NULL OR char_length(void_reason) BETWEEN 3 AND 500),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pmo_reconciliation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_date date NOT NULL DEFAULT CURRENT_DATE,
  entries_total integer NOT NULL DEFAULT 0 CHECK (entries_total >= 0),
  matched_total integer NOT NULL DEFAULT 0 CHECK (matched_total >= 0),
  unmatched_total integer NOT NULL DEFAULT 0 CHECK (unmatched_total >= 0),
  overrun_checked boolean NOT NULL DEFAULT false,
  overrun_reason text,
  result jsonb NOT NULL DEFAULT '{}'::jsonb,
  run_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Gate due dates: one open due date per gate and subject. The gate_due tick reads these.
CREATE TABLE IF NOT EXISTS public.pmo_gate_due_dates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gate_key text NOT NULL,
  subject_kind text NOT NULL CHECK (subject_kind IN ('project', 'site')),
  subject_id uuid NOT NULL,
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'at_risk', 'late', 'closed')),
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (gate_key, subject_kind, subject_id)
);
CREATE INDEX IF NOT EXISTS pmo_gate_due_dates_due_idx ON public.pmo_gate_due_dates (due_date) WHERE status <> 'closed';

-- The allocation and gate foreign keys bind only where the owning carriers'
-- tables exist (this layer is a consumer of both).
DO $$
BEGIN
  IF to_regclass('public.pmo_allocations') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_settlements_allocation_id_fk') THEN
    ALTER TABLE public.pmo_settlements ADD CONSTRAINT pmo_settlements_allocation_id_fk
      FOREIGN KEY (allocation_id) REFERENCES public.pmo_allocations (id);
  END IF;
  IF to_regclass('public.pmo_stage_gate_definitions') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_gate_due_dates_gate_key_fk') THEN
    ALTER TABLE public.pmo_gate_due_dates ADD CONSTRAINT pmo_gate_due_dates_gate_key_fk
      FOREIGN KEY (gate_key) REFERENCES public.pmo_stage_gate_definitions (gate_key);
  END IF;
END $$;

-- One whole-portfolio review per portfolio per cadence period. portfolio_id is
-- NULL for the estate-wide review while the portfolio table (J-1) is unmerged.
-- The decision columns are the decision log of the cycle: a review closes only
-- through pmo_portfolio_review_decide (outcome + rationale + decider, audited).
CREATE TABLE IF NOT EXISTS public.pmo_portfolio_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id uuid,
  cycle_key text NOT NULL UNIQUE CHECK (char_length(cycle_key) BETWEEN 3 AND 160),
  period_start date NOT NULL,
  period_end date NOT NULL,
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'overdue', 'decided')),
  scope jsonb NOT NULL DEFAULT '{}'::jsonb,
  outcome text CHECK (outcome IN ('approved', 'approved_with_conditions', 'rejected', 'deferred')),
  rationale text CHECK (rationale IS NULL OR char_length(btrim(rationale)) >= 10),
  conditions text CHECK (conditions IS NULL OR char_length(conditions) <= 2000),
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz,
  escalated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start),
  CHECK ((status = 'decided') = (outcome IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS pmo_portfolio_reviews_due_idx
  ON public.pmo_portfolio_reviews (due_date) WHERE status <> 'decided';

ALTER TABLE public.pmo_ticks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_ticks FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.pmo_ticks FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.pmo_tick_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_tick_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.pmo_tick_runs FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.pmo_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_settlements FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.pmo_settlements FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.pmo_reconciliation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_reconciliation_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.pmo_reconciliation_runs FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.pmo_gate_due_dates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_gate_due_dates FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.pmo_gate_due_dates FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.pmo_portfolio_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_portfolio_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.pmo_portfolio_reviews FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

-- The settlement link: a commit creates the one pending settlement; a release or a cancellation
-- voids it; a re-commit after a release reopens it. Settling itself is a human act (the door below).
CREATE OR REPLACE FUNCTION public.pmo_settlement_on_allocation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'committed' THEN
    INSERT INTO public.pmo_settlements (allocation_id, site_id, status) VALUES (NEW.id, NEW.site_id, 'pending')
      ON CONFLICT (allocation_id) DO NOTHING;
  ELSIF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'committed' THEN
      INSERT INTO public.pmo_settlements (allocation_id, site_id, status) VALUES (NEW.id, NEW.site_id, 'pending')
        ON CONFLICT (allocation_id) DO UPDATE SET status = 'pending', void_reason = NULL, settled_at = NULL, updated_at = now()
        WHERE pmo_settlements.status = 'voided';
    ELSIF NEW.status IN ('released', 'cancelled') THEN
      UPDATE public.pmo_settlements SET status = 'voided', void_reason = 'allocation_' || NEW.status, updated_at = now()
        WHERE allocation_id = NEW.id AND status = 'pending';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DO $g$ BEGIN IF to_regclass('public.pmo_allocations') IS NOT NULL THEN EXECUTE 'DROP TRIGGER IF EXISTS pmo_settlement_alloc_trg ON public.pmo_allocations'; END IF; END $g$;
DO $g$ BEGIN IF to_regclass('public.pmo_allocations') IS NOT NULL THEN EXECUTE 'CREATE TRIGGER pmo_settlement_alloc_trg AFTER INSERT OR UPDATE OF status ON public.pmo_allocations
  FOR EACH ROW EXECUTE FUNCTION public.pmo_settlement_on_allocation()'; END IF; END $g$;

-- Settles one pending settlement with an amount (System Admin, reason, audited). The amount is the
-- settled value of the committed allocation; the ledger match against it is J-4 finance work.
CREATE OR REPLACE FUNCTION public.pmo_settlement_settle(p_id uuid, p_amount numeric, p_currency text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
  s public.pmo_settlements%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.pmo_settlements WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF s.status IS DISTINCT FROM 'pending' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'Only a pending settlement is settled.'))));
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/amount', 'code', 'invalid', 'message', 'A positive amount.'))));
  END IF;
  IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/currency', 'code', 'invalid', 'message', 'A three-letter currency code.'))));
  END IF;
  UPDATE public.pmo_settlements SET status = 'settled', amount = p_amount, currency = p_currency,
    settled_at = now(), settled_by = a, version = version + 1, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_settlement_settle', 'pmo_settlement', p_id::text,
    jsonb_build_object('status', 'pending'), jsonb_build_object('status', 'settled', 'amount', p_amount, 'currency', p_currency), why);
  RETURN jsonb_build_object('id', p_id, 'allocation_id', s.allocation_id, 'status', 'settled', 'amount', p_amount, 'currency', p_currency);
END $$;

-- ---------------------------------------------------------------------------
-- Tick parameters, read from the pmo.path document (migration 9677) when it exists.
-- The guarded call keeps this migration applicable on its own; the defaults below are the
-- documented ones, so a tick behaves the same before and after 9677 lands.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pmo_tick_param_int(p_path text, p_default int) RETURNS int
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF to_regprocedure('public.pmo_path_setting(text)') IS NULL THEN RETURN p_default; END IF;
  EXECUTE 'SELECT public.pmo_path_setting($1)' USING p_path INTO v;
  IF v IS NULL THEN RETURN p_default; END IF;
  RETURN coalesce((v)::text::int, p_default);
EXCEPTION WHEN OTHERS THEN RETURN p_default;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_tick_param_bool(p_path text, p_default boolean) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF to_regprocedure('public.pmo_path_setting(text)') IS NULL THEN RETURN p_default; END IF;
  EXECUTE 'SELECT public.pmo_path_setting($1)' USING p_path INTO v;
  IF v IS NULL THEN RETURN p_default; END IF;
  RETURN coalesce((v)::text::boolean, p_default);
EXCEPTION WHEN OTHERS THEN RETURN p_default;
END $$;

-- One snapshot row for one scope (a site, a portfolio, or the whole estate when the portfolio is
-- NULL). Replaces the same-day row so a re-run never duplicates.
CREATE OR REPLACE FUNCTION public.pmo_risk_snapshot_one(p_scope text, p_site_id uuid, p_portfolio_id uuid, p_now jsonb, p_actor uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d date := public.cal_today(); cols text; vals text;
BEGIN
  IF to_regclass('public.pmo_risk_exposure_snapshots') IS NULL THEN RETURN; END IF;
  DELETE FROM public.pmo_risk_exposure_snapshots
    WHERE snapshot_date = d AND scope = p_scope
      AND site_id IS NOT DISTINCT FROM p_site_id AND portfolio_id IS NOT DISTINCT FROM p_portfolio_id;
  -- The snapshot table is the risk carrier's (9794); write the columns it carries:
  -- the scope keys always, the exposure document and the actor when those columns exist.
  cols := 'snapshot_date, scope, site_id, portfolio_id';
  vals := '$1, $2, $3, $4';
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'pmo_risk_exposure_snapshots' AND column_name = 'exposure') THEN
    cols := cols || ', exposure'; vals := vals || ', $5';
  ELSIF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'pmo_risk_exposure_snapshots' AND column_name = 'data') THEN
    cols := cols || ', data'; vals := vals || ', $5';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'pmo_risk_exposure_snapshots' AND column_name = 'created_by') THEN
    cols := cols || ', created_by'; vals := vals || ', $6';
  END IF;
  EXECUTE format('INSERT INTO public.pmo_risk_exposure_snapshots (%s) VALUES (%s)', cols, vals)
    USING d, p_scope, p_site_id, p_portfolio_id, p_now, p_actor;
END $$;

-- Tick 1: the daily risk snapshot. Calls #3869's pmo_risk_exposure_now() per site and per portfolio
-- when it exists; until #3869 merges it journals 'risk_source_not_merged' and does nothing else.
CREATE OR REPLACE FUNCTION public.pmo_tick_risk_snapshot() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s record; p record; now_ jsonb; n int := 0; pf int := 0;
BEGIN
  IF to_regprocedure('public.pmo_risk_exposure_now(uuid,uuid,integer[],integer)') IS NULL THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'risk_source_not_merged');
  END IF;
  FOR s IN SELECT id FROM public.sites LOOP
    now_ := public.pmo_risk_exposure_now(NULL, s.id, NULL, 10);
    PERFORM public.pmo_risk_snapshot_one('site', s.id, NULL, now_, a);
    n := n + 1;
  END LOOP;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    FOR p IN EXECUTE 'SELECT id FROM public.pmo_portfolios' LOOP
      now_ := public.pmo_risk_exposure_now(p.id, NULL, NULL, 10);
      PERFORM public.pmo_risk_snapshot_one('portfolio', NULL, p.id, now_, a);
      pf := pf + 1;
    END LOOP;
  ELSE
    now_ := public.pmo_risk_exposure_now(NULL, NULL, NULL, 10);
    PERFORM public.pmo_risk_snapshot_one('portfolio', NULL, NULL, now_, a);
    pf := 1;
  END IF;
  RETURN jsonb_build_object('snapshots', n + pf, 'sites', n, 'portfolios', pf);
END $$;

-- Tick 2: contract expiry and renewal. Contracts ending within the notice window (30 days) are
-- notified; contracts already past their end date are notified, and terminated automatically ONLY
-- when ticks.contract.auto_terminate_expired is ON (default false — termination is a state change
-- a human normally confirms). Renewals due inside the window are notified the same way.
CREATE OR REPLACE FUNCTION public.pmo_tick_contract_expiry() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE notice_days int := public.pmo_tick_param_int('ticks.contract.notice_days', 30);
  auto_term boolean := public.pmo_tick_param_bool('ticks.contract.auto_terminate_expired', false);
  today date := public.cal_today(); c record; recips uuid[]; notified int := 0; terminated int := 0;
  expiring int := 0; renewals int := 0; n int;
BEGIN
  IF to_regclass('public.pmo_contracts') IS NULL THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'contracts_not_merged',
      'notified', 0, 'terminated', 0, 'expiring', 0, 'renewals', 0,
      'notice_days', notice_days, 'auto_terminate_expired', auto_term);
  END IF;
  SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
  FOR c IN SELECT * FROM public.pmo_contracts
           WHERE state IN ('active', 'awarded') AND end_date IS NOT NULL
             AND end_date <= today + notice_days ORDER BY end_date LOOP
    IF c.end_date < today THEN
      IF auto_term THEN
        UPDATE public.pmo_contracts SET state = 'terminated', closed_at = now(),
          closure_reason = 'Expired; auto-terminated by the contract tick.', version = version + 1, updated_at = now()
          WHERE id = c.id;
        terminated := terminated + 1;
        n := public.notify_emit(recips, 'pmo_contract_terminated',
          'Contract terminated: ' || c.contract_ref,
          'Contract ' || c.contract_ref || ' ended on ' || c.end_date || ' and was auto-terminated.',
          NULL, NULL, NULL, 'pmo', 'title', NULL);
      ELSE
        n := public.notify_emit(recips, 'pmo_contract_expired',
          'Contract expired: ' || c.contract_ref,
          'Contract ' || c.contract_ref || ' ended on ' || c.end_date || ' and still needs a decision.',
          NULL, NULL, NULL, 'pmo', 'title', NULL);
      END IF;
    ELSE
      expiring := expiring + 1;
      n := public.notify_emit(recips, 'pmo_contract_expiry',
        'Contract expiring: ' || c.contract_ref,
        'Contract ' || c.contract_ref || ' ends on ' || c.end_date || '.',
        NULL, NULL, NULL, 'pmo', 'title', NULL);
    END IF;
    notified := notified + n;
  END LOOP;
  FOR c IN SELECT * FROM public.pmo_contracts
           WHERE state = 'active' AND renewal_due_date IS NOT NULL
             AND renewal_due_date <= today + notice_days ORDER BY renewal_due_date LOOP
    renewals := renewals + 1;
    n := public.notify_emit(recips, 'pmo_contract_renewal',
      'Contract renewal due: ' || c.contract_ref,
      'Contract ' || c.contract_ref || ' has a renewal due on ' || c.renewal_due_date || '.',
      NULL, NULL, NULL, 'pmo', 'title', NULL);
    notified := notified + n;
  END LOOP;
  RETURN jsonb_build_object('notified', notified, 'terminated', terminated, 'expiring', expiring,
    'renewals', renewals, 'notice_days', notice_days, 'auto_terminate_expired', auto_term);
END $$;

-- Tick 3: allocation expiry. A committed allocation that ended is notified; one ending within
-- seven days is notified as expiring. Nothing is released automatically — releasing is a decision.
CREATE OR REPLACE FUNCTION public.pmo_tick_allocation_expiry() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE today date := public.cal_today(); a record; recips uuid[]; admins uuid[];
  expired int := 0; expiring int := 0; notified int := 0; n int;
BEGIN
  IF to_regclass('public.pmo_allocations') IS NULL THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'allocations_not_merged',
      'expired', 0, 'expiring', 0, 'notified', 0);
  END IF;
  SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO admins FROM public.notify_admin_ids() AS x(uid);
  FOR a IN SELECT * FROM public.pmo_allocations WHERE status = 'committed' AND end_date < today LOOP
    expired := expired + 1;
    recips := admins;
    IF a.person_id IS NOT NULL THEN recips := recips || a.person_id; END IF;
    n := public.notify_emit(recips, 'pmo_allocation_expired',
      'Allocation ended: ' || a.skill_code,
      'The committed allocation of ' || a.skill_code || ' ended on ' || a.end_date || ' and still needs a decision.',
      NULL, NULL, NULL, 'pmo', 'title', NULL);
    notified := notified + n;
  END LOOP;
  FOR a IN SELECT * FROM public.pmo_allocations
           WHERE status = 'committed' AND end_date >= today AND end_date <= today + 7 LOOP
    expiring := expiring + 1;
    recips := admins;
    IF a.person_id IS NOT NULL THEN recips := recips || a.person_id; END IF;
    n := public.notify_emit(recips, 'pmo_allocation_expiring',
      'Allocation expiring: ' || a.skill_code,
      'The committed allocation of ' || a.skill_code || ' ends on ' || a.end_date || '.',
      NULL, NULL, NULL, 'pmo', 'title', NULL);
    notified := notified + n;
  END LOOP;
  RETURN jsonb_build_object('expired', expired, 'expiring', expiring, 'notified', notified);
END $$;

-- Tick 4: the scheduled reconciliation, and the overrun rule. The reconciliation counts ledger
-- entries against their invoice matches and writes one pmo_reconciliation_runs row per run. The
-- overrun rule needs a budget source, which does not exist yet (J-4 finance work), so it reports
-- itself unchecked instead of guessing — the reconciliation itself still runs.
CREATE OR REPLACE FUNCTION public.pmo_tick_finance_overrun() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); entries_n int; matched_n int; unmatched_n int; totals jsonb;
BEGIN
  SELECT count(*) INTO entries_n FROM public.pmo_ledger_entries;
  SELECT count(DISTINCT entry_id) INTO matched_n FROM public.pmo_ledger_matches;
  unmatched_n := entries_n - matched_n;
  SELECT coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'entries', n, 'amount', amt) ORDER BY currency), '[]'::jsonb)
    INTO totals FROM (SELECT currency, count(*) AS n, sum(amount) AS amt FROM public.pmo_ledger_entries GROUP BY currency) s;
  INSERT INTO public.pmo_reconciliation_runs
    (entries_total, matched_total, unmatched_total, overrun_checked, overrun_reason, result, run_by)
  VALUES (entries_n, matched_n, unmatched_n, false, 'budget_source_not_merged',
    jsonb_build_object('totals', totals, 'matched', matched_n, 'unmatched', unmatched_n), a);
  RETURN jsonb_build_object('entries', entries_n, 'matched', matched_n, 'unmatched', unmatched_n,
    'overrun_checked', false, 'overrun_reason', 'budget_source_not_merged');
END $$;

-- Tick 5: benefit reviews due. The benefit register is #3864's; the due-review read is the seam
-- pmo_benefit_reviews_due(date), which #3864 provides at rebase. Until then the tick journals
-- 'benefit_source_not_merged' and notifies nobody.
CREATE OR REPLACE FUNCTION public.pmo_tick_benefit_review_due() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE due_ jsonb; r jsonb; recips uuid[]; due_n int := 0; notified int := 0; n int;
BEGIN
  IF to_regprocedure('public.pmo_benefit_reviews_due(date)') IS NULL THEN
    RETURN jsonb_build_object('status', 'skipped', 'reason', 'benefit_source_not_merged');
  END IF;
  EXECUTE 'SELECT public.pmo_benefit_reviews_due($1)' USING public.cal_today() INTO due_;
  FOR r IN SELECT e FROM jsonb_array_elements(coalesce(due_, '[]'::jsonb)) e LOOP
    due_n := due_n + 1;
    SELECT coalesce(array_agg((e #>> '{}')::uuid), '{}'::uuid[]) INTO recips
      FROM jsonb_array_elements(coalesce(r -> 'reviewer_ids', '[]'::jsonb)) e;
    IF coalesce(array_length(recips, 1), 0) = 0 THEN CONTINUE; END IF;
    n := public.notify_emit(recips, 'pmo_benefit_review_due',
      'Benefit review due: ' || coalesce(r ->> 'benefit_id', ''),
      'The benefit review dated ' || coalesce(r ->> 'review_date', '') || ' is due.',
      NULL, NULL, NULL, 'pmo', 'title', NULL);
    notified := notified + n;
  END LOOP;
  RETURN jsonb_build_object('due', due_n, 'notified', notified);
END $$;

-- Tick 6: gate due dates. Recomputes every open due date (late, at-risk within the threshold,
-- otherwise open) and notifies the System Admins about the late and at-risk ones.
CREATE OR REPLACE FUNCTION public.pmo_tick_gate_due() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE late_threshold int := public.pmo_tick_param_int('gates.late_threshold_days', 7);
  today date := public.cal_today(); d record; recips uuid[]; new_status text;
  checked int := 0; late_n int := 0; atrisk_n int := 0; notified int := 0; n int;
BEGIN
  SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
  FOR d IN SELECT * FROM public.pmo_gate_due_dates WHERE status <> 'closed' ORDER BY due_date LOOP
    checked := checked + 1;
    new_status := CASE WHEN d.due_date < today THEN 'late'
      WHEN d.due_date <= today + late_threshold THEN 'at_risk' ELSE 'open' END;
    UPDATE public.pmo_gate_due_dates SET status = new_status, updated_at = now() WHERE id = d.id;
    IF new_status = 'late' THEN
      late_n := late_n + 1;
      n := public.notify_emit(recips, 'pmo_gate_due',
        'Gate late: ' || d.gate_key,
        'The ' || d.gate_key || ' gate for ' || d.subject_kind || ' ' || d.subject_id || ' was due on ' || d.due_date || '.',
        '/pmo', NULL, NULL, 'pmo', 'title', NULL);
      notified := notified + n;
    ELSIF new_status = 'at_risk' THEN
      atrisk_n := atrisk_n + 1;
      n := public.notify_emit(recips, 'pmo_gate_due',
        'Gate at risk: ' || d.gate_key,
        'The ' || d.gate_key || ' gate for ' || d.subject_kind || ' ' || d.subject_id || ' is due on ' || d.due_date || '.',
        '/pmo', NULL, NULL, 'pmo', 'title', NULL);
      notified := notified + n;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('checked', checked, 'late', late_n, 'at_risk', atrisk_n, 'notified', notified,
    'late_threshold_days', late_threshold);
END $$;

-- The scope snapshot of one portfolio review: the whole portfolio, not only
-- benefits. Every source is guarded; an unmerged source reports its basis
-- instead of an invented zero. Settings (pmo.path ticks.portfolio_review)
-- choose which sections are included; all default on, the tick itself is off.
CREATE OR REPLACE FUNCTION public.pmo_portfolio_review_scope(p_portfolio_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE today date := public.cal_today(); due_ jsonb; n int; scope jsonb := '{}'::jsonb;
BEGIN
  IF public.pmo_tick_param_bool('ticks.portfolio_review.include_benefits', true) THEN
    IF to_regprocedure('public.pmo_benefit_reviews_due(date)') IS NULL THEN
      scope := scope || jsonb_build_object('benefits', jsonb_build_object('basis', 'unavailable_until_3864'));
    ELSE
      EXECUTE 'SELECT public.pmo_benefit_reviews_due($1)' INTO due_ USING today;
      scope := scope || jsonb_build_object('benefits', jsonb_build_object(
        'basis', 'live', 'due', coalesce(jsonb_array_length(due_), 0)));
    END IF;
  END IF;
  IF public.pmo_tick_param_bool('ticks.portfolio_review.include_gates', true) THEN
    SELECT count(*) INTO n FROM public.pmo_gate_due_dates
     WHERE status <> 'closed' AND due_date <= today;
    scope := scope || jsonb_build_object('gates', jsonb_build_object('basis', 'live', 'due_or_late', n));
  END IF;
  IF public.pmo_tick_param_bool('ticks.portfolio_review.include_finance', true) THEN
    SELECT unmatched_total INTO n FROM public.pmo_reconciliation_runs ORDER BY created_at DESC LIMIT 1;
    scope := scope || jsonb_build_object('finance', jsonb_build_object(
      'basis', CASE WHEN n IS NULL THEN 'no_reconciliation_yet' ELSE 'live' END,
      'unmatched', coalesce(n, 0)));
  END IF;
  IF public.pmo_tick_param_bool('ticks.portfolio_review.include_demands', true) THEN
    IF to_regclass('public.pmo_demands') IS NULL THEN
      scope := scope || jsonb_build_object('demands', jsonb_build_object('basis', 'unavailable'));
    ELSE
      EXECUTE 'SELECT count(*) FROM public.pmo_demands WHERE status NOT IN (''accepted'', ''rejected'', ''closed'')' INTO n;
      scope := scope || jsonb_build_object('demands', jsonb_build_object('basis', 'live', 'open', n));
    END IF;
  END IF;
  RETURN scope || jsonb_build_object('portfolio_id', p_portfolio_id, 'as_of', today);
END $$;

-- Tick 7: the whole-portfolio scheduled review cycle. Cadence/notice/escalation
-- come from pmo.path ticks.portfolio_review (defaults 90/14/7 days); the tick
-- is OFF until switched on. One review per portfolio per period (estate-wide
-- NULL portfolio while J-1 is unmerged), opened inside the notice window,
-- notified to the System Admins and (when present) the portfolio board,
-- marked overdue after its due date and escalated once past the escalation
-- window. Re-runs never duplicate a cycle (cycle_key is unique).
CREATE OR REPLACE FUNCTION public.pmo_tick_portfolio_review() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE today date := public.cal_today();
  cadence int := least(365, greatest(7, public.pmo_tick_param_int('ticks.portfolio_review.cadence_days', 90)));
  notice int := least(90, greatest(0, public.pmo_tick_param_int('ticks.portfolio_review.notice_days', 14)));
  escalate_after int := least(90, greatest(0, public.pmo_tick_param_int('ticks.portfolio_review.escalation_days', 7)));
  notify_board boolean := public.pmo_tick_param_bool('ticks.portfolio_review.notify_board', true);
  epoch date := date '2026-01-01';
  period_start date := epoch + (floor((today - epoch)::numeric / cadence)::int * cadence);
  period_end date := period_start + cadence - 1;
  due date := period_end;
  pid uuid; pids uuid[]; key text; r public.pmo_portfolio_reviews%ROWTYPE;
  recips uuid[]; opened int := 0; overdue_n int := 0; escalated int := 0; notified int := 0; n int;
BEGIN
  -- Opening is gated by the notice window; overdue marking/escalation below
  -- runs on every tick regardless, so a missed review never waits a cadence.
  IF today >= due - notice THEN
  IF to_regclass('public.pmo_portfolios') IS NULL THEN
    pids := ARRAY[NULL::uuid];
  ELSE
    EXECUTE 'SELECT coalesce(array_agg(id), ARRAY[NULL::uuid]) FROM public.pmo_portfolios' INTO pids;
  END IF;
  FOREACH pid IN ARRAY pids LOOP
    key := coalesce(pid::text, 'estate') || ':' || period_start::text || ':' || cadence::text;
    INSERT INTO public.pmo_portfolio_reviews
      (portfolio_id, cycle_key, period_start, period_end, due_date, scope)
    VALUES (pid, key, period_start, period_end, due, public.pmo_portfolio_review_scope(pid))
    ON CONFLICT (cycle_key) DO NOTHING RETURNING * INTO r;
    IF r.id IS NOT NULL THEN
      opened := opened + 1;
      SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
      IF notify_board AND pid IS NOT NULL AND to_regclass('public.pmo_portfolio_members') IS NOT NULL THEN
        EXECUTE 'SELECT coalesce(array_agg(DISTINCT u), ''{}''::uuid[]) FROM (
                   SELECT unnest($1) AS u
                   UNION SELECT user_id FROM public.pmo_portfolio_members
                          WHERE portfolio_id = $2 AND level = ''executive'') s WHERE u IS NOT NULL'
          INTO recips USING recips, pid;
      END IF;
      IF cardinality(recips) > 0 THEN
        n := public.notify_emit(recips, 'pmo_portfolio_review_due',
          'Portfolio review due: ' || key,
          'The whole-portfolio review for ' || period_start || ' to ' || period_end
            || ' is due on ' || due || '. Scope: ' || r.scope::text,
          '/pmo', NULL, NULL, 'pmo', 'title', NULL);
        notified := notified + n;
      END IF;
    END IF;
  END LOOP;
  END IF;
  FOR r IN SELECT * FROM public.pmo_portfolio_reviews
            WHERE status <> 'decided' AND due_date < today ORDER BY due_date LOOP
    overdue_n := overdue_n + 1;
    UPDATE public.pmo_portfolio_reviews SET status = 'overdue', updated_at = now()
     WHERE id = r.id AND status = 'open';
    IF r.escalated_at IS NULL AND today >= r.due_date + escalate_after THEN
      SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
      n := public.notify_emit(recips, 'pmo_portfolio_review_overdue',
        'Portfolio review overdue: ' || r.cycle_key,
        'The portfolio review due on ' || r.due_date || ' has no recorded decision yet.',
        '/pmo', NULL, NULL, 'pmo', 'title', NULL);
      notified := notified + n;
      UPDATE public.pmo_portfolio_reviews SET escalated_at = now(), updated_at = now() WHERE id = r.id;
      escalated := escalated + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('opened', opened, 'overdue', overdue_n, 'escalated', escalated,
    'notified', notified, 'cadence_days', cadence, 'period_start', period_start,
    'period_end', period_end, 'due_date', due);
END $$;

-- The portfolio reviews, newest first, with their decision log fields.
CREATE OR REPLACE FUNCTION public.pmo_portfolio_reviews_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('reviews', coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'portfolio_id', r.portfolio_id, 'cycle_key', r.cycle_key,
      'period_start', r.period_start, 'period_end', r.period_end, 'due_date', r.due_date,
      'status', r.status, 'scope', r.scope, 'outcome', r.outcome,
      'rationale', r.rationale, 'conditions', r.conditions,
      'decided_by', r.decided_by, 'decided_at', r.decided_at,
      'escalated_at', r.escalated_at, 'created_at', r.created_at)
      ORDER BY r.period_start DESC, r.created_at DESC), '[]'::jsonb))
  FROM public.pmo_portfolio_reviews r $$;

-- Close one portfolio review with a recorded decision (admin.settings edit,
-- rationale 10+ characters, audited; mirrored into the unified decision
-- register when that table is present). A decided review never reopens.
CREATE OR REPLACE FUNCTION public.pmo_portfolio_review_decide(
  p_id uuid, p_outcome text, p_rationale text, p_conditions text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.pmo_portfolio_reviews%ROWTYPE; recips uuid[]; n int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_outcome NOT IN ('approved', 'approved_with_conditions', 'rejected', 'deferred') THEN
    RAISE EXCEPTION 'outcome must be approved, approved_with_conditions, rejected or deferred'
      USING ERRCODE = 'check_violation';
  END IF;
  IF char_length(btrim(coalesce(p_rationale, ''))) < 10 THEN
    RAISE EXCEPTION 'rationale must be at least 10 characters' USING ERRCODE = 'check_violation';
  END IF;
  IF p_outcome = 'approved_with_conditions' AND char_length(btrim(coalesce(p_conditions, ''))) = 0 THEN
    RAISE EXCEPTION 'conditions are required for approved_with_conditions' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO r FROM public.pmo_portfolio_reviews WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.status = 'decided' THEN
    RAISE EXCEPTION 'portfolio review is already decided' USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.pmo_portfolio_reviews
     SET status = 'decided', outcome = p_outcome, rationale = btrim(p_rationale),
         conditions = nullif(btrim(coalesce(p_conditions, '')), ''),
         decided_by = a, decided_at = now(), updated_at = now()
   WHERE id = p_id RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_portfolio_review_decide', 'pmo_portfolio_review', r.id::text,
    jsonb_build_object('status', 'open', 'cycle_key', r.cycle_key),
    jsonb_build_object('status', 'decided', 'outcome', r.outcome, 'cycle_key', r.cycle_key,
      'portfolio_id', r.portfolio_id, 'scope', r.scope), btrim(p_rationale));
  IF to_regclass('public.pmo_decision_register') IS NOT NULL THEN
    EXECUTE 'INSERT INTO public.pmo_decision_register
               (kind, subject_key, decided_by, outcome, rationale, evidence_links, conditions)
             VALUES (''other'', $1, $2, $3, $4, ''[]''::jsonb, $5)'
      USING 'portfolio_review:' || r.cycle_key, a, r.outcome, r.rationale, r.conditions;
  END IF;
  SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips
    FROM public.notify_admin_ids() AS x(uid) WHERE x.uid <> a;
  IF cardinality(recips) > 0 THEN
    n := public.notify_emit(recips, 'pmo_portfolio_review_decided',
      'Portfolio review decided: ' || r.cycle_key,
      'Outcome ' || r.outcome || '. ' || r.rationale,
      '/pmo', NULL, NULL, 'pmo', 'title', NULL);
  END IF;
  RETURN jsonb_build_object('id', r.id, 'cycle_key', r.cycle_key, 'status', r.status,
    'outcome', r.outcome, 'rationale', r.rationale, 'conditions', r.conditions,
    'decided_by', r.decided_by, 'decided_at', r.decided_at);
END $$;

-- Runs one tick. A disabled tick journals a skipped run and returns it; a tick whose source is not
-- merged yet journals a skipped run too. A tick that errors journals the error and returns it —
-- the daily job never dies on one tick.
CREATE OR REPLACE FUNCTION public.pmo_tick_run(p_code text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); t public.pmo_ticks%ROWTYPE; run_id uuid;
  tick_result jsonb; run_status text;
BEGIN
  IF a IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'pmo tick run: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM public.pmo_ticks WHERE code = p_code;
  IF NOT FOUND THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'Unknown tick.'))));
  END IF;
  IF NOT t.enabled THEN
    INSERT INTO public.pmo_tick_runs (tick_code, status, finished_at, result, run_by)
    VALUES (p_code, 'skipped', now(), jsonb_build_object('status', 'skipped', 'reason', 'tick_disabled'), a);
    RETURN jsonb_build_object('tick', p_code, 'status', 'skipped', 'reason', 'tick_disabled');
  END IF;
  INSERT INTO public.pmo_tick_runs (tick_code, run_by) VALUES (p_code, a) RETURNING id INTO run_id;
  BEGIN
    tick_result := CASE p_code
      WHEN 'risk_snapshot' THEN public.pmo_tick_risk_snapshot()
      WHEN 'contract_expiry' THEN public.pmo_tick_contract_expiry()
      WHEN 'allocation_expiry' THEN public.pmo_tick_allocation_expiry()
      WHEN 'finance_overrun' THEN public.pmo_tick_finance_overrun()
      WHEN 'benefit_review_due' THEN public.pmo_tick_benefit_review_due()
      WHEN 'gate_due' THEN public.pmo_tick_gate_due()
      WHEN 'portfolio_review' THEN public.pmo_tick_portfolio_review()
    END;
    IF tick_result IS NULL THEN RAISE EXCEPTION 'pmo tick run: no implementation for tick %', p_code; END IF;
    run_status := CASE WHEN tick_result ->> 'status' = 'skipped' THEN 'skipped' ELSE 'done' END;
    -- tick_result, never a variable named result: pmo_tick_runs.result is a
    -- column, and result = result is an ambiguous reference at runtime.
    UPDATE public.pmo_tick_runs SET status = run_status, finished_at = now(), result = tick_result WHERE id = run_id;
    UPDATE public.pmo_ticks SET last_run_at = now(), last_result = tick_result, updated_at = now() WHERE code = p_code;
    RETURN jsonb_build_object('tick', p_code, 'status', run_status, 'result', tick_result);
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.pmo_tick_runs SET status = 'error', finished_at = now(), error = left(SQLERRM, 1000) WHERE id = run_id;
    UPDATE public.pmo_ticks SET last_run_at = now(),
      last_result = jsonb_build_object('status', 'error', 'error', left(SQLERRM, 500)), updated_at = now() WHERE code = p_code;
    RETURN jsonb_build_object('tick', p_code, 'status', 'error', 'error', left(SQLERRM, 500));
  END;
END $$;

-- Runs every enabled tick, in code order. This is what the daily job calls.
CREATE OR REPLACE FUNCTION public.pmo_tick_run_all() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t record; r jsonb; runs jsonb := '[]'::jsonb; ran int := 0; done_n int := 0; skipped_n int := 0; error_n int := 0;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'pmo tick run all: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR t IN SELECT code FROM public.pmo_ticks WHERE enabled ORDER BY code LOOP
    BEGIN
      r := public.pmo_tick_run(t.code);
    EXCEPTION WHEN OTHERS THEN
      r := jsonb_build_object('tick', t.code, 'status', 'error', 'error', left(SQLERRM, 500));
    END;
    runs := runs || r;
    ran := ran + 1;
    IF r ->> 'status' = 'done' THEN done_n := done_n + 1;
    ELSIF r ->> 'status' = 'skipped' THEN skipped_n := skipped_n + 1;
    ELSE error_n := error_n + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('date', public.cal_today(), 'ran', ran, 'done', done_n, 'skipped', skipped_n,
    'errors', error_n, 'ticks', runs);
END $$;

-- Switches one tick on or off (System Admin, reason, audited). A tick that is off never runs, not
-- even from the daily job.
CREATE OR REPLACE FUNCTION public.pmo_tick_set_enabled(p_code text, p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
  t public.pmo_ticks%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO t FROM public.pmo_ticks WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.pmo_ticks SET enabled = p_enabled, updated_at = now() WHERE code = p_code;
  PERFORM public.log_audit_write('pmo_tick_toggle', 'pmo_tick', p_code,
    jsonb_build_object('enabled', t.enabled), jsonb_build_object('enabled', p_enabled), why);
  RETURN jsonb_build_object('code', p_code, 'enabled', p_enabled);
END $$;

-- The ticks and their last runs, for the API read.
CREATE OR REPLACE FUNCTION public.pmo_ticks_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('ticks', coalesce(jsonb_agg(jsonb_build_object(
      'code', x.code, 'name_en', x.name_en, 'name_ar', x.name_ar, 'enabled', x.enabled,
      'schedule', x.schedule, 'last_run_at', x.last_run_at, 'last_result', x.last_result) ORDER BY x.code), '[]'::jsonb),
    'runs_24h', (SELECT count(*) FROM public.pmo_tick_runs WHERE started_at >= now() - interval '24 hours'))
  FROM public.pmo_ticks x $$;

-- Saves (or moves) the due date of one gate for one subject (System Admin, reason, audited).
-- A new due date reopens a closed row.
CREATE OR REPLACE FUNCTION public.pmo_gate_due_save(p_gate_key text, p_subject_kind text, p_subject_id uuid, p_due_date date, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
  r public.pmo_gate_due_dates%ROWTYPE; exists_project boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_stage_gate_definitions WHERE gate_key = p_gate_key) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/gate_key', 'code', 'invalid', 'message', 'Unknown gate.'))));
  END IF;
  IF p_subject_kind NOT IN ('project', 'site') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/subject_kind', 'code', 'invalid', 'message', 'subject_kind is project or site.'))));
  END IF;
  IF p_due_date IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/due_date', 'code', 'invalid', 'message', 'A due date.'))));
  END IF;
  IF p_subject_kind = 'site' AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_subject_id) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_subject_kind = 'project' AND to_regclass('public.projects') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.projects WHERE id = $1)' USING p_subject_id INTO exists_project;
    IF NOT exists_project THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  INSERT INTO public.pmo_gate_due_dates (gate_key, subject_kind, subject_id, due_date, created_by)
  VALUES (p_gate_key, p_subject_kind, p_subject_id, p_due_date, a)
  ON CONFLICT (gate_key, subject_kind, subject_id) DO UPDATE
    SET due_date = EXCLUDED.due_date, status = 'open', updated_at = now()
  RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_gate_due_save', 'pmo_gate_due_date', r.id::text, NULL,
    jsonb_build_object('gate_key', p_gate_key, 'subject_kind', p_subject_kind, 'subject_id', p_subject_id, 'due_date', p_due_date), why);
  RETURN jsonb_build_object('id', r.id, 'gate_key', r.gate_key, 'subject_kind', r.subject_kind,
    'subject_id', r.subject_id, 'due_date', r.due_date, 'status', r.status);
END $$;

-- The open gate due dates with their computed status (late, at-risk inside the threshold, open).
CREATE OR REPLACE FUNCTION public.pmo_gate_due_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE late_threshold int := public.pmo_tick_param_int('gates.late_threshold_days', 7);
  today date := public.cal_today();
BEGIN
  RETURN (SELECT jsonb_build_object('dues', coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id, 'gate_key', d.gate_key, 'subject_kind', d.subject_kind, 'subject_id', d.subject_id,
      'due_date', d.due_date, 'status', d.status,
      'computed_status', CASE WHEN d.due_date < today THEN 'late'
        WHEN d.due_date <= today + late_threshold THEN 'at_risk' ELSE 'open' END,
      'days_until', d.due_date - today) ORDER BY d.due_date), '[]'::jsonb),
    'late_threshold_days', late_threshold)
  FROM public.pmo_gate_due_dates d WHERE d.status <> 'closed');
END $$;

-- The settlements, newest first, with the allocation they settle. The allocation
-- table is its carrier's; while it is absent the allocation fields answer NULL
-- instead of failing the read (the settlements themselves are this layer's).
CREATE OR REPLACE FUNCTION public.pmo_settlements_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  IF to_regclass('public.pmo_allocations') IS NULL THEN
    SELECT jsonb_build_object('settlements', coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'allocation_id', s.allocation_id, 'site_id', s.site_id, 'status', s.status,
        'amount', s.amount, 'currency', s.currency, 'settled_at', s.settled_at,
        'void_reason', s.void_reason, 'version', s.version, 'created_at', s.created_at,
        'allocation_status', NULL, 'allocation_skill', NULL) ORDER BY s.created_at DESC), '[]'::jsonb))
      INTO result FROM public.pmo_settlements s;
    RETURN result;
  END IF;
  EXECUTE $q$
    SELECT jsonb_build_object('settlements', coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'allocation_id', s.allocation_id, 'site_id', s.site_id, 'status', s.status,
        'amount', s.amount, 'currency', s.currency, 'settled_at', s.settled_at,
        'void_reason', s.void_reason, 'version', s.version, 'created_at', s.created_at,
        'allocation_status', a.status, 'allocation_skill', a.skill_code) ORDER BY s.created_at DESC), '[]'::jsonb))
    FROM public.pmo_settlements s JOIN public.pmo_allocations a ON a.id = s.allocation_id
  $q$ INTO result;
  RETURN result;
END $$;

-- The reconciliation runs, newest first.
CREATE OR REPLACE FUNCTION public.pmo_reconciliation_runs_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('runs', coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'run_date', x.run_date, 'entries_total', x.entries_total, 'matched_total', x.matched_total,
      'unmatched_total', x.unmatched_total, 'overrun_checked', x.overrun_checked,
      'overrun_reason', x.overrun_reason, 'result', x.result, 'created_at', x.created_at)
      ORDER BY x.created_at DESC), '[]'::jsonb))
  FROM public.pmo_reconciliation_runs x $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_tick_param_int(text,int)', 'pmo_tick_param_bool(text,boolean)',
    'pmo_risk_snapshot_one(text,uuid,uuid,jsonb,uuid)', 'pmo_tick_risk_snapshot()',
    'pmo_tick_contract_expiry()', 'pmo_tick_allocation_expiry()', 'pmo_tick_finance_overrun()',
    'pmo_tick_benefit_review_due()', 'pmo_tick_gate_due()', 'pmo_portfolio_review_scope(uuid)',
    'pmo_tick_portfolio_review()', 'pmo_portfolio_reviews_json()',
    'pmo_portfolio_review_decide(uuid,text,text,text)', 'pmo_tick_run(text)', 'pmo_tick_run_all()',
    'pmo_tick_set_enabled(text,boolean,text)', 'pmo_ticks_json()', 'pmo_gate_due_save(text,text,uuid,date,text)',
    'pmo_gate_due_status()', 'pmo_settlements_json()', 'pmo_reconciliation_runs_json()',
    'pmo_settlement_on_allocation()', 'pmo_settlement_settle(uuid,numeric,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_tick_run(text)', 'pmo_tick_run_all()', 'pmo_tick_set_enabled(text,boolean,text)',
      'pmo_ticks_json()', 'pmo_gate_due_save(text,text,uuid,date,text)', 'pmo_gate_due_status()',
      'pmo_settlements_json()', 'pmo_reconciliation_runs_json()', 'pmo_settlement_settle(uuid,numeric,text,text)',
      'pmo_portfolio_reviews_json()', 'pmo_portfolio_review_decide(uuid,text,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_ticks, public.pmo_tick_runs, public.pmo_settlements, public.pmo_reconciliation_runs, public.pmo_gate_due_dates, public.pmo_portfolio_reviews TO pmis_definer';
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_ticks, public.pmo_tick_runs, public.pmo_settlements, public.pmo_reconciliation_runs, public.pmo_gate_due_dates, public.pmo_portfolio_reviews TO pmis_reset_owner';
END $$;

-- Data reset coverage (0152 pattern). The tick registry is configuration (KEEP); the snapshots, the
-- tick runs and the reconciliation runs are journals (LOG); allocations, contracts, settlements and
-- gate due dates are site data (DELETE); ledger entries and matches are financial records (DELETE).
-- Idempotent: a table already in the plan is left alone, so an owning PR's later patch is a no-op.
DO $$
DECLARE def text; add text := ''; t text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_ticks''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''pmo_ticks''');
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  add := '';
  FOREACH t IN ARRAY ARRAY['pmo_risk_exposure_snapshots', 'pmo_tick_runs', 'pmo_reconciliation_runs'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL AND position('''' || t || '''' IN def) = 0 THEN
      add := add || ', ''' || t || '''';
    END IF;
  END LOOP;
  IF add <> '' THEN
    IF position('''job_runs''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log list anchor was not found'; END IF;
    EXECUTE replace(def, '''job_runs''', '''job_runs''' || add);
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  add := '';
  FOREACH t IN ARRAY ARRAY['pmo_allocations', 'pmo_contracts', 'pmo_settlements',
                           'pmo_gate_due_dates', 'pmo_ledger_entries', 'pmo_ledger_matches'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL AND position('''' || t || '''' IN def) = 0 THEN
      add := add || format('(%L, ''delete'', ''sites'', ''ARRAY[''''sites'''']''), ', t);
    END IF;
  END LOOP;
  IF add <> '' THEN
    IF position('(''baseline_entries'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list anchor was not found'; END IF;
    EXECUTE replace(def, '(''baseline_entries'', ''delete''', add || '(''baseline_entries'', ''delete''');
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_portfolio_reviews''' IN def) = 0
     AND position('''pmo_gate_due_dates''' IN def) > 0 THEN
    EXECUTE replace(def, '(''pmo_gate_due_dates'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')',
      '(''pmo_gate_due_dates'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_portfolio_reviews'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_path_ticks_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('pmo_ticks', 'pmo_tick_runs', 'pmo_settlements', 'pmo_reconciliation_runs', 'pmo_gate_due_dates', 'pmo_portfolio_reviews'),
          'ticks', jsonb_build_array('risk_snapshot', 'contract_expiry', 'allocation_expiry', 'finance_overrun', 'benefit_review_due', 'gate_due', 'portfolio_review'),
          'doors', jsonb_build_array('pmo_tick_run', 'pmo_tick_run_all', 'pmo_tick_set_enabled', 'pmo_ticks_json', 'pmo_gate_due_save', 'pmo_gate_due_status', 'pmo_settlement_settle', 'pmo_settlements_json', 'pmo_reconciliation_runs_json', 'pmo_tick_portfolio_review', 'pmo_portfolio_reviews_json', 'pmo_portfolio_review_decide'),
          'seams', jsonb_build_object('risk_source', 'pmo_risk_exposure_now', 'benefit_source', 'pmo_benefit_reviews_due', 'overrun', 'budget_source_not_merged')),
        'PMO path: the scheduled ticks and the allocation to settlement link (migration 9673).');
