-- Demo and test data generator (fictional data only). Source of truth for the shape: db/seed-plan.md ("Synthetic users", "Synthetic sites").
-- Run as the superuser against a scratch or demo database built from every migration, never against production (seed.mjs refuses).
-- demo_seed(p_sites): idempotent, deterministic (no random(): every value comes from the row number), safe to re-run.
--   * users DEMO-U01..U20 (employee ids 1001..1020, emails at the reserved domain example.test), skipped when present
--   * p_sites sites DEMO-<region>-<nnnn> over the 7 regions with the plan's region split, scenario mix, scope flags and progress mix
--     (15% not started, 60% in progress, 10% on hold, 12% completed, 3% cancelled), every task of workflow v1 with dates from the
--     site's progress, baselines, document slots of the open tasks
--   * registers: issues (a part linked to a risk, risk_entity_id), risks (Identified, Mitigating, Materialized), a weekly status
--     update per region and, when the site link of migration 4230 exists, per site
-- Triggers are off while it loads (the calculation layer is not under test, as in apps/api/test/dash-seed.sql). Dates are relative to
-- cal_today(). Re-running adds nothing: a site, user or register row that exists by its natural key is left alone.
DROP FUNCTION IF EXISTS demo_seed(integer);
CREATE OR REPLACE FUNCTION demo_seed(p_sites integer DEFAULT 150) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  wf uuid; bv uuid; today date := cal_today(); i integer; seq integer; lvl integer; reg integer; sid uuid; code_ text; ver integer;
  party uuid; scen text; ov text; n_sites integer := 0; n_users integer := 0; n_issues integer := 0; n_risks integer := 0; n_status integer := 0;
  rid uuid; admin_id uuid; has_site_link boolean; prefix text[] := ARRAY['TRP', 'BNG', 'MSR', 'SBH', 'ZWR', 'KUF', 'GHT'];
  split integer[] := ARRAY[30, 20, 18, 18, 28, 16, 20]; acc integer; r integer; risk_ids uuid[] := ARRAY[]::uuid[]; risk_status text; pct integer;
BEGIN
  SET LOCAL session_replication_role = replica;
  SELECT id INTO wf FROM workflow_definitions WHERE version = 1;
  IF wf IS NULL THEN RAISE EXCEPTION 'demo_seed: workflow version 1 not found (run every migration first)'; END IF;
  SELECT id INTO admin_id FROM users ORDER BY created_at LIMIT 1;

  -- users (idempotent by employee id)
  FOR i IN 1..20 LOOP
    INSERT INTO users (email, display_name, employee_id, status, updated_at)
    SELECT 'demo.user' || lpad(i::text, 2, '0') || '@example.test', 'Demo User ' || lpad(i::text, 2, '0'), (1000 + i)::text, 'active', now()
    WHERE NOT EXISTS (SELECT 1 FROM users WHERE employee_id = (1000 + i)::text OR email = 'demo.user' || lpad(i::text, 2, '0') || '@example.test');
    IF FOUND THEN n_users := n_users + 1; END IF;
  END LOOP;

  SELECT id INTO party FROM external_parties WHERE name = 'A&T Global (demo)';
  IF party IS NULL THEN INSERT INTO external_parties (name, type) VALUES ('A&T Global (demo)', 'te_vendor') RETURNING id INTO party; END IF;
  SELECT coalesce(max(version), 0) + 1 INTO ver FROM baseline_versions;
  INSERT INTO baseline_versions (version, label, status, approved_at) VALUES (ver, 'DEMO baseline ' || ver, 'approved', now()) RETURNING id INTO bv;

  FOR i IN 1..p_sites LOOP
    -- region by the plan's split (30, 20, 18, 18, 28, 16, 20 of 150); a smaller run keeps the same proportions, a larger one repeats the 150
    acc := 0; reg := 7;
    FOR r IN 1..7 LOOP
      acc := acc + split[r];
      IF (CASE WHEN p_sites <= 150 THEN ((i - 1) * 150) / p_sites ELSE (i - 1) % 150 END) < acc THEN reg := r; EXIT; END IF;
    END LOOP;
    seq := i;
    code_ := 'DEMO-' || prefix[reg] || '-' || lpad(seq::text, 4, '0');
    CONTINUE WHEN EXISTS (SELECT 1 FROM sites WHERE site_code = code_);
    -- scenario mix 55 / 20 / 10 / 10 / 5
    scen := CASE WHEN i % 20 < 11 THEN 'new_build' WHEN i % 20 < 15 THEN 'expansion' WHEN i % 20 < 17 THEN 'hot_swap' WHEN i % 20 < 19 THEN 'cold_swap' ELSE 'relocation' END;
    -- progress mix 15 / 60 / 10 / 12 / 3 percent over the whole run (pct = share of the way through p_sites)
    pct := ((i - 1) * 100) / p_sites;
    ov := CASE WHEN pct < 15 THEN 'not_started' WHEN pct < 75 THEN 'in_progress' WHEN pct < 85 THEN 'on_hold' WHEN pct < 97 THEN 'completed' ELSE 'cancelled' END;
    lvl := CASE ov WHEN 'not_started' THEN 0 WHEN 'completed' THEN 10 ELSE 1 + (i % 9) END;
    INSERT INTO sites (site_code, name, region_id, workflow_version_id, delivery_scenario, overall_status, scope_tower_erection, scope_site_adaption, scope_grid_power, scope_optical_fiber, scope_te_full, updated_at)
    VALUES (code_, 'Demo Site ' || lpad(seq::text, 4, '0'), reg, wf, scen::"DeliveryScenario", ov::"OverallStatus",
            (CASE WHEN scen = 'expansion' THEN 'na' ELSE 'yes' END)::"ScopeFlag", (CASE WHEN scen = 'expansion' THEN 'na' ELSE 'yes' END)::"ScopeFlag", 'yes', 'yes', 'yes', now())
    RETURNING id INTO sid;
    INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, actual_date, approved_date, due_date, sla_rule_id, sla_start_date, sla_target_date, sla_end_date, sla_elapsed_wd,
                                return_count, is_na, external_party_id, updated_at)
    SELECT sid, reg, td.id,
      (CASE WHEN sd.seq <= lvl THEN 'approved' WHEN sd.seq = lvl + 1 AND ov <> 'cancelled' THEN (CASE WHEN td.sort_order % 20 = 0 THEN 'in_review' ELSE 'open' END) ELSE 'locked' END)::"TaskState",
      CASE WHEN sd.seq = lvl + 1 AND ov <> 'cancelled' THEN 1 ELSE 0 END, 3,
      CASE WHEN sd.seq <= lvl THEN today - (11 - sd.seq) * 7 - 3 END,
      CASE WHEN sd.seq <= lvl THEN today - (11 - sd.seq) * 7 - 3 END,
      CASE WHEN sd.seq = lvl + 1 AND ov <> 'cancelled' THEN today + ((i % 21) - 6) END,
      (SELECT r2.id FROM sla_rules r2 WHERE r2.task_def_id = td.id LIMIT 1),
      CASE WHEN sd.seq <= lvl + 1 THEN today - (11 - greatest(sd.seq - 1, 0)) * 7 - 3 END,
      CASE WHEN sd.seq = lvl + 1 AND ov <> 'cancelled' THEN today + ((i % 21) - 8) END,
      CASE WHEN sd.seq <= lvl THEN today - (11 - sd.seq) * 7 - 3 END,
      CASE WHEN sd.seq <= lvl THEN (i + td.sort_order) % 5 END,
      CASE WHEN sd.seq <= lvl THEN (i % 6 = 0)::int ELSE 0 END,
      false, CASE WHEN td.code IN ('D2', 'D3', 'D5') THEN party END, now()
    FROM task_definitions td JOIN stage_definitions sd ON sd.id = td.stage_id WHERE td.workflow_id = wf AND td.is_active;
    -- expansion sites: PRE-CW and CW do not apply (the Master rule)
    IF scen = 'expansion' THEN
      UPDATE task_instances t SET state = 'na', is_na = true, actual_date = NULL, approved_date = NULL, sla_start_date = NULL, due_date = NULL, sla_elapsed_wd = NULL, sla_end_date = NULL
      FROM task_definitions td JOIN stage_definitions sd ON sd.id = td.stage_id WHERE t.site_id = sid AND td.id = t.task_def_id AND sd.seq IN (2, 3);
    END IF;
    IF i % 13 <> 0 THEN
      INSERT INTO baseline_entries (version_id, site_id, region_id, milestone_code, baseline_date)
      SELECT bv, sid, reg, sd.code, today - (11 - sd.seq) * 7 - 3 + ((i + sd.seq) % 5) - 2 FROM stage_definitions sd WHERE sd.workflow_id = wf;
    END IF;
    PERFORM doc_sync_task_slots_core(ti.id) FROM task_instances ti WHERE ti.site_id = sid AND ti.state IN ('open', 'entry');
    n_sites := n_sites + 1;
  END LOOP;

  -- risks: one per 15 sites, spread over the three statuses, global (a risk has no site, risk_id is the natural key)
  FOR i IN 1..greatest(p_sites / 15, 1) LOOP
    risk_status := CASE i % 3 WHEN 0 THEN 'Identified' WHEN 1 THEN 'Mitigating' ELSE 'Materialized' END;
    SELECT entity_id INTO rid FROM register_records WHERE register_key = 'risks' AND is_current AND data ->> 'risk_id' = 'DEMO-R-' || lpad(i::text, 3, '0');
    IF rid IS NULL THEN
      rid := gen_random_uuid();
      INSERT INTO register_records (entity_id, version_no, register_key, is_global, state, is_current, data, approved_at, current_level)
      VALUES (rid, 1, 'risks', true, 'approved', true,
        jsonb_build_object('risk_id', 'DEMO-R-' || lpad(i::text, 3, '0'), 'risk_statement', 'Demo risk ' || i || ': delay of an access permit', 'status', risk_status,
                           'probability', 1 + (i % 5), 'impact', 1 + ((i + 2) % 5)), now(), 3);
      n_risks := n_risks + 1;
    END IF;
    risk_ids := risk_ids || rid;
  END LOOP;

  -- issues: an issue on every 8th demo site; every 3rd of them is the realised issue of a risk (risk_entity_id, migration 0322)
  FOR sid, reg, code_, i IN SELECT s.id, s.region_id, s.site_code, row_number() OVER (ORDER BY s.site_code)::integer FROM sites s WHERE s.site_code LIKE 'DEMO-%' LOOP
    CONTINUE WHEN i % 8 <> 0;
    CONTINUE WHEN EXISTS (SELECT 1 FROM register_records WHERE register_key = 'issues' AND site_id = sid AND data ->> 'pending_issue' LIKE 'Demo issue %');
    INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, external_party_id, approved_at, current_level)
    VALUES (gen_random_uuid(), 1, 'issues', sid, reg, 'approved', true,
      jsonb_build_object('pending_issue', 'Demo issue ' || code_, 'raised_date', (today - (i % 40))::text,
                         'issue_status', CASE WHEN i % 16 = 0 THEN 'Closed' ELSE 'Open' END)
        || CASE WHEN i % 24 = 0 AND array_length(risk_ids, 1) > 0 THEN jsonb_build_object('risk_entity_id', risk_ids[1 + (i / 24) % array_length(risk_ids, 1)]::text) ELSE '{}'::jsonb END,
      CASE WHEN i % 3 = 0 THEN party END, now(), 3);
    n_issues := n_issues + 1;
  END LOOP;

  -- weekly status updates: one per region for the last week; one per site when the optional site link (4230) exists
  SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'status_updates' AND column_name = 'site_id') INTO has_site_link;
  FOR reg IN 1..7 LOOP
    CONTINUE WHEN admin_id IS NULL;
    CONTINUE WHEN EXISTS (SELECT 1 FROM status_updates WHERE scope = 'region' AND region_id = reg AND week_start = (today - extract(dow FROM today)::integer - 7) AND summary LIKE 'Demo weekly update%');
    INSERT INTO status_updates (scope, region_id, week_start, health, summary, author_id)
    VALUES ('region', reg, (today - extract(dow FROM today)::integer - 7), CASE reg % 3 WHEN 0 THEN 'at_risk' ELSE 'on_track' END, 'Demo weekly update, region ' || reg, admin_id);
    n_status := n_status + 1;
  END LOOP;
  IF has_site_link AND admin_id IS NOT NULL THEN
    FOR sid, reg, code_ IN SELECT s.id, s.region_id, s.site_code FROM sites s WHERE s.site_code LIKE 'DEMO-%' AND s.overall_status = 'in_progress' ORDER BY s.site_code LIMIT 10 LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM status_updates WHERE site_id = sid AND summary LIKE 'Demo site update%');
      EXECUTE 'INSERT INTO status_updates (scope, region_id, week_start, health, summary, author_id, site_id) VALUES ($1, $2, $3, $4, $5, $6, $7)'
        USING 'region', reg, (today - extract(dow FROM today)::integer - 7), 'on_track', 'Demo site update, ' || code_, admin_id, sid;
      n_status := n_status + 1;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('sites', n_sites, 'users', n_users, 'issues', n_issues, 'risks', n_risks, 'status_updates', n_status);
END $$;
