-- 202701021537_integration_outbox_one_queue (#3336 audit wave): ONE outbox.
-- Mirror: db/sql/202701021537_integration_outbox_one_queue.sql (byte-identical).
--
-- 999504/999506 moved the ERP rows into automation_event_outbox but left the
-- parallel integration_outbox table alive for every non-ERP user: the
-- register/link change triggers (9572/9574/9902), the delta/tombstone feeds
-- (9575), the fanout claim/done/fail doors and dead-letter/requeue (9902),
-- the outbound build/fanout (9574/9579/9780), the rollback batch read
-- (9577), the share-link mirror (999686), the Teams decision event (99986)
-- and project orchestration emit (999997, through the enqueue door).
-- This migration finishes the move and drops the parallel table:
--   * every remaining row is copied into automation_event_outbox
--     (source 'integration', event = the old op, subject carries
--     register_key/record_id/payload/batch_id/dedupe_key/legacy_id;
--     any erp:% row left behind lands as source 'erp', the 999504 shape),
--     status/attempts/last_error/available/processed/dead state preserved;
--   * integration_deliveries.outbox_id is remapped legacy id -> the new
--     automation seq and bound by FK to automation_event_outbox(seq)
--     ON DELETE SET NULL (delivery history is a log; a purged outbox row
--     never deletes it), orphan references are nulled before the FK;
--   * every writer/reader/counter door above is restated on
--     automation_event_outbox with its exact name, signature, job gate and
--     return shape (ids are now the automation seq, still bigint), so the
--     API drain, the feeds and every producer keep working unchanged;
--   * the automation drain (99994, patched by 999998 and by the connector
--     framework) is patched in place to never dispatch or auto-replay
--     source 'integration'/'erp' rows: those rows are consumed by the
--     integration fanout claim and counted by the ERP counters, not by
--     automation flows, and they never block an automation subject;
--   * data_reset_plan/data_reset_core lose the dropped table (the one
--     outbox is already in the reset plan as a log, 4297);
--   * DROP TABLE integration_outbox. No parallel queue remains.
-- Number: 9999991 sorts after 999997 (payment/orchestration) and 999998
-- (tower drain patch) and before 999999_register_effects_outbox in
-- lexicographic order, so every producer/consumer definition it restates
-- is already final; verified free on main, in the reservation registry
-- and in open-PR search 2026-12-27. Adds no table, no trigger, no role,
-- no permission key. Additive and repeatable: a second run finds no
-- legacy table and restates the same doors.

-- Lookup indexes for the integration slice of the one outbox: the enqueue
-- dedupe check and the per-register feed/claim reads.
CREATE INDEX IF NOT EXISTS automation_event_outbox_integration_dedupe
  ON public.automation_event_outbox ((subject ->> 'dedupe_key'))
  WHERE source = 'integration';
CREATE INDEX IF NOT EXISTS automation_event_outbox_integration_register
  ON public.automation_event_outbox ((subject ->> 'register_key'), seq)
  WHERE source = 'integration';

-- 1. Move every remaining legacy row into the one outbox, state preserved.
DO $$
BEGIN
  IF to_regclass('public.integration_outbox') IS NOT NULL
     AND to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    -- Any ERP row left behind keeps the ERP shape/counters of 999504/999506.
    INSERT INTO public.automation_event_outbox
      (dedupe_key, source, event, subject, subject_key, status, attempts,
       available_at, last_error, created_at, updated_at, processed_at, dead_at)
    SELECT left('erp:outbox:' || o.id::text, 240), 'erp', o.op,
      jsonb_build_object('register', o.register_key, 'record_id', o.record_id,
        'payload', o.payload, 'legacy_id', o.id),
      left('erp:' || o.register_key, 240),
      CASE WHEN o.dead_at IS NOT NULL THEN 'dead'
           WHEN o.processed_at IS NOT NULL THEN 'done' ELSE 'pending' END,
      o.attempts, coalesce(o.next_attempt_at, o.occurred_at), o.last_error,
      o.occurred_at, coalesce(o.last_attempt_at, o.occurred_at),
      o.processed_at, o.dead_at
    FROM public.integration_outbox o WHERE o.register_key LIKE 'erp:%'
    ORDER BY o.id
    ON CONFLICT (dedupe_key) DO NOTHING;
    -- Every non-ERP row: source 'integration', event = op, subject = the row.
    INSERT INTO public.automation_event_outbox
      (dedupe_key, source, event, subject, subject_key, status, attempts,
       available_at, last_error, created_at, updated_at, processed_at, dead_at)
    SELECT left('integration:legacy:' || o.id::text, 240), 'integration', o.op,
      jsonb_build_object('register_key', o.register_key, 'record_id', o.record_id,
        'payload', o.payload, 'batch_id', o.batch_id,
        'dedupe_key', coalesce(o.dedupe_key, 'legacy:' || o.id::text),
        'legacy_id', o.id),
      left('integration:' || o.register_key || ':' ||
        coalesce(o.record_id::text, '-'), 240),
      CASE WHEN o.dead_at IS NOT NULL THEN 'dead'
           WHEN o.processed_at IS NOT NULL THEN 'done' ELSE 'pending' END,
      o.attempts, coalesce(o.next_attempt_at, o.occurred_at), o.last_error,
      o.occurred_at, coalesce(o.last_attempt_at, o.occurred_at),
      o.processed_at, o.dead_at
    FROM public.integration_outbox o WHERE o.register_key NOT LIKE 'erp:%'
    ORDER BY o.id
    ON CONFLICT (dedupe_key) DO NOTHING;
    -- Delivery history follows its outbox row to the new seq.
    IF to_regclass('public.integration_deliveries') IS NOT NULL THEN
      UPDATE public.integration_deliveries v SET outbox_id = a.seq
      FROM public.automation_event_outbox a
      WHERE a.source = 'integration'
        AND (a.subject ->> 'legacy_id')::bigint = v.outbox_id;
    END IF;
  END IF;
END $$;

-- ERP rows enqueued before this migration keep a namespaced subject_key so
-- they can never head-of-line block an automation subject.
UPDATE public.automation_event_outbox
   SET subject_key = left('erp:' ||
     coalesce(subject ->> 'entity', subject ->> 'register', '-'), 240)
 WHERE source = 'erp' AND subject_key NOT LIKE 'erp:%';

-- 2. Bind delivery history to the one outbox. Orphan references (their
-- outbox row was already purged) are nulled; the FK then keeps every
-- future reference honest and a purge nulls instead of deleting history.
DO $$
BEGIN
  IF to_regclass('public.integration_deliveries') IS NOT NULL THEN
    UPDATE public.integration_deliveries v SET outbox_id = NULL
    WHERE v.outbox_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox a
                      WHERE a.seq = v.outbox_id AND a.source = 'integration');
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'integration_deliveries_outbox_fk'
                     AND conrelid = 'public.integration_deliveries'::regclass) THEN
      ALTER TABLE public.integration_deliveries
        ADD CONSTRAINT integration_deliveries_outbox_fk
        FOREIGN KEY (outbox_id) REFERENCES public.automation_event_outbox (seq)
        ON DELETE SET NULL;
    END IF;
  END IF;
END $$;

-- 3. The one enqueue door (9902 contract, one-outbox storage): the same
-- pending effect returns the existing row; a done/dead effect may be
-- enqueued again as a new row (generation suffix on the storage key, the
-- caller's dedupe_key is kept verbatim in the subject for feeds/DLQ).
CREATE OR REPLACE FUNCTION public.integration_outbox_enqueue(p_register_key text, p_record_id uuid, p_op text,
  p_payload jsonb, p_dedupe_key text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_seq bigint; v_base text; v_key text; gen int := 1;
BEGIN
  IF p_op NOT IN ('upsert', 'delete', 'link_changed') THEN
    RAISE EXCEPTION 'integration outbox: not an op' USING ERRCODE = 'check_violation';
  END IF;
  IF p_dedupe_key IS NULL OR btrim(p_dedupe_key) = '' THEN
    RAISE EXCEPTION 'integration outbox: a dedupe_key is required' USING ERRCODE = 'check_violation';
  END IF;
  SELECT seq INTO v_seq FROM public.automation_event_outbox
   WHERE source = 'integration' AND status = 'pending'
     AND subject ->> 'dedupe_key' = p_dedupe_key
   ORDER BY seq LIMIT 1;
  IF v_seq IS NOT NULL THEN RETURN v_seq; END IF;
  v_base := left('integration:' || p_dedupe_key, 200) || ':' || md5(p_dedupe_key);
  LOOP
    v_key := CASE WHEN gen = 1 THEN v_base ELSE v_base || '#' || gen::text END;
    BEGIN
      INSERT INTO public.automation_event_outbox
        (dedupe_key, source, event, subject, subject_key, status, attempts)
      VALUES (v_key, 'integration', p_op,
        jsonb_build_object('register_key', p_register_key, 'record_id', p_record_id,
          'payload', coalesce(p_payload, '{}'::jsonb), 'batch_id', NULL,
          'dedupe_key', p_dedupe_key),
        left('integration:' || coalesce(p_register_key, '-') || ':' ||
          coalesce(p_record_id::text, '-'), 240), 'pending', 0)
      RETURNING seq INTO v_seq;
      RETURN v_seq;
    EXCEPTION WHEN unique_violation THEN
      -- A concurrent enqueue of the same effect, or a done/dead generation
      -- already owns this storage key: pending wins, else next generation.
      SELECT seq INTO v_seq FROM public.automation_event_outbox
       WHERE source = 'integration' AND status = 'pending'
         AND subject ->> 'dedupe_key' = p_dedupe_key
       ORDER BY seq LIMIT 1;
      IF v_seq IS NOT NULL THEN RETURN v_seq; END IF;
      gen := gen + 1;
      IF gen > 1000 THEN RAISE; END IF;
    END;
  END LOOP;
END $$;

-- 4. The worker drain doors (9902): claim counts the attempt and leases
-- the row, done is idempotent, fail backs off or parks dead, purge keeps
-- the retention setting. Ids are the automation seq.
CREATE OR REPLACE FUNCTION public.integration_outbox_claim(p_limit integer)
RETURNS TABLE (id bigint, register_key text, record_id uuid, op text, payload jsonb, occurred_at timestamptz,
  dedupe_key text, attempts integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_claim runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT o.seq FROM public.automation_event_outbox o
     WHERE o.source = 'integration' AND o.status = 'pending' AND o.available_at <= now()
     ORDER BY o.seq LIMIT least(greatest(coalesce(p_limit, 50), 1), 500)
     FOR UPDATE SKIP LOCKED)
  UPDATE public.automation_event_outbox o
     SET attempts = o.attempts + 1, available_at = now() + interval '2 minutes',
         updated_at = now()
    FROM due WHERE o.seq = due.seq
  RETURNING o.seq, o.subject ->> 'register_key',
    nullif(o.subject ->> 'record_id', '')::uuid, o.event,
    coalesce(o.subject -> 'payload', '{}'::jsonb), o.created_at,
    o.subject ->> 'dedupe_key', o.attempts;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_done(p_ids bigint[]) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_done runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH u AS (UPDATE public.automation_event_outbox
              SET status = 'done', processed_at = now(), last_error = NULL,
                  updated_at = now()
              WHERE seq = ANY (p_ids) AND source = 'integration'
                AND status = 'pending' RETURNING 1)
  SELECT count(*)::int INTO n FROM u;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_fail(p_id bigint, p_error text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.automation_event_outbox%ROWTYPE; cfg jsonb; maxa int; base int; delay int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_fail runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO o FROM public.automation_event_outbox
   WHERE seq = p_id AND source = 'integration' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF o.status = 'done' THEN RETURN 'processed'; END IF;
  IF o.status = 'dead' THEN RETURN 'dead'; END IF;
  SELECT value -> 'outbox' INTO cfg FROM public.settings WHERE key = 'integrations.global';
  maxa := CASE WHEN coalesce(cfg ->> 'max_attempts', '') ~ '^[0-9]+$' THEN (cfg ->> 'max_attempts')::int ELSE 5 END;
  base := CASE WHEN coalesce(cfg ->> 'base_seconds', '') ~ '^[0-9]+$' THEN (cfg ->> 'base_seconds')::int ELSE 60 END;
  maxa := least(greatest(maxa, 1), 20);
  base := least(greatest(base, 1), 3600);
  IF greatest(o.attempts, 1) >= maxa THEN
    UPDATE public.automation_event_outbox
       SET status = 'dead', attempts = greatest(attempts, 1), dead_at = now(),
           processed_at = now(), updated_at = now(),
           last_error = left(coalesce(nullif(btrim(p_error), ''), 'fanout failed'), 500)
     WHERE seq = p_id;
    RETURN 'dead';
  END IF;
  delay := least(base * (2 ^ greatest(o.attempts - 1, 0))::int, 3600);
  UPDATE public.automation_event_outbox
     SET attempts = greatest(attempts, 1), updated_at = now(),
         available_at = now() + make_interval(secs => delay),
         last_error = left(coalesce(nullif(btrim(p_error), ''), 'fanout failed'), 500)
   WHERE seq = p_id;
  RETURN 'retry';
END $$;

-- The delta/tombstone feed (9572/9902) over the one outbox: seq cursor,
-- the caller's dedupe_key as the receiver's stable identity.
CREATE OR REPLACE FUNCTION public.integration_outbox_since(p_register text, p_cursor bigint, p_limit integer, p_op text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 500), 1), 5000); res jsonb;
BEGIN
  PERFORM public.integration_feed_gate();
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(row) FROM (
      SELECT jsonb_build_object('id', o.seq,
        'record_id', nullif(o.subject ->> 'record_id', '')::uuid, 'op', o.event,
        'payload', coalesce(o.subject -> 'payload', '{}'::jsonb),
        'occurred_at', o.created_at, 'dedupe_key', o.subject ->> 'dedupe_key',
        'attempts', o.attempts, 'last_error', o.last_error,
        'dead_at', o.dead_at) AS row
      FROM public.automation_event_outbox o
      WHERE o.source = 'integration'
        AND (p_register IS NULL OR o.subject ->> 'register_key' = p_register)
        AND o.seq > coalesce(p_cursor, 0)
        AND (p_op IS NULL OR o.event = p_op)
      ORDER BY o.seq LIMIT lim) q), '[]'),
    'cursor', coalesce((SELECT max(o.seq) FROM public.automation_event_outbox o
      WHERE o.source = 'integration'
        AND (p_register IS NULL OR o.subject ->> 'register_key' = p_register)
        AND o.seq > coalesce(p_cursor, 0)
        AND (p_op IS NULL OR o.event = p_op)), p_cursor, 0)) INTO res;
  PERFORM public.integration_feed_audit_read(CASE WHEN p_op = 'delete' THEN 'tombstones' ELSE 'delta' END,
    jsonb_array_length(res -> 'rows'), coalesce(p_cursor, 0));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_purge() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_tick' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_purge runs only as the signed integration_tick job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH d AS (DELETE FROM public.automation_event_outbox
    WHERE source = 'integration' AND status = 'done'
      AND processed_at IS NOT NULL
      AND processed_at < now() - make_interval(days => coalesce(((SELECT value FROM public.settings WHERE key = 'integrations.global') -> 'outbox' ->> 'retention_days')::int, 30))
    RETURNING 1)
  SELECT count(*)::int INTO n FROM d;
  RETURN n;
END $$;

-- 5. Dead-letter read + admin requeue (9902) over the one outbox.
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
      SELECT jsonb_build_object('id', o.seq, 'register_key', o.subject ->> 'register_key',
        'record_id', nullif(o.subject ->> 'record_id', '')::uuid, 'op', o.event,
        'dedupe_key', o.subject ->> 'dedupe_key', 'attempts', o.attempts,
        'last_error', o.last_error, 'occurred_at', o.created_at,
        'dead_at', o.dead_at) AS row
      FROM public.automation_event_outbox o
      WHERE o.source = 'integration' AND o.status = 'dead'
      ORDER BY o.dead_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) q), '[]') END);
END $$;

CREATE OR REPLACE FUNCTION public.admin_integration_outbox_requeue(p_id bigint, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.automation_event_outbox%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.automation_event_outbox
   WHERE seq = p_id AND source = 'integration' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.status <> 'dead' THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.automation_event_outbox
     SET status = 'pending', dead_at = NULL, processed_at = NULL, attempts = 0,
         last_error = NULL, available_at = now(), updated_at = now()
   WHERE seq = p_id;
  PERFORM public.log_audit_write('integration_outbox_requeued', 'automation_event_outbox', p_id::text, to_jsonb(cur),
    to_jsonb((SELECT o FROM public.automation_event_outbox o WHERE o.seq = p_id)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'status', 'queued',
    'dedupe_key', cur.subject ->> 'dedupe_key');
END $$;

-- 6. Outbound envelope + fanout (9574/9579/9780) reading the one outbox.
CREATE OR REPLACE FUNCTION public.integration_outbound_build(p_link uuid, p_outbox_id bigint, p_delivery uuid, p_masked jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l public.integration_links%ROWTYPE; o public.automation_event_outbox%ROWTYPE;
  rec public.register_records%ROWTYPE;
  data jsonb := '{}'::jsonb; m text; f text; env jsonb; extra jsonb;
  v_register text; v_record uuid; v_payload jsonb;
BEGIN
  SELECT * INTO l FROM public.integration_links WHERE id = p_link;
  SELECT * INTO o FROM public.automation_event_outbox
   WHERE seq = p_outbox_id AND source = 'integration';
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_register := o.subject ->> 'register_key';
  v_record := nullif(o.subject ->> 'record_id', '')::uuid;
  v_payload := coalesce(o.subject -> 'payload', '{}'::jsonb);
  extra := CASE WHEN jsonb_typeof(coalesce(p_masked, '[]'::jsonb)) = 'array' THEN p_masked ELSE '[]'::jsonb END;
  IF v_record IS NOT NULL THEN
    SELECT c.* INTO rec FROM public.register_records r
      JOIN public.register_records c ON c.entity_id = r.entity_id AND c.is_current WHERE r.id = v_record;
    IF NOT FOUND THEN SELECT * INTO rec FROM public.register_records WHERE id = v_record; END IF;
    IF FOUND THEN
      data := rec.data;
      FOR m IN SELECT jsonb_array_elements_text(l.mask_list || extra) LOOP
        IF coalesce(l.mask_mode, 'drop') = 'hash' THEN
          IF position('.' IN m) > 0 THEN
            IF data #> string_to_array(m, '.') IS NOT NULL THEN
              data := jsonb_set(data, string_to_array(m, '.'), to_jsonb(public.integration_mask_hash(data #> string_to_array(m, '.'))));
            END IF;
          ELSIF data ? m THEN
            data := jsonb_set(data, ARRAY[m], to_jsonb(public.integration_mask_hash(data -> m)));
          END IF;
        ELSIF position('.' IN m) > 0 THEN data := data #- string_to_array(m, '.'); ELSE data := data - m; END IF;
      END LOOP;
      FOR f IN SELECT jsonb_object_keys(data) LOOP
        data := jsonb_set(data, ARRAY[f], to_jsonb(public.integration_value_map_translate(p_link, f, data ->> f, false)));
      END LOOP;
    END IF;
  END IF;
  env := jsonb_build_object(
    'delivery_id', p_delivery, 'link', l.code, 'contract', l.contract_version, 'op', o.event,
    'register_key', v_register, 'record_id', coalesce(rec.id, v_record), 'entity_id', rec.entity_id,
    'record_type', coalesce(rec.record_type, v_payload ->> 'record_type'), 'occurred_at', o.created_at,
    'data', data, 'change', v_payload);
  RETURN env;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbound_build(p_link uuid, p_outbox_id bigint, p_delivery uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.integration_outbound_build(p_link, p_outbox_id, p_delivery, '[]'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.integration_outbound_fanout(p_outbox_id bigint) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.automation_event_outbox%ROWTYPE; l public.integration_links%ROWTYPE;
  sub record; did uuid; n int := 0; ev text; v_register text; v_record uuid;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbound_fanout runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO o FROM public.automation_event_outbox
   WHERE seq = p_outbox_id AND source = 'integration';
  IF NOT FOUND THEN RETURN 0; END IF;
  v_register := o.subject ->> 'register_key';
  v_record := nullif(o.subject ->> 'record_id', '')::uuid;
  ev := CASE o.event WHEN 'link_changed' THEN 'register_link_changed' ELSE 'register_record_changed' END;
  FOR l IN SELECT * FROM public.integration_links lk
    WHERE lk.enabled AND lk.archived_at IS NULL AND lk.mode = 'live'
      AND (v_register IS NULL OR lk.registers ? v_register) LOOP
    FOR sub IN SELECT * FROM public.integration_subscriptions s
      WHERE s.link_id = l.id AND s.active AND s.archived_at IS NULL AND ev = ANY (s.events) LOOP
      did := gen_random_uuid();
      INSERT INTO public.integration_deliveries (id, link_id, subscription_id, outbox_id, register_key, record_id, op, payload, contract)
      VALUES (did, l.id, sub.id, o.seq, v_register, v_record, o.event,
        public.integration_outbound_build(l.id, o.seq, did, coalesce(sub.masked_fields, '[]'::jsonb)), l.contract_version)
      ON CONFLICT (link_id, subscription_id, outbox_id) DO NOTHING;
      IF FOUND THEN n := n + 1; END IF;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

-- 7. Rollback batch read (9577): batch_id rides in the subject.
CREATE OR REPLACE FUNCTION public.integration_rollback_preview(p_run uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.integration_runs%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.integration_runs WHERE id = p_run;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('run', jsonb_build_object('id', r.id, 'link_id', r.link_id, 'kind', r.kind, 'status', r.status, 'batch_id', r.batch_id),
    'pending_deliveries', (SELECT count(*) FROM public.integration_deliveries v
      WHERE v.link_id = r.link_id AND v.status = 'queued'
        AND v.outbox_id IN (SELECT o.seq FROM public.automation_event_outbox o
                            WHERE o.source = 'integration'
                              AND o.subject ->> 'batch_id' = r.batch_id::text)),
    'queued_runs', (SELECT count(*) FROM public.integration_runs q WHERE q.batch_id = r.batch_id AND q.status = 'queued'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_integration_rollback(p_run uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.integration_runs%ROWTYPE; blocked int := 0; cancelled int := 0;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.integration_runs WHERE id = p_run FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF r.status IN ('rolled_back') THEN PERFORM public.wf_err('conflict'); END IF;
  WITH x AS (
    UPDATE public.integration_deliveries v SET status = 'blocked', last_error = 'rolled_back'
    WHERE v.link_id = r.link_id AND v.status = 'queued'
      AND v.outbox_id IN (SELECT o.seq FROM public.automation_event_outbox o
                          WHERE o.source = 'integration'
                            AND o.subject ->> 'batch_id' = r.batch_id::text)
    RETURNING 1)
  SELECT count(*) INTO blocked FROM x;
  WITH x AS (UPDATE public.integration_runs q SET status = 'failed', error = 'rolled_back', finished_at = now()
    WHERE q.batch_id = r.batch_id AND q.status = 'queued' RETURNING 1)
  SELECT count(*) INTO cancelled FROM x;
  UPDATE public.integration_runs SET status = 'rolled_back', finished_at = coalesce(finished_at, now()) WHERE id = r.id;
  PERFORM public.log_audit_write('integration_run_rolled_back', 'integration_run', r.id::text, to_jsonb(r),
    to_jsonb((SELECT q FROM public.integration_runs q WHERE q.id = r.id)), btrim(p_reason));
  RETURN jsonb_build_object('id', r.id, 'status', 'rolled_back', 'deliveries_blocked', blocked, 'runs_cancelled', cancelled);
END $$;

-- 8. The remaining direct producers: share-link mirror (999686) and the
-- Teams decision event (99986) enqueue through the one door. Project
-- orchestration (999997) already calls the enqueue door and is unchanged;
-- the register/link triggers (9902) already call it too.
CREATE OR REPLACE FUNCTION public.share_link_outbox(p_id uuid, p_event text, p_payload jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: internal mirror of an already-audited share-link event; payload never carries a token
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    PERFORM public.integration_outbox_enqueue('dashboard_share_links', p_id, 'link_changed',
      jsonb_build_object('event', p_event) || coalesce(p_payload, '{}'::jsonb),
      'share:' || md5(coalesce(p_id::text, '-') || ':' || p_event || ':' ||
        coalesce(p_payload, '{}'::jsonb)::text || ':' ||
        clock_timestamp()::text || ':' || random()::text));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.teams_decision_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_title text;
BEGIN
  IF public.integration_outbox_enabled() THEN
    PERFORM public.integration_outbox_enqueue('connect_meeting_decisions', NEW.id, 'upsert',
      jsonb_build_object('event_type', 'meeting_decision', 'meeting_id', NEW.meeting_id,
        'decision_id', NEW.id, 'position', NEW.position, 'body', NEW.body),
      'teams:decision:' || NEW.id::text);
  END IF;
  IF COALESCE((public.teams_config() ->> 'post_decisions')::boolean, true) THEN
    SELECT title INTO v_title FROM public.connect_meetings WHERE id = NEW.meeting_id;
    PERFORM public.teams_queue_event('meeting_decision', 'decision:' || NEW.id::text,
      COALESCE(v_title, 'Meeting') || ' — decision ' || NEW.position::text, NEW.body,
      NEW.meeting_id::text, jsonb_build_object('decision_id', NEW.id, 'meeting_id', NEW.meeting_id));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS teams_decision_event_trg ON public.connect_meeting_decisions;
CREATE TRIGGER teams_decision_event_trg AFTER INSERT ON public.connect_meeting_decisions
  FOR EACH ROW EXECUTE FUNCTION public.teams_decision_event();

-- 9. The automation drain never consumes integration/ERP rows: they are
-- claimed by the integration fanout and counted by the ERP counters.
-- Patched in place (the 999995/999998 pattern) so every other drain
-- behaviour -- ordering, retry policy, tower gate, auto-replay of true
-- automation dead letters -- survives exactly.
DO $one_queue_drain_patch$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.automation_outbox_drain(integer)'::regprocedure);
  IF position('one-queue exclusion (9999991)' IN def) = 0 THEN
    IF position('WHERE x.status = ''pending'' AND x.available_at <= now()' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_outbox_drain: one-queue anchor was not found';
    END IF;
    -- Dead-letter auto-replay: integration/ERP dead rows belong to their
    -- own admin requeue doors, never to the automation auto-replay.
    def := replace(def,
      'WHERE x.status = ''dead''' || chr(10) || '        AND x.replays <',
      'WHERE x.status = ''dead'' AND x.source NOT IN (''integration'', ''erp'') -- one-queue exclusion (9999991)' || chr(10) || '        AND x.replays <');
    -- The dispatch loop and its head-of-line guard.
    def := replace(def,
      'WHERE x.status = ''pending'' AND x.available_at <= now()' || chr(10) ||
      '       AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox e' || chr(10) ||
      '                        WHERE e.subject_key = x.subject_key AND e.status = ''pending'' AND e.seq < x.seq)',
      'WHERE x.status = ''pending'' AND x.source NOT IN (''integration'', ''erp'') AND x.available_at <= now()' || chr(10) ||
      '       AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox e' || chr(10) ||
      '                        WHERE e.subject_key = x.subject_key AND e.status = ''pending'' AND e.seq < x.seq' || chr(10) ||
      '                          AND e.source NOT IN (''integration'', ''erp''))');
    -- The blocked counter counts automation rows only.
    def := replace(def,
      'WHERE x.status = ''pending'' AND x.available_at <= now()' || chr(10) ||
      '     AND EXISTS (SELECT 1 FROM public.automation_event_outbox e' || chr(10) ||
      '                  WHERE e.subject_key = x.subject_key AND e.status = ''pending'' AND e.seq < x.seq);',
      'WHERE x.status = ''pending'' AND x.source NOT IN (''integration'', ''erp'') AND x.available_at <= now()' || chr(10) ||
      '     AND EXISTS (SELECT 1 FROM public.automation_event_outbox e' || chr(10) ||
      '                  WHERE e.subject_key = x.subject_key AND e.status = ''pending'' AND e.seq < x.seq' || chr(10) ||
      '                    AND e.source NOT IN (''integration'', ''erp''));');
    IF position('one-queue exclusion (9999991)' IN def) = 0
       OR position('x.source NOT IN (''integration'', ''erp'') AND x.available_at' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_outbox_drain: one-queue patch did not land';
    END IF;
    EXECUTE def;
  END IF;
END $one_queue_drain_patch$;

-- 10. Data reset loses the dropped table (the one outbox is already the
-- reset log row of 4297); patched in place, fail-closed on a new shape.
DO $$
DECLARE def text; r record;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''integration_outbox''' IN def) > 0 THEN
    def := regexp_replace(def, '\(''integration_outbox''[^)]*\),\s*', '', 'g');
    def := regexp_replace(def, '''integration_outbox'',\s*', '', 'g');
    def := regexp_replace(def, ',\s*''integration_outbox''', '', 'g');
    IF position('''integration_outbox''' IN def) > 0 THEN
      RAISE EXCEPTION 'data_reset_plan: integration_outbox shape was not recognised';
    END IF;
    EXECUTE def;
  END IF;
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''integration_outbox''' IN def) > 0 THEN
      def := regexp_replace(def, '''integration_outbox'',\s*', '', 'g');
      def := regexp_replace(def, ',\s*''integration_outbox''', '', 'g');
      IF position('''integration_outbox''' IN def) > 0 THEN
        RAISE EXCEPTION 'data_reset_core: integration_outbox shape was not recognised';
      END IF;
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

-- 11. Ownership and grants of every restated door (the original batteries:
-- definer owns, PUBLIC has nothing, the app role keeps exactly the doors
-- it already called; enqueue/build/share/teams stay definer-internal).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'integration_outbox_enqueue(text,uuid,text,jsonb,text)',
    'integration_outbox_claim(integer)', 'integration_outbox_done(bigint[])',
    'integration_outbox_fail(bigint,text)',
    'integration_outbox_since(text,bigint,integer,text)',
    'integration_outbox_purge()', 'integration_deadletter_json(uuid,integer)',
    'admin_integration_outbox_requeue(bigint,text)',
    'integration_outbound_build(uuid,bigint,uuid,jsonb)',
    'integration_outbound_build(uuid,bigint,uuid)',
    'integration_outbound_fanout(bigint)',
    'integration_rollback_preview(uuid)', 'admin_integration_rollback(uuid,text)',
    'share_link_outbox(uuid,text,jsonb)', 'teams_decision_event()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'integration_outbox_claim(integer)', 'integration_outbox_done(bigint[])',
      'integration_outbox_fail(bigint,text)',
      'integration_outbox_since(text,bigint,integer,text)',
      'integration_outbox_purge()', 'integration_deadletter_json(uuid,integer)',
      'admin_integration_outbox_requeue(bigint,text)',
      'integration_outbound_fanout(bigint)',
      'integration_rollback_preview(uuid)', 'admin_integration_rollback(uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END LOOP;
    EXECUTE 'REVOKE ALL ON FUNCTION public.share_link_outbox(uuid,text,jsonb) FROM sham_app';
  END IF;
END $$;

ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;

-- 12. The parallel queue is gone. No CASCADE: an unknown dependent must
-- fail loudly here instead of being silently dropped with it.
DROP TABLE IF EXISTS public.integration_outbox;
