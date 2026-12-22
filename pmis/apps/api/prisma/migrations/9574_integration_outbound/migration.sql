-- 9574_integration_outbound (contract 0.15.9574, ERP linkage PR-A part 6): the outbound upgrade.
-- Mirror: db/sql/9574_integration_outbound.sql (kept byte-identical).
--
--   1. outbound_event_kinds gains register_record_changed, register_link_changed and master_data_changed, patched in place
--      (the 8108 pattern) so every earlier catalogue kind stays (the 612 notification-driven destinations keep their shape;
--      the ERP path is the outbox-driven table below).
--   2. register_links gains a change trigger: while the outbox switch is on, a change of an ERP-relevant link rule
--      (link_type or erp_entity set) writes a link_changed row.
--   3. integration_deliveries: one row per (link, outbox row) - the full-payload envelope with the delivery id inside
--      (the receiver's idempotency key), the link's contract version pin, the masked data (mask_list, top-level keys
--      and dotted paths) and the value maps applied in the outbound direction. History is a log (KEEP in a reset).
--   4. Doors: fanout (enabled live links whose registers cover the row), build, claim (retry policy of the link:
--      fixed or exponential backoff with jitter), mark, dead-letter read and admin requeue with audit.
-- Additive, SAFE TO REPEAT.

-- outbound_event_kinds is patched in place (the 8108 pattern), never re-created from a shorter list:
-- every catalogue kind already present stays, and any missing kind is appended, so no kind is dropped.
DO $$
DECLARE def text; kinds text := 'task_assigned,task_rejected,reassigned,assignment_request,followed_change,site_draft_assigned,site_draft_approved,site_draft_returned,absence_alert,import_batch,record_created,record_status_changed,record_approved,record_deleted,approval_due,sla_escalation,bi_dataset_changed,register_record_changed,register_link_changed,master_data_changed,record_rejected,gate_passed,record_cancelled,sla_not_started,sla_missing_attachment,sla_near_max,sla_exceeded,sla_record_breach,sla_record_warning,sla_record_overdue,sla_task_warning,sla_task_overdue,due_date,expiry_radar,team_safety_cert,alert_rule,snag_raised,snag_closed,risk_raised,risk_changed'; k text; extra text := '';
BEGIN
  def := pg_get_functiondef('public.outbound_event_kinds()'::regprocedure);
  FOREACH k IN ARRAY string_to_array(kinds, ',') LOOP
    IF position(quote_literal(k) IN def) = 0 THEN extra := extra || ', ' || quote_literal(k); END IF;
  END LOOP;
  IF extra <> '' THEN
    IF position(']::text[]' IN def) = 0 THEN RAISE EXCEPTION 'outbound_event_kinds(): the end of the list was not found'; END IF;
    EXECUTE replace(def, ']::text[]', extra || ']::text[]');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS integration_deliveries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id      uuid NOT NULL REFERENCES integration_links (id) ON UPDATE CASCADE,
  outbox_id    bigint,
  register_key text,
  record_id    uuid,
  op           text NOT NULL,
  payload      jsonb NOT NULL,
  contract     text NOT NULL DEFAULT 'latest',
  status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'dead', 'blocked')),
  attempts     integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_status  integer,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz,
  UNIQUE (link_id, outbox_id)
);
CREATE INDEX IF NOT EXISTS integration_deliveries_due ON integration_deliveries (next_attempt_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS integration_deliveries_dead ON integration_deliveries (link_id, created_at DESC) WHERE status = 'dead';
ALTER TABLE integration_deliveries ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below

GRANT SELECT, INSERT, UPDATE ON integration_deliveries TO pmis_definer;
GRANT SELECT, UPDATE ON integration_deliveries TO pmis_reset_owner;
REVOKE ALL ON integration_deliveries FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'REVOKE ALL ON integration_deliveries FROM sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE 'REVOKE ALL ON integration_deliveries FROM sham_app'; END IF;
END $$;

-- link_changed rows: a change of an ERP-relevant catalogue rule is an event of its own (item: link_changed).
CREATE OR REPLACE FUNCTION public.integration_link_track() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row_data jsonb; rk text;
BEGIN
  IF NOT public.integration_outbox_enabled() THEN RETURN coalesce(NEW, OLD); END IF;
  row_data := to_jsonb(coalesce(NEW, OLD));
  IF coalesce(row_data ->> 'link_type', row_data ->> 'erp_entity') IS NULL THEN RETURN coalesce(NEW, OLD); END IF;
  rk := coalesce(NEW.register_key, OLD.register_key);
  INSERT INTO public.integration_outbox (register_key, record_id, op, payload)
  VALUES (rk, NULL, 'link_changed', jsonb_build_object('register_key', rk, 'field_code', row_data ->> 'field_code',
    'target_register', row_data ->> 'target_register', 'link_type', row_data ->> 'link_type',
    'erp_entity', row_data ->> 'erp_entity', 'erp_relation', row_data ->> 'erp_relation',
    'deleted', TG_OP = 'DELETE'));
  RETURN coalesce(NEW, OLD);
END $$;

DROP TRIGGER IF EXISTS integration_link_trg ON public.register_links;
CREATE TRIGGER integration_link_trg AFTER INSERT OR UPDATE OR DELETE ON public.register_links
  FOR EACH ROW EXECUTE FUNCTION public.integration_link_track();

-- The hash of one masked value (mask_mode 'hash'): the SHA-256 hex digest of the value's canonical text
-- (the bare string for a string, the JSON text otherwise), so the receiver can correlate records without
-- seeing the value. pgcrypto is on main since 0068. Deterministic: the same value always hashes the same.
CREATE OR REPLACE FUNCTION public.integration_mask_hash(p_value jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT encode(digest(convert_to(
    CASE WHEN p_value IS NULL THEN ''
         WHEN jsonb_typeof(p_value) = 'string' THEN p_value #>> '{}'
         ELSE p_value::text END, 'UTF8'), 'sha256'), 'hex')
$$;

-- The full-payload envelope of one outbox row for one link: record (or tombstone), masked, translated, versioned.
CREATE OR REPLACE FUNCTION public.integration_outbound_build(p_link uuid, p_outbox_id bigint, p_delivery uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l public.integration_links%ROWTYPE; o public.integration_outbox%ROWTYPE; rec public.register_records%ROWTYPE;
  data jsonb := '{}'::jsonb; m text; f text; env jsonb;
BEGIN
  SELECT * INTO l FROM public.integration_links WHERE id = p_link;
  SELECT * INTO o FROM public.integration_outbox WHERE id = p_outbox_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF o.record_id IS NOT NULL THEN
    SELECT c.* INTO rec FROM public.register_records r
      JOIN public.register_records c ON c.entity_id = r.entity_id AND c.is_current WHERE r.id = o.record_id;
    IF NOT FOUND THEN SELECT * INTO rec FROM public.register_records WHERE id = o.record_id; END IF;
    IF FOUND THEN
      data := rec.data;
      -- Masking (top-level codes and dotted paths of the data object). drop (default): the masked value is
      -- removed. hash: the masked value is replaced by its SHA-256 hex digest (integration_mask_hash), so the
      -- receiver can correlate without seeing the value; a missing field stays missing.
      FOR m IN SELECT jsonb_array_elements_text(l.mask_list) LOOP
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
      -- Value maps, outbound direction (system value to the external value).
      FOR f IN SELECT jsonb_object_keys(data) LOOP
        data := jsonb_set(data, ARRAY[f], to_jsonb(public.integration_value_map_translate(p_link, f, data ->> f, false)));
      END LOOP;
    END IF;
  END IF;
  env := jsonb_build_object(
    'delivery_id', p_delivery, 'link', l.code, 'contract', l.contract_version, 'op', o.op,
    'register_key', o.register_key, 'record_id', coalesce(rec.id, o.record_id), 'entity_id', rec.entity_id,
    'record_type', coalesce(rec.record_type, o.payload ->> 'record_type'), 'occurred_at', o.occurred_at,
    'data', data, 'change', o.payload);
  RETURN env;
END $$;

-- Fanout: every enabled live link whose register set covers the row gets one delivery (test links get none).
CREATE OR REPLACE FUNCTION public.integration_outbound_fanout(p_outbox_id bigint) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.integration_outbox%ROWTYPE; l public.integration_links%ROWTYPE; did uuid; n int := 0;
BEGIN
  SELECT * INTO o FROM public.integration_outbox WHERE id = p_outbox_id;
  IF NOT FOUND THEN RETURN 0; END IF;
  FOR l IN SELECT * FROM public.integration_links lk
    WHERE lk.enabled AND lk.archived_at IS NULL AND lk.mode = 'live'
      AND (o.register_key IS NULL OR lk.registers ? o.register_key) LOOP
    did := gen_random_uuid();
    INSERT INTO public.integration_deliveries (id, link_id, outbox_id, register_key, record_id, op, payload, contract)
    VALUES (did, l.id, o.id, o.register_key, o.record_id, o.op,
      public.integration_outbound_build(l.id, o.id, did), l.contract_version)
    ON CONFLICT (link_id, outbox_id) DO NOTHING;
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

-- The worker claim (the TS sender delivers what this returns, then marks).
CREATE OR REPLACE FUNCTION public.integration_outbound_claim(p_limit integer) RETURNS TABLE (id uuid, link_id uuid, payload jsonb, attempts integer, retry jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT v.id FROM public.integration_deliveries v JOIN public.integration_links l ON l.id = v.link_id
     WHERE v.status = 'queued' AND v.next_attempt_at <= now() AND l.enabled AND l.archived_at IS NULL
     ORDER BY v.next_attempt_at LIMIT least(greatest(coalesce(p_limit, 10), 1), 50) FOR UPDATE OF v SKIP LOCKED)
  UPDATE public.integration_deliveries v SET attempts = v.attempts + 1, next_attempt_at = now() + interval '2 minutes'
    FROM due WHERE v.id = due.id
  RETURNING v.id, v.link_id, v.payload, v.attempts, (SELECT l.retry FROM public.integration_links l WHERE l.id = v.link_id);
END $$;

-- Mark a delivery: success, retry per the link's retry policy (fixed or exponential, optional jitter), else dead.
CREATE OR REPLACE FUNCTION public.integration_outbound_mark(p_id uuid, p_ok boolean, p_http integer, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v public.integration_deliveries%ROWTYPE; r jsonb; maxa int; base int; expo boolean; jit boolean; delay int;
BEGIN
  -- signed job context (the 9485/4296 shape): the integration_send job is the only caller.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_send' THEN
    RAISE EXCEPTION 'permission denied: integration_outbound_mark runs only as the signed integration_send job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO v FROM public.integration_deliveries WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_ok THEN
    UPDATE public.integration_deliveries SET status = 'sent', sent_at = now(), last_status = p_http, last_error = NULL WHERE id = p_id;
    RETURN;
  END IF;
  SELECT l.retry INTO r FROM public.integration_links l WHERE l.id = v.link_id;
  maxa := coalesce((r ->> 'max_attempts')::int, 3); base := coalesce((r ->> 'base_seconds')::int, 60);
  expo := coalesce(r ->> 'backoff', 'fixed') = 'exponential'; jit := coalesce((r ->> 'jitter')::boolean, true);
  IF v.attempts >= maxa THEN
    UPDATE public.integration_deliveries SET status = 'dead', last_status = p_http, last_error = left(p_error, 300) WHERE id = p_id;
  ELSE
    delay := CASE WHEN expo THEN base * (2 ^ greatest(v.attempts - 1, 0))::int ELSE base END;
    IF jit THEN delay := delay + floor(random() * greatest(base, 1))::int; END IF;
    UPDATE public.integration_deliveries SET next_attempt_at = now() + make_interval(secs => least(delay, 86400)),
      last_status = p_http, last_error = left(p_error, 300) WHERE id = p_id;
  END IF;
END $$;

-- The Dead letter screen and the admin requeue (a requeue audits; the 9576 auto-requeue calls it in a job context).
CREATE OR REPLACE FUNCTION public.integration_deadletter_json(p_link uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('dead', coalesce((SELECT jsonb_agg(row) FROM (
    SELECT jsonb_build_object('id', v.id, 'link_id', v.link_id, 'register_key', v.register_key, 'record_id', v.record_id,
      'op', v.op, 'attempts', v.attempts, 'last_status', v.last_status, 'last_error', v.last_error, 'created_at', v.created_at) AS row
    FROM public.integration_deliveries v
    WHERE v.status = 'dead' AND (p_link IS NULL OR v.link_id = p_link)
    ORDER BY v.created_at DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)) q), '[]'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_integration_requeue(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_deliveries%ROWTYPE;
BEGIN
  IF a IS NOT NULL AND NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO cur FROM public.integration_deliveries WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.status <> 'dead' THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.integration_deliveries SET status = 'queued', attempts = 0, next_attempt_at = now(), last_error = NULL WHERE id = p_id;
  IF a IS NOT NULL THEN
    PERFORM public.log_audit_write('integration_delivery_requeued', 'integration_delivery', p_id::text, to_jsonb(cur),
      to_jsonb((SELECT v FROM public.integration_deliveries v WHERE v.id = p_id)), btrim(coalesce(p_reason, 'requeue')));
  END IF;
  RETURN jsonb_build_object('id', p_id, 'status', 'queued');
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_mask_hash(jsonb)', 'integration_link_track()', 'integration_outbound_build(uuid,bigint,uuid)', 'integration_outbound_fanout(bigint)',
    'integration_outbound_claim(integer)', 'integration_outbound_mark(uuid,boolean,integer,text)', 'integration_deadletter_json(uuid,integer)',
    'admin_integration_requeue(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['integration_outbound_fanout(bigint)', 'integration_outbound_claim(integer)',
      'integration_outbound_mark(uuid,boolean,integer,text)', 'integration_deadletter_json(uuid,integer)', 'admin_integration_requeue(uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset (0152): delivery history is a log (KEEP, the 612 pattern: patched in place on the mail_outbox anchor).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''integration_deliveries''' IN def) = 0 THEN
    IF position('''mail_outbox'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: log anchor was not found'; END IF;
    def := replace(def, '''mail_outbox'', ', '''mail_outbox'', ''integration_deliveries'', ');
    EXECUTE def;
  END IF;
END $$;
