-- 9531_dep_publish_checks (features-review 2026-12-09: D5/ق13 publish quality checks, ق7 milestone-order and milestone-task
-- refusals, ق10 dependency-change tag in the migration plan).
-- Mirror: db/sql/9531_dep_publish_checks.sql (kept byte-identical).
--
-- Publish checks (D5/ق13, read-only warnings + refusals in wfe_validation, on top of the existing cycle refusal of 0094):
--   * warning: an active task with no dependency link in either direction (an orphan the publish should know about);
--   * warning: a link whose lag exceeds 60 working days (a documented check threshold; the link is still published);
--   * refusal (ق7): a link whose predecessor does not come before the successor in the milestone order
--     (stage sequence, then sort order inside the stage);
--   * refusal (ق7): a link whose predecessor is a milestone task (a milestone is a marker, not a blocker). Owner decision
--     2026-12-09: the refusal is grandfathered - the published v1 already carries such links (B1<-MS1, B13<-MS3, MS4<-MS3,
--     D1<-MS4, D7<-MS5, D11<-MS6, D12<-MS6, F1<-MS7, D17<-MS8) and stays publishable. Only a link that is NEW in the draft
--     is refused: the baseline is workflow_definitions.parent_version, falling back to the latest published version below
--     the draft when the draft has no recorded parent. No live data changes.
--
-- Migration plan (ق10): admin_workflow_migration_plan gains rows with change = 'dependency_change' for every remapped task
-- whose dependency-link signature (predecessor code, type, lag, mode) differs between the site's live version and the target
-- version, so a date change after a migration is visibly "caused by dependency change". The existing row kinds are untouched.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. wfe_validation: the publish checks
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION wfe_validation(p_wf uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE probs jsonb := '[]'::jsonb; warns jsonb := '[]'::jsonb; r record; parent integer; pr boolean := public.wfe_parallel_run_active();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.stage_definitions WHERE workflow_id = p_wf AND is_active) THEN
    probs := probs || to_jsonb('a workflow version needs at least one active milestone'::text);
  END IF;
  FOR r IN SELECT g.link_code FROM public.phase_gate_rules g
            WHERE g.workflow_id = p_wf AND g.is_active
              AND (NOT EXISTS (SELECT 1 FROM public.stage_definitions s WHERE s.workflow_id = p_wf AND s.code = g.from_code AND s.is_active)
                OR NOT EXISTS (SELECT 1 FROM public.stage_definitions s WHERE s.workflow_id = p_wf AND s.code = g.to_code AND s.is_active)) ORDER BY g.seq LOOP
    probs := probs || to_jsonb('gate ' || r.link_code || ' points at a milestone that does not exist or is inactive in this version');
  END LOOP;
  FOR r IN SELECT td.code AS tcode, st.code AS scode FROM public.task_definitions td JOIN public.stage_definitions st ON st.id = td.stage_id
            WHERE td.workflow_id = p_wf AND td.is_active AND NOT st.is_active ORDER BY st.seq, td.sort_order LOOP
    probs := probs || to_jsonb('task ' || r.tcode || ' is active but its milestone ' || r.scode || ' is not');
  END LOOP;
  FOR r IN SELECT td.code AS tcode, pd.code AS pcode FROM public.task_predecessors tp
            JOIN public.task_definitions td ON td.id = tp.task_def_id JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
            WHERE td.workflow_id = p_wf AND td.is_active AND NOT pd.is_active ORDER BY td.code, pd.code LOOP
    probs := probs || to_jsonb('task ' || r.tcode || ' waits for the inactive task ' || r.pcode);
  END LOOP;
  FOR r IN SELECT st.code FROM public.stage_definitions st
            WHERE st.workflow_id = p_wf AND st.is_active
              AND NOT EXISTS (SELECT 1 FROM public.task_definitions td WHERE td.stage_id = st.id AND td.is_active AND td.counts_toward_milestone) ORDER BY st.seq LOOP
    warns := warns || to_jsonb('milestone ' || r.code || ' has no active task that counts toward it');
  END LOOP;
  SELECT parent_version INTO parent FROM public.workflow_definitions WHERE id = p_wf;
  IF parent IS NOT NULL THEN
    FOR r IN SELECT td.code FROM public.task_definitions td
              WHERE td.workflow_id = p_wf AND td.is_active AND td.counts_toward_milestone
                AND NOT EXISTS (SELECT 1 FROM public.task_definitions o JOIN public.workflow_definitions ow ON ow.id = o.workflow_id AND ow.version = parent WHERE o.code = td.code)
              ORDER BY td.code LOOP
      warns := warns || to_jsonb('the new counting task ' || r.code || ' may move its milestone date later than the Master');
    END LOOP;
  END IF;
  -- 9531 (D5/ق13): an active task linked to nothing in either direction is likely a modelling slip.
  FOR r IN SELECT td.code FROM public.task_definitions td
            WHERE td.workflow_id = p_wf AND td.is_active
              AND NOT EXISTS (SELECT 1 FROM public.task_predecessors tp WHERE tp.task_def_id = td.id)
              AND NOT EXISTS (SELECT 1 FROM public.task_predecessors tp WHERE tp.predecessor_id = td.id)
            ORDER BY td.code LOOP
    warns := warns || to_jsonb('task ' || r.code || ' has no dependency link in either direction');
  END LOOP;
  -- 9531 (D5/ق13): a lag above 60 working days (about three months) is published but flagged for review.
  FOR r IN SELECT td.code AS tcode, pd.code AS pcode, tp.lag_working_days AS lag FROM public.task_predecessors tp
            JOIN public.task_definitions td ON td.id = tp.task_def_id AND td.workflow_id = p_wf AND td.is_active
            JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
            WHERE tp.lag_working_days > 60 ORDER BY td.code, pd.code LOOP
    warns := warns || to_jsonb('the link from ' || r.pcode || ' to ' || r.tcode || ' waits ' || r.lag || ' working days (above the 60-day check)');
  END LOOP;
  -- 9531 (ق7): a link runs against the milestone order when its predecessor does not come before the successor
  -- (stage sequence, then sort order inside the stage).
  FOR r IN SELECT td.code AS tcode, pd.code AS pcode FROM public.task_predecessors tp
            JOIN public.task_definitions td ON td.id = tp.task_def_id AND td.workflow_id = p_wf AND td.is_active
            JOIN public.stage_definitions ts ON ts.id = td.stage_id
            JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
            JOIN public.stage_definitions ps ON ps.id = pd.stage_id
            WHERE (ps.seq, pd.sort_order) >= (ts.seq, td.sort_order) ORDER BY td.code, pd.code LOOP
    probs := probs || to_jsonb('task ' || r.tcode || ' waits for ' || r.pcode || ', which does not come before it in the milestone order');
  END LOOP;
  -- 9531 (ق7, grandfathered): a link whose predecessor is a milestone task is refused only when it is new in this draft.
  -- Baseline: parent_version; a draft with no recorded parent compares against the latest published version below it.
  IF parent IS NULL THEN
    SELECT max(ow.version) INTO parent FROM public.workflow_definitions ow
      JOIN public.workflow_definitions me ON me.id = p_wf
      WHERE ow.status = 'published' AND ow.version < me.version;
  END IF;
  FOR r IN SELECT td.code AS tcode, pd.code AS pcode FROM public.task_predecessors tp
            JOIN public.task_definitions td ON td.id = tp.task_def_id AND td.workflow_id = p_wf AND td.is_active
            JOIN public.task_definitions pd ON pd.id = tp.predecessor_id AND pd.is_milestone_task
            WHERE parent IS NULL OR NOT EXISTS (
              SELECT 1 FROM public.workflow_definitions ow
                JOIN public.task_definitions otd ON otd.workflow_id = ow.id AND otd.code = td.code
                JOIN public.task_predecessors otp ON otp.task_def_id = otd.id
                JOIN public.task_definitions opd ON opd.id = otp.predecessor_id AND opd.code = pd.code
              WHERE ow.version = parent)
            ORDER BY td.code, pd.code LOOP
    probs := probs || to_jsonb('task ' || r.tcode || ' waits for the milestone task ' || r.pcode || ': a milestone is a marker, not a blocker; wait for its driving tasks instead');
  END LOOP;
  RETURN jsonb_build_object('valid', jsonb_array_length(probs) = 0, 'problems', probs, 'warnings', warns,
    'master_impact', jsonb_build_object('affected_columns', '[]'::jsonb, 'parallel_run_active', pr, 'confirmation_phrase', CASE WHEN pr THEN 'master-impact' END));
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. admin_workflow_migration_plan: the dependency-change tag (ق10)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin_workflow_migration_plan(p_sites uuid[], p_target uuid)
RETURNS TABLE (site_code text, task_code text, change text, detail text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rf int[];
BEGIN
  IF NOT public.app_actor_is_admin('workflow_versions', 'administer') THEN
    RAISE EXCEPTION 'admin path: System Admin or a delegation covering workflow_versions.administer required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.wf_is_published(p_target) THEN RAISE EXCEPTION 'target version must be published'; END IF;
  rf := public.app_actor_region_filter('workflow_versions', 'administer');
  IF rf IS NOT NULL AND p_sites IS NOT NULL AND EXISTS (SELECT 1 FROM public.sites x WHERE x.id = ANY (p_sites) AND NOT (x.region_id = ANY (rf))) THEN
    RAISE EXCEPTION 'some of these sites are outside your delegated regions' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  WITH elig AS (
    SELECT s.* FROM public.sites s
    WHERE s.workflow_version_id <> p_target AND (rf IS NULL OR s.region_id = ANY (rf))
      AND ((p_sites IS NULL AND s.is_active AND s.overall_status IN ('not_started', 'in_progress', 'on_hold')) OR s.id = ANY (p_sites))),
  cur AS (
    SELECT e.id AS site_id, e.site_code, e.workflow_version_id AS wf_id, ti.id AS ti_id, ti.state, od.code AS ocode, os.code AS ostage
    FROM elig e JOIN public.task_instances ti ON ti.site_id = e.id
    JOIN public.task_definitions od ON od.id = ti.task_def_id JOIN public.stage_definitions os ON os.id = od.stage_id),
  tgt AS (
    SELECT td.code, td.id, st.code AS scode FROM public.task_definitions td JOIN public.stage_definitions st ON st.id = td.stage_id
    WHERE td.workflow_id = p_target AND td.is_active),
  linksig AS (
    SELECT td.workflow_id, td.code,
           string_agg(pd.code || ':' || tp.dep_type || '+' || tp.lag_working_days || ':' || tp.mode, ',' ORDER BY pd.code) AS sig
      FROM public.task_definitions td
      JOIN public.task_predecessors tp ON tp.task_def_id = td.id
      JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
     GROUP BY td.workflow_id, td.code)
  SELECT c.site_code, c.ocode, 'remap'::text, ('state ' || c.state || CASE WHEN c.ostage <> t.scode THEN '; stage ' || c.ostage || ' -> ' || t.scode ELSE '' END)
    FROM cur c JOIN tgt t ON t.code = c.ocode
  UNION ALL
  SELECT c.site_code, c.ocode, 'keep_completed', 'approved task not in target version; kept with history'
    FROM cur c WHERE c.state = 'approved' AND NOT EXISTS (SELECT 1 FROM tgt t WHERE t.code = c.ocode)
  UNION ALL
  SELECT c.site_code, c.ocode, 'mark_na', 'state ' || c.state || ' -> na (removed in target version)'
    FROM cur c WHERE c.state NOT IN ('approved', 'na', 'skipped') AND NOT EXISTS (SELECT 1 FROM tgt t WHERE t.code = c.ocode)
  UNION ALL
  SELECT e.site_code, t.code, 'add_locked', 'new task in stage ' || t.scode
    FROM elig e CROSS JOIN tgt t
    WHERE NOT EXISTS (SELECT 1 FROM cur c WHERE c.site_id = e.id AND c.ocode = t.code)
  UNION ALL
  SELECT e.site_code, be.milestone_code, 'baseline_orphan', 'baseline entry for a milestone code not in the target version'
    FROM elig e JOIN public.baseline_entries be ON be.site_id = e.id
    WHERE NOT EXISTS (SELECT 1 FROM public.stage_definitions st WHERE st.workflow_id = p_target AND st.code = be.milestone_code)
  UNION ALL
  -- 9531 (ق10): the dependency graph changed for this task between the live version and the target ("caused by dependency change").
  SELECT c.site_code, c.ocode, 'dependency_change',
         'links ' || coalesce(cs.sig, '(none)') || ' -> ' || coalesce(ts.sig, '(none)')
    FROM cur c JOIN tgt t ON t.code = c.ocode
    LEFT JOIN linksig cs ON cs.workflow_id = c.wf_id AND cs.code = c.ocode
    LEFT JOIN linksig ts ON ts.workflow_id = p_target AND ts.code = c.ocode
    WHERE cs.sig IS DISTINCT FROM ts.sig;
END $$;

-- Ownership and execute rights are unchanged (both functions already exist; CREATE OR REPLACE keeps them).
