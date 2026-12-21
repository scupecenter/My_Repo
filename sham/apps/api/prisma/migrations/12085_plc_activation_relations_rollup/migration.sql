-- 12085_plc_activation_relations_rollup (contract 0.15.12085, carrier #3916):
-- items 1-3 of the joint Muse+Instinct final proposal.
--
-- 1. One activation contract. A project is created as a draft, always,
--    server-side: status 'active' at creation or through the general edit
--    is refused by a trigger on projects itself, so no door can bypass it.
--    is_active is derived from the activation decision alone
--    (is_active = status = 'active', written by the same trigger), and the
--    switcher/picker (project_directory_json, set_default_project,
--    admin_save_multi_project), the PMO board (portfolio_rollup), the
--    project list/detail JSON and the PMO metrics/reports all read that
--    one contract. Global search carries no project group, so an
--    approved-but-inactive project cannot surface there either. The only
--    door that may move a project to 'active' is the initiation activation
--    decision (plc22_initiation_activate), which sets the transaction-local
--    app.project_activation flag the trigger requires. Existing data is
--    corrected once below: the seeded operational 'program' project (2640,
--    created before status existed, is_active true by the 9643 default) is
--    recorded active, an approved-inactive package's project is put back
--    to draft, and every is_active is re-derived from status.
--
-- 2. Relations + gate event + automation, on the existing registries only.
--    A PLC stage / WBS package / milestone record (plc22_records kinds
--    'stage' / 'wbs_package' / 'milestone') links to its project through
--    the one relations registry (entity_kinds + link_types + record_links,
--    0921/0922): plc_project_relation_link refuses a record of another
--    project and a caller who may not view the project, pins the evidence
--    (record) version in the link, and a changed evidence version returns
--    re_review_required instead of silently keeping the old pin. A gate
--    decision is saved by the existing pmo_stage_gate_decide door and its
--    event is emitted to the one automation intake
--    (automation_emit_event, #3471) in the same transaction, through the
--    transactional outbox when it is on; plc_gate_decision_record wraps
--    that door and re-emits the canonical occurrence
--    'gate-decision:<id>' so a redelivery is a duplicate that fires
--    nothing twice, and a failing consumer is caught in a subtransaction
--    so it can never duplicate, hide or reverse the saved decision.
--    No second engine, queue or dedupe store.
--
-- 3. PMO board/detail reconciliation contract. portfolio_rollup now
--    carries ref_date (explicit, never a hidden NULL), the metric
--    definition_version in force and excluded_projects with the reason
--    each visible project is not a board row (not_activated:<status> or
--    no_sites_in_scope). pmo_metrics_compute counts activated projects
--    only and returns the same ref_date / definition_version / excluded
--    reasons, so for the same user, membership, date and definition
--    version the board number and the detail number are the same number,
--    or the difference is declared in the answer itself. No parallel
--    storage; correctness before speed.
--
-- Mirror: db/sql/12085_plc_activation_relations_rollup.sql (byte-identical).

-- Lexical migration order (LC_ALL=C sort in CI and the installer) applies
-- this 12xxx migration before the 7xxx/9xxx carriers that create projects
-- (9643), project_members (7226) and pmo_metric_definitions (9645), so
-- function bodies that read those tables are created without body
-- validation; the full test suite exercises every body after all
-- migrations are applied. The projects correction/default/trigger are
-- guarded below and late-bound in 9796_pmo_path_late_binding.
SET check_function_bodies = off;

-- ---------------------------------------------------------------- 1. contract
CREATE OR REPLACE FUNCTION public.project_is_activated(p_status text, p_is_active boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(p_status, '') = 'active' AND coalesce(p_is_active, false) $$;

CREATE OR REPLACE FUNCTION public.pmo_metric_definition_version() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT max(row_version) FROM public.pmo_metric_definitions), 1) $$;

-- One-time data correction (idempotent): the seeded operational project is
-- active by its seed decision; an approved-inactive package never activated
-- its project; is_active is then re-derived for every row. Lexical
-- migration order applies this 12xxx migration before 9643 creates
-- projects, so on a fresh database the correction, the is_active default
-- and the guard trigger below are installed by 9796_pmo_path_late_binding
-- instead; where projects already exists they apply here directly.
DO $$ BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN
    UPDATE public.projects SET status = 'active'
     WHERE code = 'program' AND status = 'draft' AND is_active;
    IF to_regclass('public.plc22_initiation_packages') IS NOT NULL THEN
      UPDATE public.projects p SET status = 'draft'
        FROM public.plc22_initiation_packages pk
       WHERE pk.project_id = p.id AND pk.status = 'approved_inactive'
         AND p.status = 'active';
    END IF;
    ALTER TABLE public.projects ALTER COLUMN is_active SET DEFAULT false;
    UPDATE public.projects SET is_active = (status = 'active')
     WHERE is_active IS DISTINCT FROM (status = 'active');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.project_activation_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- grant-gate: trigger guard on projects; it only derives is_active and
  -- refuses a direct move to 'active' outside the activation decision.
  IF coalesce(current_setting('app.project_activation', true), '') <> '1'
     AND NOT public.app_is_seeding() THEN
    IF TG_OP = 'INSERT' AND NEW.status = 'active' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/status', 'invalid',
          'A project is created as a draft; activation is a separate decision.'))));
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.status = 'active' AND OLD.status <> 'active' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/status', 'invalid',
          'The general edit cannot activate a project; activation is a separate decision.'))));
    END IF;
  END IF;
  NEW.is_active := (NEW.status = 'active');
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS projects_activation_guard ON public.projects';
    EXECUTE 'CREATE TRIGGER projects_activation_guard
      BEFORE INSERT OR UPDATE OF status, is_active ON public.projects
      FOR EACH ROW EXECUTE FUNCTION public.project_activation_guard()';
  END IF;
END $$;

-- The one activation door, re-issued with the flag the trigger requires.
-- Body otherwise identical to 12083.
CREATE OR REPLACE FUNCTION public.plc22_initiation_activate(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc22_initiation_actor('approve'); p public.plc22_initiation_packages;
  allowed boolean;
BEGIN
  IF public.app_actor() IS NULL OR public.app_actor() <> actor THEN
    RAISE EXCEPTION 'initiation: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO p FROM public.plc22_initiation_packages WHERE id = p_id FOR UPDATE;
  IF p IS NULL OR NOT public.plc22_initiation_visible(p.id, actor) THEN
    RAISE EXCEPTION 'initiation: package outside your scope' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p.status <> 'approved_inactive' OR p.project_id IS NULL THEN
    RAISE EXCEPTION 'initiation: approval does not activate; approved-inactive package required' USING ERRCODE = 'raise_exception'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.plc22_initiation_assignments a
      WHERE a.package_id = p.id AND a.user_id = actor AND a.status = 'active'
        AND a.role_code IN ('executive_sponsor','pmo')) INTO allowed;
  IF NOT allowed THEN
    RAISE EXCEPTION 'initiation: Sponsor or PMO activates after approval; Admin has no activation bypass' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- The activation decision alone may move the project to active (12085).
  PERFORM set_config('app.project_activation', '1', true);
  UPDATE public.projects SET status = 'active', is_active = true, updated_at = now() WHERE id = p.project_id;
  PERFORM set_config('app.project_activation', '', true);
  UPDATE public.plc22_steering_committees SET status = 'active', updated_at = now()
   WHERE package_id = p.id AND status = 'formed';
  UPDATE public.plc22_initiation_packages
     SET status = 'active', activated_by = actor, activated_at = now(),
         version = version + 1, updated_at = now()
   WHERE id = p.id RETURNING * INTO p;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc22_initiation_activate', 'project_initiation_package', p.id::text, actor,
          public.plc22_initiation_json(p.id), p_reason, 'deliverables', 'api');
  RETURN public.plc22_initiation_json(p.id);
END $$;

-- Switcher / picker / default: the same contract (7226 doors re-issued).
CREATE OR REPLACE FUNCTION public.project_directory_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); admin boolean := public.app_actor_is_system_admin(); cfg jsonb := public.multi_project_json();
BEGIN
  RETURN jsonb_build_object(
    'settings', cfg - 'updated_by',
    'current_project_code', coalesce(
      (SELECT p.code FROM public.project_members m JOIN public.projects p ON p.id = m.project_id
       WHERE m.user_id = actor AND m.is_default
         AND public.project_is_activated(p.status, p.is_active) LIMIT 1),
      cfg ->> 'default_project_code'),
    'projects', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar,
        'status', p.status, 'is_active', p.is_active,
        'is_member', m.user_id IS NOT NULL, 'is_default', coalesce(m.is_default, false),
        'site_count', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id))
        ORDER BY coalesce(m.is_default, false) DESC, p.code)
      FROM public.projects p
      LEFT JOIN public.project_members m ON m.project_id = p.id AND m.user_id = actor
      WHERE public.project_is_activated(p.status, p.is_active)
        AND (admin OR m.user_id IS NOT NULL)), '[]'::jsonb));
END
$$;

CREATE OR REPLACE FUNCTION public.set_default_project(p_code text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); pid uuid; before text;
BEGIN
  SELECT p.id INTO pid FROM public.projects p
  JOIN public.project_members m ON m.project_id = p.id AND m.user_id = actor
  WHERE p.code = p_code AND public.project_is_activated(p.status, p.is_active);
  IF pid IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'required', 'A project you belong to is required.')));
  END IF;
  SELECT p.code INTO before FROM public.project_members m JOIN public.projects p ON p.id = m.project_id
  WHERE m.user_id = actor AND m.is_default LIMIT 1;
  UPDATE public.project_members SET is_default = (project_id = pid) WHERE user_id = actor;
  PERFORM public.log_audit_write('project_default_update', 'user', actor::text,
    jsonb_build_object('code', before), jsonb_build_object('code', p_code), 'Project switcher default');
  RETURN public.project_directory_json();
END
$$;

-- Project list and detail carry the same activation fields (9643 doors
-- re-issued with is_active / activation_state added, nothing else changed).
CREATE OR REPLACE FUNCTION public.pmo_project_json(p_project uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF NOT public.pmo_can_view_project(p_user, p_project) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object(
      'id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar, 'status', p.status,
      'is_active', p.is_active,
      'activation_state', CASE WHEN public.project_is_activated(p.status, p.is_active)
                               THEN 'activated' ELSE 'not_activated' END,
      'row_version', p.row_version, 'created_at', p.created_at, 'updated_at', p.updated_at,
      'portfolio_id', pp.portfolio_id,
      'portfolio_code', pf.code,
      'sites', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'site_id', s.id, 'site_code', s.site_code, 'name', s.name, 'region_id', s.region_id,
          'overall_status', s.overall_status, 'current_milestone', s.current_milestone) ORDER BY s.site_code), '[]'::jsonb)
        FROM public.sites s WHERE s.project_id = p.id),
      'site_count', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id))
    INTO r
    FROM public.projects p
    LEFT JOIN public.pmo_portfolio_projects pp ON pp.project_id = p.id
    LEFT JOIN public.pmo_portfolios pf ON pf.id = pp.portfolio_id
    WHERE p.id = p_project;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_projects_json(p_user uuid, p_portfolio uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('projects', coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar, 'status', p.status,
      'is_active', p.is_active,
      'activation_state', CASE WHEN public.project_is_activated(p.status, p.is_active)
                               THEN 'activated' ELSE 'not_activated' END,
      'row_version', p.row_version,
      'portfolio_id', pp.portfolio_id, 'portfolio_code', pf.code,
      'site_count', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id),
      'sites_completed', (SELECT count(*)::int FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'completed')
    ) ORDER BY p.code), '[]'::jsonb),
    'total', (SELECT count(*)::int FROM public.projects p
      LEFT JOIN public.pmo_portfolio_projects pp ON pp.project_id = p.id
      WHERE p.id = ANY (public.pmo_member_project_ids(p_user)) AND (p_portfolio IS NULL OR pp.portfolio_id = p_portfolio)))
  FROM public.projects p
  LEFT JOIN public.pmo_portfolio_projects pp ON pp.project_id = p.id
  LEFT JOIN public.pmo_portfolios pf ON pf.id = pp.portfolio_id
  WHERE p.id = ANY (public.pmo_member_project_ids(p_user)) AND (p_portfolio IS NULL OR pp.portfolio_id = p_portfolio) $$;

-- ------------------------------------------------- 2. relations + gate event
-- The PLC kinds join the one entity catalogue (0921); their records are the
-- existing plc22_records, scoped by project_code. Labels/state resolve
-- through entity_ref like every other kind.
INSERT INTO public.entity_kinds (kind, name_en, name_ar, source_table, id_column, where_extra,
  label_expr, state_expr, site_expr, region_expr, module_key, href_template, has_related, sort_order) VALUES
  ('project', 'Project', 'مشروع', 'projects', 'id', NULL,
   't.code || '' '' || t.name_en', 't.status', 'NULL::text', 'NULL::int',
   'deliverables', '/pmo/plc-creation', true, 85),
  ('plc_stage', 'PLC stage', 'مرحلة دورة الحياة', 'plc22_records', 'id',
   't.kind = ''stage'' AND t.deleted_at IS NULL',
   'coalesce(nullif(t.title, ''''), t.id::text)', 't.status', 'NULL::text', 't.region_id',
   'deliverables', '/pmo/plc-creation', true, 86),
  ('plc_wbs_package', 'WBS package', 'حزمة هيكل العمل', 'plc22_records', 'id',
   't.kind = ''wbs_package'' AND t.deleted_at IS NULL',
   'coalesce(nullif(t.title, ''''), t.id::text)', 't.status', 'NULL::text', 't.region_id',
   'deliverables', '/pmo/plc-creation', true, 87),
  ('plc_milestone', 'Milestone', 'معلم', 'plc22_records', 'id',
   't.kind = ''milestone'' AND t.deleted_at IS NULL',
   'coalesce(nullif(t.title, ''''), t.id::text)', 't.status', 'NULL::text', 't.region_id',
   'deliverables', '/pmo/plc-creation', true, 88)
ON CONFLICT (kind) DO NOTHING;

INSERT INTO public.link_types (code, name_en, name_ar, from_kind, to_kind, source, sort_order) VALUES
  ('plc_stage_project', 'PLC stage of project', 'مرحلة مشروع', 'plc_stage', 'project', 'feature_table', 120),
  ('plc_wbs_project', 'WBS package of project', 'حزمة عمل مشروع', 'plc_wbs_package', 'project', 'feature_table', 121),
  ('plc_milestone_project', 'Milestone of project', 'معلم مشروع', 'plc_milestone', 'project', 'feature_table', 122)
ON CONFLICT (code) DO NOTHING;

-- Link one stage / WBS package / milestone record to its project through
-- the relations registry. Cross-project and unauthorised links are refused
-- server-side; the evidence (record) version is pinned in source_ref and a
-- changed version re-opens review instead of keeping a stale pin.
CREATE OR REPLACE FUNCTION public.plc_project_relation_link(
  p_project uuid, p_kind text, p_record uuid,
  p_evidence_version integer DEFAULT NULL, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor();
  proj public.projects; rec public.plc22_records;
  entity_kind text; link_code text; pinned integer; old_ref text;
  re_review boolean := false; inserted boolean;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'plc relation: signed-in actor required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  entity_kind := CASE p_kind WHEN 'stage' THEN 'plc_stage'
                             WHEN 'wbs_package' THEN 'plc_wbs_package'
                             WHEN 'milestone' THEN 'plc_milestone' END;
  IF entity_kind IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/kind', 'invalid', 'stage, wbs_package or milestone.'))));
  END IF;
  link_code := 'plc_' || CASE p_kind WHEN 'stage' THEN 'stage'
                                     WHEN 'wbs_package' THEN 'wbs'
                                     ELSE 'milestone' END || '_project';
  SELECT * INTO proj FROM public.projects WHERE id = p_project;
  IF proj IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT (public.app_actor_is_system_admin()
          OR public.pmo_can_view_project(actor, p_project)
          OR EXISTS (SELECT 1 FROM public.project_members m
                      WHERE m.project_id = p_project AND m.user_id = actor)) THEN
    RAISE EXCEPTION 'plc relation: project outside your scope' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (public.app_actor_is_system_admin()
          OR public.app_has_permission(actor, 'deliverables', 'edit'::"PermissionAction")) THEN
    RAISE EXCEPTION 'plc relation: edit on deliverables required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO rec FROM public.plc22_records
   WHERE id = p_record AND kind = p_kind AND deleted_at IS NULL;
  IF rec IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF rec.project_code IS DISTINCT FROM proj.code THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/record_id', 'cross_project',
        'The record belongs to another project; a cross-project relation is refused.'))));
  END IF;
  pinned := rec.version;
  IF p_evidence_version IS NOT NULL AND p_evidence_version <> pinned THEN
    re_review := true;
  END IF;
  SELECT source_ref INTO old_ref FROM public.record_links
   WHERE link_type = link_code AND from_kind = entity_kind AND from_id = p_record
     AND to_kind = 'project' AND to_id = p_project
   ORDER BY created_at DESC LIMIT 1;
  IF old_ref IS NOT NULL AND old_ref <> 'plc22:' || p_kind || ':v' || pinned::text THEN
    re_review := true;
    DELETE FROM public.record_links
     WHERE link_type = link_code AND from_kind = entity_kind AND from_id = p_record
       AND to_kind = 'project' AND to_id = p_project;
  END IF;
  INSERT INTO public.record_links (link_type, from_kind, from_id, to_kind, to_id, source_ref)
  VALUES (link_code, entity_kind, p_record, 'project', p_project,
          'plc22:' || p_kind || ':v' || pinned::text)
  ON CONFLICT (link_type, from_kind, from_id, to_kind, to_id, source_ref) DO NOTHING;
  inserted := FOUND;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after, reason, module_key, via)
  VALUES ('plc_project_relation_link', 'project', p_project::text, actor,
          jsonb_build_object('kind', p_kind, 'record_id', p_record,
            'pinned_version', pinned, 're_review_required', re_review),
          coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'PLC relation link'),
          'deliverables', 'api');
  RETURN jsonb_build_object(
    'linked', true, 'inserted', inserted, 'link_type', link_code,
    'project_id', p_project, 'project_code', proj.code,
    'kind', p_kind, 'record_id', p_record,
    'pinned_version', pinned,
    're_review_required', re_review,
    'status', CASE WHEN re_review THEN 'linked_re_review_required' ELSE 'linked' END);
END $$;

-- Save a gate decision on the existing door and emit its event to the one
-- automation intake in the same transaction (transactional outbox when on).
-- The canonical occurrence is re-emitted here so the emit is proven on this
-- path even if a future decide door stops emitting; the intake dedupes by
-- occurrence_key, so this second emit and any later redelivery fire
-- nothing twice. A consumer failure is caught in a subtransaction: the
-- saved decision stands, visible and unreversed.
CREATE OR REPLACE FUNCTION public.plc_gate_decision_record(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor();
  saved jsonb; decision_id text; emit jsonb; emit_error text;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'plc gate: signed-in actor required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  saved := public.pmo_stage_gate_decide(p_body);
  decision_id := saved #>> '{decision,id}';
  IF decision_id IS NULL THEN
    RETURN saved || jsonb_build_object('automation', jsonb_build_object('status', 'no_decision_id'));
  END IF;
  BEGIN
    IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
      EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
        USING 'pmo', 'gate_decided',
          jsonb_build_object('occurrence_key', 'gate-decision:' || decision_id,
            'decision_id', decision_id,
            'gate_key', p_body ->> 'gate_key',
            'decision', p_body ->> 'decision',
            'subject_kind', p_body ->> 'subject_kind',
            'subject_id', p_body ->> 'subject_id',
            'project_id', CASE WHEN p_body ->> 'subject_kind' = 'project'
                               THEN p_body ->> 'subject_id' END),
          'gate-decision:' || decision_id
        INTO emit;
    ELSE
      emit := jsonb_build_object('status', 'skipped', 'reason', 'automation_not_installed');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    emit_error := left(SQLERRM, 500);
    emit := jsonb_build_object('status', 'consumer_failed', 'error', emit_error,
      'decision_preserved', true);
  END;
  RETURN saved || jsonb_build_object('automation', emit,
    'occurrence_key', 'gate-decision:' || decision_id);
END $$;

-- Redeliver one saved gate decision's event: same canonical occurrence, so
-- the intake answers duplicate/off and no task or notification repeats.
CREATE OR REPLACE FUNCTION public.plc_gate_event_redeliver(p_decision uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor(); d public.pmo_stage_gate_decisions; emit jsonb;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'plc gate: signed-in actor required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO d FROM public.pmo_stage_gate_decisions WHERE id = p_decision;
  IF d IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  BEGIN
    IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
      EXECUTE 'SELECT public.automation_emit_event($1, $2, $3, $4)'
        USING 'pmo', 'gate_decided',
          jsonb_build_object('occurrence_key', 'gate-decision:' || d.id::text,
            'decision_id', d.id::text, 'gate_key', d.gate_key,
            'decision', d.decision, 'subject_kind', d.subject_kind,
            'subject_id', d.subject_id::text,
            'project_id', CASE WHEN d.subject_kind = 'project' THEN d.subject_id::text END),
          'gate-decision:' || d.id::text
        INTO emit;
    ELSE
      emit := jsonb_build_object('status', 'skipped', 'reason', 'automation_not_installed');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    emit := jsonb_build_object('status', 'consumer_failed',
      'error', left(SQLERRM, 500), 'decision_preserved', true);
  END;
  RETURN jsonb_build_object('decision_id', d.id,
    'occurrence_key', 'gate-decision:' || d.id::text, 'automation', emit);
END $$;

-- ------------------------------------------- 3. board / detail reconciliation
-- Visible projects that are not board rows, with the reason declared.
CREATE OR REPLACE FUNCTION public.pmo_rollup_excluded_projects() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'code', p.code, 'status', p.status, 'is_active', p.is_active,
      'reason', CASE WHEN NOT public.project_is_activated(p.status, p.is_active)
                     THEN 'not_activated:' || p.status
                     ELSE 'no_sites_in_scope' END)
    ORDER BY p.code), '[]'::jsonb)
  FROM public.projects p
  WHERE (p.id = ANY (public.pmo_member_project_ids(public.app_actor()))
         OR EXISTS (SELECT 1 FROM public.project_members pm
                     WHERE pm.project_id = p.id AND pm.user_id = public.app_actor()))
    AND (NOT public.project_is_activated(p.status, p.is_active)
         OR NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id)) $$;
CREATE OR REPLACE FUNCTION portfolio_rollup(p_ref date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ref date := coalesce(p_ref, current_date); ws uuid; out_ jsonb;
BEGIN
  ws := public.weight_set_in_force('project_status', ref);
  PERFORM public.dash_build_items(ref, ws, false);
  WITH s0 AS (
    SELECT ds.id AS site_id, s.site_code, s.region_id, s.project_id
    FROM _dsite ds JOIN public.sites s ON s.id = ds.id
    WHERE NOT ds.cancelled
      -- a project's figures reach only its members and System Admins (project_members, as the projects read policy); sites of no project stay in
      AND (s.project_id IS NULL OR public.app_actor_is_system_admin()
           OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = s.project_id AND m.user_id = public.app_actor()))
      -- Activation contract (12085): a project that was never activated
      -- (draft / approved-inactive / on hold / terminated / complete) never
      -- appears as an active board row; it is named in excluded_projects.
      AND (s.project_id IS NULL OR EXISTS (SELECT 1 FROM public.projects px
             WHERE px.id = s.project_id AND px.status = 'active' AND px.is_active))
  ),
  ic AS (
    SELECT coalesce(s0.project_id::text, '') AS proj, s0.region_id, s0.site_code, c.act, c.item,
           sum(c.done) AS done, sum(c.applic) AS applic, sum(c.planned) AS planned, sum(c.plan_known) AS plan_known
    FROM _dic c JOIN s0 ON s0.site_id = c.site_id
    GROUP BY 1, 2, 3, 4, 5
  ),
  it AS (
    SELECT ic.proj, ic.region_id, ic.site_code, ic.act, w.iw, w.aw,
           least(1, ic.done::numeric / ic.applic) AS pct,
           CASE WHEN ic.plan_known = ic.applic THEN least(1, ic.planned::numeric / ic.applic) END AS ppct
    FROM ic JOIN _dwi w ON w.item = ic.item
    WHERE ic.applic > 0 AND w.iw > 0 AND NOT w.central
  ),
  act AS (
    SELECT proj, region_id, site_code, act, max(aw) AS aw, sum(iw) AS sw,
           sum(iw * pct) / sum(iw) AS apct,
           CASE WHEN count(*) FILTER (WHERE ppct IS NULL) = 0 THEN sum(iw * ppct) / sum(iw) END AS pplan
    FROM it GROUP BY 1, 2, 3, 4
  ),
  cp AS (SELECT coalesce(project_id::text, '') AS proj, count(*) AS sites FROM s0 GROUP BY 1),
  cr AS (SELECT coalesce(project_id::text, '') AS proj, region_id, count(*) AS sites FROM s0 GROUP BY 1, 2),
  ap AS (
    SELECT proj, sum(aw * apct) / sum(aw) AS actual,
           CASE WHEN count(*) FILTER (WHERE pplan IS NULL) = 0 THEN sum(aw * pplan) / sum(aw) END AS planned
    FROM act GROUP BY proj
  ),
  ar AS (
    SELECT proj, region_id, sum(aw * apct) / sum(aw) AS actual,
           CASE WHEN count(*) FILTER (WHERE pplan IS NULL) = 0 THEN sum(aw * pplan) / sum(aw) END AS planned
    FROM act GROUP BY proj, region_id
  ),
  tp AS (SELECT cp.proj, cp.sites, ap.actual, ap.planned FROM cp LEFT JOIN ap ON ap.proj = cp.proj),
  tr AS (SELECT cr.proj, cr.region_id, cr.sites, ar.actual, ar.planned FROM cr LEFT JOIN ar ON ar.proj = cr.proj AND ar.region_id = cr.region_id),
  ts AS (
    SELECT proj, site_code, sum(aw * apct) / sum(aw) AS actual
    FROM act GROUP BY proj, site_code
  ),
  bw AS (
    SELECT DISTINCT ON (proj, kind) proj, kind, site_code, actual
    FROM (SELECT proj, site_code, actual, 'best' AS kind FROM ts
          UNION ALL SELECT proj, site_code, actual, 'worst' AS kind FROM ts) x
    ORDER BY proj, kind, CASE WHEN kind = 'best' THEN -actual ELSE actual END, site_code
  )
  SELECT jsonb_build_object('ref_date', ref, 'weight_set_id', ws,
    'definition_version', public.pmo_metric_definition_version(),
    'excluded_projects', public.pmo_rollup_excluded_projects(),
    'projects', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'project', CASE WHEN tp.proj = '' THEN NULL ELSE jsonb_build_object('id', p.id, 'code', p.code, 'name_en', p.name_en, 'name_ar', p.name_ar) END,
      'sites', tp.sites,
      'progress_pct', round(tp.actual * 100, 3),
      'planned_pct', round(tp.planned * 100, 3),
      'spi', CASE WHEN tp.planned > 0 THEN round(tp.actual / tp.planned, 3) END,
      'regions', coalesce((SELECT jsonb_agg(jsonb_build_object(
                 'region_id', r.id, 'code', r.code, 'name_en', r.name_en, 'name_ar', r.name_ar,
                 'sites', tr.sites,
                 'progress_pct', round(tr.actual * 100, 3),
                 'planned_pct', round(tr.planned * 100, 3),
                 'spi', CASE WHEN tr.planned > 0 THEN round(tr.actual / tr.planned, 3) END
               ) ORDER BY r.id) FROM tr JOIN public.regions r ON r.id = tr.region_id WHERE tr.proj = tp.proj), '[]'::jsonb),
      'best_site', (SELECT jsonb_build_object('site_code', b.site_code, 'progress_pct', round(b.actual * 100, 3)) FROM bw b WHERE b.proj = tp.proj AND b.kind = 'best'),
      'worst_site', (SELECT jsonb_build_object('site_code', w2.site_code, 'progress_pct', round(w2.actual * 100, 3)) FROM bw w2 WHERE w2.proj = tp.proj AND w2.kind = 'worst')
    ) ORDER BY p.code NULLS LAST) FROM tp LEFT JOIN public.projects p ON p.id::text = tp.proj
  ), '[]'::jsonb)) INTO out_;
  RETURN out_;
END
$$;

-- PMO metrics/reports read the same activation contract (9645 door
-- re-issued): only activated projects are counted, and the answer carries
-- ref_date, definition_version and the excluded projects with reasons, so
-- board and detail reconcile for the same user/membership/date/version.
CREATE OR REPLACE FUNCTION public.pmo_metrics_compute(p_scope_key text, p_ref_date date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
DECLARE ref date := coalesce(p_ref_date, public.cal_today());
DECLARE scope_portfolio uuid;
DECLARE visible uuid[];
DECLARE excluded jsonb;
DECLARE h text;
DECLARE vals jsonb := '{}'::jsonb;
DECLARE k text; v numeric;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_scope_key IS NULL OR (p_scope_key <> 'all' AND p_scope_key !~ '^portfolio:[0-9a-fA-F-]{36}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/scope_key', 'invalid', '''all'' or ''portfolio:<uuid>''.'))));
  END IF;
  IF p_scope_key <> 'all' THEN
    scope_portfolio := (split_part(p_scope_key, ':', 2))::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = scope_portfolio) THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT public.app_user_is_system_admin(actor)
       AND NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id = scope_portfolio AND m.user_id = actor) THEN
      PERFORM public.wf_err('not_found');
    END IF;
    visible := (SELECT array_agg(pp.project_id) FROM public.pmo_portfolio_projects pp WHERE pp.portfolio_id = scope_portfolio);
  ELSE
    visible := public.pmo_member_project_ids(actor)
      || coalesce((SELECT array_agg(pm.project_id) FROM public.project_members pm
                    WHERE pm.user_id = actor), '{}'::uuid[]);
  END IF;
  visible := coalesce(visible, '{}'::uuid[]);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'code', p.code, 'status', p.status,
      'reason', 'not_activated:' || p.status) ORDER BY p.code), '[]'::jsonb)
    INTO excluded
    FROM public.projects p
   WHERE p.id = ANY (visible)
     AND NOT public.project_is_activated(p.status, p.is_active);
  visible := (SELECT coalesce(array_agg(p.id), '{}'::uuid[]) FROM public.projects p
               WHERE p.id = ANY (visible)
                 AND public.project_is_activated(p.status, p.is_active));
  h := md5(coalesce(array_to_string(visible, ','), '') || '|' || ref::text
           || '|' || public.pmo_metric_definition_version()::text);
  FOR k, v IN
    SELECT 'project_count', (SELECT count(*)::numeric FROM public.projects p WHERE p.id = ANY (visible))
    UNION ALL SELECT 'site_count', (SELECT count(*)::numeric FROM public.sites s WHERE s.project_id = ANY (visible))
    UNION ALL SELECT 'progress_weighted', (SELECT CASE WHEN count(*) = 0 THEN 0 ELSE round(100.0 * count(*) FILTER (WHERE overall_status = 'completed') / count(*), 2) END FROM public.sites s WHERE s.project_id = ANY (visible))
    UNION ALL SELECT 'on_track_count', (SELECT count(*)::numeric FROM public.projects p WHERE p.id = ANY (visible) AND p.status = 'active' AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'on_hold'))
    UNION ALL SELECT 'at_risk_count', (SELECT count(*)::numeric FROM public.projects p WHERE p.id = ANY (visible) AND p.status = 'active' AND EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'on_hold'))
    UNION ALL SELECT 'not_started_count', (SELECT count(*)::numeric FROM public.projects p WHERE p.id = ANY (visible) AND p.status = 'active' AND EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id) AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id AND s.overall_status <> 'not_started'))
    UNION ALL SELECT 'sites_per_project_avg', (SELECT CASE WHEN count(DISTINCT s.project_id) = 0 THEN 0 ELSE round(count(*)::numeric / count(DISTINCT s.project_id), 2) END FROM public.sites s WHERE s.project_id = ANY (visible))
    UNION ALL SELECT 'regions_covered', (SELECT count(DISTINCT region_id)::numeric FROM public.sites s WHERE s.project_id = ANY (visible))
  LOOP
    INSERT INTO public.pmo_metric_values (scope_key, metric_key, ref_date, value, inputs_hash, computed_by, portfolio_id, contributor, definition_version)
    VALUES (p_scope_key, k, ref, v, h, actor, scope_portfolio, 'pmo_metrics_compute',
            (SELECT d.row_version FROM public.pmo_metric_definitions d WHERE d.key = k))
    ON CONFLICT (scope_key, metric_key, ref_date) DO UPDATE SET value = EXCLUDED.value, inputs_hash = EXCLUDED.inputs_hash, computed_at = now(), computed_by = EXCLUDED.computed_by, portfolio_id = EXCLUDED.portfolio_id, contributor = EXCLUDED.contributor, definition_version = EXCLUDED.definition_version, status = 'available', unavailable_reason = NULL;
    vals := vals || jsonb_build_object(k, v);
  END LOOP;
  RETURN jsonb_build_object('scope_key', p_scope_key, 'ref_date', ref, 'computed_at', now(),
    'inputs_hash', h, 'metrics', vals,
    'definition_version', public.pmo_metric_definition_version(),
    'excluded_projects', excluded);
END $$;

-- Owners and grants: definer doors, app role executes only.
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'project_is_activated(text,boolean)',
    'pmo_metric_definition_version()',
    'project_activation_guard()',
    'plc_project_relation_link(uuid,text,uuid,integer,text)',
    'plc_gate_decision_record(jsonb)',
    'plc_gate_event_redeliver(uuid)',
    'pmo_rollup_excluded_projects()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

SET check_function_bodies = on;

-- Settings registry declaration for pmo.governance (11720 seeds the key;
-- the registry table is created by a later-numbered migration, so the
-- declaration lives here, guarded, and completeness stays empty).
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('pmo.governance', 'pmo', 'object', '{"enabled":false,"discount_rate_pct":10,"cost_of_delay_per_week_pct":1,"readiness_require_all":true,"workforce":{"horizon_periods":6,"target_utilisation_pct":85,"overload_pct":100,"contractor_share_cap_pct":40,"succession_cover_min":1},"reprioritization":{"require_human_approval":true,"min_score_delta":5},"business_case":{"leakage_warn_pct":20,"pir_due_days":180}}'::jsonb, 'admin_save_pmo_governance_settings', '/settings/data/pmo-path', 'PMO governance and value wiring (migration 11720): business-case appraisal, readiness gate, workforce gaps, goals alignment and reprioritization. Off by default.', 'settings registry PMO governance key (12085): key seeded by 11720, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","discount_rate_pct","cost_of_delay_per_week_pct","readiness_require_all","workforce","reprioritization","business_case"]}'::jsonb, '{"control":"json","section":"data/pmo-path","label_en":"PMO governance settings","label_ar":"إعدادات حوكمة مكتب إدارة المشاريع","order":103}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/data/pmo-path","en":"PMO governance settings","ar":"إعدادات حوكمة مكتب إدارة المشاريع"}]'::jsonb)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;
