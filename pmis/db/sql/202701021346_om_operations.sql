-- 202701021346_om_operations: O&M operations (carrier 5/8) -- faults, PM/CM/EM,
-- dispatch, SLA P1-P4, PM plans/job templates with first dues, skills,
-- safety, runbooks, and NOC/alarm/ticket/on-call evidence.
-- No parallel system: the work itself is a corrective_work_orders register
-- record (register engine owns approval/audit/region/Matrix); om_tickets is
-- only its operational envelope (SLA clock, dispatch, documented pauses)
-- linked 1:1 by work_order_record_id. PM generation creates the same kind of
-- record through the register create path. BREACHED is stamped once and
-- emitted once through the existing automation_event_outbox (dedupe key).
-- SLA formulas (one definition, mirrored in om-operations.rules.ts):
--   paused_seconds    = closed pauses + open pause up to now
--   effective_minutes = ((end - opened_at) - paused_seconds) / 60
--   response_due_at   = opened_at + response_minutes[P] + paused_seconds
--   resolution_due_at = opened_at + resolution_minutes[P] + paused_seconds
--   BREACHED          = effective_minutes > target while milestone unmet
-- A pause counts only documented: allowed reason code + note, else refused.
-- Door tables: FORCE RLS, sham_definer policy only, no sham_app grant; every
-- read/write goes through om_ops_* doors under the caller's custody scope
-- (region membership + corrective_work_orders grant; project/site carried).
-- No tenant column anywhere. No trigger is dropped. Baseline untouched (additive).
-- AI can_execute=false hard: no door is an AI execution path; HITL only.
-- Settings om.operations off by default; activation from Settings only.
-- Mirror: db/sql/202701021346_om_operations.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.operations',
        '{"enabled":false,"response_minutes":{"P1":30,"P2":60,"P3":240,"P4":480},"resolution_minutes":{"P1":240,"P2":480,"P3":1440,"P4":4320},"pause_reasons":["waiting_parts","waiting_access","waiting_customer","force_majeure"],"at_risk_pct":80,"require_skill_match":true,"require_safety_cert":true,"require_runbook_ack":true,"pm_lead_days":7}'::jsonb,
        'O&M operations (999724, carrier 5/8): faults/PM/CM/EM dispatch and SLA P1-P4 over corrective_work_orders. Off by default; response/resolution minutes per priority, documented pause reasons, skill/safety/runbook dispatch gates, PM lead days.',
        now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.operations', 'registers', 'object',
   '{"enabled":false,"response_minutes":{"P1":30,"P2":60,"P3":240,"P4":480},"resolution_minutes":{"P1":240,"P2":480,"P3":1440,"P4":4320},"pause_reasons":["waiting_parts","waiting_access","waiting_customer","force_majeure"],"at_risk_pct":80,"require_skill_match":true,"require_safety_cert":true,"require_runbook_ack":true,"pm_lead_days":7}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'O&M operations (999724): enable switch, SLA P1-P4 response/resolution minutes, documented pause reasons, dispatch skill/safety/runbook gates and PM lead days.',
   'om operations (999724)', now(), ARRAY['global'],
   '{"required_keys":["enabled","response_minutes","resolution_minutes","pause_reasons","at_risk_pct","require_skill_match","require_safety_cert","require_runbook_ack","pm_lead_days"]}'::jsonb,
   '{"control":"json","section":"registers/om-operations","label_en":"O&M operations","label_ar":"تشغيل التشغيل والصيانة","order":724}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/om/operations","en":"O&M operations board","ar":"لوحة تشغيل التشغيل والصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- NOC/alarm evidence. Column set is a superset of the KPI carrier's door
-- table, so either carrier may land first (CREATE/ADD COLUMN IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS public.om_noc_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_ref text NOT NULL UNIQUE CHECK (char_length(source_ref) BETWEEN 1 AND 200),
  region_id int NOT NULL,
  site_code text CHECK (site_code IS NULL OR char_length(site_code) <= 60),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('critical','high','medium','low')),
  planned boolean NOT NULL DEFAULT false,
  started_at timestamptz(6) NOT NULL,
  restored_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (restored_at IS NULL OR restored_at >= started_at)
);
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS project_id uuid;
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS site_id uuid;
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS alarm_code text CHECK (alarm_code IS NULL OR char_length(alarm_code) <= 60);
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz(6);
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS acknowledged_by uuid;
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS ticket_id uuid;
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS approved_maintenance boolean NOT NULL DEFAULT false;
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS documented_paused_minutes numeric NOT NULL DEFAULT 0 CHECK (documented_paused_minutes >= 0);
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS owning_unit text CHECK (owning_unit IS NULL OR char_length(owning_unit) BETWEEN 1 AND 120);
ALTER TABLE public.om_noc_events ADD COLUMN IF NOT EXISTS custody_holder text CHECK (custody_holder IS NULL OR char_length(custody_holder) BETWEEN 1 AND 120);
CREATE INDEX IF NOT EXISTS om_noc_events_scope_idx ON public.om_noc_events (region_id, started_at);
CREATE INDEX IF NOT EXISTS om_noc_events_unit_idx ON public.om_noc_events (owning_unit, custody_holder);

-- Ticket envelope over one corrective_work_orders record.
CREATE TABLE IF NOT EXISTS public.om_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_ref text NOT NULL UNIQUE CHECK (char_length(source_ref) BETWEEN 1 AND 200),
  region_id int NOT NULL,
  site_code text CHECK (site_code IS NULL OR char_length(site_code) <= 60),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('critical','high','medium','low')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','paused','resolved','closed','cancelled')),
  dlp boolean NOT NULL DEFAULT false,
  opened_at timestamptz(6) NOT NULL,
  first_response_at timestamptz(6),
  resolved_at timestamptz(6),
  dlp_due_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (first_response_at IS NULL OR first_response_at >= opened_at),
  CHECK (resolved_at IS NULL OR resolved_at >= opened_at)
);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS project_id uuid;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS site_id uuid;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'P3' CHECK (priority IN ('P1','P2','P3','P4'));
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS work_type text NOT NULL DEFAULT 'fault' CHECK (work_type IN ('fault','PM','CM','EM'));
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS work_order_record_id uuid;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS noc_event_id uuid;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS assignee_user_id uuid;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS required_skills text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS safety_checks text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS runbook_ref text CHECK (runbook_ref IS NULL OR char_length(runbook_ref) <= 120);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS paused_at timestamptz(6);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS paused_total_seconds bigint NOT NULL DEFAULT 0 CHECK (paused_total_seconds >= 0);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS sla_state text NOT NULL DEFAULT 'WITHIN' CHECK (sla_state IN ('WITHIN','AT_RISK','BREACHED','MET','PAUSED'));
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS breached_at timestamptz(6);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS closed_at timestamptz(6);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS documented_paused_minutes numeric NOT NULL DEFAULT 0 CHECK (documented_paused_minutes >= 0);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS owning_unit text CHECK (owning_unit IS NULL OR char_length(owning_unit) BETWEEN 1 AND 120);
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS custody_holder text CHECK (custody_holder IS NULL OR char_length(custody_holder) BETWEEN 1 AND 120);
CREATE INDEX IF NOT EXISTS om_tickets_scope_idx ON public.om_tickets (region_id, opened_at);
CREATE INDEX IF NOT EXISTS om_tickets_unit_idx ON public.om_tickets (owning_unit, custody_holder);
CREATE INDEX IF NOT EXISTS om_tickets_dlp_idx ON public.om_tickets (dlp, resolved_at) WHERE dlp;
CREATE UNIQUE INDEX IF NOT EXISTS om_tickets_wo_uidx ON public.om_tickets (work_order_record_id) WHERE work_order_record_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS om_tickets_open_sla_idx ON public.om_tickets (status, priority) WHERE status IN ('open','in_progress');

CREATE TABLE IF NOT EXISTS public.om_oncall_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_ref text NOT NULL UNIQUE CHECK (char_length(source_ref) BETWEEN 1 AND 200),
  region_id int NOT NULL,
  user_id uuid,
  starts_at timestamptz(6) NOT NULL,
  ends_at timestamptz(6) NOT NULL,
  acknowledged_at timestamptz(6),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (acknowledged_at IS NULL OR acknowledged_at >= starts_at)
);
ALTER TABLE public.om_oncall_shifts ADD COLUMN IF NOT EXISTS project_id uuid;
ALTER TABLE public.om_oncall_shifts ADD COLUMN IF NOT EXISTS site_id uuid;
ALTER TABLE public.om_oncall_shifts ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'noc' CHECK (char_length(role) BETWEEN 1 AND 60);
ALTER TABLE public.om_oncall_shifts ADD COLUMN IF NOT EXISTS owning_unit text CHECK (owning_unit IS NULL OR char_length(owning_unit) BETWEEN 1 AND 120);
ALTER TABLE public.om_oncall_shifts ADD COLUMN IF NOT EXISTS custody_holder text CHECK (custody_holder IS NULL OR char_length(custody_holder) BETWEEN 1 AND 120);
CREATE INDEX IF NOT EXISTS om_oncall_shifts_scope_idx ON public.om_oncall_shifts (region_id, starts_at);
CREATE INDEX IF NOT EXISTS om_oncall_shifts_unit_idx ON public.om_oncall_shifts (owning_unit, custody_holder);

-- Documented SLA pauses: reason + note are mandatory evidence.
CREATE TABLE IF NOT EXISTS public.om_sla_pauses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.om_tickets(id),
  region_id int NOT NULL,
  reason_code text NOT NULL CHECK (reason_code ~ '^[a-z0-9_]{3,40}$'),
  note text NOT NULL CHECK (char_length(btrim(note)) >= 10),
  paused_at timestamptz(6) NOT NULL DEFAULT now(),
  resumed_at timestamptz(6),
  paused_by uuid,
  resumed_by uuid,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (resumed_at IS NULL OR resumed_at >= paused_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS om_sla_pauses_open_uidx ON public.om_sla_pauses (ticket_id) WHERE resumed_at IS NULL;

-- Dispatch evidence: who was sent, with which skills/safety/runbook proof.
CREATE TABLE IF NOT EXISTS public.om_dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.om_tickets(id),
  region_id int NOT NULL,
  assignee_user_id uuid NOT NULL,
  dispatched_by uuid,
  dispatched_at timestamptz(6) NOT NULL DEFAULT now(),
  accepted_at timestamptz(6),
  required_skills text[] NOT NULL DEFAULT '{}',
  safety_checks text[] NOT NULL DEFAULT '{}',
  runbook_ref text,
  runbook_acknowledged boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS om_dispatches_ticket_idx ON public.om_dispatches (ticket_id, dispatched_at);

-- PM plans / job templates with first due; occurrences keep the cadence.
CREATE TABLE IF NOT EXISTS public.om_pm_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_-]{3,60}$'),
  region_id int NOT NULL,
  project_id uuid,
  site_id uuid,
  name_en text NOT NULL CHECK (char_length(name_en) BETWEEN 1 AND 200),
  name_ar text CHECK (name_ar IS NULL OR char_length(name_ar) <= 200),
  job_title text NOT NULL CHECK (char_length(job_title) BETWEEN 3 AND 200),
  priority text NOT NULL DEFAULT 'P3' CHECK (priority IN ('P1','P2','P3','P4')),
  interval_days int NOT NULL CHECK (interval_days BETWEEN 1 AND 3650),
  first_due_at timestamptz(6) NOT NULL,
  next_due_at timestamptz(6) NOT NULL,
  last_generated_at timestamptz(6),
  required_skills text[] NOT NULL DEFAULT '{}',
  safety_checks text[] NOT NULL DEFAULT '{}',
  runbook_ref text CHECK (runbook_ref IS NULL OR char_length(runbook_ref) <= 120),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.om_pm_dues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.om_pm_plans(id),
  region_id int NOT NULL,
  due_at timestamptz(6) NOT NULL,
  ticket_id uuid REFERENCES public.om_tickets(id),
  work_order_record_id uuid,
  generated_at timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (plan_id, due_at)
);

CREATE TABLE IF NOT EXISTS public.om_runbooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[a-z0-9_-]{3,60}$'),
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  region_id int,
  title_en text NOT NULL CHECK (char_length(title_en) BETWEEN 1 AND 200),
  title_ar text CHECK (title_ar IS NULL OR char_length(title_ar) <= 200),
  steps jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) >= 1),
  required_skills text[] NOT NULL DEFAULT '{}',
  safety_checks text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (code, version)
);

CREATE TABLE IF NOT EXISTS public.om_technician_skills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id int NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('skill','safety')),
  code text NOT NULL CHECK (code ~ '^[a-z0-9_-]{2,60}$'),
  level int NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 5),
  expires_at timestamptz(6),
  evidence_ref text CHECK (evidence_ref IS NULL OR char_length(evidence_ref) <= 200),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, code)
);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['om_noc_events','om_tickets','om_oncall_shifts','om_sla_pauses',
                           'om_dispatches','om_pm_plans','om_pm_dues','om_runbooks','om_technician_skills'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = t || '_door') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO sham_definer USING (true) WITH CHECK (true)', t || '_door', t);
    END IF;
    EXECUTE format('ALTER TABLE public.%I OWNER TO sham_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, sham_app', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.om_ops_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.operations';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN
    RETURN '{"enabled":false,"response_minutes":{"P1":30,"P2":60,"P3":240,"P4":480},"resolution_minutes":{"P1":240,"P2":480,"P3":1440,"P4":4320},"pause_reasons":["waiting_parts","waiting_access","waiting_customer","force_majeure"],"at_risk_pct":80,"require_skill_match":true,"require_safety_cert":true,"require_runbook_ack":true,"pm_lead_days":7}'::jsonb;
  END IF;
  RETURN v;
END $$;

-- Custody scope guard: session actor + corrective_work_orders grant + region
-- membership (app.region_ids, '*' = all). A restricted session naming no
-- region is refused, never widened. Writes also need the feature enabled.
CREATE OR REPLACE FUNCTION public.om_ops_guard(p_region int, p_action text, p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := nullif(current_setting('app.region_ids', true), '');
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_write AND coalesce((public.om_ops_settings() ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'om operations are switched off (om.operations)' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF public.app_actor() IS NOT NULL
     AND NOT public.app_has_permission(public.app_actor(), 'corrective_work_orders', p_action::"PermissionAction") THEN
    RAISE EXCEPTION 'om operations: corrective_work_orders % required', p_action USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v IS NULL OR v = '*' THEN RETURN; END IF;
  IF p_region IS NULL OR NOT (p_region::text = ANY (string_to_array(v, ','))) THEN
    RAISE EXCEPTION 'om operations: region outside your custody scope' USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_ops_severity(p_priority text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_priority WHEN 'P1' THEN 'critical' WHEN 'P2' THEN 'high'
                         WHEN 'P4' THEN 'low' ELSE 'medium' END
$$;

-- Effective SLA verdict for one ticket row (documented formulas above).
CREATE OR REPLACE FUNCTION public.om_ops_sla_json(t public.om_tickets) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  s jsonb := public.om_ops_settings();
  resp_min numeric := coalesce((s -> 'response_minutes' ->> t.priority)::numeric, 240);
  reso_min numeric := coalesce((s -> 'resolution_minutes' ->> t.priority)::numeric, 1440);
  paused_sec numeric := t.paused_total_seconds
    + CASE WHEN t.paused_at IS NOT NULL THEN greatest(0, extract(epoch FROM (now() - t.paused_at))) ELSE 0 END;
  resp_eff numeric := (extract(epoch FROM (coalesce(t.first_response_at, now()) - t.opened_at)) - paused_sec) / 60;
  reso_eff numeric := (extract(epoch FROM (coalesce(t.resolved_at, now()) - t.opened_at)) - paused_sec) / 60;
  resp_state text := CASE WHEN resp_eff > resp_min THEN 'BREACHED'
                          WHEN t.first_response_at IS NOT NULL THEN 'MET'
                          WHEN t.paused_at IS NOT NULL THEN 'PAUSED'
                          WHEN resp_eff >= resp_min * coalesce((s ->> 'at_risk_pct')::numeric, 80) / 100 THEN 'AT_RISK'
                          ELSE 'WITHIN' END;
  reso_state text := CASE WHEN reso_eff > reso_min THEN 'BREACHED'
                          WHEN t.resolved_at IS NOT NULL THEN 'MET'
                          WHEN t.paused_at IS NOT NULL THEN 'PAUSED'
                          WHEN reso_eff >= reso_min * coalesce((s ->> 'at_risk_pct')::numeric, 80) / 100 THEN 'AT_RISK'
                          ELSE 'WITHIN' END;
BEGIN
  RETURN jsonb_build_object(
    'response_due_at', t.opened_at + make_interval(secs => resp_min * 60 + paused_sec),
    'resolution_due_at', t.opened_at + make_interval(secs => reso_min * 60 + paused_sec),
    'paused_seconds', paused_sec,
    'response_state', resp_state,
    'resolution_state', reso_state,
    'breached', resp_state = 'BREACHED' OR reso_state = 'BREACHED',
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_ops_ticket_json(t public.om_tickets) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT to_jsonb(t) || jsonb_build_object('sla', public.om_ops_sla_json(t), 'can_execute', false)
$$;

CREATE OR REPLACE FUNCTION public.om_ops_ticket_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.om_tickets%ROWTYPE;
BEGIN
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF nullif(p ->> 'work_order_record_id', '') IS NULL THEN
    RAISE EXCEPTION 'om operations: a ticket must link its corrective_work_orders record' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.om_tickets
    (source_ref, region_id, project_id, site_id, severity, status, opened_at,
     priority, work_type, work_order_record_id, noc_event_id,
     required_skills, safety_checks, runbook_ref,
     asset_id, serial_id, category, title, description, reported_at, due_at,
     warranty_record_id, contractor_record_id, as_built_record_id,
     spares_used, spares_qty, remark, freeze_approved, emergency_exception)
  VALUES (p ->> 'source_ref', (p ->> 'region_id')::int,
          nullif(p ->> 'project_id', '')::uuid, nullif(p ->> 'site_id', '')::uuid,
          public.om_ops_severity(coalesce(nullif(p ->> 'priority', ''), 'P3')), 'open', now(),
          coalesce(nullif(p ->> 'priority', ''), 'P3'),
          coalesce(nullif(p ->> 'work_type', ''), 'fault'),
          (p ->> 'work_order_record_id')::uuid, nullif(p ->> 'noc_event_id', '')::uuid,
          coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p -> 'required_skills', '[]'::jsonb))), '{}'),
          coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p -> 'safety_checks', '[]'::jsonb))), '{}'),
          nullif(p ->> 'runbook_ref', ''),
          nullif(p ->> 'asset_id', '')::uuid, nullif(p ->> 'serial_id', '')::uuid,
          nullif(p ->> 'category', ''), nullif(p ->> 'title', ''),
          nullif(p ->> 'description', ''), nullif(p ->> 'reported_at', '')::timestamptz,
          nullif(p ->> 'due_at', '')::timestamptz,
          nullif(p ->> 'warranty_record_id', '')::uuid,
          nullif(p ->> 'contractor_record_id', '')::uuid,
          nullif(p ->> 'as_built_record_id', '')::uuid,
          nullif(p ->> 'spares_used', ''), nullif(p ->> 'spares_qty', '')::numeric,
          nullif(p ->> 'remark', ''), coalesce((p ->> 'freeze_approved')::boolean, false),
          coalesce((p ->> 'emergency_exception')::boolean, false))
  ON CONFLICT (source_ref) DO UPDATE SET updated_at = now()
  RETURNING * INTO t;
  IF t.noc_event_id IS NOT NULL THEN
    UPDATE public.om_noc_events SET ticket_id = t.id, updated_at = now() WHERE id = t.noc_event_id;
  END IF;
  RETURN public.om_ops_ticket_json(t);
END $$;

CREATE OR REPLACE FUNCTION public.om_ops_ticket_transition(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t public.om_tickets%ROWTYPE;
  s jsonb := public.om_ops_settings();
  act text := p ->> 'action';
  missing text;
BEGIN
  SELECT * INTO t FROM public.om_tickets WHERE id = (p ->> 'ticket_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'om operations: ticket not found' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.om_ops_guard(t.region_id, 'edit', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF act = 'respond' THEN
    UPDATE public.om_tickets SET first_response_at = coalesce(first_response_at, now()),
      status = CASE WHEN status = 'open' THEN 'in_progress' ELSE status END, updated_at = now()
      WHERE id = t.id RETURNING * INTO t;
  ELSIF act = 'dispatch' THEN
    IF nullif(p ->> 'assignee_user_id', '') IS NULL THEN
      RAISE EXCEPTION 'om operations: dispatch needs an assignee' USING ERRCODE = 'check_violation';
    END IF;
    IF coalesce((s ->> 'require_skill_match')::boolean, true) THEN
      SELECT string_agg(code, ',') INTO missing FROM unnest(t.required_skills) AS code
       WHERE NOT EXISTS (SELECT 1 FROM public.om_technician_skills k
                          WHERE k.user_id = (p ->> 'assignee_user_id')::uuid AND k.kind = 'skill'
                            AND k.code = code AND (k.expires_at IS NULL OR k.expires_at > now()));
      IF missing IS NOT NULL THEN
        RAISE EXCEPTION 'om operations: assignee lacks required skill(s) %', missing USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF coalesce((s ->> 'require_safety_cert')::boolean, true) AND cardinality(t.safety_checks) > 0
       AND NOT EXISTS (SELECT 1 FROM public.om_technician_skills k
                        WHERE k.user_id = (p ->> 'assignee_user_id')::uuid AND k.kind = 'safety'
                          AND (k.expires_at IS NULL OR k.expires_at > now())) THEN
      RAISE EXCEPTION 'om operations: assignee safety certificate missing or expired' USING ERRCODE = 'check_violation';
    END IF;
    IF coalesce((s ->> 'require_runbook_ack')::boolean, true) AND t.runbook_ref IS NOT NULL
       AND coalesce((p ->> 'runbook_acknowledged')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'om operations: runbook % must be acknowledged before dispatch', t.runbook_ref
        USING ERRCODE = 'check_violation';
    END IF;
    INSERT INTO public.om_dispatches
      (ticket_id, region_id, assignee_user_id, dispatched_by, required_skills, safety_checks, runbook_ref, runbook_acknowledged)
    VALUES (t.id, t.region_id, (p ->> 'assignee_user_id')::uuid, public.app_actor(),
            t.required_skills, t.safety_checks, t.runbook_ref,
            coalesce((p ->> 'runbook_acknowledged')::boolean, false));
    UPDATE public.om_tickets SET assignee_user_id = (p ->> 'assignee_user_id')::uuid,
      first_response_at = coalesce(first_response_at, now()), status = 'in_progress', updated_at = now()
      WHERE id = t.id RETURNING * INTO t;
  ELSIF act = 'pause' THEN
    IF t.paused_at IS NOT NULL THEN
      RAISE EXCEPTION 'om operations: ticket is already paused' USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF NOT (coalesce(p ->> 'pause_reason', '') = ANY (
          ARRAY(SELECT jsonb_array_elements_text(coalesce(s -> 'pause_reasons', '[]'::jsonb))))) THEN
      RAISE EXCEPTION 'om operations: pause reason is not an allowed documented reason' USING ERRCODE = 'check_violation';
    END IF;
    IF char_length(btrim(coalesce(p ->> 'note', ''))) < 10 THEN
      RAISE EXCEPTION 'om operations: a documented pause note (10+ chars) is required' USING ERRCODE = 'check_violation';
    END IF;
    INSERT INTO public.om_sla_pauses (ticket_id, region_id, reason_code, note, paused_by)
    VALUES (t.id, t.region_id, p ->> 'pause_reason', btrim(p ->> 'note'), public.app_actor());
    UPDATE public.om_tickets SET paused_at = now(), sla_state = 'PAUSED', updated_at = now()
      WHERE id = t.id RETURNING * INTO t;
  ELSIF act = 'resume' THEN
    IF t.paused_at IS NULL THEN
      RAISE EXCEPTION 'om operations: ticket is not paused' USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    UPDATE public.om_sla_pauses SET resumed_at = now(), resumed_by = public.app_actor()
     WHERE ticket_id = t.id AND resumed_at IS NULL;
    UPDATE public.om_tickets
       SET paused_total_seconds = paused_total_seconds + greatest(0, extract(epoch FROM (now() - paused_at)))::bigint,
           paused_at = NULL, sla_state = 'WITHIN', updated_at = now()
     WHERE id = t.id RETURNING * INTO t;
  ELSIF act = 'resolve' THEN
    UPDATE public.om_tickets SET resolved_at = coalesce(resolved_at, now()), status = 'resolved',
      paused_at = NULL, updated_at = now() WHERE id = t.id RETURNING * INTO t;
  ELSIF act = 'close' THEN
    IF t.resolved_at IS NULL THEN
      RAISE EXCEPTION 'om operations: resolve before close' USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    UPDATE public.om_tickets SET status = 'closed', closed_at = now(), updated_at = now()
      WHERE id = t.id RETURNING * INTO t;
  ELSIF act = 'cancel' THEN
    UPDATE public.om_tickets SET status = 'cancelled', paused_at = NULL, updated_at = now()
      WHERE id = t.id RETURNING * INTO t;
  ELSIF act = 'reopen' THEN
    UPDATE public.om_tickets SET status = 'open', resolved_at = NULL, closed_at = NULL, updated_at = now()
      WHERE id = t.id RETURNING * INTO t;
  ELSE
    RAISE EXCEPTION 'om operations: unknown transition %', act USING ERRCODE = 'check_violation';
  END IF;
  RETURN public.om_ops_ticket_json(t);
END $$;

-- Stamp BREACHED once per ticket and emit once through the one Outbox.
CREATE OR REPLACE FUNCTION public.om_ops_sla_sweep() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.om_tickets%ROWTYPE; n int := 0; subj jsonb; dedupe text;
BEGIN
  PERFORM public.om_ops_guard(NULL, 'edit', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR t IN SELECT * FROM public.om_tickets
            WHERE status IN ('open','in_progress') AND breached_at IS NULL
              AND (nullif(current_setting('app.region_ids', true), '') IS NULL
                   OR current_setting('app.region_ids', true) = '*'
                   OR region_id::text = ANY (string_to_array(current_setting('app.region_ids', true), ',')))
            FOR UPDATE SKIP LOCKED LOOP
    IF coalesce((public.om_ops_sla_json(t) ->> 'breached')::boolean, false) THEN
      UPDATE public.om_tickets SET sla_state = 'BREACHED', breached_at = now(), updated_at = now() WHERE id = t.id;
      dedupe := 'om-operations:sla-breached:' || t.id::text;
      subj := jsonb_build_object('ticket_id', t.id, 'source_ref', t.source_ref,
                                 'priority', t.priority, 'work_type', t.work_type,
                                 'region_id', t.region_id, 'project_id', t.project_id,
                                 'work_order_record_id', t.work_order_record_id,
                                 'occurrence_key', dedupe, 'can_execute', false);
      INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
      VALUES (dedupe, 'om_operations', 'sla_breached', subj,
              public.automation_event_subject_key(subj, dedupe))
      ON CONFLICT (dedupe_key) DO NOTHING;
      n := n + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('breached', n, 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_ops_pm_plan_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_pm_plans%ROWTYPE;
BEGIN
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'edit', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.om_pm_plans
    (code, region_id, project_id, site_id, name_en, name_ar, job_title, priority,
     interval_days, first_due_at, next_due_at, required_skills, safety_checks, runbook_ref, active)
  VALUES (p ->> 'code', (p ->> 'region_id')::int, nullif(p ->> 'project_id', '')::uuid,
          nullif(p ->> 'site_id', '')::uuid, p ->> 'name_en', nullif(p ->> 'name_ar', ''),
          p ->> 'job_title', coalesce(nullif(p ->> 'priority', ''), 'P3'),
          (p ->> 'interval_days')::int, (p ->> 'first_due_at')::timestamptz, (p ->> 'first_due_at')::timestamptz,
          coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p -> 'required_skills', '[]'::jsonb))), '{}'),
          coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p -> 'safety_checks', '[]'::jsonb))), '{}'),
          nullif(p ->> 'runbook_ref', ''), coalesce((p ->> 'active')::boolean, true))
  ON CONFLICT (code) DO UPDATE
     SET name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, job_title = EXCLUDED.job_title,
         priority = EXCLUDED.priority, interval_days = EXCLUDED.interval_days,
         required_skills = EXCLUDED.required_skills, safety_checks = EXCLUDED.safety_checks,
         runbook_ref = EXCLUDED.runbook_ref, active = EXCLUDED.active, updated_at = now()
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

-- The due a generation would satisfy (first due first), inside lead window.
CREATE OR REPLACE FUNCTION public.om_ops_pm_plan_due(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_pm_plans%ROWTYPE; lead int := coalesce((public.om_ops_settings() ->> 'pm_lead_days')::int, 7);
BEGIN
  SELECT * INTO r FROM public.om_pm_plans WHERE id = (p ->> 'plan_id')::uuid;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM public.om_ops_guard(r.region_id, 'create', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT r.active THEN
    RAISE EXCEPTION 'om operations: PM plan is inactive' USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF now() < r.next_due_at - make_interval(days => lead) THEN
    RAISE EXCEPTION 'om operations: PM due % is outside the % day lead window', r.next_due_at, lead
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RETURN to_jsonb(r) || jsonb_build_object('due_at', r.next_due_at);
END $$;

CREATE OR REPLACE FUNCTION public.om_ops_pm_generate(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_pm_plans%ROWTYPE; t jsonb; due public.om_pm_dues%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.om_pm_plans WHERE id = (p ->> 'plan_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'om operations: PM plan not found' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.om_ops_guard(r.region_id, 'create', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  t := public.om_ops_ticket_create(jsonb_build_object(
    'source_ref', r.code || '-' || to_char(r.next_due_at, 'YYYYMMDD'),
    'region_id', r.region_id, 'project_id', r.project_id, 'site_id', r.site_id,
    'priority', r.priority, 'work_type', 'PM',
    'work_order_record_id', p ->> 'work_order_record_id',
    'required_skills', to_jsonb(r.required_skills), 'safety_checks', to_jsonb(r.safety_checks),
    'runbook_ref', r.runbook_ref));
  INSERT INTO public.om_pm_dues (plan_id, region_id, due_at, ticket_id, work_order_record_id)
  VALUES (r.id, r.region_id, r.next_due_at, (t ->> 'id')::uuid, (p ->> 'work_order_record_id')::uuid)
  ON CONFLICT (plan_id, due_at) DO UPDATE SET ticket_id = EXCLUDED.ticket_id
  RETURNING * INTO due;
  UPDATE public.om_pm_plans
     SET last_generated_at = now(), next_due_at = r.next_due_at + make_interval(days => r.interval_days),
         updated_at = now()
   WHERE id = r.id RETURNING * INTO r;
  RETURN jsonb_build_object('plan', to_jsonb(r), 'due', to_jsonb(due), 'ticket', t, 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_ops_noc_ingest(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_noc_events%ROWTYPE;
BEGIN
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.om_noc_events
    (source_ref, region_id, project_id, site_id, site_code, severity, alarm_code, planned, started_at, restored_at)
  VALUES (p ->> 'source_ref', (p ->> 'region_id')::int, nullif(p ->> 'project_id', '')::uuid,
          nullif(p ->> 'site_id', '')::uuid, nullif(p ->> 'site_code', ''),
          coalesce(nullif(p ->> 'severity', ''), 'medium'), nullif(p ->> 'alarm_code', ''),
          coalesce((p ->> 'planned')::boolean, false), (p ->> 'started_at')::timestamptz,
          nullif(p ->> 'restored_at', '')::timestamptz)
  ON CONFLICT (source_ref) DO UPDATE
     SET severity = EXCLUDED.severity, alarm_code = EXCLUDED.alarm_code, planned = EXCLUDED.planned,
         restored_at = EXCLUDED.restored_at, updated_at = now()
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.om_ops_oncall_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_oncall_shifts%ROWTYPE;
BEGIN
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'edit', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.om_oncall_shifts
    (source_ref, region_id, project_id, site_id, user_id, role, starts_at, ends_at)
  VALUES (p ->> 'source_ref', (p ->> 'region_id')::int, nullif(p ->> 'project_id', '')::uuid,
          nullif(p ->> 'site_id', '')::uuid, (p ->> 'user_id')::uuid,
          coalesce(nullif(p ->> 'role', ''), 'noc'),
          (p ->> 'starts_at')::timestamptz, (p ->> 'ends_at')::timestamptz)
  ON CONFLICT (source_ref) DO UPDATE
     SET user_id = EXCLUDED.user_id, role = EXCLUDED.role,
         starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, updated_at = now()
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.om_ops_oncall_ack(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_oncall_shifts%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.om_oncall_shifts WHERE id = (p ->> 'shift_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'om operations: on-call shift not found' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.om_ops_guard(r.region_id, 'edit', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF r.user_id IS NOT NULL AND public.app_actor() IS NOT NULL AND r.user_id <> public.app_actor() THEN
    RAISE EXCEPTION 'om operations: only the rostered user acknowledges their shift'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.om_oncall_shifts SET acknowledged_at = coalesce(acknowledged_at, now()), updated_at = now()
   WHERE id = r.id RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.om_ops_runbook_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_runbooks%ROWTYPE;
BEGIN
  PERFORM public.om_ops_guard(nullif(p ->> 'region_id', '')::int, 'edit', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.om_runbooks
    (code, version, region_id, title_en, title_ar, steps, required_skills, safety_checks, active)
  VALUES (p ->> 'code', coalesce((p ->> 'version')::int, 1), nullif(p ->> 'region_id', '')::int,
          p ->> 'title_en', nullif(p ->> 'title_ar', ''), coalesce(p -> 'steps', '[]'::jsonb),
          coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p -> 'required_skills', '[]'::jsonb))), '{}'),
          coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p -> 'safety_checks', '[]'::jsonb))), '{}'),
          coalesce((p ->> 'active')::boolean, true))
  ON CONFLICT (code, version) DO UPDATE
     SET title_en = EXCLUDED.title_en, title_ar = EXCLUDED.title_ar, steps = EXCLUDED.steps,
         required_skills = EXCLUDED.required_skills, safety_checks = EXCLUDED.safety_checks,
         active = EXCLUDED.active, updated_at = now()
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.om_ops_skill_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_technician_skills%ROWTYPE;
BEGIN
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'edit', true);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.om_technician_skills
    (region_id, user_id, kind, code, level, expires_at, evidence_ref)
  VALUES ((p ->> 'region_id')::int, (p ->> 'user_id')::uuid, p ->> 'kind', p ->> 'code',
          coalesce((p ->> 'level')::int, 1), nullif(p ->> 'expires_at', '')::timestamptz,
          nullif(p ->> 'evidence_ref', ''))
  ON CONFLICT (user_id, kind, code) DO UPDATE
     SET region_id = EXCLUDED.region_id, level = EXCLUDED.level,
         expires_at = EXCLUDED.expires_at, evidence_ref = EXCLUDED.evidence_ref, updated_at = now()
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

-- Board read: only rows inside the caller's custody scope ever leave.
CREATE OR REPLACE FUNCTION public.om_ops_board() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := nullif(current_setting('app.region_ids', true), '');
BEGIN
  PERFORM public.om_ops_guard(NULL, 'view', false);
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om operations requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'can_execute', false,
    'tickets', coalesce((SELECT jsonb_agg(public.om_ops_ticket_json(t) ORDER BY t.opened_at DESC)
                           FROM (SELECT * FROM public.om_tickets
                                  WHERE v IS NULL OR v = '*' OR region_id::text = ANY (string_to_array(v, ','))
                                  ORDER BY opened_at DESC LIMIT 200) t), '[]'::jsonb),
    'pm_plans', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.next_due_at)
                            FROM public.om_pm_plans x
                           WHERE v IS NULL OR v = '*' OR x.region_id::text = ANY (string_to_array(v, ','))), '[]'::jsonb),
    'noc_events', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.started_at DESC)
                              FROM (SELECT * FROM public.om_noc_events
                                     WHERE v IS NULL OR v = '*' OR region_id::text = ANY (string_to_array(v, ','))
                                     ORDER BY started_at DESC LIMIT 100) x), '[]'::jsonb),
    'oncall_shifts', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.starts_at)
                                 FROM public.om_oncall_shifts x
                                WHERE x.ends_at >= now() - interval '1 day'
                                  AND (v IS NULL OR v = '*' OR x.region_id::text = ANY (string_to_array(v, ',')))), '[]'::jsonb),
    'runbooks', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.code, x.version)
                            FROM public.om_runbooks x WHERE x.active
                             AND (x.region_id IS NULL OR v IS NULL OR v = '*'
                                  OR x.region_id::text = ANY (string_to_array(v, ',')))), '[]'::jsonb));
END $$;


-- Dispatch pre-check context: ticket gate inputs + assignee credentials, so
-- the API dispatchErrors rule runs on real rows before the transition door
-- re-checks the same gate in the database.
CREATE OR REPLACE FUNCTION public.om_ops_dispatch_context(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.om_tickets%ROWTYPE;
BEGIN
  SELECT * INTO t FROM public.om_tickets WHERE id = (p ->> 'ticket_id')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'om operations: ticket not found' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.om_ops_guard(t.region_id, 'edit', false);
  RETURN jsonb_build_object(
    'required_skills', to_jsonb(t.required_skills),
    'safety_checks', to_jsonb(t.safety_checks),
    'runbook_ref', t.runbook_ref,
    'credentials', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'code', k.code, 'kind', k.kind, 'expires_at', k.expires_at))
      FROM public.om_technician_skills k
      WHERE k.user_id = nullif(p ->> 'assignee_user_id', '')::uuid), '[]'::jsonb));
END $$;

-- Entity deletion (full CRUD): one audited door per entity kind. The caller
-- needs the corrective_work_orders delete grant inside the row's region
-- scope; children that are evidence of the deleted row go with it, links
-- from surviving rows are nulled, and the deleted snapshot lands in
-- audit_log. Direct table DELETE stays refused for every app role.
CREATE OR REPLACE FUNCTION public.om_ops_delete(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_entity text := p ->> 'entity';
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_region int; v_before jsonb; v_table text;
BEGIN
  PERFORM public.arc19_caller_check('om_ops_delete');
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'om operations: delete needs an id' USING ERRCODE = 'check_violation';
  END IF;
  IF v_entity = 'ticket' THEN
    SELECT region_id, to_jsonb(t) INTO v_region, v_before FROM public.om_tickets t WHERE t.id = v_id FOR UPDATE;
    v_table := 'om_tickets';
  ELSIF v_entity = 'pm_plan' THEN
    SELECT region_id, to_jsonb(t) INTO v_region, v_before FROM public.om_pm_plans t WHERE t.id = v_id FOR UPDATE;
    v_table := 'om_pm_plans';
  ELSIF v_entity = 'noc_event' THEN
    SELECT region_id, to_jsonb(t) INTO v_region, v_before FROM public.om_noc_events t WHERE t.id = v_id FOR UPDATE;
    v_table := 'om_noc_events';
  ELSIF v_entity = 'oncall_shift' THEN
    SELECT region_id, to_jsonb(t) INTO v_region, v_before FROM public.om_oncall_shifts t WHERE t.id = v_id FOR UPDATE;
    v_table := 'om_oncall_shifts';
  ELSIF v_entity = 'runbook' THEN
    SELECT region_id, to_jsonb(t) INTO v_region, v_before FROM public.om_runbooks t WHERE t.id = v_id FOR UPDATE;
    v_table := 'om_runbooks';
  ELSIF v_entity = 'skill' THEN
    SELECT region_id, to_jsonb(t) INTO v_region, v_before FROM public.om_technician_skills t WHERE t.id = v_id FOR UPDATE;
    v_table := 'om_technician_skills';
  ELSE
    RAISE EXCEPTION 'om operations: unknown deletable entity %', v_entity USING ERRCODE = 'check_violation';
  END IF;
  IF v_before IS NULL THEN
    RAISE EXCEPTION 'om operations: % not found', v_entity USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM public.om_ops_guard(v_region, 'delete', false);
  PERFORM set_config('app.om_entity_delete', '1', true);
  IF v_entity = 'ticket' THEN
    DELETE FROM public.om_sla_pauses WHERE ticket_id = v_id;
    DELETE FROM public.om_dispatches WHERE ticket_id = v_id;
    UPDATE public.om_pm_dues SET ticket_id = NULL WHERE ticket_id = v_id;
    UPDATE public.om_noc_events SET ticket_id = NULL WHERE ticket_id = v_id;
    DELETE FROM public.om_tickets WHERE id = v_id;
  ELSIF v_entity = 'pm_plan' THEN
    DELETE FROM public.om_pm_dues WHERE plan_id = v_id;
    DELETE FROM public.om_pm_plans WHERE id = v_id;
  ELSIF v_entity = 'noc_event' THEN
    UPDATE public.om_tickets SET noc_event_id = NULL WHERE noc_event_id = v_id;
    DELETE FROM public.om_noc_events WHERE id = v_id;
  ELSIF v_entity = 'oncall_shift' THEN
    DELETE FROM public.om_oncall_shifts WHERE id = v_id;
  ELSIF v_entity = 'runbook' THEN
    DELETE FROM public.om_runbooks WHERE id = v_id;
  ELSE
    DELETE FROM public.om_technician_skills WHERE id = v_id;
  END IF;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('om_entity_delete', v_table, v_id::text,
          jsonb_build_object('deleted', true, 'snapshot', v_before),
          coalesce(nullif(btrim(p ->> 'reason'), ''), 'entity deleted from O&M operations'));
  RETURN jsonb_build_object('ok', true, 'entity', v_entity, 'id', v_id, 'deleted', true, 'can_execute', false);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_ops_settings()', 'om_ops_guard(int,text,boolean)', 'om_ops_severity(text)',
    'om_ops_sla_json(om_tickets)', 'om_ops_ticket_json(om_tickets)',
    'om_ops_ticket_create(jsonb)', 'om_ops_ticket_transition(jsonb)', 'om_ops_sla_sweep()',
    'om_ops_pm_plan_save(jsonb)', 'om_ops_pm_plan_due(jsonb)', 'om_ops_pm_generate(jsonb)',
    'om_ops_noc_ingest(jsonb)', 'om_ops_oncall_save(jsonb)', 'om_ops_oncall_ack(jsonb)',
    'om_ops_runbook_save(jsonb)', 'om_ops_skill_save(jsonb)', 'om_ops_board()',
    'om_ops_dispatch_context(jsonb)', 'om_ops_delete(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('om_operations_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999724, 'can_execute', false,
          'note', 'O&M operations over corrective_work_orders; SLA P1-P4, documented pauses, BREACHED via Outbox; off by default.'),
        'O&M carrier 5/8 (999724): faults/PM/CM/EM, dispatch, SLA, PM plans, skills/safety/runbooks, NOC/on-call evidence.');

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('om_operations', 'registers', 96, '999724')
ON CONFLICT (key) DO NOTHING;

-- ARC-08: row-level security on the new table(s) in the same migration (202701021346_om_operations); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.om_noc_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_noc_events FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_noc_events FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.om_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_tickets FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_tickets FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.om_oncall_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_oncall_shifts FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_owner_read ON public.om_oncall_shifts FOR SELECT TO sham_app, pmis_app USING (user_id = public.app_actor());
ALTER TABLE public.om_sla_pauses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_sla_pauses FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_sla_pauses FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.om_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_dispatches FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_dispatches FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.om_pm_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_pm_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_pm_plans FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.om_pm_dues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_pm_dues FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_pm_dues FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.om_runbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_runbooks FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_runbooks FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.om_technician_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_technician_skills FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_owner_read ON public.om_technician_skills FOR SELECT TO sham_app, pmis_app USING (user_id = public.app_actor());
