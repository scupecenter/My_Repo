-- 999634 INT-06: ITSM cursor/nonce state, ticket trigger enqueue (consumer='itsm'), claim/record doors.
CREATE TABLE IF NOT EXISTS public.itsm_sync_state (
  connection_key text PRIMARY KEY, cursor text, last_sync_at timestamptz,
  last_error text, dead_letters integer NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.itsm_webhook_nonces (
  connection_key text NOT NULL, nonce text NOT NULL, external_id text, version text,
  seen_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (connection_key, nonce));
ALTER TABLE public.itsm_sync_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.itsm_sync_state FORCE ROW LEVEL SECURITY;
ALTER TABLE public.itsm_webhook_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.itsm_webhook_nonces FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='itsm_sync_state' AND policyname='itsm_state_definer') THEN
      CREATE POLICY itsm_state_definer ON public.itsm_sync_state TO sham_definer USING (true) WITH CHECK (true); END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='itsm_webhook_nonces' AND policyname='itsm_nonce_definer') THEN
      CREATE POLICY itsm_nonce_definer ON public.itsm_webhook_nonces TO sham_definer USING (true) WITH CHECK (true); END IF;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.itsm_claim(p_limit int DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  WITH claimed AS (
    SELECT id FROM public.automation_event_outbox
    WHERE consumer='itsm' AND status='pending' AND available_at <= now()
    ORDER BY seq LIMIT least(greatest(coalesce(p_limit,20),1),100) FOR UPDATE SKIP LOCKED),
  upd AS (UPDATE public.automation_event_outbox o SET attempts = attempts + 1, updated_at = now()
          FROM claimed c WHERE o.id = c.id RETURNING o.id, o.subject)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id,
    'connection_key', coalesce(subject->>'connection_key','servicenow'), 'payload', subject)), '[]'::jsonb)
  INTO v FROM upd;
  RETURN jsonb_build_object('items', v);
END $$;
CREATE OR REPLACE FUNCTION public.itsm_record(p_id uuid, p_ok boolean, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: itsm_sync job door called by the signed itsm_sync tick in the API; EXECUTE revoked from PUBLIC below, granted to sham_app/sham_definer only; writes only the claimed itsm outbox row and its sync state.
BEGIN
  UPDATE public.automation_event_outbox SET
    status = CASE WHEN p_ok THEN 'done' WHEN attempts >= 5 THEN 'dead' ELSE 'pending' END,
    last_error = CASE WHEN p_ok THEN NULL ELSE left(p_error,500) END,
    available_at = CASE WHEN p_ok THEN available_at ELSE now() + make_interval(mins => least(60, attempts*5)) END,
    processed_at = CASE WHEN p_ok OR attempts >= 5 THEN now() ELSE processed_at END, updated_at = now()
  WHERE id = p_id AND consumer='itsm';
  INSERT INTO public.itsm_sync_state (connection_key, last_sync_at, last_error, dead_letters)
  VALUES ('servicenow', now(), CASE WHEN p_ok THEN NULL ELSE left(p_error,500) END, CASE WHEN p_ok THEN 0 ELSE 1 END)
  ON CONFLICT (connection_key) DO UPDATE SET last_sync_at=now(), last_error=EXCLUDED.last_error,
    dead_letters = public.itsm_sync_state.dead_letters + EXCLUDED.dead_letters, updated_at=now();
  RETURN jsonb_build_object('id', p_id, 'ok', p_ok);
END $$;
CREATE OR REPLACE FUNCTION public.itsm_webhook_record(p_key text, p_nonce text, p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: ITSM webhook door called by the API after HMAC signature and nonce checks there; EXECUTE revoked from PUBLIC below, granted to sham_app/sham_definer only; writes only the replay-nonce row.
BEGIN
  INSERT INTO public.itsm_webhook_nonces (connection_key, nonce, external_id, version)
  VALUES (p_key, p_nonce, p_payload->>'external_id', p_payload->>'version');
  RETURN jsonb_build_object('accepted', true, 'connection_key', p_key);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'webhook replay refused' USING ERRCODE='unique_violation';
END $$;
CREATE OR REPLACE FUNCTION public.itsm_ticket_enqueue() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: trigger-only internal function on support_tickets; no direct caller, enqueues only the itsm outbox row for the triggering ticket.
BEGIN
  BEGIN
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key, consumer)
    VALUES ('itsm:' || NEW.id::text || ':' || extract(epoch from clock_timestamp())::bigint::text,
      'itsm', 'ticket_' || lower(TG_OP),
      jsonb_build_object('connection_key','servicenow','ticket_id', NEW.id, 'op', TG_OP),
      'itsm:' || NEW.id::text, 'itsm')
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN OTHERS THEN NULL; END;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relname='support_tickets' AND c.relkind IN ('r','p'))
     AND EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relname='automation_event_outbox' AND c.relkind IN ('r','p')) THEN
    DROP TRIGGER IF EXISTS itsm_ticket_enqueue_trg ON public.support_tickets;
    CREATE TRIGGER itsm_ticket_enqueue_trg AFTER INSERT OR UPDATE ON public.support_tickets
      FOR EACH ROW EXECUTE FUNCTION public.itsm_ticket_enqueue();
  END IF;
END $$;

-- PUBLIC EXECUTE gate: definer doors are executable by the app/definer roles only.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['itsm_claim(integer)','itsm_record(uuid,boolean,text)','itsm_ticket_enqueue()','itsm_webhook_record(text,text,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
