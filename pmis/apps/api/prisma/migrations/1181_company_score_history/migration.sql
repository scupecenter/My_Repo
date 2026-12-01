-- 1181 (spec: docs/plans/specs/k7-company-score-history.md): monthly frozen company score history and trend (K7, on top of K5 0820).
-- Mirror: db/sql/1181_company_score_history.sql (kept byte-identical). Additive: one new table, six new functions. No existing table, permission, role, grant or default changes.
--   company_score_history  one row per company and month (period = first day of the month): the total, base, rank, the factor lines and the manual adjustment as they stood when it was frozen.
-- Append only: the app role gets no grant on the table, the definer role gets SELECT and INSERT only, so a frozen month is never updated or deleted. A month already frozen for a company is skipped.
-- The score itself is computed by the API (K5); this table only keeps what it said.

CREATE TABLE company_score_history (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  party_id   uuid NOT NULL REFERENCES external_parties (id) ON DELETE RESTRICT,
  period     date NOT NULL CHECK (period = date_trunc('month', period)::date),
  total      integer CHECK (total BETWEEN 0 AND 100),
  base       integer CHECK (base BETWEEN 0 AND 100),
  rank       integer CHECK (rank >= 1),
  rank_of    integer CHECK (rank_of >= 0),
  factors    jsonb NOT NULL DEFAULT '[]'::jsonb,
  adjustment jsonb,
  frozen_by  uuid REFERENCES users (id),
  frozen_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (party_id, period)
);
CREATE INDEX company_score_history_period_idx ON company_score_history (period DESC, rank);

GRANT SELECT, INSERT ON company_score_history TO pmis_definer;
GRANT SELECT ON task_instances, issues, register_records, permit_records TO pmis_definer;
GRANT SELECT ON external_parties, users TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON company_score_history FROM pmis_app;
  END IF;
END $$;

-- The writer both doors share (not granted to the app role). p_rows is the list the API computed (party_id, total, base, rank, rank_of, factors, adjustment). Returns rows written and skipped.
CREATE OR REPLACE FUNCTION company_score_freeze_write(p_period date, p_rows jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e jsonb; w int := 0; n int := 0; got int;
BEGIN
  IF p_period IS NULL OR p_period <> date_trunc('month', p_period)::date OR p_period > date_trunc('month', CURRENT_DATE)::date OR p_period < DATE '2020-01-01' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/period', 'invalid', 'The first day of a month, not in the future.')));
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 5000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows', 'invalid', 'A list of at most 5000 rows.')));
  END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    n := n + 1;
    IF coalesce(e ->> 'party_id', '') !~* '^[0-9a-f-]{36}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows/' || n || '/party_id', 'invalid', 'A company id.')));
    END IF;
    INSERT INTO public.company_score_history (party_id, period, total, base, rank, rank_of, factors, adjustment, frozen_by)
    SELECT (e ->> 'party_id')::uuid, p_period, (e ->> 'total')::int, (e ->> 'base')::int, (e ->> 'rank')::int, (e ->> 'rank_of')::int,
           coalesce(e -> 'factors', '[]'::jsonb), CASE WHEN jsonb_typeof(e -> 'adjustment') = 'object' THEN e -> 'adjustment' END, public.app_actor()
     WHERE EXISTS (SELECT 1 FROM public.external_parties x WHERE x.id = (e ->> 'party_id')::uuid)
    ON CONFLICT (party_id, period) DO NOTHING;
    GET DIAGNOSTICS got = ROW_COUNT;
    w := w + got;
  END LOOP;
  PERFORM public.log_audit_write('company_score_freeze', 'company_score', to_char(p_period, 'YYYY-MM'), NULL, jsonb_build_object('period', p_period, 'written', w, 'skipped', n - w), btrim(p_reason));
  RETURN jsonb_build_object('period', to_char(p_period, 'YYYY-MM'), 'written', w, 'skipped', n - w);
END $$;

-- Freezes one month on request: System Admin or an all-regions settings delegate, reason required, audited.
CREATE OR REPLACE FUNCTION admin_company_score_freeze(p_period date, p_rows jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  RETURN public.company_score_freeze_write(p_period, p_rows, p_reason);
END $$;

-- The month-end freeze of the daily job: only inside the job context (via job, job name company_score_freeze); the reason is fixed.
CREATE OR REPLACE FUNCTION company_score_freeze_job(p_period date, p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('app.via', true), '') <> 'job' OR coalesce(current_setting('app.job_name', true), '') <> 'company_score_freeze' THEN
    RAISE EXCEPTION 'only the month-end job may call this' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.company_score_freeze_write(p_period, p_rows, 'Monthly freeze by the daily job');
END $$;

-- Whether a month has been frozen already (any company), and the real row counts of the tables the score reads, so the job can refuse to freeze a score computed from rows it could not see.
CREATE OR REPLACE FUNCTION company_score_period_frozen(p_period date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.company_score_history WHERE period = p_period)
$$;

CREATE OR REPLACE FUNCTION company_score_probe() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('task_instances', (SELECT count(*) FROM public.task_instances), 'issues', (SELECT count(*) FROM public.issues),
    'register_records', (SELECT count(*) FROM public.register_records), 'permit_records', (SELECT count(*) FROM public.permit_records))
$$;

-- The frozen rows of one company (newest first) or of one month (best rank first). Read only.
CREATE OR REPLACE FUNCTION company_score_history_json(p_party uuid DEFAULT NULL, p_period date DEFAULT NULL, p_limit integer DEFAULT 24) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('party_id', h.party_id, 'name', p.name, 'period', to_char(h.period, 'YYYY-MM'), 'total', h.total, 'base', h.base, 'rank', h.rank,
            'rank_of', h.rank_of, 'factors', h.factors, 'adjustment', h.adjustment, 'frozen_at', h.frozen_at) ORDER BY h.period DESC, h.rank NULLS LAST, p.name)
     FROM (SELECT * FROM public.company_score_history x WHERE (p_party IS NULL OR x.party_id = p_party) AND (p_period IS NULL OR x.period = p_period)
            ORDER BY x.period DESC, x.rank NULLS LAST LIMIT greatest(1, least(coalesce(p_limit, 24), 1000))) h
     JOIN public.external_parties p ON p.id = h.party_id), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['company_score_freeze_write(date,jsonb,text)', 'admin_company_score_freeze(date,jsonb,text)', 'company_score_freeze_job(date,jsonb)', 'company_score_period_frozen(date)',
                           'company_score_probe()', 'company_score_history_json(uuid,date,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_company_score_freeze(date, jsonb, text), company_score_freeze_job(date, jsonb), company_score_period_frozen(date), company_score_probe(), company_score_history_json(uuid, date, integer) TO pmis_app;
  END IF;
END $$;



-- Data reset coverage (0152): the frozen monthly scores are computed snapshots of the project data, so they go with the KPI part like progress_snapshots (DELETE, part kpi, which depends on sites). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
  anchor text := '(''progress_snapshots'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''company_score_history''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor progress_snapshots was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''company_score_history'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']'')');
    EXECUTE def;
  END IF;
END $$;
-- The delete order of data_reset_core lists every table once (it stops on a table without a place): the frozen scores go with the baselines, like the plan freezes of 0621.
-- company_score_history only references external_parties and users, which the reset keeps. The stored text is patched in place, first match only, idempotently (0621 pattern).
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'','; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('company_score_history' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''company_score_history'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the baseline_entries entry was not found'; END IF;
END $$;
GRANT SELECT, DELETE ON public.company_score_history TO pmis_reset_owner;
