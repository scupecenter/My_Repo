-- 4245_goals_record_pages: goals / OKR linkage + record-as-rich-page (registers review 2026-12-05, gap I-7; docs/plans/2026-12-05-goals-record-pages.md).
--
-- The review (§5.7 items 23, 26) found no goals layer and no free-form record page. Both are new; the pieces they sit on already exist:
-- dashboard goals are settings-based numeric targets (goals.service.ts) — this is the company OKR layer above them, not a replacement.
--   1. goals: a company goal (owner, period, optional parent, draft/active/closed). goal_key_results: one measurable result per goal
--      (count/sum/avg/pct, target, current recomputed from a source register by goal_key_result_refresh()). goal_links: a goal linked to
--      a project, a task or a record. goal_health(): weighted key-result progress (on_track >= 70%, at_risk >= 40%, else off_track).
--      goal_tree(): the whole hierarchy. A goal is created or edited by an admin or by its owner, with a reason and an audit entry.
--   2. record_pages: one free-form page per record (blocks: heading, paragraph, checklist, image, embed, divider; at most 200 blocks),
--      versioned. Written by an entry holder or an admin; read by anyone who may read the record. This is the record's own page — it is
--      not the FT-08 wiki (shared pages) and not FT-09 rich docs (documents), which are separate items.
-- Security (audit 2026-12-05): goal_tree and goal_health read through goal_can_read (restricted by default, company wide only by the Settings switch goals.visibility), goal_save keeps the owner when none is named and refuses a parent cycle, key results are edited only through their own goal, refresh is for the owner or an admin, record pages cap each block (20000 bytes) and the page (400000) and take http(s) addresses only.
-- No trigger added; no grant, role or permission key changes. Reset: goals tables 'keep', record_pages 'mixed' on the record entity.
-- Mirror: db/sql/4245_goals_record_pages.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.goals (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_en       text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 200),
  title_ar       text CHECK (title_ar IS NULL OR char_length(title_ar) BETWEEN 1 AND 200),
  owner_user_id  uuid REFERENCES public.users (id),
  period         text NOT NULL CHECK (period ~ '^\d{4}(-Q[1-4])?$'),
  parent_goal_id uuid REFERENCES public.goals (id),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'closed')),
  created_by     uuid REFERENCES public.users (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_goal_id IS NULL OR parent_goal_id <> id)
);

CREATE TABLE IF NOT EXISTS public.goal_key_results (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id         uuid NOT NULL REFERENCES public.goals (id) ON DELETE CASCADE,
  title_en        text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 200),
  title_ar        text CHECK (title_ar IS NULL OR char_length(title_ar) BETWEEN 1 AND 200),
  metric          text NOT NULL CHECK (metric IN ('count', 'sum', 'avg', 'pct')),
  target          numeric NOT NULL CHECK (target >= 0),
  current         numeric NOT NULL DEFAULT 0,
  source_register text,
  source_field    text,
  source_filter   jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS goal_key_results_goal ON public.goal_key_results (goal_id);

CREATE TABLE IF NOT EXISTS public.goal_links (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id    uuid NOT NULL REFERENCES public.goals (id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('project', 'task', 'record')),
  ref_id     uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (goal_id, kind, ref_id)
);
CREATE INDEX IF NOT EXISTS goal_links_ref ON public.goal_links (kind, ref_id);

CREATE TABLE IF NOT EXISTS public.record_pages (
  entity_id    uuid PRIMARY KEY,
  register_key text NOT NULL,
  blocks       jsonb NOT NULL DEFAULT '[]'::jsonb,
  version      integer NOT NULL DEFAULT 1,
  updated_by   uuid REFERENCES public.users (id),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.goals FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON public.goals;
CREATE POLICY rls_seed_write ON public.goals FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.goal_key_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.goal_key_results FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON public.goal_key_results;
CREATE POLICY rls_seed_write ON public.goal_key_results FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.goal_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.goal_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON public.goal_links;
CREATE POLICY rls_seed_write ON public.goal_links FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.record_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.record_pages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON public.record_pages;
CREATE POLICY rls_seed_write ON public.record_pages FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

CREATE OR REPLACE FUNCTION public.goal_may_edit(p_owner uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_actor_is_admin('settings', 'edit') OR p_owner = public.app_actor()
$$;

CREATE OR REPLACE FUNCTION public.goal_save(p_id uuid, p_title_en text, p_title_ar text, p_owner uuid, p_period text, p_parent uuid, p_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before jsonb; gid uuid; owner uuid := coalesce(p_owner, public.app_actor());
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  IF p_period IS NULL OR p_period !~ '^\d{4}(-Q[1-4])?$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/period', 'invalid', 'YYYY or YYYY-Qn.')));
  END IF;
  IF p_status NOT IN ('draft', 'active', 'closed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'draft, active or closed.')));
  END IF;
  IF p_parent IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.goals WHERE id = p_parent) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such parent goal.'));
  END IF;
  IF p_id IS NULL THEN
    IF NOT public.goal_may_edit(owner) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such goal.')); END IF;
    INSERT INTO public.goals (title_en, title_ar, owner_user_id, period, parent_goal_id, status, created_by)
    VALUES (btrim(p_title_en), nullif(btrim(coalesce(p_title_ar, '')), ''), owner, p_period, p_parent, p_status, public.app_actor()) RETURNING id INTO gid;
    PERFORM public.log_audit_write('goal_create', 'goal', gid::text, NULL, jsonb_build_object('title_en', btrim(p_title_en), 'period', p_period), btrim(p_reason));
  ELSE
    SELECT to_jsonb(x) INTO before FROM public.goals x WHERE x.id = p_id;
    IF before IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such goal.')); END IF;
    IF NOT public.goal_may_edit((before ->> 'owner_user_id')::uuid) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such goal.')); END IF;
    -- an update that names no owner keeps the owner it has (it never hands the goal to the person saving)
    owner := coalesce(p_owner, (before ->> 'owner_user_id')::uuid);
    IF p_parent IS NOT NULL AND (p_parent = p_id OR EXISTS (
        WITH RECURSIVE up AS (SELECT g.id, g.parent_goal_id, 1 AS d FROM public.goals g WHERE g.id = p_parent
          UNION ALL SELECT g.id, g.parent_goal_id, up.d + 1 FROM public.goals g JOIN up ON g.id = up.parent_goal_id WHERE up.d < 20)
        SELECT 1 FROM up WHERE up.id = p_id)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/parent', 'invalid', 'A goal cannot sit under itself or under one of its own sub-goals.')));
    END IF;
    UPDATE public.goals SET title_en = btrim(p_title_en), title_ar = nullif(btrim(coalesce(p_title_ar, '')), ''), owner_user_id = owner,
      period = p_period, parent_goal_id = p_parent, status = p_status, updated_at = now() WHERE id = p_id;
    PERFORM public.log_audit_write('goal_update', 'goal', p_id::text, before, jsonb_build_object('title_en', btrim(p_title_en), 'status', p_status), btrim(p_reason));
    gid := p_id;
  END IF;
  RETURN jsonb_build_object('id', gid);
END $$;

-- One measurable result of a goal. A source register/field, when given, must exist (and be a number field for sum/avg); a filter is
-- equality pairs on the record data. The current value is recomputed by goal_key_result_refresh(), never typed by hand.
CREATE OR REPLACE FUNCTION public.goal_key_result_save(p_id uuid, p_goal_id uuid, p_title_en text, p_title_ar text, p_metric text,
  p_target numeric, p_source_register text, p_source_field text, p_source_filter jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE g public.goals%ROWTYPE; before jsonb; kid uuid; ft text;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO g FROM public.goals WHERE id = p_goal_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such goal.')); END IF;
  IF NOT public.goal_may_edit(g.owner_user_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such goal.')); END IF;
  IF p_metric NOT IN ('count', 'sum', 'avg', 'pct') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/metric', 'invalid', 'count, sum, avg or pct.')));
  END IF;
  IF p_target IS NULL OR p_target < 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/target', 'invalid', 'A number, 0 or more.')));
  END IF;
  IF p_source_filter IS NOT NULL AND (jsonb_typeof(p_source_filter) <> 'object' OR octet_length(p_source_filter::text) > 2000) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/source_filter', 'invalid', 'An object of field values, 2000 bytes at most.')));
  END IF;
  IF p_source_register IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = p_source_register) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such register.'));
    END IF;
    IF p_source_field IS NOT NULL THEN
      SELECT field_type INTO ft FROM public.register_fields WHERE register_key = p_source_register AND code = p_source_field AND is_active;
      IF ft IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such field.')); END IF;
      IF p_metric IN ('sum', 'avg') AND ft <> 'number' THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/source_field', 'invalid', 'sum and avg need a number field.')));
      END IF;
    END IF;
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.goal_key_results (goal_id, title_en, title_ar, metric, target, source_register, source_field, source_filter)
    VALUES (p_goal_id, btrim(p_title_en), nullif(btrim(coalesce(p_title_ar, '')), ''), p_metric, p_target, p_source_register, p_source_field, coalesce(p_source_filter, '{}'::jsonb))
    RETURNING id INTO kid;
  ELSE
    SELECT to_jsonb(x) INTO before FROM public.goal_key_results x WHERE x.id = p_id;
    IF before IS NULL OR (before ->> 'goal_id')::uuid <> p_goal_id THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such key result.')); END IF;
    UPDATE public.goal_key_results SET title_en = btrim(p_title_en), title_ar = nullif(btrim(coalesce(p_title_ar, '')), ''), metric = p_metric,
      target = p_target, source_register = p_source_register, source_field = p_source_field, source_filter = coalesce(p_source_filter, '{}'::jsonb),
      updated_at = now() WHERE id = p_id;
    kid := p_id;
  END IF;
  RETURN jsonb_build_object('id', kid);
END $$;

-- Recompute one key result from its source register. count/pct count records (pct = the share matching the filter, 0-100); sum/avg read
-- the numeric field. Only current, non-voided records in regions the caller may read are counted.
CREATE OR REPLACE FUNCTION public.goal_key_result_refresh(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE kr public.goal_key_results%ROWTYPE; val numeric; total bigint;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO kr FROM public.goal_key_results WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such key result.')); END IF;
  IF NOT public.goal_may_edit((SELECT owner_user_id FROM public.goals WHERE id = kr.goal_id)) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such key result.'));
  END IF;
  IF kr.source_register IS NULL THEN RETURN jsonb_build_object('id', p_id, 'current', kr.current); END IF;
  IF kr.metric = 'count' THEN
    SELECT count(*) INTO val FROM public.register_records r WHERE r.register_key = kr.source_register AND r.is_current AND r.state <> 'voided'
      AND r.data @> kr.source_filter AND public.app_region_read(r.is_global, r.region_id);
  ELSIF kr.metric = 'pct' THEN
    SELECT count(*) INTO total FROM public.register_records r WHERE r.register_key = kr.source_register AND r.is_current AND r.state <> 'voided'
      AND public.app_region_read(r.is_global, r.region_id);
    SELECT count(*) INTO val FROM public.register_records r WHERE r.register_key = kr.source_register AND r.is_current AND r.state <> 'voided'
      AND r.data @> kr.source_filter AND public.app_region_read(r.is_global, r.region_id);
    val := CASE WHEN total = 0 THEN 0 ELSE val * 100.0 / total END;
  ELSIF kr.metric = 'sum' THEN
    SELECT coalesce(sum((r.data ->> kr.source_field)::numeric), 0) INTO val FROM public.register_records r
     WHERE r.register_key = kr.source_register AND r.is_current AND r.state <> 'voided' AND r.data @> kr.source_filter
       AND (r.data ->> kr.source_field) ~ '^-?\d+(\.\d+)?$' AND public.app_region_read(r.is_global, r.region_id);
  ELSE
    SELECT coalesce(avg((r.data ->> kr.source_field)::numeric), 0) INTO val FROM public.register_records r
     WHERE r.register_key = kr.source_register AND r.is_current AND r.state <> 'voided' AND r.data @> kr.source_filter
       AND (r.data ->> kr.source_field) ~ '^-?\d+(\.\d+)?$' AND public.app_region_read(r.is_global, r.region_id);
  END IF;
  UPDATE public.goal_key_results SET current = val, updated_at = now() WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'current', val);
END $$;

CREATE OR REPLACE FUNCTION public.goals_visibility_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'goals.visibility';
  RETURN jsonb_build_object('org_wide', coalesce(jsonb_typeof(v -> 'org_wide') = 'boolean' AND (v ->> 'org_wide')::boolean, false));
END $$;

CREATE OR REPLACE FUNCTION public.goal_can_read(p_goal uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_actor() IS NOT NULL AND (
    public.app_actor_is_admin('settings', 'edit')
    OR (public.goals_visibility_value() ->> 'org_wide')::boolean
    OR EXISTS (
      WITH RECURSIVE up AS (
        SELECT g.id, g.parent_goal_id, g.owner_user_id, 1 AS d FROM public.goals g WHERE g.id = p_goal
        UNION ALL SELECT g.id, g.parent_goal_id, g.owner_user_id, up.d + 1 FROM public.goals g JOIN up ON g.id = up.parent_goal_id WHERE up.d < 20)
      SELECT 1 FROM up WHERE up.owner_user_id = public.app_actor())
    OR EXISTS (
      WITH RECURSIVE down AS (
        SELECT g.id, g.owner_user_id, 1 AS d FROM public.goals g WHERE g.id = p_goal
        UNION ALL SELECT g.id, g.owner_user_id, down.d + 1 FROM public.goals g JOIN down ON g.parent_goal_id = down.id WHERE down.d < 20)
      SELECT 1 FROM down WHERE down.owner_user_id = public.app_actor()))
$$;

CREATE OR REPLACE FUNCTION public.goal_health(p_goal_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE prog numeric;
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'goal_health: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.goals WHERE id = p_goal_id) OR NOT public.goal_can_read(p_goal_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such goal.')); END IF;
  SELECT coalesce(avg(CASE WHEN target = 0 THEN CASE WHEN current > 0 THEN 1 ELSE 0 END ELSE least(current / target, 1) END), 0) * 100
    INTO prog FROM public.goal_key_results WHERE goal_id = p_goal_id;
  RETURN jsonb_build_object('id', p_goal_id, 'progress_pct', round(prog, 1),
    'status', CASE WHEN prog >= 70 THEN 'on_track' WHEN prog >= 40 THEN 'at_risk' ELSE 'off_track' END,
    'key_results', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'progress_pct',
        round(CASE WHEN target = 0 THEN CASE WHEN current > 0 THEN 100 ELSE 0 END ELSE least(current / target, 1) * 100 END, 1))), '[]'::jsonb)
      FROM public.goal_key_results WHERE goal_id = p_goal_id));
END $$;

CREATE OR REPLACE FUNCTION public.goal_tree() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (WITH RECURSIVE t AS (
    SELECT g.*, 1 AS depth FROM public.goals g WHERE g.parent_goal_id IS NULL
    UNION ALL
    SELECT g.*, t.depth + 1 FROM public.goals g JOIN t ON t.id = g.parent_goal_id WHERE t.depth < 20
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'title_en', title_en, 'title_ar', title_ar, 'owner_user_id', owner_user_id,
    'period', period, 'parent_goal_id', parent_goal_id, 'status', status) ORDER BY period, title_en), '[]'::jsonb) FROM t WHERE public.goal_can_read(t.id));
END $$;

CREATE OR REPLACE FUNCTION public.goal_link_save(p_goal_id uuid, p_kind text, p_ref_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE g public.goals%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO g FROM public.goals WHERE id = p_goal_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such goal.')); END IF;
  IF NOT public.goal_may_edit(g.owner_user_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such goal.')); END IF;
  IF p_kind NOT IN ('project', 'task', 'record') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'invalid', 'project, task or record.')));
  END IF;
  INSERT INTO public.goal_links (goal_id, kind, ref_id) VALUES (p_goal_id, p_kind, p_ref_id) ON CONFLICT (goal_id, kind, ref_id) DO NOTHING;
  RETURN jsonb_build_object('goal_id', p_goal_id, 'kind', p_kind, 'ref_id', p_ref_id);
END $$;

-- The record's own free-form page. At most 200 blocks; each block a known type. Written by an entry holder or an admin; read by anyone
-- who may read the record. The version only counts saves (no conflict check — the drawer saves the whole page at once).
CREATE OR REPLACE FUNCTION public.record_page_save(p_entity uuid, p_blocks jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec public.register_records%ROWTYPE; bad text; ver int;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO rec FROM public.register_records WHERE entity_id = p_entity AND is_current;
  IF NOT FOUND OR rec.state = 'voided' THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  IF NOT (public.app_actor_is_admin('settings', 'edit') OR rec.ball_in_court_user_id = public.app_actor()
      OR EXISTS (SELECT 1 FROM public.reg_entry_holders(rec.register_key, rec.region_id) e WHERE e.user_id = public.app_actor())) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.'));
  END IF;
  IF p_blocks IS NULL OR jsonb_typeof(p_blocks) <> 'array' OR jsonb_array_length(p_blocks) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/blocks', 'invalid', 'An array of at most 200 blocks.')));
  END IF;
  SELECT b ->> 'type' INTO bad FROM jsonb_array_elements(p_blocks) b
   WHERE (b ->> 'type') NOT IN ('heading', 'paragraph', 'checklist', 'image', 'embed', 'divider') LIMIT 1;
  IF bad IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/blocks', 'invalid', 'Unknown block type: ' || bad)));
  END IF;
  IF octet_length(p_blocks::text) > 400000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/blocks', 'too_large', 'The page is too large (400000 bytes at most).')));
  END IF;
  SELECT 'x' INTO bad FROM jsonb_array_elements(p_blocks) b WHERE jsonb_typeof(b) <> 'object' OR octet_length(b::text) > 20000 LIMIT 1;
  IF bad IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/blocks', 'too_large', 'A block is an object of 20000 bytes at most.')));
  END IF;
  SELECT 'x' INTO bad FROM jsonb_array_elements(p_blocks) b
   WHERE b ? 'url' AND (jsonb_typeof(b -> 'url') <> 'string' OR (b ->> 'url') !~* '^https?://') LIMIT 1;
  IF bad IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/blocks', 'invalid', 'A block address starts with http:// or https://.')));
  END IF;
  INSERT INTO public.record_pages (entity_id, register_key, blocks, version, updated_by)
  VALUES (p_entity, rec.register_key, p_blocks, 1, public.app_actor())
  ON CONFLICT (entity_id) DO UPDATE SET blocks = EXCLUDED.blocks, version = public.record_pages.version + 1, updated_by = EXCLUDED.updated_by, updated_at = now()
  RETURNING version INTO ver;
  RETURN jsonb_build_object('entity_id', p_entity, 'version', ver);
END $$;

CREATE OR REPLACE FUNCTION public.record_page_get(p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec public.register_records%ROWTYPE; pg public.record_pages%ROWTYPE;
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'record_page_get: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO rec FROM public.register_records WHERE entity_id = p_entity AND is_current;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  IF NOT public.app_region_read(rec.is_global, rec.region_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  SELECT * INTO pg FROM public.record_pages WHERE entity_id = p_entity;
  RETURN jsonb_build_object('entity_id', p_entity, 'blocks', coalesce(pg.blocks, '[]'::jsonb), 'version', coalesce(pg.version, 0));
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who reads a goal. Default restricted: an admin, the owner of the goal, the owner of any goal above it (the parent chain, who sees the sub-goals under them)
-- and the owner of any goal below it (who sees the path up to their own). The whole company reads every goal only when a System Admin switches
-- goals.visibility.org_wide on (Settings, reason, If-Match, audited). Changed only through admin_set_goals_visibility.
-- ---------------------------------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON public.settings TO pmis_definer;
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('goals.visibility', '{"org_wide": false}'::jsonb, 'I-7 (4245): who reads goals (restricted by default). Changed only through admin_set_goals_visibility.', now())
ON CONFLICT (key) DO NOTHING;
DROP TRIGGER IF EXISTS b_settings_goals_visibility ON public.settings;
DROP TRIGGER IF EXISTS b_settings_goals_visibility_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_goals_visibility_delete ON public.settings;
CREATE TRIGGER b_settings_goals_visibility BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'goals.visibility') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_goals_visibility_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'goals.visibility' OR NEW.key = 'goals.visibility') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_goals_visibility_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'goals.visibility') EXECUTE FUNCTION public.settings_guarded_keys();

CREATE OR REPLACE FUNCTION public.goals_visibility_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'goals.visibility';
  RETURN public.goals_visibility_value() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('goals.visibility'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_goals_visibility(p_org_wide boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before jsonb; clean jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes who reads goals.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_org_wide IS NULL THEN PERFORM public.wfe_err1('/org_wide', 'required', 'Say whether every goal is read company wide.'); END IF;
  clean := jsonb_build_object('org_wide', p_org_wide);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('goals.visibility', '{"org_wide": false}'::jsonb, 'I-7 (4245): who reads goals (restricted by default). Changed only through admin_set_goals_visibility.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'goals.visibility' FOR UPDATE;
  cur := public.goals_visibility_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.goals_visibility_value();
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already who reads goals.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'goals.visibility';
  res := public.goals_visibility_state();
  PERFORM public.log_audit_write('goals_visibility_update', 'setting', 'goals.visibility', before, clean, btrim(p_reason));
  RETURN res;
END $$;

-- data reset (0152): goals are company configuration (keep); a record's page is kept only when the record is kept (the plan rows are (tbl, action, part, parts_expr) since 0152; the mixed list anchor is its closing line).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''goals''' IN def) = 0 THEN
    IF position('(''workflow_definitions'', ''keep'')' IN def) > 0 THEN
      def := replace(def, '(''workflow_definitions'', ''keep'')', '(''workflow_definitions'', ''keep''), (''goals'', ''keep''), (''goal_key_results'', ''keep''), (''goal_links'', ''keep'')');
    ELSIF position('''departments'', ''pmis_context_keys'',' IN def) > 0 THEN
      def := replace(def, '''departments'', ''pmis_context_keys'',', '''departments'', ''pmis_context_keys'', ''goals'', ''goal_key_results'', ''goal_links'',');
    ELSE RAISE EXCEPTION 'data_reset_plan: the keep anchor was not found'; END IF;
  END IF;
  IF position('''record_pages''' IN def) = 0 THEN
    IF position('  ) m(tbl, action, part, parts_expr)' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the mixed list anchor was not found'; END IF;
    def := replace(def, '  ) m(tbl, action, part, parts_expr)',
      E',\n    (''record_pages'', ''mixed'', ''*'',\n     ''CASE WHEN EXISTS (SELECT 1 FROM pg_temp.reset_ent e WHERE e.entity_id = t.entity_id AND e.kept) THEN ''''{}''''::text[]''\n     '' ELSE coalesce((SELECT e.parts FROM pg_temp.reset_ent e WHERE e.entity_id = t.entity_id), ARRAY[''''sites'''']) END'')\n  ) m(tbl, action, part, parts_expr)');
  END IF;
  EXECUTE def;
END $$;

-- The delete order of data_reset_core lists every table once (children before parents); record_pages has no child and no parent, so it goes before the documents. Patched in place (idempotent, 0255 pattern).
DO $$
DECLARE def text; marker text := '''document_files'', ''document_record_snapshots'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('record_pages' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the delete order anchor was not found'; END IF;
    EXECUTE replace(def, marker, '''record_pages'', ' || marker);
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.goals, public.goal_key_results, public.goal_links TO pmis_reset_owner;
GRANT SELECT, DELETE ON public.record_pages TO pmis_reset_owner;
ALTER TABLE public.goals OWNER TO pmis_definer;
ALTER TABLE public.goal_key_results OWNER TO pmis_definer;
ALTER TABLE public.goal_links OWNER TO pmis_definer;
ALTER TABLE public.record_pages OWNER TO pmis_definer;
REVOKE ALL ON public.goals, public.goal_key_results, public.goal_links, public.record_pages FROM PUBLIC;
GRANT SELECT ON public.goals, public.goal_key_results, public.goal_links, public.record_pages TO pmis_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.goals, public.goal_key_results, public.goal_links, public.record_pages TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN REVOKE ALL ON public.goals, public.goal_key_results, public.goal_links, public.record_pages FROM pmis_app; END IF;
END $$;
GRANT SELECT ON public.register_records, public.register_fields, public.register_definitions TO pmis_definer;
DO $$
BEGIN
  ALTER FUNCTION public.goal_may_edit(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.goal_save(uuid, text, text, uuid, text, uuid, text, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.goal_key_result_save(uuid, uuid, text, text, text, numeric, text, text, jsonb, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.goal_key_result_refresh(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.goal_health(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.goal_tree() OWNER TO pmis_definer;
  ALTER FUNCTION public.goal_link_save(uuid, text, uuid, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_page_save(uuid, jsonb, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_page_get(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.goals_visibility_value() OWNER TO pmis_definer;
  ALTER FUNCTION public.goals_visibility_state() OWNER TO pmis_definer;
  ALTER FUNCTION public.admin_set_goals_visibility(boolean, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION public.goal_can_read(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.goals_visibility_value(), public.goals_visibility_state(), public.admin_set_goals_visibility(boolean, text, integer), public.goal_can_read(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.goals_visibility_value(), public.goals_visibility_state(), public.admin_set_goals_visibility(boolean, text, integer), public.goal_can_read(uuid) TO pmis_definer;
  REVOKE ALL ON FUNCTION public.goal_may_edit(uuid), public.goal_save(uuid, text, text, uuid, text, uuid, text, text),
    public.goal_key_result_save(uuid, uuid, text, text, text, numeric, text, text, jsonb, text), public.goal_key_result_refresh(uuid),
    public.goal_health(uuid), public.goal_tree(), public.goal_link_save(uuid, text, uuid, text),
    public.record_page_save(uuid, jsonb, text), public.record_page_get(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.goal_may_edit(uuid), public.goal_save(uuid, text, text, uuid, text, uuid, text, text),
    public.goal_key_result_save(uuid, uuid, text, text, text, numeric, text, text, jsonb, text), public.goal_key_result_refresh(uuid),
    public.goal_health(uuid), public.goal_tree(), public.goal_link_save(uuid, text, uuid, text),
    public.record_page_save(uuid, jsonb, text), public.record_page_get(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.goals_visibility_state(), public.admin_set_goals_visibility(boolean, text, integer), public.goal_can_read(uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.goal_save(uuid, text, text, uuid, text, uuid, text, text),
      public.goal_key_result_save(uuid, uuid, text, text, text, numeric, text, text, jsonb, text), public.goal_key_result_refresh(uuid),
      public.goal_health(uuid), public.goal_tree(), public.goal_link_save(uuid, text, uuid, text),
      public.record_page_save(uuid, jsonb, text), public.record_page_get(uuid) TO pmis_app;
  END IF;
END $$;
