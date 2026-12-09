-- Delay attribution: late working days per step, per region and per contractor (new keys by_step, by_region, by_contractor).
-- Additive: the existing keys are unchanged. Same counting rules as the scorecard rows (suspended days are out). A step is the stage code of the late task.
DO $$
DECLARE def text; marker text := E'    ''items'', coalesce((SELECT jsonb_agg(jsonb_build_object(''party'', g.party,';
BEGIN
  def := pg_get_functiondef('public.dash_sec_delay(date)'::regprocedure);
  IF position('by_contractor' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'dash_sec_delay() has no items anchor to patch'; END IF;
    EXECUTE replace(def, marker, E'    ''by_step'', coalesce((SELECT jsonb_agg(jsonb_build_object(''step'', x.stage_code, ''late_tasks'', x.n, ''late_working_days'', x.wd, ''unattributed_working_days'', x.un,
        ''share_pct'', round(x.wd * 100.0 / nullif(tot.wd, 0), 2)) ORDER BY x.wd DESC, x.stage_code)
        FROM (SELECT t.stage_code, count(DISTINCT k.task_id) AS n, sum(k.wd) AS wd, coalesce(sum(k.wd) FILTER (WHERE k.kind = ''unattributed''), 0) AS un
              FROM keyed k JOIN _dtask t ON t.id = k.task_id WHERE NOT k.suspended GROUP BY t.stage_code) x), ''[]''::jsonb),
    ''by_region'', coalesce((SELECT jsonb_agg(jsonb_build_object(''region_id'', x.region_id, ''late_tasks'', x.n, ''late_working_days'', x.wd, ''unattributed_working_days'', x.un,
        ''share_pct'', round(x.wd * 100.0 / nullif(tot.wd, 0), 2)) ORDER BY x.wd DESC, x.region_id)
        FROM (SELECT t.region_id, count(DISTINCT k.task_id) AS n, sum(k.wd) AS wd, coalesce(sum(k.wd) FILTER (WHERE k.kind = ''unattributed''), 0) AS un
              FROM keyed k JOIN _dtask t ON t.id = k.task_id WHERE NOT k.suspended GROUP BY t.region_id) x), ''[]''::jsonb),
    ''by_contractor'', coalesce((SELECT jsonb_agg(jsonb_build_object(''party'', coalesce(g.sparty, g.party), ''external_party_id'', coalesce(g.sext, g.external_party_id), ''kind'', g.kind,
        ''late_tasks'', g.late_tasks, ''late_working_days'', g.wd, ''share_pct'', round(g.wd * 100.0 / nullif(tot.wd, 0), 2)) ORDER BY g.wd DESC, g.pkey)
        FROM g WHERE g.ptype = ''contractor'' OR g.period_party = ''contractor'' OR (g.kind = ''unattributed'' AND g.stype = ''contractor'')), ''[]''::jsonb),
' || marker);
  END IF;
END $$;
