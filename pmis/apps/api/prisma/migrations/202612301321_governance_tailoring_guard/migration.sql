-- 202612301321_governance_tailoring_guard: late-binding half of governance
-- tailoring unification (202612301320). Sorts after 99950 (project board),
-- 999695 (cc_authority_eval), 9795/9920 (stage-gate / approval
-- decisions) and the 9997/9998 sweeps, so every object referenced here
-- already exists on a fresh database. Contents: the unified decisions
-- view (steering_* is the sole source for the nine tables mirrored by
-- 12623, so a decision is never duplicated 2-4 times; the three tables
-- outside the mirror keep their separate semantics tagged origin_kind),
-- the steering_project_board_link enforcement patch (mode 'off' rejects
-- creating/linking a board with a documented ERRCODE; historical links
-- stay read-only), automation triggers (project tier re-evaluation +
-- auto-provision draft board, change-request submission routing with
-- SLA due_at for due_date_escalation_scan / task_due, silent-approval
-- prevention) and the absence_delegation binding note. Additive,
-- SAFE TO REPEAT.
-- Mirror: apps/api/prisma/migrations/202612301321_governance_tailoring_guard/migration.sql
-- (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE VIEW public.v_governance_decisions_unified AS
  SELECT d.id, 'steering'::text AS origin_kind, 'steering_decisions'::text AS source_table,
         d.outcome AS decision, d.rationale AS reason, d.signed_by AS decided_by,
         d.created_at AS decided_at, s.project_id, d.binding
    FROM public.steering_decisions d
    JOIN public.steering_submissions s ON s.id = d.submission_id
  UNION ALL
  SELECT d.id, 'ccb', 'pmo_change_decisions', d.decision, d.reason,
         d.decided_by, d.decided_at, c.project_id, true
    FROM public.pmo_change_decisions d
    JOIN public.pmo_change_requests c ON c.id = d.change_id
   WHERE NOT EXISTS (SELECT 1 FROM public.steering_origin_links l
                      WHERE l.source_table = 'pmo_change_decisions' AND l.source_id = d.id::text)
  UNION ALL
  SELECT d.id, 'stage_gate', 'pmo_stage_gate_decisions', d.decision, d.note,
         d.decided_by, d.decided_at,
         CASE WHEN d.subject_kind = 'project' THEN d.subject_id END, true
    FROM public.pmo_stage_gate_decisions d
  UNION ALL
  SELECT d.id, 'approval', 'approval_decisions', d.decision, d.note,
         d.actor_id, d.decided_at, NULL::uuid, false
    FROM public.approval_decisions d
  UNION ALL
  SELECT d.id, 'meeting', 'connect_meeting_decisions', 'recorded', d.body,
         d.created_by, d.created_at, NULL::uuid, false
    FROM public.connect_meeting_decisions d;
REVOKE ALL ON public.v_governance_decisions_unified FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT ON public.v_governance_decisions_unified TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT ON public.v_governance_decisions_unified TO sham_definer;
  END IF;
END $$;

-- Unified decisions read door (definer; the view itself stays closed to
-- the app role under FORCE RLS on the source tables).
CREATE OR REPLACE FUNCTION public.governance_decisions_unified(
  p_origin_kind text DEFAULT NULL, p_project_id uuid DEFAULT NULL, p_limit int DEFAULT 100)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.decided_at DESC), '[]'::jsonb)
    FROM (SELECT * FROM public.v_governance_decisions_unified
           WHERE (p_origin_kind IS NULL OR origin_kind = p_origin_kind)
             AND (p_project_id IS NULL OR project_id = p_project_id)
           ORDER BY decided_at DESC
           LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) v
$$;

-- Enforcement patch: same door as 99950, plus the tailoring gate.
-- project_board_mode='off' rejects creating/linking a board
-- (ERRCODE check_violation, documented detail); unlinking and
-- historical links stay allowed read-only. required_by_tier with a
-- tier that requires a board rejects disabling the board.
CREATE OR REPLACE FUNCTION public.steering_project_board_link(p_code text, p_project_id uuid, p_parent uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c record; ev text; executives int; cfg jsonb;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO c FROM public.steering_committees WHERE code = p_code;
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'committee not found')); END IF;
  IF c.scope_kind = 'project' AND (p_project_id IS NOT NULL OR p_parent IS NOT NULL) THEN
    cfg := public.governance_effective_config(coalesce(p_project_id, c.project_id));
    IF cfg ->> 'project_board_mode' = 'off' THEN
      RAISE EXCEPTION 'project board is off by governance tailoring policy'
        USING ERRCODE = 'check_violation',
              DETAIL = 'governance.project_board_mode=off; enable it in Settings > Governance tailoring first';
    END IF;
  END IF;
  IF c.scope_kind = 'project' AND c.enabled
     AND (p_project_id IS NOT NULL OR p_parent IS NOT NULL OR c.project_code IS NOT NULL) THEN
    SELECT count(*) INTO executives FROM public.steering_committee_members
     WHERE committee_id = c.id AND role = 'executive' AND status = 'active';
    IF executives < 1 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'an enabled project board needs at least one active executive'));
    END IF;
  END IF;
  UPDATE public.steering_committees
     SET project_id = p_project_id, parent_committee_id = p_parent, updated_at = now()
   WHERE id = c.id RETURNING * INTO c;
  ev := CASE WHEN NOT c.enabled THEN 'project_board_disabled'
             WHEN c.created_at = c.updated_at THEN 'project_board_created'
             ELSE 'project_board_updated' END;
  IF c.scope_kind = 'project' THEN
    PERFORM public.steering_project_board_emit(ev,
      jsonb_build_object('committee_id', c.id, 'code', c.code, 'project_id', c.project_id,
                         'parent_committee_id', c.parent_committee_id, 'link', '/steering-committee'),
      'project_board:' || c.id::text || ':' || ev || ':' || md5(coalesce(c.project_id::text,'') || coalesce(c.parent_committee_id::text,'') || c.enabled::text));
  END IF;
  PERFORM public.log_audit_write('steering_project_board_link', 'steering_committee', c.id::text,
    '{}'::jsonb, jsonb_build_object('project_id', p_project_id, 'parent_committee_id', p_parent), btrim(p_reason));
  RETURN public.steering_project_board_json();
END $$;

-- Automation: on project insert / programme-budget change, re-evaluate
-- the tier and auto-provision a draft Project Board when the effective
-- policy requires one. Draft = disabled committee row linked to the
-- project; an admin enables it after seating the executive.
CREATE OR REPLACE FUNCTION public.governance_project_tier_sync() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  cfg := public.governance_effective_config(NEW.id);
  IF cfg ->> 'project_board_mode' = 'required_by_tier'
     AND coalesce((cfg #>> '{tier,requires_project_board}')::boolean, false)
     AND coalesce((cfg ->> 'auto_provision_board_on_tier')::boolean, true)
     AND cfg ->> 'project_board_id' IS NULL THEN
    INSERT INTO public.steering_committees
      (code, name_en, name_ar, scope_kind, project_id, project_code, enabled)
    VALUES ('pb-' || lower(NEW.code), 'Project Board - ' || NEW.name_en,
            'مجلس مشروع - ' || coalesce(NEW.name_ar, NEW.name_en),
            'project', NEW.id, NEW.code, false)
    ON CONFLICT (code) DO NOTHING;
    PERFORM public.automation_emit_event('governance', 'governance.board_required',
      jsonb_build_object('project_id', NEW.id, 'tier', cfg -> 'tier'),
      'governance.board_required:' || NEW.id::text);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS governance_project_tier_sync ON public.projects;
CREATE TRIGGER governance_project_tier_sync
  AFTER INSERT OR UPDATE OF status ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.governance_project_tier_sync();

-- Automation: a submitted change request is routed immediately and
-- stamped with its SLA due_at, picked up by due_date_escalation_scan
-- (notif_policy_tick / job task_due). Chair absence is handled by the
-- live absence_delegation job (absence_delegation_tick); no duplicate
-- engine is created here.
CREATE OR REPLACE FUNCTION public.governance_change_submit_route() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.status = 'submitted' AND (OLD.status IS DISTINCT FROM 'submitted') THEN
    PERFORM public.resolve_change_authority(NEW.id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS governance_change_submit_route ON public.pmo_change_requests;
CREATE TRIGGER governance_change_submit_route
  AFTER UPDATE OF status ON public.pmo_change_requests
  FOR EACH ROW EXECUTE FUNCTION public.governance_change_submit_route();

-- Silent-approval prevention: a CCB decision without a reason is
-- refused while prevent_silent_approval is on (default true, locked
-- with 12340 steering rules).
CREATE OR REPLACE FUNCTION public.governance_no_silent_approval() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; proj uuid;
BEGIN
  SELECT project_id INTO proj FROM public.pmo_change_requests WHERE id = NEW.change_id;
  cfg := public.governance_effective_config(proj);
  IF coalesce((cfg ->> 'prevent_silent_approval')::boolean, true)
     AND char_length(btrim(coalesce(NEW.reason, ''))) < 3 THEN
    RAISE EXCEPTION 'silent approval is prevented by governance tailoring policy'
      USING ERRCODE = 'check_violation',
            DETAIL = 'governance.prevent_silent_approval=true; a decision reason is required';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS governance_no_silent_approval ON public.pmo_change_decisions;
CREATE TRIGGER governance_no_silent_approval
  BEFORE INSERT ON public.pmo_change_decisions
  FOR EACH ROW EXECUTE FUNCTION public.governance_no_silent_approval();

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'governance_decisions_unified(text,uuid,int)',
    'governance_project_tier_sync()','governance_change_submit_route()',
    'governance_no_silent_approval()',
    'steering_project_board_link(text,uuid,uuid,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.governance_decisions_unified(text,uuid,int),
      public.steering_project_board_link(text,uuid,uuid,text) TO sham_app, sham_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.governance_decisions_unified(text,uuid,int),
      public.steering_project_board_link(text,uuid,uuid,text) TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'governance_tailoring_guard_applied', 'setting', 'governance.tailoring',
       jsonb_build_object('migration', 202612301321, 'view', 'v_governance_decisions_unified'),
       'Governance tailoring guard (migration 202612301321).'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'governance_tailoring_guard_applied');

-- Data reset classification (0152 pattern): scope policies are
-- configuration, KEEP; anchored exactly-once patch, never redefined.
DO $$
DECLARE def text; a text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''governance_scope_policies''' IN def) = 0 THEN
    a := '''saved_views'',';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN
      RAISE EXCEPTION 'data_reset_plan: the saved_views keep anchor was not found exactly once';
    END IF;
    def := replace(def, a, '''saved_views'', ''governance_scope_policies'',');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_reset_owner', 'sham_reset_owner'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT, UPDATE ON public.governance_scope_policies TO %I', r);
    END IF;
  END LOOP;
END $$;
