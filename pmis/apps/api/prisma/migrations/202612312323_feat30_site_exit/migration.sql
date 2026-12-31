-- 202612312323_feat30_site_exit (FEAT-30): full site exit checklist.
-- Dismantling returns material, but rent, power, licence, links,
-- insurance and records must also end or payments continue for a
-- removed site. site_exits(site_id, intervention_id, reason,
-- decision_id, status) + site_exit_items(kind, linked_record,
-- required, done_at, evidence); kinds lease, sharing, power account,
-- spectrum, circuits, fuel, access keys, assets, waste, documents,
-- cost close. Created on RFD approval; items close from their own
-- records (ending the lease closes that item by itself); a site cannot
-- be closed with an open required item; cost after exit raises an
-- alert row. Settings sites.exit OFF, required items per ownership
-- type; items appear only for features that are on. Roles RFD_TL,
-- ACQ_TEAM, FIN_OFFICER. Depends FEAT-08 spectrum (pushed); the
-- lease/ownership kinds are data rows, no owner-frozen item is built.
-- Mirror: apps/api/prisma/migrations/202612312323_feat30_site_exit/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.site_exits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid, site_ref text NOT NULL DEFAULT '',
  intervention_id uuid, decision_id uuid,
  reason text NOT NULL DEFAULT '',
  ownership_type text NOT NULL DEFAULT 'leased'
    CHECK (ownership_type IN ('owned','leased','shared')),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','in_progress','closed','cancelled')),
  rfd_approved_at timestamptz, closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_ref, intervention_id));
CREATE TABLE IF NOT EXISTS public.site_exit_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exit_id uuid NOT NULL REFERENCES public.site_exits(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('lease','sharing','power_account',
    'spectrum','circuits','fuel','access_keys','assets','waste',
    'documents','cost_close')),
  linked_record text NOT NULL DEFAULT '',
  required boolean NOT NULL DEFAULT true,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','done','waived')),
  monthly_cost numeric NOT NULL DEFAULT 0 CHECK (monthly_cost >= 0),
  evidence text NOT NULL DEFAULT '', done_at timestamptz, ended_at date,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (exit_id, kind));
CREATE TABLE IF NOT EXISTS public.site_exit_cost_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exit_id uuid NOT NULL REFERENCES public.site_exits(id) ON DELETE CASCADE,
  kind text NOT NULL DEFAULT 'cost_close', amount numeric NOT NULL DEFAULT 0,
  cost_date date NOT NULL DEFAULT current_date, ref text NOT NULL DEFAULT '',
  after_exit boolean NOT NULL DEFAULT false, alert_state text NOT NULL DEFAULT 'none'
    CHECK (alert_state IN ('none','raised','acknowledged')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (exit_id, ref, cost_date));

CREATE OR REPLACE FUNCTION public.site_exit_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('sites.exit');
BEGIN
  RETURN '{"enabled":false,"roles":["RFD_TL","ACQ_TEAM","FIN_OFFICER"],"required_items":{"leased":["lease","power_account","spectrum","circuits","fuel","access_keys","assets","waste","documents","cost_close"],"owned":["power_account","spectrum","circuits","fuel","access_keys","assets","waste","documents","cost_close"],"shared":["sharing","power_account","spectrum","circuits","access_keys","assets","documents","cost_close"]}}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.site_exit_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.site_exit_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

-- Created on RFD approval. Items come from the settings required list
-- for the ownership type, filtered to features that are on: spectrum
-- only with FEAT-08 on, waste only with the environment feature on.
CREATE OR REPLACE FUNCTION public.site_exit_create(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: site exit door, audited; RFD approval required.
DECLARE
  v_id uuid; v_ownership text := coalesce(p ->> 'ownership_type','leased');
  v_features jsonb := coalesce(p -> 'features_on', '["spectrum","waste"]'::jsonb);
  v_kind text;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.site_exit_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((p ->> 'rfd_approved')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.site_exits
    (site_id, site_ref, intervention_id, decision_id, reason,
     ownership_type, status, rfd_approved_at)
  VALUES (nullif(p ->> 'site_id','')::uuid, coalesce(p ->> 'site_ref',''),
    nullif(p ->> 'intervention_id','')::uuid,
    nullif(p ->> 'decision_id','')::uuid, coalesce(p ->> 'reason',''),
    v_ownership, 'open', now())
  ON CONFLICT (site_ref, intervention_id) DO UPDATE SET
    reason = EXCLUDED.reason, ownership_type = EXCLUDED.ownership_type,
    updated_at = now()
  RETURNING id INTO v_id;
  FOR v_kind IN
    SELECT x FROM jsonb_array_elements_text(
      public.site_exit_cfg() -> 'required_items' -> v_ownership) x
  LOOP
    IF (v_kind = 'spectrum' AND NOT (v_features ? 'spectrum'))
       OR (v_kind = 'waste' AND NOT (v_features ? 'waste')) THEN
      CONTINUE;
    END IF;
    INSERT INTO public.site_exit_items (exit_id, kind, required, monthly_cost)
    VALUES (v_id, v_kind, true,
      coalesce((p -> 'monthly_costs' ->> v_kind)::numeric, 0))
    ON CONFLICT (exit_id, kind) DO NOTHING;
  END LOOP;
  RETURN public.site_exit_json(v_id);
END $$;

CREATE OR REPLACE FUNCTION public.site_exit_json(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: read door for one exit with open items and money running.
DECLARE v jsonb;
BEGIN
  PERFORM public.site_exit_gate(false);
  SELECT to_jsonb(e) || jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.kind)
      FROM public.site_exit_items i WHERE i.exit_id = e.id), '[]'::jsonb),
    'open_required', (SELECT count(*) FROM public.site_exit_items i
      WHERE i.exit_id = e.id AND i.required AND i.state = 'open'),
    'money_still_running', coalesce((SELECT sum(i.monthly_cost)
      FROM public.site_exit_items i
      WHERE i.exit_id = e.id AND i.state = 'open'), 0),
    'cost_after_exit', coalesce((SELECT sum(c.amount)
      FROM public.site_exit_cost_lines c
      WHERE c.exit_id = e.id AND c.after_exit), 0),
    'days_rfd_to_last_cost', (SELECT CASE WHEN max(c.cost_date) IS NULL
        OR e.rfd_approved_at IS NULL THEN NULL
        ELSE max(c.cost_date) - e.rfd_approved_at::date END
      FROM public.site_exit_cost_lines c WHERE c.exit_id = e.id))
  INTO v FROM public.site_exits e WHERE e.id = p_id;
  IF v IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.site_exit_item_close(p_id uuid, p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: item close door, audited; evidence required.
DECLARE v_exit uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.site_exit_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p ->> 'evidence','') = '' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE public.site_exit_items SET state = 'done', done_at = now(),
    evidence = p ->> 'evidence',
    linked_record = coalesce(nullif(p ->> 'linked_record',''), linked_record),
    ended_at = coalesce(nullif(p ->> 'ended_at','')::date, current_date),
    updated_at = now()
  WHERE id = p_id RETURNING exit_id INTO v_exit;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.site_exits SET status = 'in_progress', updated_at = now()
   WHERE id = v_exit AND status = 'open';
  RETURN public.site_exit_json(v_exit);
END $$;

-- Items close from their own records: ending the lease (or power
-- account, licence, circuit) closes the matching open item by itself.
CREATE OR REPLACE FUNCTION public.site_exit_linked_ended(
  p_kind text, p_linked_record text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: linked-record end door, audited.
DECLARE v_closed bigint;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.site_exit_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  UPDATE public.site_exit_items SET state = 'done', done_at = now(),
    ended_at = current_date,
    evidence = 'Linked record ended: ' || p_linked_record, updated_at = now()
  WHERE kind = p_kind AND linked_record = p_linked_record AND state = 'open';
  GET DIAGNOSTICS v_closed = ROW_COUNT;
  RETURN jsonb_build_object('kind', p_kind, 'linked_record', p_linked_record,
    'items_closed', v_closed);
END $$;

-- A site with an active lease line cannot reach closed: any open
-- required item refuses the close.
CREATE OR REPLACE FUNCTION public.site_exit_close(p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: exit close door, audited.
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.site_exit_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF EXISTS (SELECT 1 FROM public.site_exit_items
             WHERE exit_id = p_id AND required AND state = 'open') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE public.site_exits SET status = 'closed', closed_at = now(),
    updated_at = now() WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.site_exit_json(p_id);
END $$;

CREATE OR REPLACE FUNCTION public.site_exit_cost_record(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: cost line door, audited; cost after exit raises alert.
DECLARE v_exit public.site_exits%ROWTYPE; v_after boolean; v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.site_exit_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO v_exit FROM public.site_exits
   WHERE id = (p ->> 'exit_id')::uuid;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  v_after := v_exit.closed_at IS NOT NULL
    AND coalesce(nullif(p ->> 'cost_date','')::date, current_date)
        > v_exit.closed_at::date;
  INSERT INTO public.site_exit_cost_lines
    (exit_id, kind, amount, cost_date, ref, after_exit, alert_state)
  VALUES (v_exit.id, coalesce(p ->> 'kind','cost_close'),
    coalesce((p ->> 'amount')::numeric, 0),
    coalesce(nullif(p ->> 'cost_date','')::date, current_date),
    coalesce(p ->> 'ref',''), v_after,
    CASE WHEN v_after THEN 'raised' ELSE 'none' END)
  ON CONFLICT (exit_id, ref, cost_date) DO UPDATE SET
    amount = EXCLUDED.amount, after_exit = EXCLUDED.after_exit,
    alert_state = EXCLUDED.alert_state
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.site_exit_cost_lines x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.site_exit_dashboard_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: read door; open items, money running, cost after exit.
BEGIN
  PERFORM public.site_exit_gate(false);
  RETURN jsonb_build_object(
    'cfg', public.site_exit_cfg(),
    'exits', coalesce((SELECT jsonb_agg(public.site_exit_json(e.id)
        ORDER BY e.created_at DESC)
      FROM (SELECT id, created_at FROM public.site_exits
            ORDER BY created_at DESC LIMIT 100) e), '[]'::jsonb),
    'alerts', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.cost_date DESC)
      FROM public.site_exit_cost_lines c WHERE c.alert_state = 'raised'),
      '[]'::jsonb),
    'kpi', jsonb_build_object(
      'open_exits', (SELECT count(*) FROM public.site_exits
        WHERE status IN ('open','in_progress')),
      'closed_exits', (SELECT count(*) FROM public.site_exits
        WHERE status = 'closed'),
      'money_still_running', coalesce((SELECT sum(i.monthly_cost)
        FROM public.site_exit_items i WHERE i.state = 'open'), 0),
      'cost_paid_after_exit', coalesce((SELECT sum(c.amount)
        FROM public.site_exit_cost_lines c WHERE c.after_exit), 0)));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['site_exits','site_exit_items','site_exit_cost_lines'] LOOP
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

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('sites.exit','sites','object',
   '{"enabled":false,"roles":["RFD_TL","ACQ_TEAM","FIN_OFFICER"],"required_items":{"leased":["lease","power_account","spectrum","circuits","fuel","access_keys","assets","waste","documents","cost_close"],"owned":["power_account","spectrum","circuits","fuel","access_keys","assets","waste","documents","cost_close"],"shared":["sharing","power_account","spectrum","circuits","access_keys","assets","documents","cost_close"]}}'::jsonb,
   NULL,'/settings/sites/exit',
   'Site exit required items per ownership type and exit roles.',
   '202612312323 FEAT-30',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"sites/exit","label_en":"Site exit","label_ar":"خروج الموقع","order":56}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/sites","en":"Sites","ar":"المواقع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['site_exit_cfg()','site_exit_gate(boolean)','site_exit_create(jsonb,text)','site_exit_json(uuid)','site_exit_item_close(uuid,jsonb,text)','site_exit_linked_ended(text,text,text)','site_exit_close(uuid,text)','site_exit_cost_record(jsonb,text)','site_exit_dashboard_json()'] LOOP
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
