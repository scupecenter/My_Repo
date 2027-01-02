-- 99950_project_board_steering: optional Project Board over the one
-- steering_committees table (12340). No parallel module, table or route:
-- a board is a steering committee with scope_kind='project', a project_id
-- and a parent_committee_id pointing at its steering committee. scope_kind
-- already carries global/portfolio/project/party (12340); this migration
-- adds project_id + parent_committee_id, indexes, scope consistency and
-- cycle prevention, widens steering_committee_members.role with the three
-- PRINCE2 project-board seats (executive, senior_user, senior_supplier)
-- beside the seven original roles, declares the governance.project_board_*
-- settings keys (off by default, one settings-engine door, where-used,
-- audit, step-up, rollback by delete-to-default), links boards into the
-- one relations registry (entity_kinds/link_types/record_links) so
-- EntityRelatedService and Impact read them, and emits the six board
-- events through the one automation_emit_event Outbox intake with an echo
-- guard. Sorts after 12340/921/922/4297/9639 and before the 9997 RLS
-- sweep and the 9998 definer patch, so both stay final. Additive, SAFE
-- TO REPEAT.
-- Mirror: db/sql/99950_project_board_steering.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.steering_committees ADD COLUMN IF NOT EXISTS project_id uuid;
ALTER TABLE public.steering_committees ADD COLUMN IF NOT EXISTS parent_committee_id uuid
  REFERENCES public.steering_committees (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS steering_committees_project ON public.steering_committees (project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS steering_committees_parent ON public.steering_committees (parent_committee_id) WHERE parent_committee_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS steering_committees_scope ON public.steering_committees (scope_kind, enabled);

-- The three standard project-board seats join the seven original roles.
DO $$ DECLARE c text; BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.steering_committee_members'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%role%chair%';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE public.steering_committee_members DROP CONSTRAINT %I', c); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'steering_member_role_check') THEN
    ALTER TABLE public.steering_committee_members ADD CONSTRAINT steering_member_role_check
      CHECK (role IN ('chair','vice_chair','member','sponsor','pmo_secretary','presenter','observer',
                      'executive','senior_user','senior_supplier'));
  END IF;
END $$;

-- Settings: three governance keys, off by default. Written only through
-- admin_save_setting (reason + audit + step-up declared in the registry);
-- rollback is admin_delete_setting back to the declared default.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('governance.project_board_enabled', 'false'::jsonb,
   'Optional Project Board over steering_committees (99950): off by default; while off no board surface, badge or escalation is shown and nothing changes.', now()),
  ('governance.project_board_default_escalation_policy', '"parent_steering"'::jsonb,
   'Project Board default escalation policy (99950): parent_steering | pmo_then_parent | manual.', now()),
  ('governance.project_board_required_for_high_value', 'false'::jsonb,
   'Project Board required for high-value decisions (99950): when on, a submission over the authority-matrix tolerance needs an enabled project board before it can be decided.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('governance.project_board_enabled', 'pmo', 'bool', 'false'::jsonb, 'admin_save_setting', '/steering-committee',
   'Optional Project Board (migration 99950) over the one steering_committees table: scope_kind project boards under a parent steering committee. Off by default; hiding is presentation only, history is kept.',
   'settings registry project board key (99950)', now(), ARRAY['global'], '{}'::jsonb,
   '{"control":"switch","section":"pmo/governance","label_en":"Project Board","label_ar":"مجلس المشروع","order":104}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/steering-committee","en":"Steering committee screen","ar":"شاشة اللجنة العليا"},{"surface":"api","route":"steering-committee","en":"Project board screen and escalation","ar":"شاشة مجلس المشروع والتصعيد"}]'::jsonb),
  ('governance.project_board_default_escalation_policy', 'pmo', 'text', '"parent_steering"'::jsonb, 'admin_save_setting', '/steering-committee',
   'Project Board default escalation policy (migration 99950): parent_steering, pmo_then_parent or manual; the authority matrix tolerance decides when escalation is required.',
   'settings registry project board key (99950)', now(), ARRAY['global'],
   '{"enum":["parent_steering","pmo_then_parent","manual"]}'::jsonb,
   '{"control":"select","section":"pmo/governance","label_en":"Project Board escalation policy","label_ar":"سياسة تصعيد مجلس المشروع","order":105}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"api","route":"steering-committee","en":"Board escalation routing","ar":"توجيه تصعيد المجلس"}]'::jsonb),
  ('governance.project_board_required_for_high_value', 'pmo', 'bool', 'false'::jsonb, 'admin_save_setting', '/steering-committee',
   'Project Board required for high-value decisions (migration 99950): over the governance.authority_matrix tolerance an enabled project board is required.',
   'settings registry project board key (99950)', now(), ARRAY['global'], '{}'::jsonb,
   '{"control":"switch","section":"pmo/governance","label_en":"Project Board required for high value","label_ar":"مجلس المشروع مطلوب للقيم العالية","order":106}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"api","route":"steering-committee","en":"High-value board gate","ar":"بوابة المجلس للقيم العالية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.steering_project_board_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((SELECT value FROM public.settings WHERE key = 'governance.project_board_enabled'), 'false'::jsonb),
    'default_escalation_policy', coalesce((SELECT value FROM public.settings WHERE key = 'governance.project_board_default_escalation_policy'), '"parent_steering"'::jsonb),
    'required_for_high_value', coalesce((SELECT value FROM public.settings WHERE key = 'governance.project_board_required_for_high_value'), 'false'::jsonb),
    'authority_matrix', coalesce((SELECT value FROM public.settings WHERE key = 'governance.authority_matrix'), '{"enabled":false,"rows":[]}'::jsonb))
$$;

-- One emit door for the six board events, with the echo guard: an event
-- whose subject already carries source='project_board' (a re-emit from an
-- automation flow reacting to a board event) is dropped, and the dedupe
-- key makes a repeat occurrence insert nothing in the Outbox.
CREATE OR REPLACE FUNCTION public.steering_project_board_emit(p_event text, p_subject jsonb, p_dedupe text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_event NOT IN ('project_board_created','project_board_updated','project_board_member_changed',
                     'project_board_submission_escalated','project_board_decision_referred','project_board_disabled') THEN
    RAISE EXCEPTION 'unknown project board event %', p_event USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF coalesce(p_subject ->> 'echo_source', '') = 'project_board'
     OR coalesce(current_setting('app.project_board_emit', true), '') = '1' THEN
    RETURN jsonb_build_object('status', 'echo_suppressed', 'event', p_event);
  END IF;
  PERFORM set_config('app.project_board_emit', '1', true);
  RETURN public.automation_emit_event('steering', p_event,
    coalesce(p_subject, '{}'::jsonb) || jsonb_build_object('echo_source', 'project_board'), p_dedupe);
END $$;

-- Scope consistency + cycle prevention + relations mirror, on every write.
CREATE OR REPLACE FUNCTION public.steering_project_board_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur uuid; depth int := 0;
BEGIN
  -- scope_kind defaults to 'project' on the legacy committee table, so a
  -- plain committee insert is not a board. A board is the linked row: it
  -- carries a parent steering committee (and then must name its project)
  -- or names its project directly. Only the linked board is validated.
  IF NEW.scope_kind = 'project' AND NEW.parent_committee_id IS NOT NULL
     AND NEW.project_id IS NULL AND NEW.project_code IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'a project board needs project_id or project_code'));
  END IF;
  IF NEW.scope_kind = 'portfolio' AND NEW.portfolio_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'a portfolio committee needs portfolio_id'));
  END IF;
  IF NEW.scope_kind = 'party' AND NEW.party_key IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'a party committee needs party_key'));
  END IF;
  IF NEW.parent_committee_id IS NOT NULL THEN
    IF NEW.parent_committee_id = NEW.id THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'a committee cannot be its own parent'));
    END IF;
    cur := NEW.parent_committee_id;
    WHILE cur IS NOT NULL AND depth < 64 LOOP
      IF cur = NEW.id THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'parent committee cycle'));
      END IF;
      SELECT parent_committee_id INTO cur FROM public.steering_committees WHERE id = cur;
      depth := depth + 1;
    END LOOP;
    IF depth >= 64 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'parent committee chain too deep'));
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS steering_project_board_guard ON public.steering_committees;
CREATE TRIGGER steering_project_board_guard BEFORE INSERT OR UPDATE OF scope_kind, project_id, project_code, portfolio_id, party_key, parent_committee_id
  ON public.steering_committees FOR EACH ROW EXECUTE FUNCTION public.steering_project_board_guard();

-- Relations: the board joins the one entity catalogue; record_links mirrors
-- board->project and board->parent steering committee from the FK columns.
INSERT INTO public.entity_kinds (kind, name_en, name_ar, source_table, id_column, where_extra,
  label_expr, state_expr, site_expr, region_expr, module_key, href_template, has_related, sort_order) VALUES
  ('steering_committee', 'Steering committee / Project Board', 'اللجنة العليا / مجلس المشروع', 'steering_committees', 'id', NULL,
   't.code || '' '' || t.name_en', 't.scope_kind', 'NULL::text', 'NULL::int',
   'dashboard', '/steering-committee', true, 89)
ON CONFLICT (kind) DO NOTHING;
INSERT INTO public.link_types (code, name_en, name_ar, from_kind, to_kind, source, sort_order) VALUES
  ('project_board_project', 'Project Board of project', 'مجلس مشروع', 'steering_committee', 'project', 'feature_table', 123),
  ('project_board_parent', 'Project Board under steering committee', 'مجلس مشروع تحت اللجنة العليا', 'steering_committee', 'steering_committee', 'feature_table', 124)
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.steering_project_board_links_sync() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM public.record_links WHERE from_kind = 'steering_committee' AND from_id = NEW.id
    AND link_type IN ('project_board_project', 'project_board_parent');
  IF NEW.project_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.projects WHERE id = NEW.project_id) THEN
    INSERT INTO public.record_links (link_type, from_kind, from_id, to_kind, to_id, source_ref)
    VALUES ('project_board_project', 'steering_committee', NEW.id, 'project', NEW.project_id, 'steering_committees.project_id')
    ON CONFLICT DO NOTHING;
  END IF;
  IF NEW.parent_committee_id IS NOT NULL THEN
    INSERT INTO public.record_links (link_type, from_kind, from_id, to_kind, to_id, source_ref)
    VALUES ('project_board_parent', 'steering_committee', NEW.id, 'steering_committee', NEW.parent_committee_id, 'steering_committees.parent_committee_id')
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS steering_project_board_links ON public.steering_committees;
CREATE TRIGGER steering_project_board_links AFTER INSERT OR UPDATE OF project_id, parent_committee_id
  ON public.steering_committees FOR EACH ROW EXECUTE FUNCTION public.steering_project_board_links_sync();

-- Link door used by the existing PUT /steering-committee save: sets the two
-- board columns on the committee the one save door just wrote, validates
-- the three standard seats before a board may be enabled (at least one
-- active executive; senior_user/senior_supplier/pmo_secretary optional),
-- emits created/updated/disabled and audits. Members are registered users
-- chosen by user_id only; project-role suggestion is presentation filtering.
CREATE OR REPLACE FUNCTION public.steering_project_board_link(p_code text, p_project_id uuid, p_parent uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); c record; ev text; executives int;
BEGIN
  IF a IS NULL OR NOT public.app_can('settings', 'edit') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO c FROM public.steering_committees WHERE code = p_code;
  IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'committee not found')); END IF;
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

-- Screen section + PMO Command Center badge + Assistant template (read /
-- propose only) + Zero-Code starter definition, all read from the one
-- steering screen payload. While disabled the section says so and the web
-- surface hides the board entirely.
CREATE OR REPLACE FUNCTION public.steering_project_board_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.steering_project_board_cfg(); boards jsonb; pending int;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'code', c.code, 'name_en', c.name_en, 'name_ar', c.name_ar,
      'scope_kind', c.scope_kind, 'project_id', c.project_id, 'project_code', c.project_code,
      'portfolio_id', c.portfolio_id, 'party_key', c.party_key,
      'parent_committee_id', c.parent_committee_id, 'enabled', c.enabled,
      'seats', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'user_id', m.user_id, 'role', m.role, 'status', m.status) ORDER BY m.role)
        FROM public.steering_committee_members m
       WHERE m.committee_id = c.id AND m.role IN ('executive','senior_user','senior_supplier','pmo_secretary')), '[]'::jsonb),
      'pending_submissions', (SELECT count(*) FROM public.steering_submissions s
       WHERE s.committee_id = c.id AND s.stage IN ('pmo_review','sponsor_review','committee')))
    ORDER BY c.code), '[]'::jsonb)
    INTO boards FROM public.steering_committees c
   WHERE c.scope_kind = 'project'
     AND (c.project_id IS NOT NULL OR c.project_code IS NOT NULL OR c.parent_committee_id IS NOT NULL);
  SELECT count(*) INTO pending FROM public.steering_submissions s
    JOIN public.steering_committees c ON c.id = s.committee_id
   WHERE c.scope_kind = 'project' AND c.enabled
     AND (c.project_id IS NOT NULL OR c.project_code IS NOT NULL OR c.parent_committee_id IS NOT NULL)
     AND s.stage IN ('pmo_review','sponsor_review','committee');
  RETURN jsonb_build_object(
    'enabled', cfg -> 'enabled',
    'default_escalation_policy', cfg -> 'default_escalation_policy',
    'required_for_high_value', cfg -> 'required_for_high_value',
    'authority_matrix_enabled', coalesce(cfg #> '{authority_matrix,enabled}', 'false'::jsonb),
    'boards', boards,
    'command_center_badge', CASE WHEN (cfg ->> 'enabled')::boolean THEN pending ELSE 0 END,
    'standard_seats', jsonb_build_array('executive','senior_user','senior_supplier'),
    'optional_seats', jsonb_build_array('pmo_secretary'),
    'escalation_rules', jsonb_build_array('over_authority_tolerance','high_value_board_required','ack_overdue','undecided_or_quorum_failed'),
    'events', jsonb_build_array('project_board_created','project_board_updated','project_board_member_changed',
      'project_board_submission_escalated','project_board_decision_referred','project_board_disabled'),
    'zero_code_template', jsonb_build_object('id', 'project-board-optional', 'optional', true,
      'name_en', 'Optional Project Board', 'name_ar', 'مجلس مشروع اختياري',
      'seats', jsonb_build_array('executive','senior_user','senior_supplier','pmo_secretary')),
    'copilot_template', jsonb_build_object('key', 'project_board_brief', 'mode', 'prepare',
      'proposal_only', true,
      'prompt_en', 'Prepare a Project Board brief from the linked steering submissions. Read and propose only; writing, approving, executing and sending are forbidden.',
      'prompt_ar', 'حضّر موجز مجلس المشروع من ملفات اللجنة المرتبطة. قراءة واقتراح فقط؛ ممنوع الكتابة والاعتماد والتنفيذ والإرسال.'));
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['steering_project_board_cfg()','steering_project_board_emit(text,jsonb,text)',
    'steering_project_board_guard()','steering_project_board_links_sync()',
    'steering_project_board_link(text,uuid,uuid,text)','steering_project_board_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.steering_project_board_json(), public.steering_project_board_link(text,uuid,uuid,text) TO sham_app, pmis_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.steering_project_board_json(), public.steering_project_board_link(text,uuid,uuid,text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'project_board_steering_applied', 'setting', 'governance.project_board_enabled',
       jsonb_build_object('migration', 99950, 'scope_kinds', jsonb_build_array('global','portfolio','project','party')),
       'Optional Project Board over steering_committees (migration 99950), off by default.'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'project_board_steering_applied');
