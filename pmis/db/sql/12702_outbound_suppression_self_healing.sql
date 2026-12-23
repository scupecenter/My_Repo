-- 12702_outbound_suppression_self_healing (items 03 + AUTO-01, 2026-12-23):
-- ONE bounce/suppression list for every outbound channel of the central
-- notifications unit (in_app, email, sms, whatsapp, telegram, web_push,
-- webhook, chat, custom_*) and ONE connector self-healing loop (automatic
-- OAuth refresh, adaptive 429 backoff, circuit/DLQ/health/audit).
-- Mirror: db/sql/12702_outbound_suppression_self_healing.sql (byte-identical).
-- Renumbered from 99990 on 2026-12-23: 99990 is reserved for
-- calendar_sync_google_outlook in #4319 and collides with #4379/#4380.
-- 12702 verified free on the branch tree and in the reservation registry;
-- it sorts after 12622, before 1290. It replays BEFORE 99985 (mail
-- bounce, #4375) and 99994 (circuit/DLQ), so every reference to the
-- mail_suppressions and 99994 tables/columns below is guarded
-- (to_regclass / dynamic SQL) and the health door simply reports less
-- until 99994 lands; nothing here redefines a 99994 door.
--
-- 03: feedback (provider webhook, permanent send answer, manual admin
-- entry) is recorded once (dedup), policy decides suppression (hard /
-- complaint / dropped / invalid / blocked / unsubscribed / gone at once,
-- soft after a threshold in a window), and enforcement happens twice:
-- BEFORE INSERT triggers on outbound_deliveries and mail_outbox at
-- enqueue, and the worker claim-time check in the API. The email-only
-- list of #4375 (mail_suppressions) is kept in CONTINUOUS two-way sync
-- with this list (triggers below, not a one-time bridge copy): every
-- suppression or release written by the signed mail-bounce webhook, the
-- mail admin door, the unified feedback door or the release/expiry doors
-- lands in both lists in the same transaction, whichever carrier merges
-- or applies first. 12702 replays before 99985 on a fresh database, so
-- this migration also creates mail_suppressions with the identical
-- definition 99985 declares (CREATE TABLE IF NOT EXISTS there then
-- no-ops and its policy/settings/doors apply unchanged); on a database
-- where 99985 already applied, the table exists and only the sync
-- triggers plus a last-writer reconcile are installed. This list stays
-- the one enforcement point, never a second email list.
-- AUTO-01: the connector_self_healing job tick (seeded ON; the settings
-- switch is the admin lock) refreshes expiring OAuth tokens before use,
-- sweeps dead letters and expired suppressions, records a health
-- snapshot per connector/channel and alerts System Admins on degraded
-- health. Adaptive backoff defers a 429/503 delivery by the provider
-- Retry-After (bounded) without burning an attempt. Circuit breaking
-- and automated DLQ requeue stay owned by 99994; this carrier wires the
-- loop, the manual replay/reset doors and the unified health board.
-- Tables are guarded + forced RLS like 9991/99994; every write door is
-- admin.integrations/admin.settings or a signed job, reasoned + audited.
-- Additive. SAFE TO REPEAT.
-- Fresh-database replay: 12702 sorts before 612 (outbound_deliveries),
-- 4038 (its channel column), 9639 (settings_registry) and 151 (which
-- recreates data_reset_plan), so the outbound enqueue trigger, the two
-- registry declarations and the final data-reset classification are
-- bound by the late guard 999945_outbound_suppression_self_healing_guard
-- (the 99991/99993 pattern); below, each of those steps runs only when
-- its target already exists (an already-built database) and never
-- raises on a fresh one. The job cadence is 'hourly', one of the three
-- values job_registry allows (1097); the tick interval itself is the
-- integrations.self_healing tick_minutes setting.

CREATE TABLE IF NOT EXISTS public.outbound_suppressions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL CHECK (channel IN ('in_app','email','sms','whatsapp','telegram','web_push','webhook','chat')
                               OR channel ~ '^custom_[a-z][a-z0-9_]{1,39}$'),
  identity text NOT NULL CHECK (char_length(identity) BETWEEN 3 AND 500),
  identity_hash text NOT NULL CHECK (identity_hash ~ '^[0-9a-f]{64}$'),
  identity_masked text NOT NULL DEFAULT '',
  kind text NOT NULL CHECK (kind IN ('hard_bounce','soft_bounce','complaint','dropped','invalid_recipient','blocked','unsubscribed','gone','manual')),
  provider text NOT NULL DEFAULT 'generic',
  detail text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  hits integer NOT NULL DEFAULT 1 CHECK (hits >= 1),
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  released_by uuid,
  released_at timestamptz,
  UNIQUE (channel, identity_hash)
);
CREATE INDEX IF NOT EXISTS outbound_suppressions_active_idx
  ON public.outbound_suppressions (channel, active, expires_at);
CREATE TABLE IF NOT EXISTS public.outbound_feedback_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL,
  provider text NOT NULL DEFAULT 'generic',
  kind text NOT NULL,
  identity_hash text NOT NULL CHECK (identity_hash ~ '^[0-9a-f]{64}$'),
  identity_masked text NOT NULL DEFAULT '',
  provider_message_id text,
  detail text NOT NULL DEFAULT '',
  dedup_key text NOT NULL UNIQUE CHECK (dedup_key ~ '^[0-9a-f]{64}$'),
  suppressed boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'webhook' CHECK (source IN ('webhook','send_failure','manual','bridge')),
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS outbound_feedback_events_idx
  ON public.outbound_feedback_events (channel, identity_hash, received_at DESC);
CREATE TABLE IF NOT EXISTS public.connector_health_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connector_key text NOT NULL CHECK (char_length(btrim(connector_key)) BETWEEN 3 AND 200),
  state text NOT NULL CHECK (state IN ('ok','degraded','down','disabled','unknown')),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS connector_health_events_idx
  ON public.connector_health_events (connector_key, recorded_at DESC);

-- ext_guarded is declared by 4296, which replays AFTER 12702 in
-- lexicographic order, so the guarded triggers below cannot reference it
-- yet on a fresh database. Declare it here with the identical 4296
-- definition (4296 later CREATE OR REPLACE-s the same body); without
-- this the fresh-database gate fails with "function public.ext_guarded()
-- does not exist" and the three tables would carry no guard at all.
CREATE OR REPLACE FUNCTION public.ext_guarded() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_in_admin_path() OR current_user = 'pmis_identity_owner') THEN
    RAISE EXCEPTION 'permission denied: external integration tables change only through their audited functions (migration 4296)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['outbound_suppressions','outbound_feedback_events','connector_health_events'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I '
      'TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')));
    END IF;
  END LOOP;
END $$;
-- Explicit forced RLS (static coverage gate reads these lines).
ALTER TABLE public.outbound_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbound_suppressions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.outbound_feedback_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.outbound_feedback_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.connector_health_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connector_health_events FORCE ROW LEVEL SECURITY;

-- The email-only list of #4375, created here with the identical definition
-- 99985_security_completion declares, because 12702 replays before 99985
-- in lexicographic order: the sync triggers below must exist before the
-- first mail-bounce webhook can write, on a fresh database and in either
-- merge order. When 99985 later applies, its CREATE TABLE IF NOT EXISTS
-- no-ops and its policy, settings and doors land unchanged; when 99985
-- applied first, this block is a no-op apart from re-asserting the same
-- closed RLS shape. No settings, permission or audit of its own: the
-- mail.bounce settings, secret_can permission and mail audit stay owned
-- by 99985, the outbound.suppression settings and ext_audit by this file.
CREATE TABLE IF NOT EXISTS public.mail_suppressions (
  address text PRIMARY KEY CHECK (address = lower(address) AND address ~ '^[^@\s]+@[^@\s.]+\.[^@\s]+$'),
  reason text NOT NULL CHECK (reason IN ('hard_bounce', 'soft_bounce', 'complaint', 'dropped', 'manual')),
  provider text NOT NULL DEFAULT 'generic',
  detail text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  hits integer NOT NULL DEFAULT 1,
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  released_by uuid,
  released_at timestamptz
);
DO $$
BEGIN
  EXECUTE 'REVOKE ALL ON public.mail_suppressions FROM PUBLIC';
  EXECUTE 'ALTER TABLE public.mail_suppressions ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.mail_suppressions FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_definer ON public.mail_suppressions';
  EXECUTE 'CREATE POLICY rls_definer ON public.mail_suppressions '
       || 'TO pmis_definer, pmis_reset_owner USING (true) WITH CHECK (true)';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')) THEN
    EXECUTE format('REVOKE ALL ON public.mail_suppressions FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, UPDATE ON public.mail_suppressions TO pmis_reset_owner';
  END IF;
  -- The sync trigger functions run as the definer (see grants at the end);
  -- they are the only writers that cross between the two lists.
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.mail_suppressions TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.mail_suppressions TO sham_definer';
  END IF;
END $$;
-- Explicit forced RLS (static coverage gate reads these lines).
ALTER TABLE public.mail_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mail_suppressions FORCE ROW LEVEL SECURITY;

-- ------------------------------------------------------------- settings
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('outbound.suppression',
   '{"version":1,"enabled":true,"channels":{},"kinds":{"hard_bounce":true,"complaint":true,"dropped":true,"invalid_recipient":true,"blocked":true,"unsubscribed":true,"gone":true,"soft_bounce":true,"manual":true},"soft_threshold":3,"soft_window_days":30,"expiry_days":0,"notify_admins":true,"exempt_mandatory":true,"feedback_enabled":false,"feedback_rate_per_minute":120}'::jsonb,
   'Unified bounce/suppression for every outbound channel (12702): policy, soft threshold, expiry, signed feedback intake switch. Changed only through admin_save_outbound_suppression_settings.', now()),
  ('integrations.self_healing',
   '{"version":1,"enabled":true,"oauth_auto_refresh":true,"oauth_lead_minutes":30,"oauth_max_per_tick":20,"adaptive_backoff":true,"backoff_base_seconds":30,"backoff_max_seconds":3600,"backoff_max_attempts":8,"circuit_probe":true,"dlq_auto_replay":true,"dlq_max_per_tick":50,"health_alert":true,"health_degraded_threshold":10,"tick_minutes":5}'::jsonb,
   'Connector self-healing (12702): automatic OAuth refresh, adaptive 429 backoff, circuit probe, DLQ replay, health alerts. Changed only through admin_save_self_healing_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.outbound_suppression_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'outbound.suppression'), '{}'::jsonb)
$$;
CREATE OR REPLACE FUNCTION public.self_healing_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'integrations.self_healing'), '{}'::jsonb)
$$;

-- One identity normalisation, mirroring suppression.ts normaliseIdentity.
CREATE OR REPLACE FUNCTION public.outbound_identity(p_channel text, p_raw text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE v text := btrim(coalesce(p_raw, ''));
BEGIN
  IF v = '' OR char_length(v) > 2048 THEN RETURN NULL; END IF;
  IF p_channel = 'email' THEN
    v := lower(v);
    RETURN CASE WHEN v ~ '^[^@\s]+@[^@\s.]+\.[^@\s]+$' AND char_length(v) <= 320 THEN v END;
  ELSIF p_channel IN ('sms','whatsapp') THEN
    v := regexp_replace(v, '[\s()-]', '', 'g');
    IF v !~ '^\+' AND v ~ '^[1-9][0-9]{6,14}$' THEN v := '+' || v; END IF;
    RETURN CASE WHEN v ~ '^\+[1-9][0-9]{6,14}$' THEN v END;
  ELSIF p_channel = 'telegram' THEN
    RETURN CASE WHEN v ~ '^(-?[0-9]{5,20}|@[A-Za-z0-9_]{5,32})$' THEN lower(v) END;
  ELSIF p_channel = 'in_app' THEN
    RETURN CASE WHEN v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN lower(v) END;
  ELSE
    IF v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN lower(v); END IF;
    IF v !~ '^https://[^/\s@]+' THEN RETURN NULL; END IF;
    RETURN left(split_part(split_part(v, '?', 1), '#', 1), 500);
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.outbound_identity_hash(p_channel text, p_identity text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(p_channel || '|' || p_identity, 'UTF8')), 'hex')
$$;

-- Is this recipient suppressed right now (policy switch + channel switch + live row)?
CREATE OR REPLACE FUNCTION public.outbound_is_suppressed(p_channel text, p_raw text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.outbound_suppression_cfg(); ident text;
BEGIN
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN RETURN false; END IF;
  IF coalesce((cfg -> 'channels' ->> p_channel)::boolean, true) = false THEN RETURN false; END IF;
  ident := public.outbound_identity(p_channel, p_raw);
  IF ident IS NULL THEN RETURN false; END IF;
  -- The mail list is read too, so a mail-bounce suppression enforces even
  -- if its sync row were ever missing; the triggers below keep the two
  -- lists identical, this is the belt to their braces.
  RETURN EXISTS (SELECT 1 FROM public.outbound_suppressions s
    WHERE s.channel = p_channel AND s.identity_hash = public.outbound_identity_hash(p_channel, ident)
      AND s.active AND (s.expires_at IS NULL OR s.expires_at > now()))
    OR (p_channel = 'email' AND EXISTS (SELECT 1 FROM public.mail_suppressions m
      WHERE m.address = ident AND m.active
        AND (m.expires_at IS NULL OR m.expires_at > now())));
END $$;

CREATE OR REPLACE FUNCTION public.outbound_suppression_alert(p_title text, p_body text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rcpts uuid[];
BEGIN
  IF to_regprocedure('public.notify_admin_ids()') IS NULL THEN RETURN 0; END IF;
  SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u;
  IF rcpts IS NULL THEN RETURN 0; END IF;
  RETURN public.notify_emit(rcpts, 'alert_rule', left(p_title, 300), left(p_body, 1000),
    '/settings/integrations', NULL, NULL, 'integration', 'title_window', interval '1 hour');
END $$;

-- Record one feedback event and apply the suppression policy. Callers:
-- the signed feedback webhook (ext_verify job), the send workers
-- (outbound_send / mail_send / web_push jobs) and admins (manual entry).
CREATE OR REPLACE FUNCTION public.outbound_record_feedback(
  p_channel text, p_kind text, p_raw_identity text, p_identity_masked text,
  p_provider text, p_message_id text, p_detail text, p_dedup_key text, p_source text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.outbound_suppression_cfg(); ident text; h text;
  soft_n int := 0; do_suppress boolean := false; inserted boolean := false; expiry timestamptz;
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('ext_verify','outbound_send','mail_send','web_push','connector_self_healing')
     AND NOT (public.app_actor_is_admin('admin.integrations', 'edit')
              OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'permission denied: feedback runs only as a signed job or an integrations admin'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_channel NOT IN ('in_app','email','sms','whatsapp','telegram','web_push','webhook','chat')
     AND p_channel !~ '^custom_[a-z][a-z0-9_]{1,39}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/channel', 'code', 'invalid', 'message', 'A known outbound channel.'))));
  END IF;
  IF p_kind NOT IN ('hard_bounce','soft_bounce','complaint','dropped','invalid_recipient','blocked','unsubscribed','gone','manual') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'A known feedback kind.'))));
  END IF;
  ident := public.outbound_identity(p_channel, p_raw_identity);
  IF ident IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/identity', 'code', 'invalid', 'message', 'A recipient identity of this channel.'))));
  END IF;
  h := public.outbound_identity_hash(p_channel, ident);
  IF coalesce((cfg ->> 'enabled')::boolean, true)
     AND coalesce((cfg -> 'channels' ->> p_channel)::boolean, true)
     AND coalesce((cfg -> 'kinds' ->> p_kind)::boolean, true) THEN
    IF p_kind = 'soft_bounce' THEN
      SELECT count(*) INTO soft_n FROM public.outbound_feedback_events e
       WHERE e.channel = p_channel AND e.identity_hash = h AND e.kind = 'soft_bounce'
         AND e.received_at > now() - make_interval(days =>
           least(greatest(coalesce((cfg ->> 'soft_window_days')::int, 30), 1), 365));
      do_suppress := soft_n + 1 >= least(greatest(coalesce((cfg ->> 'soft_threshold')::int, 3), 1), 100);
    ELSE
      do_suppress := true;
    END IF;
  END IF;
  INSERT INTO public.outbound_feedback_events
    (channel, provider, kind, identity_hash, identity_masked, provider_message_id, detail, dedup_key, suppressed, source)
  VALUES (p_channel, left(coalesce(nullif(btrim(p_provider), ''), 'generic'), 60), p_kind, h,
          left(coalesce(p_identity_masked, ''), 200), left(p_message_id, 200),
          left(coalesce(p_detail, ''), 300), p_dedup_key, do_suppress,
          CASE WHEN p_source IN ('webhook','send_failure','manual','bridge') THEN p_source ELSE 'webhook' END)
  ON CONFLICT (dedup_key) DO NOTHING;
  inserted := FOUND;
  IF NOT inserted THEN
    RETURN jsonb_build_object('recorded', false, 'duplicate', true, 'suppressed', false);
  END IF;
  IF do_suppress THEN
    expiry := CASE WHEN coalesce((cfg ->> 'expiry_days')::int, 0) > 0
      THEN now() + make_interval(days => least((cfg ->> 'expiry_days')::int, 3650)) END;
    INSERT INTO public.outbound_suppressions
      (channel, identity, identity_hash, identity_masked, kind, provider, detail, expires_at)
    VALUES (p_channel, ident, h, left(coalesce(p_identity_masked, ''), 200), p_kind,
            left(coalesce(nullif(btrim(p_provider), ''), 'generic'), 60),
            left(coalesce(p_detail, ''), 300), expiry)
    ON CONFLICT (channel, identity_hash) DO UPDATE
      SET kind = EXCLUDED.kind, provider = EXCLUDED.provider, detail = EXCLUDED.detail,
          identity_masked = EXCLUDED.identity_masked, active = true,
          hits = public.outbound_suppressions.hits + 1, last_at = now(),
          expires_at = EXCLUDED.expires_at, released_by = NULL, released_at = NULL;
    -- Queued work to a now-suppressed recipient stops at once.
    UPDATE public.outbound_deliveries d SET status = 'blocked', last_error = 'suppressed'
      FROM public.outbound_destinations dst
     WHERE dst.id = d.destination_id AND d.status = 'queued'
       AND coalesce(d.channel, dst.kind) = p_channel
       AND public.outbound_identity(p_channel, dst.target) = ident;
    IF p_channel = 'email' AND to_regclass('public.mail_outbox') IS NOT NULL THEN
      EXECUTE 'UPDATE public.mail_outbox SET status = ''suppressed'' '
           || 'WHERE status = ''queued'' AND lower(to_address) = $1 '
           || 'AND NOT (kind LIKE ''security_alert%'' AND $2)'
        USING ident, coalesce((cfg ->> 'exempt_mandatory')::boolean, true);
    END IF;
    PERFORM public.ext_audit('outbound_suppressed', 'outbound_suppression', p_channel || ':' || h,
      NULL, jsonb_build_object('channel', p_channel, 'kind', p_kind, 'provider', p_provider,
        'identity_masked', left(coalesce(p_identity_masked, ''), 200), 'source', p_source),
      'unified suppression policy');
    IF coalesce((cfg ->> 'notify_admins')::boolean, true) THEN
      PERFORM public.outbound_suppression_alert('Outbound recipient suppressed: ' || p_channel,
        'A ' || p_kind || ' on ' || p_channel || ' suppressed ' ||
        coalesce(nullif(p_identity_masked, ''), 'a recipient') ||
        '. Release it in Settings > Integrations if it is wrong.');
    END IF;
  END IF;
  RETURN jsonb_build_object('recorded', true, 'duplicate', false, 'suppressed', do_suppress,
    'channel', p_channel, 'kind', p_kind);
END $$;

-- ------------------------------------------------------- enqueue enforcement
CREATE OR REPLACE FUNCTION public.outbound_suppression_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE dst record; ch text;
BEGIN
  SELECT kind, target INTO dst FROM public.outbound_destinations WHERE id = NEW.destination_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  ch := coalesce(NEW.channel, dst.kind);
  IF ch IN ('webhook','chat','email') OR ch ~ '^custom_' THEN
    -- Destination identity: the endpoint/address itself and the destination id.
    IF public.outbound_is_suppressed(ch, dst.target)
       OR public.outbound_is_suppressed(ch, NEW.destination_id::text) THEN
      NEW.status := 'blocked'; NEW.last_error := 'suppressed';
    END IF;
  ELSIF public.outbound_is_suppressed(ch, dst.target) THEN
    NEW.status := 'blocked'; NEW.last_error := 'suppressed';
  END IF;
  RETURN NEW;
END $$;
-- outbound_deliveries is created by 612, which replays AFTER 12702 in
-- lexicographic order, so on a fresh database this trigger cannot be
-- created here; guard 999945 installs it once the table and its channel
-- column (4038) exist. On an already-built database it installs here.
DO $$
BEGIN
  IF to_regclass('public.outbound_deliveries') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS z_outbound_suppression_guard ON public.outbound_deliveries';
    EXECUTE 'CREATE TRIGGER z_outbound_suppression_guard BEFORE INSERT ON public.outbound_deliveries '
         || 'FOR EACH ROW EXECUTE FUNCTION public.outbound_suppression_guard()';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mail_suppression_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.outbound_suppression_cfg();
BEGIN
  IF NEW.status = 'queued'
     AND NOT (NEW.kind LIKE 'security_alert%' AND coalesce((cfg ->> 'exempt_mandatory')::boolean, true))
     AND public.outbound_is_suppressed('email', NEW.to_address) THEN
    NEW.status := 'suppressed';
  END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF to_regclass('public.mail_outbox') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS z_mail_suppression_guard ON public.mail_outbox';
    EXECUTE 'CREATE TRIGGER z_mail_suppression_guard BEFORE INSERT ON public.mail_outbox '
         || 'FOR EACH ROW EXECUTE FUNCTION public.mail_suppression_guard()';
  END IF;
END $$;

-- ------------------------------------------- continuous mail<->outbound sync
-- One list wins, continuously: AFTER INSERT/UPDATE/DELETE triggers mirror
-- every suppression and every release between mail_suppressions (#4375)
-- and the email rows of outbound_suppressions, in the same transaction as
-- the originating write (signed mail-bounce webhook, mail admin door,
-- unified feedback door, release door, expiry sweep). A delete on either
-- side deactivates the other side instead of erasing its history. The
-- app.suppression_sync GUC marks a sync write so the mirror trigger does
-- not bounce it back; it is reset before the trigger returns, so a later
-- genuine write in the same transaction still syncs. No audit row is
-- written here: the originating door already audits (log_audit_write /
-- log_system_write in 99985, ext_audit here), and a second row would
-- double-count one act. Kinds the mail list cannot name map onto its
-- closed reason set (invalid_recipient/gone -> hard_bounce, blocked ->
-- dropped, unsubscribed -> manual); syncing back keeps the richer
-- outbound kind when it maps to the same mail reason, so nothing is lost.
CREATE OR REPLACE FUNCTION public.outbound_kind_to_mail_reason(p_kind text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE p_kind
    WHEN 'hard_bounce' THEN 'hard_bounce'
    WHEN 'soft_bounce' THEN 'soft_bounce'
    WHEN 'complaint' THEN 'complaint'
    WHEN 'dropped' THEN 'dropped'
    WHEN 'invalid_recipient' THEN 'hard_bounce'
    WHEN 'gone' THEN 'hard_bounce'
    WHEN 'blocked' THEN 'dropped'
    ELSE 'manual' END
$$;

CREATE OR REPLACE FUNCTION public.mail_suppression_sync_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('app.suppression_sync', true), '') = '1' THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  PERFORM set_config('app.suppression_sync', '1', true);
  IF TG_OP = 'DELETE' THEN
    UPDATE public.outbound_suppressions
       SET active = false, released_at = coalesce(released_at, now()),
           last_at = greatest(last_at, now())
     WHERE channel = 'email'
       AND identity_hash = public.outbound_identity_hash('email', OLD.address)
       AND active;
  ELSIF char_length(NEW.address) <= 500 THEN
    INSERT INTO public.outbound_suppressions
      (channel, identity, identity_hash, identity_masked, kind, provider, detail,
       active, hits, first_at, last_at, expires_at, released_by, released_at)
    VALUES ('email', NEW.address, public.outbound_identity_hash('email', NEW.address),
      left(split_part(NEW.address, '@', 1), 2) || '…@' || split_part(NEW.address, '@', 2),
      NEW.reason, NEW.provider, NEW.detail, NEW.active, greatest(NEW.hits, 1),
      NEW.first_at, NEW.last_at, NEW.expires_at,
      CASE WHEN NEW.active THEN NULL ELSE NEW.released_by END,
      CASE WHEN NEW.active THEN NULL ELSE coalesce(NEW.released_at, now()) END)
    ON CONFLICT (channel, identity_hash) DO UPDATE SET
      identity = EXCLUDED.identity,
      identity_masked = CASE WHEN public.outbound_suppressions.identity_masked = ''
                             THEN EXCLUDED.identity_masked
                             ELSE public.outbound_suppressions.identity_masked END,
      kind = CASE WHEN public.outbound_kind_to_mail_reason(public.outbound_suppressions.kind) = EXCLUDED.kind
                  THEN public.outbound_suppressions.kind ELSE EXCLUDED.kind END,
      provider = EXCLUDED.provider, detail = EXCLUDED.detail,
      active = EXCLUDED.active,
      hits = greatest(public.outbound_suppressions.hits, EXCLUDED.hits),
      first_at = least(public.outbound_suppressions.first_at, EXCLUDED.first_at),
      last_at = greatest(public.outbound_suppressions.last_at, EXCLUDED.last_at),
      expires_at = EXCLUDED.expires_at,
      released_by = EXCLUDED.released_by, released_at = EXCLUDED.released_at;
  END IF;
  PERFORM set_config('app.suppression_sync', '', true);
  RETURN coalesce(NEW, OLD);
END $$;

CREATE OR REPLACE FUNCTION public.outbound_suppression_sync_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE addr text;
BEGIN
  IF coalesce(current_setting('app.suppression_sync', true), '') = '1' THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  IF coalesce(NEW.channel, OLD.channel) <> 'email' THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  addr := lower(coalesce(NEW.identity, OLD.identity));
  IF addr !~ '^[^@\s]+@[^@\s.]+\.[^@\s]+$' THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  PERFORM set_config('app.suppression_sync', '1', true);
  IF TG_OP = 'DELETE' THEN
    UPDATE public.mail_suppressions
       SET active = false, released_at = coalesce(released_at, now()),
           last_at = greatest(last_at, now())
     WHERE address = addr AND active;
  ELSE
    INSERT INTO public.mail_suppressions
      (address, reason, provider, detail, active, hits, first_at, last_at,
       expires_at, released_by, released_at)
    VALUES (addr, public.outbound_kind_to_mail_reason(NEW.kind), NEW.provider,
      NEW.detail, NEW.active, greatest(NEW.hits, 1), NEW.first_at, NEW.last_at,
      NEW.expires_at,
      CASE WHEN NEW.active THEN NULL ELSE NEW.released_by END,
      CASE WHEN NEW.active THEN NULL ELSE coalesce(NEW.released_at, now()) END)
    ON CONFLICT (address) DO UPDATE SET
      reason = EXCLUDED.reason, provider = EXCLUDED.provider,
      detail = EXCLUDED.detail, active = EXCLUDED.active,
      hits = greatest(public.mail_suppressions.hits, EXCLUDED.hits),
      first_at = least(public.mail_suppressions.first_at, EXCLUDED.first_at),
      last_at = greatest(public.mail_suppressions.last_at, EXCLUDED.last_at),
      expires_at = EXCLUDED.expires_at,
      released_by = EXCLUDED.released_by, released_at = EXCLUDED.released_at;
  END IF;
  PERFORM set_config('app.suppression_sync', '', true);
  RETURN coalesce(NEW, OLD);
END $$;

-- Reconcile pre-existing divergence (rows written before the triggers
-- existed, in either carrier): the newer last_at wins per address, and
-- on a tie an active suppression wins over a release (fail-closed).
-- Runs once here at install and then on every connector_self_healing
-- tick through the guarded door below, so the lists can never drift
-- apart silently even if a trigger is dropped by hand.
CREATE OR REPLACE FUNCTION public.suppression_sync_reconcile_internal() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n_mail int := 0; n_out int := 0;
BEGIN
  PERFORM set_config('app.suppression_sync', '1', true);
  INSERT INTO public.outbound_suppressions
    (channel, identity, identity_hash, identity_masked, kind, provider, detail,
     active, hits, first_at, last_at, expires_at, released_by, released_at)
  SELECT 'email', m.address, public.outbound_identity_hash('email', m.address),
    left(split_part(m.address, '@', 1), 2) || '…@' || split_part(m.address, '@', 2),
    m.reason, m.provider, m.detail, m.active, greatest(m.hits, 1),
    m.first_at, m.last_at, m.expires_at,
    CASE WHEN m.active THEN NULL ELSE m.released_by END,
    CASE WHEN m.active THEN NULL ELSE coalesce(m.released_at, now()) END
  FROM public.mail_suppressions m
  LEFT JOIN public.outbound_suppressions o
    ON o.channel = 'email'
   AND o.identity_hash = public.outbound_identity_hash('email', m.address)
  WHERE char_length(m.address) <= 500
    AND (o.id IS NULL OR m.last_at > o.last_at
         OR (m.last_at = o.last_at AND m.active AND NOT o.active))
  ON CONFLICT (channel, identity_hash) DO UPDATE SET
    identity = EXCLUDED.identity,
    identity_masked = CASE WHEN public.outbound_suppressions.identity_masked = ''
                           THEN EXCLUDED.identity_masked
                           ELSE public.outbound_suppressions.identity_masked END,
    kind = CASE WHEN public.outbound_kind_to_mail_reason(public.outbound_suppressions.kind) = EXCLUDED.kind
                THEN public.outbound_suppressions.kind ELSE EXCLUDED.kind END,
    provider = EXCLUDED.provider, detail = EXCLUDED.detail,
    active = EXCLUDED.active,
    hits = greatest(public.outbound_suppressions.hits, EXCLUDED.hits),
    first_at = least(public.outbound_suppressions.first_at, EXCLUDED.first_at),
    last_at = greatest(public.outbound_suppressions.last_at, EXCLUDED.last_at),
    expires_at = EXCLUDED.expires_at,
    released_by = EXCLUDED.released_by, released_at = EXCLUDED.released_at;
  GET DIAGNOSTICS n_mail = ROW_COUNT;
  INSERT INTO public.mail_suppressions
    (address, reason, provider, detail, active, hits, first_at, last_at,
     expires_at, released_by, released_at)
  SELECT lower(o.identity), public.outbound_kind_to_mail_reason(o.kind),
    o.provider, o.detail, o.active, greatest(o.hits, 1), o.first_at, o.last_at,
    o.expires_at,
    CASE WHEN o.active THEN NULL ELSE o.released_by END,
    CASE WHEN o.active THEN NULL ELSE coalesce(o.released_at, now()) END
  FROM public.outbound_suppressions o
  LEFT JOIN public.mail_suppressions m ON m.address = lower(o.identity)
  WHERE o.channel = 'email'
    AND lower(o.identity) ~ '^[^@\s]+@[^@\s.]+\.[^@\s]+$'
    AND (m.address IS NULL OR o.last_at > m.last_at
         OR (o.last_at = m.last_at AND o.active AND NOT m.active))
  ON CONFLICT (address) DO UPDATE SET
    reason = EXCLUDED.reason, provider = EXCLUDED.provider,
    detail = EXCLUDED.detail, active = EXCLUDED.active,
    hits = greatest(public.mail_suppressions.hits, EXCLUDED.hits),
    first_at = least(public.mail_suppressions.first_at, EXCLUDED.first_at),
    last_at = greatest(public.mail_suppressions.last_at, EXCLUDED.last_at),
    expires_at = EXCLUDED.expires_at,
    released_by = EXCLUDED.released_by, released_at = EXCLUDED.released_at;
  GET DIAGNOSTICS n_out = ROW_COUNT;
  PERFORM set_config('app.suppression_sync', '', true);
  RETURN jsonb_build_object('mail_to_outbound', n_mail, 'outbound_to_mail', n_out);
END $$;

-- Guarded door for the self-healing tick (signed job) and admins; the
-- existing admin.integrations/admin.settings permission, no new one.
CREATE OR REPLACE FUNCTION public.suppression_sync_reconcile() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'connector_self_healing'
     AND NOT (public.app_actor_is_admin('admin.integrations', 'edit')
              OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'permission denied: suppression sync runs only as the signed self-healing job or an admin'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  r := public.suppression_sync_reconcile_internal();
  IF (r ->> 'mail_to_outbound')::int + (r ->> 'outbound_to_mail')::int > 0 THEN
    PERFORM public.ext_audit('suppression_sync_reconciled', 'outbound_suppression', NULL,
      NULL, r, 'mail/outbound suppression lists reconciled');
  END IF;
  RETURN r;
END $$;

DROP TRIGGER IF EXISTS z_mail_suppression_sync ON public.mail_suppressions;
CREATE TRIGGER z_mail_suppression_sync
  AFTER INSERT OR UPDATE OR DELETE ON public.mail_suppressions
  FOR EACH ROW EXECUTE FUNCTION public.mail_suppression_sync_trg();
DROP TRIGGER IF EXISTS z_outbound_suppression_sync ON public.outbound_suppressions;
CREATE TRIGGER z_outbound_suppression_sync
  AFTER INSERT OR UPDATE OR DELETE ON public.outbound_suppressions
  FOR EACH ROW EXECUTE FUNCTION public.outbound_suppression_sync_trg();

-- Install-time reconcile: pre-existing rows of either list (written
-- before these triggers existed) converge now; later writes sync by
-- trigger, and the self-healing tick re-runs the reconcile as a net.
SELECT public.suppression_sync_reconcile_internal();

-- ------------------------------------------------------------- admin doors
CREATE OR REPLACE FUNCTION public.outbound_suppression_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'suppression_settings', public.outbound_suppression_cfg(),
    'self_healing_settings', public.self_healing_cfg(),
    'counts', jsonb_build_object(
      'active_suppressions', (SELECT count(*) FROM public.outbound_suppressions WHERE active AND (expires_at IS NULL OR expires_at > now())),
      'feedback_24h', (SELECT count(*) FROM public.outbound_feedback_events WHERE received_at > now() - interval '24 hours'),
      'blocked_deliveries', (SELECT count(*) FROM public.outbound_deliveries WHERE status = 'blocked'),
      'dead_deliveries', (SELECT count(*) FROM public.outbound_deliveries WHERE status = 'dead')),
    'suppressions', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', s.id, 'channel', s.channel, 'identity_masked', s.identity_masked, 'kind', s.kind,
        'provider', s.provider, 'detail', s.detail, 'active', s.active, 'hits', s.hits,
        'first_at', s.first_at, 'last_at', s.last_at, 'expires_at', s.expires_at)
        ORDER BY s.last_at DESC)
      FROM (SELECT * FROM public.outbound_suppressions ORDER BY last_at DESC LIMIT 200) s), '[]'::jsonb),
    'feedback', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', e.id, 'channel', e.channel, 'provider', e.provider, 'kind', e.kind,
        'identity_masked', e.identity_masked, 'detail', e.detail, 'suppressed', e.suppressed,
        'source', e.source, 'received_at', e.received_at) ORDER BY e.received_at DESC)
      FROM (SELECT * FROM public.outbound_feedback_events ORDER BY received_at DESC LIMIT 100) e), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_suppression_settings(
  p_key text, p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; after jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'edit')
          OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_key NOT IN ('outbound.suppression', 'integrations.self_healing') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/key', 'code', 'invalid', 'message', 'A suppression or self-healing settings key.'))));
  END IF;
  SELECT value INTO cur FROM public.settings WHERE key = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND coalesce((cur ->> 'version')::int, 1) <> p_version THEN
    PERFORM public.wf_err('version_conflict');
  END IF;
  before := cur;
  after := (p_value - 'feedback_secret_enc') ||
    jsonb_build_object('version', coalesce((cur ->> 'version')::int, 1) + 1);
  -- The sealed feedback secret rides its own key so a settings save can
  -- never echo or drop it by accident; only its presence is reported.
  IF p_value ? 'feedback_secret_enc' THEN
    INSERT INTO public.settings (key, value, description, updated_at)
    VALUES ('outbound.feedback_secret',
      jsonb_build_object('enc', p_value ->> 'feedback_secret_enc'),
      'Sealed signed-feedback secret (12702); write-only, never returned.', now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  END IF;
  UPDATE public.settings SET value = after, updated_at = now() WHERE key = p_key;
  PERFORM public.ext_audit(
    CASE WHEN p_key = 'outbound.suppression' THEN 'outbound_suppression_settings_saved'
         ELSE 'self_healing_settings_saved' END,
    'setting', p_key, before, after, btrim(p_reason));
  RETURN jsonb_build_object('key', p_key, 'value', after,
    'feedback_secret_set', EXISTS (SELECT 1 FROM public.settings
      WHERE key = 'outbound.feedback_secret' AND coalesce(value ->> 'enc', '') <> ''));
END $$;

CREATE OR REPLACE FUNCTION public.admin_release_suppression(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.outbound_suppressions%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'edit')
          OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.outbound_suppressions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.outbound_suppressions
     SET active = false, released_at = now(), released_by = public.app_actor()
   WHERE id = p_id;
  PERFORM public.ext_audit('outbound_suppression_released', 'outbound_suppression', p_id::text,
    jsonb_build_object('channel', s.channel, 'kind', s.kind, 'identity_masked', s.identity_masked),
    jsonb_build_object('active', false), btrim(p_reason));
  RETURN jsonb_build_object('id', p_id, 'active', false);
END $$;

-- The sealed feedback secret, read only by the signed intake job.
CREATE OR REPLACE FUNCTION public.outbound_feedback_secret_enc() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN
    RAISE EXCEPTION 'permission denied: feedback secret runs only as the signed intake job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT value ->> 'enc' FROM public.settings WHERE key = 'outbound.feedback_secret');
END $$;

-- ---------------------------------------------------------- AUTO-01 doors
-- Adaptive 429/503 defer: the attempt is returned, the row waits the
-- bounded provider delay. Signed send jobs only.
CREATE OR REPLACE FUNCTION public.outbound_defer_adaptive(p_id uuid, p_seconds integer, p_error text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE wait_s int := least(greatest(coalesce(p_seconds, 30), 1), 86400);
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('outbound_send','integration_send') THEN
    RAISE EXCEPTION 'permission denied: adaptive defer runs only as a signed send job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.outbound_deliveries
     SET attempts = greatest(attempts - 1, 0),
         next_attempt_at = now() + make_interval(secs => wait_s),
         last_status = 429, last_error = left(coalesce(p_error, 'rate_limited'), 300)
   WHERE id = p_id AND status = 'queued';
  RETURN jsonb_build_object('deferred', FOUND, 'retry_after_seconds', wait_s);
END $$;

CREATE OR REPLACE FUNCTION public.outbound_mark_suppressed(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('outbound_send','connector_self_healing') THEN
    RAISE EXCEPTION 'permission denied: suppression mark runs only as a signed send job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.outbound_deliveries SET status = 'blocked', last_error = 'suppressed'
   WHERE id = p_id AND status = 'queued';
  RETURN jsonb_build_object('blocked', FOUND);
END $$;

-- OAuth connections due for automatic refresh (enabled, refresh token
-- stored, access token expiring inside the lead window or expired).
CREATE OR REPLACE FUNCTION public.self_healing_oauth_due(p_lead_minutes integer, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'connector_self_healing'
     AND NOT (public.app_actor_is_admin('admin.integrations', 'edit')
              OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'permission denied: self-healing doors run only as the signed job or an admin'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('key', c.key, 'oauth_expires_at', c.oauth_expires_at)
                     ORDER BY c.oauth_expires_at)
      FROM (SELECT key, oauth_expires_at FROM public.intfw_connections
             WHERE enabled AND auth_type = 'oauth2' AND oauth_refresh_enc IS NOT NULL
               AND oauth_expires_at IS NOT NULL
               AND oauth_expires_at <= now() + make_interval(mins =>
                     least(greatest(coalesce(p_lead_minutes, 30), 1), 1440))
             ORDER BY oauth_expires_at
             LIMIT least(greatest(coalesce(p_limit, 20), 1), 100)) c), '[]'::jsonb));
END $$;

-- Unified health board: connectors (OAuth/test/circuit when 99994 is
-- present), channels (queued/dead/blocked), DLQ totals. Admin read.
CREATE OR REPLACE FUNCTION public.connector_health_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE circuits jsonb := '[]'::jsonb; refresh_cols boolean;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF to_regclass('public.integration_circuit_breakers') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(jsonb_agg(jsonb_build_object(''key'', circuit_key, ''state'', state, '
         || '''consecutive_failures'', consecutive_failures, ''last_error'', last_error, '
         || '''last_success_at'', last_success_at, ''last_failure_at'', last_failure_at) '
         || 'ORDER BY circuit_key), ''[]''::jsonb) FROM public.integration_circuit_breakers'
      INTO circuits;
  END IF;
  SELECT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'intfw_connections'
      AND column_name = 'oauth_refresh_status') INTO refresh_cols;
  RETURN jsonb_build_object(
    'connectors', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'key', c.key, 'provider', c.provider, 'enabled', c.enabled, 'auth_type', c.auth_type,
        'oauth_expires_at', c.oauth_expires_at, 'last_test_status', c.last_test_status,
        'last_test_at', c.last_test_at) ORDER BY c.key)
      FROM public.intfw_connections c), '[]'::jsonb),
    'oauth_refresh_visible', refresh_cols,
    'circuits', circuits,
    'channels', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'channel', ch.channel, 'enabled', ch.enabled,
        'queued', (SELECT count(*) FROM public.outbound_deliveries d WHERE d.channel = ch.channel AND d.status = 'queued'),
        'dead', (SELECT count(*) FROM public.outbound_deliveries d WHERE d.channel = ch.channel AND d.status = 'dead'),
        'blocked', (SELECT count(*) FROM public.outbound_deliveries d WHERE d.channel = ch.channel AND d.status = 'blocked'))
        ORDER BY ch.channel)
      FROM public.outbound_channels ch), '[]'::jsonb),
    'dlq', jsonb_build_object(
      'outbound_dead', (SELECT count(*) FROM public.outbound_deliveries WHERE status = 'dead'),
      'outbound_blocked', (SELECT count(*) FROM public.outbound_deliveries WHERE status = 'blocked')),
    'recent_health', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'connector_key', h.connector_key, 'state', h.state, 'detail', h.detail,
        'recorded_at', h.recorded_at) ORDER BY h.recorded_at DESC)
      FROM (SELECT * FROM public.connector_health_events ORDER BY recorded_at DESC LIMIT 50) h), '[]'::jsonb));
END $$;

-- One health snapshot row + audit; alerts once per title per hour when
-- degraded/down and the settings switch is on. Signed job or admin.
CREATE OR REPLACE FUNCTION public.connector_health_record(
  p_key text, p_state text, p_detail jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.self_healing_cfg(); prev text;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'connector_self_healing'
     AND NOT (public.app_actor_is_admin('admin.integrations', 'edit')
              OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'permission denied: health record runs only as the signed job or an admin'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_state NOT IN ('ok','degraded','down','disabled','unknown') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/state', 'code', 'invalid', 'message', 'A health state.'))));
  END IF;
  SELECT state INTO prev FROM public.connector_health_events
   WHERE connector_key = p_key ORDER BY recorded_at DESC LIMIT 1;
  INSERT INTO public.connector_health_events (connector_key, state, detail)
  VALUES (left(p_key, 200), p_state, coalesce(p_detail, '{}'::jsonb));
  IF prev IS DISTINCT FROM p_state THEN
    PERFORM public.ext_audit('connector_health_changed', 'connector', p_key,
      jsonb_build_object('state', prev), jsonb_build_object('state', p_state, 'detail', p_detail),
      'connector self-healing health');
    IF p_state IN ('degraded','down') AND coalesce((cfg ->> 'health_alert')::boolean, true) THEN
      PERFORM public.outbound_suppression_alert('Connector health ' || p_state || ': ' || p_key,
        'Self-healing recorded ' || p_state || ' for ' || p_key ||
        '. Open Settings > Integrations for circuits, dead letters and OAuth state.');
    END IF;
  END IF;
  RETURN jsonb_build_object('key', p_key, 'state', p_state, 'previous', prev);
END $$;

-- Bounded manual DLQ replay (admin, reason, audited): dead outbound
-- deliveries back to the queue, never more than the configured cap.
CREATE OR REPLACE FUNCTION public.admin_dlq_replay(p_limit integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int := 0; cap int := least(greatest(coalesce(p_limit, 50), 1), 500); d record;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'edit')
          OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  FOR d IN SELECT id FROM public.outbound_deliveries
            WHERE status = 'dead' ORDER BY created_at LIMIT cap FOR UPDATE SKIP LOCKED LOOP
    UPDATE public.outbound_deliveries
       SET status = 'queued', attempts = 0, next_attempt_at = now(), last_error = NULL
     WHERE id = d.id;
    n := n + 1;
  END LOOP;
  PERFORM public.ext_audit('outbound_dlq_replayed', 'outbound_delivery', NULL,
    NULL, jsonb_build_object('replayed', n, 'limit', cap), btrim(p_reason));
  RETURN jsonb_build_object('replayed', n);
END $$;

-- Expired suppressions release themselves (signed job); audited in bulk.
CREATE OR REPLACE FUNCTION public.outbound_suppression_expire() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'connector_self_healing' THEN
    RAISE EXCEPTION 'permission denied: suppression expiry runs only as the signed self-healing job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.outbound_suppressions SET active = false, released_at = now()
   WHERE active AND expires_at IS NOT NULL AND expires_at <= now();
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    PERFORM public.ext_audit('outbound_suppressions_expired', 'outbound_suppression', NULL,
      NULL, jsonb_build_object('expired', n), 'suppression expiry sweep');
  END IF;
  RETURN n;
END $$;

-- Automatic circuit-probe test record (AUTO-01): same write as
-- intfw_test_record (9991) but proof is the signed self-healing job.
-- cur is a plain record, not intfw_connections%ROWTYPE: that table is
-- created by 9991, after 12702 in lexicographic order, and plpgsql
-- resolves a %ROWTYPE declaration at CREATE FUNCTION time.
CREATE OR REPLACE FUNCTION public.intfw_test_record_auto(p_key text, p_status text, p_detail text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur record;
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('connector_self_healing', 'ext_verify') THEN
    RAISE EXCEPTION 'permission denied: automatic test record runs only as a signed self-healing job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_status NOT IN ('ok','auth_failed','expired','unreachable','provider_error','not_configured') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE public.intfw_connections SET last_test_status = p_status, last_test_at = now(),
    last_test_detail = left(p_detail, 500)
  WHERE key = p_key RETURNING * INTO cur;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('intfw_connection_tested', 'intfw_connection', cur.key, NULL,
    jsonb_build_object('test_status', p_status, 'automatic', true), 'connector self-healing probe');
  RETURN jsonb_build_object('key', cur.key, 'last_test_status', cur.last_test_status);
END $$;

-- The self-healing tick is a registered job (Logs > Job runs switch);
-- seeded ON because every channel/connection it heals is itself
-- admin-activated, and integrations.self_healing.enabled is the lock.
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('connector_self_healing', 'Connector self-healing (OAuth refresh, DLQ, health, suppression expiry)',
   'الشفاء الذاتي للموصلات (تجديد OAuth، الرسائل الميتة، الصحة، انتهاء الحظر)', 'hourly', true)
ON CONFLICT (code) DO NOTHING;

-- Registry declarations (9639) for the two settings keys.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('outbound.suppression', 'integrations', 'object', '{"version":1,"enabled":true,"channels":{},"kinds":{"hard_bounce":true,"complaint":true,"dropped":true,"invalid_recipient":true,"blocked":true,"unsubscribed":true,"gone":true,"soft_bounce":true,"manual":true},"soft_threshold":3,"soft_window_days":30,"expiry_days":0,"notify_admins":true,"exempt_mandatory":true,"feedback_enabled":false,"feedback_rate_per_minute":120}'::jsonb, 'admin_save_suppression_settings', '/settings/integrations/outbound', 'Unified bounce/suppression policy for every outbound channel (12702). Changed only through admin_save_suppression_settings.', 'outbound suppression (12702): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled"]}'::jsonb, '{"control":"json","section":"integrations/outbound","label_en":"Bounce and suppression","label_ar":"الارتداد والحظر","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/alerts/outbound","en":"Outbound settings screen","ar":"شاشة إعدادات الإرسال الصادر"}]'::jsonb),
  ('integrations.self_healing', 'integrations', 'object', '{"version":1,"enabled":true,"oauth_auto_refresh":true,"oauth_lead_minutes":30,"oauth_max_per_tick":20,"adaptive_backoff":true,"backoff_base_seconds":30,"backoff_max_seconds":3600,"backoff_max_attempts":8,"circuit_probe":true,"dlq_auto_replay":true,"dlq_max_per_tick":50,"health_alert":true,"health_degraded_threshold":10,"tick_minutes":5}'::jsonb, 'admin_save_suppression_settings', '/settings/integrations/outbound', 'Connector self-healing settings (12702): OAuth auto-refresh, adaptive backoff, DLQ replay, health alerts. Changed only through admin_save_suppression_settings.', 'connector self-healing (12702): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled"]}'::jsonb, '{"control":"json","section":"integrations/outbound","label_en":"Connector self-healing","label_ar":"الشفاء الذاتي للموصلات","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/alerts/outbound","en":"Outbound settings screen","ar":"شاشة إعدادات الإرسال الصادر"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;

-- ------------------------------------------------------------- grants/owner
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'outbound_suppression_cfg()', 'self_healing_cfg()',
    'outbound_identity(text,text)', 'outbound_identity_hash(text,text)',
    'outbound_is_suppressed(text,text)', 'outbound_suppression_alert(text,text)',
    'outbound_record_feedback(text,text,text,text,text,text,text,text,text)',
    'outbound_suppression_guard()', 'mail_suppression_guard()',
    'outbound_kind_to_mail_reason(text)', 'mail_suppression_sync_trg()',
    'outbound_suppression_sync_trg()', 'suppression_sync_reconcile_internal()',
    'suppression_sync_reconcile()',
    'outbound_suppression_overview()',
    'admin_save_suppression_settings(text,jsonb,text,integer)',
    'admin_release_suppression(uuid,text)',
    'outbound_defer_adaptive(uuid,integer,text)', 'outbound_mark_suppressed(uuid)',
    'self_healing_oauth_due(integer,integer)', 'connector_health_overview()',
    'connector_health_record(text,text,jsonb)', 'admin_dlq_replay(integer,text)',
    'outbound_suppression_expire()', 'outbound_feedback_secret_enc()',
    'intfw_test_record_auto(text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'outbound_is_suppressed(text,text)',
      'outbound_record_feedback(text,text,text,text,text,text,text,text,text)',
      'outbound_suppression_overview()',
      'admin_save_suppression_settings(text,jsonb,text,integer)',
      'admin_release_suppression(uuid,text)', 'suppression_sync_reconcile()',
      'outbound_defer_adaptive(uuid,integer,text)', 'outbound_mark_suppressed(uuid)',
      'self_healing_oauth_due(integer,integer)', 'connector_health_overview()',
      'connector_health_record(text,text,jsonb)', 'admin_dlq_replay(integer,text)',
      'outbound_suppression_expire()', 'outbound_feedback_secret_enc()',
      'intfw_test_record_auto(text,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'outbound_is_suppressed(text,text)',
      'outbound_record_feedback(text,text,text,text,text,text,text,text,text)',
      'outbound_suppression_overview()',
      'admin_save_suppression_settings(text,jsonb,text,integer)',
      'admin_release_suppression(uuid,text)', 'suppression_sync_reconcile()',
      'outbound_defer_adaptive(uuid,integer,text)', 'outbound_mark_suppressed(uuid)',
      'self_healing_oauth_due(integer,integer)', 'connector_health_overview()',
      'connector_health_record(text,text,jsonb)', 'admin_dlq_replay(integer,text)',
      'outbound_suppression_expire()', 'outbound_feedback_secret_enc()',
      'intfw_test_record_auto(text,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END LOOP;
  END IF;
  -- Guarded-table writers run as sham_definer (ext_guarded admits only it).
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.outbound_suppressions, '
         || 'public.outbound_feedback_events, public.connector_health_events TO sham_definer';
    FOREACH f IN ARRAY ARRAY[
      'outbound_record_feedback(text,text,text,text,text,text,text,text,text)',
      'admin_release_suppression(uuid,text)', 'connector_health_record(text,text,jsonb)',
      'outbound_suppression_expire()', 'intfw_test_record_auto(text,text,text)',
      'mail_suppression_sync_trg()', 'outbound_suppression_sync_trg()',
      'suppression_sync_reconcile_internal()', 'suppression_sync_reconcile()'] LOOP
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    END LOOP;
  END IF;
END $$;

-- Data reset: suppressions are organisation records (KEEP, with the
-- outbound destinations); feedback/health are journals (LOG).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''mail_suppressions''' IN def) = 0
     AND position('''region_aliases''' IN def) > 0 THEN
    def := replace(def, '''region_aliases''',
      '''region_aliases'', ''mail_suppressions''');
  END IF;
  -- 151 recreates data_reset_plan after 12702 in lexicographic order
  -- and 612 adds the outbound_destinations anchor after it too, so a
  -- missing anchor here is expected on a fresh database, not an error:
  -- guard 999945 patches the final plan. Patch only what is anchored.
  IF position('''outbound_suppressions''' IN def) = 0
     AND position('''outbound_destinations'', ' IN def) > 0 THEN
    def := replace(def, '''outbound_destinations'', ',
      '''outbound_destinations'', ''outbound_suppressions'', ');
  END IF;
  IF position('''outbound_feedback_events''' IN def) = 0
     AND position('''mail_outbox'', ' IN def) > 0 THEN
    def := replace(def, '''mail_outbox'', ',
      '''mail_outbox'', ''outbound_feedback_events'', ''connector_health_events'', ');
  END IF;
  EXECUTE def;
END $$;
