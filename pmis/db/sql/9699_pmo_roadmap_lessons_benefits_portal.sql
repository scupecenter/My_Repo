-- 9699_pmo_roadmap_lessons_benefits_portal: roadmap, lessons, benefits rollup, comments, executive portal
-- (PMO bundle J-4, H-11 + H-13 + H-15 + H-12 + H-16, 2026-12-11; decisions Q-1, N-project rule).
-- Mirror: db/sql/9699_pmo_roadmap_lessons_benefits_portal.sql (kept byte-identical to prisma/migrations/9699_pmo_roadmap_lessons_benefits_portal/migration.sql).
--
-- WHAT THIS ADDS. The five light items, in one migration because each is a small set of tables:
--   1. H-11 roadmap: pmo_roadmap_items (portfolio, project, milestone, planned date, kind milestone or
--      phase, order) + pmo_roadmap_scenarios (a named set of date moves) + pmo_roadmap_moves (one move:
--      the item, the new date, the reason). Dragging a date records a move in a scenario; applying the
--      scenario moves the planned dates (If-Match on the item). Applying needs roadmap.enabled on.
--   2. H-13 lessons: pmo_lessons (portfolio, project, source gate/closure/other, the source reference —
--      the gate code, or the project id for a closure lesson — title, body, category) +
--      pmo_lesson_suggestions (a lesson suggested to a project, open/applied/dismissed).
--      pmo_lesson_required() answers whether a lesson is required and missing: mandatory capture at a
--      gate (lessons.mandatory_at_gate) or at closure (lessons.mandatory_at_closure), both default OFF.
--      Suggestions need lessons.auto_suggest_enabled on (default true: suggesting never blocks).
--   3. H-15 benefits rollup: pmo_benefit_rollups (portfolio, goal, realized total, target total,
--      variance, basis, computed at). pmo_benefits_rollup_compute() aggregates the realized values of
--      the J-1 benefit reviews, grouped by goal through the J-1 benefit-goal links; the target comes
--      from the goal key results of migration 4245 when they exist. Before J-1 merges the rollup is
--      stored with basis unavailable_until_j1 and no totals — never a zero presented as a rollup.
--   4. H-12 comments: pmo_comment_links (a comments row linked to a PMO record — programme, dependency,
--      change, roadmap item, lesson, scenario, forecast, stakeholder, audit package, controlled document
--      or benefit). Mentions stay in comment_mentions; this table is the link that did not exist.
--      Linking needs comments.enabled on (default OFF).
--   5. H-16 executive portal: pmo_portal_grants (portfolio, user, role executive or funder, the scope
--      as JSONB, an optional expiry) + pmo_portal_view_json(): the read-only view — programme and project
--      counts, the next roadmap milestones, the latest benefits rollup, the open next actions. There is
--      no write route for the portal at all: a grant admits reads only, and an expired grant admits
--      nothing. Granting needs portal.enabled on (default OFF).
-- DEPENDENCIES. J-1 (projects, portfolios, benefit reviews, benefit-goal links); J-2 (gates feed the
-- mandatory gate lessons); #3864 (benefits register, logical references). No behaviour change to old migrations.
-- RESET. Roadmap items/scenarios/moves, lessons/suggestions, comment links and portal grants are project
-- data (DELETE, part 'sites'); benefit rollups are computed evidence (DELETE, part 'sites').
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.pmo_roadmap_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id uuid NOT NULL,
  project_id   uuid,
  milestone    text NOT NULL CHECK (char_length(btrim(milestone)) BETWEEN 1 AND 300),
  planned_date date NOT NULL,
  kind         text NOT NULL DEFAULT 'milestone' CHECK (kind IN ('milestone', 'phase')),
  sort_order   integer NOT NULL DEFAULT 0,
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  row_version  integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);
CREATE INDEX IF NOT EXISTS pmo_roadmap_items_portfolio ON public.pmo_roadmap_items (portfolio_id, planned_date);

CREATE TABLE IF NOT EXISTS public.pmo_roadmap_scenarios (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id uuid NOT NULL,
  name_en      text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 200),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'applied')),
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  row_version  integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);
CREATE INDEX IF NOT EXISTS pmo_roadmap_scenarios_portfolio ON public.pmo_roadmap_scenarios (portfolio_id);

CREATE TABLE IF NOT EXISTS public.pmo_roadmap_moves (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario_id      uuid NOT NULL REFERENCES public.pmo_roadmap_scenarios (id) ON DELETE CASCADE,
  roadmap_item_id  uuid NOT NULL REFERENCES public.pmo_roadmap_items (id) ON DELETE CASCADE,
  new_date         date NOT NULL,
  reason           text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  created_by       uuid REFERENCES public.users (id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scenario_id, roadmap_item_id)
);
CREATE INDEX IF NOT EXISTS pmo_roadmap_moves_scenario ON public.pmo_roadmap_moves (scenario_id);

CREATE TABLE IF NOT EXISTS public.pmo_lessons (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id uuid NOT NULL,
  project_id   uuid,
  source_kind  text NOT NULL CHECK (source_kind IN ('gate', 'closure', 'other')),
  source_ref   text NOT NULL CHECK (char_length(btrim(source_ref)) BETWEEN 1 AND 200),
  title        text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 300),
  body         text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 5000),
  category     text NOT NULL DEFAULT 'general' CHECK (char_length(btrim(category)) BETWEEN 1 AND 100),
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  row_version  integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);
CREATE INDEX IF NOT EXISTS pmo_lessons_portfolio ON public.pmo_lessons (portfolio_id);
CREATE INDEX IF NOT EXISTS pmo_lessons_project_source ON public.pmo_lessons (project_id, source_kind, source_ref);

CREATE TABLE IF NOT EXISTS public.pmo_lesson_suggestions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lesson_id   uuid NOT NULL REFERENCES public.pmo_lessons (id) ON DELETE CASCADE,
  project_id  uuid NOT NULL,
  suggestion  text NOT NULL CHECK (char_length(btrim(suggestion)) BETWEEN 1 AND 1000),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'applied', 'dismissed')),
  created_by  uuid REFERENCES public.users (id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_lesson_suggestions_lesson ON public.pmo_lesson_suggestions (lesson_id);

CREATE TABLE IF NOT EXISTS public.pmo_benefit_rollups (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id   uuid NOT NULL,
  goal_id        uuid REFERENCES public.goals (id) ON DELETE SET NULL,
  realized_total numeric,
  target_total   numeric,
  variance       numeric,
  basis          text NOT NULL CHECK (basis IN ('benefit_reviews', 'unavailable_until_j1')),
  computed_by    uuid REFERENCES public.users (id),
  computed_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_benefit_rollups_portfolio ON public.pmo_benefit_rollups (portfolio_id, computed_at);

CREATE TABLE IF NOT EXISTS public.pmo_comment_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  comment_id  uuid NOT NULL REFERENCES public.comments (id) ON DELETE CASCADE,
  record_type text NOT NULL CHECK (record_type IN ('programme', 'dependency', 'change', 'roadmap_item', 'lesson', 'scenario', 'forecast', 'stakeholder', 'audit_package', 'controlled_document', 'benefit')),
  record_id   uuid NOT NULL,
  created_by  uuid REFERENCES public.users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (comment_id, record_type, record_id)
);
CREATE INDEX IF NOT EXISTS pmo_comment_links_record ON public.pmo_comment_links (record_type, record_id);

CREATE TABLE IF NOT EXISTS public.pmo_portal_grants (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id uuid NOT NULL,
  user_id      uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  role         text NOT NULL CHECK (role IN ('executive', 'funder')),
  scope_jsonb  jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at   timestamptz,
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  row_version  integer NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  UNIQUE (portfolio_id, user_id, role)
);
CREATE INDEX IF NOT EXISTS pmo_portal_grants_user ON public.pmo_portal_grants (user_id);

CREATE OR REPLACE FUNCTION public.pmo_roadmap_json(p_user uuid, p_portfolio uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb; scenarios jsonb;
BEGIN
  IF NOT public.pmo_features_can_view_portfolio(p_user, p_portfolio) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'portfolio_id', i.portfolio_id, 'project_id', i.project_id, 'milestone', i.milestone,
      'planned_date', i.planned_date, 'kind', i.kind, 'sort_order', i.sort_order,
      'row_version', i.row_version, 'created_at', i.created_at, 'updated_at', i.updated_at)
    ORDER BY i.planned_date, i.sort_order, i.milestone), '[]'::jsonb)
    INTO items FROM public.pmo_roadmap_items i WHERE i.portfolio_id = p_portfolio;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'portfolio_id', s.portfolio_id, 'name_en', s.name_en, 'status', s.status,
      'row_version', s.row_version, 'created_at', s.created_at,
      'moves', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', m.id, 'roadmap_item_id', m.roadmap_item_id, 'new_date', m.new_date, 'reason', m.reason,
          'created_at', m.created_at) ORDER BY m.created_at), '[]'::jsonb)
        FROM public.pmo_roadmap_moves m WHERE m.scenario_id = s.id))
    ORDER BY s.created_at DESC), '[]'::jsonb)
    INTO scenarios FROM public.pmo_roadmap_scenarios s WHERE s.portfolio_id = p_portfolio;
  RETURN jsonb_build_object('portfolio_id', p_portfolio, 'items', items, 'item_count', jsonb_array_length(items),
    'scenarios', scenarios);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_lessons_json(p_user uuid, p_portfolio uuid, p_project uuid, p_source_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'portfolio_id', l.portfolio_id, 'project_id', l.project_id, 'source_kind', l.source_kind,
      'source_ref', l.source_ref, 'title', l.title, 'body', l.body, 'category', l.category,
      'row_version', l.row_version, 'created_at', l.created_at,
      'suggestions', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', s.id, 'project_id', s.project_id, 'suggestion', s.suggestion, 'status', s.status,
          'created_at', s.created_at) ORDER BY s.created_at), '[]'::jsonb)
        FROM public.pmo_lesson_suggestions s WHERE s.lesson_id = l.id))
    ORDER BY l.created_at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_lessons l
    WHERE public.pmo_features_can_view_portfolio(p_user, l.portfolio_id)
      AND (p_portfolio IS NULL OR l.portfolio_id = p_portfolio)
      AND (p_project IS NULL OR l.project_id = p_project)
      AND (p_source_kind IS NULL OR l.source_kind = p_source_kind);
  RETURN jsonb_build_object('lessons', rows, 'total', jsonb_array_length(rows));
END $$;

-- Is a lesson required here, and is it missing? The switch decides; the table decides the fact.
CREATE OR REPLACE FUNCTION public.pmo_lesson_required(p_project uuid, p_gate_code text, p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE required boolean; missing boolean;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('gate', 'closure') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/kind', 'invalid', 'gate or closure.'))));
  END IF;
  required := coalesce((public.pmo_feature_setting(CASE p_kind WHEN 'gate' THEN 'lessons.mandatory_at_gate' ELSE 'lessons.mandatory_at_closure' END)::text)::boolean, false);
  missing := NOT EXISTS (SELECT 1 FROM public.pmo_lessons l WHERE l.project_id = p_project AND l.source_kind = p_kind
    AND (p_kind = 'closure' OR l.source_ref = p_gate_code));
  RETURN jsonb_build_object('project_id', p_project, 'kind', p_kind, 'gate_code', p_gate_code,
    'required', required, 'missing', missing);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_benefits_rollup_json(p_user uuid, p_portfolio uuid, p_goal uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'portfolio_id', r.portfolio_id, 'goal_id', r.goal_id, 'realized_total', r.realized_total,
      'target_total', r.target_total, 'variance', r.variance, 'basis', r.basis, 'computed_at', r.computed_at)
    ORDER BY r.computed_at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_benefit_rollups r
    WHERE public.pmo_features_can_view_portfolio(p_user, r.portfolio_id)
      AND (p_portfolio IS NULL OR r.portfolio_id = p_portfolio)
      AND (p_goal IS NULL OR r.goal_id = p_goal);
  RETURN jsonb_build_object('rollups', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_comments_json(p_user uuid, p_record_type text, p_record_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'author_id', c.author_id, 'body', c.body, 'created_at', c.created_at,
      'mentions', (SELECT coalesce(jsonb_agg(m.user_id), '[]'::jsonb) FROM public.comment_mentions m WHERE m.comment_id = c.id))
    ORDER BY c.created_at), '[]'::jsonb)
    INTO rows FROM public.pmo_comment_links l JOIN public.comments c ON c.id = l.comment_id
    WHERE l.record_type = p_record_type AND l.record_id = p_record_id;
  RETURN jsonb_build_object('record_type', p_record_type, 'record_id', p_record_id, 'comments', rows, 'total', jsonb_array_length(rows));
END $$;

-- The read-only executive/funder view: counts, the next milestones, the latest benefits rollup and the
-- open next actions. A grant admits reads only (there is no write route for the portal); an expired
-- grant admits nothing; a System Admin needs no grant.
CREATE OR REPLACE FUNCTION public.pmo_portal_view_json(p_user uuid, p_portfolio uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE granted boolean; items jsonb; roll jsonb;
BEGIN
  granted := public.app_user_is_system_admin(p_user) OR EXISTS (
    SELECT 1 FROM public.pmo_portal_grants g WHERE g.portfolio_id = p_portfolio AND g.user_id = p_user
      AND (g.expires_at IS NULL OR g.expires_at > now()));
  IF NOT granted THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', i.id, 'project_id', i.project_id, 'milestone', i.milestone, 'planned_date', i.planned_date, 'kind', i.kind)
    ORDER BY i.planned_date LIMIT 10), '[]'::jsonb)
    INTO items FROM public.pmo_roadmap_items i WHERE i.portfolio_id = p_portfolio AND i.planned_date >= current_date;
  SELECT jsonb_build_object('realized_total', r.realized_total, 'target_total', r.target_total,
      'variance', r.variance, 'basis', r.basis, 'computed_at', r.computed_at, 'goal_id', r.goal_id)
    INTO roll FROM public.pmo_benefit_rollups r WHERE r.portfolio_id = p_portfolio ORDER BY r.computed_at DESC LIMIT 1;
  RETURN jsonb_build_object('portfolio_id', p_portfolio, 'role', 'read_only',
    'programme_count', (SELECT count(*)::int FROM public.pmo_programmes p WHERE p.portfolio_id = p_portfolio),
    'project_count', (SELECT count(*)::int FROM public.pmo_programme_projects pp JOIN public.pmo_programmes p ON p.id = pp.programme_id WHERE p.portfolio_id = p_portfolio),
    'next_milestones', items,
    'latest_benefits_rollup', roll,
    'open_next_actions', (SELECT count(*)::int FROM public.pmo_ai_next_actions a WHERE a.portfolio_id = p_portfolio AND a.status = 'open'));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_roadmap_item_save(p_id uuid, p_portfolio uuid, p_project uuid, p_milestone text, p_planned date, p_kind text, p_order integer, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_roadmap_items%ROWTYPE; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_milestone IS NULL OR char_length(btrim(p_milestone)) NOT BETWEEN 1 AND 300 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/milestone', 'invalid', '1 to 300 characters.'))));
  END IF;
  IF p_planned IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/planned_date', 'required', 'The planned date is required.'))));
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('milestone', 'phase') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/kind', 'invalid', 'milestone or phase.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_roadmap_items (portfolio_id, project_id, milestone, planned_date, kind, sort_order, created_by)
    VALUES (p_portfolio, p_project, btrim(p_milestone), p_planned, p_kind, coalesce(p_order, 0), public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_roadmap_items WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    UPDATE public.pmo_roadmap_items SET portfolio_id = p_portfolio, project_id = p_project, milestone = btrim(p_milestone),
      planned_date = p_planned, kind = p_kind, sort_order = coalesce(p_order, 0), updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_roadmap_item_create' ELSE 'pmo_roadmap_item_update' END, 'roadmap_item', nid::text, NULL, jsonb_build_object('id', nid), btrim(p_reason));
  RETURN jsonb_build_object('id', nid);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_roadmap_scenario_save(p_id uuid, p_portfolio uuid, p_name_en text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_roadmap_scenarios%ROWTYPE; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_name_en IS NULL OR char_length(btrim(p_name_en)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/name_en', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_roadmap_scenarios (portfolio_id, name_en, created_by)
    VALUES (p_portfolio, btrim(p_name_en), public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_roadmap_scenarios WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    IF t.status = 'applied' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'An applied scenario cannot be renamed.'))));
    END IF;
    UPDATE public.pmo_roadmap_scenarios SET portfolio_id = p_portfolio, name_en = btrim(p_name_en), updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_roadmap_scenario_create' ELSE 'pmo_roadmap_scenario_update' END, 'roadmap_scenario', nid::text, NULL, jsonb_build_object('id', nid), btrim(p_reason));
  RETURN jsonb_build_object('id', nid);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_roadmap_move_save(p_scenario uuid, p_item uuid, p_new_date date, p_reason_text text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_roadmap_scenarios s WHERE s.id = p_scenario AND s.status = 'draft') THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_roadmap_items i WHERE i.id = p_item) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_new_date IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/new_date', 'required', 'The new date is required.'))));
  END IF;
  IF p_reason_text IS NULL OR char_length(btrim(p_reason_text)) NOT BETWEEN 3 AND 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/reason', 'invalid', '3 to 500 characters.'))));
  END IF;
  INSERT INTO public.pmo_roadmap_moves (scenario_id, roadmap_item_id, new_date, reason, created_by)
  VALUES (p_scenario, p_item, p_new_date, btrim(p_reason_text), public.app_actor())
  ON CONFLICT (scenario_id, roadmap_item_id) DO UPDATE SET new_date = EXCLUDED.new_date, reason = EXCLUDED.reason
  RETURNING id INTO nid;
  PERFORM public.log_audit_write('pmo_roadmap_move_save', 'roadmap_scenario', p_scenario::text, NULL,
    jsonb_build_object('scenario_id', p_scenario, 'roadmap_item_id', p_item, 'new_date', p_new_date), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'scenario_id', p_scenario, 'roadmap_item_id', p_item, 'new_date', p_new_date);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_roadmap_scenario_apply(p_scenario uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.pmo_roadmap_scenarios%ROWTYPE; n int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('roadmap.enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/roadmap/enabled', 'invalid', 'The interactive roadmap is off. Turn it on in Settings > Data > PMO features first.'))));
  END IF;
  SELECT * INTO s FROM public.pmo_roadmap_scenarios WHERE id = p_scenario FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF s.status = 'applied' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'The scenario is already applied.'))));
  END IF;
  UPDATE public.pmo_roadmap_items i SET planned_date = m.new_date, updated_at = now(), row_version = row_version + 1
    FROM public.pmo_roadmap_moves m WHERE m.scenario_id = p_scenario AND m.roadmap_item_id = i.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.pmo_roadmap_scenarios SET status = 'applied', updated_at = now(), row_version = row_version + 1 WHERE id = p_scenario;
  PERFORM public.log_audit_write('pmo_roadmap_scenario_apply', 'roadmap_scenario', p_scenario::text, NULL,
    jsonb_build_object('scenario_id', p_scenario, 'moved_items', n), btrim(p_reason));
  RETURN jsonb_build_object('id', p_scenario, 'status', 'applied', 'moved_items', n);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_lesson_save(p_id uuid, p_portfolio uuid, p_project uuid, p_source_kind text, p_source_ref text, p_title text, p_body text, p_category text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_lessons%ROWTYPE; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_source_kind IS NULL OR p_source_kind NOT IN ('gate', 'closure', 'other') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/source_kind', 'invalid', 'gate, closure or other.'))));
  END IF;
  IF p_source_ref IS NULL OR char_length(btrim(p_source_ref)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/source_ref', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 300 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/title', 'invalid', '1 to 300 characters.'))));
  END IF;
  IF p_body IS NULL OR char_length(btrim(p_body)) NOT BETWEEN 1 AND 5000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/body', 'invalid', '1 to 5000 characters.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_lessons (portfolio_id, project_id, source_kind, source_ref, title, body, category, created_by)
    VALUES (p_portfolio, p_project, p_source_kind, btrim(p_source_ref), btrim(p_title), btrim(p_body), coalesce(NULLIF(btrim(coalesce(p_category, '')), ''), 'general'), public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_lessons WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    UPDATE public.pmo_lessons SET portfolio_id = p_portfolio, project_id = p_project, source_kind = p_source_kind,
      source_ref = btrim(p_source_ref), title = btrim(p_title), body = btrim(p_body),
      category = coalesce(NULLIF(btrim(coalesce(p_category, '')), ''), 'general'), updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_lesson_create' ELSE 'pmo_lesson_update' END, 'lesson', nid::text, NULL, jsonb_build_object('id', nid), btrim(p_reason));
  RETURN jsonb_build_object('id', nid);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_lesson_suggest(p_lesson uuid, p_project uuid, p_suggestion text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('lessons.auto_suggest_enabled')::text)::boolean, true) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/lessons/auto_suggest_enabled', 'invalid', 'Lesson auto-suggest is off. Turn it on in Settings > Data > PMO features first.'))));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_lessons l WHERE l.id = p_lesson) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_suggestion IS NULL OR char_length(btrim(p_suggestion)) NOT BETWEEN 1 AND 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/suggestion', 'invalid', '1 to 1000 characters.'))));
  END IF;
  INSERT INTO public.pmo_lesson_suggestions (lesson_id, project_id, suggestion, created_by)
  VALUES (p_lesson, p_project, btrim(p_suggestion), public.app_actor()) RETURNING id INTO nid;
  PERFORM public.log_audit_write('pmo_lesson_suggest', 'lesson', p_lesson::text, NULL,
    jsonb_build_object('lesson_id', p_lesson, 'project_id', p_project), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'lesson_id', p_lesson, 'project_id', p_project, 'status', 'open');
END $$;

CREATE OR REPLACE FUNCTION public.pmo_lesson_suggestion_set_status(p_suggestion uuid, p_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_status IS NULL OR p_status NOT IN ('open', 'applied', 'dismissed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'open, applied or dismissed.'))));
  END IF;
  UPDATE public.pmo_lesson_suggestions SET status = p_status WHERE id = p_suggestion;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('pmo_lesson_suggestion_set_status', 'lesson', p_suggestion::text, NULL,
    jsonb_build_object('suggestion_id', p_suggestion, 'status', p_status), btrim(p_reason));
  RETURN jsonb_build_object('id', p_suggestion, 'status', p_status);
END $$;

-- The benefits rollup: aggregate the realized values of the J-1 benefit reviews, grouped by goal through
-- the J-1 benefit-goal links; the target comes from the goal key results of migration 4245 when they exist.
-- Before J-1 merges the rollup is stored with basis unavailable_until_j1 and no totals — never a zero.
CREATE OR REPLACE FUNCTION public.pmo_benefits_rollup_compute(p_portfolio uuid, p_goal uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid; realized numeric; target numeric; variance numeric; basis text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('benefits.rollup_enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/benefits/rollup_enabled', 'invalid', 'The benefits rollup is off. Turn it on in Settings > Data > PMO features first.'))));
  END IF;
  IF to_regclass('public.pmo_benefit_reviews') IS NULL OR to_regclass('public.pmo_benefit_goal_links') IS NULL THEN
    basis := 'unavailable_until_j1';
    realized := NULL; target := NULL; variance := NULL;
  ELSE
    basis := 'benefit_reviews';
    EXECUTE 'SELECT coalesce(sum(br.realized_value), 0)::numeric FROM public.pmo_benefit_reviews br
      JOIN public.pmo_benefit_goal_links gl ON gl.benefit_id = br.benefit_id
      WHERE ($1 IS NULL OR gl.goal_id = $1)' INTO realized USING p_goal;
    IF p_goal IS NOT NULL AND to_regclass('public.goal_key_results') IS NOT NULL THEN
      EXECUTE 'SELECT coalesce(sum(target), 0)::numeric FROM public.goal_key_results kr WHERE kr.goal_id = $1' INTO target USING p_goal;
    END IF;
    variance := CASE WHEN realized IS NULL OR target IS NULL THEN NULL ELSE realized - target END;
  END IF;
  INSERT INTO public.pmo_benefit_rollups (portfolio_id, goal_id, realized_total, target_total, variance, basis, computed_by)
  VALUES (p_portfolio, p_goal, realized, target, variance, basis, public.app_actor()) RETURNING id INTO nid;
  PERFORM public.log_audit_write('pmo_benefits_rollup_compute', 'benefit_rollup', nid::text, NULL,
    jsonb_build_object('portfolio_id', p_portfolio, 'goal_id', p_goal, 'basis', basis), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'portfolio_id', p_portfolio, 'goal_id', p_goal,
    'realized_total', realized, 'target_total', target, 'variance', variance, 'basis', basis);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_comment_link_save(p_comment uuid, p_record_type text, p_record_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('comments.enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/comments/enabled', 'invalid', 'Comments on PMO records are off. Turn them on in Settings > Data > PMO features first.'))));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.comments c WHERE c.id = p_comment) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/comment_id', 'unknown', 'No such comment.'))));
  END IF;
  IF p_record_type IS NULL OR p_record_type NOT IN ('programme', 'dependency', 'change', 'roadmap_item', 'lesson', 'scenario', 'forecast', 'stakeholder', 'audit_package', 'controlled_document', 'benefit') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/record_type', 'invalid', 'A PMO record type.'))));
  END IF;
  INSERT INTO public.pmo_comment_links (comment_id, record_type, record_id, created_by)
  VALUES (p_comment, p_record_type, p_record_id, public.app_actor())
  ON CONFLICT (comment_id, record_type, record_id) DO NOTHING RETURNING id INTO nid;
  IF nid IS NULL THEN SELECT id INTO nid FROM public.pmo_comment_links WHERE comment_id = p_comment AND record_type = p_record_type AND record_id = p_record_id; END IF;
  PERFORM public.log_audit_write('pmo_comment_link_save', 'comment_link', nid::text, NULL,
    jsonb_build_object('comment_id', p_comment, 'record_type', p_record_type, 'record_id', p_record_id), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'comment_id', p_comment, 'record_type', p_record_type, 'record_id', p_record_id);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_portal_grant_save(p_portfolio uuid, p_user_id uuid, p_role text, p_scope jsonb, p_expires timestamptz, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_portal_grants%ROWTYPE; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('portal.enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/portal/enabled', 'invalid', 'The executive portal is off. Turn it on in Settings > Data > PMO features first.'))));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/user_id', 'unknown', 'No such user.'))));
  END IF;
  IF p_role IS NULL OR p_role NOT IN ('executive', 'funder') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/role', 'invalid', 'executive or funder.'))));
  END IF;
  IF p_scope IS NOT NULL AND jsonb_typeof(p_scope) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/scope_jsonb', 'invalid', 'A scope object.'))));
  END IF;
  SELECT * INTO t FROM public.pmo_portal_grants WHERE portfolio_id = p_portfolio AND user_id = p_user_id AND role = p_role;
  IF NOT FOUND THEN
    INSERT INTO public.pmo_portal_grants (portfolio_id, user_id, role, scope_jsonb, expires_at, created_by)
    VALUES (p_portfolio, p_user_id, p_role, coalesce(p_scope, '{}'::jsonb), p_expires, public.app_actor()) RETURNING id INTO nid;
  ELSE
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    UPDATE public.pmo_portal_grants SET scope_jsonb = coalesce(p_scope, '{}'::jsonb), expires_at = p_expires,
      updated_at = now(), row_version = row_version + 1 WHERE id = t.id;
    nid := t.id;
  END IF;
  PERFORM public.log_audit_write('pmo_portal_grant_save', 'portal_grant', nid::text, NULL,
    jsonb_build_object('portfolio_id', p_portfolio, 'user_id', p_user_id, 'role', p_role), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'portfolio_id', p_portfolio, 'user_id', p_user_id, 'role', p_role);
END $$;

DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_roadmap_items_project_fk') THEN
      ALTER TABLE public.pmo_roadmap_items ADD CONSTRAINT pmo_roadmap_items_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_lessons_project_fk') THEN
      ALTER TABLE public.pmo_lessons ADD CONSTRAINT pmo_lessons_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_lesson_suggestions_project_fk') THEN
      ALTER TABLE public.pmo_lesson_suggestions ADD CONSTRAINT pmo_lesson_suggestions_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
    END IF;
  END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_roadmap_items_portfolio_fk') THEN
      ALTER TABLE public.pmo_roadmap_items ADD CONSTRAINT pmo_roadmap_items_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_roadmap_scenarios_portfolio_fk') THEN
      ALTER TABLE public.pmo_roadmap_scenarios ADD CONSTRAINT pmo_roadmap_scenarios_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_lessons_portfolio_fk') THEN
      ALTER TABLE public.pmo_lessons ADD CONSTRAINT pmo_lessons_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_benefit_rollups_portfolio_fk') THEN
      ALTER TABLE public.pmo_benefit_rollups ADD CONSTRAINT pmo_benefit_rollups_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_portal_grants_portfolio_fk') THEN
      ALTER TABLE public.pmo_portal_grants ADD CONSTRAINT pmo_portal_grants_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_roadmap_items', 'pmo_roadmap_scenarios', 'pmo_roadmap_moves', 'pmo_lessons', 'pmo_lesson_suggestions', 'pmo_benefit_rollups', 'pmo_comment_links', 'pmo_portal_grants'] LOOP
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
    FOREACH t IN ARRAY ARRAY['pmo_roadmap_items', 'pmo_roadmap_scenarios', 'pmo_roadmap_moves', 'pmo_lessons', 'pmo_lesson_suggestions', 'pmo_benefit_rollups', 'pmo_comment_links', 'pmo_portal_grants'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_roadmap_items, public.pmo_roadmap_scenarios, public.pmo_lessons, public.pmo_portal_grants TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_roadmap_moves, public.pmo_lesson_suggestions, public.pmo_benefit_rollups, public.pmo_comment_links TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_roadmap_json(uuid,uuid)', 'pmo_lessons_json(uuid,uuid,uuid,text)',
                           'pmo_lesson_required(uuid,text,text)', 'pmo_benefits_rollup_json(uuid,uuid,uuid)',
                           'pmo_comments_json(uuid,text,uuid)', 'pmo_portal_view_json(uuid,uuid)',
                           'pmo_roadmap_item_save(uuid,uuid,uuid,text,date,text,integer,text,integer)',
                           'pmo_roadmap_scenario_save(uuid,uuid,text,text,integer)',
                           'pmo_roadmap_move_save(uuid,uuid,date,text,text)', 'pmo_roadmap_scenario_apply(uuid,text)',
                           'pmo_lesson_save(uuid,uuid,uuid,text,text,text,text,text,text,integer)',
                           'pmo_lesson_suggest(uuid,uuid,text,text)', 'pmo_lesson_suggestion_set_status(uuid,text,text)',
                           'pmo_benefits_rollup_compute(uuid,uuid,text)',
                           'pmo_comment_link_save(uuid,text,uuid,text)',
                           'pmo_portal_grant_save(uuid,uuid,text,jsonb,timestamptz,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_roadmap_json(uuid,uuid)', 'pmo_lessons_json(uuid,uuid,uuid,text)',
                             'pmo_lesson_required(uuid,text,text)', 'pmo_benefits_rollup_json(uuid,uuid,uuid)',
                             'pmo_comments_json(uuid,text,uuid)', 'pmo_portal_view_json(uuid,uuid)',
                             'pmo_roadmap_item_save(uuid,uuid,uuid,text,date,text,integer,text,integer)',
                             'pmo_roadmap_scenario_save(uuid,uuid,text,text,integer)',
                             'pmo_roadmap_move_save(uuid,uuid,date,text,text)', 'pmo_roadmap_scenario_apply(uuid,text)',
                             'pmo_lesson_save(uuid,uuid,uuid,text,text,text,text,text,text,integer)',
                             'pmo_lesson_suggest(uuid,uuid,text,text)', 'pmo_lesson_suggestion_set_status(uuid,text,text)',
                             'pmo_benefits_rollup_compute(uuid,uuid,text)',
                             'pmo_comment_link_save(uuid,text,uuid,text)',
                             'pmo_portal_grant_save(uuid,uuid,text,jsonb,timestamptz,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
