-- 202701021555_goals_read_api: the read side the Goals screen needs on top of 4245 (I-7 slice: REST + web). Mirror: apps/api/prisma/migrations/202701021555_goals_read_api/migration.sql (byte-identical).
-- SAFE TO REPEAT. Additive: two read functions, no table, no grant on a table, no permission change. The tables stay closed to the app role (functions only).
--   goal_overview() : every goal with its owner name, progress, health status and counts of key results and links (one query, no N+1).
--   goal_detail(id) : one goal with its key results (with progress), its links and its health.
-- Same visibility as goal_tree() and goal_health() of 4245 (goal_can_read: restricted by default, company wide with the goals.visibility switch); writes stay in goal_save / goal_key_result_save / goal_link_save.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.goal_overview() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(x.j ORDER BY x.period, x.title_en), '[]'::jsonb) FROM (
    SELECT g.period, g.title_en, jsonb_build_object('id', g.id, 'title_en', g.title_en, 'title_ar', g.title_ar, 'owner_user_id', g.owner_user_id,
      'owner_name', (SELECT u.display_name FROM public.users u WHERE u.id = g.owner_user_id), 'period', g.period, 'parent_goal_id', g.parent_goal_id, 'status', g.status,
      'progress_pct', round(coalesce((SELECT avg(CASE WHEN k.target = 0 THEN CASE WHEN k.current > 0 THEN 1 ELSE 0 END ELSE least(k.current / k.target, 1) END) FROM public.goal_key_results k WHERE k.goal_id = g.id), 0) * 100, 1),
      'health', CASE WHEN NOT EXISTS (SELECT 1 FROM public.goal_key_results k WHERE k.goal_id = g.id) THEN 'no_results'
                     ELSE (SELECT CASE WHEN p >= 70 THEN 'on_track' WHEN p >= 40 THEN 'at_risk' ELSE 'off_track' END FROM (SELECT avg(CASE WHEN k.target = 0 THEN CASE WHEN k.current > 0 THEN 1 ELSE 0 END ELSE least(k.current / k.target, 1) END) * 100 AS p FROM public.goal_key_results k WHERE k.goal_id = g.id) s) END,
      'key_results', (SELECT count(*) FROM public.goal_key_results k WHERE k.goal_id = g.id), 'links', (SELECT count(*) FROM public.goal_links l WHERE l.goal_id = g.id)) AS j
    FROM public.goals g WHERE public.goal_can_read(g.id)) x
$$;

CREATE OR REPLACE FUNCTION public.goal_detail(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE g public.goals%ROWTYPE;
BEGIN
  SELECT * INTO g FROM public.goals WHERE id = p_id;
  IF NOT FOUND OR NOT public.goal_can_read(p_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such goal.')); END IF;
  RETURN jsonb_build_object('id', g.id, 'title_en', g.title_en, 'title_ar', g.title_ar, 'owner_user_id', g.owner_user_id,
    'owner_name', (SELECT u.display_name FROM public.users u WHERE u.id = g.owner_user_id), 'period', g.period, 'parent_goal_id', g.parent_goal_id, 'status', g.status,
    'can_edit', coalesce(public.goal_may_edit(g.owner_user_id), false), 'health', public.goal_health(p_id),
    'key_results', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'title_en', k.title_en, 'title_ar', k.title_ar, 'metric', k.metric, 'target', k.target, 'current', k.current,
        'source_register', k.source_register, 'source_field', k.source_field, 'source_filter', k.source_filter, 'updated_at', k.updated_at,
        'progress_pct', round(CASE WHEN k.target = 0 THEN CASE WHEN k.current > 0 THEN 100 ELSE 0 END ELSE least(k.current / k.target, 1) * 100 END, 1)) ORDER BY k.updated_at, k.id), '[]'::jsonb)
      FROM public.goal_key_results k WHERE k.goal_id = p_id),
    'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'ref_id', l.ref_id) ORDER BY l.created_at, l.id), '[]'::jsonb) FROM public.goal_links l WHERE l.goal_id = p_id));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['goal_overview()', 'goal_detail(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f); END IF;
  END LOOP;
END $$;

-- The Goals screen in the side menu (My Work): its key in the catalogue that validates a saved menu layout (0081).
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('goals', 'work', 6, '4228')
ON CONFLICT (key) DO NOTHING;
