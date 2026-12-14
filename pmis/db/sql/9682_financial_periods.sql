-- 9682_financial_periods (PMO bundle J-3, 3c, 2026-12-11): the financial-period object and period matching.
-- Mirror: db/sql/9682_financial_periods.sql (kept byte-identical).
--
-- WHAT. There is no period object anywhere on main, so this migration adds one: pmo_financial_periods
-- (code, label, start and end dates, one currency, open/closed). pmo_financial_period_match assigns
-- a date to the period that contains it in the same currency, which is how a baseline cut-off (and
-- any cost date) finds its period; the cost-matching rows of migration 9681 link to it. Periods in
-- the same currency must not overlap, so a match is never ambiguous. Closing a period freezes its
-- definition (no more edits); matches already linked stay readable, and matching a date in a closed
-- period still reads it — close is a freeze, not a deletion. This object is deliberately separate
-- from the ERP-permission check: period matching never consults ERP permissions, integration links
-- or any ERP state (decision q-3, item 3c). The foreign key from pmo_baseline_cost_matches.period_id
-- is added here, once the periods table exists.
--
-- WHO. Writes: a System Admin only (pmo_baseline_scope, migration 9680). Reads: the caller's
-- regions of sites view for the list; the match itself is a pure date lookup. Every write carries a
-- reason and is audited. Periods are configuration (KEEP in the data reset plan): a reset clears
-- project data, not the financial calendar.
-- Spec: docs/specs/pmo-bundle-j3-baseline-measurement.md.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.pmo_financial_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  start_date date NOT NULL,
  end_date date NOT NULL,
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_by uuid,
  CHECK (start_date <= end_date)
);

ALTER TABLE public.pmo_financial_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_financial_periods FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_financial_periods FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_financial_periods FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- The period that contains a date in a currency, or null. Latest start wins (overlap is refused
-- on save, so at most one period matches; the ordering is a belt under that rule).
CREATE OR REPLACE FUNCTION public.pmo_financial_period_match(p_date date, p_currency text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT id FROM public.pmo_financial_periods
   WHERE currency = upper(btrim(coalesce(p_currency, ''))) AND start_date <= p_date AND end_date >= p_date
   ORDER BY start_date DESC LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.pmo_financial_periods_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.pmo_baseline_scope(false);
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'label', p.label,
           'start_date', p.start_date, 'end_date', p.end_date, 'currency', p.currency, 'status', p.status,
           'created_at', p.created_at, 'closed_at', p.closed_at) ORDER BY p.start_date, p.code)
         FROM public.pmo_financial_periods p), '[]'::jsonb),
    'can_write', public.app_user_is_system_admin(public.app_actor()));
END $$;

-- One period as JSON, in the {period} shape of the match endpoint (null when there is none).
CREATE OR REPLACE FUNCTION public.pmo_financial_period_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p public.pmo_financial_periods%ROWTYPE;
BEGIN
  PERFORM public.pmo_baseline_scope(false);
  SELECT * INTO p FROM public.pmo_financial_periods WHERE id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('period', NULL); END IF;
  RETURN jsonb_build_object('period', jsonb_build_object('id', p.id, 'code', p.code, 'label', p.label,
    'start_date', p.start_date, 'end_date', p.end_date, 'currency', p.currency, 'status', p.status,
    'created_at', p.created_at, 'closed_at', p.closed_at));
END $$;

-- Create one period. Periods in the same currency must not overlap, open or closed, so a date
-- always matches at most one period.
CREATE OR REPLACE FUNCTION public.pmo_financial_period_save(p_code text, p_label text, p_start_date date, p_end_date date, p_currency text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE pcode text := upper(btrim(coalesce(p_code, ''))); lbl text := btrim(coalesce(p_label, '')); cur text := upper(btrim(coalesce(p_currency, ''))); row public.pmo_financial_periods%ROWTYPE;
BEGIN
  PERFORM public.pmo_baseline_scope(true);
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'))));
  END IF;
  IF pcode !~ '^[A-Z0-9][A-Z0-9_-]{0,39}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'A code of 1 to 40 letters, digits, dashes or underscores.'))));
  END IF;
  IF char_length(lbl) NOT BETWEEN 1 AND 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/label', 'code', 'invalid', 'message', 'A name of 1 to 120 characters.'))));
  END IF;
  IF p_start_date IS NULL OR p_end_date IS NULL OR p_start_date > p_end_date THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/start_date', 'code', 'invalid', 'message', 'The start date must be on or before the end date.'))));
  END IF;
  IF cur !~ '^[A-Z]{3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/currency', 'code', 'invalid', 'message', 'A three-letter currency code.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_financial_periods WHERE pmo_financial_periods.code = pcode) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/code', 'code', 'duplicate', 'message', 'A period with this code already exists.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_financial_periods WHERE currency = cur AND start_date <= p_end_date AND end_date >= p_start_date) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/start_date', 'code', 'invalid', 'message', 'The period overlaps another period in the same currency.'))));
  END IF;
  INSERT INTO public.pmo_financial_periods (code, label, start_date, end_date, currency, created_by)
  VALUES (pcode, lbl, p_start_date, p_end_date, cur, public.app_actor()) RETURNING * INTO row;
  PERFORM public.log_audit_write('financial_period_create', 'financial_period', row.id::text, NULL,
    jsonb_build_object('code', pcode, 'start_date', p_start_date, 'end_date', p_end_date, 'currency', cur), btrim(p_reason), NULL, NULL);
  RETURN jsonb_build_object('id', row.id, 'code', row.code, 'label', row.label, 'start_date', row.start_date,
    'end_date', row.end_date, 'currency', row.currency, 'status', row.status,
    'created_at', row.created_at, 'closed_at', row.closed_at);
END $$;

-- Close a period: its definition is frozen (no more edits). Matches already linked stay readable.
CREATE OR REPLACE FUNCTION public.pmo_financial_period_close(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE row public.pmo_financial_periods%ROWTYPE;
BEGIN
  PERFORM public.pmo_baseline_scope(true);
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'))));
  END IF;
  SELECT * INTO row FROM public.pmo_financial_periods WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF row.status <> 'open' THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'Only an open period can be closed.')); END IF;
  UPDATE public.pmo_financial_periods SET status = 'closed', closed_at = now(), closed_by = public.app_actor() WHERE id = p_id;
  PERFORM public.log_audit_write('financial_period_close', 'financial_period', p_id::text,
    jsonb_build_object('status', 'open'), jsonb_build_object('status', 'closed'), btrim(p_reason), NULL, NULL);
  RETURN jsonb_build_object('id', row.id, 'code', row.code, 'status', 'closed');
END $$;

-- The cost-matching rows of migration 9681 link to the period that contains the cut-off.
DO $$
BEGIN
  IF to_regclass('public.pmo_baseline_cost_matches') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_baseline_cost_matches_period_fk') THEN
    ALTER TABLE public.pmo_baseline_cost_matches
      ADD CONSTRAINT pmo_baseline_cost_matches_period_fk FOREIGN KEY (period_id) REFERENCES public.pmo_financial_periods (id);
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_financial_periods TO pmis_definer;
GRANT SELECT, UPDATE ON public.pmo_financial_periods TO pmis_reset_owner;
GRANT SELECT ON public.settings TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_financial_period_match(date,text)', 'pmo_financial_periods_json()', 'pmo_financial_period_json(uuid)',
    'pmo_financial_period_save(text,text,date,date,text,text)', 'pmo_financial_period_close(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_financial_period_match(date, text), public.pmo_financial_periods_json(),
      public.pmo_financial_period_json(uuid),
      public.pmo_financial_period_save(text, text, date, date, text, text), public.pmo_financial_period_close(uuid, text) TO pmis_app;
    GRANT SELECT ON public.pmo_financial_periods TO pmis_app;
    -- Revoke from both app roles in one statement (sham_app is granted directly).
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pmo_financial_periods FROM %s',
        (SELECT string_agg(rolname, ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END IF;
END $$;

-- Data reset coverage (0152): periods are configuration (KEEP), like the other configuration
-- tables: a reset clears project data, not the financial calendar.
DO $$
DECLARE def text; anchor text := '''settings'', ''nav_item_catalogue'', ''master_columns'', ''master_header_aliases'', ''regions'', ''region_aliases'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_financial_periods''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN
      -- Keep-list formatting moved on main; fall back to the settings entry.
      anchor := '''settings'',';
      IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the configuration keep list anchor was not found'; END IF;
    END IF;
    def := replace(def, anchor, anchor || ' ''pmo_financial_periods'',');
    EXECUTE def;
  END IF;
END $$;
