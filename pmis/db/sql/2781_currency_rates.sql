-- 2781_currency_rates (contract 0.15.2781, settings review item 19, stage 3): manual exchange rates between the listed currencies, kept as an append-only history.
-- Mirror: db/sql/2781_currency_rates.sql (kept identical to prisma/migrations/2781_currency_rates/migration.sql).
--
-- Why: stages 1 and 2 show every amount in its own currency and never add currencies together. With rates, a total across currencies can be shown in the base currency, but only where
-- every rate exists; otherwise the screen says "rate missing". Manual rates only, no external feed.
-- NEW TABLE currency_rates (rate_date, from_code, to_code, rate, reason, created_by, created_at). Row level security ON and forced; there is no write policy for the application (only the seeding
-- policy), so the table is written only by the audited definer function below. Rows are never changed or deleted (a trigger refuses it): a correction is a new row, and the newest row of a day wins.
-- No setting key, no permission key (the writer is admin.settings edit, like the currency list), no role. Three functions, owner pmis_definer, EXECUTE to pmis_app:
--   1. currency_rates_json(limit): any signed-in user, newest first, with the name of who added each.
--   2. admin_add_currency_rate(date, from, to, rate, reason): admin.settings edit for all regions, a reason; both codes listed in org.currencies and different; rate above 0 and below 1e12;
--      date at most one day ahead of the UTC date (timezone slack, so a rate dated tomorrow is accepted); one audit row `currency_rate_add`.
--   3. currency_rate(from, to, date): the rate to turn an amount of `from` into `to` on that date, or NULL. Same code = 1. The newest row on or before the date for the pair, else the inverse
--      of the newest row for the opposite pair, else the cross through the base currency when both legs exist. Never an invented number.

CREATE TABLE IF NOT EXISTS currency_rates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rate_date  date NOT NULL,
  from_code  text NOT NULL CHECK (from_code ~ '^[A-Z]{3}$'),
  to_code    text NOT NULL CHECK (to_code ~ '^[A-Z]{3}$' AND to_code <> from_code),
  rate       numeric(24, 10) NOT NULL CHECK (rate > 0 AND rate < 1000000000000),
  reason     text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 1000),
  created_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS currency_rates_pair_idx ON currency_rates (from_code, to_code, rate_date DESC, created_at DESC);

ALTER TABLE currency_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE currency_rates FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON currency_rates;
CREATE POLICY rls_select ON currency_rates FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON currency_rates;
CREATE POLICY rls_seed_write ON currency_rates FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION currency_rates_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'currency rates are never changed or deleted; add a new rate' USING ERRCODE = 'insufficient_privilege';
END $$;
DROP TRIGGER IF EXISTS currency_rates_no_change ON currency_rates;
CREATE TRIGGER currency_rates_no_change BEFORE UPDATE OR DELETE ON currency_rates FOR EACH ROW EXECUTE FUNCTION currency_rates_immutable();

GRANT SELECT, INSERT ON currency_rates TO pmis_definer;
REVOKE ALL ON currency_rates FROM PUBLIC;

CREATE OR REPLACE FUNCTION currency_rates_json(p_limit integer DEFAULT 100) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('rates', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', r.id, 'rate_date', r.rate_date, 'from', r.from_code, 'to', r.to_code, 'rate', r.rate::float8, 'reason', r.reason,
             'created_at', r.created_at, 'created_by', CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object('id', u.id, 'display_name', u.display_name) END)
           ORDER BY r.rate_date DESC, r.created_at DESC)
    FROM (SELECT * FROM public.currency_rates ORDER BY rate_date DESC, created_at DESC LIMIT greatest(1, least(coalesce(p_limit, 100), 500))) r
    LEFT JOIN public.users u ON u.id = r.created_by), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION admin_add_currency_rate(p_date date, p_from text, p_to text, p_rate numeric, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; codes text[]; r public.currency_rates%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT array_agg(e ->> 'code') INTO codes FROM jsonb_array_elements(public.currencies_json() -> 'list') e;
  IF p_from IS NULL OR NOT (p_from = ANY (coalesce(codes, ARRAY[]::text[]))) THEN errs := errs || public.reg_err_item('/from', 'invalid', 'A listed currency.'); END IF;
  IF p_to IS NULL OR NOT (p_to = ANY (coalesce(codes, ARRAY[]::text[]))) THEN errs := errs || public.reg_err_item('/to', 'invalid', 'A listed currency.'); END IF;
  IF p_from IS NOT NULL AND p_from = p_to THEN errs := errs || public.reg_err_item('/to', 'invalid', 'A different currency.'); END IF;
  IF p_rate IS NULL OR p_rate <= 0 OR p_rate >= 1000000000000 THEN errs := errs || public.reg_err_item('/rate', 'out_of_range', 'Above 0.'); END IF;
  IF p_date IS NULL OR p_date > (now() AT TIME ZONE 'UTC')::date + 1 THEN errs := errs || public.reg_err_item('/rate_date', 'invalid', 'A date that is not in the future.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.currency_rates (rate_date, from_code, to_code, rate, reason, created_by)
  VALUES (p_date, p_from, p_to, round(p_rate, 10), btrim(p_reason), public.app_actor()) RETURNING * INTO r;
  PERFORM public.log_audit_write('currency_rate_add', 'setting', 'currency_rates', '{}'::jsonb,
    jsonb_build_object('rate_date', r.rate_date, 'from', r.from_code, 'to', r.to_code, 'rate', r.rate::float8), btrim(p_reason));
  RETURN jsonb_build_object('id', r.id, 'rate_date', r.rate_date, 'from', r.from_code, 'to', r.to_code, 'rate', r.rate::float8);
END $$;

CREATE OR REPLACE FUNCTION currency_rate(p_from text, p_to text, p_date date DEFAULT NULL) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d date := coalesce(p_date, (now() AT TIME ZONE 'UTC')::date); base text; direct numeric; inv numeric; a numeric; b numeric;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_from IS NULL OR p_to IS NULL THEN RETURN NULL; END IF;
  IF p_from = p_to THEN RETURN 1; END IF;
  SELECT x.rate INTO direct FROM public.currency_rates x WHERE x.from_code = p_from AND x.to_code = p_to AND x.rate_date <= d ORDER BY x.rate_date DESC, x.created_at DESC LIMIT 1;
  IF direct IS NOT NULL THEN RETURN direct; END IF;
  SELECT x.rate INTO inv FROM public.currency_rates x WHERE x.from_code = p_to AND x.to_code = p_from AND x.rate_date <= d ORDER BY x.rate_date DESC, x.created_at DESC LIMIT 1;
  IF inv IS NOT NULL THEN RETURN 1 / inv; END IF;
  base := public.currencies_json() ->> 'base';
  IF base IS NULL OR base IN (p_from, p_to) THEN RETURN NULL; END IF;
  a := public.currency_rate(p_from, base, d);
  b := public.currency_rate(base, p_to, d);
  IF a IS NULL OR b IS NULL THEN RETURN NULL; END IF;
  RETURN a * b;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['currency_rates_json(integer)', 'admin_add_currency_rate(date,text,text,numeric,text)', 'currency_rate(text,text,date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage: KEEP (an append-only history of manual rates, no site data), next to rate_limit_events. data_reset_plan() is patched in place, once, and raises when the anchor is gone.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''currency_rates''' IN def) = 0 THEN
    IF position('''rate_limit_events'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor rate_limit_events was not found'; END IF;
    EXECUTE replace(def, '''rate_limit_events'',', '''rate_limit_events'', ''currency_rates'',');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.currency_rates TO pmis_reset_owner;
