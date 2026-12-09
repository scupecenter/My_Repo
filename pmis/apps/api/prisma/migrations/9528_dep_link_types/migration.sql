-- 9528_dep_link_types (features-review 2026-12-09: D1 link types, D2 lag in working days, D4 planning-only links; rules 1-4 and 6).
-- Mirror: db/sql/9528_dep_link_types.sql (kept byte-identical).
--
-- A task_predecessors link gains three attributes: dep_type FS|SS|FF|SF (default FS), lag_working_days >= 0 (default 0) and
-- mode mandatory|planning (default mandatory). The defaults are the old behaviour, so every existing link is unchanged (rule 1:
-- an existing link is a mandatory Finish-to-Start link with no lag).
--
-- Opening (rule 3): a mandatory FS link holds the successor until the predecessor is done (approved, N/A or skipped) and the lag
-- in working days from its approval date has passed; a mandatory SS link holds it until the predecessor has started (rule 2: the
-- start reference is actual_start, falling back to path_frozen_at) plus the lag. FF and SF links never hold an opening; they are
-- checked at the finish. Finishing: the final approval of a task is refused (422 dependency_unmet) while a mandatory FF link's
-- predecessor is not done plus the lag, or a mandatory SF link's predecessor has not started plus the lag. A planning link
-- (D4) never holds anything: it is timeline data for the editor, not a rule.
--
-- The lag counts working days of the site calendar through cal_add_workdays (D2/rule 4: official holidays move the ready date).
-- Links whose lag is 0 never need a recompute, so nothing is recalculated for the existing links. The opening is evaluated at
-- once when a predecessor is approved (wf_complete_hw -> wf_unlock_successors) or started (wf_start), and whatever is still held
-- only by an elapsed lag is opened by the daily tick wf_dep_lag_tick (job_registry row workflow_dependency_lag, run from the
-- daily job in jobs.service.ts). calc_release_gated applies the same predicate when a gate opens, and swl_blocker reports the
-- still-waiting predecessors with the same predicate.
--
-- SLA (rule 6): no rule changes; the start event grammar gains READY = the day the task itself became ready (opened). It is
-- accepted by sla_start_ref_valid and resolved by sla_resolve_start (NULL while the task is still locked, so the clock waits);
-- a rule that picks it is versioned in sla_rule_set_items like every rule.
--
-- Doors: admin_wf_link_set sets the three attributes of one existing link (System Admin or an all-regions delegate of
-- task_definitions edit, a reason, If-Match through wfe_lock, audited workflow_link_update). admin_wf_task_predecessors keeps the
-- attributes of a link that survives a predecessor-list rewrite instead of resetting them to the defaults. The editor reads gain
-- predecessor_links (code, dep_type, lag_working_days, mode) next to the unchanged predecessors code list (additive).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The link attributes
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.task_predecessors
  ADD COLUMN dep_type text NOT NULL DEFAULT 'FS',
  ADD COLUMN lag_working_days integer NOT NULL DEFAULT 0,
  ADD COLUMN mode text NOT NULL DEFAULT 'mandatory';
ALTER TABLE public.task_predecessors ADD CONSTRAINT task_predecessors_dep_type_check CHECK (dep_type IN ('FS', 'SS', 'FF', 'SF'));
ALTER TABLE public.task_predecessors ADD CONSTRAINT task_predecessors_lag_check CHECK (lag_working_days >= 0 AND lag_working_days <= 3650);
ALTER TABLE public.task_predecessors ADD CONSTRAINT task_predecessors_mode_check CHECK (mode IN ('mandatory', 'planning'));
COMMENT ON COLUMN public.task_predecessors.dep_type IS '9528 (D1): FS (default) the predecessor must be done, SS started, FF done before the successor finishes, SF started before it finishes.';
COMMENT ON COLUMN public.task_predecessors.lag_working_days IS '9528 (D2): working days of the site calendar after the reference date before the link is satisfied; 0 = none.';
COMMENT ON COLUMN public.task_predecessors.mode IS '9528 (D4): mandatory (default) holds the workflow; planning is timeline data only and never holds.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The link predicates (internal helpers; the definer doors below call them)
-- ---------------------------------------------------------------------------------------------------------------------
-- May the successor OPEN as far as this one link is concerned? FF and SF never hold an opening; FS waits for done + lag, SS for
-- started + lag. p_pred is the task instance of the predecessor on the same site.
CREATE FUNCTION public.wf_dep_open_ok(p_pred uuid, p_type text, p_lag integer) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE pi public.task_instances%ROWTYPE; ref date;
BEGIN
  IF p_type NOT IN ('FS', 'SS') THEN RETURN true; END IF;
  SELECT * INTO pi FROM public.task_instances WHERE id = p_pred;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_type = 'FS' THEN
    IF pi.state NOT IN ('approved', 'na', 'skipped') THEN RETURN false; END IF;
    ref := coalesce(pi.approved_date, public.cal_today());
  ELSE
    ref := coalesce(pi.actual_start, pi.path_frozen_at::date);   -- rule 2: the start reference of an SS link
    IF ref IS NULL THEN RETURN false; END IF;
  END IF;
  IF coalesce(p_lag, 0) = 0 THEN RETURN true; END IF;
  RETURN public.cal_today() >= public.cal_add_workdays(ref, p_lag);
END $$;

-- May the successor FINISH (final approval) as far as this one link is concerned? Only FF and SF are checked at the finish;
-- FS and SS were checked at the opening.
CREATE FUNCTION public.wf_dep_finish_ok(p_pred uuid, p_type text, p_lag integer) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE pi public.task_instances%ROWTYPE; ref date;
BEGIN
  IF p_type NOT IN ('FF', 'SF') THEN RETURN true; END IF;
  SELECT * INTO pi FROM public.task_instances WHERE id = p_pred;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_type = 'FF' THEN
    IF pi.state NOT IN ('approved', 'na', 'skipped') THEN RETURN false; END IF;
    ref := coalesce(pi.approved_date, public.cal_today());
  ELSE
    ref := coalesce(pi.actual_start, pi.path_frozen_at::date);
    IF ref IS NULL THEN RETURN false; END IF;
  END IF;
  IF coalesce(p_lag, 0) = 0 THEN RETURN true; END IF;
  RETURN public.cal_today() >= public.cal_add_workdays(ref, p_lag);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The live unlock paths, type- and lag-aware (017_calc_owner_answers, 084_site_workflow_locks: the "predecessors all done"
--    NOT EXISTS becomes "no mandatory link still unmet for the opening"; planning links and FF/SF links never hold an opening)
-- ---------------------------------------------------------------------------------------------------------------------

-- Successors whose predecessors are all approved (or N/A, skipped, or not on this site) go from locked to open, unless a closed gate holds
-- them (Q81): they stay locked with lock_reason 'gate_closed:<gate>' and calc_refresh_site opens them when the gate opens.
-- 9528: the hold is per link now: only a mandatory FS/SS link whose predecessor is not done/started plus its lag still holds.
CREATE OR REPLACE FUNCTION wf_unlock_successors(p_task uuid) RETURNS uuid[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE; s record; ids uuid[] := ARRAY[]::uuid[]; hold record;
BEGIN
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  FOR s IN
    SELECT si.id FROM public.task_predecessors tp
    JOIN public.task_instances si ON si.site_id = t.site_id AND si.task_def_id = tp.task_def_id AND si.state = 'locked'
    WHERE tp.predecessor_id = t.task_def_id
      AND NOT EXISTS (SELECT 1 FROM public.task_predecessors p2
                      JOIN public.task_instances pi ON pi.site_id = t.site_id AND pi.task_def_id = p2.predecessor_id
                      WHERE p2.task_def_id = si.task_def_id AND p2.mode = 'mandatory'
                        AND NOT public.wf_dep_open_ok(pi.id, p2.dep_type, p2.lag_working_days))
    ORDER BY si.id
  LOOP
    SELECT * INTO hold FROM public.wf_gate_hold(s.id);
    IF hold.gate_code IS NOT NULL THEN
      UPDATE public.task_instances SET lock_reason = 'gate_closed:' || hold.gate_code
      WHERE id = s.id AND lock_reason IS DISTINCT FROM 'gate_closed:' || hold.gate_code;
      CONTINUE;
    END IF;
    IF public.wf_open_locked(s.id, 'predecessor ' || public.wf_label(p_task) || ' approved') THEN ids := ids || s.id; END IF;
  END LOOP;
  RETURN ids;
END $$;

-- Opens the tasks of a site that waited for a gate and whose gate is open now. Returns how many.
-- 9528: the same link predicate as wf_unlock_successors.
CREATE OR REPLACE FUNCTION calc_release_gated(p_site uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; n integer := 0; hold record; g text;
BEGIN
  FOR r IN
    SELECT ti.id, ti.lock_reason FROM public.task_instances ti
    WHERE ti.site_id = p_site AND ti.state = 'locked' AND starts_with(coalesce(ti.lock_reason, ''), 'gate_closed:')
      AND NOT EXISTS (SELECT 1 FROM public.task_predecessors p2
                      JOIN public.task_instances pi ON pi.site_id = ti.site_id AND pi.task_def_id = p2.predecessor_id
                      WHERE p2.task_def_id = ti.task_def_id AND p2.mode = 'mandatory'
                        AND NOT public.wf_dep_open_ok(pi.id, p2.dep_type, p2.lag_working_days))
    ORDER BY ti.id
  LOOP
    SELECT * INTO hold FROM public.wf_gate_hold(r.id);
    IF hold.gate_code IS NULL THEN
      g := substr(r.lock_reason, length('gate_closed:') + 1);
      IF public.wf_open_locked(r.id, 'gate ' || g || ' is open') THEN n := n + 1; END IF;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- Why is a task locked, for the locks screen (084; NULL when it can open).
-- 9528: a predecessor is listed only while a mandatory FS/SS link to it is still unmet.
CREATE OR REPLACE FUNCTION swl_blocker(p_task uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.task_instances%ROWTYPE; pend text; hold record;
BEGIN
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT string_agg(pd.code, ',' ORDER BY pd.code) INTO pend FROM public.task_predecessors tp
    JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
    JOIN public.task_instances pi ON pi.site_id = t.site_id AND pi.task_def_id = tp.predecessor_id
    WHERE tp.task_def_id = t.task_def_id AND tp.mode = 'mandatory'
      AND NOT public.wf_dep_open_ok(pi.id, tp.dep_type, tp.lag_working_days);
  IF pend IS NOT NULL THEN RETURN 'predecessor_open:' || pend; END IF;
  SELECT * INTO hold FROM public.wf_gate_hold(p_task);
  IF hold.gate_code IS NOT NULL THEN RETURN 'gate_closed:' || hold.gate_code; END IF;
  RETURN NULL;
END $$;

-- 084_site_workflow_locks verbatim (the 0085 line included), plus the marked 9528 addition (D1 SS): starting a task evaluates its
-- successors at once, because an SS link lets the successor open as soon as this task starts (plus its lag); the ids are returned
-- in unlocked_task_ids.
CREATE OR REPLACE FUNCTION public.wf_start(p_task uuid, p_version integer, p_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE actor uuid := public.app_actor(); t public.task_instances%ROWTYPE; before jsonb; sid uuid; d date := coalesce(p_start, public.cal_today()); pin uuid; cnt int;
  unlocked uuid[] := ARRAY[]::uuid[];   -- 9528
BEGIN
  t := public.wf_lock_task(p_task, p_version);
  -- 0085: on a site whose workflow locks are off, a locked task is entered as if it were open (kept for its approval)
  IF t.state = 'locked' AND public.swl_open_task(p_task, true) THEN t.state := 'open'; END IF;
  IF t.state <> 'open' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a pending task can be started (it is ' || t.state::text || ').'));
  END IF;
  IF d > public.cal_today() OR d < DATE '2020-01-01' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/actual_start', 'code', 'invalid_date', 'message', 'The start date cannot be in the future.'))));
  END IF;
  PERFORM public.wf_require_grant(t.region_id, 'edit');
  PERFORM public.wf_require_actor(p_task, 'entry', actor);
  before := public.wf_snap(p_task);
  SELECT count(*) INTO cnt FROM public.wf_eligible(p_task, 'entry');
  pin := CASE WHEN cnt > 1 THEN actor ELSE t.ball_in_court_user_id END;
  UPDATE public.task_instances SET state = 'entry', current_level = 1, actual_start = d, ball_in_court_user_id = pin, version = version + 1, updated_at = now() WHERE id = p_task;
  sid := public.wf_step(p_task, 1, 'start', actor, NULL, t.state, 'entry', false, false);
  PERFORM public.wf_audit('task_start', p_task, before, public.wf_snap(p_task), NULL);
  unlocked := public.wf_unlock_successors(p_task);   -- 9528: an SS successor opens as soon as this task starts (plus its lag)
  RETURN jsonb_build_object('step_ids', jsonb_build_array(sid), 'skipped_levels', '[]'::jsonb, 'unlocked_task_ids', to_jsonb(unlocked));
END $function$;

-- 139_absences_reassignment verbatim, plus the finish gate of the FF/SF links (9528, rule 3): the final approval of a task is
-- refused (dependency_unmet) while a mandatory FF link's predecessor is not done plus its lag, or a mandatory SF link's
-- predecessor has not started plus its lag. Marked "9528" below.
CREATE OR REPLACE FUNCTION public.wf_complete_hw(p_task uuid, p_version integer, p_action text, p_note text, p_stepup boolean, p_batch_row uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  actor uuid := public.app_actor(); t public.task_instances%ROWTYPE; n int; lvl int; k text; mode text;
  ch record; before jsonb; step_ids uuid[] := ARRAY[]::uuid[]; sk int; self boolean; unlocked uuid[] := ARRAY[]::uuid[];
  missing_f text[] := ARRAY[]::text[]; missing_s text[]; after_state public."TaskState"; v_left int; n_snags int; v_scope text; sid uuid; first boolean;
  hw_batch uuid;   -- 0073: the batch whose mark covers this submit
  dep_pend text;   -- 9528: the predecessor codes a mandatory FF/SF link still waits for
BEGIN
  t := public.wf_lock_task(p_task, p_version);
  IF (p_action = 'submit' AND t.state <> 'entry') OR (p_action = 'review' AND t.state <> 'in_review') OR (p_action = 'approve' AND t.state <> 'in_approval') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The task is ' || t.state::text || ': ' || p_action || ' is not possible now.'));
  END IF;
  before := public.wf_snap(p_task);
  first := t.path_frozen_at IS NULL;
  n := public.wf_task_levels(p_task);
  lvl := t.current_level;
  k := public.wf_kind(n, lvl);
  IF p_action = 'review' AND k <> 'review' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The task is at the approve level.')); END IF;
  IF p_action = 'approve' AND k <> 'approve' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The task is not at the approve level.')); END IF;
  PERFORM public.wf_require_grant(t.region_id, CASE k WHEN 'entry' THEN 'edit' WHEN 'approve' THEN 'approve' ELSE 'view' END::public."PermissionAction");
  mode := public.wf_require_actor(p_task, k, actor);

  -- E6 / Q25: the four acceptances are blocked by the open snags of their own stream, whatever the action (submit, review, approve).
  v_scope := public.wf_snag_scope_of(p_task);
  IF v_scope IS NOT NULL THEN
    n_snags := public.wf_open_snags_of(p_task);
    IF n_snags > 0 THEN PERFORM public.wf_err('open_snags', jsonb_build_object('count', n_snags, 'scope', v_scope)); END IF;
  END IF;

  IF p_action = 'submit' THEN
    IF t.actual_date IS NULL THEN missing_f := ARRAY['actual_date']; END IF;
    IF cardinality(missing_f) > 0 THEN PERFORM public.wf_err('mandatory_fields_missing', jsonb_build_object('missing', to_jsonb(missing_f))); END IF;
    missing_s := public.wf_missing_slots(p_task);
    IF cardinality(missing_s) > 0 THEN
      hw_batch := public.hw_row_waiver(p_task, p_batch_row);   -- 0073 (Q462): NULL unless the batch is marked, the waiver is open and the actual date is on or before the cutoff
      IF hw_batch IS NULL THEN PERFORM public.wf_err('mandatory_slots_missing', jsonb_build_object('missing', to_jsonb(missing_s))); END IF;
    END IF;
    IF first THEN
      UPDATE public.task_instances SET levels_required = n, path_frozen_at = now() WHERE id = p_task;   -- B7
    END IF;
  END IF;

  -- all_members: record the vote; the level completes with the last vote
  IF mode = 'vote' THEN
    UPDATE public.task_level_voters SET voted_at = now() WHERE task_id = p_task AND level = lvl AND round = t.level_round AND user_id = actor;
    SELECT count(*) INTO v_left FROM public.task_level_voters WHERE task_id = p_task AND level = lvl AND round = t.level_round AND voted_at IS NULL;
    IF v_left > 0 THEN
      sid := public.wf_step(p_task, lvl, p_action, actor, p_note, t.state, t.state, false, false);
      UPDATE public.task_instances SET version = version + 1, updated_at = now() WHERE id = p_task;
      PERFORM public.wf_audit('task_' || p_action || '_vote', p_task, before, public.wf_snap(p_task), p_note);
      RETURN jsonb_build_object('step_ids', jsonb_build_array(sid), 'skipped_levels', '[]'::jsonb, 'unlocked_task_ids', '[]'::jsonb, 'votes_missing', v_left);
    END IF;
  END IF;

  SELECT * INTO ch FROM public.wf_chain(p_task, lvl, actor);
  IF ch.is_final THEN
    IF k <> 'approve' THEN PERFORM public.wf_require_grant(t.region_id, 'approve'); END IF;
    IF NOT coalesce(p_stepup, false) THEN PERFORM public.wf_err('step_up_required'); END IF;   -- B5 and the final approval
  END IF;

  -- 9528 (D1, rule 3): the finish gate of the FF/SF links. A mandatory FF link holds the final approval until its predecessor is
  -- done plus its lag; a mandatory SF link until its predecessor has started plus its lag.
  IF ch.is_final THEN
    SELECT string_agg(pd.code, ',' ORDER BY pd.code) INTO dep_pend
      FROM public.task_predecessors tp
      JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
      JOIN public.task_instances pi ON pi.site_id = t.site_id AND pi.task_def_id = tp.predecessor_id
      WHERE tp.task_def_id = t.task_def_id AND tp.mode = 'mandatory' AND tp.dep_type IN ('FF', 'SF')
        AND NOT public.wf_dep_finish_ok(pi.id, tp.dep_type, tp.lag_working_days);
    IF dep_pend IS NOT NULL THEN
      PERFORM public.wf_err('dependency_unmet', jsonb_build_object('detail', 'The final approval waits for the linked predecessors: ' || dep_pend, 'predecessors', dep_pend));
    END IF;
  END IF;

  self := ch.is_final AND (n = 1 OR n = ANY (ch.skipped) OR public.rsn_cover_twice(p_task, lvl, actor));   -- 0140: two levels by one person through a cover (B5)
  after_state := CASE WHEN ch.is_final THEN 'approved'
                      ELSE CASE public.wf_kind(n, ch.next_level) WHEN 'review' THEN 'in_review' WHEN 'approve' THEN 'in_approval' ELSE 'entry' END END;

  sid := public.wf_step(p_task, lvl, p_action, actor, p_note, t.state, after_state, coalesce(p_stepup, false) AND ch.is_final, self);
  step_ids := step_ids || sid;
  INSERT INTO public.task_level_actors (task_id, level, user_id, how) VALUES (p_task, lvl, actor, 'acted')
    ON CONFLICT (task_id, level) DO UPDATE SET user_id = EXCLUDED.user_id, how = 'acted', acted_at = now();
  FOREACH sk IN ARRAY ch.skipped LOOP
    sid := public.wf_step(p_task, sk, 'auto_skip', actor, 'level skipped: same holder', t.state, after_state, false, self);
    step_ids := step_ids || sid;
    INSERT INTO public.task_level_actors (task_id, level, user_id, how) VALUES (p_task, sk, actor, 'skipped')
      ON CONFLICT (task_id, level) DO UPDATE SET user_id = EXCLUDED.user_id, how = 'skipped', acted_at = now();
  END LOOP;

  IF p_action = 'submit' THEN
    UPDATE public.task_instances SET submitted_date = current_date WHERE id = p_task;
    UPDATE public.document_slots SET status = 'in_review', reject_reason = NULL WHERE task_id = p_task AND status = 'uploaded';
  END IF;

  IF ch.is_final THEN
    UPDATE public.task_instances SET state = 'approved', current_level = n, approved_date = current_date, ball_in_court_user_id = NULL,
      level_opened_at = NULL, self_approval = self WHERE id = p_task;
    UPDATE public.document_slots SET status = 'approved', reject_reason = NULL WHERE task_id = p_task AND status IN ('uploaded', 'in_review');
    UPDATE public.document_files f SET approved_date = current_date FROM public.document_slots s
      WHERE s.task_id = p_task AND f.slot_id = s.id AND f.is_current AND f.approved_date IS NULL;
    unlocked := public.wf_unlock_successors(p_task);
  ELSE
    PERFORM public.wf_open_level(p_task, ch.next_level, NULL);
  END IF;
  UPDATE public.task_instances SET version = version + 1, updated_at = now() WHERE id = p_task;
  IF hw_batch IS NOT NULL THEN PERFORM public.hw_flag_task(p_task, hw_batch, p_batch_row, missing_s); END IF;   -- 0073

  PERFORM public.wf_audit('task_' || p_action, p_task, before,
    public.wf_snap(p_task) || jsonb_build_object('skipped_levels', to_jsonb(ch.skipped), 'self_approval_flag', self), p_note);
  FOREACH sk IN ARRAY ch.skipped LOOP
    PERFORM public.wf_audit('task_auto_skip', p_task, jsonb_build_object('level', sk, 'holder', actor),
      jsonb_build_object('level', sk, 'skipped', true, 'reason', 'same holder', 'self_approval', self), 'level skipped: same holder');
  END LOOP;

  RETURN jsonb_build_object('step_ids', to_jsonb(step_ids), 'skipped_levels', to_jsonb(ch.skipped), 'unlocked_task_ids', to_jsonb(unlocked));
END $function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The daily lag tick (D2): opens the locked tasks whose only remaining holds were lags that elapsed overnight. Runs from the
--    daily job of jobs.service.ts as the named run workflow_dependency_lag; idempotent (a task already open is skipped by
--    wf_open_locked), and a closed gate still holds (its lock_reason is set as in wf_unlock_successors).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE FUNCTION public.wf_dep_lag_tick() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; hold record; n integer := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'workflow_dependency_lag' THEN
    RAISE EXCEPTION 'wf_dep_lag_tick runs only as the workflow_dependency_lag background job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR r IN
    SELECT ti.id FROM public.task_instances ti
    WHERE ti.state = 'locked'
      AND NOT EXISTS (SELECT 1 FROM public.task_predecessors p2
                      JOIN public.task_instances pi ON pi.site_id = ti.site_id AND pi.task_def_id = p2.predecessor_id
                      WHERE p2.task_def_id = ti.task_def_id AND p2.mode = 'mandatory'
                        AND NOT public.wf_dep_open_ok(pi.id, p2.dep_type, p2.lag_working_days))
    ORDER BY ti.id
  LOOP
    SELECT * INTO hold FROM public.wf_gate_hold(r.id);
    IF hold.gate_code IS NOT NULL THEN
      UPDATE public.task_instances SET lock_reason = 'gate_closed:' || hold.gate_code
      WHERE id = r.id AND lock_reason IS DISTINCT FROM 'gate_closed:' || hold.gate_code;
      CONTINUE;
    END IF;
    IF public.wf_open_locked(r.id, 'dependency lag elapsed') THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

INSERT INTO public.job_registry (code, label_en, label_ar, cadence)
VALUES ('workflow_dependency_lag', 'Dependency lag opening', 'فتح المهام بعد انتهاء تأخير الروابط', 'daily')
ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The editor doors
-- ---------------------------------------------------------------------------------------------------------------------
-- Sets the three attributes of one existing predecessor link (D1/D2/D4). The link itself is not changed, so no cycle can form;
-- a rewrite of the predecessor list stays the door below.
CREATE FUNCTION public.admin_wf_link_set(p_version integer, p_etag integer, p_task text, p_pred text, p_dep_type text, p_lag_working_days integer, p_mode text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w public.workflow_definitions%ROWTYPE; t public.task_definitions%ROWTYPE; p public.task_definitions%ROWTYPE;
  link public.task_predecessors%ROWTYPE; before_ jsonb;
BEGIN
  PERFORM public.wfe_require('task_definitions', 'edit');
  PERFORM public.calc_require_reason(p_reason);
  w := public.wfe_lock(p_version, p_etag);
  SELECT * INTO t FROM public.task_definitions WHERE workflow_id = w.id AND code = p_task;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The task does not exist in this version.')); END IF;
  SELECT * INTO p FROM public.task_definitions WHERE workflow_id = w.id AND code = p_pred;
  IF NOT FOUND THEN PERFORM public.wfe_err1('/predecessor', 'unknown', 'The predecessor ' || p_pred || ' is not a task of this version.'); END IF;
  SELECT * INTO link FROM public.task_predecessors WHERE task_def_id = t.id AND predecessor_id = p.id;
  IF NOT FOUND THEN PERFORM public.wfe_err1('/predecessor', 'not_linked', p_pred || ' is not a predecessor of ' || p_task || '.'); END IF;
  IF coalesce(p_dep_type, 'FS') NOT IN ('FS', 'SS', 'FF', 'SF') THEN PERFORM public.wfe_err1('/dep_type', 'invalid', 'The link type is FS, SS, FF or SF.'); END IF;
  IF coalesce(p_lag_working_days, 0) < 0 OR coalesce(p_lag_working_days, 0) > 3650 THEN PERFORM public.wfe_err1('/lag_working_days', 'invalid', 'The lag is 0 to 3650 working days.'); END IF;
  IF coalesce(p_mode, 'mandatory') NOT IN ('mandatory', 'planning') THEN PERFORM public.wfe_err1('/mode', 'invalid', 'The mode is mandatory or planning.'); END IF;
  IF (coalesce(p_dep_type, 'FS'), coalesce(p_lag_working_days, 0), coalesce(p_mode, 'mandatory')) IS NOT DISTINCT FROM (link.dep_type, link.lag_working_days, link.mode) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  before_ := jsonb_build_object('dep_type', link.dep_type, 'lag_working_days', link.lag_working_days, 'mode', link.mode);
  UPDATE public.task_predecessors SET dep_type = coalesce(p_dep_type, 'FS'), lag_working_days = coalesce(p_lag_working_days, 0), mode = coalesce(p_mode, 'mandatory')
  WHERE task_def_id = t.id AND predecessor_id = p.id;
  PERFORM public.wfe_bump(w.id);
  PERFORM public.wfe_audit('workflow_link_update', 'task_definition', p_task || '<-' || p_pred, before_,
    jsonb_build_object('version', w.version, 'status', w.status, 'dep_type', coalesce(p_dep_type, 'FS'), 'lag_working_days', coalesce(p_lag_working_days, 0), 'mode', coalesce(p_mode, 'mandatory')), p_reason);
  RETURN public.wfe_version_json(w.id);
END $$;

-- 089_workflow_editor verbatim, one change (9528): a link that survives the rewrite keeps its dep_type, lag and mode instead of
-- falling back to the defaults. The delete/re-insert goes through one statement with the old attributes kept in a CTE.
CREATE OR REPLACE FUNCTION admin_wf_task_predecessors(p_version integer, p_etag integer, p_task text, p_codes text[], p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w public.workflow_definitions%ROWTYPE; t public.task_definitions%ROWTYPE; pc text; pid uuid; before_ text[]; seen text[] := ARRAY[]::text[]; pact boolean;
BEGIN
  PERFORM public.wfe_require('task_definitions', 'edit');
  PERFORM public.calc_require_reason(p_reason);
  w := public.wfe_lock(p_version, p_etag);
  SELECT * INTO t FROM public.task_definitions WHERE workflow_id = w.id AND code = p_task;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The task does not exist in this version.')); END IF;
  SELECT coalesce(array_agg(p.code ORDER BY p.code), ARRAY[]::text[]) INTO before_
    FROM public.task_predecessors tp JOIN public.task_definitions p ON p.id = tp.predecessor_id WHERE tp.task_def_id = t.id;
  FOREACH pc IN ARRAY coalesce(p_codes, ARRAY[]::text[]) LOOP
    IF pc = p_task THEN PERFORM public.wfe_err1('/predecessors', 'self', 'A task cannot wait for itself.'); END IF;
    IF pc = ANY (seen) THEN PERFORM public.wfe_err1('/predecessors', 'duplicate', 'The predecessor ' || pc || ' is listed twice.'); END IF;
    seen := seen || pc;
    SELECT id, is_active INTO pid, pact FROM public.task_definitions WHERE workflow_id = w.id AND code = pc;
    IF pid IS NULL THEN PERFORM public.wfe_err1('/predecessors', 'unknown', 'The predecessor ' || pc || ' is not a task of this version.'); END IF;
    IF t.is_active AND NOT pact THEN PERFORM public.wfe_err1('/predecessors', 'inactive', 'The predecessor ' || pc || ' is inactive.'); END IF;
  END LOOP;
  IF (SELECT array_agg(x ORDER BY x) FROM unnest(seen) x) IS NOT DISTINCT FROM (CASE WHEN cardinality(before_) = 0 THEN NULL ELSE before_ END) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The predecessors do not change.'));
  END IF;
  BEGIN
    -- 9528: the surviving links keep their attributes (the CTEs read the rows before the delete of the same statement).
    WITH keep AS (SELECT predecessor_id, dep_type, lag_working_days, mode FROM public.task_predecessors WHERE task_def_id = t.id),
         del AS (DELETE FROM public.task_predecessors WHERE task_def_id = t.id)
    INSERT INTO public.task_predecessors (task_def_id, predecessor_id, dep_type, lag_working_days, mode)
    SELECT t.id, td.id, coalesce(keep.dep_type, 'FS'), coalesce(keep.lag_working_days, 0), coalesce(keep.mode, 'mandatory')
    FROM public.task_definitions td LEFT JOIN keep ON keep.predecessor_id = td.id
    WHERE td.workflow_id = w.id AND td.code = ANY (seen);
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM LIKE '%cycle%' THEN
      PERFORM public.wfe_err1('/predecessors', 'cycle', 'These predecessors would create a cycle: a task cannot, directly or through others, wait for a task that waits for it.');
    END IF;
    RAISE;
  END;
  UPDATE public.task_definitions SET reason = btrim(p_reason), changed_by = public.app_actor(), changed_at = now() WHERE id = t.id AND (reason IS DISTINCT FROM btrim(p_reason));
  PERFORM public.wfe_bump(w.id);
  PERFORM public.wfe_audit('workflow_task_predecessors', 'task_definition', p_task, jsonb_build_object('predecessors', to_jsonb(before_)),
    jsonb_build_object('version', w.version, 'status', w.status, 'predecessors', (SELECT coalesce(jsonb_agg(x ORDER BY x), '[]'::jsonb) FROM unnest(seen) x)), p_reason);
  RETURN public.wfe_version_json(w.id);
END $$;

-- 089_workflow_editor verbatim, one addition (9528): placements gain predecessor_links (the full link attributes) next to the
-- unchanged predecessors code list.
CREATE OR REPLACE FUNCTION wfe_version_json(p_wf uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w public.workflow_definitions%ROWTYPE; base integer;
BEGIN
  SELECT * INTO w FROM public.workflow_definitions WHERE id = p_wf;
  SELECT min(version) INTO base FROM public.workflow_definitions;
  RETURN public.wfe_summary_json(w) || jsonb_build_object(
    'can_edit', public.app_actor_is_admin('workflow_versions', 'edit') AND public.app_actor_region_filter('workflow_versions', 'edit') IS NULL,
    'can_publish', public.app_actor_is_admin('workflow_versions', 'administer') AND public.app_actor_region_filter('workflow_versions', 'administer') IS NULL,
    'milestones', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'code', s.code, 'seq', s.seq, 'name_en', s.name_en, 'name_ar', s.name_ar, 'is_active', s.is_active,
        'formula_kind', CASE WHEN EXISTS (SELECT 1 FROM public.stage_definitions b JOIN public.workflow_definitions bw ON bw.id = b.workflow_id AND bw.version = base WHERE b.code = s.code) THEN 'master' ELSE 'generic' END,
        'counts_in_project_status', s.counts_in_project_status, 'master_export_column', s.master_export_column, 'custom', s.custom) ORDER BY s.seq)
      FROM public.stage_definitions s WHERE s.workflow_id = p_wf), '[]'::jsonb),
    'gates', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'code', g.link_code, 'seq', g.seq, 'from_milestone', g.from_code, 'to_milestone', g.to_code, 'name_en', g.name_en, 'name_ar', g.name_ar, 'is_active', g.is_active,
        'conditions', CASE WHEN jsonb_typeof(g.conditions) = 'array' THEN g.conditions ELSE '[]'::jsonb END,
        'sla_min_wd', g.min_wd, 'sla_max_wd', g.max_wd, 'master_export_column', g.master_export_column, 'custom', g.custom) ORDER BY g.seq)
      FROM public.phase_gate_rules g WHERE g.workflow_id = p_wf), '[]'::jsonb),
    'placements', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'task_code', td.code, 'stage_code', st.code, 'sort_order', td.sort_order, 'name_en', td.name_en, 'name_ar', td.name_ar, 'is_active', td.is_active,
        'is_milestone_task', td.is_milestone_task, 'has_documents', td.has_documents, 'counts_toward_milestone', td.counts_toward_milestone, 'task_version', td.version,
        'predecessors', coalesce((SELECT jsonb_agg(pd.code ORDER BY pd.code) FROM public.task_predecessors tp JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
                                  WHERE tp.task_def_id = td.id), '[]'::jsonb),
        'predecessor_links', coalesce((SELECT jsonb_agg(jsonb_build_object('code', pd.code, 'dep_type', tp.dep_type, 'lag_working_days', tp.lag_working_days, 'mode', tp.mode) ORDER BY pd.code)
                                       FROM public.task_predecessors tp JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
                                       WHERE tp.task_def_id = td.id), '[]'::jsonb)) ORDER BY st.seq, td.sort_order, td.code)
      FROM public.task_definitions td JOIN public.stage_definitions st ON st.id = td.stage_id WHERE td.workflow_id = p_wf), '[]'::jsonb),
    'validation', public.wfe_validation(p_wf));
END $$;

-- GET /settings/task-definitions (latest 836_claim_pool, claim_pool included): the same additive predecessor_links on the
-- catalogue rows (9528).
CREATE OR REPLACE FUNCTION wf_task_definitions_json(p_version integer, p_include_inactive boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_version IS NULL THEN w := public.active_workflow_id(); ELSE SELECT id INTO w FROM public.workflow_definitions WHERE version = p_version; END IF;
  IF w IS NULL THEN RETURN NULL; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', td.id, 'code', td.code, 'name_en', td.name_en, 'name_ar', td.name_ar, 'stage_code', st.code, 'sort_order', td.sort_order,
      'predecessors', coalesce((SELECT jsonb_agg(pd.code ORDER BY pd.code) FROM public.task_predecessors tp JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
                                 WHERE tp.task_def_id = td.id), '[]'::jsonb),
      'predecessor_links', coalesce((SELECT jsonb_agg(jsonb_build_object('code', pd.code, 'dep_type', tp.dep_type, 'lag_working_days', tp.lag_working_days, 'mode', tp.mode) ORDER BY pd.code)
                                     FROM public.task_predecessors tp JOIN public.task_definitions pd ON pd.id = tp.predecessor_id
                                     WHERE tp.task_def_id = td.id), '[]'::jsonb),
      'has_documents', td.has_documents, 'is_milestone_task', td.is_milestone_task, 'counts_toward_milestone', td.counts_toward_milestone, 'claim_pool', td.claim_pool,
      'approval_levels', td.approval_levels, 'condition_rule', td.condition_rule, 'default_external_party', td.default_external_party::text,
      'is_active', td.is_active, 'version', td.version) ORDER BY st.seq, td.sort_order, td.code)
    FROM public.task_definitions td JOIN public.stage_definitions st ON st.id = td.stage_id
    WHERE td.workflow_id = w AND (p_include_inactive OR td.is_active)), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. SLA start event READY (rule 6): the day the task itself became ready (opened). The wrapper idiom of 0076/0145: the earlier
--    function is renamed and the new one defers to it for every other start event.
-- ---------------------------------------------------------------------------------------------------------------------
ALTER FUNCTION public.sla_start_ref_valid(text, uuid) RENAME TO sla_start_ref_valid_pre_9528;
CREATE FUNCTION public.sla_start_ref_valid(p_ref text, p_workflow uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT p_ref = 'READY' OR public.sla_start_ref_valid_pre_9528(p_ref, p_workflow)
$$;

ALTER FUNCTION public.sla_resolve_start(uuid, text) RENAME TO sla_resolve_start_pre_9528;
CREATE FUNCTION public.sla_resolve_start(p_task uuid, p_ref text) RETURNS date
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE;
BEGIN
  IF p_ref IS DISTINCT FROM 'READY' THEN RETURN public.sla_resolve_start_pre_9528(p_task, p_ref); END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF t.state = 'locked' THEN RETURN NULL; END IF;   -- not ready yet: the clock waits
  RETURN coalesce(t.level_opened_at::date, t.actual_start, t.path_frozen_at::date, public.cal_today());
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Ownership and execute rights (the 0076/0145 idiom)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'wf_dep_open_ok(uuid,text,integer)', 'wf_dep_finish_ok(uuid,text,integer)', 'wf_dep_lag_tick()', 'admin_wf_link_set(integer,integer,text,text,text,integer,text,text)',
    'sla_start_ref_valid(text,uuid)', 'sla_resolve_start(uuid,text)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['wf_dep_open_ok(uuid,text,integer)', 'wf_dep_lag_tick()', 'admin_wf_link_set(integer,integer,text,text,text,integer,text,text)', 'sla_start_ref_valid(text,uuid)', 'sla_resolve_start(uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.task_predecessors TO pmis_definer;
