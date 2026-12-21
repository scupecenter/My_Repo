-- 9692_pmo_change_control: change control CCB (PMO bundle J-4, H-07, 2026-12-11; finding D-05).
-- Mirror: db/sql/9692_pmo_change_control.sql (kept byte-identical to prisma/migrations/9692_pmo_change_control/migration.sql).
--
-- WHAT THIS ADDS. On main, change control is site-level only (change_requests, one site at a time) and
-- the approved baseline is not protected: a gate Kill/Hold decision records a decision only (finding D-05
-- was verified REFUTED as enforcement — migration 9795 in #3871 writes the decision and nothing else).
-- This migration adds real portfolio-level control and real enforcement:
--   1. pmo_change_control_boards + pmo_ccb_members: a change control board per portfolio (chair, member,
--      secretary). A board holds any number of members; a portfolio holds any number of boards.
--   2. pmo_change_requests: a portfolio-level change (code PCC-0001 and up, board, portfolio, programme
--      and project links, kind scope/schedule/cost/quality/other, cross-project impact as JSONB — the list
--      of affected projects with their effects — the baseline version it answers, the gate code it answers,
--      status draft/submitted/under_review/approved/rejected/withdrawn/implemented). The site-level
--      change_requests table is untouched: this is the portfolio layer above it, not a replacement.
--   3. pmo_change_decisions: the CCB decision on a change (approve, reject, hold, kill). A decision is a
--      record of will, NOT enforcement — that is the D-05 correction, kept as a hard split.
--   4. pmo_gate_enforce(): the enforcement. It needs a CCB decision record for the change (when
--      change_control.require_ccb_decision is on, default true) and the enforcement switch on
--      (change_control.enforcement_enabled, default OFF). Kill moves the project to terminated, hold moves
--      it to on_hold; both write the portfolio change log and an audit row. Before J-1 merges there is no
--      project row to move: enforcement then answers enforced=false with basis blocked_until_j1 and still
--      writes the decision and the log, so nothing is silently dropped.
--   5. pmo_baseline_refreeze(): re-freezing the baseline after an approved change: the approved
--      baseline_versions row moves to superseded and a new draft version is opened (version max+1). Only
--      an approved baseline can be re-frozen; the baseline_versions table itself is on main, the writer
--      that approves baselines is J-3.
--   6. pmo_portfolio_change_log: the portfolio change log — every decision, enforcement and re-freeze,
--      with actor and detail, readable per portfolio.
--   7. Mandatory-lesson check at the gate (H-13): when lessons.mandatory_at_gate is on and a lesson
--      table exists, deciding a change that answers a gate refuses until a lesson is captured for that
--      project and gate. Before 9699 lands the check is absent and the decision proceeds.
-- DEPENDENCIES. J-1 (projects, portfolios); J-3 (baseline writer); J-2 (gate decisions feed the log);
-- H-13 (mandatory lessons, migration 9699). No behaviour change to old migrations.
-- RESET. Boards and members are configuration (KEEP); change requests, decisions and the log are project
-- data (DELETE, part 'sites').
SELECT set_config('app.region_ids', '*', true);

CREATE SEQUENCE IF NOT EXISTS public.pmo_change_request_seq START WITH 1;

CREATE TABLE IF NOT EXISTS public.pmo_change_control_boards (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id uuid NOT NULL,
  code         text NOT NULL UNIQUE CHECK (char_length(btrim(code)) BETWEEN 1 AND 40),
  name_en      text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 200),
  name_ar      text CHECK (name_ar IS NULL OR char_length(name_ar) BETWEEN 1 AND 200),
  status       text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  row_version  integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);
CREATE INDEX IF NOT EXISTS pmo_change_control_boards_portfolio ON public.pmo_change_control_boards (portfolio_id);

CREATE TABLE IF NOT EXISTS public.pmo_ccb_members (
  board_id   uuid NOT NULL REFERENCES public.pmo_change_control_boards (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('chair', 'member', 'secretary')),
  created_by uuid REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (board_id, user_id)
);
CREATE INDEX IF NOT EXISTS pmo_ccb_members_user ON public.pmo_ccb_members (user_id);

CREATE TABLE IF NOT EXISTS public.pmo_change_requests (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                text NOT NULL UNIQUE,
  board_id            uuid NOT NULL REFERENCES public.pmo_change_control_boards (id) ON DELETE CASCADE,
  portfolio_id        uuid NOT NULL,
  programme_id        uuid,
  project_id          uuid,
  gate_code           text CHECK (gate_code IS NULL OR char_length(btrim(gate_code)) BETWEEN 1 AND 40),
  baseline_version_id uuid REFERENCES public.baseline_versions (id) ON DELETE SET NULL,
  title               text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 300),
  kind                text NOT NULL CHECK (kind IN ('scope', 'schedule', 'cost', 'quality', 'other')),
  description         text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 2000),
  impact_jsonb        jsonb NOT NULL DEFAULT '[]'::jsonb,
  status              text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'under_review', 'approved', 'rejected', 'withdrawn', 'implemented')),
  requested_by        uuid REFERENCES public.users (id),
  decided_by          uuid REFERENCES public.users (id),
  decided_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  row_version         integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);
CREATE INDEX IF NOT EXISTS pmo_change_requests_board ON public.pmo_change_requests (board_id);
CREATE INDEX IF NOT EXISTS pmo_change_requests_portfolio ON public.pmo_change_requests (portfolio_id);
CREATE INDEX IF NOT EXISTS pmo_change_requests_project ON public.pmo_change_requests (project_id);
CREATE INDEX IF NOT EXISTS pmo_change_requests_status ON public.pmo_change_requests (status);

CREATE TABLE IF NOT EXISTS public.pmo_change_decisions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  change_id  uuid NOT NULL REFERENCES public.pmo_change_requests (id) ON DELETE CASCADE,
  decision   text NOT NULL CHECK (decision IN ('approve', 'reject', 'hold', 'kill')),
  decided_by uuid REFERENCES public.users (id),
  reason     text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  decided_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_change_decisions_change ON public.pmo_change_decisions (change_id);

CREATE TABLE IF NOT EXISTS public.pmo_portfolio_change_log (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id uuid NOT NULL,
  change_id    uuid REFERENCES public.pmo_change_requests (id) ON DELETE SET NULL,
  action       text NOT NULL CHECK (action IN ('submitted', 'decided', 'enforced', 'refrozen', 'implemented', 'withdrawn')),
  actor_id     uuid REFERENCES public.users (id),
  detail       jsonb NOT NULL DEFAULT '{}'::jsonb,
  at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_portfolio_change_log_portfolio ON public.pmo_portfolio_change_log (portfolio_id);
CREATE INDEX IF NOT EXISTS pmo_portfolio_change_log_change ON public.pmo_portfolio_change_log (change_id);

CREATE OR REPLACE FUNCTION public.pmo_change_request_json(p_change uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  SELECT jsonb_build_object(
      'id', c.id, 'code', c.code, 'board_id', c.board_id, 'portfolio_id', c.portfolio_id,
      'programme_id', c.programme_id, 'project_id', c.project_id, 'gate_code', c.gate_code,
      'baseline_version_id', c.baseline_version_id, 'title', c.title, 'kind', c.kind,
      'description', c.description, 'impact_jsonb', c.impact_jsonb, 'status', c.status,
      'requested_by', c.requested_by, 'decided_by', c.decided_by, 'decided_at', c.decided_at,
      'row_version', c.row_version, 'created_at', c.created_at, 'updated_at', c.updated_at,
      'decisions', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', d.id, 'decision', d.decision, 'decided_by', d.decided_by, 'reason', d.reason,
          'decided_at', d.decided_at) ORDER BY d.decided_at), '[]'::jsonb)
        FROM public.pmo_change_decisions d WHERE d.change_id = c.id))
    INTO r FROM public.pmo_change_requests c WHERE c.id = p_change;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.pmo_features_can_view_portfolio(p_user, (r ->> 'portfolio_id')::uuid) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_change_requests_json(p_user uuid, p_portfolio uuid, p_board uuid, p_project uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'code', c.code, 'board_id', c.board_id, 'portfolio_id', c.portfolio_id,
      'programme_id', c.programme_id, 'project_id', c.project_id, 'gate_code', c.gate_code,
      'baseline_version_id', c.baseline_version_id, 'title', c.title, 'kind', c.kind,
      'status', c.status, 'row_version', c.row_version, 'created_at', c.created_at, 'updated_at', c.updated_at)
    ORDER BY c.created_at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_change_requests c
    WHERE public.pmo_features_can_view_portfolio(p_user, c.portfolio_id)
      AND (p_portfolio IS NULL OR c.portfolio_id = p_portfolio)
      AND (p_board IS NULL OR c.board_id = p_board)
      AND (p_project IS NULL OR c.project_id = p_project)
      AND (p_status IS NULL OR c.status = p_status);
  RETURN jsonb_build_object('changes', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_change_boards_json(p_user uuid, p_portfolio uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'portfolio_id', b.portfolio_id, 'code', b.code, 'name_en', b.name_en, 'name_ar', b.name_ar,
      'status', b.status, 'row_version', b.row_version, 'created_at', b.created_at, 'updated_at', b.updated_at,
      'members', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role) ORDER BY m.role, m.created_at), '[]'::jsonb)
        FROM public.pmo_ccb_members m WHERE m.board_id = b.id),
      'open_changes', (SELECT count(*)::int FROM public.pmo_change_requests c WHERE c.board_id = b.id AND c.status IN ('draft', 'submitted', 'under_review')))
    ORDER BY b.code), '[]'::jsonb)
    INTO rows FROM public.pmo_change_control_boards b
    WHERE public.pmo_features_can_view_portfolio(p_user, b.portfolio_id)
      AND (p_portfolio IS NULL OR b.portfolio_id = p_portfolio);
  RETURN jsonb_build_object('boards', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_portfolio_change_log_json(p_user uuid, p_portfolio uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  IF NOT public.pmo_features_can_view_portfolio(p_user, p_portfolio) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'portfolio_id', l.portfolio_id, 'change_id', l.change_id, 'action', l.action,
      'actor_id', l.actor_id, 'detail', l.detail, 'at', l.at)
    ORDER BY l.at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_portfolio_change_log l WHERE l.portfolio_id = p_portfolio;
  RETURN jsonb_build_object('log', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_change_board_save(p_id uuid, p_portfolio_id uuid, p_code text, p_name_en text, p_name_ar text, p_status text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_change_control_boards%ROWTYPE; before jsonb; after jsonb; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_code IS NULL OR char_length(btrim(p_code)) NOT BETWEEN 1 AND 40 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/code', 'invalid', '1 to 40 characters.'))));
  END IF;
  IF p_name_en IS NULL OR char_length(btrim(p_name_en)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/name_en', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('active', 'archived') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'active or archived.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_change_control_boards b WHERE b.code = btrim(p_code) AND b.id IS DISTINCT FROM p_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A board with this code exists.'));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_change_control_boards (portfolio_id, code, name_en, name_ar, status, created_by)
    VALUES (p_portfolio_id, btrim(p_code), btrim(p_name_en), NULLIF(btrim(coalesce(p_name_ar, '')), ''), p_status, public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_change_control_boards WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    UPDATE public.pmo_change_control_boards SET portfolio_id = p_portfolio_id, code = btrim(p_code), name_en = btrim(p_name_en),
      name_ar = NULLIF(btrim(coalesce(p_name_ar, '')), ''), status = p_status, updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_ccb_create' ELSE 'pmo_ccb_update' END, 'change_board', nid::text, before, NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', nid);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_ccb_member_save(p_board uuid, p_user_id uuid, p_role text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_change_control_boards b WHERE b.id = p_board) THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/user_id', 'unknown', 'No such user.'))));
  END IF;
  IF p_role IS NULL OR p_role NOT IN ('chair', 'member', 'secretary') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/role', 'invalid', 'chair, member or secretary.'))));
  END IF;
  INSERT INTO public.pmo_ccb_members (board_id, user_id, role, created_by) VALUES (p_board, p_user_id, p_role, public.app_actor())
  ON CONFLICT (board_id, user_id) DO UPDATE SET role = EXCLUDED.role;
  PERFORM public.log_audit_write('pmo_ccb_member_save', 'change_board', p_board::text, NULL,
    jsonb_build_object('board_id', p_board, 'user_id', p_user_id, 'role', p_role), btrim(p_reason));
  RETURN jsonb_build_object('board_id', p_board, 'user_id', p_user_id, 'role', p_role);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_change_request_save(p_id uuid, p_board_id uuid, p_portfolio_id uuid, p_programme_id uuid, p_project_id uuid, p_gate_code text, p_baseline_version_id uuid, p_title text, p_kind text, p_description text, p_impact jsonb, p_status text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_change_requests%ROWTYPE; before jsonb; after jsonb; nid uuid; code text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_change_control_boards b WHERE b.id = p_board_id) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 300 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/title', 'invalid', '1 to 300 characters.'))));
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('scope', 'schedule', 'cost', 'quality', 'other') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/kind', 'invalid', 'scope, schedule, cost, quality or other.'))));
  END IF;
  IF p_description IS NULL OR char_length(btrim(p_description)) NOT BETWEEN 1 AND 2000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/description', 'invalid', '1 to 2000 characters.'))));
  END IF;
  IF p_impact IS NOT NULL AND jsonb_typeof(p_impact) IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/impact_jsonb', 'invalid', 'A list of affected projects with their effects.'))));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('draft', 'submitted', 'under_review', 'approved', 'rejected', 'withdrawn', 'implemented') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'draft, submitted, under_review, approved, rejected, withdrawn or implemented.'))));
  END IF;
  IF p_baseline_version_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.baseline_versions bv WHERE bv.id = p_baseline_version_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/baseline_version_id', 'unknown', 'No such baseline version.'))));
  END IF;
  IF p_id IS NULL THEN
    code := 'PCC-' || lpad(nextval('public.pmo_change_request_seq')::text, 4, '0');
    INSERT INTO public.pmo_change_requests (code, board_id, portfolio_id, programme_id, project_id, gate_code, baseline_version_id, title, kind, description, impact_jsonb, status, requested_by)
    VALUES (code, p_board_id, p_portfolio_id, p_programme_id, p_project_id, NULLIF(btrim(coalesce(p_gate_code, '')), ''), p_baseline_version_id, btrim(p_title), p_kind, btrim(p_description), coalesce(p_impact, '[]'::jsonb), p_status, public.app_actor()) RETURNING id INTO nid;
    INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
    VALUES (p_portfolio_id, nid, 'submitted', public.app_actor(), jsonb_build_object('code', code, 'title', btrim(p_title)));
  ELSE
    SELECT * INTO t FROM public.pmo_change_requests WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := public.pmo_change_request_json(p_id, public.app_actor());
    UPDATE public.pmo_change_requests SET board_id = p_board_id, portfolio_id = p_portfolio_id, programme_id = p_programme_id,
      project_id = p_project_id, gate_code = NULLIF(btrim(coalesce(p_gate_code, '')), ''), baseline_version_id = p_baseline_version_id,
      title = btrim(p_title), kind = p_kind, description = btrim(p_description), impact_jsonb = coalesce(p_impact, '[]'::jsonb),
      status = p_status, updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  after := public.pmo_change_request_json(nid, public.app_actor());
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_change_create' ELSE 'pmo_change_update' END, 'change_request', nid::text, before, after, btrim(p_reason));
  RETURN after;
END $$;

-- The CCB decision: a record of will, NOT enforcement (D-05). A change that answers a gate refuses the
-- decision while a mandatory gate lesson is missing (H-13, when the lesson table and the switch exist).
CREATE OR REPLACE FUNCTION public.pmo_change_decide(p_change uuid, p_decision text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.pmo_change_requests%ROWTYPE; missing boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO c FROM public.pmo_change_requests WHERE id = p_change FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject', 'hold', 'kill') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/decision', 'invalid', 'approve, reject, hold or kill.'))));
  END IF;
  IF c.status NOT IN ('draft', 'submitted', 'under_review') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'Only an open change can be decided.'))));
  END IF;
  IF c.gate_code IS NOT NULL AND c.project_id IS NOT NULL
     AND coalesce((public.pmo_feature_setting('lessons.mandatory_at_gate')::text)::boolean, false)
     AND to_regclass('public.pmo_lessons') IS NOT NULL THEN
    EXECUTE 'SELECT NOT EXISTS (SELECT 1 FROM public.pmo_lessons l WHERE l.project_id = $1 AND l.source_kind = ''gate'' AND l.source_ref = $2)' INTO missing USING c.project_id, c.gate_code;
    IF coalesce(missing, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/lessons', 'required', 'A lesson for this gate must be captured before the decision.'))));
    END IF;
  END IF;
  INSERT INTO public.pmo_change_decisions (change_id, decision, decided_by, reason) VALUES (p_change, p_decision, public.app_actor(), btrim(p_reason));
  UPDATE public.pmo_change_requests SET status = CASE p_decision WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' WHEN 'kill' THEN 'rejected' ELSE 'under_review' END,
    decided_by = public.app_actor(), decided_at = now(), updated_at = now(), row_version = row_version + 1 WHERE id = p_change;
  INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
  VALUES (c.portfolio_id, p_change, 'decided', public.app_actor(), jsonb_build_object('decision', p_decision, 'code', c.code));
  PERFORM public.log_audit_write('pmo_change_decide', 'change_request', p_change::text, NULL,
    jsonb_build_object('decision', p_decision, 'code', c.code), btrim(p_reason));
  RETURN public.pmo_change_request_json(p_change, public.app_actor());
END $$;

-- Enforcement (D-05): the CCB decision becomes a project state. Kill terminates, hold holds. It needs a
-- CCB decision record for the change (when require_ccb_decision is on, default true) and the enforcement
-- switch on (default OFF). Before J-1 merges there is no project row to move: the call still writes the
-- decision and the log and answers enforced=false with basis blocked_until_j1.
CREATE OR REPLACE FUNCTION public.pmo_gate_enforce(p_project uuid, p_gate_code text, p_decision text, p_change_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE has_decision boolean; pf uuid; new_status text; enforced boolean; basis text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_decision IS NULL OR p_decision NOT IN ('hold', 'kill') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/decision', 'invalid', 'hold or kill.'))));
  END IF;
  IF NOT coalesce((public.pmo_feature_setting('change_control.enforcement_enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/change_control/enforcement_enabled', 'invalid', 'Change-control enforcement is off. Turn it on in Settings > Data > PMO features first.'))));
  END IF;
  IF p_change_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/change_id', 'required', 'Enforcement needs the CCB change that decided it.'))));
  END IF;
  SELECT portfolio_id INTO pf FROM public.pmo_change_requests WHERE id = p_change_id;
  IF pf IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce((public.pmo_feature_setting('change_control.require_ccb_decision')::text)::boolean, true) THEN
    SELECT EXISTS (SELECT 1 FROM public.pmo_change_decisions d WHERE d.change_id = p_change_id AND d.decision = p_decision) INTO has_decision;
    IF NOT coalesce(has_decision, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/decision', 'required', 'No CCB decision of this kind exists for the change.'))));
    END IF;
  END IF;
  new_status := CASE p_decision WHEN 'kill' THEN 'terminated' ELSE 'on_hold' END;
  IF to_regclass('public.projects') IS NULL THEN
    enforced := false; basis := 'blocked_until_j1';
  ELSE
    UPDATE public.projects SET status = new_status, updated_at = now(), row_version = row_version + 1 WHERE id = p_project;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    enforced := true; basis := 'enforced';
  END IF;
  INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
  VALUES (pf, p_change_id, 'enforced', public.app_actor(),
    jsonb_build_object('project_id', p_project, 'gate_code', p_gate_code, 'decision', p_decision, 'enforced', enforced, 'basis', basis));
  PERFORM public.log_audit_write('pmo_gate_enforce', 'project', p_project::text, NULL,
    jsonb_build_object('project_id', p_project, 'gate_code', p_gate_code, 'decision', p_decision, 'enforced', enforced, 'basis', basis), btrim(p_reason));
  RETURN jsonb_build_object('project_id', p_project, 'gate_code', p_gate_code, 'decision', p_decision,
    'enforced', enforced, 'basis', basis, 'project_status', CASE WHEN enforced THEN new_status ELSE NULL END,
    'change_id', p_change_id);
END $$;

-- Re-freeze: the approved baseline is superseded and a new draft version opens (version max+1). Only an
-- approved baseline can be re-frozen; the change must be approved.
CREATE OR REPLACE FUNCTION public.pmo_baseline_refreeze(p_baseline_version uuid, p_change_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bv public.baseline_versions%ROWTYPE; c public.pmo_change_requests%ROWTYPE; nver int; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO bv FROM public.baseline_versions WHERE id = p_baseline_version;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF bv.status <> 'approved' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'Only an approved baseline can be re-frozen.'))));
  END IF;
  SELECT * INTO c FROM public.pmo_change_requests WHERE id = p_change_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF c.status <> 'approved' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'Only an approved change re-freezes the baseline.'))));
  END IF;
  SELECT coalesce(max(version), 0) + 1 INTO nver FROM public.baseline_versions;
  UPDATE public.baseline_versions SET status = 'superseded' WHERE id = p_baseline_version;
  INSERT INTO public.baseline_versions (version, label, status, approved_by)
  VALUES (nver, 'Re-frozen after change ' || c.code, 'draft', NULL) RETURNING id INTO nid;
  INSERT INTO public.pmo_portfolio_change_log (portfolio_id, change_id, action, actor_id, detail)
  VALUES (c.portfolio_id, p_change_id, 'refrozen', public.app_actor(),
    jsonb_build_object('old_baseline_version_id', p_baseline_version, 'new_baseline_version_id', nid, 'new_version', nver));
  PERFORM public.log_audit_write('pmo_baseline_refreeze', 'baseline_version', nid::text, NULL,
    jsonb_build_object('old_baseline_version_id', p_baseline_version, 'new_version', nver, 'change_code', c.code), btrim(p_reason));
  RETURN jsonb_build_object('old_baseline_version_id', p_baseline_version, 'new_baseline_version_id', nid,
    'new_version', nver, 'status', 'draft', 'change_id', p_change_id);
END $$;

-- Conditional foreign keys: added when the J-1 tables exist (merge order J-1 first).
DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_change_requests_project_fk') THEN
      ALTER TABLE public.pmo_change_requests ADD CONSTRAINT pmo_change_requests_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
    END IF;
  END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_change_control_boards_portfolio_fk') THEN
      ALTER TABLE public.pmo_change_control_boards ADD CONSTRAINT pmo_change_control_boards_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_change_requests_portfolio_fk') THEN
      ALTER TABLE public.pmo_change_requests ADD CONSTRAINT pmo_change_requests_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_portfolio_change_log_portfolio_fk') THEN
      ALTER TABLE public.pmo_portfolio_change_log ADD CONSTRAINT pmo_portfolio_change_log_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
  END IF;
  IF to_regclass('public.pmo_programmes') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_change_requests_programme_fk') THEN
    ALTER TABLE public.pmo_change_requests ADD CONSTRAINT pmo_change_requests_programme_fk FOREIGN KEY (programme_id) REFERENCES public.pmo_programmes (id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_change_control_boards', 'pmo_ccb_members', 'pmo_change_requests', 'pmo_change_decisions', 'pmo_portfolio_change_log'] LOOP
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
    FOREACH t IN ARRAY ARRAY['pmo_change_control_boards', 'pmo_ccb_members', 'pmo_change_requests', 'pmo_change_decisions', 'pmo_portfolio_change_log'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_change_control_boards TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_change_requests, public.pmo_change_decisions, public.pmo_portfolio_change_log TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_ccb_members TO pmis_reset_owner';
  -- The PCC code sequence is read by the definer save function, so the definer role owns it;
  -- without this the first change create answers 403 (42501 on nextval).
  EXECUTE 'ALTER SEQUENCE public.pmo_change_request_seq OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON SEQUENCE public.pmo_change_request_seq FROM PUBLIC';
  EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.pmo_change_request_seq TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE format('REVOKE ALL ON SEQUENCE public.pmo_change_request_seq FROM %s', CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_change_request_json(uuid,uuid)', 'pmo_change_requests_json(uuid,uuid,uuid,uuid,text)',
                           'pmo_change_boards_json(uuid,uuid)', 'pmo_portfolio_change_log_json(uuid,uuid)',
                           'pmo_change_board_save(uuid,uuid,text,text,text,text,text,integer)',
                           'pmo_ccb_member_save(uuid,uuid,text,text)',
                           'pmo_change_request_save(uuid,uuid,uuid,uuid,uuid,text,uuid,text,text,text,jsonb,text,text,integer)',
                           'pmo_change_decide(uuid,text,text)', 'pmo_gate_enforce(uuid,text,text,uuid,text)',
                           'pmo_baseline_refreeze(uuid,uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_change_request_json(uuid,uuid)', 'pmo_change_requests_json(uuid,uuid,uuid,uuid,text)',
                             'pmo_change_boards_json(uuid,uuid)', 'pmo_portfolio_change_log_json(uuid,uuid)',
                             'pmo_change_board_save(uuid,uuid,text,text,text,text,text,integer)',
                             'pmo_ccb_member_save(uuid,uuid,text,text)',
                             'pmo_change_request_save(uuid,uuid,uuid,uuid,uuid,text,uuid,text,text,text,jsonb,text,text,integer)',
                             'pmo_change_decide(uuid,text,text)', 'pmo_gate_enforce(uuid,text,text,uuid,text)',
                             'pmo_baseline_refreeze(uuid,uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Engine F (10920): one decision record. Guarded so this carrier also applies before 10920 merges;
-- merge order is 10920 first, then this carrier attaches its area trigger.
DO $$ BEGIN
  IF to_regprocedure('public.approval_engine_attach(text)') IS NOT NULL THEN
    PERFORM public.approval_engine_attach('change_control');
  END IF;
END $$;

-- Data reset coverage (0152): the new tables are classified in data_reset_plan() (delete/sites, or keep
-- for configuration/evidence) and the deleted ones are placed in the delete order of data_reset_core()
-- (children before parents, before the sites). Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_change_decisions''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''pmo_change_decisions'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_portfolio_change_log'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_change_requests'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_change_control_boards'', ''keep'', NULL, ''''''{}''''::text[]''), (''pmo_ccb_members'', ''keep'', NULL, ''''''{}''''::text[]'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    hit := hit + 1;
    IF position('''pmo_change_decisions''' IN def) > 0 THEN
      found := true;
    ELSIF position('''baseline_entries''' IN def) > 0 THEN
      found := true;
      EXECUTE replace(def, '''baseline_entries''', '''pmo_change_decisions'', ''pmo_portfolio_change_log'', ''pmo_change_requests'', ''baseline_entries''');
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: function not found'; END IF;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found'; END IF;
END $$;
