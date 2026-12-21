-- 8110_mail_record_context (contract 0.15.4285): links and relations gap 27. The mail queue kept its context in the free jsonb `source`
-- (always {"via":"api"} from the API) and to_user_id / created_by had no REFERENCES, so there was no list of mails by record or task.
-- Mirror: apps/api/prisma/migrations/8110_mail_record_context/migration.sql (kept identical).
--
-- Numbering: 8110 (after 8108_outbound_catalog_complete). The outbound_on_register_record() body below is the post-8108 function (0860 + the 1601 risk
-- lines + the 8108 record_rejected line) plus the register_key / record_id context in the email enqueue, so applying 8108 then 8110 keeps every kind. mail_on_notification() likewise carries the
-- 0530 policy-matrix gate and the 0583 per-user quiet/mandatory gate (patched into the 4285-era body), so 8110 does not drop either.
--
-- Additive. Three typed columns carry the context the callers already have: register_key + record_id (the register_records.id row, the same id
-- every notification link and /registers/{key}/records/{id} uses) and task_id (task_instances.id, mirroring notifications.task_id). register_key
-- and record_id are a pair: both set or both null. The one writer, mail_enqueue_internal, promotes the three keys of the same names from the
-- caller's `source` jsonb at insert (a value that is not a uuid is dropped, never an error); the free `source` stays as the audit detail.
-- The notification trigger passes the notification's task_id, the record-event webhook its register_key and record_id, the notification webhook
-- its task_id. A caller without context stores NULL, exactly as before. Gap 17 reuses the same three names for the notification record line.
--
-- REFERENCES: to_user_id and created_by gain a FOREIGN KEY to users(id) ON DELETE SET NULL, added NOT VALID and VALIDATEd only when the
-- existing rows hold no orphan (0182 pattern; a kept log never blocks or edits existing data; fk_orphan_report() lists them). task_id and
-- record_id deliberately get NO constraint: mail_outbox is a KEEP log of the data reset while task_instances is deleted and register_records
-- partly deleted, and the mail_outbox guard refuses any write that is not a definer function, so a cascade would abort the reset. The id is
-- copied from the row itself at write time, and notifications.task_id is unconstrained the same way.
--
-- Read: mail_outbox_read gains the three columns and three filters (signature unchanged), so the admin outbox and the health surface can list
-- mails by record or task. No grant, role, permission or audit change (CREATE OR REPLACE keeps the owners and grants of 0054, 0612, 0860;
-- mail_outbox_read is re-granted after its drop).

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Columns, the pair rule, the indexes
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE mail_outbox ADD COLUMN register_key text;
ALTER TABLE mail_outbox ADD COLUMN record_id uuid;
ALTER TABLE mail_outbox ADD COLUMN task_id uuid;
ALTER TABLE mail_outbox ADD CONSTRAINT mail_outbox_record_pair CHECK ((register_key IS NULL) = (record_id IS NULL));

CREATE INDEX mail_outbox_record_created ON mail_outbox (register_key, record_id, created_at DESC) WHERE record_id IS NOT NULL;
CREATE INDEX mail_outbox_task_created ON mail_outbox (task_id, created_at DESC) WHERE task_id IS NOT NULL;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. REFERENCES on the two people columns (0182: NOT VALID, VALIDATE only with no orphans, _idfk names for fk_orphan_report())
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE d record; n bigint;
BEGIN
  FOR d IN SELECT * FROM (VALUES ('to_user_id'), ('created_by')) AS v(col)
  LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
                          WHERE k.contype = 'f' AND k.conrelid = 'public.mail_outbox'::regclass AND k.confrelid = 'public.users'::regclass
                            AND a.attname = d.col AND cardinality(k.conkey) = 1);
    EXECUTE format('SELECT count(*) FROM public.mail_outbox ch WHERE ch.%I IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users p WHERE p.id = ch.%I)', d.col, d.col) INTO n;
    EXECUTE format('ALTER TABLE public.mail_outbox ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.users (id) ON DELETE SET NULL NOT VALID', 'mail_outbox_' || d.col || '_idfk', d.col);
    IF n = 0 THEN
      EXECUTE format('ALTER TABLE public.mail_outbox VALIDATE CONSTRAINT %I', 'mail_outbox_' || d.col || '_idfk');
    ELSE
      RAISE NOTICE 'fk mail_outbox.%: % orphan row(s), constraint left NOT VALID (new rows are checked); see fk_orphan_report()', d.col, n;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The one door promotes the three source keys to the columns (patched in place, the 0361 pattern: the stored text keeps the
--    hourly cap of 0054 and the policy check of 0364 whatever order migrations ran in; a value that is not a uuid is dropped, and a
--    register_key without a record_id is dropped with it, so the pair rule can never refuse a mail)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_enqueue_internal(text,text,uuid,text,text,text,boolean,jsonb)'::regprocedure);
  IF position('rid uuid;' IN def) = 0 THEN
    IF position('subj text; pol text;' IN def) = 0 THEN RAISE EXCEPTION 'mail_enqueue_internal: the declarations anchor was not found'; END IF;
    IF position('  INSERT INTO public.mail_outbox (kind, to_address, to_user_id, subject, body_text, sensitive, status, dedup_key, source, created_by)' IN def) = 0 THEN
      RAISE EXCEPTION 'mail_enqueue_internal: the insert anchor was not found';
    END IF;
    IF position('p_source, public.app_actor())' IN def) = 0 THEN RAISE EXCEPTION 'mail_enqueue_internal: the values anchor was not found'; END IF;
    def := replace(def, 'subj text; pol text;', 'subj text; pol text; rk text; rid uuid; tid uuid;');
    def := replace(def, '  INSERT INTO public.mail_outbox (kind, to_address, to_user_id, subject, body_text, sensitive, status, dedup_key, source, created_by)',
      E'  rk := NULLIF(p_source ->> ''register_key'', '''');
'
      || E'  IF (p_source ->> ''record_id'') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' THEN rid := (p_source ->> ''record_id'')::uuid; END IF;
'
      || E'  IF (p_source ->> ''task_id'') ~* ''^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'' THEN tid := (p_source ->> ''task_id'')::uuid; END IF;
'
      || E'  IF rk IS NULL OR rid IS NULL THEN rk := NULL; rid := NULL; END IF;
'
      || '  INSERT INTO public.mail_outbox (kind, to_address, to_user_id, subject, body_text, sensitive, status, dedup_key, source, created_by, register_key, record_id, task_id)');
    def := replace(def, 'p_source, public.app_actor())', 'p_source, public.app_actor(), rk, rid, tid)');
    EXECUTE def;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The callers pass their context (whole redefinitions of the single-definition triggers; CREATE OR REPLACE keeps owner and grants)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION mail_on_notification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE e text; kinds jsonb;
BEGIN
  -- security alerts are mailed by their own rule; the notice about a failed mail is never mailed
  IF NEW.channel <> 'in_app' OR NEW.kind = 'security_alert' OR NEW.link = '/admin/mail' THEN RETURN NULL; END IF;
  kinds := public.log_setting('mail.notification_kinds', '[]'::jsonb);
  IF public.notif_user_mail_blocked(NEW.user_id, NEW.kind, NEW.title, NEW.link) THEN RETURN NULL; END IF; IF coalesce(public.notif_policy_email(NEW.kind), jsonb_typeof(kinds) = 'array' AND kinds ? NEW.kind) IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT u.email INTO e FROM public.users u WHERE u.id = NEW.user_id AND u.status = 'active' AND u.deleted_at IS NULL;
  IF e IS NULL OR NOT public.mail_address_ok(e) THEN RETURN NULL; END IF;
  BEGIN
    PERFORM public.mail_enqueue_internal('notification.' || NEW.kind, e, NEW.user_id, '[PMIS] ' || regexp_replace(left(NEW.title, 180), '[\r\n]+', ' ', 'g'),
      NEW.title || E'\n\n' || coalesce(NEW.body || E'\n\n', '') || CASE WHEN NEW.link IS NOT NULL THEN 'Open: {{app_url}}' || NEW.link || E'\n\n' ELSE '' END
        || 'Sham PMIS. You receive this because the notification type is sent by email.',
      'notification:' || NEW.id::text, false, jsonb_build_object('notification_id', NEW.id, 'task_id', NEW.task_id));
  EXCEPTION WHEN others THEN
    PERFORM public.log_system_write('warn', 'mail', 'notification mail not queued', jsonb_build_object('notification_id', NEW.id, 'kind', NEW.kind, 'error', left(SQLERRM, 200)), NEW.user_id, NULL);
  END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS z_mail_on_notification ON notifications;
CREATE TRIGGER z_mail_on_notification AFTER INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION mail_on_notification();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Q168: severities, trusted networks, the break-glass rule; Q167: alerts by mail
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE security_alerts DROP CONSTRAINT IF EXISTS security_alerts_severity_check;
ALTER TABLE security_alerts ADD CONSTRAINT security_alerts_severity_check CHECK (severity IN ('info', 'low', 'medium', 'high', 'critical'));
-- (the rule list is not re-carried here: main's security_alerts_rule_check is newer — backup_missing, backup_late, job_failed of 0239/0420 — and this migration adds no rule.)

CREATE OR REPLACE FUNCTION log_severity_rank(p text) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p WHEN 'info' THEN 0 WHEN 'low' THEN 1 WHEN 'medium' THEN 2 WHEN 'high' THEN 3 WHEN 'critical' THEN 4 END
$$;

CREATE OR REPLACE FUNCTION outbound_on_register_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ev text[] := '{}'; k text; d record; pl jsonb; did uuid;
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.supersedes_id IS NULL THEN ev := ev || 'record_created'; END IF;
  ELSE
    IF OLD.state IS DISTINCT FROM NEW.state THEN ev := ev || 'record_status_changed'; END IF; IF NEW.state = 'rejected' AND OLD.state IS DISTINCT FROM NEW.state THEN ev := ev || 'record_rejected'; END IF;
    IF OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL THEN ev := ev || 'record_approved'; END IF;
    IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL THEN ev := ev || 'record_deleted'; END IF;
  END IF;
  IF NEW.register_key = 'risks' THEN IF TG_OP = 'INSERT' THEN ev := ev || (CASE WHEN NEW.supersedes_id IS NULL THEN 'risk_raised' ELSE 'risk_changed' END); ELSIF OLD.state IS DISTINCT FROM NEW.state THEN ev := ev || 'risk_changed'; END IF; END IF;
  IF cardinality(ev) = 0 THEN RETURN NEW; END IF;
  BEGIN
    FOREACH k IN ARRAY ev LOOP
      pl := jsonb_build_object('event', k, 'register_key', NEW.register_key, 'record_id', NEW.id, 'entity_id', NEW.entity_id, 'at', clock_timestamp(),
                               'link', '/registers/' || NEW.register_key || '/records/' || NEW.id::text);
      FOR d IN SELECT * FROM public.outbound_destinations
                WHERE active AND archived_at IS NULL AND k = ANY (events) AND (cardinality(registers) = 0 OR NEW.register_key = ANY (registers)) LOOP
        did := NULL;
        INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload) VALUES (d.id, k, gen_random_uuid(), pl) RETURNING id INTO did;
        IF d.kind = 'email' THEN
          PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, left(NEW.register_key || ': ' || k, 200), NEW.register_key || ': ' || k || E'\n' || (pl ->> 'link'),
            'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did, 'register_key', NEW.register_key, 'record_id', NEW.id));
          UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
        END IF;
      END LOOP;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION outbound_on_notification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d record; pl jsonb; did uuid;
BEGIN
  IF NOT public.outbound_enabled_now() THEN RETURN NEW; END IF;
  IF NEW.kind <> ALL (public.outbound_event_kinds()) THEN RETURN NEW; END IF;
  pl := jsonb_build_object('event', NEW.kind, 'title', left(NEW.title, 300), 'notification_id', NEW.id, 'task_id', NEW.task_id, 'link', NEW.link, 'at', NEW.created_at);
  FOR d IN SELECT * FROM public.outbound_destinations WHERE active AND archived_at IS NULL AND NEW.kind = ANY (events) LOOP
    INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload) VALUES (d.id, NEW.kind, NEW.id, pl)
    ON CONFLICT (destination_id, notification_id) DO NOTHING RETURNING id INTO did;
    IF did IS NOT NULL AND d.kind = 'email' THEN
      BEGIN
        PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, left(NEW.title, 200), NEW.title || coalesce(E'\n' || NEW.link, ''),
          'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did, 'task_id', NEW.task_id));
        UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
      EXCEPTION WHEN OTHERS THEN
        UPDATE public.outbound_deliveries SET status = 'dead', attempts = 1, last_error = left(SQLERRM, 300) WHERE id = did;
      END;
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The admin read lists by record or task (same signature, three more columns and three filters; re-granted as in 0054)
-- ---------------------------------------------------------------------------------------------------------------------
DROP FUNCTION public.mail_outbox_read(jsonb, integer);
CREATE FUNCTION mail_outbox_read(p jsonb, p_limit integer)
  RETURNS TABLE (id uuid, created_at timestamptz, kind text, to_address text, to_user_id uuid, subject text, sensitive boolean, status text, attempts integer,
                 next_attempt_at timestamptz, last_error text, sent_at timestamptz, register_key text, record_id uuid, task_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
#variable_conflict use_column
BEGIN
  IF NOT public.mail_can_read() THEN RAISE EXCEPTION 'mail outbox: System Admin or view on admin.system_log required' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY
  SELECT m.id, m.created_at, m.kind, m.to_address, m.to_user_id, CASE WHEN m.sensitive THEN '(hidden)' ELSE m.subject END, m.sensitive, m.status, m.attempts,
         m.next_attempt_at, m.last_error, m.sent_at, m.register_key, m.record_id, m.task_id
  FROM public.mail_outbox m
  WHERE (p ->> 'status' IS NULL OR m.status = p ->> 'status' OR (p ->> 'status' = 'retrying' AND m.status = 'queued' AND m.attempts > 0))
    AND (p ->> 'kind' IS NULL OR m.kind = p ->> 'kind')
    AND (p ->> 'register_key' IS NULL OR m.register_key = p ->> 'register_key')
    AND (p ->> 'record_id' IS NULL OR m.record_id = (p ->> 'record_id')::uuid)
    AND (p ->> 'task_id' IS NULL OR m.task_id = (p ->> 'task_id')::uuid)
    AND (p ->> 'cursor_at' IS NULL OR (m.created_at, m.id) < ((p ->> 'cursor_at')::timestamptz, (p ->> 'cursor_id')::uuid))
  ORDER BY m.created_at DESC, m.id DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 201);
END $$;
ALTER FUNCTION mail_outbox_read(jsonb, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION mail_outbox_read(jsonb, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mail_outbox_read(jsonb, integer) TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION mail_outbox_read(jsonb, integer) TO pmis_app;
  END IF;
END $$;
