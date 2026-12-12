-- Migration 10442 (C4-3): lock management — bulk lock/unlock, statistics, stale review.
-- Additive; no table moves, no data moves, no new permission key, no role, no access widening.
--   1. lock_settings key 'locks.bulk.max_records' (default 100): the most records in one bulk action.
--      stale_review_days is NOT stored here: it is read from C4-2's key 'locks.records.lifecycle'
--      (then a scalar key, then 90 days) — one setting, one owner.
--   2. lock_bulk_set(kind, targets, locked, reason): validate-all-then-apply, atomic. Every record
--      is checked first (the same right as locking the target, via ent_lock_require, plus the
--      transition validity); when any record fails, nothing is applied and the refusal carries the
--      per-record report. On success one bulk_action_id links every audit row of the action.
--   3. lock_stats(): open locks by kind, the oldest lock, the top lockers, the open column locks.
--   4. lock_stale_list(days): the open locks older than the review age, oldest first.
--   5. lock_stale_alert_tick(): the periodic stale alert — System Admins, kind followed_change,
--      deduped by title for 7 days (notify_emit 'title_window'). Idempotent: a run with no stale
--      locks writes nothing.
--   6. lock_open_list(): the one read door for the export (records + columns, via ent_lock_list).
-- The five kinds refuse in the door until L4-1 extends it (ent_lock_require): a bulk action on
-- them is rejected with the per-record report — fail-closed, not an error in this PR.
-- Data reset: no new table; lock_settings is KEEP (added by the C4-1/C4-2 migrations, repeated
-- here idempotently so this migration is complete alone).

CREATE TABLE IF NOT EXISTS lock_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL DEFAULT '{}'::jsonb,
  version    integer NOT NULL DEFAULT 0,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.lock_settings (key, value) VALUES ('locks.bulk.max_records', '100'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- The stale-review age, in days: C4-2's lifecycle blob first, then a scalar key, then 90.
CREATE OR REPLACE FUNCTION lock_stale_days() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(
    (SELECT (value ->> 'stale_review_days')::integer FROM public.lock_settings WHERE key = 'locks.records.lifecycle'),
    (SELECT (value::text)::integer FROM public.lock_settings WHERE key = 'locks.records.stale_review_days'),
    90)
$$;

CREATE OR REPLACE FUNCTION lock_bulk_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'max_records', coalesce((SELECT (value::text)::integer FROM public.lock_settings WHERE key = 'locks.bulk.max_records'), 100),
    'stale_review_days', public.lock_stale_days(),
    'version', coalesce((SELECT version FROM public.lock_settings WHERE key = 'locks.bulk.max_records'), 0))
$$;

CREATE OR REPLACE FUNCTION admin_set_lock_bulk_settings(p_settings jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); old integer; ver integer; cur integer;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object' OR NOT (p_settings ? 'max_records') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/max_records', 'required', 'The bulk maximum is required.')));
  END IF;
  IF jsonb_typeof(p_settings -> 'max_records') <> 'number' OR (p_settings ->> 'max_records')::numeric < 1
    OR (p_settings ->> 'max_records')::numeric > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/max_records', 'invalid', 'The bulk maximum is 1 to 1000 records.')));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  cur := (p_settings ->> 'max_records')::integer;
  SELECT (value::text)::integer, version INTO old, ver FROM public.lock_settings WHERE key = 'locks.bulk.max_records' FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO public.lock_settings (key, value, version) VALUES ('locks.bulk.max_records', to_jsonb(cur), 1);
    ver := 1;
  ELSE
    IF p_version IS NOT NULL AND p_version <> ver THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The settings changed since you read them.'));
    END IF;
    UPDATE public.lock_settings SET value = to_jsonb(cur), version = ver + 1, updated_by = actor, updated_at = now()
      WHERE key = 'locks.bulk.max_records';
    ver := ver + 1;
  END IF;
  PERFORM public.log_audit_write('lock_bulk_settings_update', 'settings', 'locks.bulk.max_records',
    jsonb_build_object('max_records', coalesce(old, 100)), jsonb_build_object('max_records', cur), btrim(p_reason));
  RETURN public.lock_bulk_settings_json();
END $$;

CREATE OR REPLACE FUNCTION lock_bulk_set(p_kind text, p_targets uuid[], p_locked boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); maxn integer; bulk uuid := gen_random_uuid();
  kinds text[] := ARRAY['wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'register_record',
    'site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk'];
  failures jsonb := '[]'::jsonb; applied jsonb := '[]'::jsonb;
  tid uuid; was boolean; seen uuid[] := ARRAY[]::uuid[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (p_kind = ANY(kinds)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'Unknown lock target.')));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  maxn := coalesce((SELECT (value::text)::integer FROM public.lock_settings WHERE key = 'locks.bulk.max_records'), 100);
  IF p_targets IS NULL OR cardinality(p_targets) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/targets', 'required', 'At least one record is required.')));
  END IF;
  IF cardinality(p_targets) > maxn THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/targets', 'too_many', 'At most ' || maxn || ' records in one bulk action.')));
  END IF;
  -- Validate all, then apply: a single failure rejects the whole action with the report.
  FOREACH tid IN ARRAY p_targets LOOP
    IF tid = ANY(seen) THEN
      failures := failures || jsonb_build_object('id', tid::text, 'error', 'duplicate');
      CONTINUE;
    END IF;
    seen := seen || tid;
    BEGIN
      PERFORM public.ent_lock_require(p_kind, tid);
    EXCEPTION WHEN OTHERS THEN
      failures := failures || jsonb_build_object('id', tid::text, 'error', 'door_refused');
      CONTINUE;
    END;
    was := EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = tid AND l.unlocked_at IS NULL);
    IF p_locked AND was THEN
      failures := failures || jsonb_build_object('id', tid::text, 'error', 'already_locked');
    ELSIF NOT p_locked AND NOT was THEN
      failures := failures || jsonb_build_object('id', tid::text, 'error', 'not_locked');
    END IF;
  END LOOP;
  IF jsonb_array_length(failures) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('bulk_action_id', bulk::text, 'failures', failures,
      'errors', public.reg_err_item('/targets', 'bulk_refused', 'The bulk action was refused: see failures.')));
  END IF;
  FOREACH tid IN ARRAY p_targets LOOP
    was := EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = tid AND l.unlocked_at IS NULL);
    IF p_locked THEN
      INSERT INTO public.entity_locks (target_kind, target_id, reason, locked_by) VALUES (p_kind, tid, btrim(p_reason), actor);
    ELSE
      UPDATE public.entity_locks SET unlocked_by = actor, unlocked_at = now(), unlock_reason = btrim(p_reason)
        WHERE target_kind = p_kind AND target_id = tid AND unlocked_at IS NULL;
    END IF;
    PERFORM public.log_audit_write(CASE WHEN p_locked THEN 'entity_lock' ELSE 'entity_unlock' END, p_kind, tid::text,
      jsonb_build_object('locked', was), jsonb_build_object('locked', p_locked, 'bulk_action_id', bulk::text), btrim(p_reason));
    applied := applied || jsonb_build_object('id', tid::text, 'locked', p_locked);
  END LOOP;
  RETURN jsonb_build_object('bulk_action_id', bulk::text, 'applied', applied, 'failed', '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION lock_stats() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'total_open', (SELECT count(*) FROM public.entity_locks WHERE unlocked_at IS NULL),
    'column_locks_open', (SELECT count(*) FROM public.entity_column_locks WHERE unlocked_at IS NULL),
    'by_kind', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', target_kind, 'count', n) ORDER BY n DESC)
      FROM (SELECT target_kind, count(*) AS n FROM public.entity_locks WHERE unlocked_at IS NULL GROUP BY target_kind) s), '[]'::jsonb),
    'oldest', (SELECT to_jsonb(x) FROM (SELECT l.target_kind AS kind, l.target_id::text AS id, l.reason,
        l.locked_at::text AS locked_at, u.display_name AS locked_by
      FROM public.entity_locks l LEFT JOIN public.users u ON u.id = l.locked_by
      WHERE l.unlocked_at IS NULL ORDER BY l.locked_at ASC LIMIT 1) x),
    'top_lockers', coalesce((SELECT jsonb_agg(jsonb_build_object('locked_by', display_name, 'count', n) ORDER BY n DESC)
      FROM (SELECT u.display_name, count(*) AS n FROM public.entity_locks l LEFT JOIN public.users u ON u.id = l.locked_by
        WHERE l.unlocked_at IS NULL GROUP BY u.display_name ORDER BY n DESC LIMIT 5) s), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION lock_stale_list(p_days integer DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'days', coalesce(p_days, public.lock_stale_days()),
    'stale', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.locked_at ASC) FROM (
      SELECT l.target_kind AS kind, l.target_id::text AS id, l.reason, l.locked_at::text AS locked_at,
        u.display_name AS locked_by,
        CASE l.target_kind
          WHEN 'daily_plan' THEN (SELECT p.plan_date::text FROM public.daily_plans p WHERE p.id = l.target_id)
          WHEN 'daily_plan_row' THEN (SELECT p.plan_date::text FROM public.daily_plan_rows r JOIN public.daily_plans p ON p.id = r.plan_id WHERE r.id = l.target_id)
          WHEN 'site' THEN (SELECT r.register_key FROM public.register_records r WHERE r.id = l.target_id)
          WHEN 'company' THEN (SELECT r.register_key FROM public.register_records r WHERE r.id = l.target_id)
          WHEN 'task' THEN (SELECT r.register_key FROM public.register_records r WHERE r.id = l.target_id)
          WHEN 'snag' THEN (SELECT r.register_key FROM public.register_records r WHERE r.id = l.target_id)
          WHEN 'document' THEN (SELECT r.register_key FROM public.register_records r WHERE r.id = l.target_id)
        END AS label
      FROM public.entity_locks l LEFT JOIN public.users u ON u.id = l.locked_by
      WHERE l.unlocked_at IS NULL AND l.locked_at < now() - make_interval(days => coalesce(p_days, public.lock_stale_days()))
      ORDER BY l.locked_at ASC LIMIT 500) x), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION lock_stale_alert_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE stale jsonb; n integer; days integer; by_kind text; notified integer := 0;
BEGIN
  stale := public.lock_stale_list(NULL);
  n := jsonb_array_length(stale -> 'stale');
  days := (stale ->> 'days')::integer;
  IF n = 0 THEN RETURN jsonb_build_object('stale', 0, 'notified', 0); END IF;
  SELECT string_agg(kind || ': ' || cnt, ', ' ORDER BY cnt DESC) INTO by_kind FROM (
    SELECT target_kind AS kind, count(*) AS cnt FROM public.entity_locks
    WHERE unlocked_at IS NULL AND locked_at < now() - make_interval(days => days) GROUP BY target_kind) s;
  notified := public.notify_emit(ARRAY(SELECT public.notify_admin_ids()), 'followed_change',
    n || ' stale lock(s) need review (older than ' || days || ' days)',
    'Open locks older than ' || days || ' days: ' || coalesce(by_kind, '') || '. Review them in the central locks list.',
    NULL, NULL, NULL, 'locks', 'title_window', interval '7 days');
  RETURN jsonb_build_object('stale', n, 'notified', notified);
END $$;

CREATE OR REPLACE FUNCTION lock_open_list() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.ent_lock_list(NULL)
$$;

DO $$
BEGIN
  ALTER TABLE lock_settings OWNER TO pmis_definer;
  ALTER FUNCTION lock_stale_days() OWNER TO pmis_definer;
  ALTER FUNCTION lock_bulk_settings_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_lock_bulk_settings(jsonb, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION lock_bulk_set(text, uuid[], boolean, text) OWNER TO pmis_definer;
  ALTER FUNCTION lock_stats() OWNER TO pmis_definer;
  ALTER FUNCTION lock_stale_list(integer) OWNER TO pmis_definer;
  ALTER FUNCTION lock_stale_alert_tick() OWNER TO pmis_definer;
  ALTER FUNCTION lock_open_list() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION lock_stale_days(), lock_bulk_settings_json(), admin_set_lock_bulk_settings(jsonb, text, integer),
    lock_bulk_set(text, uuid[], boolean, text), lock_stats(), lock_stale_list(integer), lock_stale_alert_tick(),
    lock_open_list() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION lock_stale_days(), lock_bulk_settings_json(), admin_set_lock_bulk_settings(jsonb, text, integer),
    lock_bulk_set(text, uuid[], boolean, text), lock_stats(), lock_stale_list(integer), lock_stale_alert_tick(),
    lock_open_list() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON lock_settings TO pmis_app;
    GRANT EXECUTE ON FUNCTION lock_stale_days(), lock_bulk_settings_json(), admin_set_lock_bulk_settings(jsonb, text, integer),
      lock_bulk_set(text, uuid[], boolean, text), lock_stats(), lock_stale_list(integer), lock_stale_alert_tick(),
      lock_open_list() TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): KEEP, like entity_locks (0345 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''lock_settings''' IN def) = 0 THEN
    IF position('''user_sessions''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''user_sessions''', '''user_sessions'', ''lock_settings''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.lock_settings TO pmis_reset_owner;
