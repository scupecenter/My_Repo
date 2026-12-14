-- 9697_pmo_stakeholders: stakeholder and communications management (PMO bundle J-4, H-02, 2026-12-11).
-- Mirror: db/sql/9697_pmo_stakeholders.sql (kept byte-identical to prisma/migrations/9697_pmo_stakeholders/migration.sql).
--
-- WHAT THIS ADDS. On main there is no stakeholder entity and reports have no audience model: a report is
-- produced, and nobody records who must receive it, how, or when. This migration adds it:
--   1. pmo_stakeholders: a stakeholder (portfolio, optional project, name, role, influence 1 to 5,
--      interest 1 to 5, a contact note). Only a name, a role and the two scores are stored — no email
--      addresses, phone numbers or other contact details live in this table; delivery uses the existing
--      notification channels.
--   2. pmo_communication_plans + pmo_communication_items: a communications plan per portfolio, with
--      items (audience, channel in-app/email/SMS/WhatsApp, cadence daily/weekly/monthly/on-event, the
--      report reference the item sends, the next due date). Sending itself stays with the notification
--      system: this table plans the traffic, it does not send mail (SMTP activation stays locked).
--   3. pmo_stakeholder_map_json(): the influence/interest grid — the count of stakeholders in each of
--      the 25 cells, plus the list, so the board can see who needs managing closely and who needs only
--      monitoring. Readers enforce portfolio membership (decision Q-1); writers are guarded
--      (admin.settings edit, a reason, If-Match where versioned).
-- DEPENDENCIES. J-1 (projects, portfolios); #3874 (PMO-09 reports, referenced by report_ref as text).
-- No behaviour change to old migrations.
-- RESET. All three new tables are project data (DELETE, part 'sites').
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.pmo_stakeholders (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id uuid NOT NULL,
  project_id   uuid,
  name         text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  role         text NOT NULL CHECK (char_length(btrim(role)) BETWEEN 1 AND 200),
  influence    integer NOT NULL CHECK (influence BETWEEN 1 AND 5),
  interest     integer NOT NULL CHECK (interest BETWEEN 1 AND 5),
  contact_note text CHECK (contact_note IS NULL OR char_length(btrim(contact_note)) BETWEEN 1 AND 500),
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  row_version  integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);
CREATE INDEX IF NOT EXISTS pmo_stakeholders_portfolio ON public.pmo_stakeholders (portfolio_id);
CREATE INDEX IF NOT EXISTS pmo_stakeholders_project ON public.pmo_stakeholders (project_id);

CREATE TABLE IF NOT EXISTS public.pmo_communication_plans (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id uuid NOT NULL,
  name_en      text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 200),
  name_ar      text CHECK (name_ar IS NULL OR char_length(name_ar) BETWEEN 1 AND 200),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active')),
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  row_version  integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);
CREATE INDEX IF NOT EXISTS pmo_communication_plans_portfolio ON public.pmo_communication_plans (portfolio_id);

CREATE TABLE IF NOT EXISTS public.pmo_communication_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id     uuid NOT NULL REFERENCES public.pmo_communication_plans (id) ON DELETE CASCADE,
  audience    text NOT NULL CHECK (char_length(btrim(audience)) BETWEEN 1 AND 200),
  channel     text NOT NULL CHECK (channel IN ('in_app', 'email', 'sms', 'whatsapp')),
  cadence     text NOT NULL CHECK (cadence IN ('daily', 'weekly', 'monthly', 'on_event')),
  report_ref  text CHECK (report_ref IS NULL OR char_length(btrim(report_ref)) BETWEEN 1 AND 200),
  next_due    date,
  created_by  uuid REFERENCES public.users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  row_version integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);
CREATE INDEX IF NOT EXISTS pmo_communication_items_plan ON public.pmo_communication_items (plan_id);

CREATE OR REPLACE FUNCTION public.pmo_stakeholders_json(p_user uuid, p_portfolio uuid, p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'portfolio_id', s.portfolio_id, 'project_id', s.project_id, 'name', s.name, 'role', s.role,
      'influence', s.influence, 'interest', s.interest, 'contact_note', s.contact_note,
      'row_version', s.row_version, 'created_at', s.created_at, 'updated_at', s.updated_at)
    ORDER BY s.influence DESC, s.interest DESC, s.name), '[]'::jsonb)
    INTO rows FROM public.pmo_stakeholders s
    WHERE public.pmo_features_can_view_portfolio(p_user, s.portfolio_id)
      AND (p_portfolio IS NULL OR s.portfolio_id = p_portfolio)
      AND (p_project IS NULL OR s.project_id = p_project);
  RETURN jsonb_build_object('stakeholders', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_stakeholder_map_json(p_user uuid, p_portfolio uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cells jsonb; total int;
BEGIN
  IF NOT public.pmo_features_can_view_portfolio(p_user, p_portfolio) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'influence', x.influence, 'interest', x.interest, 'count', x.n)
    ORDER BY x.influence DESC, x.interest DESC), '[]'::jsonb), coalesce(sum(x.n), 0)::int
    INTO cells, total FROM (
      SELECT s.influence, s.interest, count(*)::int AS n FROM public.pmo_stakeholders s
      WHERE s.portfolio_id = p_portfolio GROUP BY s.influence, s.interest) x;
  RETURN jsonb_build_object('portfolio_id', p_portfolio, 'cells', cells, 'total', total,
    'manage_closely', (SELECT count(*)::int FROM public.pmo_stakeholders s WHERE s.portfolio_id = p_portfolio AND s.influence >= 4 AND s.interest >= 4),
    'keep_satisfied', (SELECT count(*)::int FROM public.pmo_stakeholders s WHERE s.portfolio_id = p_portfolio AND s.influence >= 4 AND s.interest < 4),
    'keep_informed', (SELECT count(*)::int FROM public.pmo_stakeholders s WHERE s.portfolio_id = p_portfolio AND s.influence < 4 AND s.interest >= 4),
    'monitor', (SELECT count(*)::int FROM public.pmo_stakeholders s WHERE s.portfolio_id = p_portfolio AND s.influence < 4 AND s.interest < 4));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_communication_plans_json(p_user uuid, p_portfolio uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'portfolio_id', p.portfolio_id, 'name_en', p.name_en, 'name_ar', p.name_ar,
      'status', p.status, 'row_version', p.row_version, 'created_at', p.created_at, 'updated_at', p.updated_at,
      'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', i.id, 'audience', i.audience, 'channel', i.channel, 'cadence', i.cadence,
          'report_ref', i.report_ref, 'next_due', i.next_due) ORDER BY i.next_due NULLS LAST, i.created_at), '[]'::jsonb)
        FROM public.pmo_communication_items i WHERE i.plan_id = p.id))
    ORDER BY p.created_at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_communication_plans p
    WHERE public.pmo_features_can_view_portfolio(p_user, p.portfolio_id)
      AND (p_portfolio IS NULL OR p.portfolio_id = p_portfolio);
  RETURN jsonb_build_object('plans', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_stakeholder_save(p_id uuid, p_portfolio uuid, p_project uuid, p_name text, p_role text, p_influence integer, p_interest integer, p_contact_note text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_stakeholders%ROWTYPE; before jsonb; after jsonb; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/name', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF p_role IS NULL OR char_length(btrim(p_role)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/role', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF p_influence IS NULL OR p_influence NOT BETWEEN 1 AND 5 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/influence', 'invalid', '1 to 5.'))));
  END IF;
  IF p_interest IS NULL OR p_interest NOT BETWEEN 1 AND 5 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/interest', 'invalid', '1 to 5.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_stakeholders (portfolio_id, project_id, name, role, influence, interest, contact_note, created_by)
    VALUES (p_portfolio, p_project, btrim(p_name), btrim(p_role), p_influence, p_interest, NULLIF(btrim(coalesce(p_contact_note, '')), ''), public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_stakeholders WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := jsonb_build_object('id', t.id, 'name', t.name, 'influence', t.influence, 'interest', t.interest);
    UPDATE public.pmo_stakeholders SET portfolio_id = p_portfolio, project_id = p_project, name = btrim(p_name),
      role = btrim(p_role), influence = p_influence, interest = p_interest,
      contact_note = NULLIF(btrim(coalesce(p_contact_note, '')), ''), updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  after := jsonb_build_object('id', nid, 'name', btrim(p_name), 'influence', p_influence, 'interest', p_interest);
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_stakeholder_create' ELSE 'pmo_stakeholder_update' END, 'stakeholder', nid::text, before, after, btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_communication_plan_save(p_id uuid, p_portfolio uuid, p_name_en text, p_name_ar text, p_status text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_communication_plans%ROWTYPE; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_name_en IS NULL OR char_length(btrim(p_name_en)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/name_en', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('draft', 'active') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'draft or active.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_communication_plans (portfolio_id, name_en, name_ar, status, created_by)
    VALUES (p_portfolio, btrim(p_name_en), NULLIF(btrim(coalesce(p_name_ar, '')), ''), p_status, public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_communication_plans WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    UPDATE public.pmo_communication_plans SET portfolio_id = p_portfolio, name_en = btrim(p_name_en),
      name_ar = NULLIF(btrim(coalesce(p_name_ar, '')), ''), status = p_status, updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_comms_plan_create' ELSE 'pmo_comms_plan_update' END, 'communication_plan', nid::text, NULL, jsonb_build_object('id', nid), btrim(p_reason));
  RETURN jsonb_build_object('id', nid);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_communication_item_save(p_plan uuid, p_audience text, p_channel text, p_cadence text, p_report_ref text, p_next_due date, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_communication_plans p WHERE p.id = p_plan) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_audience IS NULL OR char_length(btrim(p_audience)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/audience', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF p_channel IS NULL OR p_channel NOT IN ('in_app', 'email', 'sms', 'whatsapp') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/channel', 'invalid', 'in_app, email, sms or whatsapp.'))));
  END IF;
  IF p_cadence IS NULL OR p_cadence NOT IN ('daily', 'weekly', 'monthly', 'on_event') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/cadence', 'invalid', 'daily, weekly, monthly or on_event.'))));
  END IF;
  INSERT INTO public.pmo_communication_items (plan_id, audience, channel, cadence, report_ref, next_due, created_by)
  VALUES (p_plan, btrim(p_audience), p_channel, p_cadence, NULLIF(btrim(coalesce(p_report_ref, '')), ''), p_next_due, public.app_actor()) RETURNING id INTO nid;
  PERFORM public.log_audit_write('pmo_comms_item_create', 'communication_plan', p_plan::text, NULL,
    jsonb_build_object('plan_id', p_plan, 'audience', btrim(p_audience), 'channel', p_channel), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'plan_id', p_plan, 'audience', btrim(p_audience), 'channel', p_channel,
    'cadence', p_cadence, 'report_ref', NULLIF(btrim(coalesce(p_report_ref, '')), ''), 'next_due', p_next_due);
END $$;

DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_stakeholders_project_fk') THEN
    ALTER TABLE public.pmo_stakeholders ADD CONSTRAINT pmo_stakeholders_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
  END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_stakeholders_portfolio_fk') THEN
      ALTER TABLE public.pmo_stakeholders ADD CONSTRAINT pmo_stakeholders_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_communication_plans_portfolio_fk') THEN
      ALTER TABLE public.pmo_communication_plans ADD CONSTRAINT pmo_communication_plans_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_stakeholders', 'pmo_communication_plans', 'pmo_communication_items'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH t IN ARRAY ARRAY['pmo_stakeholders', 'pmo_communication_plans', 'pmo_communication_items'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_stakeholders, public.pmo_communication_plans TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_communication_items TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_stakeholders_json(uuid,uuid,uuid)', 'pmo_stakeholder_map_json(uuid,uuid)',
                           'pmo_communication_plans_json(uuid,uuid)',
                           'pmo_stakeholder_save(uuid,uuid,uuid,text,text,integer,integer,text,text,integer)',
                           'pmo_communication_plan_save(uuid,uuid,text,text,text,text,integer)',
                           'pmo_communication_item_save(uuid,text,text,text,text,date,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_stakeholders_json(uuid,uuid,uuid)', 'pmo_stakeholder_map_json(uuid,uuid)',
                             'pmo_communication_plans_json(uuid,uuid)',
                             'pmo_stakeholder_save(uuid,uuid,uuid,text,text,integer,integer,text,text,integer)',
                             'pmo_communication_plan_save(uuid,uuid,text,text,text,text,integer)',
                             'pmo_communication_item_save(uuid,text,text,text,text,date,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset coverage (0152): the new tables are classified in data_reset_plan() (delete/sites, or keep
-- for configuration/evidence) and the deleted ones are placed in the delete order of data_reset_core()
-- (children before parents, before the sites). Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_communication_items''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''pmo_communication_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_communication_plans'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_stakeholders'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    hit := hit + 1;
    IF position('''pmo_communication_items''' IN def) > 0 THEN
      found := true;
    ELSIF position('''baseline_entries''' IN def) > 0 THEN
      found := true;
      EXECUTE replace(def, '''baseline_entries''', '''pmo_communication_items'', ''pmo_communication_plans'', ''pmo_stakeholders'', ''baseline_entries''');
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: function not found'; END IF;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found'; END IF;
END $$;
