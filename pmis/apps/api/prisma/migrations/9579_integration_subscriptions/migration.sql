-- 9579_integration_subscriptions (contract 0.15.9579, ERP linkage PR-A part 11): the subscription registry and the
-- journal read.
-- Mirror: db/sql/9579_integration_subscriptions.sql (kept byte-identical).
--
--   1. integration_subscriptions: the outbound TARGETS of a link - one row per receiving endpoint (https target,
--      encrypted secret, event filter). The 9574 fanout now writes one delivery per (link, subscription, outbox
--      row); a link without subscriptions simply has no outbound targets. Deliveries gain subscription_id and the
--      claim door returns the target and secret of the subscription. Configuration: KEEP in a reset.
--   2. integration_journal_json: the Journal screen - one time-ordered feed of runs, deliveries and conflicts of a
--      link, newest first, capped. Read-only door, no new table.
-- Additive, SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS integration_subscriptions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id     uuid NOT NULL REFERENCES integration_links (id) ON UPDATE CASCADE,
  label       text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  target      text NOT NULL CHECK (target ~ '^https://[^/[:space:]]+' AND char_length(target) <= 500),
  secret_enc  text,
  events      text[] NOT NULL DEFAULT '{register_record_changed}' CHECK (cardinality(events) > 0),
  active      boolean NOT NULL DEFAULT true,
  created_by  uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  row_version integer NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS integration_subscriptions_link ON integration_subscriptions (link_id, active) WHERE archived_at IS NULL;
ALTER TABLE integration_subscriptions ENABLE ROW LEVEL SECURITY;   -- no policy: only the doors below

ALTER TABLE public.integration_deliveries ADD COLUMN IF NOT EXISTS subscription_id uuid REFERENCES integration_subscriptions (id) ON UPDATE CASCADE ON DELETE SET NULL;
ALTER TABLE public.integration_deliveries DROP CONSTRAINT IF EXISTS integration_deliveries_link_id_outbox_id_key;
ALTER TABLE public.integration_deliveries DROP CONSTRAINT IF EXISTS integration_deliveries_link_id_outbox_id_subscription_key;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'integration_deliveries_uq') THEN
    ALTER TABLE public.integration_deliveries ADD CONSTRAINT integration_deliveries_uq UNIQUE (link_id, subscription_id, outbox_id);
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON integration_subscriptions TO pmis_definer;
GRANT SELECT, UPDATE ON integration_subscriptions TO pmis_reset_owner;
REVOKE ALL ON integration_subscriptions FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'REVOKE ALL ON integration_subscriptions FROM sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN EXECUTE 'REVOKE ALL ON integration_subscriptions FROM sham_app'; END IF;
END $$;

-- The fanout (9574) with the subscription registry: one delivery per active subscription whose events cover the op.
CREATE OR REPLACE FUNCTION public.integration_outbound_fanout(p_outbox_id bigint) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.integration_outbox%ROWTYPE; l public.integration_links%ROWTYPE; sub record; did uuid; n int := 0; ev text;
BEGIN
  -- signed job context (the 9485/4296 shape): the integration_fanout job is the only caller.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_fanout' THEN
    RAISE EXCEPTION 'permission denied: integration_outbound_fanout runs only as the signed integration_fanout job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO o FROM public.integration_outbox WHERE id = p_outbox_id;
  IF NOT FOUND THEN RETURN 0; END IF;
  ev := CASE o.op WHEN 'link_changed' THEN 'register_link_changed' ELSE 'register_record_changed' END;
  FOR l IN SELECT * FROM public.integration_links lk
    WHERE lk.enabled AND lk.archived_at IS NULL AND lk.mode = 'live'
      AND (o.register_key IS NULL OR lk.registers ? o.register_key) LOOP
    FOR sub IN SELECT * FROM public.integration_subscriptions s
      WHERE s.link_id = l.id AND s.active AND s.archived_at IS NULL AND ev = ANY (s.events) LOOP
      did := gen_random_uuid();
      INSERT INTO public.integration_deliveries (id, link_id, subscription_id, outbox_id, register_key, record_id, op, payload, contract)
      VALUES (did, l.id, sub.id, o.id, o.register_key, o.record_id, o.op,
        public.integration_outbound_build(l.id, o.id, did), l.contract_version)
      ON CONFLICT (link_id, subscription_id, outbox_id) DO NOTHING;
      IF FOUND THEN n := n + 1; END IF;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

-- The claim (9574) now hands the worker the target and secret of the subscription.
-- 9574's claim returns a narrower row and CREATE OR REPLACE cannot change a function's return type, so the
-- old claim is dropped first; the grant battery below re-establishes its owner and grants. No dependents exist.
DROP FUNCTION IF EXISTS public.integration_outbound_claim(integer);
CREATE OR REPLACE FUNCTION public.integration_outbound_claim(p_limit integer) RETURNS TABLE (id uuid, link_id uuid, target text, secret_enc text, payload jsonb, attempts integer, retry jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- signed job context (the 9485/4296 shape): the integration_send job is the only caller.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_send' THEN
    RAISE EXCEPTION 'permission denied: integration_outbound_claim runs only as the signed integration_send job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
  WITH due AS (
    SELECT v.id FROM public.integration_deliveries v
      JOIN public.integration_links l ON l.id = v.link_id
      LEFT JOIN public.integration_subscriptions s ON s.id = v.subscription_id
     WHERE v.status = 'queued' AND v.next_attempt_at <= now() AND l.enabled AND l.archived_at IS NULL
       AND (v.subscription_id IS NULL OR (s.active AND s.archived_at IS NULL))
     ORDER BY v.next_attempt_at LIMIT least(greatest(coalesce(p_limit, 10), 1), 50) FOR UPDATE OF v SKIP LOCKED)
  UPDATE public.integration_deliveries v SET attempts = v.attempts + 1, next_attempt_at = now() + interval '2 minutes'
    FROM due WHERE v.id = due.id
  RETURNING v.id, v.link_id,
    (SELECT s.target FROM public.integration_subscriptions s WHERE s.id = v.subscription_id),
    (SELECT s.secret_enc FROM public.integration_subscriptions s WHERE s.id = v.subscription_id),
    v.payload, v.attempts, (SELECT l.retry FROM public.integration_links l WHERE l.id = v.link_id);
END $$;

-- Subscription doors: list (admin read), save (admin edit, If-Match), archive.
CREATE OR REPLACE FUNCTION public.integration_subscriptions_json(p_link uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('subscriptions', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', s.id, 'link_id', s.link_id, 'label', s.label, 'target', s.target, 'events', s.events, 'active', s.active,
      'has_secret', s.secret_enc IS NOT NULL, 'row_version', s.row_version, 'archived_at', s.archived_at) ORDER BY s.created_at)
    FROM public.integration_subscriptions s WHERE (p_link IS NULL OR s.link_id = p_link)), '[]'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_integration_subscription(p_id uuid, p_link uuid, p_label text, p_target text, p_secret_enc text,
  p_events text[], p_active boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_subscriptions%ROWTYPE; nid uuid;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_target, '') !~ '^https://[^/[:space:]]+' OR char_length(coalesce(p_target, '')) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/target', 'code', 'invalid', 'message', 'an https URL, at most 500 chars.'))));
  END IF;
  IF p_events IS NULL OR cardinality(p_events) = 0 OR NOT (p_events <@ public.outbound_event_kinds()) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/events', 'code', 'invalid', 'message', 'at least one known event kind.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.integration_subscriptions (link_id, label, target, secret_enc, events, active, created_by)
    VALUES (p_link, btrim(p_label), p_target, p_secret_enc, p_events, coalesce(p_active, true), a) RETURNING id INTO nid;
    PERFORM public.log_audit_write('integration_subscription_saved', 'integration_subscription', nid::text, NULL,
      to_jsonb((SELECT s FROM public.integration_subscriptions s WHERE s.id = nid)), btrim(p_reason));
    RETURN jsonb_build_object('id', nid, 'row_version', 1);
  END IF;
  SELECT * INTO cur FROM public.integration_subscriptions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NULL OR p_version <> cur.row_version THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.integration_subscriptions SET label = btrim(p_label), target = p_target,
    secret_enc = coalesce(p_secret_enc, cur.secret_enc), events = p_events, active = coalesce(p_active, cur.active),
    row_version = row_version + 1, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('integration_subscription_saved', 'integration_subscription', p_id::text, to_jsonb(cur),
    to_jsonb((SELECT s FROM public.integration_subscriptions s WHERE s.id = p_id)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'row_version', cur.row_version + 1);
END $$;

CREATE OR REPLACE FUNCTION public.admin_archive_integration_subscription(p_id uuid, p_archived boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_subscriptions%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.integration_subscriptions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.integration_subscriptions SET archived_at = CASE WHEN p_archived THEN now() ELSE NULL END,
    row_version = row_version + 1, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('integration_subscription_archived', 'integration_subscription', p_id::text, to_jsonb(cur),
    to_jsonb((SELECT s FROM public.integration_subscriptions s WHERE s.id = p_id)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'archived', p_archived);
END $$;

-- The Journal: one feed of the runs, the deliveries and the conflicts of a link, newest first.
CREATE OR REPLACE FUNCTION public.integration_journal_json(p_link uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('entries', coalesce((
    SELECT jsonb_agg(u.row ORDER BY u.row ->> 'at' DESC) FROM (
      SELECT u2.row FROM (
        (SELECT jsonb_build_object('kind', 'run', 'at', r.created_at, 'id', r.id, 'detail', jsonb_build_object(
            'run_kind', r.kind, 'status', r.status, 'counts', r.counts, 'error', r.error)) AS row
          FROM public.integration_runs r WHERE (p_link IS NULL OR r.link_id = p_link))
        UNION ALL
        (SELECT jsonb_build_object('kind', 'delivery', 'at', v.created_at, 'id', v.id, 'detail', jsonb_build_object(
            'op', v.op, 'register_key', v.register_key, 'status', v.status, 'attempts', v.attempts, 'last_status', v.last_status, 'last_error', v.last_error))
          FROM public.integration_deliveries v WHERE (p_link IS NULL OR v.link_id = p_link))
        UNION ALL
        (SELECT jsonb_build_object('kind', 'conflict', 'at', c.created_at, 'id', c.id, 'detail', jsonb_build_object(
            'register_key', c.register_key, 'record_id', c.record_id, 'field_code', c.field_code, 'source', c.source, 'state', c.state))
          FROM public.integration_conflicts c WHERE (p_link IS NULL OR c.link_id = p_link))
      ) u2 ORDER BY u2.row ->> 'at' DESC LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
    ) u), '[]'));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_outbound_fanout(bigint)', 'integration_outbound_claim(integer)',
    'integration_subscriptions_json(uuid)', 'admin_save_integration_subscription(uuid,uuid,text,text,text,text[],boolean,text,integer)',
    'admin_archive_integration_subscription(uuid,boolean,text)', 'integration_journal_json(uuid,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['integration_outbound_fanout(bigint)', 'integration_outbound_claim(integer)',
      'integration_subscriptions_json(uuid)', 'admin_save_integration_subscription(uuid,uuid,text,text,text,text[],boolean,text,integer)',
      'admin_archive_integration_subscription(uuid,boolean,text)', 'integration_journal_json(uuid,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset (0152): subscriptions are configuration (KEEP).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''integration_subscriptions''' IN def) = 0 THEN
    IF position('''integration_edi_templates''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: configuration anchor was not found'; END IF;
    def := replace(def, '''integration_edi_templates''', '''integration_edi_templates'', ''integration_subscriptions''');
    EXECUTE def;
  END IF;
END $$;
