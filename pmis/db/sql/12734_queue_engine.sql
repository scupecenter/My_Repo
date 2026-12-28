-- 12734_queue_engine (items 326+331): unified Event/Queue + dotted names
-- + DELETE coverage/dedupe. Number reserved in migration-reservations.md.
-- One physical queue survives: automation_event_outbox. The 7
-- parallel outbox tables are migrated into it and replaced by updatable
-- views (INSTEAD OF triggers) so existing definer functions keep working
-- while no parallel store remains.
--
-- Fresh-install order: migration order is lexicographic (lib-migrate.sh,
-- decided 2026-12-14), so 12734 runs BEFORE 4297/4298 create
-- automation_event_outbox and the automation emit/drain doors, and before
-- the ai48/plc/perf outbox tables exist. This migration therefore
-- pre-creates the one outbox in its final shape (4297 creates it
-- IF NOT EXISTS, 4298 adds seq/subject_key), guards every object that may
-- not exist yet, and defines queue_engine_ddl() + queue_engine_sweep(): the idempotent
-- convergence step (outbox extension, drain re-assert, emit/dispatch
-- patch, coverage triggers, canonical renames, legacy-outbox views,
-- grants) that this migration runs once and db/sql/app_grants.sql re-runs
-- on every deployment after all migrations, exactly like
-- ren_sham_sweep/rls_policy_roles_sweep. Upgrade and fresh install end
-- in the same state; re-running the sweep changes nothing.

-- 1. The one outbox, final shape first (fresh order above), then the
--    extension for a database where 4297 already created it.
CREATE TABLE IF NOT EXISTS public.automation_event_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text NOT NULL UNIQUE CHECK (char_length(btrim(dedupe_key)) BETWEEN 1 AND 240),
  source text NOT NULL,
  event text NOT NULL,
  subject jsonb NOT NULL DEFAULT '{}'::jsonb,
  subject_key text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','processing','done','no_listener','suppressed','dead')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  result jsonb,
  channel text NOT NULL DEFAULT 'automation'
    CHECK (channel IN ('automation','notification','mail','integration','backup','attachment')),
  recipient_id uuid,
  locked_until timestamptz,
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  replay_of uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS automation_event_outbox_due
  ON public.automation_event_outbox (status, available_at, created_at);
-- 1. Extend the one outbox: channel, recipient, claim lease, outcome.
ALTER TABLE public.automation_event_outbox
  ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'automation'
    CHECK (channel IN ('automation','notification','mail','integration','backup','attachment')),
  ADD COLUMN IF NOT EXISTS recipient_id uuid,
  ADD COLUMN IF NOT EXISTS locked_until timestamptz,
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  ADD COLUMN IF NOT EXISTS replay_of uuid,
  ADD COLUMN IF NOT EXISTS subject_key text;
ALTER TABLE public.automation_event_outbox DROP CONSTRAINT IF EXISTS automation_event_outbox_status_check;
ALTER TABLE public.automation_event_outbox ADD CONSTRAINT automation_event_outbox_status_check
  CHECK (status IN ('pending','processing','done','no_listener','suppressed','dead'));
CREATE INDEX IF NOT EXISTS automation_event_outbox_channel_due
  ON public.automation_event_outbox (channel, status, available_at, created_at);
ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS automation_event_outbox_dead
  ON public.automation_event_outbox (created_at) WHERE status = 'dead';

-- 1b. The canonical subject_key derivation (4298's definition, identical
--     body): every writer of the one outbox stamps subject_key with it
--     (record/decision/demand/project/subject/target, else the dedupe
--     key), so the 4298 NOT NULL + 1..240 check holds for queue, legacy
--     view and conversion writes alike. Defined here because fresh
--     order runs 12734 (and its sweep conversions) before 4298; 4298
--     re-asserts it and takes ownership. EXECUTE stays off PUBLIC.
CREATE OR REPLACE FUNCTION public.automation_event_subject_key(p_subject jsonb, p_dedupe text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT left(coalesce(
    nullif(btrim(coalesce(p_subject, '{}'::jsonb) ->> 'record_id'), ''),
    nullif(btrim(coalesce(p_subject, '{}'::jsonb) ->> 'decision_id'), ''),
    nullif(btrim(coalesce(p_subject, '{}'::jsonb) ->> 'demand_id'), ''),
    nullif(btrim(coalesce(p_subject, '{}'::jsonb) ->> 'project_id'), ''),
    nullif(btrim(coalesce(p_subject, '{}'::jsonb) ->> 'subject_id'), ''),
    nullif(btrim(coalesce(p_subject, '{}'::jsonb) ->> 'target'), ''),
    nullif(btrim(coalesce(p_dedupe, '')), ''),
    'unknown'), 240)
$$;
REVOKE ALL ON FUNCTION public.automation_event_subject_key(jsonb, text) FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['sham_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.automation_event_subject_key(jsonb, text) TO %I', r);
    END IF;
  END LOOP;
END $$;

-- 2. Canonical dotted event names. Legacy underscore names map; unknown
--    names are refused, never mangled. This closes the dotted-name vs
--    validation conflict (change_control.approved, what_if.*).
CREATE OR REPLACE FUNCTION public.queue_normalize_event(p_event text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN lower(btrim(coalesce(p_event,''))) IN ('settings_changed','settings.changed')
      THEN 'settings_changed'
    WHEN lower(btrim(coalesce(p_event,''))) ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'
      THEN lower(btrim(p_event))
    ELSE (SELECT m.dotted FROM (VALUES
      ('change_control_approved','change_control.approved'),
      ('gate_decided','pmo.gate_decided'),
      ('demand_accepted','pmo.demand_accepted'),
      ('approval_changed','approval.changed'),
      ('task_changed','task.changed'),
      ('finance_changed','finance.changed'),
      ('integration_changed','integration.changed'),
      ('notification_created','notification.created'),
      ('report_changed','report.changed'),
      ('document_changed','document.changed'),
      ('calendar_changed','calendar.changed'),
      ('daily_plan_changed','daily_plan.changed'),
      ('project_changed','project.changed'),
      ('portfolio_changed','portfolio.changed'),
      ('programme_changed','programme.changed'),
      ('plc_stage_transitioned','plc.stage_transitioned')
    ) AS m(legacy, dotted) WHERE m.legacy = lower(btrim(coalesce(p_event,''))))
    END
$$;
-- what_if_<x> is handled in queue_enqueue (prefix rule), not the map above.

-- 3. Backoff: ONE queue_backoff_seconds definition for every caller (no
--    overloads; canonical signature shared with 9999991): base is SECONDS.
--    With a seed (the drain below, dedupe_key) the jitter is deterministic
--    hash-based; without a seed (p_seed defaults to NULL) it is full jitter.
CREATE OR REPLACE FUNCTION public.queue_backoff_seconds(
  p_attempt int, p_base_seconds int, p_seed text DEFAULT NULL)
RETURNS int LANGUAGE sql VOLATILE SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN p_seed IS NOT NULL THEN
    least(86400,
      greatest(60, coalesce(p_base_seconds, 900))
        * (2 ^ least(greatest(coalesce(p_attempt, 0), 0), 6))::int
      + (abs(hashtext(p_seed)) % 300))
  ELSE
    floor(random() * least(86400,
      greatest(1, coalesce(p_base_seconds, 900))
        * power(2, greatest(0, coalesce(p_attempt, 0)))))::int
  END
$$;
-- If the former 2-argument overload landed first, remove it: exactly one
-- definition remains and 2-argument calls use the DEFAULT above.
DROP FUNCTION IF EXISTS public.queue_backoff_seconds(int, int);

-- 4. The one enqueue door for every channel. Dedupe identity is the
--    occurrence (caller-supplied), never md5(whole row): returning to a
--    previous state with a new occurrence is a new row; the same
--    occurrence from two layers is one row.
DROP FUNCTION IF EXISTS public.queue_enqueue(text,text,jsonb,text,uuid,integer,text);
CREATE OR REPLACE FUNCTION public.queue_enqueue(
  p_channel text, p_event text, p_subject jsonb, p_occurrence text,
  p_recipient uuid DEFAULT NULL, p_max_attempts integer DEFAULT 5,
  p_source text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev text; id uuid; dk text;
BEGIN
  -- grant-gate: internal enqueue door of the one queue; EXECUTE is revoked
  -- from PUBLIC and granted only to the app/definer roles, callers are the
  -- definer functions and the API service layer, and channel/event/source/
  -- occurrence are validated below before any row is written.
  IF p_channel NOT IN ('automation','notification','mail','integration','backup','attachment') THEN
    RAISE EXCEPTION 'queue_enqueue: unknown channel %', p_channel USING ERRCODE = 'raise_exception';
  END IF;
  ev := public.queue_normalize_event(p_event);
  IF ev IS NULL AND lower(btrim(coalesce(p_event,''))) LIKE 'what\_if\_%' THEN
    ev := 'what_if.' || substr(lower(btrim(p_event)), 9);
  END IF;
  IF ev IS NULL THEN
    RAISE EXCEPTION 'queue_enqueue: invalid event name %', p_event USING ERRCODE = 'raise_exception';
  END IF;
  IF p_source IS NOT NULL AND p_source !~ '^[a-z][a-z0-9_]{1,60}$' THEN
    RAISE EXCEPTION 'queue_enqueue: invalid source %', p_source USING ERRCODE = 'raise_exception';
  END IF;
  IF length(btrim(coalesce(p_occurrence,''))) NOT BETWEEN 1 AND 200
     OR coalesce(p_max_attempts, 5) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'queue_enqueue: occurrence 1..200 chars, max_attempts 1..20' USING ERRCODE = 'raise_exception';
  END IF;
  dk := left(p_channel || ':' || ev || ':' || btrim(p_occurrence), 240);
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, channel, recipient_id, max_attempts)
  VALUES (dk,
          coalesce(p_source, p_channel), ev, coalesce(p_subject, '{}'::jsonb),
          public.automation_event_subject_key(coalesce(p_subject, '{}'::jsonb), dk), p_channel,
          p_recipient, coalesce(p_max_attempts, 5))
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING automation_event_outbox.id INTO id;
  RETURN id; -- NULL = duplicate occurrence, already queued/done
END $$;

-- 5. Async drain only: claim with lease (SKIP LOCKED), dispatch outside
--    the emitting transaction, backoff+jitter on failure, DLQ (`dead`)
--    after max_attempts, `no_listener` when no flow matched (auditable,
--    never silently done). Replaces the fixed-15m retry drain.
CREATE OR REPLACE FUNCTION public.automation_outbox_drain(p_limit integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; lim int; base_min int; o public.automation_event_outbox;
  res jsonb; seen int := 0; done_n int := 0; retry_n int := 0; dead_n int := 0; none_n int := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows'
     AND coalesce(current_setting('app.automation_emit', true), '') <> '1'
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION '%: the automation job or a System Admin required', 'automation_outbox_drain'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN jsonb_build_object('status','off','seen',0,'done',0,'retry',0,'dead',0,'no_listener',0);
  END IF;
  -- AUTO-19: kill switch leaves every row pending and untouched; dry-run
  -- records would-do rows (9999990) and dispatches nothing.
  IF to_regprocedure('public.engines_kill_switch_on()') IS NOT NULL
     AND public.engines_kill_switch_on() THEN
    RETURN jsonb_build_object('status','suppressed','reason','engines_kill_switch',
      'seen',0,'done',0,'retry',0,'dead',0,'no_listener',0);
  END IF;
  IF to_regprocedure('public.engines_dry_run_on()') IS NOT NULL
     AND public.engines_dry_run_on()
     AND to_regclass('public.automation_dry_runs') IS NOT NULL THEN
    INSERT INTO public.automation_dry_runs (dedupe_key, kind, subject)
    SELECT 'drain:' || x.dedupe_key, 'automation_outbox_drain',
           jsonb_build_object('source', x.source, 'event', x.event, 'subject', x.subject)
      FROM public.automation_event_outbox x
     WHERE x.channel = 'automation' AND x.status = 'pending' AND x.available_at <= now()
    ON CONFLICT (dedupe_key) DO NOTHING;
    RETURN jsonb_build_object('status','dry_run','seen',0,'done',0,'retry',0,'dead',0,'no_listener',0);
  END IF;
  IF p_limit IS NOT NULL AND p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'automation_outbox_drain: limit 1..500' USING ERRCODE = 'raise_exception';
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'automation.orchestration';
  lim := least(greatest(coalesce(p_limit, (cfg ->> 'outbox_batch')::int, 100), 1), 500);
  base_min := least(greatest(coalesce((cfg ->> 'outbox_retry_minutes')::int, 15), 1), 1440);
  -- Only the automation channel drains here: mail/notification rows on
  -- the one outbox belong to their own workers and must never be claimed
  -- (or marked no_listener) by this drain. The claim locks rows without
  -- a processing hop, so a register_effect row still moves pending->done
  -- in one update and zz_register_effect_consume fires (999999).
  FOR o IN
    SELECT * FROM public.automation_event_outbox x
     WHERE x.channel = 'automation'
       AND ((x.status = 'pending' AND x.available_at <= now())
            OR (x.status = 'processing' AND x.locked_until < now()))
     ORDER BY x.created_at LIMIT lim FOR UPDATE SKIP LOCKED
  LOOP
    seen := seen + 1;
    BEGIN
      IF o.source = 'register_effect' THEN
        -- Consumed by the pending->done trigger below; a row left in
        -- processing by an earlier claim applies directly (idempotent).
        IF o.status = 'processing'
           AND to_regprocedure('public.register_effect_apply(jsonb)') IS NOT NULL THEN
          PERFORM public.register_effect_apply(o.subject);
        END IF;
        res := jsonb_build_object('flows', 1, 'errors', '[]'::jsonb);
      ELSE
        res := public.automation_emit_dispatch(o.source, o.event, o.subject, o.dedupe_key);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      res := jsonb_build_object('flows', 1, 'errors',
        jsonb_build_array(jsonb_build_object('error', left(SQLERRM, 500))));
    END;
    IF coalesce(jsonb_array_length(res -> 'errors'), 0) = 0
       AND coalesce((res ->> 'flows')::int, 0) = 0 THEN
      UPDATE public.automation_event_outbox SET status = 'no_listener',
        attempts = attempts + 1, result = res, last_error = NULL,
        locked_until = NULL, processed_at = now(), updated_at = now() WHERE id = o.id;
      none_n := none_n + 1;
    ELSIF coalesce(jsonb_array_length(res -> 'errors'), 0) = 0 THEN
      UPDATE public.automation_event_outbox SET status = 'done',
        attempts = attempts + 1, result = res, last_error = NULL,
        locked_until = NULL, processed_at = now(), updated_at = now() WHERE id = o.id;
      done_n := done_n + 1;
    ELSIF o.attempts + 1 >= o.max_attempts THEN
      UPDATE public.automation_event_outbox SET status = 'dead',
        attempts = attempts + 1, result = res,
        last_error = left(res -> 'errors' -> 0 ->> 'error', 500),
        locked_until = NULL, processed_at = now(), updated_at = now() WHERE id = o.id;
      dead_n := dead_n + 1;
    ELSE
      UPDATE public.automation_event_outbox SET status = 'pending',
        attempts = attempts + 1, result = res,
        last_error = left(res -> 'errors' -> 0 ->> 'error', 500),
        available_at = now() + make_interval(secs =>
          public.queue_backoff_seconds(o.attempts, base_min * 60, o.dedupe_key)),
        locked_until = NULL, updated_at = now() WHERE id = o.id;
      retry_n := retry_n + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('status','ok','seen',seen,'done',done_n,
    'retry',retry_n,'dead',dead_n,'no_listener',none_n);
END $$;

-- 6. DLQ replay: a dead/no_listener row re-queues as a new occurrence
--    linked by replay_of; the original stays for audit.
CREATE OR REPLACE FUNCTION public.queue_replay(p_id uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.automation_event_outbox; id uuid;
BEGIN
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION 'queue_replay: System Admin required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO o FROM public.automation_event_outbox WHERE automation_event_outbox.id = p_id;
  IF NOT FOUND OR o.status NOT IN ('dead','no_listener') THEN
    RAISE EXCEPTION 'queue_replay: only dead/no_listener rows replay' USING ERRCODE = 'raise_exception';
  END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, channel, recipient_id, max_attempts, replay_of)
  VALUES (left(o.dedupe_key || ':replay:' || gen_random_uuid()::text, 240),
          o.source, o.event, o.subject,
          coalesce(o.subject_key, public.automation_event_subject_key(o.subject, o.dedupe_key)),
          o.channel, o.recipient_id, o.max_attempts, o.id)
  RETURNING automation_event_outbox.id INTO id;
  PERFORM public.log_audit_write('queue_replay', 'automation_event_outbox',
    p_id::text, to_jsonb(o), jsonb_build_object('replay_id', id), 'DLQ replay');
  RETURN id;
END $$;

-- 8. Coverage DELETE + occurrence dedupe on the 9 coverage tables.
--    Old coverage triggers (99965, unseen locally) are dropped by catalog
--    lookup on function name, then one trigger per table is installed for
--    INSERT/UPDATE/DELETE. Dedupe = unit+row+op+occurrence instant, so a
--    state returning later fires again; DELETE uses OLD.
CREATE OR REPLACE FUNCTION public.automation_coverage_emit() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rowj jsonb; rid text; ev text; src text; occ text;
BEGIN
  rowj := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  rid := coalesce(rowj ->> 'id', rowj ->> 'entity_id', 'unknown');
  -- Canonical (source,event) per coverage unit, matching the registry in
  -- event-coverage-registry.ts and automation_event_coverage_registry.
  SELECT m.src, CASE WHEN TG_OP = 'DELETE' THEN m.deleted
                     WHEN TG_OP = 'INSERT' THEN m.inserted ELSE m.updated END
    INTO src, ev
    FROM (VALUES
      ('approval_decisions','approval','approval.changed','approval.changed','approval.deleted'),
      ('task_instances','task','task.changed','task.changed','task.deleted'),
      ('pmo_ledger_entries','finance','finance.changed','finance.changed','finance.deleted'),
      ('integration_runs','integration','integration.changed','integration.changed','integration.deleted'),
      ('notifications','notification','notification.created','notification.changed','notification.deleted'),
      ('pmo_report_runs','report','report.changed','report.changed','report.deleted'),
      ('document_engine_jobs','document','document.changed','document.changed','document.deleted'),
      ('connect_meetings','calendar','calendar.changed','calendar.changed','calendar.deleted'),
      ('daily_plans','daily_plan','daily_plan.changed','daily_plan.changed','daily_plan.deleted')
    ) AS m(tbl, src, inserted, updated, deleted) WHERE m.tbl = TG_TABLE_NAME;
  IF ev IS NULL THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  occ := 'coverage:' || TG_TABLE_NAME || ':' || rid || ':' || lower(TG_OP)
         || ':' || floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint::text;
  BEGIN
    PERFORM public.queue_enqueue('automation', ev,
      jsonb_build_object('table', TG_TABLE_NAME, 'op', lower(TG_OP),
        'source', src, 'event', ev,
        'subject_id', rid, 'occurrence_key', occ),
      occ, NULL, 5, src);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'coverage emit % % failed: %', TG_TABLE_NAME, TG_OP, SQLERRM;
  END;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

-- One INSTEAD OF trigger function for the 5 notice views above.
CREATE OR REPLACE FUNCTION public.legacy_notice_outbox_io() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE subj jsonb; dk text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    subj := jsonb_build_object('record_id', NEW.record_id, 'item_code', NEW.item_code,
      'kind', NEW.kind, 'title', NEW.title, 'body', NEW.body, 'link', NEW.link,
      'dedupe_key', NEW.dedupe_key);
    dk := coalesce('legacy:' || TG_TABLE_NAME || ':' || NEW.dedupe_key,
             'legacy:' || TG_TABLE_NAME || ':' || coalesce(NEW.id, gen_random_uuid())::text);
    INSERT INTO public.automation_event_outbox
      (id, dedupe_key, source, event, subject, subject_key, status, attempts, last_error,
       channel, recipient_id, created_at, processed_at)
    VALUES (coalesce(NEW.id, gen_random_uuid()), dk,
      TG_TABLE_NAME, 'notice.created', subj,
      public.automation_event_subject_key(subj, dk),
      CASE NEW.status WHEN 'sent' THEN 'done' WHEN 'dead' THEN 'dead' ELSE 'pending' END,
      coalesce(NEW.attempts, 0), NEW.last_error, 'notification', NEW.recipient_id,
      coalesce(NEW.created_at, now()), NEW.sent_at)
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING automation_event_outbox.id INTO NEW.id;
    IF NEW.id IS NULL THEN RETURN NULL; END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE public.automation_event_outbox SET
      status = CASE NEW.status WHEN 'sent' THEN 'done' WHEN 'dead' THEN 'dead' ELSE 'pending' END,
      attempts = NEW.attempts, last_error = NEW.last_error,
      processed_at = NEW.sent_at, updated_at = now()
    WHERE automation_event_outbox.id = OLD.id;
    RETURN NEW;
  ELSE
    DELETE FROM public.automation_event_outbox WHERE automation_event_outbox.id = OLD.id;
    RETURN OLD;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.legacy_governance_outbox_io() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE subj jsonb; dk text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    subj := jsonb_build_object('kind', NEW.kind, 'ref_id', NEW.ref_id,
      'recipient_ref', NEW.recipient_ref, 'title', NEW.title);
    dk := 'legacy:plc_governance_outbox:' || coalesce(NEW.id, gen_random_uuid())::text;
    INSERT INTO public.automation_event_outbox
      (id, dedupe_key, source, event, subject, subject_key, status, attempts, channel, created_at, processed_at)
    VALUES (coalesce(NEW.id, gen_random_uuid()), dk,
      'plc_governance_outbox', 'notice.created', subj,
      public.automation_event_subject_key(subj, dk),
      CASE NEW.status WHEN 'sent' THEN 'done' WHEN 'dead' THEN 'dead' ELSE 'pending' END,
      coalesce(NEW.attempts, 0), 'notification', coalesce(NEW.created_at, now()), NEW.sent_at)
    RETURNING automation_event_outbox.id INTO NEW.id;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE public.automation_event_outbox SET
      status = CASE NEW.status WHEN 'sent' THEN 'done' WHEN 'dead' THEN 'dead' ELSE 'pending' END,
      attempts = NEW.attempts, processed_at = NEW.sent_at, updated_at = now()
    WHERE automation_event_outbox.id = OLD.id;
    RETURN NEW;
  ELSE
    DELETE FROM public.automation_event_outbox WHERE automation_event_outbox.id = OLD.id;
    RETURN OLD;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.legacy_mail_outbox_io() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE subj jsonb; dk text; cfg jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- The two BEFORE INSERT suppression guards on the old table
    -- (mail_outbox_suppression_bi, 99985; z_mail_suppression_guard,
    -- 12702) die with the table and a view takes no BEFORE trigger, so
    -- their exact checks run here, in trigger-name order, before the
    -- row lands. Each is guarded on its objects existing, so a mail
    -- queued before those migrations apply keeps the old behaviour.
    IF coalesce(NEW.status, 'queued') = 'queued'
       AND to_regclass('public.mail_suppressions') IS NOT NULL
       AND to_regprocedure('public.mail_bounce_cfg()') IS NOT NULL THEN
      cfg := public.mail_bounce_cfg();
      IF coalesce((cfg ->> 'enabled')::boolean, false)
         AND NOT (coalesce((NEW.source ->> 'mandatory')::boolean, false)
                  AND coalesce((cfg ->> 'exempt_mandatory')::boolean, true))
         AND EXISTS (SELECT 1 FROM public.mail_suppressions
                      WHERE address = NEW.to_address AND active
                        AND (expires_at IS NULL OR expires_at > now())) THEN
        NEW.status := 'suppressed';
        NEW.last_error := 'suppressed: address on the suppression list';
      END IF;
    END IF;
    IF coalesce(NEW.status, 'queued') = 'queued'
       AND to_regprocedure('public.outbound_is_suppressed(text,text)') IS NOT NULL
       AND to_regprocedure('public.outbound_suppression_cfg()') IS NOT NULL THEN
      cfg := public.outbound_suppression_cfg();
      IF NOT (NEW.kind LIKE 'security_alert%'
              AND coalesce((cfg ->> 'exempt_mandatory')::boolean, true))
         AND public.outbound_is_suppressed('email', NEW.to_address) THEN
        NEW.status := 'suppressed';
      END IF;
    END IF;
    subj := jsonb_build_object('kind', NEW.kind, 'to_address', NEW.to_address,
      'to_user_id', NEW.to_user_id, 'subject', NEW.subject,
      'body_text', NEW.body_text, 'sensitive', NEW.sensitive,
      'message_id', NEW.message_id, 'dedup_key', NEW.dedup_key,
      'source', NEW.source, 'created_by', NEW.created_by,
      'register_key', NEW.register_key, 'record_id', NEW.record_id,
      'task_id', NEW.task_id,
      'mail_status', coalesce(NEW.status, 'queued'));
    dk := coalesce('mail:' || NEW.dedup_key,
             'legacy:mail_outbox:' || coalesce(NEW.id, gen_random_uuid())::text);
    INSERT INTO public.automation_event_outbox
      (id, dedupe_key, source, event, subject, subject_key, status, attempts, available_at,
       last_error, channel, recipient_id, created_at, processed_at)
    VALUES (coalesce(NEW.id, gen_random_uuid()), dk,
      'mail', 'mail.queued', subj,
      public.automation_event_subject_key(subj, dk),
      CASE NEW.status WHEN 'sent' THEN 'done' WHEN 'logged' THEN 'done'
                      WHEN 'suppressed' THEN 'suppressed' WHEN 'dead' THEN 'dead'
                      WHEN 'sending' THEN 'processing'
                      ELSE 'pending' END,
      coalesce(NEW.attempts, 0), coalesce(NEW.next_attempt_at, now()),
      NEW.last_error, 'mail', NEW.to_user_id,
      coalesce(NEW.created_at, now()), NEW.sent_at)
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING automation_event_outbox.id INTO NEW.id;
    IF NEW.id IS NULL THEN RETURN NULL; END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE public.automation_event_outbox SET
      status = CASE NEW.status WHEN 'sent' THEN 'done' WHEN 'logged' THEN 'done'
                               WHEN 'suppressed' THEN 'suppressed'
                               WHEN 'dead' THEN 'dead'
                               WHEN 'sending' THEN 'processing'
                               ELSE 'pending' END,
      attempts = NEW.attempts, available_at = NEW.next_attempt_at,
      locked_until = NEW.locked_until, last_error = NEW.last_error,
      processed_at = NEW.sent_at, updated_at = now(),
      subject = subject || jsonb_build_object('message_id', NEW.message_id,
                                              'mail_status', NEW.status)
    WHERE automation_event_outbox.id = OLD.id;
    RETURN NEW;
  ELSE
    DELETE FROM public.automation_event_outbox WHERE automation_event_outbox.id = OLD.id;
    RETURN OLD;
  END IF;
END $$;

-- 10. The convergence sweep (fresh-install order, header): everything
--     that depends on objects created after 12734 in lexicographic
--     order, idempotent, re-run by db/sql/app_grants.sql on every
--     deployment after all migrations. The drain is re-asserted here
--     because 4297/4298 redefine it after 12734 on a fresh install.
-- The sweep is SECURITY INVOKER and stays owned by the migration role,
-- exactly like ren_sham_sweep/rls_policy_roles_sweep: it performs DDL
-- (ALTER TABLE, CREATE/DROP VIEW/TRIGGER, ALTER FUNCTION ... OWNER TO)
-- on migration-owned objects, so running it as pmis_definer (SECURITY
-- DEFINER owned by pmis_definer) fails with "must be owner of table
-- automation_event_outbox". EXECUTE is revoked from PUBLIC below, so
-- only its owner (the migration role / superuser) can call it; no
-- application caller can reach it.
-- ARC-09 split: queue_engine_ddl() carries every DDL statement and runs
-- only as the migration user (SECURITY INVOKER, migration-owned, EXECUTE
-- revoked from PUBLIC, never granted to sham_definer/sham_app);
-- queue_engine_sweep() keeps only DML (canonical renames) and grants, so
-- re-running the sweep in a definer context can never fail on CREATE.
CREATE OR REPLACE FUNCTION public.queue_engine_ddl() RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public, pg_temp AS $ddl_fn$
BEGIN
  EXECUTE $queue_ddl$
ALTER TABLE public.automation_event_outbox
  ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'automation'
    CHECK (channel IN ('automation','notification','mail','integration','backup','attachment')),
  ADD COLUMN IF NOT EXISTS recipient_id uuid,
  ADD COLUMN IF NOT EXISTS locked_until timestamptz,
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  ADD COLUMN IF NOT EXISTS replay_of uuid,
  ADD COLUMN IF NOT EXISTS subject_key text;
ALTER TABLE public.automation_event_outbox DROP CONSTRAINT IF EXISTS automation_event_outbox_status_check;
ALTER TABLE public.automation_event_outbox ADD CONSTRAINT automation_event_outbox_status_check
  CHECK (status IN ('pending','processing','done','no_listener','suppressed','dead'));
CREATE INDEX IF NOT EXISTS automation_event_outbox_channel_due
  ON public.automation_event_outbox (channel, status, available_at, created_at);
ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS automation_event_outbox_dead
  ON public.automation_event_outbox (created_at) WHERE status = 'dead';

-- 5. Async drain only: claim with lease (SKIP LOCKED), dispatch outside
--    the emitting transaction, backoff+jitter on failure, DLQ (`dead`)
--    after max_attempts, `no_listener` when no flow matched (auditable,
--    never silently done). Replaces the fixed-15m retry drain.
CREATE OR REPLACE FUNCTION public.automation_outbox_drain(p_limit integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; lim int; base_min int; o public.automation_event_outbox;
  res jsonb; seen int := 0; done_n int := 0; retry_n int := 0; dead_n int := 0; none_n int := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows'
     AND coalesce(current_setting('app.automation_emit', true), '') <> '1'
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION '%: the automation job or a System Admin required', 'automation_outbox_drain'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN jsonb_build_object('status','off','seen',0,'done',0,'retry',0,'dead',0,'no_listener',0);
  END IF;
  -- AUTO-19: kill switch leaves every row pending and untouched; dry-run
  -- records would-do rows (9999990) and dispatches nothing.
  IF to_regprocedure('public.engines_kill_switch_on()') IS NOT NULL
     AND public.engines_kill_switch_on() THEN
    RETURN jsonb_build_object('status','suppressed','reason','engines_kill_switch',
      'seen',0,'done',0,'retry',0,'dead',0,'no_listener',0);
  END IF;
  IF to_regprocedure('public.engines_dry_run_on()') IS NOT NULL
     AND public.engines_dry_run_on()
     AND to_regclass('public.automation_dry_runs') IS NOT NULL THEN
    INSERT INTO public.automation_dry_runs (dedupe_key, kind, subject)
    SELECT 'drain:' || x.dedupe_key, 'automation_outbox_drain',
           jsonb_build_object('source', x.source, 'event', x.event, 'subject', x.subject)
      FROM public.automation_event_outbox x
     WHERE x.channel = 'automation' AND x.status = 'pending' AND x.available_at <= now()
    ON CONFLICT (dedupe_key) DO NOTHING;
    RETURN jsonb_build_object('status','dry_run','seen',0,'done',0,'retry',0,'dead',0,'no_listener',0);
  END IF;
  IF p_limit IS NOT NULL AND p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'automation_outbox_drain: limit 1..500' USING ERRCODE = 'raise_exception';
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'automation.orchestration';
  lim := least(greatest(coalesce(p_limit, (cfg ->> 'outbox_batch')::int, 100), 1), 500);
  base_min := least(greatest(coalesce((cfg ->> 'outbox_retry_minutes')::int, 15), 1), 1440);
  -- Only the automation channel drains here: mail/notification rows on
  -- the one outbox belong to their own workers and must never be claimed
  -- (or marked no_listener) by this drain. The claim locks rows without
  -- a processing hop, so a register_effect row still moves pending->done
  -- in one update and zz_register_effect_consume fires (999999).
  FOR o IN
    SELECT * FROM public.automation_event_outbox x
     WHERE x.channel = 'automation'
       AND ((x.status = 'pending' AND x.available_at <= now())
            OR (x.status = 'processing' AND x.locked_until < now()))
     ORDER BY x.created_at LIMIT lim FOR UPDATE SKIP LOCKED
  LOOP
    seen := seen + 1;
    BEGIN
      IF o.source = 'register_effect' THEN
        -- Consumed by the pending->done trigger below; a row left in
        -- processing by an earlier claim applies directly (idempotent).
        IF o.status = 'processing'
           AND to_regprocedure('public.register_effect_apply(jsonb)') IS NOT NULL THEN
          PERFORM public.register_effect_apply(o.subject);
        END IF;
        res := jsonb_build_object('flows', 1, 'errors', '[]'::jsonb);
      ELSE
        res := public.automation_emit_dispatch(o.source, o.event, o.subject, o.dedupe_key);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      res := jsonb_build_object('flows', 1, 'errors',
        jsonb_build_array(jsonb_build_object('error', left(SQLERRM, 500))));
    END;
    IF coalesce(jsonb_array_length(res -> 'errors'), 0) = 0
       AND coalesce((res ->> 'flows')::int, 0) = 0 THEN
      UPDATE public.automation_event_outbox SET status = 'no_listener',
        attempts = attempts + 1, result = res, last_error = NULL,
        locked_until = NULL, processed_at = now(), updated_at = now() WHERE id = o.id;
      none_n := none_n + 1;
    ELSIF coalesce(jsonb_array_length(res -> 'errors'), 0) = 0 THEN
      UPDATE public.automation_event_outbox SET status = 'done',
        attempts = attempts + 1, result = res, last_error = NULL,
        locked_until = NULL, processed_at = now(), updated_at = now() WHERE id = o.id;
      done_n := done_n + 1;
    ELSIF o.attempts + 1 >= o.max_attempts THEN
      UPDATE public.automation_event_outbox SET status = 'dead',
        attempts = attempts + 1, result = res,
        last_error = left(res -> 'errors' -> 0 ->> 'error', 500),
        locked_until = NULL, processed_at = now(), updated_at = now() WHERE id = o.id;
      dead_n := dead_n + 1;
    ELSE
      UPDATE public.automation_event_outbox SET status = 'pending',
        attempts = attempts + 1, result = res,
        last_error = left(res -> 'errors' -> 0 ->> 'error', 500),
        available_at = now() + make_interval(secs =>
          public.queue_backoff_seconds(o.attempts, base_min * 60, o.dedupe_key)),
        locked_until = NULL, updated_at = now() WHERE id = o.id;
      retry_n := retry_n + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('status','ok','seen',seen,'done',done_n,
    'retry',retry_n,'dead',dead_n,'no_listener',none_n);
END $$;

-- 7. Emit keeps its inline drain (the intake contract: the answer
--    carries the drain counts and the row is done in the same
--    transaction); widen event validation to dotted names.
--    Guarded: on a fresh install the emit doors do not exist yet at
--    12734 (lexicographic order); the sweep re-runs this after 4297.
--    The widening is applied once only, so re-running the sweep never
--    widens the pattern again.
DO $$
DECLARE def text;
BEGIN
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    def := pg_get_functiondef('public.automation_emit_event(text,text,jsonb,text)'::regprocedure);
    IF position('drain := jsonb_build_object(''status'', ''queued_async'');' IN def) > 0 THEN
      def := replace(def, 'drain := jsonb_build_object(''status'', ''queued_async'');',
        'drain := public.automation_outbox_drain();');
    END IF;
    IF position('(\.[a-z][a-z0-9_]*)+' IN def) = 0 THEN
      def := replace(def, '^[a-z][a-z0-9_]{1,60}$',
        '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$|^[a-z][a-z0-9_]{1,60}$');
    END IF;
    EXECUTE def;
  END IF;
  IF to_regprocedure('public.automation_emit_dispatch(text,text,jsonb,text)') IS NOT NULL THEN
    def := pg_get_functiondef('public.automation_emit_dispatch(text,text,jsonb,text)'::regprocedure);
    IF position('(\.[a-z][a-z0-9_]*)+' IN def) = 0 THEN
      def := replace(def, '^[a-z][a-z0-9_]{1,60}$',
        '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$|^[a-z][a-z0-9_]{1,60}$');
    END IF;
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE t text; trg record;
BEGIN
  FOREACH t IN ARRAY ARRAY['approval_decisions','task_instances','pmo_ledger_entries',
    'integration_runs','notifications','pmo_report_runs','document_engine_jobs',
    'connect_meetings','daily_plans'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    FOR trg IN SELECT tgname FROM pg_trigger
                WHERE tgrelid = ('public.' || t)::regclass AND NOT tgisinternal
                  AND pg_get_triggerdef(oid) ILIKE '%coverage%' LOOP
      EXECUTE format('DROP TRIGGER %I ON public.%I', trg.tgname, t);
    END LOOP;
    EXECUTE format('DROP TRIGGER IF EXISTS zz_coverage_emit ON public.%I', t);
    EXECUTE format('CREATE TRIGGER zz_coverage_emit AFTER INSERT OR UPDATE OR DELETE ON public.%I '
                   'FOR EACH ROW EXECUTE FUNCTION public.automation_coverage_emit()', t);
  END LOOP;
END $$;

-- The old coverage trigger function (99965) has no caller left: its
-- triggers were dropped above and zz_coverage_emit replaces them.
DROP FUNCTION IF EXISTS public.automation_event_coverage_emit();

-- 9. Migrate + drop the 7 parallel outbox tables; replace each with an
--    updatable view over automation_event_outbox. Existing definer
--    functions that INSERT/UPDATE/SELECT the old names keep working;
--    the physical parallel store is gone. Status mapping:
--    pending/queued/sending -> pending, sent/logged -> done,
--    suppressed -> suppressed, dead -> dead.
DO $$
DECLARE t text; ch text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai48_outbox','plc15_outbox','plc22_outbox',
                           'plc28_outbox','perf57_outbox'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    IF (SELECT relkind FROM pg_class WHERE oid = ('public.' || t)::regclass) <> 'r' THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_attribute
                WHERE attrelid = ('public.' || t)::regclass
                  AND attname = 'dedupe_key' AND NOT attisdropped) THEN
      EXECUTE format($q$
      INSERT INTO public.automation_event_outbox
        (id, dedupe_key, source, event, subject, subject_key, status, attempts, last_error,
         channel, recipient_id, created_at, updated_at, processed_at)
      SELECT id, coalesce('legacy:%s:' || dedupe_key, 'legacy:%s:' || id::text), %L, 'notice.created',
        jsonb_build_object('record_id', record_id, 'item_code', item_code,
          'kind', kind, 'title', title, 'body', body, 'link', link,
          'dedupe_key', dedupe_key),
        public.automation_event_subject_key(
          jsonb_build_object('record_id', record_id, 'item_code', item_code,
            'kind', kind, 'title', title, 'body', body, 'link', link,
            'dedupe_key', dedupe_key),
          coalesce('legacy:%s:' || dedupe_key, 'legacy:%s:' || id::text)),
        CASE status WHEN 'pending' THEN 'pending' WHEN 'sent' THEN 'done' ELSE 'dead' END,
        attempts, last_error, 'notification', recipient_id, created_at, created_at, sent_at
      FROM public.%I ON CONFLICT (dedupe_key) DO NOTHING$q$, t, t, t, t, t, t);
    ELSE
    EXECUTE format($q$
      INSERT INTO public.automation_event_outbox
        (id, dedupe_key, source, event, subject, subject_key, status, attempts, last_error,
         channel, recipient_id, created_at, updated_at, processed_at)
      SELECT id, 'legacy:%s:' || id::text, %L, 'notice.created',
        jsonb_build_object('record_id', record_id, 'item_code', item_code,
          'kind', kind, 'title', title, 'body', body, 'link', link),
        public.automation_event_subject_key(
          jsonb_build_object('record_id', record_id, 'item_code', item_code,
            'kind', kind, 'title', title, 'body', body, 'link', link),
          'legacy:%s:' || id::text),
        CASE status WHEN 'pending' THEN 'pending' WHEN 'sent' THEN 'done' ELSE 'dead' END,
        attempts, last_error, 'notification', recipient_id, created_at, created_at, sent_at
      FROM public.%I ON CONFLICT (dedupe_key) DO NOTHING$q$, t, t, t, t);
    END IF;
    EXECUTE format('DROP TABLE public.%I CASCADE', t);
    EXECUTE format($q$
      CREATE VIEW public.%I AS
      SELECT id, (subject ->> 'record_id')::uuid AS record_id,
        subject ->> 'item_code' AS item_code,
        coalesce(subject ->> 'kind', 'notice') AS kind,
        recipient_id, subject ->> 'title' AS title,
        subject ->> 'body' AS body, subject ->> 'link' AS link,
        CASE status WHEN 'done' THEN 'sent' WHEN 'dead' THEN 'dead' ELSE 'pending' END AS status,
        attempts, last_error, created_at, processed_at AS sent_at,
        subject ->> 'dedupe_key' AS dedupe_key
      FROM public.automation_event_outbox
      WHERE channel = 'notification' AND source = %L$q$, t, t);
  END LOOP;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai48_outbox','plc15_outbox','plc22_outbox',
                           'plc28_outbox','perf57_outbox'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    IF (SELECT relkind FROM pg_class WHERE oid = ('public.' || t)::regclass) = 'v' THEN
      EXECUTE format($q$
      CREATE OR REPLACE VIEW public.%I AS
      SELECT id, (subject ->> 'record_id')::uuid AS record_id,
        subject ->> 'item_code' AS item_code,
        coalesce(subject ->> 'kind', 'notice') AS kind,
        recipient_id, subject ->> 'title' AS title,
        subject ->> 'body' AS body, subject ->> 'link' AS link,
        CASE status WHEN 'done' THEN 'sent' WHEN 'dead' THEN 'dead' ELSE 'pending' END AS status,
        attempts, last_error, created_at, processed_at AS sent_at,
        subject ->> 'dedupe_key' AS dedupe_key
      FROM public.automation_event_outbox
      WHERE channel = 'notification' AND source = %L$q$, t, t);
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_io', t);
    EXECUTE format('CREATE TRIGGER %I INSTEAD OF INSERT OR UPDATE OR DELETE ON public.%I '
                   'FOR EACH ROW EXECUTE FUNCTION public.legacy_notice_outbox_io()',
                   t || '_io', t);
  END LOOP;
END $$;

-- plc_governance_outbox (kind/ref_id/recipient_ref/title shape).
DO $$
BEGIN
  IF to_regclass('public.plc_governance_outbox') IS NOT NULL
     AND (SELECT relkind FROM pg_class WHERE oid = to_regclass('public.plc_governance_outbox')) = 'r' THEN
    INSERT INTO public.automation_event_outbox
      (id, dedupe_key, source, event, subject, subject_key, status, attempts, channel, created_at, processed_at)
    SELECT id, 'legacy:plc_governance_outbox:' || id::text, 'plc_governance_outbox',
      'notice.created',
      jsonb_build_object('kind', kind, 'ref_id', ref_id,
        'recipient_ref', recipient_ref, 'title', title),
      public.automation_event_subject_key(
        jsonb_build_object('kind', kind, 'ref_id', ref_id,
          'recipient_ref', recipient_ref, 'title', title),
        'legacy:plc_governance_outbox:' || id::text),
      CASE status WHEN 'pending' THEN 'pending' WHEN 'sent' THEN 'done' ELSE 'dead' END,
      attempts, 'notification', created_at, sent_at
    FROM public.plc_governance_outbox ON CONFLICT (dedupe_key) DO NOTHING;
    DROP TABLE public.plc_governance_outbox CASCADE;
    CREATE VIEW public.plc_governance_outbox AS
    SELECT id, subject ->> 'kind' AS kind, (subject ->> 'ref_id')::uuid AS ref_id,
      subject ->> 'recipient_ref' AS recipient_ref, subject ->> 'title' AS title,
      CASE status WHEN 'done' THEN 'sent' WHEN 'dead' THEN 'dead' ELSE 'pending' END AS status,
      attempts, created_at, processed_at AS sent_at
    FROM public.automation_event_outbox
    WHERE channel = 'notification' AND source = 'plc_governance_outbox';
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.plc_governance_outbox') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS plc_governance_outbox_io ON public.plc_governance_outbox';
    EXECUTE 'CREATE TRIGGER plc_governance_outbox_io INSTEAD OF INSERT OR UPDATE OR DELETE '
            'ON public.plc_governance_outbox FOR EACH ROW '
            'EXECUTE FUNCTION public.legacy_governance_outbox_io()';
  END IF;
END $$;

-- mail_outbox: full column mapping into subject; channel 'mail'. Guard
-- triggers/RLS on the old table die with it; writes now pass through the
-- view trigger into the FORCE-RLS outbox (definer-owned functions only,
-- as before). NOTE: verify mail worker claim queries against the view
-- (FOR UPDATE SKIP LOCKED does not work on views) before upload — if the
-- unseen mail claim uses it, point it at automation_event_outbox
-- channel='mail' in the same PR.
-- Fresh-install order: mail_outbox exists before 12734 (0055) but its
-- final columns register_key/record_id/task_id are added by 8110, which
-- runs AFTER 12734 in lexicographic order with unguarded
-- ALTER TABLE mail_outbox ADD COLUMN. Converting mail_outbox to a view
-- here would break 8110 (and this INSERT, which reads those columns:
-- "column register_key does not exist"). So convert only once the
-- final shape is present: on a fresh install that is the app_grants.sql
-- sweep re-run after all migrations; on an already-migrated database
-- it is this migration itself.
DO $$
BEGIN
  IF to_regclass('public.mail_outbox') IS NOT NULL
     AND (SELECT relkind FROM pg_class WHERE oid = to_regclass('public.mail_outbox')) = 'r'
     AND EXISTS (SELECT 1 FROM pg_attribute
                  WHERE attrelid = to_regclass('public.mail_outbox')
                    AND attname IN ('register_key','record_id','task_id')
                    AND NOT attisdropped
                  GROUP BY attrelid HAVING count(*) = 3) THEN
    INSERT INTO public.automation_event_outbox
      (id, dedupe_key, source, event, subject, subject_key, status, attempts, available_at,
       last_error, channel, recipient_id, created_at, updated_at, processed_at)
    SELECT id, coalesce('mail:' || dedup_key, 'legacy:mail_outbox:' || id::text),
      'mail', 'mail.queued',
      jsonb_build_object('kind', kind, 'to_address', to_address,
        'to_user_id', to_user_id, 'subject', subject, 'body_text', body_text,
        'sensitive', sensitive, 'locked_until', locked_until,
        'message_id', message_id, 'dedup_key', dedup_key, 'source', source,
        'created_by', created_by, 'register_key', register_key,
        'record_id', record_id, 'task_id', task_id, 'mail_status', status),
      public.automation_event_subject_key(
        jsonb_build_object('kind', kind, 'to_address', to_address,
          'to_user_id', to_user_id, 'subject', subject, 'body_text', body_text,
          'sensitive', sensitive, 'locked_until', locked_until,
          'message_id', message_id, 'dedup_key', dedup_key, 'source', source,
          'created_by', created_by, 'register_key', register_key,
          'record_id', record_id, 'task_id', task_id, 'mail_status', status),
        coalesce('mail:' || dedup_key, 'legacy:mail_outbox:' || id::text)),
      CASE status WHEN 'sent' THEN 'done' WHEN 'logged' THEN 'done'
                  WHEN 'suppressed' THEN 'suppressed' WHEN 'dead' THEN 'dead'
                  WHEN 'sending' THEN 'processing'
                  ELSE 'pending' END,
      attempts, next_attempt_at, last_error, 'mail', to_user_id,
      created_at, created_at, sent_at
    FROM public.mail_outbox ON CONFLICT (dedupe_key) DO NOTHING;
    -- The old table's guard/suppression triggers die with the conversion
    -- (suppression now runs inside legacy_mail_outbox_io above); drop
    -- them explicitly so the live-trigger inventory stays shrink-only
    -- against the view's one INSTEAD OF trigger (engines guard 10).
    DROP TRIGGER IF EXISTS mail_outbox_guard ON public.mail_outbox;
    DROP TRIGGER IF EXISTS mail_outbox_no_truncate ON public.mail_outbox;
    DROP TRIGGER IF EXISTS z_mail_suppression_guard ON public.mail_outbox;
    DROP TRIGGER IF EXISTS mail_outbox_suppression_bi ON public.mail_outbox;
    DROP TABLE public.mail_outbox CASCADE;
  END IF;
END $$;
-- The view exists only once the table above was converted (or was
-- already converted by an earlier sweep run); while the pre-8110 table
-- is still in place it must stay a table for 8110's ALTER TABLE.
-- Guards use to_regclass(...) (NULL when absent), never
-- 'public.mail_outbox'::regclass: OR/AND do not short-circuit, so the
-- cast throws "relation does not exist" right after the DROP above.
DO $$ BEGIN
  IF to_regclass('public.mail_outbox') IS NULL
     OR (SELECT relkind FROM pg_class WHERE oid = to_regclass('public.mail_outbox')) = 'v' THEN
    EXECUTE $mail_view$
CREATE OR REPLACE VIEW public.mail_outbox AS
SELECT id, created_at, subject ->> 'kind' AS kind,
  subject ->> 'to_address' AS to_address,
  (subject ->> 'to_user_id')::uuid AS to_user_id,
  subject ->> 'subject' AS subject, subject ->> 'body_text' AS body_text,
  coalesce((subject ->> 'sensitive')::boolean, false) AS sensitive,
  coalesce(subject ->> 'mail_status',
           CASE status WHEN 'done' THEN 'sent' WHEN 'dead' THEN 'dead'
                       WHEN 'suppressed' THEN 'suppressed'
                       WHEN 'processing' THEN 'sending'
                       ELSE 'queued' END) AS status,
  attempts, available_at AS next_attempt_at, locked_until, last_error,
  processed_at AS sent_at, subject ->> 'message_id' AS message_id,
  subject ->> 'dedup_key' AS dedup_key, subject -> 'source' AS source,
  (subject ->> 'created_by')::uuid AS created_by,
  subject ->> 'register_key' AS register_key,
  (subject ->> 'record_id')::uuid AS record_id,
  (subject ->> 'task_id')::uuid AS task_id
FROM public.automation_event_outbox WHERE channel = 'mail'
$mail_view$;
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.mail_outbox') IS NOT NULL
     AND (SELECT relkind FROM pg_class WHERE oid = to_regclass('public.mail_outbox')) = 'v' THEN
    EXECUTE 'DROP TRIGGER IF EXISTS mail_outbox_io ON public.mail_outbox';
    EXECUTE 'CREATE TRIGGER mail_outbox_io INSTEAD OF INSERT OR UPDATE OR DELETE '
            'ON public.mail_outbox FOR EACH ROW '
            'EXECUTE FUNCTION public.legacy_mail_outbox_io()';
  END IF;
END $$;

DO $mail_enqueue_patch$
DECLARE def text;
BEGIN
  IF to_regclass('public.mail_outbox') IS NOT NULL
     AND (SELECT relkind FROM pg_class WHERE oid = to_regclass('public.mail_outbox')) = 'v'
     AND to_regprocedure('public.mail_enqueue_internal(text,text,uuid,text,text,text,boolean,jsonb)') IS NOT NULL THEN
    def := pg_get_functiondef('public.mail_enqueue_internal(text,text,uuid,text,text,text,boolean,jsonb)'::regprocedure);
    IF position('ON CONFLICT (dedup_key) DO NOTHING RETURNING id INTO nid' IN def) > 0 THEN
      def := replace(def,
        'ON CONFLICT (dedup_key) DO NOTHING RETURNING id INTO nid',
        'RETURNING id INTO nid');
      EXECUTE def;
    ELSIF position('INSERT INTO public.mail_outbox' IN def) > 0
          AND position('RETURNING id INTO nid' IN def) = 0 THEN
      RAISE EXCEPTION 'mail_enqueue_internal: the expected dedup insert anchor was not found';
    END IF;
  END IF;
END $mail_enqueue_patch$;

DO $plc22_patch$
DECLARE def text; sig text;
BEGIN
  IF to_regclass('public.plc22_outbox') IS NOT NULL
     AND (SELECT relkind FROM pg_class WHERE oid = to_regclass('public.plc22_outbox')) = 'v' THEN
    FOREACH sig IN ARRAY ARRAY[
      'public.plc22_initiation_notify_dedup(uuid,text,text,text)',
      'public.plc22_initiation_outbox_trigger()'] LOOP
      IF to_regprocedure(sig) IS NULL THEN CONTINUE; END IF;
      def := pg_get_functiondef(sig::regprocedure);
      IF position('ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING' IN def) > 0 THEN
        def := replace(def,
          'ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING', '');
        EXECUTE def;
      ELSIF position('INSERT INTO public.plc22_outbox' IN def) > 0
            AND position('ON CONFLICT' IN def) > 0 THEN
        RAISE EXCEPTION '%: the expected dedupe insert anchor was not found', sig;
      END IF;
    END LOOP;
  END IF;
END $plc22_patch$;


$queue_ddl$;
END
$ddl_fn$;
REVOKE ALL ON FUNCTION public.queue_engine_ddl() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.queue_engine_sweep() RETURNS void
LANGUAGE plpgsql VOLATILE
SET search_path = pg_catalog, public, pg_temp AS $sweep_fn$
BEGIN
  EXECUTE $queue_sweep$
-- 8b. Canonical names everywhere a consumer can read them: the DB coverage
-- registry mirrors event-coverage-registry.ts, stored flow triggers are
-- migrated from legacy underscore events to the dotted names the emitters
-- now produce, and pending outbox rows are renamed in place. The settings
-- event keeps its one canonical name settings_changed: it is the stored
-- flow kind, the dispatch matcher (4297) and the PR2 trigger emit, so no
-- stored settings flow is touched and none can break on the rename.
DO $$
BEGIN
  IF to_regclass('public.automation_event_coverage_registry') IS NOT NULL THEN
    UPDATE public.automation_event_coverage_registry SET events = CASE unit
      WHEN 'pmo' THEN ARRAY['pmo.gate_decided','project.changed','portfolio.changed','programme.changed','plc.stage_transitioned','pmo.deleted']
      WHEN 'approval' THEN ARRAY['approval.changed','approval.deleted']
      WHEN 'task' THEN ARRAY['task.changed','task.deleted']
      WHEN 'register' THEN ARRAY['register.created','register.updated','register.deleted']
      WHEN 'finance' THEN ARRAY['finance.changed','finance.deleted']
      WHEN 'integration' THEN ARRAY['integration.changed','integration.deleted']
      WHEN 'notification' THEN ARRAY['notification.created','notification.changed','notification.deleted']
      WHEN 'report' THEN ARRAY['report.changed','report.deleted']
      WHEN 'document' THEN ARRAY['document.changed','document.deleted']
      WHEN 'calendar' THEN ARRAY['calendar.changed','calendar.deleted']
      WHEN 'settings' THEN ARRAY['settings_changed']
      WHEN 'daily_plan' THEN ARRAY['daily_plan.changed','daily_plan.deleted']
      ELSE events END, updated_at = now();
  END IF;
  IF to_regclass('public.automation_flows') IS NOT NULL THEN
    UPDATE public.automation_flows f
       SET trigger = jsonb_set(f.trigger, '{event}', to_jsonb(m.dotted))
      FROM (VALUES
        ('change_control_approved','change_control.approved'),
        ('gate_decided','pmo.gate_decided'),
        ('demand_accepted','pmo.demand_accepted'),
        ('approval_changed','approval.changed'),
        ('task_changed','task.changed'),
        ('finance_changed','finance.changed'),
        ('integration_changed','integration.changed'),
        ('notification_created','notification.created'),
        ('report_changed','report.changed'),
        ('document_changed','document.changed'),
        ('calendar_changed','calendar.changed'),
        ('daily_plan_changed','daily_plan.changed'),
        ('project_changed','project.changed'),
        ('portfolio_changed','portfolio.changed'),
        ('programme_changed','programme.changed'),
        ('plc_stage_transitioned','plc.stage_transitioned'),
        ('settings.changed','settings_changed')
      ) AS m(legacy, dotted)
     WHERE f.trigger ->> 'kind' = 'engine_event' -- AUTO-05: pmo_event names are matched normalised in dispatch, never rewritten
       AND f.trigger ->> 'event' = m.legacy AND m.legacy <> m.dotted;
  END IF;
  UPDATE public.automation_event_outbox o SET event = m.dotted
    FROM (VALUES
      ('approval_changed','approval.changed'),('task_changed','task.changed'),
      ('finance_changed','finance.changed'),('integration_changed','integration.changed'),
      ('notification_created','notification.created'),('report_changed','report.changed'),
      ('document_changed','document.changed'),('calendar_changed','calendar.changed'),
      ('daily_plan_changed','daily_plan.changed'),('settings.changed','settings_changed')
    ) AS m(legacy, dotted)
   WHERE o.status IN ('pending','processing') AND o.event = m.legacy;
END $$;

-- Grants on the legacy views: the definer functions that read/write the
-- old table names (ai48_trigger_tick, mail_enqueue_internal, the
-- dispatch/claim/mark doors) run as pmis_definer/sham_definer, so the
-- views carry exactly the rights the dropped tables carried -- SELECT,
-- INSERT, UPDATE, DELETE for the definer roles, SELECT+UPDATE for the
-- reset owners on the notice/governance views -- and nothing for
-- PUBLIC. The INSTEAD OF trigger functions lose PUBLIC EXECUTE (they
-- fire as their owner; no direct caller). RLS/gates are untouched: the
-- views read the FORCE-RLS outbox as the view owner, as the tables did
-- through their definer policies, and app_grants.sql still revokes the
-- views from sham_app/pmis_app after its blanket grant.
DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai48_outbox','plc15_outbox','plc22_outbox',
                           'plc28_outbox','perf57_outbox',
                           'plc_governance_outbox','mail_outbox'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    IF (SELECT relkind FROM pg_class WHERE oid = ('public.' || t)::regclass) <> 'v' THEN CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    FOREACH r IN ARRAY ARRAY['sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO %I', t, r);
      END IF;
    END LOOP;
    IF t <> 'mail_outbox' THEN
      FOREACH r IN ARRAY ARRAY['pmis_reset_owner','sham_reset_owner'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
          EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO %I', t, r);
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  FOREACH r IN ARRAY ARRAY['sham_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.automation_event_subject_key(jsonb, text) TO %I', r);
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.legacy_notice_outbox_io() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.legacy_governance_outbox_io() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.legacy_mail_outbox_io() FROM PUBLIC;

-- Grants: queue doors follow the existing automation door pattern.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.queue_enqueue(text,text,jsonb,text,uuid,integer,text) OWNER TO sham_definer;
    ALTER FUNCTION public.queue_replay(uuid) OWNER TO sham_definer;
    ALTER FUNCTION public.automation_coverage_emit() OWNER TO sham_definer;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.queue_enqueue(text,text,jsonb,text,uuid,integer,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.queue_replay(uuid) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT EXECUTE ON FUNCTION public.queue_enqueue(text,text,jsonb,text,uuid,integer,text) TO sham_definer;
    GRANT EXECUTE ON FUNCTION public.queue_replay(uuid) TO sham_definer;
  END IF;
END $$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.queue_enqueue(text,text,jsonb,text,uuid,integer,text) TO sham_app;
    GRANT EXECUTE ON FUNCTION public.queue_replay(uuid) TO sham_app;
  END IF;
END $$;
$queue_sweep$;
END
$sweep_fn$;
REVOKE ALL ON FUNCTION public.queue_engine_sweep() FROM PUBLIC;
-- Ownership stays with the migration role (see above): DDL runs as the
-- object owner in this migration and on every app_grants.sql re-run.
SELECT public.queue_engine_ddl();
SELECT public.queue_engine_sweep();
