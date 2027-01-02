-- BR1 (P-M18 + P-L15): door checks on the relationships functions of 9111. Bodies as in 9111 plus the checks; no new table, key or grant.
CREATE OR REPLACE FUNCTION register_links_seed_defaults() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  PERFORM public.arc19_caller_check('register_links_seed_defaults');
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  INSERT INTO public.register_links (register_key, field_code, target_register, target_record_type,
    same_site, label_fields, enforce, sort_order)
  SELECT c.register_key, c.field_code, c.target_register, c.target_record_type, c.same_site,
         c.label_fields, c.enforce, c.sort_order
  FROM public.register_link_catalogue c
  WHERE EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = c.register_key)
    AND EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = c.target_register)
  ON CONFLICT (register_key, field_code) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION admin_reassign_user_work_v2(p_from uuid, p_to uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nt integer; nr integer; nv integer; st integer := 0; sr integer := 0; sv integer := 0;
BEGIN
  PERFORM public.arc19_caller_check('admin_reassign_user_work_v2');
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  IF p_from = p_to OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_to AND deleted_at IS NULL
      AND status = 'active') THEN
    RAISE EXCEPTION 'successor must be another active user' USING ERRCODE = 'check_violation'; END IF;
  -- p_to must be eligible for the level each item is waiting at; items it cannot act on stay with p_from (counted as skipped).
  SELECT count(*) INTO st FROM public.task_instances t
   WHERE t.ball_in_court_user_id = p_from AND t.state IN ('open', 'entry', 'in_review', 'in_approval')
     AND NOT public.wf_is_eligible(t.id, public.wf_kind(public.wf_task_levels(t.id), t.current_level), p_to);
  UPDATE public.task_instances t SET ball_in_court_user_id = p_to
   WHERE t.ball_in_court_user_id = p_from AND t.state IN ('open', 'entry', 'in_review', 'in_approval')
     AND public.wf_is_eligible(t.id, public.wf_kind(public.wf_task_levels(t.id), t.current_level), p_to);
  GET DIAGNOSTICS nt = ROW_COUNT;
  SELECT count(*) INTO sr FROM public.register_records r
   WHERE r.ball_in_court_user_id = p_from AND r.is_current AND r.state IN ('entry', 'in_review', 'in_approval')
     AND NOT public.reg_is_eligible(r.id, CASE r.state WHEN 'entry' THEN 'entry' WHEN 'in_review' THEN 'review' ELSE 'approve' END, p_to);
  UPDATE public.register_records r SET ball_in_court_user_id = p_to
   WHERE r.ball_in_court_user_id = p_from AND r.is_current AND r.state IN ('entry', 'in_review', 'in_approval')
     AND public.reg_is_eligible(r.id, CASE r.state WHEN 'entry' THEN 'entry' WHEN 'in_review' THEN 'review' ELSE 'approve' END, p_to);
  GET DIAGNOSTICS nr = ROW_COUNT;
  -- pending approval votes: the successor takes a vote only where eligible for that level of that task
  DELETE FROM public.task_level_voters v WHERE v.user_id = p_from AND v.voted_at IS NULL
    AND public.wf_is_eligible(v.task_id, public.wf_kind(public.wf_task_levels(v.task_id), v.level), p_to)
    AND EXISTS (SELECT 1 FROM public.task_level_voters w WHERE w.task_id = v.task_id
                AND w.level = v.level AND w.round = v.round AND w.user_id = p_to);
  SELECT count(*) INTO sv FROM public.task_level_voters v WHERE v.user_id = p_from AND v.voted_at IS NULL
    AND NOT public.wf_is_eligible(v.task_id, public.wf_kind(public.wf_task_levels(v.task_id), v.level), p_to);
  UPDATE public.task_level_voters v SET user_id = p_to WHERE v.user_id = p_from AND v.voted_at IS NULL
    AND public.wf_is_eligible(v.task_id, public.wf_kind(public.wf_task_levels(v.task_id), v.level), p_to);
  GET DIAGNOSTICS nv = ROW_COUNT;
  IF public.relationships_setting('relationships.lifecycle_sync_user', false) AND (nt + nr + nv) > 0 THEN
    PERFORM public.notify('work_reassigned', 'user', p_to, ARRAY[p_to],
      'Work reassigned to you / أُعيد إسناد عمل إليك', btrim(p_reason), NULL);
  END IF;
  PERFORM public.log_audit_write('user_work_reassigned', 'user', p_from::text, NULL,
    jsonb_build_object('to', p_to, 'tasks', nt, 'records', nr, 'approval_votes', nv,
      'skipped', jsonb_build_object('tasks', st, 'records', sr, 'approval_votes', sv)), btrim(p_reason));
  RETURN jsonb_build_object('from', p_from, 'to', p_to, 'tasks', nt, 'records', nr, 'approval_votes', nv,
    'skipped', jsonb_build_object('tasks', st, 'records', sr, 'approval_votes', sv));
END $$;

CREATE OR REPLACE FUNCTION reciprocal_link_propose() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k record; tgt record; rcpts uuid[];
BEGIN
  PERFORM public.arc19_caller_check('reciprocal_link_propose');
  IF NEW.state = 'voided' OR NOT NEW.is_current
     OR NOT public.relationships_setting('relationships.reciprocal_proposals', true) THEN RETURN NEW; END IF;
  FOR k IN SELECT * FROM public.register_links
            WHERE is_active AND direction = 'two_way' AND reciprocal_field IS NOT NULL
              AND register_key = NEW.register_key AND coalesce(NEW.data ->> field_code, '') <> '' LOOP
    SELECT * INTO tgt FROM public.register_records t
     WHERE t.register_key = k.target_register AND t.is_current AND t.state <> 'voided'
       AND (t.id::text = NEW.data ->> k.field_code OR t.entity_id::text = NEW.data ->> k.field_code)
     LIMIT 1;
    -- the writer must be able to read the target record (region scope); else no proposal and nothing about it is revealed
    IF FOUND AND NOT public.app_region_read(tgt.is_global, tgt.region_id) THEN CONTINUE; END IF;
    IF FOUND AND coalesce(tgt.data ->> k.reciprocal_field, '') NOT IN (NEW.id::text, NEW.entity_id::text) THEN
      INSERT INTO public.reciprocal_link_proposals (source_record, target_record, target_entity,
        target_register, target_field, before_value, after_value)
      VALUES (NEW.id, tgt.id, tgt.entity_id, tgt.register_key, k.reciprocal_field,
        tgt.data ->> k.reciprocal_field, NEW.entity_id::text)
      ON CONFLICT (source_record, target_record, target_field, after_value) DO NOTHING;
      IF FOUND THEN
        SELECT array_agg(DISTINCT u) INTO rcpts FROM unnest(ARRAY[tgt.created_by, tgt.ball_in_court_user_id]) u WHERE u IS NOT NULL;
        IF rcpts IS NOT NULL THEN
          PERFORM public.notify('link_proposal', 'register_record', tgt.id, rcpts,
            'Reciprocal link proposed / اقتُرح رابط متبادل', k.reciprocal_field, NULL);
        END IF;
      END IF;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['register_links_seed_defaults()', 'admin_reassign_user_work_v2(uuid,uuid,text)', 'reciprocal_link_propose()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_reassign_user_work_v2(uuid, uuid, text) TO sham_app;
  END IF;
END $$;
