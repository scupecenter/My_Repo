-- Migration 10202 (record lock links, item #1507, must-haves م-2, م-10, P4-6): the lock and unlock of a record notifies its people
-- and anchors the event to the record's activity, on top of the record-lock store of L4-1. Additive.
-- Mirror: db/sql/10202_record_lock_links.sql (kept identical).
--   1. record_lock_notify(p_kind, p_id, p_locked, p_reason): the one place that turns a lock or unlock into an in-app notice.
--      It reuses the existing followed_change kind (no new notification type) through notify() / notify_admins(), so the policy,
--      channel, dedupe and quiet-time layers of the notify pipeline govern it, and a personal opt-out is respected there.
--      Recipients (D5): the record's followers and assignee — a site's followers; a task's site followers (a task has no single
--      holder: the holder is derived per workflow level); a snag's found_by / fixed_by / approved_by; a document's site followers
--      through its slot; a company's nobody on main (no followers or assignee exist for a company yet); a PMO object notifies the
--      sysadmins, the resolvable audience of the portfolio board on main. The actor is never notified of their own lock.
--      The gate is locks.records.notify_followers, read leniently and defaulting ON when the setting is absent (L4-1 owns it).
--      The links follow the site's own patterns: /sites/<id>, /sites/<site>?task=<id>, /sites/<site>?tab=snags&snag=<id>,
--      /sites/<site>?tab=documents&doc=<slot>, /companies/<id>. A PMO object has no board page on main yet, so its link is empty.
--      The notice never breaks the lock: a failure inside is audited as entity_lock_notify_failed and answered -1.
--   2. ent_lock_set is patched in place (idempotent, the stored text is the base) to call record_lock_notify after the audit row.
--      The patch raises if its anchor is absent, so a deploy never silently skips the notifications.
--   3. The activity anchoring (م-2) is the audit log itself: every lock and unlock is already written there by ent_lock_set, and
--      GET /entity-locks/events reads it back through log_audit_read, so the events surface on the record's activity timeline and in
--      the central open-locks list without a second store.

CREATE OR REPLACE FUNCTION record_lock_notify(p_kind text, p_id uuid, p_locked boolean, p_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor();
  notify_on boolean := true;
  site uuid; label text; title text; body text; link text; kind_label text; n int := 0; recs uuid[];
BEGIN
  IF p_kind NOT IN ('site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk') THEN
    RETURN 0;
  END IF;
  -- The gate (D5, default ON). L4-1 owns the locks.records setting; until it lands the setting is absent and this stays ON.
  SELECT coalesce((value ->> 'notify_followers')::boolean, true) INTO notify_on FROM public.settings WHERE key = 'locks.records';
  IF notify_on IS NULL THEN notify_on := true; END IF;
  IF NOT notify_on THEN RETURN 0; END IF;

  kind_label := CASE p_kind WHEN 'site' THEN 'Site' WHEN 'company' THEN 'Company' WHEN 'task' THEN 'Task' WHEN 'snag' THEN 'Snag'
    WHEN 'document' THEN 'Document' WHEN 'project' THEN 'Project' WHEN 'baseline' THEN 'Baseline' WHEN 'gate' THEN 'Gate decision'
    WHEN 'benefit' THEN 'Benefit' WHEN 'contract' THEN 'Contract' WHEN 'risk' THEN 'Risk' END;
  title := kind_label || CASE WHEN p_locked THEN ' locked' ELSE ' unlocked' END;

  BEGIN
    IF p_kind = 'site' THEN
      SELECT s.site_code INTO label FROM public.sites s WHERE s.id = p_id;
      site := p_id; link := '/sites/' || p_id::text;
      SELECT coalesce(array_agg(w.user_id), ARRAY[]::uuid[]) INTO recs FROM public.watches w
        WHERE w.entity_type = 'site' AND w.entity_id = p_id AND (actor IS NULL OR w.user_id <> actor);
    ELSIF p_kind = 'company' THEN
      -- No followers or assignee exist for a company on main: nobody to notify, and the event is still audited by ent_lock_set.
      RETURN 0;
    ELSIF p_kind = 'task' THEN
      SELECT t.site_id, t.task_code INTO site, label FROM public.task_instances t WHERE t.id = p_id;
      IF site IS NULL THEN RETURN 0; END IF;
      link := '/sites/' || site::text || '?task=' || p_id::text;
      SELECT coalesce(array_agg(w.user_id), ARRAY[]::uuid[]) INTO recs FROM public.watches w
        WHERE w.entity_type = 'site' AND w.entity_id = site AND (actor IS NULL OR w.user_id <> actor);
    ELSIF p_kind = 'snag' THEN
      SELECT s.site_id, s.title INTO site, label FROM public.snags s WHERE s.id = p_id;
      IF site IS NULL THEN RETURN 0; END IF;
      link := '/sites/' || site::text || '?tab=snags&snag=' || p_id::text;
      SELECT coalesce(array_agg(DISTINCT u), ARRAY[]::uuid[]) INTO recs FROM (
        SELECT s.found_by AS u FROM public.snags s WHERE s.id = p_id AND s.found_by IS NOT NULL
        UNION SELECT s.fixed_by FROM public.snags s WHERE s.id = p_id AND s.fixed_by IS NOT NULL
        UNION SELECT s.approved_by FROM public.snags s WHERE s.id = p_id AND s.approved_by IS NOT NULL) q
        WHERE actor IS NULL OR u <> actor;
    ELSIF p_kind = 'document' THEN
      SELECT d.site_id INTO site FROM public.document_slots d WHERE d.id = p_id;
      IF site IS NULL THEN RETURN 0; END IF;
      link := '/sites/' || site::text || '?tab=documents&doc=' || p_id::text;
      SELECT coalesce(array_agg(w.user_id), ARRAY[]::uuid[]) INTO recs FROM public.watches w
        WHERE w.entity_type = 'site' AND w.entity_id = site AND (actor IS NULL OR w.user_id <> actor);
    ELSE
      -- A PMO object (project, baseline, gate, benefit, contract, risk): the portfolio board's resolvable audience on main is the
      -- System Admins, and the board page lands with #3870, so the link is empty until then.
      body := btrim(p_reason);
      RETURN public.notify_admins('followed_change', p_kind, p_id, title, body, NULL);
    END IF;
    body := coalesce(label || ': ', '') || btrim(p_reason);
    n := public.notify('followed_change', p_kind, p_id, recs, title, body, link);
    RETURN n;
  EXCEPTION WHEN OTHERS THEN
    -- A notice never breaks the lock: the failure is audited and the lock (with its own audit row) stands.
    PERFORM public.log_audit_write('entity_lock_notify_failed', p_kind, p_id::text, NULL,
      jsonb_build_object('locked', p_locked, 'error', SQLERRM), btrim(p_reason));
    RETURN -1;
  END;
END $$;

-- Patch ent_lock_set in place (0565 pattern): the notify call goes after the audit row. Idempotent; raises if the anchor is absent.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.ent_lock_set(text,uuid,boolean,text)'::regprocedure);
  IF position('record_lock_notify' IN def) = 0 THEN
    IF position($a$PERFORM public.log_audit_write(CASE WHEN p_locked THEN 'entity_lock' ELSE 'entity_unlock' END, p_kind, p_id::text,$a$ IN def) = 0 THEN
      RAISE EXCEPTION 'ent_lock_set: the audit anchor was not found';
    END IF;
    def := replace(def,
      $a$PERFORM public.log_audit_write(CASE WHEN p_locked THEN 'entity_lock' ELSE 'entity_unlock' END, p_kind, p_id::text,
    jsonb_build_object('locked', was), jsonb_build_object('locked', p_locked), btrim(p_reason));$a$,
      $a$PERFORM public.log_audit_write(CASE WHEN p_locked THEN 'entity_lock' ELSE 'entity_unlock' END, p_kind, p_id::text,
    jsonb_build_object('locked', was), jsonb_build_object('locked', p_locked), btrim(p_reason));
  PERFORM public.record_lock_notify(p_kind, p_id, p_locked, p_reason);$a$);
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION record_lock_notify(text, uuid, boolean, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION record_lock_notify(text, uuid, boolean, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION record_lock_notify(text, uuid, boolean, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION record_lock_notify(text, uuid, boolean, text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('record_lock_links_applied', 'workflow', NULL,
        jsonb_build_object('function', 'record_lock_notify', 'writer_patched', 'ent_lock_set', 'event', 'followed_change', 'gate', 'locks.records.notify_followers'),
        'Record lock links: a lock or unlock notifies its people (migration 10202).');
