-- 9927_construction_pack: delay recovery, claims, extension-of-time notices and deadlines, HSE safety,
-- final account and handover, on the contract lifecycle carrier. Mirror: db/sql/9927_construction_pack.sql.
-- Additive only, stacked on 9636. Settings construction.pack default off; while off every function answers
-- not_found. Reads need the contract_lifecycle view grant and are filtered to the caller's regions and
-- project memberships in SQL (construction_pack_scope_visible), the same scope the API checks; a record
-- whose contract/project/site reference does not resolve to a scope the caller holds is visible only to a
-- System Admin (fail closed, no leak). Writes need admin.settings edit, a reason, and are audited; admins are notified through the
-- central notification engine (notify_emit) when the notify_admins setting is on.
SELECT set_config('app.region_ids', '*', true);
CREATE TABLE public.construction_delay_recovery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  contract_ref text, project_ref text, title_en text NOT NULL, title_ar text,
  delay_days integer NOT NULL DEFAULT 0 CHECK (delay_days >= 0), recovered_days integer NOT NULL DEFAULT 0 CHECK (recovered_days >= 0),
  cause text CHECK (cause IS NULL OR cause IN ('employer','contractor','neutral','force_majeure','concurrent')),
  recovery_plan text, owner_id uuid REFERENCES public.users(id), due_date date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','recovered','accepted','closed')),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX construction_delay_recovery_code_live_idx ON public.construction_delay_recovery (code) WHERE removed_at IS NULL;
CREATE TABLE public.construction_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  contract_ref text, project_ref text, title_en text NOT NULL, title_ar text,
  claim_kind text NOT NULL DEFAULT 'time' CHECK (claim_kind IN ('time','cost','time_and_cost','disruption','acceleration')),
  event_date date, notice_date date, notice_deadline date, amount numeric(18,2) CHECK (amount IS NULL OR amount >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'), days_claimed integer CHECK (days_claimed IS NULL OR days_claimed >= 0),
  days_awarded integer CHECK (days_awarded IS NULL OR days_awarded >= 0), amount_awarded numeric(18,2),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','notified','submitted','under_review','approved','partly_approved','rejected','settled','withdrawn')),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz,
  CHECK (notice_date IS NULL OR event_date IS NULL OR notice_date >= event_date));
CREATE UNIQUE INDEX construction_claims_code_live_idx ON public.construction_claims (code) WHERE removed_at IS NULL;
CREATE TABLE public.construction_eot_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  contract_ref text, project_ref text, title_en text NOT NULL, title_ar text,
  event_date date NOT NULL, notice_date date, notice_deadline date NOT NULL, response_deadline date,
  days_requested integer NOT NULL DEFAULT 0 CHECK (days_requested >= 0), days_granted integer CHECK (days_granted IS NULL OR days_granted >= 0),
  revised_completion_date date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','notified','particulars_submitted','under_review','granted','partly_granted','rejected','withdrawn')),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX construction_eot_notices_code_live_idx ON public.construction_eot_notices (code) WHERE removed_at IS NULL;
CREATE TABLE public.construction_hse_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  project_ref text, site_ref text, title_en text NOT NULL, title_ar text,
  event_kind text NOT NULL DEFAULT 'near_miss' CHECK (event_kind IN ('near_miss','first_aid','medical_treatment','lost_time_injury','fatality','environmental','property_damage','unsafe_act','unsafe_condition')),
  occurred_at timestamptz NOT NULL DEFAULT now(), lost_days integer NOT NULL DEFAULT 0 CHECK (lost_days >= 0),
  man_hours numeric(14,2) CHECK (man_hours IS NULL OR man_hours > 0), root_cause text, corrective_action text,
  owner_id uuid REFERENCES public.users(id), due_date date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','investigating','action_in_progress','closed')),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX construction_hse_events_code_live_idx ON public.construction_hse_events (code) WHERE removed_at IS NULL;
CREATE TABLE public.construction_final_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  contract_ref text, project_ref text, title_en text NOT NULL, title_ar text,
  currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  original_value numeric(18,2) NOT NULL DEFAULT 0, variations_value numeric(18,2) NOT NULL DEFAULT 0,
  claims_value numeric(18,2) NOT NULL DEFAULT 0, deductions numeric(18,2) NOT NULL DEFAULT 0,
  retention_released numeric(18,2) NOT NULL DEFAULT 0, previously_paid numeric(18,2) NOT NULL DEFAULT 0,
  completion_date date, final_account_due date, handover_date date, defects_end_date date,
  handover_checklist jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','under_review','agreed','certified','paid','disputed','closed')),
  version integer NOT NULL DEFAULT 1, created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz);
CREATE UNIQUE INDEX construction_final_accounts_code_live_idx ON public.construction_final_accounts (code) WHERE removed_at IS NULL;
ALTER TABLE public.construction_delay_recovery ENABLE ROW LEVEL SECURITY; ALTER TABLE public.construction_delay_recovery FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.construction_delay_recovery FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.construction_delay_recovery FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.construction_claims ENABLE ROW LEVEL SECURITY; ALTER TABLE public.construction_claims FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.construction_claims FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.construction_claims FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.construction_eot_notices ENABLE ROW LEVEL SECURITY; ALTER TABLE public.construction_eot_notices FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.construction_eot_notices FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.construction_eot_notices FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.construction_hse_events ENABLE ROW LEVEL SECURITY; ALTER TABLE public.construction_hse_events FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.construction_hse_events FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.construction_hse_events FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.construction_final_accounts ENABLE ROW LEVEL SECURITY; ALTER TABLE public.construction_final_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.construction_final_accounts FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.construction_final_accounts FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();


INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('construction.pack', '{"enabled": false, "eot_notice_days": 28, "eot_response_days": 42, "claim_notice_days": 28, "delay_recovery_trigger_days": 14, "hse_ltifr_target": 1, "final_account_days": 90, "require_handover_checklist": true, "notify_admins": true}'::jsonb, 'Construction pack: delay recovery, claims, EOT notices, HSE, final account and handover. Off by default.', now()) ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.construction_pack_settings() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "eot_notice_days": 28, "eot_response_days": 42, "claim_notice_days": 28, "delay_recovery_trigger_days": 14, "hse_ltifr_target": 1, "final_account_days": 90, "require_handover_checklist": true, "notify_admins": true}'::jsonb;
BEGIN SELECT s.value INTO v FROM public.settings s WHERE s.key = 'construction.pack';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF; RETURN d || v; END $$;
CREATE OR REPLACE FUNCTION public.construction_pack_settings_state() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN IF public.app_actor() IS NULL
     OR NOT (public.app_has_permission(public.app_actor(), 'contract_lifecycle', 'view')
             OR public.app_has_permission(public.app_actor(), 'contract_lifecycle', 'edit'))
  THEN RAISE EXCEPTION 'no right to view the construction pack' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.construction_pack_settings(), 'version', public.settings_etag('construction.pack'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'construction.pack')); END $$;
CREATE OR REPLACE FUNCTION public.admin_set_construction_pack_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true); PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"enabled": false, "eot_notice_days": 28, "eot_response_days": 42, "claim_notice_days": 28, "delay_recovery_trigger_days": 14, "hse_ltifr_target": 1, "final_account_days": 90, "require_handover_checklist": true, "notify_admins": true}'::jsonb)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/settings', 'invalid', 'Only the known settings keys and an enabled flag.'))); END IF;
  nxt := ('{"enabled": false, "eot_notice_days": 28, "eot_response_days": 42, "claim_notice_days": 28, "delay_recovery_trigger_days": 14, "hse_ltifr_target": 1, "final_account_days": 90, "require_handover_checklist": true, "notify_admins": true}'::jsonb) || p_body;
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('construction.pack', '{"enabled": false, "eot_notice_days": 28, "eot_response_days": 42, "claim_notice_days": 28, "delay_recovery_trigger_days": 14, "hse_ltifr_target": 1, "final_account_days": 90, "require_handover_checklist": true, "notify_admins": true}'::jsonb, 'Construction pack: delay recovery, claims, EOT notices, HSE, final account and handover. Off by default.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'construction.pack' FOR UPDATE; cur := public.construction_pack_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('construction.pack') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'construction.pack';
  PERFORM public.log_audit_write('construction_pack_settings_update', 'setting', 'construction.pack', cur, nxt, btrim(p_reason));
  RETURN public.construction_pack_settings_state(); END $$;
CREATE OR REPLACE FUNCTION public.construction_pack_gate() RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN IF public.app_actor() IS NULL
     OR NOT public.app_has_permission(public.app_actor(), 'contract_lifecycle', 'view')
  THEN RAISE EXCEPTION 'no right to view the construction pack' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.construction_pack_settings() ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('not_found'); END IF; END $$;
-- Scope of one construction record for the signed-in caller: the contract_lifecycle view regions
-- (wf_actor_regions, null = every region) and project membership (app_project_visible) of every scope the
-- record references -- its contract (through the contract's site and project label), its project and its
-- site. Every reference that is present must resolve and be in scope; a record with no resolvable scope
-- anchor is visible only to a System Admin, so an out-of-region or non-member record never leaks.
CREATE OR REPLACE FUNCTION public.construction_pack_scope_visible(p_contract_ref text, p_project_ref text, p_site_ref text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  regs int[] := public.wf_actor_regions('contract_lifecycle', 'view');
  anchored boolean := false;
  r record;
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  IF p_site_ref IS NOT NULL AND btrim(p_site_ref) <> '' THEN
    SELECT s.region_id, s.project_id INTO r FROM public.sites s
     WHERE s.site_code = p_site_ref OR s.id::text = p_site_ref LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    anchored := true;
    IF regs IS NOT NULL AND NOT (r.region_id = ANY (regs)) THEN RETURN false; END IF;
    IF NOT public.app_project_visible(r.project_id) THEN RETURN false; END IF;
  END IF;
  IF p_project_ref IS NOT NULL AND btrim(p_project_ref) <> '' THEN
    SELECT p.id AS project_id, p.region_id INTO r FROM public.projects p
     WHERE p.code = p_project_ref OR p.id::text = p_project_ref LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    anchored := true;
    IF regs IS NOT NULL AND r.region_id IS NOT NULL AND NOT (r.region_id = ANY (regs)) THEN RETURN false; END IF;
    IF NOT public.app_project_visible(r.project_id) THEN RETURN false; END IF;
  END IF;
  IF p_contract_ref IS NOT NULL AND btrim(p_contract_ref) <> '' THEN
    SELECT c.site_id, c.project_label INTO r FROM public.pmo_contracts c WHERE c.contract_ref = p_contract_ref LIMIT 1;
    IF NOT FOUND THEN RETURN false; END IF;
    IF r.site_id IS NOT NULL THEN
      anchored := true;
      SELECT s.region_id, s.project_id INTO r FROM public.sites s WHERE s.id = r.site_id;
      IF NOT FOUND THEN RETURN false; END IF;
      IF regs IS NOT NULL AND NOT (r.region_id = ANY (regs)) THEN RETURN false; END IF;
      IF NOT public.app_project_visible(r.project_id) THEN RETURN false; END IF;
    ELSIF r.project_label IS NOT NULL AND btrim(r.project_label) <> '' THEN
      SELECT p.id AS project_id, p.region_id INTO r FROM public.projects p
       WHERE p.code = r.project_label OR p.id::text = r.project_label LIMIT 1;
      IF NOT FOUND THEN RETURN false; END IF;
      anchored := true;
      IF regs IS NOT NULL AND r.region_id IS NOT NULL AND NOT (r.region_id = ANY (regs)) THEN RETURN false; END IF;
      IF NOT public.app_project_visible(r.project_id) THEN RETURN false; END IF;
    END IF;
  END IF;
  RETURN anchored;
END $$;

CREATE OR REPLACE FUNCTION public.construction_pack_json() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN PERFORM public.construction_pack_gate();
  RETURN jsonb_build_object('settings', public.construction_pack_settings(),
   'delay_recovery', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,contract_ref,project_ref,title_en,title_ar,delay_days,recovered_days,cause,recovery_plan,owner_id,due_date,status,version FROM public.construction_delay_recovery WHERE removed_at IS NULL AND public.construction_pack_scope_visible(contract_ref, project_ref, NULL)) x),'[]'::jsonb),
   'claims', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,contract_ref,project_ref,title_en,title_ar,claim_kind,event_date,notice_date,notice_deadline,amount,currency,days_claimed,days_awarded,amount_awarded,status,version FROM public.construction_claims WHERE removed_at IS NULL AND public.construction_pack_scope_visible(contract_ref, project_ref, NULL)) x),'[]'::jsonb),
   'eot_notices', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.notice_deadline) FROM (SELECT id,code,contract_ref,project_ref,title_en,title_ar,event_date,notice_date,notice_deadline,response_deadline,days_requested,days_granted,revised_completion_date,status,version FROM public.construction_eot_notices WHERE removed_at IS NULL AND public.construction_pack_scope_visible(contract_ref, project_ref, NULL)) x),'[]'::jsonb),
   'hse_events', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.occurred_at DESC) FROM (SELECT id,code,project_ref,site_ref,title_en,title_ar,event_kind,occurred_at,lost_days,man_hours,root_cause,corrective_action,owner_id,due_date,status,version FROM public.construction_hse_events WHERE removed_at IS NULL AND public.construction_pack_scope_visible(NULL, project_ref, site_ref)) x),'[]'::jsonb),
   'final_accounts', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code) FROM (SELECT id,code,contract_ref,project_ref,title_en,title_ar,currency,original_value,variations_value,claims_value,deductions,retention_released,previously_paid,(original_value+variations_value+claims_value-deductions-previously_paid) AS balance_due,completion_date,final_account_due,handover_date,defects_end_date,handover_checklist,status,version FROM public.construction_final_accounts WHERE removed_at IS NULL AND public.construction_pack_scope_visible(contract_ref, project_ref, NULL)) x),'[]'::jsonb));
END $$;
-- Deadlines picture: late or due-soon EOT/claim notices, overdue recovery and HSE actions, final accounts due,
-- and the LTIFR (lost-time injuries per million man-hours) against the configured target.
CREATE OR REPLACE FUNCTION public.construction_deadlines_json() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.construction_pack_settings(); lti int; mh numeric;
BEGIN PERFORM public.construction_pack_gate();
  SELECT count(*) FILTER (WHERE event_kind IN ('lost_time_injury','fatality')), coalesce(sum(man_hours),0) INTO lti, mh
    FROM public.construction_hse_events WHERE removed_at IS NULL AND public.construction_pack_scope_visible(NULL, project_ref, site_ref);
  RETURN jsonb_build_object(
   'eot_notice_overdue', (SELECT count(*) FROM public.construction_eot_notices WHERE removed_at IS NULL AND public.construction_pack_scope_visible(contract_ref, project_ref, NULL) AND notice_date IS NULL AND notice_deadline < current_date AND status NOT IN ('withdrawn','rejected')),
   'eot_response_overdue', (SELECT count(*) FROM public.construction_eot_notices WHERE removed_at IS NULL AND public.construction_pack_scope_visible(contract_ref, project_ref, NULL) AND response_deadline IS NOT NULL AND response_deadline < current_date AND status IN ('notified','particulars_submitted','under_review')),
   'claim_notice_overdue', (SELECT count(*) FROM public.construction_claims WHERE removed_at IS NULL AND public.construction_pack_scope_visible(contract_ref, project_ref, NULL) AND notice_date IS NULL AND notice_deadline IS NOT NULL AND notice_deadline < current_date AND status NOT IN ('withdrawn','rejected','settled')),
   'recovery_overdue', (SELECT count(*) FROM public.construction_delay_recovery WHERE removed_at IS NULL AND public.construction_pack_scope_visible(contract_ref, project_ref, NULL) AND due_date IS NOT NULL AND due_date < current_date AND status IN ('open','in_progress')),
   'hse_action_overdue', (SELECT count(*) FROM public.construction_hse_events WHERE removed_at IS NULL AND public.construction_pack_scope_visible(NULL, project_ref, site_ref) AND due_date IS NOT NULL AND due_date < current_date AND status <> 'closed'),
   'final_account_overdue', (SELECT count(*) FROM public.construction_final_accounts WHERE removed_at IS NULL AND public.construction_pack_scope_visible(contract_ref, project_ref, NULL) AND final_account_due IS NOT NULL AND final_account_due < current_date AND status IN ('draft','submitted','under_review')),
   'ltifr', CASE WHEN mh > 0 THEN round(lti * 1000000 / mh, 3) END, 'ltifr_target', st -> 'hse_ltifr_target');
END $$;
CREATE OR REPLACE FUNCTION public.construction_pack_save(p_kind text, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); st jsonb := public.construction_pack_settings(); nid uuid; ver int; recipients uuid[];
BEGIN
  PERFORM public.construction_pack_gate(); PERFORM public.calc_require_admin('settings', true); PERFORM public.calc_require_reason(p_reason);
  -- A record may only be written into a scope the caller holds (region and project membership);
  -- a System Admin holds every scope. An unresolvable reference fails closed for everyone else.
  IF NOT public.construction_pack_scope_visible(nullif(p_body->>'contract_ref',''), nullif(p_body->>'project_ref',''), nullif(p_body->>'site_ref','')) THEN
    RAISE EXCEPTION 'construction record outside your regions or projects' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind = 'delay_recovery' THEN
    INSERT INTO public.construction_delay_recovery (code,contract_ref,project_ref,title_en,title_ar,delay_days,recovered_days,cause,recovery_plan,owner_id,due_date,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'contract_ref',''),nullif(p_body->>'project_ref',''),p_body->>'title_en',nullif(p_body->>'title_ar',''),
      coalesce((p_body->>'delay_days')::int,0),coalesce((p_body->>'recovered_days')::int,0),nullif(p_body->>'cause',''),nullif(p_body->>'recovery_plan',''),
      nullif(p_body->>'owner_id','')::uuid,nullif(p_body->>'due_date','')::date,coalesce(p_body->>'status','open'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET contract_ref=EXCLUDED.contract_ref,project_ref=EXCLUDED.project_ref,title_en=EXCLUDED.title_en,title_ar=EXCLUDED.title_ar,
      delay_days=EXCLUDED.delay_days,recovered_days=EXCLUDED.recovered_days,cause=EXCLUDED.cause,recovery_plan=EXCLUDED.recovery_plan,owner_id=EXCLUDED.owner_id,
      due_date=EXCLUDED.due_date,status=EXCLUDED.status,version=public.construction_delay_recovery.version+1,updated_by=actor,updated_at=now()
    RETURNING id,version INTO nid,ver;
  ELSIF p_kind = 'claim' THEN
    INSERT INTO public.construction_claims (code,contract_ref,project_ref,title_en,title_ar,claim_kind,event_date,notice_date,notice_deadline,amount,currency,days_claimed,days_awarded,amount_awarded,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'contract_ref',''),nullif(p_body->>'project_ref',''),p_body->>'title_en',nullif(p_body->>'title_ar',''),
      coalesce(p_body->>'claim_kind','time'),nullif(p_body->>'event_date','')::date,nullif(p_body->>'notice_date','')::date,
      coalesce(nullif(p_body->>'notice_deadline','')::date, nullif(p_body->>'event_date','')::date + coalesce((st->>'claim_notice_days')::int,28)),
      nullif(p_body->>'amount','')::numeric,coalesce(p_body->>'currency','USD'),nullif(p_body->>'days_claimed','')::int,
      nullif(p_body->>'days_awarded','')::int,nullif(p_body->>'amount_awarded','')::numeric,coalesce(p_body->>'status','draft'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET contract_ref=EXCLUDED.contract_ref,project_ref=EXCLUDED.project_ref,title_en=EXCLUDED.title_en,title_ar=EXCLUDED.title_ar,
      claim_kind=EXCLUDED.claim_kind,event_date=EXCLUDED.event_date,notice_date=EXCLUDED.notice_date,notice_deadline=EXCLUDED.notice_deadline,amount=EXCLUDED.amount,
      currency=EXCLUDED.currency,days_claimed=EXCLUDED.days_claimed,days_awarded=EXCLUDED.days_awarded,amount_awarded=EXCLUDED.amount_awarded,status=EXCLUDED.status,
      version=public.construction_claims.version+1,updated_by=actor,updated_at=now() RETURNING id,version INTO nid,ver;
  ELSIF p_kind = 'eot_notice' THEN
    INSERT INTO public.construction_eot_notices (code,contract_ref,project_ref,title_en,title_ar,event_date,notice_date,notice_deadline,response_deadline,days_requested,days_granted,revised_completion_date,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'contract_ref',''),nullif(p_body->>'project_ref',''),p_body->>'title_en',nullif(p_body->>'title_ar',''),
      (p_body->>'event_date')::date,nullif(p_body->>'notice_date','')::date,
      coalesce(nullif(p_body->>'notice_deadline','')::date,(p_body->>'event_date')::date + coalesce((st->>'eot_notice_days')::int,28)),
      coalesce(nullif(p_body->>'response_deadline','')::date,nullif(p_body->>'notice_date','')::date + coalesce((st->>'eot_response_days')::int,42)),
      coalesce((p_body->>'days_requested')::int,0),nullif(p_body->>'days_granted','')::int,nullif(p_body->>'revised_completion_date','')::date,
      coalesce(p_body->>'status','draft'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET contract_ref=EXCLUDED.contract_ref,project_ref=EXCLUDED.project_ref,title_en=EXCLUDED.title_en,title_ar=EXCLUDED.title_ar,
      event_date=EXCLUDED.event_date,notice_date=EXCLUDED.notice_date,notice_deadline=EXCLUDED.notice_deadline,response_deadline=EXCLUDED.response_deadline,
      days_requested=EXCLUDED.days_requested,days_granted=EXCLUDED.days_granted,revised_completion_date=EXCLUDED.revised_completion_date,status=EXCLUDED.status,
      version=public.construction_eot_notices.version+1,updated_by=actor,updated_at=now() RETURNING id,version INTO nid,ver;
  ELSIF p_kind = 'hse_event' THEN
    INSERT INTO public.construction_hse_events (code,project_ref,site_ref,title_en,title_ar,event_kind,occurred_at,lost_days,man_hours,root_cause,corrective_action,owner_id,due_date,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'project_ref',''),nullif(p_body->>'site_ref',''),p_body->>'title_en',nullif(p_body->>'title_ar',''),
      coalesce(p_body->>'event_kind','near_miss'),coalesce(nullif(p_body->>'occurred_at','')::timestamptz,now()),coalesce((p_body->>'lost_days')::int,0),
      nullif(p_body->>'man_hours','')::numeric,nullif(p_body->>'root_cause',''),nullif(p_body->>'corrective_action',''),
      nullif(p_body->>'owner_id','')::uuid,nullif(p_body->>'due_date','')::date,coalesce(p_body->>'status','open'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET project_ref=EXCLUDED.project_ref,site_ref=EXCLUDED.site_ref,title_en=EXCLUDED.title_en,title_ar=EXCLUDED.title_ar,
      event_kind=EXCLUDED.event_kind,occurred_at=EXCLUDED.occurred_at,lost_days=EXCLUDED.lost_days,man_hours=EXCLUDED.man_hours,root_cause=EXCLUDED.root_cause,
      corrective_action=EXCLUDED.corrective_action,owner_id=EXCLUDED.owner_id,due_date=EXCLUDED.due_date,status=EXCLUDED.status,
      version=public.construction_hse_events.version+1,updated_by=actor,updated_at=now() RETURNING id,version INTO nid,ver;
  ELSIF p_kind = 'final_account' THEN
    IF coalesce((st->>'require_handover_checklist')::boolean,true) AND coalesce(p_body->>'status','draft') IN ('agreed','certified','paid','closed')
       AND coalesce(p_body->'handover_checklist','{}'::jsonb) = '{}'::jsonb THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/handover_checklist','required','A handover checklist is required before the final account is agreed.'))); END IF;
    INSERT INTO public.construction_final_accounts (code,contract_ref,project_ref,title_en,title_ar,currency,original_value,variations_value,claims_value,deductions,retention_released,previously_paid,completion_date,final_account_due,handover_date,defects_end_date,handover_checklist,status,created_by,updated_by)
    VALUES (p_body->>'code',nullif(p_body->>'contract_ref',''),nullif(p_body->>'project_ref',''),p_body->>'title_en',nullif(p_body->>'title_ar',''),
      coalesce(p_body->>'currency','USD'),coalesce((p_body->>'original_value')::numeric,0),coalesce((p_body->>'variations_value')::numeric,0),
      coalesce((p_body->>'claims_value')::numeric,0),coalesce((p_body->>'deductions')::numeric,0),coalesce((p_body->>'retention_released')::numeric,0),
      coalesce((p_body->>'previously_paid')::numeric,0),nullif(p_body->>'completion_date','')::date,
      coalesce(nullif(p_body->>'final_account_due','')::date,nullif(p_body->>'completion_date','')::date + coalesce((st->>'final_account_days')::int,90)),
      nullif(p_body->>'handover_date','')::date,nullif(p_body->>'defects_end_date','')::date,coalesce(p_body->'handover_checklist','{}'::jsonb),
      coalesce(p_body->>'status','draft'),actor,actor)
    ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET contract_ref=EXCLUDED.contract_ref,project_ref=EXCLUDED.project_ref,title_en=EXCLUDED.title_en,title_ar=EXCLUDED.title_ar,
      currency=EXCLUDED.currency,original_value=EXCLUDED.original_value,variations_value=EXCLUDED.variations_value,claims_value=EXCLUDED.claims_value,
      deductions=EXCLUDED.deductions,retention_released=EXCLUDED.retention_released,previously_paid=EXCLUDED.previously_paid,completion_date=EXCLUDED.completion_date,
      final_account_due=EXCLUDED.final_account_due,handover_date=EXCLUDED.handover_date,defects_end_date=EXCLUDED.defects_end_date,
      handover_checklist=EXCLUDED.handover_checklist,status=EXCLUDED.status,version=public.construction_final_accounts.version+1,updated_by=actor,updated_at=now()
    RETURNING id,version INTO nid,ver;
  ELSE PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind','invalid','delay_recovery, claim, eot_notice, hse_event or final_account.'))); END IF;
  PERFORM public.log_audit_write('construction_pack_' || p_kind || '_save','construction_pack',nid::text,NULL,jsonb_build_object('kind',p_kind,'version',ver),btrim(p_reason));
  IF coalesce((st->>'notify_admins')::boolean,true) THEN
    SELECT coalesce(array_agg(u),'{}'::uuid[]) INTO recipients FROM (SELECT public.notify_admin_ids() AS u) s WHERE u IS NOT NULL AND u <> actor;
    IF cardinality(recipients) > 0 THEN
      PERFORM public.notify_emit(recipients,'construction_pack_update','Construction ' || p_kind || ' saved: ' || coalesce(p_body->>'code',''),
        btrim(p_reason),'/settings/screens/contract-lifecycle',NULL,NULL,'construction_pack','title',NULL); END IF; END IF;
  RETURN jsonb_build_object('id',nid,'version',ver); END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.construction_delay_recovery, public.construction_claims, public.construction_eot_notices, public.construction_hse_events, public.construction_final_accounts TO pmis_definer;
GRANT SELECT ON public.sites, public.projects, public.project_members, public.pmo_contracts TO pmis_definer;
GRANT SELECT, DELETE ON public.construction_delay_recovery, public.construction_claims, public.construction_eot_notices, public.construction_hse_events, public.construction_final_accounts TO pmis_reset_owner;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['construction_pack_settings()', 'construction_pack_settings_state()', 'admin_set_construction_pack_settings(jsonb,text,integer)', 'construction_pack_gate()', 'construction_pack_scope_visible(text,text,text)', 'construction_pack_json()', 'construction_deadlines_json()', 'construction_pack_save(text,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f); END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.construction_pack_settings_state(), public.admin_set_construction_pack_settings(jsonb,text,integer), public.construction_pack_json(), public.construction_deadlines_json(), public.construction_pack_save(text,jsonb,text) TO pmis_app;
    REVOKE ALL ON public.construction_delay_recovery, public.construction_claims, public.construction_eot_notices, public.construction_hse_events, public.construction_final_accounts FROM sham_app, pmis_app; END IF; END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('construction_pack_applied','workflow',NULL,jsonb_build_object('migration',9927,'note','Construction delay recovery, claims, EOT notices, HSE, final account and handover, off by default.'),
 'Global-comparison gaps (migration 9927): construction pack, off by default.');

-- Settings registry declaration for the key seeded above (the registry of
-- 9639 runs before this migration in lexical order; declared with its seed
-- shape, complete settings, so the completeness check stays empty).
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('construction.pack', 'construction', 'object', '{"enabled": false, "eot_notice_days": 28, "eot_response_days": 42, "claim_notice_days": 28, "delay_recovery_trigger_days": 14, "hse_ltifr_target": 1, "final_account_days": 90, "require_handover_checklist": true, "notify_admins": true}'::jsonb, 'admin_set_construction_pack_settings', '/settings/screens/contract-lifecycle', 'Construction pack settings: delay recovery, claims, EOT notices, HSE and final account (migration 9927). Off by default.', 'construction pack registry (9927): key seeded by 9927, declared with its seed shape', now(), ARRAY['global'], '{"required_keys":["enabled","eot_notice_days","eot_response_days","claim_notice_days","delay_recovery_trigger_days","hse_ltifr_target","final_account_days","require_handover_checklist","notify_admins"]}'::jsonb, '{"control":"json","section":"screens/contract-lifecycle","label_en":"Construction pack settings","label_ar":"إعدادات حزمة الإنشاء","order":120}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/contract-lifecycle","en":"Contract lifecycle settings screen","ar":"شاشة إعدادات دورة حياة العقود"}]'::jsonb)
,
  ('site.esg_asset', 'site', 'object', '{"enabled": false, "diesel_co2e_kg_per_litre": 2.68, "grid_co2e_kg_per_kwh": 0.5, "esg_target_score": 70, "warranty_alert_days": 60, "maintenance_alert_days": 30, "notify_admins": true}'::jsonb, 'admin_set_site_esg_asset_settings', '/settings/screens/contract-lifecycle', 'Site ESG and asset lifecycle settings: emission factors, ESG target, warranty and maintenance alert windows (migration 10948). Off by default.', 'site ESG asset registry (9927): key seeded by 10948, declared here because lexical order runs 10948 before the 9639 registry', now(), ARRAY['global'], '{"required_keys":["enabled","diesel_co2e_kg_per_litre","grid_co2e_kg_per_kwh","esg_target_score","warranty_alert_days","maintenance_alert_days","notify_admins"]}'::jsonb, '{"control":"json","section":"screens/contract-lifecycle","label_en":"Site ESG / asset settings","label_ar":"إعدادات ESG للموقع والأصول","order":121}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/contract-lifecycle","en":"Contract lifecycle settings screen","ar":"شاشة إعدادات دورة حياة العقود"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Data reset classification: the construction pack tables are deleted with the sites
-- part (patched in place and idempotently like 9613/9636; the reset role
-- already holds SELECT/DELETE above).
DO $$
DECLARE def text;
  marker text := '(''document_site_overrides'', ''delete'', ''documents'', ''ARRAY[''''documents'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''construction_delay_recovery''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the document_site_overrides row was not found';
    END IF;
    def := replace(def, marker, marker
      || ' (''construction_delay_recovery'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),'
      || ' (''construction_claims'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),'
      || ' (''construction_eot_notices'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),'
      || ' (''construction_hse_events'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),'
      || ' (''construction_final_accounts'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
  END IF;
  EXECUTE def;
END $$;

DO $$
DECLARE r record; def text; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''construction_delay_recovery''' IN def) > 0 THEN
      found := true;
    ELSIF position('''baseline_entries'', ''baseline_versions'',' IN def) > 0 THEN
      -- The register anchor is no longer adjacent in the accumulated function;
      -- insert before the baseline rows, the anchor 9643/9646 use.
      def := replace(def, '''baseline_entries'', ''baseline_versions'',',
        '''construction_delay_recovery'', ''construction_claims'', ''construction_eot_notices'', ''construction_hse_events'', ''construction_final_accounts'', ''baseline_entries'', ''baseline_versions'',');
      EXECUTE def;
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN
    RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found';
  END IF;
END $$;
