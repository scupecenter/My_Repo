-- 9670_pmo_demand_path: PMO bundle J-2, item 2a (demand -> exactly one project; acceptance case A).
-- Mirror: db/sql/9670_pmo_demand_path.sql (kept byte-identical to prisma/migrations/9670_pmo_demand_path/migration.sql).
--
-- WHAT THIS ADDS. On main there is no demand object at all: intake, scoring and funding live only in the
-- unmerged PR #3863 (migration 9612, PMO-02). This migration is the path layer those PRs rebase onto
-- (merge order: J-1 first, then J-2, then #3863; the coordinator handles it):
--   1. The demand tables, copied verbatim from #3863 (migration 9612): pmo_demands, pmo_demand_scores,
--      pmo_funding_scenarios, the pmo_demand_code_seq sequence and the 'pmo.demand' settings seed
--      (five criteria, weights 30/25/20/15/10 adding to 100, no funding ceiling until one is set).
--      #3863's later migration is a no-op on these tables (CREATE TABLE IF NOT EXISTS, ON CONFLICT
--      DO NOTHING); its decide/score/submit functions are NOT copied here and stay #3863's.
--   2. pmo_demand_projects: the exactly-one link, demand -> project. A project is created by J-1's
--      projects table (migration 9643); until J-1 merges there is no projects table, so creation is
--      queued in pmo_demand_project_queue and drained by pmo_demand_project_drain() after J-1 lands.
--      project_id carries NO foreign key on purpose (the table does not exist on main yet).
--   3. The accept seam pmo_demand_accept(): scored -> accepted with the once-only guard (state +
--      FOR UPDATE + If-Match row_version), the minimum-score threshold (2f, migration 9675 enforces
--      it on every path), the funding ceiling, a reason and an audit row, and the requester notified
--      through notify_emit (not a raw INSERT). The project itself is created by ONE path only: the
--      AFTER UPDATE trigger on pmo_demands, so a decision through #3863's pmo_demand_decide creates
--      exactly the same one project as a decision through this seam.
--   4. Demand dedup: one open (submitted/scored) demand per site, requester and normalized title,
--      enforced by a partial unique index and pre-checked by pmo_demand_dedupe_check().
--   5. Intake capacity pre-check pmo_demand_intake_capacity(): the site exists, open demands for the
--      site stay below the configured cap, and funding headroom under the ceiling covers the request.
--      The people-capacity source (capacity_plan_state / #1550) is reported when a zero-argument
--      version exists and plugs in here at its merge; the check never fails for its absence.
-- DEPENDENCIES. J-1 (projects table, sites.project_id, default portfolio link); #3863 (decide/score/
-- submit functions rebase onto these tables). No behaviour change to old migrations.
-- RESET. pmo_demands, pmo_demand_scores and pmo_funding_scenarios are project data (DELETE, part
-- 'sites'); pmo_demand_projects and pmo_demand_project_queue are project data too (DELETE, 'sites').

SELECT set_config('app.region_ids', '*', true);

CREATE SEQUENCE IF NOT EXISTS pmo_demand_code_seq AS integer START WITH 1;

CREATE TABLE IF NOT EXISTS pmo_demands (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code             text NOT NULL UNIQUE,
  title            text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 200),
  description      text CHECK (description IS NULL OR char_length(description) <= 4000),
  site_id          uuid NOT NULL REFERENCES sites (id) ON UPDATE CASCADE,
  requested_by     uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  requested_amount numeric(19, 2) NOT NULL CHECK (requested_amount > 0),
  status           text NOT NULL DEFAULT 'submitted'
                   CHECK (status IN ('submitted', 'scored', 'accepted', 'deferred', 'rejected', 'withdrawn')),
  total_score      numeric(4, 2) CHECK (total_score IS NULL OR (total_score >= 0 AND total_score <= 5)),
  scored_at        timestamptz,
  decided_by       uuid REFERENCES users (id) ON UPDATE CASCADE,
  decided_at       timestamptz,
  decision_reason  text CHECK (decision_reason IS NULL OR char_length(decision_reason) BETWEEN 3 AND 1000),
  decision_source  text NOT NULL DEFAULT 'pmo_direct' CHECK (decision_source IN ('pmo_direct', 'governance_quorum')),
  governance_decision_id uuid,
  funding_amount   numeric(19, 2) CHECK (funding_amount IS NULL OR funding_amount >= 0),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  row_version      integer NOT NULL DEFAULT 1,
  CONSTRAINT pmo_demands_decided_pair CHECK ((status IN ('accepted', 'deferred', 'rejected', 'withdrawn')) = (decided_at IS NOT NULL)),
  CONSTRAINT pmo_demands_funding_pair CHECK ((status = 'accepted') = (funding_amount IS NOT NULL)),
  CONSTRAINT pmo_demands_score_pair CHECK ((status IN ('scored', 'accepted', 'deferred', 'rejected', 'withdrawn')) OR total_score IS NULL),
  CONSTRAINT pmo_demands_governance_pair CHECK ((decision_source = 'governance_quorum') = (governance_decision_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS pmo_demands_status ON pmo_demands (status, created_at DESC);
CREATE INDEX IF NOT EXISTS pmo_demands_site ON pmo_demands (site_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pmo_demands_requested_by ON pmo_demands (requested_by, created_at DESC);

CREATE TABLE IF NOT EXISTS pmo_demand_scores (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  demand_id        uuid NOT NULL REFERENCES pmo_demands (id) ON UPDATE CASCADE ON DELETE CASCADE,
  criterion_code   text NOT NULL CHECK (criterion_code ~ '^[a-z][a-z0-9_]{1,40}$'),
  weight           integer NOT NULL CHECK (weight BETWEEN 1 AND 100),
  score            integer NOT NULL CHECK (score BETWEEN 0 AND 5),
  scored_by        uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  scored_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pmo_demand_scores_one UNIQUE (demand_id, criterion_code)
);
CREATE INDEX IF NOT EXISTS pmo_demand_scores_demand ON pmo_demand_scores (demand_id);

CREATE TABLE IF NOT EXISTS pmo_funding_scenarios (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name             text NOT NULL UNIQUE CHECK (char_length(btrim(name)) BETWEEN 3 AND 120),
  funding_level    numeric(19, 2) NOT NULL CHECK (funding_level > 0),
  note             text CHECK (note IS NULL OR char_length(note) <= 1000),
  is_active        boolean NOT NULL DEFAULT true,
  created_by       uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  row_version      integer NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS pmo_funding_scenarios_active ON pmo_funding_scenarios (is_active, created_at DESC);

-- The PMO demand settings (Settings; System Admin writes; view with admin.settings). Defaults: the type starts at
-- controlling, five criteria whose weights add to 100, and no funding ceiling (null) until one is set.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.demand', '{"pmo_type": "controlling", "scoring_criteria": [{"code": "strategic_fit", "label_en": "Strategic fit", "label_ar": "الملاءمة الاستراتيجية", "weight": 30}, {"code": "value", "label_en": "Value and benefit", "label_ar": "القيمة والمنفعة", "weight": 25}, {"code": "readiness", "label_en": "Readiness to deliver", "label_ar": "الجاهزية للتنفيذ", "weight": 20}, {"code": "risk", "label_en": "Risk (low risk scores high)", "label_ar": "المخاطر (المخاطر المنخفضة تحصل على درجة أعلى)", "weight": 15}, {"code": "cost_efficiency", "label_en": "Cost efficiency", "label_ar": "كفاءة التكلفة", "weight": 10}], "funding_ceiling": null, "version": 1}'::jsonb,
        'PMO-02 (migration 9612): demand intake, scoring and funding settings. System Admin writes. The PMO type is a setting only and gates nothing.', now())
ON CONFLICT (key) DO NOTHING;

-- The exactly-one link: one demand creates exactly one project, and a project created from a demand
-- belongs to exactly that demand. project_id has NO foreign key: the projects table is J-1's (migration
-- 9643) and does not exist on main yet; the key is checked by the creation helper, never assumed.
CREATE TABLE IF NOT EXISTS public.pmo_demand_projects (
  demand_id  uuid PRIMARY KEY REFERENCES public.pmo_demands (id) ON DELETE CASCADE,
  project_id uuid NOT NULL UNIQUE,
  created_by uuid REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_demand_projects_project ON public.pmo_demand_projects (project_id);

-- Demands whose project could not be created yet (the projects table is not merged, or auto-create is
-- switched off): drained by pmo_demand_project_drain() once the project object lands.
CREATE TABLE IF NOT EXISTS public.pmo_demand_project_queue (
  demand_id    uuid PRIMARY KEY REFERENCES public.pmo_demands (id) ON DELETE CASCADE,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
  attempts     integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error   text,
  queued_at    timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS pmo_demand_project_queue_status ON public.pmo_demand_project_queue (status, queued_at);

-- Demand dedup, enforced: one open demand per site, requester and normalized title. A duplicate submit
-- is refused by the database itself, whatever path submits it.
CREATE UNIQUE INDEX IF NOT EXISTS pmo_demands_open_dedupe
  ON public.pmo_demands (site_id, requested_by, lower(btrim(title))) WHERE status IN ('submitted', 'scored');

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_demands', 'pmo_demand_scores', 'pmo_funding_scenarios',
                           'pmo_demand_projects', 'pmo_demand_project_queue'] LOOP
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
    FOREACH t IN ARRAY ARRAY['pmo_demands', 'pmo_demand_scores', 'pmo_funding_scenarios',
                             'pmo_demand_projects', 'pmo_demand_project_queue'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_demands TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_demand_scores TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_funding_scenarios TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_demand_projects TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_demand_project_queue TO pmis_reset_owner';
END $$;

-- The minimum weighted score an acceptance needs (item 2f; the enforcement trigger is migration 9675).
-- Default 3.00 out of 5; 0 disables the minimum (a score is still required to accept). A stored value
-- that cannot be read is never allowed to break an accept: it reads as the default.
CREATE OR REPLACE FUNCTION public.pmo_demand_min_score() RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v numeric;
BEGIN
  BEGIN
    SELECT (value ->> 'min_total_score')::numeric INTO v FROM public.settings WHERE key = 'pmo.demand';
  EXCEPTION WHEN OTHERS THEN v := NULL;
  END;
  RETURN coalesce(v, 3.00);
END $$;

-- The duplicate check, for the friendly answer before a submit: an open demand for the same site, the
-- same requester and the same normalized title.
CREATE OR REPLACE FUNCTION public.pmo_demand_dedupe_check(p_site_id uuid, p_title text, p_requested_by uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_demands%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.pmo_demands d
    WHERE d.site_id = p_site_id AND d.requested_by = p_requested_by
      AND lower(btrim(d.title)) = lower(btrim(p_title)) AND d.status IN ('submitted', 'scored')
    ORDER BY d.created_at DESC LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('duplicate', true, 'demand_id', r.id, 'code', r.code, 'status', r.status);
  END IF;
  RETURN jsonb_build_object('duplicate', false, 'demand_id', NULL::uuid, 'code', NULL::text, 'status', NULL::text);
END $$;

-- The intake capacity pre-check, before a demand is received: the site exists; open demands for the
-- site stay below the configured cap; funding headroom under the ceiling (when one is set) covers the
-- requested amount. The people-capacity source (capacity_plan_state / #1550) is reported when a
-- zero-argument version exists; the check never fails for its absence.
CREATE OR REPLACE FUNCTION public.pmo_demand_intake_capacity(p_site_id uuid, p_requested_amount numeric DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE max_open int; open_n int; ceiling numeric; committed numeric; headroom numeric; cap_source text;
BEGIN
  max_open := coalesce((SELECT (value -> 'demand' ->> 'intake_max_open_per_site')::int FROM public.settings WHERE key = 'pmo.path'), 5);
  IF NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site_id) THEN
    RETURN jsonb_build_object('ok', false, 'site_exists', false, 'reason', 'site_not_found');
  END IF;
  SELECT count(*)::int INTO open_n FROM public.pmo_demands WHERE site_id = p_site_id AND status IN ('submitted', 'scored');
  ceiling := (SELECT (value ->> 'funding_ceiling')::numeric FROM public.settings WHERE key = 'pmo.demand');
  IF ceiling IS NOT NULL THEN
    SELECT coalesce(sum(funding_amount), 0) INTO committed FROM public.pmo_demands WHERE status = 'accepted';
    headroom := ceiling - committed;
  END IF;
  cap_source := CASE WHEN to_regproc('public.capacity_plan_state()') IS NOT NULL THEN 'capacity_plan_state' ELSE 'none' END;
  RETURN jsonb_build_object(
    'ok', open_n < max_open AND (headroom IS NULL OR p_requested_amount IS NULL OR p_requested_amount <= headroom),
    'site_exists', true,
    'open_demands', open_n, 'max_open_per_site', max_open,
    'accepted_funding', coalesce(committed, 0), 'funding_ceiling', ceiling, 'funding_headroom', headroom,
    'capacity_source', cap_source);
END $$;

-- Creates exactly one project for a demand, and links it. The demand row is locked first, so two
-- callers serialize and the second finds the link already there. Returns NULL (and queues the demand)
-- when the projects table is not merged yet, or when auto-create is switched off; the queue is drained
-- by pmo_demand_project_drain(). The project insert and the portfolio/site links use dynamic SQL:
-- the projects table and the sites.project_id column are J-1's and do not exist on main yet.
CREATE OR REPLACE FUNCTION public.pmo_demand_create_project(p_demand_id uuid, p_actor uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.pmo_demands%ROWTYPE; pid uuid; code text; auto_create boolean; n int;
  has_project_col boolean;
BEGIN
  SELECT * INTO d FROM public.pmo_demands WHERE id = p_demand_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT project_id INTO pid FROM public.pmo_demand_projects WHERE demand_id = p_demand_id;
  IF FOUND THEN RETURN pid; END IF;
  auto_create := coalesce((SELECT (value -> 'demand' ->> 'auto_create')::boolean FROM public.settings WHERE key = 'pmo.path'), true);
  IF NOT auto_create THEN
    INSERT INTO public.pmo_demand_project_queue (demand_id, status) VALUES (p_demand_id, 'pending')
      ON CONFLICT (demand_id) DO NOTHING;
    RETURN NULL;
  END IF;
  IF to_regclass('public.projects') IS NULL THEN
    INSERT INTO public.pmo_demand_project_queue (demand_id, status) VALUES (p_demand_id, 'pending')
      ON CONFLICT (demand_id) DO NOTHING;
    RETURN NULL;
  END IF;
  code := CASE WHEN d.code LIKE 'PMO-D-%' THEN 'PMO-P-' || substr(d.code, 7)
               ELSE 'PMO-P-' || substr(p_demand_id::text, 1, 8) END;
  FOR n IN 0..2 LOOP
    BEGIN
      IF n = 0 THEN
        EXECUTE 'INSERT INTO public.projects (code, name_en, status, created_by) VALUES ($1, $2, ''draft'', $3) RETURNING id'
          INTO pid USING code, d.title, p_actor;
      ELSE
        EXECUTE 'INSERT INTO public.projects (code, name_en, status, created_by) VALUES ($1, $2, ''draft'', $3) RETURNING id'
          INTO pid USING code || '-' || substr(p_demand_id::text, 1, 8), d.title, p_actor;
      END IF;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF n = 2 THEN RAISE; END IF;
    END;
  END LOOP;
  INSERT INTO public.pmo_demand_projects (demand_id, project_id, created_by) VALUES (p_demand_id, pid, p_actor)
    ON CONFLICT (demand_id) DO NOTHING;
  SELECT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id') INTO has_project_col;
  IF has_project_col THEN
    EXECUTE 'UPDATE public.sites SET project_id = $1 WHERE id = $2 AND project_id IS NULL' USING pid, d.site_id;
  END IF;
  IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL AND to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    EXECUTE 'INSERT INTO public.pmo_portfolio_projects (portfolio_id, project_id, created_by)
             SELECT id, $1, $2 FROM public.pmo_portfolios WHERE is_default ORDER BY created_at LIMIT 1
             ON CONFLICT (project_id) DO NOTHING' USING pid, p_actor;
  END IF;
  PERFORM public.log_audit_write('pmo_demand_project_created', 'project', pid::text,
    jsonb_build_object('demand_id', p_demand_id),
    jsonb_build_object('demand_id', p_demand_id, 'code', code), 'Demand accepted: exactly one project.');
  RETURN pid;
END $$;

-- Drains the queue: creates the project of every pending demand now that the project object exists.
-- System Admin only. Returns how many were drained and how many are still queued.
CREATE OR REPLACE FUNCTION public.pmo_demand_project_drain() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; n int := 0; q int := 0; pid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF to_regclass('public.projects') IS NULL THEN
    RETURN jsonb_build_object('drained', 0,
      'still_queued', (SELECT count(*)::int FROM public.pmo_demand_project_queue WHERE status = 'pending'),
      'reason', 'projects_not_merged');
  END IF;
  FOR r IN SELECT demand_id FROM public.pmo_demand_project_queue WHERE status = 'pending' ORDER BY queued_at FOR UPDATE SKIP LOCKED LOOP
    BEGIN
      pid := public.pmo_demand_create_project(r.demand_id, public.app_actor());
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.pmo_demand_project_queue SET status = 'failed', attempts = attempts + 1, last_error = left(SQLERRM, 500),
        processed_at = now() WHERE demand_id = r.demand_id;
      q := q + 1;
      CONTINUE;
    END;
    IF pid IS NOT NULL THEN
      UPDATE public.pmo_demand_project_queue SET status = 'done', processed_at = now(), attempts = attempts + 1
        WHERE demand_id = r.demand_id;
      n := n + 1;
    ELSE
      UPDATE public.pmo_demand_project_queue SET attempts = attempts + 1 WHERE demand_id = r.demand_id;
      q := q + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('drained', n, 'still_queued', q);
END $$;

-- The one creation path: whenever a demand becomes accepted, by any door, exactly one project is
-- created for it (or queued when the project object is not merged yet). The trigger never swallows a
-- real creation error: a failed creation fails the accept loudly, so no accept ever lands without its
-- project. The automation registry is told, when it exists (migration 9672).
CREATE OR REPLACE FUNCTION public.pmo_demand_accept_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pid uuid;
BEGIN
  IF NEW.status IS DISTINCT FROM 'accepted' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_demand_projects WHERE demand_id = NEW.id) THEN RETURN NEW; END IF;
  pid := public.pmo_demand_create_project(NEW.id, public.app_actor());
  IF to_regproc('public.pmo_automation_emit(text,jsonb)') IS NOT NULL THEN
    BEGIN
      PERFORM public.pmo_automation_emit('demand_accepted', jsonb_build_object(
        'demand_id', NEW.id, 'project_id', pid, 'project_queued', pid IS NULL,
        'recipient_ids', jsonb_build_array(NEW.requested_by)));
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pmo_demand_accept_trg ON public.pmo_demands;
CREATE TRIGGER pmo_demand_accept_trg AFTER UPDATE OF status ON public.pmo_demands
  FOR EACH ROW WHEN (NEW.status = 'accepted' AND OLD.status IS DISTINCT FROM 'accepted')
  EXECUTE FUNCTION public.pmo_demand_accept_trg();
DROP TRIGGER IF EXISTS pmo_demand_accept_ins_trg ON public.pmo_demands;
CREATE TRIGGER pmo_demand_accept_ins_trg AFTER INSERT ON public.pmo_demands
  FOR EACH ROW WHEN (NEW.status = 'accepted')
  EXECUTE FUNCTION public.pmo_demand_accept_trg();

-- The accept seam (acceptance case A): scored -> accepted, with the once-only guard (state + FOR
-- UPDATE + If-Match row_version), the minimum-score threshold, the funding ceiling, a reason and an
-- audit row. The requester is notified through notify_emit (dedupe by title), never by a raw INSERT.
-- The project is created by the trigger above, so this seam and #3863's pmo_demand_decide create
-- exactly the same one project. #3863's decide must be rebased to route its own notification through
-- notify_emit the same way (see the bundle spec).
CREATE OR REPLACE FUNCTION public.pmo_demand_accept(p_id uuid, p_funding_amount numeric, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); d public.pmo_demands%ROWTYPE;
  why text := nullif(btrim(coalesce(p_reason, '')), '');
  ceiling numeric; committed numeric; min_score numeric; pid uuid; queued boolean := false;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'pmo demand accept: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF why IS NULL OR char_length(why) < 3 OR char_length(why) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.'))));
  END IF;
  SELECT * INTO d FROM public.pmo_demands WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The demand does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> d.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF d.status <> 'scored' OR d.total_score IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a scored demand can be accepted.'));
  END IF;
  min_score := public.pmo_demand_min_score();
  IF d.total_score < min_score THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/total_score', 'code', 'below_minimum', 'message', 'The weighted score is below the minimum ' || min_score::text || '.'))));
  END IF;
  IF p_funding_amount IS NULL OR p_funding_amount < 0 OR p_funding_amount > d.requested_amount THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/funding_amount', 'code', 'out_of_range', 'message', 'Funding is 0 up to the requested amount.'))));
  END IF;
  ceiling := (SELECT (s.value ->> 'funding_ceiling')::numeric FROM public.settings s WHERE s.key = 'pmo.demand');
  IF ceiling IS NOT NULL THEN
    SELECT coalesce(sum(funding_amount), 0) INTO committed FROM public.pmo_demands WHERE status = 'accepted' AND id <> p_id;
    IF committed + p_funding_amount > ceiling THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/funding_amount', 'code', 'invalid', 'message', 'The funding ceiling would be exceeded.'))));
    END IF;
  END IF;
  IF d.requested_by = a THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The requester may not decide an own demand.'));
  END IF;
  UPDATE public.pmo_demands SET status = 'accepted', decided_by = a, decided_at = now(), decision_reason = why,
    decision_source = 'pmo_direct', funding_amount = p_funding_amount,
    updated_at = clock_timestamp(), row_version = row_version + 1 WHERE id = p_id;
  SELECT project_id INTO pid FROM public.pmo_demand_projects WHERE demand_id = p_id;
  queued := pid IS NULL;
  PERFORM public.log_audit_write('pmo_demand_accepted', 'pmo_demand', p_id::text,
    jsonb_build_object('status', d.status),
    jsonb_build_object('status', 'accepted', 'funding_amount', p_funding_amount, 'project_id', pid, 'project_queued', queued), why);
  PERFORM public.notify_emit(ARRAY[d.requested_by], 'pmo_demand_accepted',
    left('Demand ' || d.code || ' accepted', 200),
    left('Your demand "' || d.title || '" was accepted with funding ' || p_funding_amount::text || '.' || E'\n' || why, 2000),
    '/pmo-demands', NULL, NULL, 'pmo', 'title', NULL);
  RETURN jsonb_build_object('id', p_id, 'status', 'accepted', 'row_version', d.row_version + 1,
    'project_id', pid, 'project_queued', queued, 'funding_amount', p_funding_amount);
END $$;

-- The project created from a demand, or the queue state when it is still waiting for the project object.
CREATE OR REPLACE FUNCTION public.pmo_demand_projects_json(p_demand uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE link public.pmo_demand_projects%ROWTYPE; q public.pmo_demand_project_queue%ROWTYPE; pj jsonb;
BEGIN
  SELECT * INTO link FROM public.pmo_demand_projects WHERE demand_id = p_demand;
  IF FOUND THEN
    IF to_regclass('public.projects') IS NOT NULL THEN
      EXECUTE 'SELECT jsonb_build_object(''id'', id, ''code'', code, ''name_en'', name_en, ''status'', status, ''row_version'', row_version)
               FROM public.projects WHERE id = $1' INTO pj USING link.project_id;
    END IF;
    RETURN jsonb_build_object('demand_id', p_demand, 'project_id', link.project_id,
      'project_queued', false, 'project', pj, 'created_at', link.created_at);
  END IF;
  SELECT * INTO q FROM public.pmo_demand_project_queue WHERE demand_id = p_demand;
  IF FOUND THEN
    RETURN jsonb_build_object('demand_id', p_demand, 'project_id', NULL::uuid,
      'project_queued', true, 'project', NULL::jsonb, 'queue_status', q.status,
      'queued_at', q.queued_at, 'attempts', q.attempts);
  END IF;
  RETURN jsonb_build_object('demand_id', p_demand, 'project_id', NULL::uuid,
    'project_queued', false, 'project', NULL::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_demand_min_score()', 'pmo_demand_dedupe_check(uuid,text,uuid)',
    'pmo_demand_intake_capacity(uuid,numeric)', 'pmo_demand_create_project(uuid,uuid)',
    'pmo_demand_project_drain()', 'pmo_demand_accept_trg()',
    'pmo_demand_accept(uuid,numeric,text,integer)', 'pmo_demand_projects_json(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_demand_min_score()', 'pmo_demand_dedupe_check(uuid,text,uuid)',
      'pmo_demand_intake_capacity(uuid,numeric)', 'pmo_demand_project_drain()',
      'pmo_demand_accept(uuid,numeric,text,integer)', 'pmo_demand_projects_json(uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset coverage (0361 pattern): the demand tables and the exactly-one link are project data
-- (DELETE, part 'sites'). The patch is idempotent: a table already in the plan is left alone, so
-- #3863's later patch (which adds the same three demand tables through its own anchor) is a no-op.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_demands''' IN def) = 0 THEN
    IF position('(''baseline_entries'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list anchor was not found'; END IF;
    EXECUTE replace(def, '(''baseline_entries'', ''delete''',
      '(''pmo_demands'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_demand_scores'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),
      (''pmo_funding_scenarios'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_demand_projects'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),
      (''pmo_demand_project_queue'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''baseline_entries'', ''delete''');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_path_demand_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('pmo_demands', 'pmo_demand_scores', 'pmo_funding_scenarios', 'pmo_demand_projects', 'pmo_demand_project_queue'),
          'doors', jsonb_build_array('pmo_demand_accept', 'pmo_demand_create_project', 'pmo_demand_project_drain', 'pmo_demand_dedupe_check', 'pmo_demand_intake_capacity', 'pmo_demand_min_score')),
        'PMO path: demand accepts into exactly one project, with dedup and an intake capacity pre-check (migration 9670).');
