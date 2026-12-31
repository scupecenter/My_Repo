-- 202612312318_feat24_schedule_exchange (FEAT-24): schedule exchange and
-- schedule quality check. MS Project XML and Primavera XER import into
-- schedule_exchanges with their lines, through preview and approval,
-- then apply into rollout_plan_lines and pmo_wbs_dependencies where the
-- WBS nodes exist. Export reads the exchange lines or a rollout plan.
-- Quality findings (missing logic, open ends, negative float, long
-- tasks, hard dates, late unfinished tasks) and the score are stored
-- per check; contractor and internal plans compare in the API rules.
-- Settings schedule.exchange OFF by default; roles PLANNER, PMO_MANAGER.
-- Depends: none (rollout plan and WBS tables are reused when present).
-- Mirror: apps/api/prisma/migrations/202612312318_feat24_schedule_exchange/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.schedule_exchanges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  plan_id uuid,
  format text NOT NULL CHECK (format IN ('mspdi','xer')),
  direction text NOT NULL DEFAULT 'import'
    CHECK (direction IN ('import','export')),
  file_name text NOT NULL DEFAULT '',
  content_hash text NOT NULL DEFAULT '',
  task_count int NOT NULL DEFAULT 0,
  state text NOT NULL DEFAULT 'preview'
    CHECK (state IN ('preview','approved','applied','rejected')),
  quality jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(quality) = 'object'),
  score int CHECK (score IS NULL OR score BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.schedule_exchange_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exchange_id uuid NOT NULL REFERENCES public.schedule_exchanges(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  name text NOT NULL DEFAULT '',
  start_date date, finish_date date,
  duration_days int NOT NULL DEFAULT 0 CHECK (duration_days >= 0),
  predecessors jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(predecessors) = 'array'),
  constraint_kind text,
  is_milestone boolean NOT NULL DEFAULT false,
  percent_complete numeric NOT NULL DEFAULT 0
    CHECK (percent_complete BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (exchange_id, external_id));
CREATE TABLE IF NOT EXISTS public.schedule_quality_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exchange_id uuid NOT NULL REFERENCES public.schedule_exchanges(id) ON DELETE CASCADE,
  score int NOT NULL CHECK (score BETWEEN 0 AND 100),
  findings jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(findings) = 'array'),
  checked_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());

CREATE OR REPLACE FUNCTION public.schedule_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('schedule.exchange');
BEGIN
  RETURN '{"enabled":false,"long_task_days":44,"roles":["PLANNER","PMO_MANAGER"]}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.schedule_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.schedule_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

-- Preview: the API parses MSPDI/XER and computes quality; the lines and
-- the check are stored for approval before anything is applied.
CREATE OR REPLACE FUNCTION public.schedule_exchange_preview(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: planning door, audited.
DECLARE v_id uuid; v_line jsonb;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.schedule_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.schedule_exchanges
    (code, plan_id, format, direction, file_name, content_hash, task_count,
     state, quality, score)
  VALUES (coalesce(p ->> 'code', 'SCH-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    nullif(p ->> 'plan_id','')::uuid, coalesce(p ->> 'format','mspdi'),
    coalesce(p ->> 'direction','import'), coalesce(p ->> 'file_name',''),
    coalesce(p ->> 'content_hash',''),
    jsonb_array_length(coalesce(p -> 'tasks','[]'::jsonb)),
    'preview', coalesce(p -> 'quality','{}'::jsonb),
    nullif(p -> 'quality' ->> 'score','')::int)
  ON CONFLICT (code) DO UPDATE SET plan_id = EXCLUDED.plan_id,
    format = EXCLUDED.format, file_name = EXCLUDED.file_name,
    content_hash = EXCLUDED.content_hash, task_count = EXCLUDED.task_count,
    state = 'preview', quality = EXCLUDED.quality, score = EXCLUDED.score,
    updated_at = now()
  RETURNING id INTO v_id;
  DELETE FROM public.schedule_exchange_lines WHERE exchange_id = v_id;
  FOR v_line IN SELECT value FROM jsonb_array_elements(
      coalesce(p -> 'tasks','[]'::jsonb)) LOOP
    INSERT INTO public.schedule_exchange_lines
      (exchange_id, external_id, name, start_date, finish_date, duration_days,
       predecessors, constraint_kind, is_milestone, percent_complete)
    VALUES (v_id, v_line ->> 'externalId', coalesce(v_line ->> 'name',''),
      nullif(v_line ->> 'start','')::date, nullif(v_line ->> 'finish','')::date,
      coalesce((v_line ->> 'durationDays')::int, 0),
      coalesce(v_line -> 'predecessors','[]'::jsonb),
      v_line ->> 'constraintKind',
      coalesce((v_line ->> 'isMilestone')::boolean, false),
      coalesce((v_line ->> 'percentComplete')::numeric, 0))
    ON CONFLICT (exchange_id, external_id) DO NOTHING;
  END LOOP;
  INSERT INTO public.schedule_quality_checks (exchange_id, score, findings)
  VALUES (v_id, coalesce((p -> 'quality' ->> 'score')::int, 0),
    coalesce(p -> 'quality' -> 'findings','[]'::jsonb));
  RETURN public.schedule_exchange_json(v_id);
END $$;

CREATE OR REPLACE FUNCTION public.schedule_exchange_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN (SELECT to_jsonb(x) || jsonb_build_object('lines',
      coalesce((SELECT jsonb_agg(jsonb_build_object(
          'externalId', l.external_id, 'name', l.name,
          'start', l.start_date, 'finish', l.finish_date,
          'durationDays', l.duration_days, 'predecessors', l.predecessors,
          'constraintKind', l.constraint_kind, 'isMilestone', l.is_milestone,
          'percentComplete', l.percent_complete) ORDER BY l.external_id)
        FROM public.schedule_exchange_lines l WHERE l.exchange_id = x.id),
        '[]'::jsonb))
    FROM public.schedule_exchanges x WHERE x.id = p_id);
END $$;

-- Approval applies the preview into rollout_plan_lines (when a plan is
-- named) and into pmo_wbs_dependencies where matching WBS nodes exist.
CREATE OR REPLACE FUNCTION public.schedule_exchange_decide(
  p_id uuid, p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: planning door, audited.
DECLARE v_plan uuid; v_state text; v_offset int := 0; v_applied int := 0;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.schedule_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT plan_id, state INTO v_plan, v_state
    FROM public.schedule_exchanges WHERE id = p_id;
  IF v_state IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce(p ->> 'decision','approve') = 'reject' THEN
    UPDATE public.schedule_exchanges SET state = 'rejected', updated_at = now()
     WHERE id = p_id;
    RETURN public.schedule_exchange_json(p_id);
  END IF;
  IF v_plan IS NOT NULL AND to_regclass('public.rollout_plan_lines') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(max(line_no),0) FROM public.rollout_plan_lines WHERE plan_id = $1'
      INTO v_offset USING v_plan;
    EXECUTE $q$
      INSERT INTO public.rollout_plan_lines
        (plan_id, line_no, site_code, activity_code, activity_name_en,
         planned_start, planned_finish, duration_days,
         predecessor_activity_codes, occurrence_key)
      SELECT $1, $2 + row_number() OVER (ORDER BY l.external_id),
        coalesce(nullif($3,''),'SCHEDULE'),
        left(regexp_replace(l.external_id, '[^A-Za-z0-9._-]', '-', 'g'), 60),
        left(l.name, 200), l.start_date, l.finish_date,
        greatest(l.duration_days, 1), l.predecessors,
        'schedule-exchange:' || l.exchange_id::text || ':' || l.external_id
      FROM public.schedule_exchange_lines l WHERE l.exchange_id = $4
      ON CONFLICT (occurrence_key) DO NOTHING
    $q$ USING v_plan, v_offset, p ->> 'site_code', p_id;
    GET DIAGNOSTICS v_applied = ROW_COUNT;
  END IF;
  IF to_regclass('public.pmo_wbs_dependencies') IS NOT NULL
     AND to_regclass('public.pmo_wbs_nodes') IS NOT NULL THEN
    EXECUTE $q$
      INSERT INTO public.pmo_wbs_dependencies
        (from_node_id, to_node_id, kind, lag_days, created_by, updated_by)
      SELECT pred.id, node.id, 'FS', 0,
        (SELECT id FROM public.users ORDER BY created_at LIMIT 1),
        (SELECT id FROM public.users ORDER BY created_at LIMIT 1)
      FROM public.schedule_exchange_lines l
      CROSS JOIN LATERAL jsonb_array_elements_text(l.predecessors) AS pp(pred_id)
      JOIN public.pmo_wbs_nodes node ON node.code = l.external_id
      JOIN public.pmo_wbs_nodes pred ON pred.code = pp.pred_id
      WHERE l.exchange_id = $1
        AND NOT EXISTS (SELECT 1 FROM public.pmo_wbs_dependencies d
          WHERE d.from_node_id = pred.id AND d.to_node_id = node.id
            AND d.removed_at IS NULL)
    $q$ USING p_id;
  END IF;
  UPDATE public.schedule_exchanges
     SET state = CASE WHEN v_plan IS NULL THEN 'approved' ELSE 'applied' END,
         updated_at = now()
   WHERE id = p_id;
  RETURN public.schedule_exchange_json(p_id)
    || jsonb_build_object('applied_lines', v_applied);
END $$;

CREATE OR REPLACE FUNCTION public.schedule_dashboard_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: planning door.
BEGIN
  PERFORM public.schedule_gate(false);
  RETURN jsonb_build_object(
    'exchanges', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM public.schedule_exchanges x), '[]'::jsonb),
    'quality_checks', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.checked_at DESC)
      FROM public.schedule_quality_checks x), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'exchanges', (SELECT count(*) FROM public.schedule_exchanges),
      'applied', (SELECT count(*) FROM public.schedule_exchanges
        WHERE state = 'applied'),
      'average_score', (SELECT coalesce(round(avg(score)),0)
        FROM public.schedule_exchanges WHERE score IS NOT NULL)));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['schedule_exchanges','schedule_exchange_lines','schedule_quality_checks'] LOOP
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
  ('schedule.exchange','planning','object',
   '{"enabled":false,"long_task_days":44,"roles":["PLANNER","PMO_MANAGER"]}'::jsonb,
   NULL,'/settings/planning/schedule-exchange',
   'Schedule exchange long-task threshold and planner roles.',
   '202612312318 FEAT-24',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"planning/schedule-exchange","label_en":"Schedule exchange","label_ar":"تبادل الجداول","order":51}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/pmo","en":"PMO","ar":"مكتب إدارة المشاريع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['schedule_cfg()','schedule_gate(boolean)','schedule_exchange_preview(jsonb,text)','schedule_exchange_json(uuid)','schedule_exchange_decide(uuid,jsonb,text)','schedule_dashboard_json()'] LOOP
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
