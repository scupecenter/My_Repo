-- 9613_pmo07_finance (PMO-07 Finance, contract 0.15.9613): external funding, multi-currency, CapEx/OpEx, ledger reconciliation.
-- Mirror: db/sql/9613_pmo07_finance.sql (kept byte-identical).
--
-- WHAT THIS ADDS. Six tables, one setting and twenty doors. Nothing is rebuilt: the Finance hub (0406), the budgets
-- (0673) and the earned-value figures of the budget report (0.15.594) are reused as they are, and the budget report only
-- gains a cost class per line (the API change, not this migration). The PMO type is NOT stored here: it is the PMO-13
-- setting `pmo.type` (supportive, controlling, directive, strategic, default controlling); the finance settings reader
-- below reports it for display only, and every finance feature stays available in every type.
--   1. SETTING `pmo.finance`: base_currency (default LYD), match_tolerance_pct (0-100, default 5), require_invoice_match
--      (default true). Guarded key; read by pmo07_finance_settings_json, written by admin_set_pmo_finance (System Admin
--      or an all-regions delegate of `settings` edit, a reason, If-Match, audited as pmo_finance_update).
--   2. FUNDING: pmo_funding_sources (a funder from external_parties, a site, a contract register entity id as contract_ref
--      for PMO-12, a currency and a committed amount) and pmo_funding_disbursements (money received against a source).
--      Sources close, they are never removed; a disbursement only lands on an active source and is never dated in the future.
--   3. CURRENCY: pmo_fx_rates (one rate per currency pair per day; a superseded rate stays as history) with pmo07_fx_rate
--      (the latest rate on or before a date, else the reciprocal of the latest reverse rate, else NULL — never a guess)
--      and pmo07_fx_convert.
--   4. COST CLASS: pmo_budget_cost_class (CapEx or OpEx per budget line, scope site or party plus ref). The budget report
--      reads it; a line with no row is unclassified.
--   5. LEDGER: pmo_ledger_entries (one entry per source and reference; the amount is signed) and pmo_ledger_matches (an
--      entry matched to an invoice of the Invoices register, latest version, not Cancelled; the matched amount is in the
--      entry currency). A match is removed by deleting the match row only — nothing else is deleted.
-- All six tables have row-level security enabled with no policy: only the SECURITY DEFINER doors below reach them.
-- Amounts are numeric(19,2); rates are numeric(19,6). No grant, role or permission is widened.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS pmo_funding_sources (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  funder_party_id  uuid REFERENCES external_parties (id) ON UPDATE CASCADE,
  site_id          uuid REFERENCES sites (id) ON UPDATE CASCADE,
  contract_ref     uuid,
  contract_ref_basis text CHECK (contract_ref_basis IS NULL OR contract_ref_basis IN ('pmo_contract', 'contracts_register', 'unresolved_until_3867')),
  CHECK ((contract_ref IS NULL) = (contract_ref_basis IS NULL)),
  currency         text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  committed_amount numeric(19,2) NOT NULL CHECK (committed_amount >= 0),
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  notes            text CHECK (notes IS NULL OR char_length(notes) <= 2000),
  created_by       uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_funding_sources_site ON pmo_funding_sources (site_id, status);
CREATE INDEX IF NOT EXISTS pmo_funding_sources_funder ON pmo_funding_sources (funder_party_id, status);
ALTER TABLE pmo_funding_sources ENABLE ROW LEVEL SECURITY; -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, UPDATE ON pmo_funding_sources TO pmis_definer;

CREATE TABLE IF NOT EXISTS pmo_funding_disbursements (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id   uuid NOT NULL REFERENCES pmo_funding_sources (id) ON UPDATE CASCADE ON DELETE RESTRICT,
  amount      numeric(19,2) NOT NULL CHECK (amount > 0),
  currency    text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  received_date date NOT NULL,
  note        text CHECK (note IS NULL OR char_length(note) <= 1000),
  created_by  uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_funding_disbursements_source ON pmo_funding_disbursements (source_id, received_date DESC);
ALTER TABLE pmo_funding_disbursements ENABLE ROW LEVEL SECURITY; -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT ON pmo_funding_disbursements TO pmis_definer;

CREATE TABLE IF NOT EXISTS pmo_fx_rates (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_currency  text NOT NULL CHECK (from_currency ~ '^[A-Z]{3}$'),
  to_currency    text NOT NULL CHECK (to_currency ~ '^[A-Z]{3}$'),
  rate           numeric(19,6) NOT NULL CHECK (rate > 0),
  effective_date date NOT NULL,
  source         text CHECK (source IS NULL OR char_length(source) <= 200),
  created_by     uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (from_currency <> to_currency)
);
CREATE UNIQUE INDEX IF NOT EXISTS pmo_fx_rates_pair_day ON pmo_fx_rates (from_currency, to_currency, effective_date);
CREATE INDEX IF NOT EXISTS pmo_fx_rates_pair ON pmo_fx_rates (from_currency, to_currency, effective_date DESC);
ALTER TABLE pmo_fx_rates ENABLE ROW LEVEL SECURITY; -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, UPDATE ON pmo_fx_rates TO pmis_definer;

CREATE TABLE IF NOT EXISTS pmo_budget_cost_class (
  scope       text NOT NULL CHECK (scope IN ('site', 'party')),
  ref         uuid NOT NULL,
  cost_class  text NOT NULL CHECK (cost_class IN ('capex', 'opex')),
  updated_by  uuid REFERENCES users (id) ON UPDATE CASCADE,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, ref)
);
CREATE INDEX IF NOT EXISTS pmo_budget_cost_class_class ON pmo_budget_cost_class (cost_class, scope);
ALTER TABLE pmo_budget_cost_class ENABLE ROW LEVEL SECURITY; -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, UPDATE ON pmo_budget_cost_class TO pmis_definer;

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
ALTER TABLE pmo_ledger_entries ENABLE ROW LEVEL SECURITY; -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT ON pmo_ledger_entries TO pmis_definer;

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
ALTER TABLE pmo_ledger_matches ENABLE ROW LEVEL SECURITY; -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, DELETE ON pmo_ledger_matches TO pmis_definer;

-- ---------------------------------------------------------------------------
-- Setting: pmo.finance (the PMO type rides along for display only; PMO-13 owns it)
-- ---------------------------------------------------------------------------

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.finance', '{"base_currency": "LYD", "match_tolerance_pct": 5, "require_invoice_match": true}'::jsonb,
        'PMO finance (PMO-07): the base currency for converted totals, the ledger match tolerance in percent, and whether a ledger entry needs an invoice match.', now())
ON CONFLICT (key) DO NOTHING;

-- The settings of this item: only these keys, each in its range. All three are required on save.
CREATE OR REPLACE FUNCTION public.pmo07_finance_settings_validate(p jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; k text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('', 'invalid', 'An object.'))));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('base_currency', 'match_tolerance_pct', 'require_invoice_match') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF p -> 'base_currency' IS NULL OR (p ->> 'base_currency') !~ '^[A-Z]{3}$' THEN
    errs := errs || public.reg_err_item('/base_currency', 'invalid', 'A three-letter currency code.');
  END IF;
  IF p -> 'match_tolerance_pct' IS NULL OR (p ->> 'match_tolerance_pct') !~ '^[0-9]+(\.[0-9]+)?$'
     OR (p ->> 'match_tolerance_pct')::numeric < 0 OR (p ->> 'match_tolerance_pct')::numeric > 100 THEN
    errs := errs || public.reg_err_item('/match_tolerance_pct', 'out_of_range', 'A number from 0 to 100.');
  END IF;
  IF p -> 'require_invoice_match' IS NULL OR jsonb_typeof(p -> 'require_invoice_match') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/require_invoice_match', 'invalid', 'true or false.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
END $$;

-- The effective finance settings: the stored row wins per key, the defaults fill the rest. The PMO type is read
-- from the PMO-13 key `pmo.type` for display only and is never written here.
CREATE OR REPLACE FUNCTION public.pmo07_finance_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; t text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.finance';
  SELECT value #>> '{}' INTO t FROM public.settings WHERE key = 'pmo.type';
  IF t IS NULL OR t NOT IN ('supportive', 'controlling', 'directive', 'strategic') THEN t := 'controlling'; END IF;
  RETURN jsonb_build_object(
    'base_currency', coalesce(nullif(s.value ->> 'base_currency', ''), 'LYD'),
    'match_tolerance_pct', CASE WHEN (s.value ->> 'match_tolerance_pct') ~ '^[0-9]+(\.[0-9]+)?$' THEN (s.value ->> 'match_tolerance_pct')::numeric ELSE 5 END,
    'require_invoice_match', CASE WHEN jsonb_typeof(s.value -> 'require_invoice_match') = 'boolean' THEN (s.value ->> 'require_invoice_match')::boolean ELSE true END,
    'pmo_type', t,
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('pmo.finance'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Guarded write of the finance settings (System Admin or an all-regions delegate of `settings` edit, a reason,
-- If-Match, audited as pmo_finance_update with before and after).
CREATE OR REPLACE FUNCTION public.admin_set_pmo_finance(p_settings jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; clean jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.pmo07_finance_settings_validate(p_settings);
  clean := jsonb_build_object('base_currency', p_settings ->> 'base_currency',
    'match_tolerance_pct', (p_settings ->> 'match_tolerance_pct')::numeric,
    'require_invoice_match', (p_settings ->> 'require_invoice_match')::boolean);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.finance', clean, 'PMO finance (PMO-07): the base currency for converted totals, the ledger match tolerance in percent, and whether a ledger entry needs an invoice match.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.finance' FOR UPDATE;
  cur := public.pmo07_finance_settings_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur -> 'base_currency') = (clean -> 'base_currency')
     AND (cur -> 'match_tolerance_pct') = (clean -> 'match_tolerance_pct')
     AND (cur -> 'require_invoice_match') = (clean -> 'require_invoice_match') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The finance settings are already these.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.finance';
  res := public.pmo07_finance_settings_json();
  PERFORM public.log_audit_write('pmo_finance_update', 'setting', 'pmo.finance',
    jsonb_build_object('base_currency', cur -> 'base_currency', 'match_tolerance_pct', cur -> 'match_tolerance_pct', 'require_invoice_match', cur -> 'require_invoice_match'),
    jsonb_build_object('base_currency', res -> 'base_currency', 'match_tolerance_pct', res -> 'match_tolerance_pct', 'require_invoice_match', res -> 'require_invoice_match'), btrim(p_reason));
  RETURN res;
END $$;

-- ---------------------------------------------------------------------------
-- Currency: the latest rate on or before a date, else the reciprocal, else NULL (never a guess)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.pmo07_fx_rate(p_from text, p_to text, p_on date) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r numeric;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_on IS NULL THEN RETURN NULL; END IF;
  IF p_from = p_to THEN RETURN 1; END IF;
  SELECT rate INTO r FROM public.pmo_fx_rates
  WHERE from_currency = p_from AND to_currency = p_to AND effective_date <= p_on
  ORDER BY effective_date DESC LIMIT 1;
  IF r IS NOT NULL THEN RETURN r; END IF;
  SELECT rate INTO r FROM public.pmo_fx_rates
  WHERE from_currency = p_to AND to_currency = p_from AND effective_date <= p_on
  ORDER BY effective_date DESC LIMIT 1;
  IF r IS NOT NULL AND r <> 0 THEN RETURN round(1 / r, 6); END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.pmo07_fx_convert(p_amount numeric, p_from text, p_to text, p_on date) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r numeric;
BEGIN
  IF p_amount IS NULL OR p_from IS NULL OR p_to IS NULL OR p_on IS NULL THEN RETURN NULL; END IF;
  IF p_from = p_to THEN RETURN round(p_amount, 2); END IF;
  SELECT rate INTO r FROM public.pmo_fx_rates
  WHERE from_currency = p_from AND to_currency = p_to AND effective_date <= p_on
  ORDER BY effective_date DESC LIMIT 1;
  IF r IS NOT NULL THEN RETURN round(p_amount * r, 2); END IF;
  -- Reciprocal conversion divides by the stored reverse rate: multiplying by a rounded reciprocal
  -- (round(1 / r, 6)) loses whole cents on large amounts, so it is never used for money.
  SELECT rate INTO r FROM public.pmo_fx_rates
  WHERE from_currency = p_to AND to_currency = p_from AND effective_date <= p_on
  ORDER BY effective_date DESC LIMIT 1;
  IF r IS NOT NULL AND r <> 0 THEN RETURN round(p_amount / r, 2); END IF;
  RETURN NULL;
END $$;

-- One funding source as the API returns it, with its disbursed, remaining and converted totals. A converted
-- total is NULL when any rate it needs is missing, and rates_missing says so; nothing is ever guessed.
CREATE OR REPLACE FUNCTION public.pmo07_funding_row(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE base_cur text; row jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  base_cur := (public.pmo07_finance_settings_json() ->> 'base_currency');
  SELECT jsonb_build_object(
      'id', s.id, 'name', s.name, 'funder_party_id', s.funder_party_id,
      'funder_name', p.name, 'site_id', s.site_id, 'site_code', st.site_code, 'site_name', st.name,
      'contract_ref', s.contract_ref, 'contract_ref_basis', s.contract_ref_basis, 'currency', s.currency,
      'committed_amount', s.committed_amount,
      'committed_base', public.pmo07_fx_convert(s.committed_amount, s.currency, base_cur, current_date),
      'disbursed', CASE WHEN coalesce(a.miss_source, false) THEN NULL ELSE coalesce(a.disbursed, 0) END,
      'disbursed_base', CASE WHEN coalesce(a.miss_base, false) THEN NULL ELSE coalesce(a.disbursed_base, 0) END,
      'remaining', CASE WHEN coalesce(a.miss_source, false) THEN NULL ELSE s.committed_amount - coalesce(a.disbursed, 0) END,
      'remaining_base', CASE WHEN coalesce(a.miss_source, false) OR coalesce(a.miss_base, false)
                              OR public.pmo07_fx_convert(s.committed_amount, s.currency, base_cur, current_date) IS NULL
                             THEN NULL
                             ELSE public.pmo07_fx_convert(s.committed_amount, s.currency, base_cur, current_date) - coalesce(a.disbursed_base, 0) END,
      'rates_missing', coalesce(a.miss_source, false) OR coalesce(a.miss_base, false)
                       OR public.pmo07_fx_convert(s.committed_amount, s.currency, base_cur, current_date) IS NULL,
      'disbursements', coalesce(a.n, 0),
      'status', s.status, 'notes', s.notes, 'created_at', s.created_at, 'updated_at', s.updated_at)
    INTO row
  FROM public.pmo_funding_sources s
  LEFT JOIN public.external_parties p ON p.id = s.funder_party_id
  LEFT JOIN public.sites st ON st.id = s.site_id
  LEFT JOIN (
    SELECT d.source_id, count(*) AS n,
           bool_or(public.pmo07_fx_convert(d.amount, d.currency, s2.currency, d.received_date) IS NULL) AS miss_source,
           -- Base totals convert through the source currency (disbursement -> source -> base):
           -- conversion is direct or reciprocal only, never chained inside pmo07_fx_convert itself,
           -- so a EUR disbursement on a USD source with a LYD base still totals exactly.
           bool_or(public.pmo07_fx_convert(public.pmo07_fx_convert(d.amount, d.currency, s2.currency, d.received_date), s2.currency, base_cur, d.received_date) IS NULL) AS miss_base,
           sum(public.pmo07_fx_convert(d.amount, d.currency, s2.currency, d.received_date)) AS disbursed,
           sum(public.pmo07_fx_convert(public.pmo07_fx_convert(d.amount, d.currency, s2.currency, d.received_date), s2.currency, base_cur, d.received_date)) AS disbursed_base
    FROM public.pmo_funding_disbursements d JOIN public.pmo_funding_sources s2 ON s2.id = d.source_id
    GROUP BY d.source_id
  ) a ON a.source_id = s.id
  WHERE s.id = p_id;
  IF row IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This funding source does not exist.')); END IF;
  RETURN row;
END $$;

-- All funding sources, with their totals (200-row cap, newest first).
CREATE OR REPLACE FUNCTION public.pmo07_funding_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE base_cur text; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  base_cur := (public.pmo07_finance_settings_json() ->> 'base_currency');
  SELECT jsonb_build_object('base_currency', base_cur,
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL),
    'sources', coalesce(jsonb_agg(public.pmo07_funding_row(s.id) ORDER BY s.created_at DESC), '[]'::jsonb))
    INTO res
  FROM (SELECT id, created_at FROM public.pmo_funding_sources ORDER BY created_at DESC LIMIT 200) s;
  RETURN res;
END $$;

-- Solid contract reference (P0-9): contract_ref is a uuid, never free text. It must resolve to a
-- PMO contract (#3867 pmo_contracts) when that carrier is merged, else to a live contracts-register
-- entity when that register exists, else it is stored with basis 'unresolved_until_3867' and the
-- conditional FK below binds it once pmo_contracts lands. A non-uuid or unresolvable ref is refused.
CREATE OR REPLACE FUNCTION public.pmo07_contract_ref_basis(p_ref uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_ref IS NULL THEN RETURN NULL; END IF;
  IF to_regclass('public.pmo_contracts') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.pmo_contracts c WHERE c.id = p_ref) THEN RETURN 'pmo_contract'; END IF;
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/contract_ref', 'not_found', 'No PMO contract with this id.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'contractors') THEN
    IF EXISTS (SELECT 1 FROM public.register_records r
                WHERE r.register_key = 'contractors' AND r.entity_id = p_ref AND r.is_current AND r.state <> 'voided') THEN
      RETURN 'contracts_register';
    END IF;
  END IF;
  RETURN 'unresolved_until_3867';
END $$;

DO $g$ BEGIN
  IF to_regclass('public.pmo_contracts') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_funding_sources_contract_fk') THEN
    ALTER TABLE public.pmo_funding_sources
      ADD CONSTRAINT pmo_funding_sources_contract_fk FOREIGN KEY (contract_ref)
      REFERENCES public.pmo_contracts (id) ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
END $g$;

-- Create a funding source (System Admin or an all-regions delegate of `settings` edit, a reason, audited).
CREATE OR REPLACE FUNCTION public.pmo07_funding_create(p_name text, p_funder uuid, p_site uuid, p_contract_ref text, p_currency text, p_committed numeric, p_notes text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nm text := btrim(coalesce(p_name, '')); cr_text text := nullif(btrim(coalesce(p_contract_ref, '')), ''); cr uuid; cr_basis text; nt text := nullif(btrim(coalesce(p_notes, '')), ''); id uuid;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF char_length(nm) < 1 OR char_length(nm) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/name', 'invalid', 'A name of 1 to 200 characters.')));
  END IF;
  IF p_funder IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.external_parties WHERE external_parties.id = p_funder) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/funder_party_id', 'not_found', 'No contractor or supplier with this id.')));
  END IF;
  IF p_site IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites WHERE sites.id = p_site) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/site_id', 'not_found', 'No site with this id.')));
  END IF;
  IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/currency', 'invalid', 'A three-letter currency code.')));
  END IF;
  IF p_committed IS NULL OR p_committed < 0 OR p_committed > 1000000000000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/committed_amount', 'out_of_range', 'A number from 0 to 1e12.')));
  END IF;
  IF nt IS NOT NULL AND char_length(nt) > 2000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/notes', 'too_long', 'Up to 2000 characters.')));
  END IF;
  IF cr_text IS NOT NULL THEN
    IF cr_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contract_ref', 'invalid', 'A contract id (uuid), never free text.')));
    END IF;
    cr := cr_text::uuid;
    cr_basis := public.pmo07_contract_ref_basis(cr);
  END IF;
  INSERT INTO public.pmo_funding_sources (name, funder_party_id, site_id, contract_ref, contract_ref_basis, currency, committed_amount, notes, created_by)
  VALUES (nm, p_funder, p_site, cr, cr_basis, p_currency, round(p_committed, 2), nt, public.app_actor()) RETURNING pmo_funding_sources.id INTO id;
  PERFORM public.log_audit_write('pmo_funding_source_created', 'pmo_funding_source', id::text, NULL, public.pmo07_funding_row(id), btrim(p_reason));
  RETURN public.pmo07_funding_row(id);
END $$;

-- Close or reopen a funding source, or change its notes (System Admin or an all-regions delegate, a reason, audited).
-- A source is never removed: closing is the way it stops receiving money.
CREATE OR REPLACE FUNCTION public.pmo07_funding_update(p_id uuid, p_status text, p_notes text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE prev jsonb; nt text := nullif(btrim(coalesce(p_notes, '')), '');
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_status IS NULL OR p_status NOT IN ('active', 'closed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'active or closed.')));
  END IF;
  IF nt IS NOT NULL AND char_length(nt) > 2000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/notes', 'too_long', 'Up to 2000 characters.')));
  END IF;
  PERFORM 1 FROM public.pmo_funding_sources WHERE pmo_funding_sources.id = p_id FOR UPDATE;
  PERFORM 1 FROM public.pmo_funding_sources WHERE pmo_funding_sources.id = p_id FOR UPDATE;
  SELECT public.pmo07_funding_row(p_id) INTO prev;
  UPDATE public.pmo_funding_sources
  SET status = p_status, notes = CASE WHEN p_notes IS NULL THEN notes ELSE nt END,
      updated_at = clock_timestamp()
  WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_funding_source_updated', 'pmo_funding_source', p_id::text, prev, public.pmo07_funding_row(p_id), btrim(p_reason));
  RETURN public.pmo07_funding_row(p_id);
END $$;

-- Record money received against an active source (System Admin or an all-regions delegate, a reason, audited).
CREATE OR REPLACE FUNCTION public.pmo07_disbursement_add(p_source uuid, p_amount numeric, p_currency text, p_received date, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st text; nt text := nullif(btrim(coalesce(p_note, '')), ''); id uuid;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT status INTO st FROM public.pmo_funding_sources WHERE pmo_funding_sources.id = p_source FOR UPDATE;
  IF st IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This funding source does not exist.')); END IF;
  IF st <> 'active' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/source_id', 'closed', 'A closed source takes no more money.')));
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > 1000000000000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/amount', 'out_of_range', 'A number above 0 and up to 1e12.')));
  END IF;
  IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/currency', 'invalid', 'A three-letter currency code.')));
  END IF;
  IF p_received IS NULL OR p_received > current_date THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/received_date', 'invalid', 'A date up to today.')));
  END IF;
  IF nt IS NOT NULL AND char_length(nt) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/note', 'too_long', 'Up to 1000 characters.')));
  END IF;
  INSERT INTO public.pmo_funding_disbursements (source_id, amount, currency, received_date, note, created_by)
  VALUES (p_source, round(p_amount, 2), p_currency, p_received, nt, public.app_actor()) RETURNING pmo_funding_disbursements.id INTO id;
  PERFORM public.log_audit_write('pmo_funding_disbursement_added', 'pmo_funding_disbursement', id::text, NULL,
    jsonb_build_object('id', id, 'source_id', p_source, 'amount', round(p_amount, 2), 'currency', p_currency, 'received_date', p_received, 'note', nt), btrim(p_reason));
  RETURN public.pmo07_funding_row(p_source);
END $$;

-- All FX rates, newest first (200-row cap).
CREATE OR REPLACE FUNCTION public.pmo07_fx_rates_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'from_currency', from_currency, 'to_currency', to_currency,
    'rate', rate, 'effective_date', effective_date, 'source', source, 'created_at', created_at)
    ORDER BY effective_date DESC, created_at DESC), '[]'::jsonb) INTO res
  FROM (SELECT * FROM public.pmo_fx_rates ORDER BY effective_date DESC, created_at DESC LIMIT 200) r;
  RETURN jsonb_build_object('rates', res,
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Add or replace the rate of one pair on one day (System Admin or an all-regions delegate, a reason, audited).
-- A superseded rate stays as history: only the row for its own day is replaced.
CREATE OR REPLACE FUNCTION public.pmo07_fx_rate_upsert(p_from text, p_to text, p_rate numeric, p_effective date, p_source text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE src text := nullif(btrim(coalesce(p_source, '')), ''); id uuid; prev jsonb; r numeric := round(p_rate, 6);
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_from IS NULL OR p_from !~ '^[A-Z]{3}$' OR p_to IS NULL OR p_to !~ '^[A-Z]{3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/from_currency', 'invalid', 'Two three-letter currency codes.')));
  END IF;
  IF p_from = p_to THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to_currency', 'invalid', 'The two currencies differ.')));
  END IF;
  IF p_rate IS NULL OR p_rate <= 0 OR p_rate > 1000000 OR r <= 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rate', 'out_of_range', 'A number above 0 and up to 1e6.')));
  END IF;
  IF p_effective IS NULL OR p_effective > current_date THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/effective_date', 'invalid', 'A date up to today.')));
  END IF;
  IF src IS NOT NULL AND char_length(src) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/source', 'too_long', 'Up to 200 characters.')));
  END IF;
  SELECT jsonb_build_object('id', r.id, 'from_currency', r.from_currency, 'to_currency', r.to_currency, 'rate', r.rate,
    'effective_date', r.effective_date, 'source', r.source, 'created_at', r.created_at)
    INTO prev FROM public.pmo_fx_rates r
  WHERE r.from_currency = p_from AND r.to_currency = p_to AND r.effective_date = p_effective;
  INSERT INTO public.pmo_fx_rates (from_currency, to_currency, rate, effective_date, source, created_by)
  VALUES (p_from, p_to, r, p_effective, src, public.app_actor())
  ON CONFLICT (from_currency, to_currency, effective_date)
  DO UPDATE SET rate = EXCLUDED.rate, source = EXCLUDED.source, created_by = EXCLUDED.created_by, created_at = now()
  RETURNING pmo_fx_rates.id INTO id;
  PERFORM public.log_audit_write('pmo_fx_rate_upserted', 'pmo_fx_rate', id::text, prev,
    jsonb_build_object('id', id, 'from_currency', p_from, 'to_currency', p_to, 'rate', r, 'effective_date', p_effective, 'source', src), btrim(p_reason));
  RETURN jsonb_build_object('id', id, 'from_currency', p_from, 'to_currency', p_to, 'rate', r,
    'effective_date', p_effective, 'source', src);
END $$;

-- All cost classes (scope, ref, class).
CREATE OR REPLACE FUNCTION public.pmo07_cost_classes_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('scope', scope, 'ref', ref, 'cost_class', cost_class,
    'updated_at', updated_at, 'updated_by', updated_by) ORDER BY scope, ref), '[]'::jsonb) INTO res
  FROM public.pmo_budget_cost_class;
  RETURN jsonb_build_object('classes', res,
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

-- Set the cost class of one budget line (System Admin or an all-regions delegate, a reason, audited).
-- A line with no row is unclassified; changing the class never touches the budget itself.
CREATE OR REPLACE FUNCTION public.pmo07_cost_class_set(p_scope text, p_ref uuid, p_cost_class text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE prev jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_scope IS NULL OR p_scope NOT IN ('site', 'party') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'site or party.')));
  END IF;
  IF p_ref IS NULL OR (p_scope = 'site' AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_ref))
     OR (p_scope = 'party' AND NOT EXISTS (SELECT 1 FROM public.external_parties WHERE id = p_ref)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/ref', 'not_found', 'No site or contractor with this id.')));
  END IF;
  IF p_cost_class IS NULL OR p_cost_class NOT IN ('capex', 'opex') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/cost_class', 'invalid', 'capex or opex.')));
  END IF;
  SELECT jsonb_build_object('scope', scope, 'ref', ref, 'cost_class', cost_class) INTO prev
  FROM public.pmo_budget_cost_class WHERE scope = p_scope AND ref = p_ref;
  INSERT INTO public.pmo_budget_cost_class (scope, ref, cost_class, updated_by, updated_at)
  VALUES (p_scope, p_ref, p_cost_class, public.app_actor(), now())
  ON CONFLICT (scope, ref) DO UPDATE SET cost_class = EXCLUDED.cost_class, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('pmo_budget_cost_class_set', 'pmo_budget_cost_class', p_scope || ':' || p_ref::text, prev,
    jsonb_build_object('scope', p_scope, 'ref', p_ref, 'cost_class', p_cost_class), btrim(p_reason));
  RETURN jsonb_build_object('scope', p_scope, 'ref', p_ref, 'cost_class', p_cost_class);
END $$;

-- ---------------------------------------------------------------------------
-- Ledger: entries, their derived match status, matching against invoices, reconciliation
-- ---------------------------------------------------------------------------

-- One ledger entry as the API returns it: the matched total and count, and the status derived from them.
-- matched: the matched total reaches the entry amount within the finance tolerance; partial: some but not that
-- much; unmatched: nothing matched. A zero entry counts as matched.
CREATE OR REPLACE FUNCTION public.pmo07_ledger_entry_row(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE tol numeric; row jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  tol := (public.pmo07_finance_settings_json() ->> 'match_tolerance_pct')::numeric;
  SELECT jsonb_build_object(
      'id', e.id, 'source', e.source, 'entry_ref', e.entry_ref, 'entry_date', e.entry_date,
      'amount', e.amount, 'currency', e.currency, 'description', e.description,
      'matched_total', coalesce(m.total, 0), 'matched_count', coalesce(m.n, 0),
      'status', CASE WHEN e.amount = 0 THEN 'matched'
                     WHEN coalesce(m.total, 0) = 0 THEN 'unmatched'
                     WHEN abs(coalesce(m.total, 0)) >= abs(e.amount) - abs(e.amount) * tol / 100 THEN 'matched'
                     ELSE 'partial' END,
      'matches', coalesce(m.rows, '[]'::jsonb),
      'created_at', e.created_at)
    INTO row
  FROM public.pmo_ledger_entries e
  LEFT JOIN (
    SELECT entry_id, count(*) AS n, sum(matched_amount) AS total,
           jsonb_agg(jsonb_build_object('id', id, 'invoice_entity_id', invoice_entity_id,
             'matched_amount', matched_amount, 'currency', currency, 'note', note, 'created_at', created_at)
             ORDER BY created_at) AS rows
    FROM public.pmo_ledger_matches GROUP BY entry_id
  ) m ON m.entry_id = e.id
  WHERE e.id = p_id;
  IF row IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This ledger entry does not exist.')); END IF;
  RETURN row;
END $$;

-- Ledger entries with their derived status (200-row cap, newest first). p_status filters to one status.
CREATE OR REPLACE FUNCTION public.pmo07_ledger_json(p_status text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE tol numeric; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status IS NOT NULL AND p_status NOT IN ('matched', 'partial', 'unmatched') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'matched, partial or unmatched.')));
  END IF;
  tol := (public.pmo07_finance_settings_json() ->> 'match_tolerance_pct')::numeric;
  WITH st AS (
    SELECT e.id,
      CASE WHEN e.amount = 0 THEN 'matched'
           WHEN coalesce(m.total, 0) = 0 THEN 'unmatched'
           WHEN abs(coalesce(m.total, 0)) >= abs(e.amount) - abs(e.amount) * tol / 100 THEN 'matched'
           ELSE 'partial' END AS status
    FROM public.pmo_ledger_entries e
    LEFT JOIN (SELECT entry_id, sum(matched_amount) AS total FROM public.pmo_ledger_matches GROUP BY entry_id) m
      ON m.entry_id = e.id
  )
  SELECT jsonb_build_object(
      'base_currency', (public.pmo07_finance_settings_json() ->> 'base_currency'),
      'match_tolerance_pct', tol,
      'require_invoice_match', (public.pmo07_finance_settings_json() ->> 'require_invoice_match')::boolean,
      'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL),
      'count', (SELECT count(*) FROM st WHERE p_status IS NULL OR status = p_status),
      'entries', coalesce(jsonb_agg(public.pmo07_ledger_entry_row(s.id) ORDER BY s.entry_date DESC, s.created_at DESC), '[]'::jsonb))
    INTO res
  FROM (SELECT e.id, e.entry_date, e.created_at FROM public.pmo_ledger_entries e
        JOIN st ON st.id = e.id WHERE p_status IS NULL OR st.status = p_status
        ORDER BY e.entry_date DESC, e.created_at DESC LIMIT 200) s;
  RETURN res;
END $$;

-- Add a ledger entry (System Admin or an all-regions delegate, a reason, audited).
CREATE OR REPLACE FUNCTION public.pmo07_ledger_entry_add(p_source text, p_entry_ref text, p_entry_date date, p_amount numeric, p_currency text, p_description text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rf text := btrim(coalesce(p_entry_ref, '')); ds text := nullif(btrim(coalesce(p_description, '')), ''); id uuid;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_source IS NULL OR p_source NOT IN ('invoice', 'advance', 'manual') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/source', 'invalid', 'invoice, advance or manual.')));
  END IF;
  IF char_length(rf) < 1 OR char_length(rf) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/entry_ref', 'invalid', 'A reference of 1 to 200 characters.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_ledger_entries WHERE source = p_source AND entry_ref = rf) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/entry_ref', 'duplicate', 'One entry per source and reference.')));
  END IF;
  IF p_entry_date IS NULL OR p_entry_date > current_date THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/entry_date', 'invalid', 'A date up to today.')));
  END IF;
  IF p_amount IS NULL OR p_amount = 0 OR p_amount < -1000000000000 OR p_amount > 1000000000000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/amount', 'out_of_range', 'A number other than 0, up to 1e12 in size.')));
  END IF;
  IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/currency', 'invalid', 'A three-letter currency code.')));
  END IF;
  IF ds IS NOT NULL AND char_length(ds) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/description', 'too_long', 'Up to 1000 characters.')));
  END IF;
  INSERT INTO public.pmo_ledger_entries (source, entry_ref, entry_date, amount, currency, description, created_by)
  VALUES (p_source, rf, p_entry_date, round(p_amount, 2), p_currency, ds, public.app_actor()) RETURNING pmo_ledger_entries.id INTO id;
  PERFORM public.log_audit_write('pmo_ledger_entry_added', 'pmo_ledger_entry', id::text, NULL, public.pmo07_ledger_entry_row(id), btrim(p_reason));
  RETURN public.pmo07_ledger_entry_row(id);
END $$;

-- Match a ledger entry to an invoice (System Admin or an all-regions delegate, a reason, audited).
-- The matched amount is in the entry currency. The invoice must be current and not Cancelled; the matched
-- amount follows the sign of the entry and the matched total never passes the entry amount; when
-- require_invoice_match is on, the matched amount must equal the invoice amount converted to the entry
-- currency within the tolerance, and a missing rate refuses the match with missing_rate.
CREATE OR REPLACE FUNCTION public.pmo07_ledger_match(p_entry uuid, p_invoice_entity uuid, p_amount numeric, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ent public.pmo_ledger_entries%ROWTYPE; inv jsonb; inv_state text; inv_amt numeric; inv_cur text;
        inv_date date; converted numeric; tol numeric; req boolean; have numeric; nt text := nullif(btrim(coalesce(p_note, '')), ''); id uuid;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  -- Serialize matches on one entry with a transaction advisory lock: the definer has no UPDATE
  -- grant on the (immutable) entries table, so SELECT ... FOR UPDATE would be permission denied.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_entry::text, 9613));
  SELECT * INTO ent FROM public.pmo_ledger_entries WHERE pmo_ledger_entries.id = p_entry;
  IF ent.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This ledger entry does not exist.')); END IF;
  IF p_invoice_entity IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/invoice_entity_id', 'invalid', 'An invoice.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_ledger_matches WHERE entry_id = p_entry AND invoice_entity_id = p_invoice_entity) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/invoice_entity_id', 'duplicate', 'This invoice is already matched to this entry.')));
  END IF;
  SELECT r.data INTO inv FROM public.register_records r
  WHERE r.entity_id = p_invoice_entity AND r.register_key = 'invoices'
    AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.entity_id = r.entity_id AND n.version_no > r.version_no);
  IF inv IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This invoice is not available.')); END IF;
  inv_state := coalesce(inv ->> 'invoice_state', '');
  IF inv_state = 'Cancelled' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/invoice_entity_id', 'cancelled', 'A cancelled invoice cannot be matched.')));
  END IF;
  IF nullif(inv ->> 'amount', '') IS NULL OR (inv ->> 'amount') !~ '^-?[0-9]+(\.[0-9]+)?$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/invoice_entity_id', 'amount_unreadable', 'The invoice amount cannot be read.')));
  END IF;
  inv_amt := (inv ->> 'amount')::numeric;
  inv_cur := coalesce(nullif((SELECT value ->> 'currency' FROM public.settings WHERE key = 'finance.budgets'), ''), 'LYD');
  inv_date := CASE WHEN nullif(inv ->> 'received_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (inv ->> 'received_date')::date ELSE ent.entry_date END;
  converted := public.pmo07_fx_convert(inv_amt, inv_cur, ent.currency, inv_date);
  tol := (public.pmo07_finance_settings_json() ->> 'match_tolerance_pct')::numeric;
  req := (public.pmo07_finance_settings_json() ->> 'require_invoice_match')::boolean;
  IF p_amount IS NULL OR p_amount = 0 OR (p_amount > 0) <> (ent.amount > 0) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/amount', 'invalid', 'A number other than 0, with the sign of the entry.')));
  END IF;
  SELECT coalesce(sum(matched_amount), 0) INTO have FROM public.pmo_ledger_matches WHERE entry_id = p_entry;
  IF abs(have + p_amount) > abs(ent.amount) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/amount', 'exceeds_entry', 'The matched total cannot pass the entry amount.')));
  END IF;
  IF req THEN
    IF converted IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/amount', 'missing_rate', 'No rate converts the invoice amount to the entry currency.')));
    END IF;
    IF abs(abs(p_amount) - abs(converted)) > abs(converted) * tol / 100 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/amount', 'over_tolerance', 'The matched amount differs from the invoice amount by more than the tolerance.')));
    END IF;
  END IF;
  IF nt IS NOT NULL AND char_length(nt) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/note', 'too_long', 'Up to 1000 characters.')));
  END IF;
  INSERT INTO public.pmo_ledger_matches (entry_id, invoice_entity_id, matched_amount, currency, note, created_by)
  VALUES (p_entry, p_invoice_entity, round(p_amount, 2), ent.currency, nt, public.app_actor()) RETURNING pmo_ledger_matches.id INTO id;
  PERFORM public.log_audit_write('pmo_ledger_match_created', 'pmo_ledger_match', id::text, NULL,
    jsonb_build_object('id', id, 'entry_id', p_entry, 'invoice_entity_id', p_invoice_entity,
      'matched_amount', round(p_amount, 2), 'currency', ent.currency, 'note', nt), btrim(p_reason));
  RETURN public.pmo07_ledger_entry_row(p_entry);
END $$;

-- Remove a match (System Admin or an all-regions delegate, a reason, audited). Only the match row goes:
-- the entry and the invoice stay exactly as they were.
CREATE OR REPLACE FUNCTION public.pmo07_ledger_unmatch(p_match uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m public.pmo_ledger_matches%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO m FROM public.pmo_ledger_matches WHERE id = p_match;
  IF m.id IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This match does not exist.')); END IF;
  DELETE FROM public.pmo_ledger_matches WHERE id = p_match;
  PERFORM public.log_audit_write('pmo_ledger_match_removed', 'pmo_ledger_match', p_match::text,
    jsonb_build_object('id', m.id, 'entry_id', m.entry_id, 'invoice_entity_id', m.invoice_entity_id,
      'matched_amount', m.matched_amount, 'currency', m.currency, 'note', m.note), NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', p_match, 'entry_id', m.entry_id, 'removed', true);
END $$;

-- Reconciliation as of a date (default today): counts and amounts per currency, the totals, and the
-- unmatched entries (50-row cap). The API gates this on the Invoices register regions.
CREATE OR REPLACE FUNCTION public.pmo07_ledger_reconciliation(p_as_of date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE as_of date := coalesce(p_as_of, current_date); tol numeric; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  tol := (public.pmo07_finance_settings_json() ->> 'match_tolerance_pct')::numeric;
  WITH st AS (
    SELECT e.id, e.currency, e.amount, e.entry_date, e.entry_ref,
      CASE WHEN e.amount = 0 THEN 'matched'
           WHEN coalesce(m.total, 0) = 0 THEN 'unmatched'
           WHEN abs(coalesce(m.total, 0)) >= abs(e.amount) - abs(e.amount) * tol / 100 THEN 'matched'
           ELSE 'partial' END AS status,
      coalesce(m.total, 0) AS matched_total
    FROM public.pmo_ledger_entries e
    LEFT JOIN (SELECT entry_id, sum(matched_amount) AS total FROM public.pmo_ledger_matches GROUP BY entry_id) m
      ON m.entry_id = e.id
    WHERE e.entry_date <= as_of
  ),
  per_cur AS (
    SELECT currency, count(*) AS entries,
           count(*) FILTER (WHERE status = 'matched') AS matched,
           count(*) FILTER (WHERE status = 'partial') AS partial,
           count(*) FILTER (WHERE status = 'unmatched') AS unmatched,
           coalesce(sum(amount), 0) AS total_amount,
           coalesce(sum(matched_total), 0) AS matched_amount,
           coalesce(sum(amount), 0) - coalesce(sum(matched_total), 0) AS unmatched_amount
    FROM st GROUP BY currency
  )
  SELECT jsonb_build_object(
      'as_of', as_of,
      'base_currency', (public.pmo07_finance_settings_json() ->> 'base_currency'),
      'match_tolerance_pct', tol,
      'require_invoice_match', (public.pmo07_finance_settings_json() ->> 'require_invoice_match')::boolean,
      'by_currency', coalesce((SELECT jsonb_agg(jsonb_build_object('currency', currency, 'entries', entries,
        'matched', matched, 'partial', partial, 'unmatched', unmatched, 'total_amount', total_amount,
        'matched_amount', matched_amount, 'unmatched_amount', unmatched_amount) ORDER BY currency) FROM per_cur), '[]'::jsonb),
      'totals', jsonb_build_object('entries', (SELECT count(*) FROM st),
        'matched', (SELECT count(*) FROM st WHERE status = 'matched'),
        'partial', (SELECT count(*) FROM st WHERE status = 'partial'),
        'unmatched', (SELECT count(*) FROM st WHERE status = 'unmatched')),
      'unmatched_entries', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'entry_ref', entry_ref,
        'entry_date', entry_date, 'amount', amount, 'currency', currency) ORDER BY entry_date DESC) FROM
        (SELECT * FROM st WHERE status = 'unmatched' ORDER BY entry_date DESC LIMIT 50) u), '[]'::jsonb))
    INTO res;
  RETURN res;
END $$;

-- The finance setting key is guarded against direct writes, like finance.budgets (0673).
DROP TRIGGER IF EXISTS b_settings_pmo_finance ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_finance_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_finance_delete ON settings;
CREATE TRIGGER b_settings_pmo_finance BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.finance') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_finance_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.finance' OR NEW.key = 'pmo.finance') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_finance_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.finance') EXECUTE FUNCTION settings_guarded_keys();

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'pmo07_finance_settings_validate(jsonb)',
    'pmo07_finance_settings_json()',
    'admin_set_pmo_finance(jsonb,text,integer)',
    'pmo07_fx_rate(text,text,date)',
    'pmo07_fx_convert(numeric,text,text,date)',
    'pmo07_funding_row(uuid)',
    'pmo07_funding_json()',
    'pmo07_funding_create(text,uuid,uuid,text,text,numeric,text,text)',
    'pmo07_funding_update(uuid,text,text,text)',
    'pmo07_disbursement_add(uuid,numeric,text,date,text,text)',
    'pmo07_fx_rates_json()',
    'pmo07_fx_rate_upsert(text,text,numeric,date,text,text)',
    'pmo07_cost_classes_json()',
    'pmo07_cost_class_set(text,uuid,text,text)',
    'pmo07_ledger_entry_row(uuid)',
    'pmo07_ledger_json(text)',
    'pmo07_ledger_entry_add(text,text,date,numeric,text,text,text)',
    'pmo07_ledger_match(uuid,uuid,numeric,text,text)',
    'pmo07_ledger_unmatch(uuid,text)',
    'pmo07_ledger_reconciliation(date)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'pmo07_finance_settings_validate(jsonb)',
      'pmo07_finance_settings_json()',
      'admin_set_pmo_finance(jsonb,text,integer)',
      'pmo07_fx_rate(text,text,date)',
      'pmo07_fx_convert(numeric,text,text,date)',
      'pmo07_funding_row(uuid)',
      'pmo07_funding_json()',
      'pmo07_funding_create(text,uuid,uuid,text,text,numeric,text,text)',
      'pmo07_funding_update(uuid,text,text,text)',
      'pmo07_disbursement_add(uuid,numeric,text,date,text,text)',
      'pmo07_fx_rates_json()',
      'pmo07_fx_rate_upsert(text,text,numeric,date,text,text)',
      'pmo07_cost_classes_json()',
      'pmo07_cost_class_set(text,uuid,text,text)',
      'pmo07_ledger_entry_row(uuid)',
      'pmo07_ledger_json(text)',
      'pmo07_ledger_entry_add(text,text,date,numeric,text,text,text)',
      'pmo07_ledger_match(uuid,uuid,numeric,text,text)',
      'pmo07_ledger_unmatch(uuid,text)',
      'pmo07_ledger_reconciliation(date)'
    ] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The data reset (fix: the migration added six tables with no decision in data_reset_plan, so the plan errored and
-- every settings-data-reset test failed). The FX rates are kept (shared currency reference data, like sla_rules); the
-- funding, cost-class and ledger tables are deleted with the sites part (the disbursements before their source, ON
-- DELETE RESTRICT; the matches follow their entry, ON DELETE CASCADE). Patched in place and idempotently like
-- migration 9612 (benefits) and 9120. The reset role needs SELECT on every plan table, DELETE on the delete tables
-- and UPDATE on the kept table (0152 coverage check).
-- ---------------------------------------------------------------------------------------------------------------------
GRANT SELECT, DELETE ON public.pmo_funding_sources, public.pmo_funding_disbursements, public.pmo_budget_cost_class, public.pmo_ledger_entries, public.pmo_ledger_matches TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.pmo_fx_rates TO pmis_reset_owner;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_fx_rates''' IN def) = 0 THEN
    IF position('''sla_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the sla_rules keep anchor was not found'; END IF;
    def := replace(def, '''sla_rules''', '''sla_rules'', ''pmo_fx_rates''');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
  marker text := '(''document_site_overrides'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_funding_sources''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the document_site_overrides row was not found';
    END IF;
    def := replace(def, marker, marker
      || ' (''pmo_funding_sources'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),'
      || ' (''pmo_funding_disbursements'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),'
      || ' (''pmo_budget_cost_class'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),'
      || ' (''pmo_ledger_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),'
      || ' (''pmo_ledger_matches'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
  END IF;
  EXECUTE def;
END $$;

DO $$
DECLARE r record; def text; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''pmo_funding_sources''' IN def) > 0 THEN
      found := true;
    ELSIF position('''register_record_locks'', ''register_records'',' IN def) > 0
      AND position('''import_batch_rows''];' IN def) > 0 THEN
      def := replace(def, '''register_record_locks'', ''register_records'',',
        '''register_record_locks'', ''pmo_funding_disbursements'', ''pmo_funding_sources'', ''pmo_budget_cost_class'', ''pmo_ledger_entries'', ''register_records'',');
      def := replace(def, '''import_batch_rows''];', '''import_batch_rows'', ''pmo_ledger_matches''];');
      EXECUTE def;
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'data_reset_core: the delete-order anchors were not found';
  END IF;
END $$;
