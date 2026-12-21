-- 9965_support_sla (PMO bundle J-5, 5.6, 2026-12-11): the support model and SLA per installation.
-- Mirror: db/sql/9965_support_sla.sql (kept byte-identical).
--
-- Additive only: three new tables, one new column on installation, four new functions, no existing table,
-- function, grant, permission or setting is changed, and nothing is deleted. The support model is new:
-- two SLA plans (standard, premium) with response and resolution targets per severity, a support case
-- with SLA due times computed from the plan, and the case journal. The customer-facing documentation and
-- training live in docs/customer/ (guides 10, 11 and 12); the strong internal docs are the source they
-- are upgraded from, not replaced.
--
--   1. support_sla_policies: one row per plan (plan, response and resolution hours for critical, high,
--      medium and low, business hours as text, the support channels as JSON). Seeded standard
--      (critical 4/24, high 8/72, medium 24/120, low 72/240 hours; Sun-Thu 08:00-17:00; in-app and
--      email) and premium (critical 1/8, high 2/24, medium 8/72, low 24/120 hours; Sun-Sat 08:00-20:00;
--      in-app, email and phone). Business hours are a stated commitment, not enforced by the database:
--      the due times are calendar hours from the targets.
--   2. installation.default_sla_plan: the default plan for new cases (standard or premium). A text
--      value, so it lives here and not in the settings catalogue (whose writer only accepts int,
--      int_list and bool kinds); it is changed through support_sla_save with is_default true.
--   3. support_cases: the case (title, severity, status open/in_progress/waiting/resolved/closed,
--      description, response and resolution due times, when it was opened and resolved, whether the
--      resolution breached its due time).
--   4. support_case_events: the case journal (status changes with a note, by whom, when).
--   5. support_sla_json(): the policies with the default plan, for the page.
--   6. support_sla_save(p_plan, p_response_hours, p_resolution_hours, p_business_hours, p_channels,
--      p_is_default, p_reason): the guarded writer (admin.settings edit for all regions, reason,
--      audited support_sla_save). Every target is 1 to 720 hours; channels are in_app, email or phone.
--   7. support_case_open(p_title, p_severity, p_description, p_reason): the guarded writer
--      (admin.settings edit, reason, audited support_case_open). The due times come from the default
--      plan; the case opens with its first journal event.
--   8. support_case_set_status(p_case_id, p_status, p_note, p_reason): the guarded writer
--      (admin.settings edit, reason, audited support_case_status). Only the transitions
--      open -> in_progress/waiting/closed, in_progress -> waiting/resolved/closed,
--      waiting -> in_progress/resolved/closed, resolved -> closed/in_progress are allowed; closed is
--      terminal. Resolving stamps resolved_at and whether the resolution breached its due time.
--   9. The bundle lands at 0.15.9965: the installation row seeded by 9960 at 0.15.9611 moves here,
--      because migrations 9960-9965 apply as one upgrade. Later upgrades move it through
--      installer_record_run.
--
-- Spec: docs/specs/pmo-bundle-j5-sales-readiness.md. Customer guide: docs/customer/12-support-sla-and-training.md.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.installation ADD COLUMN IF NOT EXISTS default_sla_plan text NOT NULL DEFAULT 'standard'
  CHECK (default_sla_plan IN ('standard', 'premium'));

CREATE TABLE public.support_sla_policies (
  plan text PRIMARY KEY CHECK (plan IN ('standard', 'premium')),
  response_hours_critical integer NOT NULL CHECK (response_hours_critical BETWEEN 1 AND 720),
  response_hours_high integer NOT NULL CHECK (response_hours_high BETWEEN 1 AND 720),
  response_hours_medium integer NOT NULL CHECK (response_hours_medium BETWEEN 1 AND 720),
  response_hours_low integer NOT NULL CHECK (response_hours_low BETWEEN 1 AND 720),
  resolution_hours_critical integer NOT NULL CHECK (resolution_hours_critical BETWEEN 1 AND 720),
  resolution_hours_high integer NOT NULL CHECK (resolution_hours_high BETWEEN 1 AND 720),
  resolution_hours_medium integer NOT NULL CHECK (resolution_hours_medium BETWEEN 1 AND 720),
  resolution_hours_low integer NOT NULL CHECK (resolution_hours_low BETWEEN 1 AND 720),
  business_hours text NOT NULL,
  channels jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.support_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'waiting', 'resolved', 'closed')),
  description text,
  response_due_at timestamptz NOT NULL,
  resolution_due_at timestamptz NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  opened_by uuid,
  resolved_at timestamptz,
  breached boolean NOT NULL DEFAULT false
);

CREATE TABLE public.support_case_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.support_cases (id),
  status text NOT NULL CHECK (status IN ('open', 'in_progress', 'waiting', 'resolved', 'closed')),
  note text,
  at timestamptz NOT NULL DEFAULT now(),
  by uuid
);

ALTER TABLE public.support_sla_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_sla_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.support_sla_policies FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.support_sla_policies FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.support_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_cases FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.support_cases FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.support_cases FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.support_case_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_case_events FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.support_case_events FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.support_case_events FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

INSERT INTO public.support_sla_policies (plan, response_hours_critical, response_hours_high, response_hours_medium, response_hours_low,
  resolution_hours_critical, resolution_hours_high, resolution_hours_medium, resolution_hours_low, business_hours, channels) VALUES
  ('standard', 4, 8, 24, 72, 24, 72, 120, 240, 'Sun-Thu 08:00-17:00', '["in_app", "email"]'::jsonb),
  ('premium', 1, 2, 8, 24, 8, 24, 72, 120, 'Sun-Sat 08:00-20:00', '["in_app", "email", "phone"]'::jsonb)
ON CONFLICT (plan) DO NOTHING;

-- The SLA policies with the default plan, for the page.
CREATE OR REPLACE FUNCTION public.support_sla_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'default_plan', (SELECT default_sla_plan FROM public.installation WHERE id = 1),
    'policies', coalesce((SELECT jsonb_agg(row_to_json(p) ORDER BY p.plan) FROM public.support_sla_policies p), '[]'::jsonb))
$$;

-- Guarded writer: save one SLA plan (admin.settings edit for all regions, reason, audited
-- support_sla_save). Every target is 1 to 720 hours; channels are in_app, email or phone. With
-- is_default true the plan becomes the default for new cases.
CREATE OR REPLACE FUNCTION public.support_sla_save(p_plan text, p_response_hours jsonb, p_resolution_hours jsonb, p_business_hours text, p_channels jsonb, p_is_default boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k text; ch text;
BEGIN
  IF p_plan NOT IN ('standard', 'premium') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown SLA plan.'));
  END IF;
  IF btrim(coalesce(p_business_hours, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'The business hours are needed.'));
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  FOREACH k IN ARRAY ARRAY['critical', 'high', 'medium', 'low'] LOOP
    IF (p_response_hours ->> k) IS NULL OR (p_response_hours ->> k) !~ '^[0-9]+$' OR (p_response_hours ->> k)::int NOT BETWEEN 1 AND 720 THEN
      PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Every response target must be 1 to 720 hours.'));
    END IF;
    IF (p_resolution_hours ->> k) IS NULL OR (p_resolution_hours ->> k) !~ '^[0-9]+$' OR (p_resolution_hours ->> k)::int NOT BETWEEN 1 AND 720 THEN
      PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Every resolution target must be 1 to 720 hours.'));
    END IF;
  END LOOP;
  IF p_channels IS NULL OR jsonb_typeof(p_channels) <> 'array' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'The channels must be a list.'));
  END IF;
  FOR ch IN SELECT jsonb_array_elements_text(p_channels) LOOP
    IF ch NOT IN ('in_app', 'email', 'phone') THEN
      PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown support channel.'));
    END IF;
  END LOOP;
  PERFORM public.calc_require_admin('admin.settings', true);
  INSERT INTO public.support_sla_policies (plan, response_hours_critical, response_hours_high, response_hours_medium, response_hours_low,
    resolution_hours_critical, resolution_hours_high, resolution_hours_medium, resolution_hours_low, business_hours, channels)
  VALUES (p_plan, (p_response_hours ->> 'critical')::int, (p_response_hours ->> 'high')::int, (p_response_hours ->> 'medium')::int, (p_response_hours ->> 'low')::int,
    (p_resolution_hours ->> 'critical')::int, (p_resolution_hours ->> 'high')::int, (p_resolution_hours ->> 'medium')::int, (p_resolution_hours ->> 'low')::int,
    btrim(p_business_hours), p_channels)
  ON CONFLICT (plan) DO UPDATE SET response_hours_critical = EXCLUDED.response_hours_critical,
    response_hours_high = EXCLUDED.response_hours_high, response_hours_medium = EXCLUDED.response_hours_medium,
    response_hours_low = EXCLUDED.response_hours_low, resolution_hours_critical = EXCLUDED.resolution_hours_critical,
    resolution_hours_high = EXCLUDED.resolution_hours_high, resolution_hours_medium = EXCLUDED.resolution_hours_medium,
    resolution_hours_low = EXCLUDED.resolution_hours_low, business_hours = EXCLUDED.business_hours,
    channels = EXCLUDED.channels, updated_at = clock_timestamp();
  IF coalesce(p_is_default, false) THEN
    UPDATE public.installation SET default_sla_plan = p_plan, updated_at = clock_timestamp() WHERE id = 1;
  END IF;
  PERFORM public.log_audit_write('support_sla_save', 'support_sla_policy', p_plan, NULL,
    jsonb_build_object('plan', p_plan, 'is_default', coalesce(p_is_default, false)), btrim(p_reason));
  RETURN (SELECT row_to_json(p)::jsonb FROM public.support_sla_policies p WHERE p.plan = p_plan);
END $$;

-- Guarded writer: open a support case (admin.settings edit, reason, audited support_case_open). The
-- due times come from the default plan; the case opens with its first journal event.
CREATE OR REPLACE FUNCTION public.support_case_open(p_title text, p_severity text, p_description text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_plan text; resp int; res int; r public.support_cases%ROWTYPE;
BEGIN
  IF btrim(coalesce(p_title, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'The case title is needed.'));
  END IF;
  IF p_severity NOT IN ('critical', 'high', 'medium', 'low') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown severity.'));
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT default_sla_plan INTO v_plan FROM public.installation WHERE id = 1;
  SELECT CASE p_severity WHEN 'critical' THEN response_hours_critical WHEN 'high' THEN response_hours_high
      WHEN 'medium' THEN response_hours_medium ELSE response_hours_low END,
    CASE p_severity WHEN 'critical' THEN resolution_hours_critical WHEN 'high' THEN resolution_hours_high
      WHEN 'medium' THEN resolution_hours_medium ELSE resolution_hours_low END
    INTO resp, res FROM public.support_sla_policies WHERE plan = v_plan;
  IF resp IS NULL THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No SLA policy for the default plan.'));
  END IF;
  INSERT INTO public.support_cases (title, severity, description, response_due_at, resolution_due_at, opened_by)
  VALUES (btrim(p_title), p_severity, nullif(btrim(coalesce(p_description, '')), ''),
    now() + (resp || ' hours')::interval, now() + (res || ' hours')::interval, public.app_actor())
  RETURNING * INTO r;
  INSERT INTO public.support_case_events (case_id, status, note, by)
  VALUES (r.id, 'open', 'Case opened.', public.app_actor());
  PERFORM public.log_audit_write('support_case_open', 'support_case', r.id::text, NULL,
    jsonb_build_object('title', r.title, 'severity', r.severity, 'plan', v_plan), btrim(p_reason));
  RETURN jsonb_build_object(
    'id', r.id, 'title', r.title, 'severity', r.severity, 'status', r.status,
    'description', r.description, 'response_due_at', r.response_due_at,
    'resolution_due_at', r.resolution_due_at, 'opened_at', r.opened_at,
    'opened_by', r.opened_by, 'resolved_at', r.resolved_at, 'breached', r.breached);
END $$;

-- Guarded writer: move a case (admin.settings edit, reason, audited support_case_status). Only the
-- transitions open -> in_progress/waiting/closed, in_progress -> waiting/resolved/closed,
-- waiting -> in_progress/resolved/closed, resolved -> closed/in_progress are allowed; closed is
-- terminal. Resolving stamps resolved_at and whether the resolution breached its due time.
CREATE OR REPLACE FUNCTION public.support_case_set_status(p_case_id uuid, p_status text, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.support_cases%ROWTYPE; ok boolean;
BEGIN
  IF p_status NOT IN ('open', 'in_progress', 'waiting', 'resolved', 'closed') THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'Unknown case status.'));
  END IF;
  IF btrim(coalesce(p_reason, '')) = '' THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'A reason is needed.'));
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  SELECT * INTO cur FROM public.support_cases WHERE id = p_case_id FOR UPDATE;
  IF cur.id IS NULL THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown support case.'));
  END IF;
  ok := (cur.status = 'open' AND p_status IN ('in_progress', 'waiting', 'closed'))
    OR (cur.status = 'in_progress' AND p_status IN ('waiting', 'resolved', 'closed'))
    OR (cur.status = 'waiting' AND p_status IN ('in_progress', 'resolved', 'closed'))
    OR (cur.status = 'resolved' AND p_status IN ('closed', 'in_progress'));
  IF NOT ok THEN
    PERFORM public.wf_err('validation', jsonb_build_object('detail', 'This move is not allowed from ' || cur.status || '.'));
  END IF;
  UPDATE public.support_cases SET status = p_status,
    resolved_at = CASE WHEN p_status = 'resolved' THEN clock_timestamp() WHEN cur.status = 'resolved' THEN NULL ELSE resolved_at END,
    breached = CASE WHEN p_status = 'resolved' THEN clock_timestamp() > resolution_due_at ELSE breached END
  WHERE id = p_case_id RETURNING * INTO cur;
  INSERT INTO public.support_case_events (case_id, status, note, by)
  VALUES (p_case_id, p_status, nullif(btrim(coalesce(p_note, '')), ''), public.app_actor());
  PERFORM public.log_audit_write('support_case_status', 'support_case', p_case_id::text, NULL,
    jsonb_build_object('status', p_status, 'breached', cur.breached), btrim(p_reason));
  RETURN jsonb_build_object(
    'id', cur.id, 'title', cur.title, 'severity', cur.severity, 'status', cur.status,
    'description', cur.description, 'response_due_at', cur.response_due_at,
    'resolution_due_at', cur.resolution_due_at, 'opened_at', cur.opened_at,
    'opened_by', cur.opened_by, 'resolved_at', cur.resolved_at, 'breached', cur.breached);
END $$;

-- The bundle lands at 0.15.9965: the installation row seeded by 9960 at 0.15.9611 moves here, because
-- migrations 9960-9965 apply as one upgrade. Later upgrades move it through installer_record_run.
UPDATE public.installation SET installed_version = '0.15.9965', updated_at = clock_timestamp() WHERE id = 1;

-- Case counts for the status page (definer door; the tables are closed to the app roles).
CREATE OR REPLACE FUNCTION public.support_case_counts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object(
    'open_cases', count(*) FILTER (WHERE status IN ('open', 'in_progress', 'waiting')),
    'breached_cases', count(*) FILTER (WHERE breached
      OR (status IN ('open', 'in_progress', 'waiting') AND resolution_due_at < now())))
    FROM public.support_cases);
END $$;

CREATE OR REPLACE FUNCTION public.support_cases_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(row_to_json(c) ORDER BY c.opened_at DESC, c.id DESC)
    FROM (SELECT id, title, severity, status, description, response_due_at, resolution_due_at,
            opened_at, opened_by, resolved_at,
            (breached OR (status IN ('open', 'in_progress', 'waiting')
                          AND resolution_due_at < now())) AS breached
          FROM public.support_cases ORDER BY opened_at DESC, id DESC LIMIT 100) c), '[]'::jsonb);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.support_sla_policies, public.support_cases, public.support_case_events TO pmis_definer;
GRANT SELECT, UPDATE ON public.support_sla_policies TO pmis_reset_owner;
GRANT SELECT, DELETE ON public.support_cases, public.support_case_events TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['support_sla_json()', 'support_sla_save(text,jsonb,jsonb,text,jsonb,boolean,text)', 'support_case_open(text,text,text,text)', 'support_case_set_status(uuid,text,text,text)', 'support_case_counts_json()', 'support_cases_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
  END LOOP;
END $$;

-- Data reset coverage (0152): the new tables are classified in data_reset_plan() (delete/sites, or keep
-- for configuration/evidence) and the deleted ones are placed in the delete order of data_reset_core()
-- (children before parents, before the sites). Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''support_case_events''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''support_case_events'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''support_cases'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''support_sla_policies'', ''keep'', NULL, ''''''{}''''::text[]'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  -- data_reset_core has two overloads: only the core carrying the delete
  -- order has the baseline_entries/baseline_versions marker; the operator
  -- wrapper forwards to it and is skipped.
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('''support_case_events''' IN def) = 0 THEN
        EXECUTE replace(def, marker, '''support_case_events'', ''support_cases'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found'; END IF;
END $$;

