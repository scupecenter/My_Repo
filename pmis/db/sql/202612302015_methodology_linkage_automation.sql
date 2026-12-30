-- 202612302015_methodology_linkage_automation: linkage/automation layer for
-- all four delivery methodologies (Waterfall/Scrum/Kanban/Hybrid) on top of
-- 97032 governance tailoring + 97033 multi-methodology + 99999994 guard.
-- Mirror: apps/api/prisma/migrations/202612302015_methodology_linkage_automation/migration.sql
-- (kept byte-identical). Additive, SAFE TO REPEAT.
--
-- What this adds, reusing the live engines (no parallel engine, one Outbox):
--  * Connect/Meetings ceremonies: a connect_meetings row is linked to a
--    project ceremony (sprint planning/daily/review/retro/refinement,
--    Kanban replenishment/review, gate/steering/CCB, release handover,
--    waterfall milestone) with optional sprint/release/gate anchors.
--  * Ceremony outputs (decision/risk/change_request/action) stay PROPOSED
--    until a human confirms them (Human-in-the-Loop); only a confirmed
--    output converts, into the one live target each: connect_meeting_
--    decisions (+ pmo_decision_register for gate/steering/CCB, visible in
--    v_governance_decisions_unified), the risks register (register_records
--    entry, approval path unchanged), pmo_change_requests under the CCB
--    board resolved from ccb_mode/portfolio (resolve_change_authority is
--    evaluated and stored), or an agile_work_items task with owner + due
--    date riding due_date_escalation_scan (task_due) / notif_policy_tick.
--    Absence cover for owners reads absence_delegations live.
--  * Handover to O&M: handover_batches (PAC/DLP/FAC) over agile_releases /
--    stage gates with custody_transfers; a batch hands over only when every
--    custody transfer is accepted by its receiver and an O&M workflow ref
--    exists, then the linked release flips to handed_over.
--  * Notifications scan (methodology_linkage_scan, hourly from the
--    notification policy step): WIP breach, aging, sprint ending/overdue,
--    gate/ceremony output overdue and handover due, deduped in-app notices
--    plus one automation_event_outbox event per finding per day.
--  * Report Center read (methodology_linkage_report): live, methodology-
--    aware aggregates for the four methodologies, ceremony/output/handover
--    state, PMO/Programs/Portfolio rollup counting each project once
--    (zero double-count), governance (ccb_mode, project board, fallback)
--    and local AI suggestions with can_execute=false (air-gapped safe:
--    deterministic SQL over live rows, no external call, never writes).
-- Settings live in methodology.linkage (registry-declared, admin door with
-- reason + If-Match). Every new table is FORCE RLS, definer-only.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------
-- 1. Settings: methodology.linkage
-- ---------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('methodology.linkage',
  '{"enabled":true,"aging_hours":72,"sprint_warn_days":2,"gate_warn_days":3,"notify_wip":true,"notify_aging":true,"notify_sprint":true,"notify_gate":true,"notify_handover":true}'::jsonb,
  'Methodology linkage/automation (202612302015): ceremony outputs, handover batches and the WIP/aging/sprint/gate notification scan thresholds.',
  now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source,
   updated_at, scopes, validation, editor, audit_policy, consumers)
VALUES ('methodology.linkage', 'pmo', 'object',
  '{"enabled":true,"aging_hours":72,"sprint_warn_days":2,"gate_warn_days":3,"notify_wip":true,"notify_aging":true,"notify_sprint":true,"notify_gate":true,"notify_handover":true}'::jsonb,
  'methodology_linkage_settings_save', '/admin/settings/pmo/methodology-agile',
  'Methodology linkage/automation thresholds and notification switches for ceremonies, outputs and handover batches.',
  'settings registry methodology linkage (202612302015)', now(), ARRAY['global'],
  '{}'::jsonb,
  '{"control":"json","section":"pmo/methodology-agile","label_en":"Methodology linkage and automation","label_ar":"ربط المنهجيات والأتمتة","order":109}'::jsonb,
  '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
  '[{"surface":"web","route":"/admin/settings/pmo/methodology-agile","en":"Methodology and Agile settings","ar":"إعدادات المنهجية والأجايل"},{"surface":"api","route":"settings/methodology-linkage","en":"Methodology linkage settings door","ar":"باب إعدادات ربط المنهجيات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.methodology_linkage_config()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'methodology.linkage';
  IF jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, true),
    'aging_hours', least(greatest(coalesce((v ->> 'aging_hours')::int, 72), 1), 8760),
    'sprint_warn_days', least(greatest(coalesce((v ->> 'sprint_warn_days')::int, 2), 0), 60),
    'gate_warn_days', least(greatest(coalesce((v ->> 'gate_warn_days')::int, 3), 0), 60),
    'notify_wip', coalesce((v ->> 'notify_wip')::boolean, true),
    'notify_aging', coalesce((v ->> 'notify_aging')::boolean, true),
    'notify_sprint', coalesce((v ->> 'notify_sprint')::boolean, true),
    'notify_gate', coalesce((v ->> 'notify_gate')::boolean, true),
    'notify_handover', coalesce((v ->> 'notify_handover')::boolean, true));
END $$;

CREATE OR REPLACE FUNCTION public.methodology_linkage_settings_get()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL
     OR NOT (public.app_can('settings', 'view') OR public.app_can('settings', 'edit')) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.methodology_linkage_config()
    || jsonb_build_object('version', public.settings_etag('methodology.linkage'));
END $$;

CREATE OR REPLACE FUNCTION public.methodology_linkage_settings_save(
  p_body jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE clean jsonb;
BEGIN
  IF public.app_actor() IS NULL OR NOT public.app_can('settings', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required',
      jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF p_version IS NULL OR p_version <> public.settings_etag('methodology.linkage') THEN
    PERFORM public.wf_err('precondition_failed',
      jsonb_build_object('detail', 'The linkage settings changed since they were read.'));
  END IF;
  clean := public.methodology_linkage_config();
  IF p_body ? 'enabled' THEN clean := jsonb_set(clean, '{enabled}', to_jsonb(coalesce((p_body ->> 'enabled')::boolean, true))); END IF;
  IF p_body ? 'aging_hours' THEN clean := jsonb_set(clean, '{aging_hours}', to_jsonb(least(greatest(coalesce((p_body ->> 'aging_hours')::int, 72), 1), 8760))); END IF;
  IF p_body ? 'sprint_warn_days' THEN clean := jsonb_set(clean, '{sprint_warn_days}', to_jsonb(least(greatest(coalesce((p_body ->> 'sprint_warn_days')::int, 2), 0), 60))); END IF;
  IF p_body ? 'gate_warn_days' THEN clean := jsonb_set(clean, '{gate_warn_days}', to_jsonb(least(greatest(coalesce((p_body ->> 'gate_warn_days')::int, 3), 0), 60))); END IF;
  IF p_body ? 'notify_wip' THEN clean := jsonb_set(clean, '{notify_wip}', to_jsonb(coalesce((p_body ->> 'notify_wip')::boolean, true))); END IF;
  IF p_body ? 'notify_aging' THEN clean := jsonb_set(clean, '{notify_aging}', to_jsonb(coalesce((p_body ->> 'notify_aging')::boolean, true))); END IF;
  IF p_body ? 'notify_sprint' THEN clean := jsonb_set(clean, '{notify_sprint}', to_jsonb(coalesce((p_body ->> 'notify_sprint')::boolean, true))); END IF;
  IF p_body ? 'notify_gate' THEN clean := jsonb_set(clean, '{notify_gate}', to_jsonb(coalesce((p_body ->> 'notify_gate')::boolean, true))); END IF;
  IF p_body ? 'notify_handover' THEN clean := jsonb_set(clean, '{notify_handover}', to_jsonb(coalesce((p_body ->> 'notify_handover')::boolean, true))); END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(),
    updated_at = clock_timestamp() WHERE key = 'methodology.linkage';
  PERFORM public.automation_emit_event('methodology', 'linkage_settings_updated',
    jsonb_build_object('actor', public.app_actor()::text, 'config', clean),
    'methodology.linkage_settings:' || public.settings_etag('methodology.linkage')::text);
  RETURN public.methodology_linkage_settings_get();
END $$;

-- ---------------------------------------------------------------------------
-- 2. Tables: ceremony links, outputs, handover batches, custody transfers
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.methodology_ceremony_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  meeting_id uuid NOT NULL REFERENCES public.connect_meetings (id) ON DELETE CASCADE,
  ceremony_kind text NOT NULL CHECK (ceremony_kind IN (
    'sprint_planning','daily_standup','sprint_review','sprint_retro',
    'backlog_refinement','kanban_replenishment','kanban_review',
    'gate_review','steering','ccb','release_handover','waterfall_milestone')),
  methodology text NOT NULL CHECK (methodology IN ('waterfall','scrum','kanban','hybrid')),
  sprint_id uuid REFERENCES public.agile_sprints (id) ON DELETE SET NULL,
  release_id uuid REFERENCES public.agile_releases (id) ON DELETE SET NULL,
  gate_code text CHECK (gate_code IS NULL OR char_length(btrim(gate_code)) BETWEEN 1 AND 40),
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled','held','cancelled')),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, meeting_id)
);
CREATE INDEX IF NOT EXISTS methodology_ceremony_links_project
  ON public.methodology_ceremony_links (project_id, ceremony_kind, status);

CREATE TABLE IF NOT EXISTS public.methodology_ceremony_outputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ceremony_link_id uuid NOT NULL REFERENCES public.methodology_ceremony_links (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  output_kind text NOT NULL CHECK (output_kind IN ('decision','risk','change_request','action')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 300),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 10000),
  owner_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  due_at timestamptz NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  status text NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed','confirmed','converted','rejected')),
  proposed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  confirmed_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  confirmed_at timestamptz,
  converted_kind text CHECK (converted_kind IS NULL OR converted_kind IN (
    'connect_meeting_decision','risk_register','pmo_change_request','agile_work_item')),
  converted_id uuid,
  converted_ref text CHECK (converted_ref IS NULL OR char_length(converted_ref) <= 300),
  authority jsonb CHECK (authority IS NULL OR jsonb_typeof(authority) = 'object'),
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'converted' OR (confirmed_by IS NOT NULL AND converted_id IS NOT NULL)),
  CHECK (status <> 'confirmed' OR confirmed_by IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS methodology_ceremony_outputs_project
  ON public.methodology_ceremony_outputs (project_id, status, due_at);
CREATE INDEX IF NOT EXISTS methodology_ceremony_outputs_owner
  ON public.methodology_ceremony_outputs (owner_id, status, due_at);

CREATE TABLE IF NOT EXISTS public.handover_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  release_id uuid REFERENCES public.agile_releases (id) ON DELETE SET NULL,
  site_id uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  batch_code text NOT NULL CHECK (char_length(btrim(batch_code)) BETWEEN 1 AND 80),
  acceptance_stage text NOT NULL CHECK (acceptance_stage IN ('pac','dlp','fac')),
  status text NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned','ready','accepted','handed_over','rejected')),
  owner_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  due_at timestamptz NOT NULL,
  om_workflow_ref text CHECK (om_workflow_ref IS NULL OR char_length(om_workflow_ref) <= 300),
  governance_decision_ref text CHECK (governance_decision_ref IS NULL OR char_length(governance_decision_ref) <= 300),
  handed_over_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, batch_code),
  CHECK (status <> 'handed_over' OR (handed_over_at IS NOT NULL AND om_workflow_ref IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS handover_batches_project
  ON public.handover_batches (project_id, status, due_at);

CREATE TABLE IF NOT EXISTS public.custody_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  handover_batch_id uuid NOT NULL REFERENCES public.handover_batches (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  from_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  to_user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  asset_ref text NOT NULL CHECK (char_length(btrim(asset_ref)) BETWEEN 1 AND 300),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','accepted','rejected')),
  accepted_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  accepted_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (handover_batch_id, asset_ref),
  CHECK (from_user_id <> to_user_id),
  CHECK (status <> 'accepted' OR (accepted_by IS NOT NULL AND accepted_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS custody_transfers_batch
  ON public.custody_transfers (handover_batch_id, status);

-- ARC-08: explicit ENABLE + FORCE in the creating migration (the dynamic
-- loop below only adds the definer policy and grants).
ALTER TABLE public.methodology_ceremony_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.methodology_ceremony_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.methodology_ceremony_outputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.methodology_ceremony_outputs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.handover_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.handover_batches FORCE ROW LEVEL SECURITY;
ALTER TABLE public.custody_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.custody_transfers FORCE ROW LEVEL SECURITY;

DO $$ DECLARE t text; roles text; BEGIN
  SELECT string_agg(rolname, ', ') INTO roles FROM pg_roles
   WHERE rolname = 'sham_definer';
  FOREACH t IN ARRAY ARRAY['methodology_ceremony_links','methodology_ceremony_outputs',
                           'handover_batches','custody_transfers'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF roles IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %s USING (true) WITH CHECK (true)',
                     t || '_definer', t, roles);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO %s', t, roles);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Doors: link a ceremony, propose/confirm/convert outputs (HITL)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.methodology_ceremony_link_save(
  p_project_id uuid, p_body jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); eff jsonb; r public.methodology_ceremony_links%ROWTYPE;
  kind text := p_body ->> 'ceremony_kind';
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF kind NOT IN ('sprint_planning','daily_standup','sprint_review','sprint_retro',
      'backlog_refinement','kanban_replenishment','kanban_review',
      'gate_review','steering','ccb','release_handover','waterfall_milestone') THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'ceremony_kind is not a known ceremony.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.connect_meetings m
                  WHERE m.id = (p_body ->> 'meeting_id')::uuid AND m.status = 'scheduled') THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'meeting_id must name a scheduled Connect meeting.'));
  END IF;
  IF (p_body ->> 'sprint_id') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.agile_sprints s
        WHERE s.id = (p_body ->> 'sprint_id')::uuid AND s.project_id = p_project_id) THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'sprint_id belongs to another project.'));
  END IF;
  IF (p_body ->> 'release_id') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.agile_releases x
        WHERE x.id = (p_body ->> 'release_id')::uuid AND x.project_id = p_project_id) THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'release_id belongs to another project.'));
  END IF;
  SELECT jsonb_build_object('delivery_methodology', p.delivery_methodology)
    INTO eff FROM public.projects p WHERE p.id = p_project_id;
  INSERT INTO public.methodology_ceremony_links
    (project_id, meeting_id, ceremony_kind, methodology, sprint_id, release_id,
     gate_code, status, created_by)
  VALUES (p_project_id, (p_body ->> 'meeting_id')::uuid, kind,
    eff ->> 'delivery_methodology',
    nullif(p_body ->> 'sprint_id', '')::uuid,
    nullif(p_body ->> 'release_id', '')::uuid,
    nullif(btrim(coalesce(p_body ->> 'gate_code', '')), ''),
    coalesce(nullif(p_body ->> 'status', ''), 'scheduled'), a)
  ON CONFLICT (project_id, meeting_id) DO UPDATE SET
    ceremony_kind = EXCLUDED.ceremony_kind, methodology = EXCLUDED.methodology,
    sprint_id = EXCLUDED.sprint_id, release_id = EXCLUDED.release_id,
    gate_code = EXCLUDED.gate_code, status = EXCLUDED.status,
    version = public.methodology_ceremony_links.version + 1,
    updated_at = clock_timestamp()
  RETURNING * INTO r;
  PERFORM public.automation_emit_event('methodology', 'ceremony_linked',
    jsonb_build_object('actor', a::text, 'project_id', p_project_id,
      'ceremony_link_id', r.id, 'meeting_id', r.meeting_id,
      'ceremony_kind', r.ceremony_kind, 'methodology', r.methodology),
    'methodology.ceremony_linked:' || r.id::text || ':' || r.version::text);
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.methodology_ceremony_output_save(
  p_project_id uuid, p_link_id uuid, p_body jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.methodology_ceremony_outputs%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.methodology_ceremony_links l
                  WHERE l.id = p_link_id AND l.project_id = p_project_id) THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'ceremony link belongs to another project.'));
  END IF;
  IF (p_body ->> 'output_kind') NOT IN ('decision','risk','change_request','action') THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'output_kind is decision, risk, change_request or action.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u
                  WHERE u.id = (p_body ->> 'owner_id')::uuid
                    AND u.status = 'active' AND u.deleted_at IS NULL) THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'owner_id must name an active user.'));
  END IF;
  INSERT INTO public.methodology_ceremony_outputs
    (ceremony_link_id, project_id, output_kind, title, body, owner_id, due_at,
     payload, proposed_by)
  VALUES (p_link_id, p_project_id, p_body ->> 'output_kind',
    btrim(p_body ->> 'title'), coalesce(p_body ->> 'body', ''),
    (p_body ->> 'owner_id')::uuid, (p_body ->> 'due_at')::timestamptz,
    coalesce(p_body -> 'payload', '{}'::jsonb), a)
  RETURNING * INTO r;
  PERFORM public.automation_emit_event('methodology', 'ceremony_output_proposed',
    jsonb_build_object('actor', a::text, 'project_id', p_project_id,
      'output_id', r.id, 'output_kind', r.output_kind, 'owner_id', r.owner_id,
      'due_at', r.due_at),
    'methodology.ceremony_output_proposed:' || r.id::text);
  RETURN to_jsonb(r);
END $$;

-- Human confirmation gate: AI suggestions (can_execute=false) can never reach
-- this door; a signed-in human with project edit confirms explicitly.
CREATE OR REPLACE FUNCTION public.methodology_ceremony_output_confirm(
  p_project_id uuid, p_output_id uuid, p_body jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.methodology_ceremony_outputs%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF NOT coalesce((p_body ->> 'human_confirmed')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'human_confirmed must be true: outputs convert only after human confirmation.'));
  END IF;
  SELECT * INTO r FROM public.methodology_ceremony_outputs
   WHERE id = p_output_id AND project_id = p_project_id FOR UPDATE;
  IF r.id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'output not found in this project.'));
  END IF;
  IF p_version IS NULL OR p_version <> r.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The output changed since it was read.'));
  END IF;
  IF r.status <> 'proposed' THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'only a proposed output can be confirmed; current status is ' || r.status || '.'));
  END IF;
  UPDATE public.methodology_ceremony_outputs
     SET status = 'confirmed', confirmed_by = a, confirmed_at = clock_timestamp(),
         version = version + 1, updated_at = clock_timestamp()
   WHERE id = r.id RETURNING * INTO r;
  PERFORM public.automation_emit_event('methodology', 'ceremony_output_confirmed',
    jsonb_build_object('actor', a::text, 'project_id', p_project_id,
      'output_id', r.id, 'output_kind', r.output_kind, 'owner_id', r.owner_id),
    'methodology.ceremony_output_confirmed:' || r.id::text || ':' || r.version::text);
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.methodology_ceremony_output_convert(
  p_project_id uuid, p_output_id uuid, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.methodology_ceremony_outputs%ROWTYPE;
  link public.methodology_ceremony_links%ROWTYPE; new_id uuid; ref text;
  portfolio uuid; programme uuid; board uuid; gov jsonb; auth jsonb; site uuid; region int;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  SELECT * INTO r FROM public.methodology_ceremony_outputs
   WHERE id = p_output_id AND project_id = p_project_id FOR UPDATE;
  IF r.id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'output not found in this project.'));
  END IF;
  IF p_version IS NULL OR p_version <> r.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The output changed since it was read.'));
  END IF;
  IF r.status = 'converted' THEN
    RETURN to_jsonb(r) || jsonb_build_object('already_converted', true);
  END IF;
  IF r.status <> 'confirmed' OR r.confirmed_by IS NULL THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'output must be human-confirmed before conversion; current status is ' || r.status || '.'));
  END IF;
  SELECT * INTO link FROM public.methodology_ceremony_links WHERE id = r.ceremony_link_id;

  IF r.output_kind = 'decision' THEN
    INSERT INTO public.connect_meeting_decisions (meeting_id, position, body, created_by)
    VALUES (link.meeting_id,
      (SELECT coalesce(max(position), 0) + 1 FROM public.connect_meeting_decisions
        WHERE meeting_id = link.meeting_id),
      left(r.title || CASE WHEN btrim(r.body) = '' THEN '' ELSE ': ' || r.body END, 500), a)
    RETURNING id INTO new_id;
    IF link.ceremony_kind IN ('gate_review','steering','ccb') THEN
      INSERT INTO public.pmo_decision_register
        (kind, subject_key, project_id, decided_by, outcome, rationale, evidence_links)
      VALUES (CASE WHEN link.ceremony_kind = 'gate_review' THEN 'gate' ELSE 'other' END,
        'ceremony-output:' || r.id::text, p_project_id, r.confirmed_by, 'approved',
        left(r.title || ' — ' || coalesce(nullif(btrim(r.body), ''), p_reason), 2000),
        jsonb_build_array(jsonb_build_object('meeting_id', link.meeting_id,
          'ceremony_kind', link.ceremony_kind, 'gate_code', link.gate_code)))
      RETURNING id::text INTO ref;
    END IF;
    UPDATE public.methodology_ceremony_outputs SET status = 'converted',
      converted_kind = 'connect_meeting_decision', converted_id = new_id,
      converted_ref = ref, version = version + 1, updated_at = clock_timestamp()
     WHERE id = r.id RETURNING * INTO r;

  ELSIF r.output_kind = 'risk' THEN
    SELECT m.site_id INTO site FROM public.connect_meetings m WHERE m.id = link.meeting_id;
    IF site IS NOT NULL THEN
      SELECT s.region_id INTO region FROM public.sites s WHERE s.id = site;
    END IF;
    INSERT INTO public.register_records
      (entity_id, register_key, site_id, region_id, is_global, state, current_level,
       levels_required, source, created_by, ball_in_court_user_id, data)
    VALUES (gen_random_uuid(), 'risks', site, region, site IS NULL, 'entry', 1,
      coalesce((SELECT approval_levels FROM public.register_definitions
                 WHERE register_key = 'risks'), 3),
      'manual', a, r.owner_id,
      jsonb_build_object('risk_statement', r.title, 'description', r.body,
        'risk_owner_user', r.owner_id::text, 'owner_user', r.owner_id::text,
        'probability', coalesce((r.payload ->> 'probability')::numeric, 3),
        'impact', coalesce((r.payload ->> 'impact')::numeric, 3),
        'target_date', r.due_at::date::text, 'next_review_date', r.due_at::date::text,
        'due_date', r.due_at::date::text, 'status', 'open',
        'project_id', p_project_id::text, 'ceremony_output_id', r.id::text,
        'ceremony_kind', link.ceremony_kind, 'methodology', link.methodology))
    RETURNING entity_id INTO new_id;
    UPDATE public.methodology_ceremony_outputs SET status = 'converted',
      converted_kind = 'risk_register', converted_id = new_id,
      version = version + 1, updated_at = clock_timestamp()
     WHERE id = r.id RETURNING * INTO r;

  ELSIF r.output_kind = 'change_request' THEN
    gov := public.governance_effective_config(p_project_id);
    portfolio := nullif(gov ->> 'portfolio_id', '')::uuid;
    programme := nullif(gov ->> 'programme_id', '')::uuid;
    IF portfolio IS NULL THEN
      PERFORM public.wf_err('validation_failed',
        jsonb_build_object('detail', 'project has no portfolio; a CCB change request needs the portfolio board. Link the project to a portfolio first.'));
    END IF;
    SELECT b.id INTO board FROM public.pmo_change_control_boards b
     WHERE b.portfolio_id = portfolio AND b.status = 'active'
     ORDER BY b.created_at LIMIT 1;
    IF board IS NULL THEN
      PERFORM public.wf_err('validation_failed',
        jsonb_build_object('detail', 'no active CCB board for this portfolio (ccb_mode=' ||
          coalesce(gov ->> 'ccb_mode', 'separate') || '); create the board in PMO change control first.'));
    END IF;
    INSERT INTO public.pmo_change_requests
      (code, board_id, portfolio_id, programme_id, project_id, gate_code, title,
       kind, description, impact_jsonb, status, requested_by)
    VALUES ('CR-CER-' || left(replace(r.id::text, '-', ''), 12), board, portfolio,
      programme, p_project_id, link.gate_code, r.title,
      coalesce(nullif(r.payload ->> 'change_kind', ''), 'scope'),
      left(coalesce(nullif(btrim(r.body), ''), r.title), 2000),
      jsonb_build_array(jsonb_build_object('ceremony_output_id', r.id,
        'ceremony_kind', link.ceremony_kind, 'methodology', link.methodology,
        'ccb_mode', gov ->> 'ccb_mode', 'owner_id', r.owner_id, 'due_at', r.due_at)),
      'draft', a)
    ON CONFLICT (code) DO UPDATE SET updated_at = clock_timestamp()
    RETURNING id INTO new_id;
    auth := public.resolve_change_authority(new_id);
    UPDATE public.methodology_ceremony_outputs SET status = 'converted',
      converted_kind = 'pmo_change_request', converted_id = new_id,
      converted_ref = 'CR-CER-' || left(replace(r.id::text, '-', ''), 12),
      authority = auth, version = version + 1, updated_at = clock_timestamp()
     WHERE id = r.id RETURNING * INTO r;

  ELSE -- action: owner + due date task on the one board, due scan rides it
    INSERT INTO public.agile_work_items
      (project_id, sprint_id, release_id, kind, title, description, status,
       priority, assignee_id, reporter_id, board_column, due_at, created_by)
    VALUES (p_project_id, link.sprint_id, link.release_id, 'task', r.title,
      nullif(r.body, ''), 'ready',
      coalesce(nullif(r.payload ->> 'priority', ''), 'medium'),
      r.owner_id, a, 'ready', r.due_at, a)
    RETURNING id INTO new_id;
    UPDATE public.methodology_ceremony_outputs SET status = 'converted',
      converted_kind = 'agile_work_item', converted_id = new_id,
      version = version + 1, updated_at = clock_timestamp()
     WHERE id = r.id RETURNING * INTO r;
  END IF;

  PERFORM public.automation_emit_event('methodology', 'ceremony_output_converted',
    jsonb_build_object('actor', a::text, 'project_id', p_project_id,
      'output_id', r.id, 'output_kind', r.output_kind,
      'converted_kind', r.converted_kind, 'converted_id', r.converted_id,
      'owner_id', r.owner_id, 'due_at', r.due_at),
    'methodology.ceremony_output_converted:' || r.id::text);
  RETURN to_jsonb(r);
END $$;

-- ---------------------------------------------------------------------------
-- 4. Handover batches (PAC/DLP/FAC) + custody transfers -> O&M
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handover_batch_save(
  p_project_id uuid, p_batch_id uuid, p_body jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.handover_batches%ROWTYPE; pending int;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF p_batch_id IS NULL THEN
    IF (p_body ->> 'acceptance_stage') NOT IN ('pac','dlp','fac') THEN
      PERFORM public.wf_err('validation_failed',
        jsonb_build_object('detail', 'acceptance_stage is pac, dlp or fac.'));
    END IF;
    IF (p_body ->> 'release_id') IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.agile_releases x
          WHERE x.id = (p_body ->> 'release_id')::uuid AND x.project_id = p_project_id) THEN
      PERFORM public.wf_err('validation_failed',
        jsonb_build_object('detail', 'release_id belongs to another project.'));
    END IF;
    INSERT INTO public.handover_batches
      (project_id, release_id, site_id, batch_code, acceptance_stage, status,
       owner_id, due_at, om_workflow_ref, governance_decision_ref, created_by)
    VALUES (p_project_id, nullif(p_body ->> 'release_id', '')::uuid,
      nullif(p_body ->> 'site_id', '')::uuid, btrim(p_body ->> 'batch_code'),
      p_body ->> 'acceptance_stage',
      coalesce(nullif(p_body ->> 'status', ''), 'planned'),
      (p_body ->> 'owner_id')::uuid, (p_body ->> 'due_at')::timestamptz,
      nullif(btrim(coalesce(p_body ->> 'om_workflow_ref', '')), ''),
      nullif(btrim(coalesce(p_body ->> 'governance_decision_ref', '')), ''), a)
    RETURNING * INTO r;
  ELSE
    SELECT * INTO r FROM public.handover_batches
     WHERE id = p_batch_id AND project_id = p_project_id FOR UPDATE;
    IF r.id IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'handover batch not found in this project.'));
    END IF;
    IF p_version IS NULL OR p_version <> r.version THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The handover batch changed since it was read.'));
    END IF;
    IF coalesce(nullif(p_body ->> 'status', ''), r.status) = 'handed_over' THEN
      SELECT count(*) INTO pending FROM public.custody_transfers c
       WHERE c.handover_batch_id = r.id AND c.status <> 'accepted';
      IF pending > 0 THEN
        PERFORM public.wf_err('validation_failed',
          jsonb_build_object('detail', pending::text || ' custody transfer(s) are not accepted yet; handover to O&M is blocked.'));
      END IF;
      IF coalesce(nullif(btrim(coalesce(p_body ->> 'om_workflow_ref', '')), ''), r.om_workflow_ref) IS NULL THEN
        PERFORM public.wf_err('validation_failed',
          jsonb_build_object('detail', 'om_workflow_ref is required to hand over to O&M.'));
      END IF;
    END IF;
    UPDATE public.handover_batches SET
      status = coalesce(nullif(p_body ->> 'status', ''), status),
      owner_id = coalesce(nullif(p_body ->> 'owner_id', '')::uuid, owner_id),
      due_at = coalesce(nullif(p_body ->> 'due_at', '')::timestamptz, due_at),
      site_id = coalesce(nullif(p_body ->> 'site_id', '')::uuid, site_id),
      om_workflow_ref = coalesce(nullif(btrim(coalesce(p_body ->> 'om_workflow_ref', '')), ''), om_workflow_ref),
      governance_decision_ref = coalesce(nullif(btrim(coalesce(p_body ->> 'governance_decision_ref', '')), ''), governance_decision_ref),
      handed_over_at = CASE WHEN coalesce(nullif(p_body ->> 'status', ''), status) = 'handed_over'
                            THEN coalesce(handed_over_at, clock_timestamp()) ELSE handed_over_at END,
      version = version + 1, updated_at = clock_timestamp()
     WHERE id = r.id RETURNING * INTO r;
    IF r.status = 'handed_over' AND r.release_id IS NOT NULL THEN
      UPDATE public.agile_releases SET status = 'handed_over',
        handed_over_at = coalesce(handed_over_at, clock_timestamp()),
        handover_record_ref = coalesce(handover_record_ref, r.batch_code),
        om_workflow_ref = coalesce(om_workflow_ref, r.om_workflow_ref),
        governance_decision_ref = coalesce(governance_decision_ref, r.governance_decision_ref),
        version = version + 1, updated_at = clock_timestamp()
       WHERE id = r.release_id AND project_id = p_project_id;
    END IF;
  END IF;
  PERFORM public.automation_emit_event('methodology', 'handover_batch_' || r.status,
    jsonb_build_object('actor', a::text, 'project_id', p_project_id,
      'handover_batch_id', r.id, 'batch_code', r.batch_code,
      'acceptance_stage', r.acceptance_stage, 'release_id', r.release_id,
      'site_id', r.site_id, 'om_workflow_ref', r.om_workflow_ref),
    'methodology.handover_batch:' || r.id::text || ':' || r.status || ':' || r.version::text);
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.custody_transfer_save(
  p_project_id uuid, p_batch_id uuid, p_body jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.custody_transfers%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.handover_batches b
                  WHERE b.id = p_batch_id AND b.project_id = p_project_id) THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'handover batch belongs to another project.'));
  END IF;
  INSERT INTO public.custody_transfers
    (handover_batch_id, project_id, from_user_id, to_user_id, asset_ref, created_by)
  VALUES (p_batch_id, p_project_id, (p_body ->> 'from_user_id')::uuid,
    (p_body ->> 'to_user_id')::uuid, btrim(p_body ->> 'asset_ref'), a)
  RETURNING * INTO r;
  PERFORM public.automation_emit_event('methodology', 'custody_transfer_created',
    jsonb_build_object('actor', a::text, 'project_id', p_project_id,
      'custody_transfer_id', r.id, 'handover_batch_id', r.handover_batch_id,
      'from_user_id', r.from_user_id, 'to_user_id', r.to_user_id,
      'asset_ref', r.asset_ref),
    'methodology.custody_transfer_created:' || r.id::text);
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.custody_transfer_accept(
  p_project_id uuid, p_custody_id uuid, p_body jsonb, p_reason text, p_version int)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.custody_transfers%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  IF NOT coalesce((p_body ->> 'human_confirmed')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'human_confirmed must be true to accept custody.'));
  END IF;
  SELECT * INTO r FROM public.custody_transfers
   WHERE id = p_custody_id AND project_id = p_project_id FOR UPDATE;
  IF r.id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'custody transfer not found in this project.'));
  END IF;
  IF p_version IS NULL OR p_version <> r.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The custody transfer changed since it was read.'));
  END IF;
  IF a <> r.to_user_id AND NOT public.app_can('settings', 'edit') THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'only the receiving custodian (or a settings admin) accepts this transfer.'));
  END IF;
  UPDATE public.custody_transfers SET status = 'accepted', accepted_by = a,
    accepted_at = clock_timestamp(), version = version + 1,
    updated_at = clock_timestamp()
   WHERE id = r.id RETURNING * INTO r;
  PERFORM public.automation_emit_event('methodology', 'custody_transfer_accepted',
    jsonb_build_object('actor', a::text, 'project_id', p_project_id,
      'custody_transfer_id', r.id, 'handover_batch_id', r.handover_batch_id,
      'asset_ref', r.asset_ref),
    'methodology.custody_transfer_accepted:' || r.id::text || ':' || r.version::text);
  RETURN to_jsonb(r);
END $$;

-- ---------------------------------------------------------------------------
-- 5. Project linkage read: ceremonies, outputs (with absence cover),
--    handover/custody, governance anchors, AI posture
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.methodology_linkage_project(p_project_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE gov jsonb; eff jsonb;
BEGIN
  IF public.app_actor() IS NULL
     OR NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'view') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  gov := public.governance_effective_config(p_project_id);
  eff := public.methodology_effective_config(p_project_id);
  RETURN jsonb_build_object(
    'project_id', p_project_id,
    'delivery_methodology', eff ->> 'delivery_methodology',
    'config', public.methodology_linkage_config(),
    'governance', jsonb_build_object(
      'ccb_mode', gov -> 'ccb_mode',
      'project_board_id', gov -> 'project_board_id',
      'effective_ccb_board_id', gov -> 'effective_ccb_board_id',
      'fallback_authority', gov -> 'fallback_authority',
      'programme_id', gov -> 'programme_id',
      'portfolio_id', gov -> 'portfolio_id'),
    'ai', jsonb_build_object('provider', 'local', 'can_execute', false,
      'human_in_the_loop', true, 'air_gapped_safe', true),
    'ceremonies', coalesce((SELECT jsonb_agg(to_jsonb(l) ||
        jsonb_build_object('meeting_title', m.title, 'starts_at', m.starts_at,
          'ends_at', m.ends_at, 'meeting_status', m.status)
        ORDER BY m.starts_at)
      FROM public.methodology_ceremony_links l
      JOIN public.connect_meetings m ON m.id = l.meeting_id
     WHERE l.project_id = p_project_id), '[]'::jsonb),
    'outputs', coalesce((SELECT jsonb_agg(to_jsonb(o) || jsonb_build_object(
        'owner_absent', EXISTS (SELECT 1 FROM public.absences ab
          WHERE ab.user_id = o.owner_id
            AND ab.from_date <= current_date AND ab.to_date >= current_date),
        'delegate_user_id', (SELECT ad.delegate_user_id
          FROM public.absence_delegations ad
          JOIN public.absences ab ON ab.id = ad.absence_id
         WHERE ad.from_user_id = o.owner_id AND ad.state = 'created'
           AND ab.from_date <= current_date AND ab.to_date >= current_date
         ORDER BY ad.created_at DESC LIMIT 1))
        ORDER BY o.due_at)
      FROM public.methodology_ceremony_outputs o
     WHERE o.project_id = p_project_id), '[]'::jsonb),
    'handover_batches', coalesce((SELECT jsonb_agg(to_jsonb(b) || jsonb_build_object(
        'custody_total', (SELECT count(*) FROM public.custody_transfers c
                           WHERE c.handover_batch_id = b.id),
        'custody_accepted', (SELECT count(*) FROM public.custody_transfers c
                              WHERE c.handover_batch_id = b.id AND c.status = 'accepted'))
        ORDER BY b.due_at)
      FROM public.handover_batches b WHERE b.project_id = p_project_id), '[]'::jsonb),
    'custody_transfers', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.created_at)
      FROM public.custody_transfers c WHERE c.project_id = p_project_id), '[]'::jsonb),
    'decisions_unified', public.governance_decisions_unified(NULL, p_project_id, 50));
END $$;

-- ---------------------------------------------------------------------------
-- 6. Notification scan: WIP / aging / sprint / gate-output / handover.
--    Deduped in-app notices + one Outbox event per finding per day.
--    Called hourly from the notification policy step (jobs.service) and
--    manually through the admin door; overdue owner notices themselves
--    stay with due_date_escalation_scan/notif_policy_tick (task_due).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.methodology_linkage_scan(p_now timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.methodology_linkage_config();
  counts jsonb := '{"wip":0,"aging":0,"sprint":0,"gate":0,"handover":0,"hybrid":0,"sla":0}'::jsonb;
  f record; n int; day text := to_char(p_now, 'YYYY-MM-DD');
BEGIN
  IF public.app_actor() IS NOT NULL AND NOT public.app_can('settings', 'edit')
     AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN
    RETURN counts || jsonb_build_object('enabled', false);
  END IF;
  PERFORM set_config('app.region_ids', '*', true);

  -- WIP breach per project/column against the effective Kanban limits
  IF coalesce((cfg ->> 'notify_wip')::boolean, true) THEN
    FOR f IN
      SELECT p.id AS project_id, p.code, p.region_id, c.col, c.lim, c.cnt,
             (SELECT r.user_id FROM public.project_methodology_roles r
               WHERE r.project_id = p.id AND r.is_primary
                 AND r.role IN ('kanban_flow_manager','scrum_master','delivery_lead')
               ORDER BY r.created_at LIMIT 1) AS who
        FROM public.projects p
        CROSS JOIN LATERAL (
          SELECT col,
            coalesce((p.agile_board_config #>> ARRAY['kanban','wip_limits', col])::int,
              (SELECT (st.value #>> ARRAY['wip_limits', col])::int
                 FROM public.settings st WHERE st.key = 'methodology.kanban'), 0) AS lim,
            (SELECT count(*) FROM public.agile_work_items i
              WHERE i.project_id = p.id AND i.board_column = col
                AND i.status NOT IN ('done','cancelled')) AS cnt
            FROM unnest(ARRAY['backlog','ready','in_progress','review']) col) c
       WHERE p.delivery_methodology IN ('kanban','hybrid','scrum')
         AND c.lim > 0 AND c.cnt > c.lim
    LOOP
      IF f.who IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
        SELECT f.who, 'in_app'::public."NotifyChannel", 'methodology_wip_exceeded',
          'WIP limit exceeded',
          f.code || ': ' || f.col || ' holds ' || f.cnt::text || ' items over the limit of ' || f.lim::text || '.',
          '/projects/' || f.project_id::text || '/agile#wip-' || f.col || '-' || day,
          f.region_id, 'pmo'
         WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt
            WHERE nt.user_id = f.who AND nt.kind = 'methodology_wip_exceeded'
              AND nt.link = '/projects/' || f.project_id::text || '/agile#wip-' || f.col || '-' || day);
        GET DIAGNOSTICS n = ROW_COUNT;
        counts := jsonb_set(counts, '{wip}', to_jsonb((counts ->> 'wip')::int + n));
      END IF;
      PERFORM public.automation_emit_event('methodology', 'wip_exceeded',
        jsonb_build_object('project_id', f.project_id, 'column', f.col,
          'wip_limit', f.lim, 'wip_count', f.cnt),
        'methodology.wip_exceeded:' || f.project_id::text || ':' || f.col || ':' || day);
    END LOOP;
  END IF;

  -- Aging: in-flight items older than the configured threshold
  IF coalesce((cfg ->> 'notify_aging')::boolean, true) THEN
    FOR f IN
      SELECT i.id, i.project_id, i.title, i.status, p.code, p.region_id,
             coalesce(i.assignee_id, i.reporter_id, i.created_by) AS who,
             extract(epoch FROM p_now - coalesce(i.started_at, i.created_at)) / 3600 AS age_hours
        FROM public.agile_work_items i JOIN public.projects p ON p.id = i.project_id
       WHERE i.status IN ('in_progress','review','blocked')
         AND coalesce(i.started_at, i.created_at)
             < p_now - make_interval(hours => (cfg ->> 'aging_hours')::int)
    LOOP
      IF f.who IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
        SELECT f.who, 'in_app'::public."NotifyChannel", 'methodology_aging',
          'Aging work item',
          f.code || ': "' || left(f.title, 80) || '" has been ' || f.status || ' for ' ||
            round(f.age_hours)::text || ' hours.',
          '/projects/' || f.project_id::text || '/agile#aging-' || f.id::text || '-' || day,
          f.region_id, 'pmo'
         WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt
            WHERE nt.user_id = f.who AND nt.kind = 'methodology_aging'
              AND nt.link = '/projects/' || f.project_id::text || '/agile#aging-' || f.id::text || '-' || day);
        GET DIAGNOSTICS n = ROW_COUNT;
        counts := jsonb_set(counts, '{aging}', to_jsonb((counts ->> 'aging')::int + n));
      END IF;
      PERFORM public.automation_emit_event('methodology', 'item_aging',
        jsonb_build_object('project_id', f.project_id, 'work_item_id', f.id,
          'status', f.status, 'age_hours', round(f.age_hours)),
        'methodology.item_aging:' || f.id::text || ':' || day);
    END LOOP;
  END IF;

  -- Sprint ending inside the warn window or already overdue while active
  IF coalesce((cfg ->> 'notify_sprint')::boolean, true) THEN
    FOR f IN
      SELECT s.id, s.project_id, s.name, s.ends_on, p.code, p.region_id,
             (SELECT r.user_id FROM public.project_methodology_roles r
               WHERE r.project_id = s.project_id AND r.is_primary
                 AND r.role IN ('scrum_master','product_owner','delivery_lead')
               ORDER BY r.created_at LIMIT 1) AS who
        FROM public.agile_sprints s JOIN public.projects p ON p.id = s.project_id
       WHERE s.status = 'active' AND s.ends_on IS NOT NULL
         AND s.ends_on <= (p_now::date + (cfg ->> 'sprint_warn_days')::int)
    LOOP
      IF f.who IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
        SELECT f.who, 'in_app'::public."NotifyChannel", 'methodology_sprint_ending',
          'Sprint ending',
          f.code || ': sprint "' || f.name || '" ends ' || f.ends_on::text || '.',
          '/projects/' || f.project_id::text || '/agile#sprint-' || f.id::text || '-' || day,
          f.region_id, 'pmo'
         WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt
            WHERE nt.user_id = f.who AND nt.kind = 'methodology_sprint_ending'
              AND nt.link = '/projects/' || f.project_id::text || '/agile#sprint-' || f.id::text || '-' || day);
        GET DIAGNOSTICS n = ROW_COUNT;
        counts := jsonb_set(counts, '{sprint}', to_jsonb((counts ->> 'sprint')::int + n));
      END IF;
      PERFORM public.automation_emit_event('methodology', 'sprint_ending',
        jsonb_build_object('project_id', f.project_id, 'sprint_id', f.id,
          'ends_on', f.ends_on),
        'methodology.sprint_ending:' || f.id::text || ':' || day);
    END LOOP;
  END IF;

  -- Gate/steering/CCB ceremony outputs still unconverted near/past due
  IF coalesce((cfg ->> 'notify_gate')::boolean, true) THEN
    FOR f IN
      SELECT o.id, o.project_id, o.title, o.output_kind, o.due_at, o.owner_id,
             l.ceremony_kind, l.gate_code, p.code, p.region_id
        FROM public.methodology_ceremony_outputs o
        JOIN public.methodology_ceremony_links l ON l.id = o.ceremony_link_id
        JOIN public.projects p ON p.id = o.project_id
       WHERE o.status IN ('proposed','confirmed')
         AND o.due_at <= p_now + make_interval(days => (cfg ->> 'gate_warn_days')::int)
    LOOP
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
      SELECT f.owner_id, 'in_app'::public."NotifyChannel", 'methodology_gate_output_due',
        'Ceremony output due',
        f.code || ': ' || f.ceremony_kind || ' ' || f.output_kind || ' "' ||
          left(f.title, 80) || '" is due ' || f.due_at::date::text ||
          ' and is not converted yet.',
        '/projects/' || f.project_id::text || '/agile#output-' || f.id::text || '-' || day,
        f.region_id, 'pmo'
       WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt
          WHERE nt.user_id = f.owner_id AND nt.kind = 'methodology_gate_output_due'
            AND nt.link = '/projects/' || f.project_id::text || '/agile#output-' || f.id::text || '-' || day);
      GET DIAGNOSTICS n = ROW_COUNT;
      counts := jsonb_set(counts, '{gate}', to_jsonb((counts ->> 'gate')::int + n));
      PERFORM public.automation_emit_event('methodology', 'gate_output_due',
        jsonb_build_object('project_id', f.project_id, 'output_id', f.id,
          'output_kind', f.output_kind, 'ceremony_kind', f.ceremony_kind,
          'gate_code', f.gate_code, 'owner_id', f.owner_id, 'due_at', f.due_at),
        'methodology.gate_output_due:' || f.id::text || ':' || day);
    END LOOP;
  END IF;

  -- Handover batches due inside the warn window, not yet handed over
  IF coalesce((cfg ->> 'notify_handover')::boolean, true) THEN
    FOR f IN
      SELECT b.id, b.project_id, b.batch_code, b.acceptance_stage, b.due_at,
             b.owner_id, p.code, p.region_id
        FROM public.handover_batches b JOIN public.projects p ON p.id = b.project_id
       WHERE b.status IN ('planned','ready','accepted')
         AND b.due_at <= p_now + make_interval(days => (cfg ->> 'gate_warn_days')::int)
    LOOP
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
      SELECT f.owner_id, 'in_app'::public."NotifyChannel", 'methodology_handover_due',
        'Handover batch due',
        f.code || ': ' || upper(f.acceptance_stage) || ' batch ' || f.batch_code ||
          ' is due ' || f.due_at::date::text || '.',
        '/projects/' || f.project_id::text || '/agile#handover-' || f.id::text || '-' || day,
        f.region_id, 'pmo'
       WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt
          WHERE nt.user_id = f.owner_id AND nt.kind = 'methodology_handover_due'
            AND nt.link = '/projects/' || f.project_id::text || '/agile#handover-' || f.id::text || '-' || day);
      GET DIAGNOSTICS n = ROW_COUNT;
      counts := jsonb_set(counts, '{handover}', to_jsonb((counts ->> 'handover')::int + n));
      PERFORM public.automation_emit_event('methodology', 'handover_due',
        jsonb_build_object('project_id', f.project_id, 'handover_batch_id', f.id,
          'acceptance_stage', f.acceptance_stage, 'owner_id', f.owner_id,
          'due_at', f.due_at),
        'methodology.handover_due:' || f.id::text || ':' || day);
    END LOOP;
  END IF;

  -- Hybrid Fix/Flex: a release past tolerance without a governance
  -- decision reference escalates to the configured authority: deduped
  -- notice to the accountable primary roles naming that authority, plus
  -- one Outbox event per release per day. Ready+ stays blocked in
  -- agile_release_save until the decision reference exists.
  FOR f IN
    SELECT r.id, r.project_id, r.name, r.scope_change_percent, p.code, p.region_id,
           coalesce((public.methodology_effective_config(p.id)
             #>> '{config,hybrid,fix_flex_tolerance_percent}')::numeric, 10) AS tol,
           coalesce(public.methodology_effective_config(p.id)
             #>> '{config,hybrid,escalation_authority}', 'steering_committee') AS authority,
           (SELECT ro.user_id FROM public.project_methodology_roles ro
             WHERE ro.project_id = p.id AND ro.is_primary
               AND ro.role IN ('delivery_lead','product_owner','scrum_master')
             ORDER BY ro.created_at LIMIT 1) AS who
      FROM public.agile_releases r JOIN public.projects p ON p.id = r.project_id
     WHERE p.delivery_methodology = 'hybrid'
       AND r.status IN ('planned','ready')
       AND r.governance_decision_ref IS NULL
       AND r.scope_change_percent > coalesce(
             (public.methodology_effective_config(p.id)
               #>> '{config,hybrid,fix_flex_tolerance_percent}')::numeric, 10)
  LOOP
    IF f.who IS NOT NULL THEN
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
      SELECT f.who, 'in_app'::public."NotifyChannel", 'methodology_hybrid_escalation',
        'Hybrid tolerance exceeded: escalate to ' || f.authority,
        f.code || ': release "' || f.name || '" scope change ' || f.scope_change_percent::text
          || '% exceeds tolerance ' || f.tol::text || '%; a ' || f.authority
          || ' governance decision reference is required before it can be ready.',
        '/projects/' || f.project_id::text || '/agile#hybrid-' || f.id::text || '-' || day,
        f.region_id, 'pmo'
       WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt
          WHERE nt.user_id = f.who AND nt.kind = 'methodology_hybrid_escalation'
            AND nt.link = '/projects/' || f.project_id::text || '/agile#hybrid-' || f.id::text || '-' || day);
      GET DIAGNOSTICS n = ROW_COUNT;
      counts := jsonb_set(counts, '{hybrid}', to_jsonb((counts ->> 'hybrid')::int + n));
    END IF;
    PERFORM public.automation_emit_event('methodology', 'hybrid_tolerance_exceeded',
      jsonb_build_object('project_id', f.project_id, 'release_id', f.id,
        'scope_change_percent', f.scope_change_percent, 'tolerance_percent', f.tol,
        'escalation_authority', f.authority),
      'methodology.hybrid_tolerance_exceeded:' || f.id::text || ':' || day);
  END LOOP;

  -- Per-class SLA breach (continuous): open in-flight items older than
  -- their service-class sla_hours, deduped notice + Outbox event per day.
  IF coalesce((cfg ->> 'notify_aging')::boolean, true) THEN
    FOR f IN
      SELECT i.id, i.project_id, i.title, i.service_class, p.code, p.region_id,
             coalesce(i.assignee_id, i.reporter_id, i.created_by) AS who,
             extract(epoch FROM p_now - coalesce(i.started_at, i.created_at)) / 3600 AS age_hours,
             coalesce((public.methodology_effective_config(p.id)
               #>> ARRAY['config','kanban','sla_hours', i.service_class])::int, 168) AS sla_hours
        FROM public.agile_work_items i JOIN public.projects p ON p.id = i.project_id
       WHERE i.status IN ('in_progress','review','blocked')
         AND extract(epoch FROM p_now - coalesce(i.started_at, i.created_at)) / 3600
             > coalesce((public.methodology_effective_config(p.id)
                 #>> ARRAY['config','kanban','sla_hours', i.service_class])::int, 168)
    LOOP
      IF f.who IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
        SELECT f.who, 'in_app'::public."NotifyChannel", 'methodology_sla_breached',
          'Service-class SLA breached',
          f.code || ': "' || left(f.title, 80) || '" (' || f.service_class || ') age '
            || round(f.age_hours)::text || 'h exceeds SLA ' || f.sla_hours::text || 'h.',
          '/projects/' || f.project_id::text || '/agile#sla-' || f.id::text || '-' || day,
          f.region_id, 'pmo'
         WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt
            WHERE nt.user_id = f.who AND nt.kind = 'methodology_sla_breached'
              AND nt.link = '/projects/' || f.project_id::text || '/agile#sla-' || f.id::text || '-' || day);
        GET DIAGNOSTICS n = ROW_COUNT;
        counts := jsonb_set(counts, '{sla}', to_jsonb((counts ->> 'sla')::int + n));
      END IF;
      PERFORM public.automation_emit_event('methodology', 'sla_breached',
        jsonb_build_object('project_id', f.project_id, 'work_item_id', f.id,
          'service_class', f.service_class, 'age_hours', round(f.age_hours),
          'sla_hours', f.sla_hours),
        'methodology.sla_breached:' || f.id::text || ':' || day);
    END LOOP;
  END IF;

  RETURN counts || jsonb_build_object('enabled', true, 'scanned_at', p_now);
END $$;

-- ---------------------------------------------------------------------------
-- 7. Report Center read: live methodology-aware aggregates, PMO/Programs/
--    Portfolio rollup with each project counted once, local AI posture.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.methodology_linkage_report(p_project_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE total int; counted int;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_project_id IS NOT NULL
     AND NOT public.app_assignment_project_visible(p_project_id, 'dashboard', 'view') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT count(DISTINCT p.id) INTO total FROM public.projects p
   WHERE p_project_id IS NULL OR p.id = p_project_id;
  -- Zero double-count: a project belongs to at most one portfolio row
  -- (pmo_portfolio_projects is unique per project) and is counted once
  -- there, or once as unassigned; programme rows are a subset view.
  SELECT (SELECT count(DISTINCT pp.project_id) FROM public.pmo_portfolio_projects pp
           JOIN public.projects p ON p.id = pp.project_id
          WHERE p_project_id IS NULL OR p.id = p_project_id)
       + (SELECT count(DISTINCT p.id) FROM public.projects p
           WHERE (p_project_id IS NULL OR p.id = p_project_id)
             AND NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_projects pp
                              WHERE pp.project_id = p.id))
    INTO counted;
  RETURN jsonb_build_object(
    'generated_at', now(),
    'project_id', p_project_id,
    'total_projects', total,
    'counted_projects', counted,
    'double_counted', counted - total,
    'by_methodology', coalesce((SELECT jsonb_agg(row ORDER BY row ->> 'delivery_methodology')
      FROM (SELECT jsonb_build_object(
          'delivery_methodology', m.m,
          'projects', (SELECT count(DISTINCT p.id) FROM public.projects p
                        WHERE p.delivery_methodology = m.m
                          AND (p_project_id IS NULL OR p.id = p_project_id)),
          'open_items', (SELECT count(*) FROM public.agile_work_items i
                          JOIN public.projects p ON p.id = i.project_id
                         WHERE p.delivery_methodology = m.m
                           AND (p_project_id IS NULL OR p.id = p_project_id)
                           AND i.status NOT IN ('done','cancelled')),
          'done_items', (SELECT count(*) FROM public.agile_work_items i
                          JOIN public.projects p ON p.id = i.project_id
                         WHERE p.delivery_methodology = m.m
                           AND (p_project_id IS NULL OR p.id = p_project_id)
                           AND i.status = 'done'),
          'blocked_items', (SELECT count(*) FROM public.agile_work_items i
                             JOIN public.projects p ON p.id = i.project_id
                            WHERE p.delivery_methodology = m.m
                              AND (p_project_id IS NULL OR p.id = p_project_id)
                              AND i.status = 'blocked'),
          'active_sprints', (SELECT count(*) FROM public.agile_sprints s
                              JOIN public.projects p ON p.id = s.project_id
                             WHERE p.delivery_methodology = m.m
                               AND (p_project_id IS NULL OR p.id = p_project_id)
                               AND s.status = 'active'),
          'handed_over_releases', (SELECT count(*) FROM public.agile_releases r
                                    JOIN public.projects p ON p.id = r.project_id
                                   WHERE p.delivery_methodology = m.m
                                     AND (p_project_id IS NULL OR p.id = p_project_id)
                                     AND r.status = 'handed_over'),
          'ceremonies', (SELECT count(*) FROM public.methodology_ceremony_links l
                          JOIN public.projects p ON p.id = l.project_id
                         WHERE p.delivery_methodology = m.m
                           AND (p_project_id IS NULL OR p.id = p_project_id)),
          'outputs_proposed', (SELECT count(*) FROM public.methodology_ceremony_outputs o
                                JOIN public.projects p ON p.id = o.project_id
                               WHERE p.delivery_methodology = m.m
                                 AND (p_project_id IS NULL OR p.id = p_project_id)
                                 AND o.status = 'proposed'),
          'outputs_converted', (SELECT count(*) FROM public.methodology_ceremony_outputs o
                                 JOIN public.projects p ON p.id = o.project_id
                                WHERE p.delivery_methodology = m.m
                                  AND (p_project_id IS NULL OR p.id = p_project_id)
                                  AND o.status = 'converted'),
          'handover_open', (SELECT count(*) FROM public.handover_batches b
                             JOIN public.projects p ON p.id = b.project_id
                            WHERE p.delivery_methodology = m.m
                              AND (p_project_id IS NULL OR p.id = p_project_id)
                              AND b.status IN ('planned','ready','accepted')),
          'handover_done', (SELECT count(*) FROM public.handover_batches b
                             JOIN public.projects p ON p.id = b.project_id
                            WHERE p.delivery_methodology = m.m
                              AND (p_project_id IS NULL OR p.id = p_project_id)
                              AND b.status = 'handed_over')) AS row
            FROM unnest(ARRAY['waterfall','scrum','kanban','hybrid']) m(m)) x), '[]'::jsonb),
    'portfolios', coalesce((SELECT jsonb_agg(row ORDER BY row ->> 'code')
      FROM (SELECT jsonb_build_object('portfolio_id', pf.id, 'code', pf.code,
          'projects', count(DISTINCT pp.project_id),
          'by_methodology', coalesce((SELECT jsonb_object_agg(dm, n) FROM (
              SELECT p2.delivery_methodology AS dm, count(DISTINCT p2.id) AS n
                FROM public.pmo_portfolio_projects pp2
                JOIN public.projects p2 ON p2.id = pp2.project_id
               WHERE pp2.portfolio_id = pf.id
                 AND (p_project_id IS NULL OR p2.id = p_project_id)
               GROUP BY p2.delivery_methodology) y), '{}'::jsonb)) AS row
            FROM public.pmo_portfolios pf
            LEFT JOIN public.pmo_portfolio_projects pp
              ON pp.portfolio_id = pf.id
             AND (p_project_id IS NULL OR pp.project_id = p_project_id)
           GROUP BY pf.id, pf.code) x), '[]'::jsonb),
    'programmes', coalesce((SELECT jsonb_agg(row ORDER BY row ->> 'code')
      FROM (SELECT jsonb_build_object('programme_id', pg.id, 'code', pg.code,
          'projects', count(DISTINCT pp.project_id),
          'by_methodology', coalesce((SELECT jsonb_object_agg(dm, n) FROM (
              SELECT p2.delivery_methodology AS dm, count(DISTINCT p2.id) AS n
                FROM public.pmo_programme_projects pp2
                JOIN public.projects p2 ON p2.id = pp2.project_id
               WHERE pp2.programme_id = pg.id
                 AND (p_project_id IS NULL OR p2.id = p_project_id)
               GROUP BY p2.delivery_methodology) y), '{}'::jsonb),
          'open_items', (SELECT count(*) FROM public.agile_work_items i
              JOIN public.pmo_programme_projects pp3 ON pp3.project_id = i.project_id
             WHERE pp3.programme_id = pg.id
               AND (p_project_id IS NULL OR i.project_id = p_project_id)
               AND i.status NOT IN ('done','cancelled')),
          'blocked_items', (SELECT count(*) FROM public.agile_work_items i
              JOIN public.pmo_programme_projects pp3 ON pp3.project_id = i.project_id
             WHERE pp3.programme_id = pg.id
               AND (p_project_id IS NULL OR i.project_id = p_project_id)
               AND i.status = 'blocked'),
          'active_sprints', (SELECT count(*) FROM public.agile_sprints sp
              JOIN public.pmo_programme_projects pp3 ON pp3.project_id = sp.project_id
             WHERE pp3.programme_id = pg.id
               AND (p_project_id IS NULL OR sp.project_id = p_project_id)
               AND sp.status = 'active')) AS row
            FROM public.pmo_programmes pg
            LEFT JOIN public.pmo_programme_projects pp
              ON pp.programme_id = pg.id
             AND (p_project_id IS NULL OR pp.project_id = p_project_id)
           GROUP BY pg.id, pg.code) x), '[]'::jsonb),
    'unassigned_projects', (SELECT count(DISTINCT p.id) FROM public.projects p
      WHERE (p_project_id IS NULL OR p.id = p_project_id)
        AND NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_projects pp
                         WHERE pp.project_id = p.id)),
    'ai', jsonb_build_object('provider', 'local', 'can_execute', false,
      'human_in_the_loop', true, 'air_gapped_safe', true,
      'suggestions', CASE WHEN p_project_id IS NULL THEN '[]'::jsonb
        ELSE coalesce(public.methodology_ai_suggestions(p_project_id, '{}'::jsonb)
                        -> 'suggestions', '[]'::jsonb) END),
    'config', public.methodology_linkage_config());
END $$;

-- Least-privilege EXECUTE: application role only, never PUBLIC. The scan
-- door also serves the hourly job (signed job context, no actor).
DO $$ DECLARE fn text; BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.methodology_linkage_config()',
    'public.methodology_linkage_settings_get()',
    'public.methodology_linkage_settings_save(jsonb,text,int)',
    'public.methodology_ceremony_link_save(uuid,jsonb,text)',
    'public.methodology_ceremony_output_save(uuid,uuid,jsonb,text)',
    'public.methodology_ceremony_output_confirm(uuid,uuid,jsonb,text,int)',
    'public.methodology_ceremony_output_convert(uuid,uuid,text,int)',
    'public.handover_batch_save(uuid,uuid,jsonb,text,int)',
    'public.custody_transfer_save(uuid,uuid,jsonb,text)',
    'public.custody_transfer_accept(uuid,uuid,jsonb,text,int)',
    'public.methodology_linkage_project(uuid)',
    'public.methodology_linkage_scan(timestamptz)',
    'public.methodology_linkage_report(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', fn);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', fn);
    END IF;
  END LOOP;
END $$;

-- Project isolation for the site-bound handover table (restrictive, 9432
-- expression) and data-reset coverage for the linkage tables.
DROP POLICY IF EXISTS project_isolation ON public.handover_batches;
CREATE POLICY project_isolation ON public.handover_batches AS RESTRICTIVE
  FOR ALL TO sham_app, sham_migrator, sham_reset_owner, sham_definer, sham_identity_owner
  USING (NOT (SELECT public.app_project_isolation_on())
         OR public.app_is_seeding()
         OR public.app_site_project_visible(site_id))
  WITH CHECK (NOT (SELECT public.app_project_isolation_on())
         OR public.app_is_seeding()
         OR public.app_site_project_visible(site_id));
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_reset_owner'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['methodology_ceremony_links',
                               'methodology_ceremony_outputs',
                               'handover_batches', 'custody_transfers'] LOOP
        EXECUTE format('GRANT SELECT, UPDATE, DELETE ON public.%I TO %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;
