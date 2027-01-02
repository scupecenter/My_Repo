-- 9902_integration_outbox_reliability (contract 0.15.9902, plan 14 / decision 430, carrier #3784): the outbox
-- reliability forward fix for 9572. Mirror: db/sql/9902_integration_outbox_reliability.sql (kept byte-identical).
-- 9572 is applied on main and is never edited; this later migration (9902 sorts after 9572-9581 and 9780 in the
-- lexicographic order, before the 9998 definer-door patch) owns the whole effect:
--   1. One enqueue door (integration_outbox_enqueue) with a stable dedupe_key: the same pending effect enqueued
--      again (a no-op record update, a repeated link change, a retried producer) returns the existing row and
--      writes nothing twice. A processed or dead effect may be enqueued again as a new row, so a later identical
--      state is never suppressed by history and a dead decision is never lost.
--   2. Claim counts the attempt and leases the row (next_attempt_at); done clears the error; a fanout failure is
--      recorded by integration_outbox_fail (attempts, last_error, exponential backoff from the outbox settings)
--      and, at the attempt cap, parked dead (dead_at) instead of being reclaimed invisibly forever.
--   3. Dead outbox rows are visible in integration_deadletter_json (outbox_dead) beside the dead deliveries, and
--      an admin requeues one with a reason (audited); there is no discard for an outbox row, so the decision
--      survives until it is retried. The delta feed carries the dedupe_key as the receiver's stable identity.
-- Additive, SAFE TO REPEAT.

ALTER TABLE public.integration_outbox
  ADD COLUMN IF NOT EXISTS dedupe_key text,
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS dead_at timestamptz;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'integration_outbox_attempts_nonnegative'
                 AND conrelid = 'public.integration_outbox'::regclass) THEN
    ALTER TABLE public.integration_outbox
      ADD CONSTRAINT integration_outbox_attempts_nonnegative CHECK (attempts >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'integration_outbox_not_both_done_and_dead'
                 AND conrelid = 'public.integration_outbox'::regclass) THEN
    ALTER TABLE public.integration_outbox
      ADD CONSTRAINT integration_outbox_not_both_done_and_dead CHECK (processed_at IS NULL OR dead_at IS NULL);
  END IF;
END $$;

-- Rows written before this migration keep a stable identity of their own; nothing is merged or dropped.
UPDATE public.integration_outbox SET dedupe_key = 'legacy:' || id::text WHERE dedupe_key IS NULL;

-- One pending row per effect. Processed and dead rows keep their key for audit but do not block a new enqueue.
CREATE UNIQUE INDEX IF NOT EXISTS integration_outbox_pending_dedupe
  ON public.integration_outbox (dedupe_key)
  WHERE dedupe_key IS NOT NULL AND processed_at IS NULL AND dead_at IS NULL;
CREATE INDEX IF NOT EXISTS integration_outbox_due_retry
  ON public.integration_outbox (next_attempt_at, id)
  WHERE processed_at IS NULL AND dead_at IS NULL;
CREATE INDEX IF NOT EXISTS integration_outbox_dead
  ON public.integration_outbox (dead_at DESC) WHERE dead_at IS NOT NULL;

-- The single owner of an outbox effect: every producer (the record trigger, the link trigger) enqueues here.
CREATE OR REPLACE FUNCTION public.integration_outbox_enqueue(p_register_key text, p_record_id uuid, p_op text,
  p_payload jsonb, p_dedupe_key text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id bigint;
BEGIN
  IF p_op NOT IN ('upsert', 'delete', 'link_changed') THEN
    RAISE EXCEPTION 'integration outbox: not an op' USING ERRCODE = 'check_violation';
  END IF;
  IF p_dedupe_key IS NULL OR btrim(p_dedupe_key) = '' THEN
    RAISE EXCEPTION 'integration outbox: a dedupe_key is required' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.integration_outbox (register_key, record_id, op, payload, dedupe_key)
  VALUES (p_register_key, p_record_id, p_op, coalesce(p_payload, '{}'::jsonb), p_dedupe_key)
  ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL AND processed_at IS NULL AND dead_at IS NULL
  DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    SELECT id INTO v_id FROM public.integration_outbox
     WHERE dedupe_key = p_dedupe_key AND processed_at IS NULL AND dead_at IS NULL;
  END IF;
  RETURN v_id;
END $$;

-- The write trigger of register_records (9572), now through the enqueue door: the dedupe_key is the stable hash
-- of the effect itself (register, record, entity, version chain, state, data, custom; the optimistic-lock counter is not part of the effect), so a repeated or no-op
-- update of the same state is one pending row, and any real change is a new effect.
CREATE OR REPLACE FUNCTION public.integration_outbox_track() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; v_op text; v_key text;
BEGIN
  IF NOT public.integration_outbox_enabled() THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  r := coalesce(NEW, OLD);
  v_op := CASE WHEN TG_OP = 'DELETE' THEN 'delete' ELSE 'upsert' END;
  v_key := 'record:' || encode(digest(convert_to(concat_ws('|', r.register_key, r.id::text, r.entity_id::text,
    r.version_no::text, r.state, coalesce(r.record_type, ''), v_op,
    coalesce(r.data, '{}'::jsonb)::text, coalesce(r.custom, '{}'::jsonb)::text), 'UTF8'), 'sha256'), 'hex');
  IF TG_OP = 'DELETE' THEN
    PERFORM public.integration_outbox_enqueue(OLD.register_key, OLD.id, 'delete',
      jsonb_build_object('entity_id', OLD.entity_id, 'record_type', OLD.record_type), v_key);
    RETURN OLD;
  END IF;
  PERFORM public.integration_outbox_enqueue(NEW.register_key, NEW.id, 'upsert',
    jsonb_build_object('entity_id', NEW.entity_id, 'record_type', NEW.record_type, 'state', NEW.state), v_key);
  RETURN NEW;
END $$;

-- link_changed rows (9574) through the same door, keyed by the stable hash of the change payload.
CREATE OR REPLACE FUNCTION public.integration_link_track() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row_data jsonb; rk text; v_payload jsonb;
BEGIN
  IF NOT public.integration_outbox_enabled() THEN RETURN coalesce(NEW, OLD); END IF;
  row_data := to_jsonb(coalesce(NEW, OLD));
  IF coalesce(row_data ->> 'link_type', row_data ->> 'erp_entity') IS NULL THEN RETURN coalesce(NEW, OLD); END IF;
  rk := coalesce(NEW.register_key, OLD.register_key);
  v_payload := jsonb_build_object('register_key', rk, 'field_code', row_data ->> 'field_code',
    'target_register', row_data ->> 'target_register', 'link_type', row_data ->> 'link_type',
    'erp_entity', row_data ->> 'erp_entity', 'erp_relation', row_data ->> 'erp_relation',
    'deleted', TG_OP = 'DELETE');
  PERFORM public.integration_outbox_enqueue(rk, NULL, 'link_changed', v_payload,
    'link:' || encode(digest(convert_to(v_payload::text, 'UTF8'), 'sha256'), 'hex'));
  RETURN coalesce(NEW, OLD);
END $$;

-- The worker drain claim: due pending rows only (never dead, never before their retry time), each claim counts
-- one attempt and leases the row for two minutes, so a crashed worker's row returns and its attempts stay visible.
DROP FUNCTION IF EXISTS public.integration_outbox_claim(integer);
CREATE FUNCTION public.integration_outbox_claim(p_limit integer)
RETURNS TABLE (id bigint, register_key text, record_id uuid, op text, payload jsonb, occurred_at timestamptz,
  dedupe_key text, attempts integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_claim runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT o.id FROM public.integration_outbox o
     WHERE o.processed_at IS NULL AND o.dead_at IS NULL AND o.next_attempt_at <= now()
     ORDER BY o.id LIMIT least(greatest(coalesce(p_limit, 50), 1), 500)
     FOR UPDATE SKIP LOCKED)
  UPDATE public.integration_outbox o
     SET attempts = o.attempts + 1, last_attempt_at = now(), next_attempt_at = now() + interval '2 minutes'
    FROM due WHERE o.id = due.id
  RETURNING o.id, o.register_key, o.record_id, o.op, o.payload, o.occurred_at, o.dedupe_key, o.attempts;
END $$;

-- Done is idempotent: an already processed or dead row is not counted and never resurrected.
CREATE OR REPLACE FUNCTION public.integration_outbox_done(p_ids bigint[]) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_done runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH u AS (UPDATE public.integration_outbox SET processed_at = now(), last_error = NULL
              WHERE id = ANY (p_ids) AND processed_at IS NULL AND dead_at IS NULL RETURNING 1)
  SELECT count(*)::int INTO n FROM u;
  RETURN n;
END $$;

-- A fanout failure, recorded where an admin can see it: last_error always, a backed-off retry while attempts
-- remain (outbox.max_attempts / outbox.base_seconds in integrations.global, defaults 5 and 60), else dead-letter.
-- The row and its payload are kept either way; nothing is silently dropped.
CREATE OR REPLACE FUNCTION public.integration_outbox_fail(p_id bigint, p_error text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.integration_outbox%ROWTYPE; cfg jsonb; maxa int; base int; delay int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_fail runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO o FROM public.integration_outbox WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF o.processed_at IS NOT NULL THEN RETURN 'processed'; END IF;
  IF o.dead_at IS NOT NULL THEN RETURN 'dead'; END IF;
  SELECT value -> 'outbox' INTO cfg FROM public.settings WHERE key = 'integrations.global';
  maxa := CASE WHEN coalesce(cfg ->> 'max_attempts', '') ~ '^[0-9]+$' THEN (cfg ->> 'max_attempts')::int ELSE 5 END;
  base := CASE WHEN coalesce(cfg ->> 'base_seconds', '') ~ '^[0-9]+$' THEN (cfg ->> 'base_seconds')::int ELSE 60 END;
  maxa := least(greatest(maxa, 1), 20);
  base := least(greatest(base, 1), 3600);
  IF greatest(o.attempts, 1) >= maxa THEN
    UPDATE public.integration_outbox
       SET attempts = greatest(attempts, 1), dead_at = now(), last_attempt_at = now(),
           last_error = left(coalesce(nullif(btrim(p_error), ''), 'fanout failed'), 500)
     WHERE id = p_id;
    RETURN 'dead';
  END IF;
  delay := least(base * (2 ^ greatest(o.attempts - 1, 0))::int, 3600);
  UPDATE public.integration_outbox
     SET attempts = greatest(attempts, 1), last_attempt_at = now(),
         next_attempt_at = now() + make_interval(secs => delay),
         last_error = left(coalesce(nullif(btrim(p_error), ''), 'fanout failed'), 500)
   WHERE id = p_id;
  RETURN 'retry';
END $$;

-- The delta/tombstone feed (9572) carries the stable dedupe_key and the attempt state of each row.
CREATE OR REPLACE FUNCTION public.integration_outbox_since(p_register text, p_cursor bigint, p_limit integer, p_op text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 500), 1), 5000); res jsonb;
BEGIN
  PERFORM public.integration_feed_gate();
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(row) FROM (
      SELECT jsonb_build_object('id', o.id, 'record_id', o.record_id, 'op', o.op, 'payload', o.payload,
        'occurred_at', o.occurred_at, 'dedupe_key', o.dedupe_key, 'attempts', o.attempts,
        'last_error', o.last_error, 'dead_at', o.dead_at) AS row
      FROM public.integration_outbox o
      WHERE (p_register IS NULL OR o.register_key = p_register) AND o.id > coalesce(p_cursor, 0)
        AND (p_op IS NULL OR o.op = p_op)
      ORDER BY o.id LIMIT lim) q), '[]'),
    'cursor', coalesce((SELECT max(o.id) FROM public.integration_outbox o
      WHERE (p_register IS NULL OR o.register_key = p_register) AND o.id > coalesce(p_cursor, 0)
        AND (p_op IS NULL OR o.op = p_op)), p_cursor, 0)) INTO res;
  PERFORM public.integration_feed_audit_read(CASE WHEN p_op = 'delete' THEN 'tombstones' ELSE 'delta' END,
    jsonb_array_length(res -> 'rows'), coalesce(p_cursor, 0));
  RETURN res;
END $$;

-- The Dead letter screen (9574) also shows the dead outbox rows (outbox_dead; an outbox row belongs to no link,
-- so a link filter answers an empty outbox list). Failure is visible with its attempts and last error.
CREATE OR REPLACE FUNCTION public.integration_deadletter_json(p_link uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'dead', coalesce((SELECT jsonb_agg(row) FROM (
      SELECT jsonb_build_object('id', v.id, 'link_id', v.link_id, 'register_key', v.register_key, 'record_id', v.record_id,
        'op', v.op, 'attempts', v.attempts, 'last_status', v.last_status, 'last_error', v.last_error, 'created_at', v.created_at) AS row
      FROM public.integration_deliveries v
      WHERE v.status = 'dead' AND (p_link IS NULL OR v.link_id = p_link)
      ORDER BY v.created_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) q), '[]'),
    'outbox_dead', CASE WHEN p_link IS NOT NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(row) FROM (
      SELECT jsonb_build_object('id', o.id, 'register_key', o.register_key, 'record_id', o.record_id, 'op', o.op,
        'dedupe_key', o.dedupe_key, 'attempts', o.attempts, 'last_error', o.last_error,
        'occurred_at', o.occurred_at, 'dead_at', o.dead_at) AS row
      FROM public.integration_outbox o
      WHERE o.dead_at IS NOT NULL
      ORDER BY o.dead_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) q), '[]') END);
END $$;

-- An admin retries a dead outbox row: attempts reset, due at once, reason required, audited. No discard door:
-- the parked decision is retried or stays visible, it is never closed unseen.
CREATE OR REPLACE FUNCTION public.admin_integration_outbox_requeue(p_id bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_outbox%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.integration_outbox WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.dead_at IS NULL THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.integration_outbox
     SET dead_at = NULL, attempts = 0, last_error = NULL, next_attempt_at = now()
   WHERE id = p_id;
  PERFORM public.log_audit_write('integration_outbox_requeued', 'integration_outbox', p_id::text, to_jsonb(cur),
    to_jsonb((SELECT o FROM public.integration_outbox o WHERE o.id = p_id)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'queued', 'dedupe_key', cur.dedupe_key);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_outbox_enqueue(text,uuid,text,jsonb,text)', 'integration_outbox_track()',
    'integration_link_track()', 'integration_outbox_claim(integer)', 'integration_outbox_done(bigint[])',
    'integration_outbox_fail(bigint,text)', 'integration_outbox_since(text,bigint,integer,text)',
    'integration_deadletter_json(uuid,integer)', 'admin_integration_outbox_requeue(bigint,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['integration_outbox_claim(integer)', 'integration_outbox_done(bigint[])',
      'integration_outbox_fail(bigint,text)', 'integration_outbox_since(text,bigint,integer,text)',
      'integration_deadletter_json(uuid,integer)', 'admin_integration_outbox_requeue(bigint,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
