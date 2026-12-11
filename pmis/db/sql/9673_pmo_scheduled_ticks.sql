-- 9673_pmo_scheduled_ticks: PMO bundle J-2, item 2d (the six scheduled ticks + the settlement link).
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
--   gate_due           — gate due dates, late and at-risk, from the due dates item 2d also adds.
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

CREATE TABLE IF NOT EXISTS public.pmo_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.sites(id),
  region_id integer NOT NULL,
  person_id uuid REFERENCES public.users(id),
  person_name text CHECK (person_name IS NULL OR char_length(btrim(person_name)) BETWEEN 1 AND 120),
  skill_code text NOT NULL CHECK (skill_code ~ '^[a-z0-9_]{2,30}$'),
  mode text NOT NULL CHECK (mode IN ('hours', 'percentages')),
  hours numeric(10,2) CHECK (hours IS NULL OR hours > 0),
  pct integer CHECK (pct IS NULL OR pct BETWEEN 1 AND 100),
  start_date date NOT NULL,
  end_date date NOT NULL CHECK (end_date >= start_date),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'committed', 'released', 'cancelled')),
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  decision_reason text CHECK (decision_reason IS NULL OR char_length(decision_reason) BETWEEN 3 AND 1000),
  version integer NOT NULL DEFAULT 1,
  requested_by uuid NOT NULL REFERENCES public.users(id),
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CHECK ((mode = 'hours' AND hours IS NOT NULL AND pct IS NULL) OR (mode = 'percentages' AND pct IS NOT NULL AND hours IS NULL)),
  CHECK (person_id IS NOT NULL OR person_name IS NOT NULL)
);

DO $$ BEGIN
  IF to_regtype('pmo_contract_state') IS NULL THEN
    CREATE TYPE pmo_contract_state AS ENUM ('draft', 'awarded', 'active', 'suspended', 'expired', 'renewal_pending', 'closed', 'terminated');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS pmo_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_ref text NOT NULL UNIQUE,
  title_en text NOT NULL,
  title_ar text,
  project_label text,
  site_id uuid REFERENCES sites (id) ON DELETE SET NULL,
  contractor_record_id uuid,
  contract_value numeric(19, 2) NOT NULL DEFAULT 0 CHECK (contract_value >= 0),
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  advance_amount numeric(19, 2) NOT NULL DEFAULT 0 CHECK (advance_amount >= 0),
  advance_record_id uuid,
  start_date date,
  end_date date,
  signed_date date,
  award_date date,
  state pmo_contract_state NOT NULL DEFAULT 'draft',
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  current_amendment_no int NOT NULL DEFAULT 0 CHECK (current_amendment_no >= 0),
  renewal_due_date date,
  auto_renewal boolean NOT NULL DEFAULT false,
  renewal_notice_days int CHECK (renewal_notice_days IS NULL OR renewal_notice_days BETWEEN 1 AND 365),
  renewal_terms text,
  closed_at timestamptz,
  closure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
  CHECK (renewal_due_date IS NULL OR end_date IS NULL OR renewal_due_date <= end_date),
  CHECK (state <> 'closed' OR closed_at IS NOT NULL),
  CHECK (state <> 'terminated' OR closed_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS pmo_contracts_site_idx ON pmo_contracts (site_id);
CREATE INDEX IF NOT EXISTS pmo_contracts_contractor_idx ON pmo_contracts (contractor_record_id);
CREATE INDEX IF NOT EXISTS pmo_contracts_state_idx ON pmo_contracts (state);
CREATE INDEX IF NOT EXISTS pmo_contracts_end_date_idx ON pmo_contracts (end_date);
CREATE INDEX IF NOT EXISTS pmo_contracts_renewal_idx ON pmo_contracts (renewal_due_date);

CREATE TABLE IF NOT EXISTS pmo_risk_exposure_snapshots (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_date   date NOT NULL,
  scope           text NOT NULL CHECK (scope IN ('portfolio', 'site')),
  site_id         uuid REFERENCES sites (id) ON UPDATE CASCADE,
  portfolio_id    uuid,
  risk_total      integer NOT NULL DEFAULT 0 CHECK (risk_total >= 0),
  open_total      integer NOT NULL DEFAULT 0 CHECK (open_total >= 0),
  total_exposure  integer NOT NULL DEFAULT 0 CHECK (total_exposure >= 0),
  critical_total  integer NOT NULL DEFAULT 0 CHECK (critical_total >= 0),
  high_total      integer NOT NULL DEFAULT 0 CHECK (high_total >= 0),
  medium_total    integer NOT NULL DEFAULT 0 CHECK (medium_total >= 0),
  low_total       integer NOT NULL DEFAULT 0 CHECK (low_total >= 0),
  top_risks       jsonb NOT NULL DEFAULT '[]'::jsonb,
  captured_by     uuid REFERENCES users (id) ON UPDATE CASCADE,
  captured_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope = 'site') = (site_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS pmo_risk_exposure_snapshots_day
  ON pmo_risk_exposure_snapshots (snapshot_date, scope,
    COALESCE(site_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(portfolio_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE TABLE IF NOT EXISTS pmo_ledger_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source      text NOT NULL CHECK (source IN ('invoice', 'advance', 'manual')),
  entry_ref   text NOT NULL CHECK (char_length(btrim(entry_ref)) BETWEEN 1 AND 200),
  entry_date  date NOT NULL,
  amount      numeric(19,2) NOT NULL CHECK (amount <> 0),
  currency    text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  description text CHECK (description IS NULL OR char_length(description) <= 1000),
  created_by  uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS pmo_ledger_entries_source_ref ON pmo_ledger_entries (source, entry_ref);
CREATE INDEX IF NOT EXISTS pmo_ledger_entries_date ON pmo_ledger_entries (entry_date DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS pmo_ledger_matches (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id          uuid NOT NULL REFERENCES pmo_ledger_entries (id) ON UPDATE CASCADE ON DELETE CASCADE,
  invoice_entity_id uuid NOT NULL,
  matched_amount    numeric(19,2) NOT NULL CHECK (matched_amount <> 0),
  currency          text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  note              text CHECK (note IS NULL OR char_length(note) <= 1000),
  created_by        uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS pmo_ledger_matches_entry_invoice ON pmo_ledger_matches (entry_id, invoice_entity_id);
CREATE INDEX IF NOT EXISTS pmo_ledger_matches_invoice ON pmo_ledger_matches (invoice_entity_id);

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
INSERT INTO public.pmo_ticks (code, name_en, name_ar) VALUES
  ('risk_snapshot', 'Risk snapshot', 'لقطة المخاطر'),
  ('contract_expiry', 'Contract expiry', 'انتهاء العقود'),
  ('allocation_expiry', 'Allocation expiry', 'انتهاء التخصيصات'),
  ('finance_overrun', 'Financial overrun', 'تجاوز مالي'),
  ('benefit_review_due', 'Benefit review due', 'مراجعة المنافع المستحقة'),
  ('gate_due', 'Gate due', 'استحقاق البوابات')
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
  allocation_id uuid NOT NULL UNIQUE REFERENCES public.pmo_allocations(id),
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
  gate_key text NOT NULL REFERENCES public.pmo_stage_gate_definitions(gate_key),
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

ALTER TABLE public.pmo_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.pmo_allocations FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.pmo_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_contracts FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.pmo_contracts FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.pmo_risk_exposure_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_risk_exposure_snapshots FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.pmo_risk_exposure_snapshots FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.pmo_ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_ledger_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.pmo_ledger_entries FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.pmo_ledger_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_ledger_matches FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.pmo_ledger_matches FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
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
DROP TRIGGER IF EXISTS pmo_settlement_alloc_trg ON public.pmo_allocations;
CREATE TRIGGER pmo_settlement_alloc_trg AFTER INSERT OR UPDATE OF status ON public.pmo_allocations
  FOR EACH ROW EXECUTE FUNCTION public.pmo_settlement_on_allocation();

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
  IF to_regproc('public.pmo_path_setting(text)') IS NULL THEN RETURN p_default; END IF;
  EXECUTE 'SELECT public.pmo_path_setting($1)' USING p_path INTO v;
  IF v IS NULL THEN RETURN p_default; END IF;
  RETURN coalesce((v)::text::int, p_default);
EXCEPTION WHEN OTHERS THEN RETURN p_default;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_tick_param_bool(p_path text, p_default boolean) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF to_regproc('public.pmo_path_setting(text)') IS NULL THEN RETURN p_default; END IF;
  EXECUTE 'SELECT public.pmo_path_setting($1)' USING p_path INTO v;
  IF v IS NULL THEN RETURN p_default; END IF;
  RETURN coalesce((v)::text::boolean, p_default);
EXCEPTION WHEN OTHERS THEN RETURN p_default;
END $$;

-- One snapshot row for one scope (a site, a portfolio, or the whole estate when the portfolio is
-- NULL). Replaces the same-day row so a re-run never duplicates.
CREATE OR REPLACE FUNCTION public.pmo_risk_snapshot_one(p_scope text, p_site_id uuid, p_portfolio_id uuid, p_now jsonb, p_actor uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d date := public.cal_today();
BEGIN
  DELETE FROM public.pmo_risk_exposure_snapshots
    WHERE snapshot_date = d AND scope = p_scope
      AND site_id IS NOT DISTINCT FROM p_site_id AND portfolio_id IS NOT DISTINCT FROM p_portfolio_id;
  INSERT INTO public.pmo_risk_exposure_snapshots
    (snapshot_date, scope, site_id, portfolio_id, risk_total, open_total, total_exposure,
     critical_total, high_total, medium_total, low_total, top_risks, captured_by)
  VALUES (d, p_scope, p_site_id, p_portfolio_id,
    coalesce((p_now ->> 'risk_total')::int, 0), coalesce((p_now ->> 'open_total')::int, 0),
    coalesce((p_now ->> 'total_exposure')::int, 0),
    coalesce((p_now -> 'by_band' ->> 'critical')::int, 0), coalesce((p_now -> 'by_band' ->> 'high')::int, 0),
    coalesce((p_now -> 'by_band' ->> 'medium')::int, 0), coalesce((p_now -> 'by_band' ->> 'low')::int, 0),
    coalesce(p_now -> 'top_risks', '[]'::jsonb), p_actor);
END $$;

-- Tick 1: the daily risk snapshot. Calls #3869's pmo_risk_exposure_now() per site and per portfolio
-- when it exists; until #3869 merges it journals 'risk_source_not_merged' and does nothing else.
CREATE OR REPLACE FUNCTION public.pmo_tick_risk_snapshot() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); s record; p record; now_ jsonb; n int := 0; pf int := 0;
BEGIN
  IF to_regproc('public.pmo_risk_exposure_now(uuid,uuid,integer[],integer)') IS NULL THEN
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
  IF to_regproc('public.pmo_benefit_reviews_due(date)') IS NULL THEN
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

-- Runs one tick. A disabled tick journals a skipped run and returns it; a tick whose source is not
-- merged yet journals a skipped run too. A tick that errors journals the error and returns it —
-- the daily job never dies on one tick.
CREATE OR REPLACE FUNCTION public.pmo_tick_run(p_code text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); t public.pmo_ticks%ROWTYPE; run_id uuid;
  result jsonb; run_status text;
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
    result := CASE p_code
      WHEN 'risk_snapshot' THEN public.pmo_tick_risk_snapshot()
      WHEN 'contract_expiry' THEN public.pmo_tick_contract_expiry()
      WHEN 'allocation_expiry' THEN public.pmo_tick_allocation_expiry()
      WHEN 'finance_overrun' THEN public.pmo_tick_finance_overrun()
      WHEN 'benefit_review_due' THEN public.pmo_tick_benefit_review_due()
      WHEN 'gate_due' THEN public.pmo_tick_gate_due()
    END;
    IF result IS NULL THEN RAISE EXCEPTION 'pmo tick run: no implementation for tick %', p_code; END IF;
    run_status := CASE WHEN result ->> 'status' = 'skipped' THEN 'skipped' ELSE 'done' END;
    UPDATE public.pmo_tick_runs SET status = run_status, finished_at = now(), result = result WHERE id = run_id;
    UPDATE public.pmo_ticks SET last_run_at = now(), last_result = result, updated_at = now() WHERE code = p_code;
    RETURN jsonb_build_object('tick', p_code, 'status', run_status, 'result', result);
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

-- The settlements, newest first, with the allocation they settle.
CREATE OR REPLACE FUNCTION public.pmo_settlements_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('settlements', coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'allocation_id', s.allocation_id, 'site_id', s.site_id, 'status', s.status,
      'amount', s.amount, 'currency', s.currency, 'settled_at', s.settled_at,
      'void_reason', s.void_reason, 'version', s.version, 'created_at', s.created_at,
      'allocation_status', a.status, 'allocation_skill', a.skill_code) ORDER BY s.created_at DESC), '[]'::jsonb))
  FROM public.pmo_settlements s JOIN public.pmo_allocations a ON a.id = s.allocation_id $$;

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
    'pmo_tick_benefit_review_due()', 'pmo_tick_gate_due()', 'pmo_tick_run(text)', 'pmo_tick_run_all()',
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
      'pmo_settlements_json()', 'pmo_reconciliation_runs_json()', 'pmo_settlement_settle(uuid,numeric,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_allocations, public.pmo_contracts, public.pmo_risk_exposure_snapshots, public.pmo_ledger_entries, public.pmo_ledger_matches, public.pmo_ticks, public.pmo_tick_runs, public.pmo_settlements, public.pmo_reconciliation_runs, public.pmo_gate_due_dates TO pmis_definer';
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_allocations, public.pmo_contracts, public.pmo_risk_exposure_snapshots, public.pmo_ledger_entries, public.pmo_ledger_matches, public.pmo_ticks, public.pmo_tick_runs, public.pmo_settlements, public.pmo_reconciliation_runs, public.pmo_gate_due_dates TO pmis_reset_owner';
END $$;

-- Data reset coverage (0152 pattern). The tick registry is configuration (KEEP); the snapshots, the
-- tick runs and the reconciliation runs are journals (LOG); allocations, contracts, settlements and
-- gate due dates are site data (DELETE); ledger entries and matches are financial records (DELETE).
-- Idempotent: a table already in the plan is left alone, so an owning PR's later patch is a no-op.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_ticks''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''pmo_ticks''');
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_risk_exposure_snapshots''' IN def) = 0 THEN
    IF position('''job_runs''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log list anchor was not found'; END IF;
    EXECUTE replace(def, '''job_runs''', '''job_runs'', ''pmo_risk_exposure_snapshots'', ''pmo_tick_runs'', ''pmo_reconciliation_runs''');
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_allocations''' IN def) = 0 THEN
    IF position('(''baseline_entries'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list anchor was not found'; END IF;
    EXECUTE replace(def, '(''baseline_entries'', ''delete''',
      '(''pmo_allocations'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_contracts'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_settlements'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_gate_due_dates'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_ledger_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_ledger_matches'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''baseline_entries'', ''delete''');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_path_ticks_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('pmo_allocations', 'pmo_contracts', 'pmo_risk_exposure_snapshots', 'pmo_ledger_entries', 'pmo_ledger_matches', 'pmo_ticks', 'pmo_tick_runs', 'pmo_settlements', 'pmo_reconciliation_runs', 'pmo_gate_due_dates'),
          'ticks', jsonb_build_array('risk_snapshot', 'contract_expiry', 'allocation_expiry', 'finance_overrun', 'benefit_review_due', 'gate_due'),
          'doors', jsonb_build_array('pmo_tick_run', 'pmo_tick_run_all', 'pmo_tick_set_enabled', 'pmo_ticks_json', 'pmo_gate_due_save', 'pmo_gate_due_status', 'pmo_settlement_settle', 'pmo_settlements_json', 'pmo_reconciliation_runs_json'),
          'seams', jsonb_build_object('risk_source', 'pmo_risk_exposure_now', 'benefit_source', 'pmo_benefit_reviews_due', 'overrun', 'budget_source_not_merged')),
        'PMO path: the six scheduled ticks and the allocation to settlement link (migration 9673).');
