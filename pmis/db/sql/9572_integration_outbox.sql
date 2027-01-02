-- 9572_integration_outbox (contract 0.15.9572, ERP linkage PR-A part 4): the transactional outbox.
-- Mirror: db/sql/9572_integration_outbox.sql (kept byte-identical).
--
-- Every change of a register record writes one outbox row IN THE SAME TRANSACTION (trigger), so the delta feed, the
-- tombstones, link_changed and the full-payload webhooks read a queue nothing can lose, ordered per record by id.
-- The trigger returns at once while the global outbox switch is off (default): with the switch off the behavior of a
-- record write is byte-identical to today. Rows are transient: drained by the sync worker, purged after the retention
-- setting, emptied by the data reset with the imports part. Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS integration_outbox (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  register_key text NOT NULL,
  record_id    uuid,
  op           text NOT NULL CHECK (op IN ('upsert', 'delete', 'link_changed')),
  payload      jsonb NOT NULL DEFAULT '{}',
  batch_id     uuid,
  occurred_at  timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS integration_outbox_due ON integration_outbox (id) WHERE processed_at IS NULL;
CREATE INDEX IF NOT EXISTS integration_outbox_register ON integration_outbox (register_key, id);
ALTER TABLE integration_outbox ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below

GRANT SELECT, INSERT, UPDATE, DELETE ON integration_outbox TO pmis_definer;
GRANT SELECT, UPDATE, DELETE ON integration_outbox TO pmis_reset_owner;
REVOKE ALL ON integration_outbox FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'REVOKE ALL ON integration_outbox FROM sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE 'REVOKE ALL ON integration_outbox FROM sham_app'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(((SELECT value FROM public.settings WHERE key = 'integrations.global') -> 'outbox' ->> 'enabled')::boolean, false)
$$;

-- The write trigger of register_records. Off switch first; then one row per change, payload kept thin (the reader of
-- the queue loads the record as of read time; the row proves WHAT changed and WHEN, in order).
CREATE OR REPLACE FUNCTION public.integration_outbox_track() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.integration_outbox_enabled() THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN
    INSERT INTO public.integration_outbox (register_key, record_id, op, payload)
    VALUES (OLD.register_key, OLD.id, 'delete', jsonb_build_object('entity_id', OLD.entity_id, 'record_type', OLD.record_type));
    RETURN OLD;
  END IF;
  INSERT INTO public.integration_outbox (register_key, record_id, op, payload)
  VALUES (NEW.register_key, NEW.id, 'upsert', jsonb_build_object('entity_id', NEW.entity_id, 'record_type', NEW.record_type, 'state', NEW.state));
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS integration_outbox_trg ON public.register_records;
CREATE TRIGGER integration_outbox_trg AFTER INSERT OR UPDATE OR DELETE ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.integration_outbox_track();

-- The feed gate (the 1701 bi_feed shape, ordered by the security review of PR-A): a feeds section of integrations.global
-- ({enabled:false, owner_ids:[]}) rides the existing whole-row settings door (admin_save_integrations_global, reason, If-Match,
-- audited); no new door. Every feed read passes the gate first - a signed representative, the switch on, the account a named
-- owner - and writes one audit row per read.
UPDATE public.settings SET value = value || '{"feeds": {"enabled": false, "owner_ids": []}}'::jsonb
  WHERE key = 'integrations.global' AND jsonb_typeof(value) = 'object' AND NOT (value ? 'feeds');

CREATE OR REPLACE FUNCTION public.integration_feed_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; en boolean := false; owners jsonb := '[]'::jsonb;
BEGIN
  SELECT value -> 'feeds' INTO v FROM public.settings WHERE key = 'integrations.global';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  IF jsonb_typeof(v -> 'enabled') = 'boolean' THEN en := (v ->> 'enabled')::boolean; END IF;
  IF jsonb_typeof(v -> 'owner_ids') = 'array' THEN owners := v -> 'owner_ids'; END IF;
  RETURN jsonb_build_object('enabled', en, 'owner_ids', owners);
END $$;

CREATE OR REPLACE FUNCTION public.integration_feed_gate() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.integration_feed_cfg(); a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (c ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The integration feeds are switched off (Settings > Integration).'));
  END IF;
  IF NOT (c -> 'owner_ids') ? a::text THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This account is not an owner of the integration feeds.'));
  END IF;
END $$;

-- One audit row per read of a feed.
CREATE OR REPLACE FUNCTION public.integration_feed_audit_read(p_kind text, p_rows integer, p_cursor bigint, p_link uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_kind IS NULL OR p_kind !~ '^[a-z][a-z0-9_.:-]{0,79}$' THEN RAISE EXCEPTION 'integration feed: not a feed kind' USING ERRCODE = 'check_violation'; END IF;
  PERFORM public.log_audit_write('integration_feed_read', 'integration_feed', p_kind, NULL,
    jsonb_build_object('rows', greatest(coalesce(p_rows, 0), 0), 'cursor', greatest(coalesce(p_cursor, 0), 0), 'link_id', p_link), 'Integration feed read');
END $$;

-- The worker drain: claim due rows in order, skip locked; the caller marks them processed after the fan-out.
-- Security review of PR-A (the 9485/4296 shape): claim, done and purge run only as their signed jobs - the drain calls them
-- under the integration_fanout context, the scheduler's tick calls purge under integration_tick; app_ctx_get is signed-only.
CREATE OR REPLACE FUNCTION public.integration_outbox_claim(p_limit integer) RETURNS TABLE (id bigint, register_key text, record_id uuid, op text, payload jsonb, occurred_at timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_claim runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  SELECT o.id, o.register_key, o.record_id, o.op, o.payload, o.occurred_at
  FROM public.integration_outbox o
  WHERE o.processed_at IS NULL
  ORDER BY o.id LIMIT least(greatest(coalesce(p_limit, 50), 1), 500)
  FOR UPDATE SKIP LOCKED;
END $$;

CREATE OR REPLACE FUNCTION public.integration_outbox_done(p_ids bigint[]) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_done runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH u AS (UPDATE public.integration_outbox SET processed_at = now() WHERE id = ANY (p_ids) AND processed_at IS NULL RETURNING 1)
  SELECT count(*)::int INTO n FROM u;
  RETURN n;
END $$;

-- The delta feed (item 13) and the tombstone feed (item 14): rows after a cursor, oldest first, capped.
CREATE OR REPLACE FUNCTION public.integration_outbox_since(p_register text, p_cursor bigint, p_limit integer, p_op text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 500), 1), 5000); res jsonb;
BEGIN
  PERFORM public.integration_feed_gate();
  SELECT jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(row) FROM (
      SELECT jsonb_build_object('id', o.id, 'record_id', o.record_id, 'op', o.op, 'payload', o.payload, 'occurred_at', o.occurred_at) AS row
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

-- Retention: purge processed rows older than the setting (the scheduler of 9576 calls this).
CREATE OR REPLACE FUNCTION public.integration_outbox_purge() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_tick' THEN
    RAISE EXCEPTION 'permission denied: integration_outbox_purge runs only as the signed integration_tick job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH d AS (DELETE FROM public.integration_outbox
    WHERE processed_at IS NOT NULL AND processed_at < now() - make_interval(days => coalesce(((SELECT value FROM public.settings WHERE key = 'integrations.global') -> 'outbox' ->> 'retention_days')::int, 30))
    RETURNING 1)
  SELECT count(*)::int INTO n FROM d;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_outbox_enabled()', 'integration_outbox_track()', 'integration_outbox_claim(integer)',
    'integration_outbox_done(bigint[])', 'integration_outbox_since(text,bigint,integer,text)', 'integration_outbox_purge()',
    'integration_feed_cfg()', 'integration_feed_gate()', 'integration_feed_audit_read(text,integer,bigint,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['integration_outbox_enabled()', 'integration_outbox_claim(integer)',
      'integration_outbox_done(bigint[])', 'integration_outbox_since(text,bigint,integer,text)', 'integration_outbox_purge()',
      'integration_feed_cfg()', 'integration_feed_gate()', 'integration_feed_audit_read(text,integer,bigint,uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset (0152): the queue is operational state, emptied with the imports part; in the delete order before the
-- registers. Patched in place (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''integration_outbox''' IN def) = 0 THEN
    IF position('(''sites'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: delete-tuple anchor was not found'; END IF;
    def := replace(def, '(''sites'', ''delete''', '(''integration_outbox'', ''delete'', ''imports'', ''ARRAY[''''imports'''']''), (''sites'', ''delete''');
    EXECUTE def;
  END IF;
END $$;

-- The delete order lives in the ord array of data_reset_core (0152), not in data_reset_plan, where the single literal would hit the
-- register_record_locks tuple. Patched on the stored function text (3822 pattern) with a trailing-comma marker no tuple can match.
DO $$
DECLARE r record; def text; marker text := '''register_record_locks'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''integration_outbox''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''integration_outbox'', ''register_record_locks'',');
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the register_record_locks delete-order anchor was not found'; END IF;
END $$;
