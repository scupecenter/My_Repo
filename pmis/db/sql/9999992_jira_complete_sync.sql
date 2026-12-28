-- 9999992_jira_complete_sync (items 260-265): complete Jira inside the one
-- external-integrations engine. No new table, engine, register or queue:
-- sync_links/sync_events (4296), jira_sync_runs (9625), jira_issues mirror
-- (7230) and automation_event_outbox (4297/4298) are extended in place.
-- Mirror: db/sql/9999992_jira_complete_sync.sql (kept byte-identical).
-- Sorts after 999998 and before 999999_register_effects_outbox in
-- lexicographic order, hence after 4296/7230/9625/9639 and the 9997/9998
-- sweeps; renumbered 9999991 -> 9999992 on 2026-12-27 because 9999991 is
-- definer_doors_close in the older open #3451 (one number one owner);
-- 9999992 verified free on main, in migration-reservations.md, in code
-- search and in the open carriers #3451/#4448/#4449/#4483/#4484/#4487/
-- #4497/#4498/#4500/#4503-#4513 file lists; sorts after 9999991 and
-- before 999999_register_effects_outbox in lexicographic order. Jira stays OFF by default
-- (ext_integration_settings has no enabled row until an admin activates it
-- from Settings after a successful connection test); every door below
-- refuses while it is off. Tables keep their guarded triggers and FORCE
-- RLS; new columns inherit both. Additive. SAFE TO REPEAT.

SELECT set_config('app.region_ids', '*', true);

-- 261: a link may exist before Jira assigns an id (create-from-local claim),
-- so external_id becomes nullable; UNIQUE(system, external_id) still forbids
-- two links for one real Jira issue and allows many uncreated claims.
ALTER TABLE public.sync_links ALTER COLUMN external_id DROP NOT NULL;
ALTER TABLE public.sync_links
  ADD COLUMN IF NOT EXISTS project_key text,
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz,
  ADD COLUMN IF NOT EXISTS dead_letter_at timestamptz;
ALTER TABLE public.sync_events
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz,
  ADD COLUMN IF NOT EXISTS dead_letter_at timestamptz;
-- 265: delivery log gains the dead-letter state.
ALTER TABLE public.sync_events DROP CONSTRAINT IF EXISTS sync_events_status_check;
ALTER TABLE public.sync_events ADD CONSTRAINT sync_events_status_check
  CHECK (status IN ('received', 'queued', 'processed', 'sent', 'failed', 'conflict', 'dead_letter'));

-- 263: the mirror row is tied to its sync link by a real foreign key (the
-- external identity alone was a loose text match). Deleting a link unlinks
-- the mirror row, never deletes the mirrored issue record.
ALTER TABLE public.jira_issues
  ADD COLUMN IF NOT EXISTS external_id text,
  ADD COLUMN IF NOT EXISTS link_id uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'jira_issues_link_fk') THEN
    ALTER TABLE public.jira_issues ADD CONSTRAINT jira_issues_link_fk
      FOREIGN KEY (link_id) REFERENCES public.sync_links(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS jira_issues_link_idx ON public.jira_issues (link_id);
UPDATE public.jira_issues i SET link_id = l.id, external_id = COALESCE(i.external_id, l.external_id)
  FROM public.sync_links l
 WHERE l.system = 'jira' AND l.external_key = i.issue_key AND i.link_id IS NULL;
ALTER TABLE public.jira_issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jira_issues FORCE ROW LEVEL SECURITY;

-- Keep the mirror FK current when a link is created/bound after the mirror
-- row already exists (create-from-local binds the key after the pull).
CREATE OR REPLACE FUNCTION public.jira_mirror_link_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.system = 'jira' AND NEW.external_key IS NOT NULL THEN
    UPDATE public.jira_issues SET link_id = NEW.id,
      external_id = COALESCE(external_id, NEW.external_id)
     WHERE issue_key = NEW.external_key AND link_id IS DISTINCT FROM NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz_jira_mirror_link ON public.sync_links;
CREATE TRIGGER zz_jira_mirror_link AFTER INSERT OR UPDATE OF external_key, external_id
  ON public.sync_links FOR EACH ROW EXECUTE FUNCTION public.jira_mirror_link_trg();

-- Settings registry declarations (OFF/default values; the screen is the one
-- External Integrations settings surface, owner door ext_setting_save).
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('jira.retry_max_attempts', 'jira', 'int', '5'::jsonb, 'ext_setting_save', '/settings/integrations/external/jira', 'Most delivery attempts for one Jira push before it is dead-lettered (items 260-265); Jira itself stays off until activated in Settings.',
   'settings registry (9999992): complete Jira sync retry policy', now(), ARRAY['global'], '{"min":1,"max":20}'::jsonb, '{"control":"number","section":"integrations","label_en":"Jira retry attempts","label_ar":"محاولات إعادة إرسال Jira","order":3}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/integrations/external","en":"External integrations: Jira","ar":"التكاملات الخارجية: Jira"}]'::jsonb),
  ('jira.retry_base_seconds', 'jira', 'int', '60'::jsonb, 'ext_setting_save', '/settings/integrations/external/jira', 'Base delay in seconds for exponential Jira delivery backoff (items 260-265).',
   'settings registry (9999992): complete Jira sync retry policy', now(), ARRAY['global'], '{"min":5,"max":3600}'::jsonb, '{"control":"number","section":"integrations","label_en":"Jira retry base (seconds)","label_ar":"أساس إعادة إرسال Jira (ثوانٍ)","order":4}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/integrations/external","en":"External integrations: Jira","ar":"التكاملات الخارجية: Jira"}]'::jsonb),
  ('jira.dead_letter_enabled', 'jira', 'bool', 'true'::jsonb, 'ext_setting_save', '/settings/integrations/external/jira', 'Dead-letter a Jira delivery after the retry budget is exhausted; on by default, the failure stays visible on the link either way (items 260-265).',
   'settings registry (9999992): complete Jira sync retry policy', now(), ARRAY['global'], '{}'::jsonb, '{"control":"bool","section":"integrations","label_en":"Jira dead-letter on","label_ar":"تشغيل الرسائل الميتة لـ Jira","order":5}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/integrations/external","en":"External integrations: Jira","ar":"التكاملات الخارجية: Jira"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.sync_link_json(p public.sync_links) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'system', p.system, 'entity_type', p.entity_type,
    'local_id', p.local_id, 'external_id', p.external_id, 'external_key', p.external_key,
    'project_key', p.project_key,
    'direction', p.direction, 'status', p.status, 'local_version', p.local_version,
    'external_version', p.external_version, 'payload', p.payload, 'last_error', p.last_error,
    'attempt_count', p.attempt_count, 'next_retry_at', p.next_retry_at,
    'dead_letter_at', p.dead_letter_at,
    'last_synced_at', p.last_synced_at, 'created_at', p.created_at, 'updated_at', p.updated_at)
$$;

-- 261: claim (or return) the one link for a local entity before creating its
-- Jira issue. The claim row is the idempotency anchor: a retry finds the
-- same link, and once external_id/key are bound it updates, never re-creates.
CREATE OR REPLACE FUNCTION public.jira_link_claim(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.sync_links%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('jira');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'jira_sync' THEN
    PERFORM public.ext_require_write();
    PERFORM public.calc_require_reason(p_reason);
  END IF;
  INSERT INTO public.sync_links (system, entity_type, local_id, external_id, external_key,
    project_key, direction, payload, created_by)
  VALUES ('jira', p_json->>'entity_type', btrim(p_json->>'local_id'),
          NULLIF(btrim(COALESCE(p_json->>'external_id', '')), ''),
          NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''),
          NULLIF(btrim(COALESCE(p_json->>'project_key', '')), ''),
          COALESCE(NULLIF(p_json->>'direction', ''), 'two_way'),
          COALESCE(p_json->'payload', '{}'::jsonb), public.app_actor())
  ON CONFLICT (system, entity_type, local_id) DO UPDATE SET
    payload = public.sync_links.payload || EXCLUDED.payload,
    project_key = COALESCE(EXCLUDED.project_key, public.sync_links.project_key),
    updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('jira_link_claim', 'sync_link', row.id::text, NULL,
    jsonb_build_object('entity_type', row.entity_type, 'local_id', row.local_id,
                       'external_key', row.external_key, 'project_key', row.project_key),
    COALESCE(NULLIF(btrim(p_reason), ''), 'Jira create claim.'));
  RETURN public.sync_link_json(row);
END $$;

-- 261/262: bind the Jira id/key Jira returned (also on partial failure, so
-- the next attempt updates the same issue instead of creating a second).
CREATE OR REPLACE FUNCTION public.jira_link_bind(p_link uuid, p_external_id text,
  p_external_key text, p_project_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.sync_links%ROWTYPE;
BEGIN
  PERFORM public.ext_require_enabled('jira');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'jira_sync' THEN
    PERFORM public.ext_require_write();
  END IF;
  -- Binding a real local entity adopts the issue from its auto mirror link
  -- (jira_issue): the mirror row survives (FK SET NULL, re-pointed by the
  -- mirror trigger on this update) and UNIQUE(system, external_id) is freed.
  DELETE FROM public.sync_links
   WHERE system = 'jira' AND entity_type = 'jira_issue' AND id <> p_link
     AND ((NULLIF(btrim(COALESCE(p_external_id, '')), '') IS NOT NULL
           AND external_id = btrim(p_external_id))
       OR (NULLIF(btrim(COALESCE(p_external_key, '')), '') IS NOT NULL
           AND external_key = btrim(p_external_key)));
  UPDATE public.sync_links SET
    external_id = COALESCE(NULLIF(btrim(COALESCE(p_external_id, '')), ''), external_id),
    external_key = COALESCE(NULLIF(btrim(COALESCE(p_external_key, '')), ''), external_key),
    project_key = COALESCE(NULLIF(btrim(COALESCE(p_project_key, '')), ''), project_key),
    updated_at = now()
  WHERE id = p_link AND system = 'jira' RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.sync_link_json(row);
END $$;

-- 265: mark a delivery; a failure schedules exponential backoff from the
-- stored Jira config and dead-letters once the budget is exhausted (when
-- enabled). The failure is always recorded on the event and the link.
CREATE OR REPLACE FUNCTION public.jira_sync_event_mark(p_event uuid, p_status text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ev public.sync_events%ROWTYPE; cfg jsonb;
  v_max int; v_base int; v_dead boolean; v_attempt int; v_next timestamptz; v_status text := p_status;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'jira_sync' THEN PERFORM public.ext_require_write(); END IF;
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT config INTO cfg FROM public.ext_integration_settings WHERE kind = 'jira';
  v_max := LEAST(20, GREATEST(1, CASE WHEN cfg->>'retry_max_attempts' ~ '^[0-9]+$'
    THEN (cfg->>'retry_max_attempts')::int ELSE 5 END));
  v_base := LEAST(3600, GREATEST(5, CASE WHEN cfg->>'retry_base_seconds' ~ '^[0-9]+$'
    THEN (cfg->>'retry_base_seconds')::int ELSE 60 END));
  v_dead := COALESCE(cfg->>'dead_letter_enabled' <> 'false', true);
  -- The attempt budget lives on the link: every push writes a fresh event,
  -- so counting from the event alone would restart at 1 forever and the
  -- dead-letter budget would never be reached.
  SELECT COALESCE(l.attempt_count, 0) + 1 INTO v_attempt
    FROM public.sync_events e LEFT JOIN public.sync_links l ON l.id = e.link_id
   WHERE e.id = p_event FOR UPDATE OF e;
  IF v_attempt IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_status = 'failed' THEN
    v_next := now() + make_interval(secs => LEAST(86400, v_base * power(2, v_attempt - 1)::int));
    IF v_dead AND v_attempt >= v_max THEN v_status := 'dead_letter'; v_next := NULL; END IF;
  END IF;
  UPDATE public.sync_events SET status = v_status, note = p_note, processed_at = now(),
    attempt_count = CASE WHEN p_status = 'failed' THEN v_attempt ELSE attempt_count END,
    next_retry_at = v_next,
    dead_letter_at = CASE WHEN v_status = 'dead_letter' THEN now() ELSE dead_letter_at END
   WHERE id = p_event RETURNING * INTO ev;
  IF ev.link_id IS NOT NULL THEN
    UPDATE public.sync_links SET
      status = CASE WHEN p_status = 'sent' THEN 'synced' ELSE 'error' END,
      last_error = CASE WHEN p_status = 'sent' THEN NULL ELSE p_note END,
      last_synced_at = CASE WHEN p_status = 'sent' THEN now() ELSE last_synced_at END,
      attempt_count = CASE WHEN p_status = 'sent' THEN 0 ELSE v_attempt END,
      next_retry_at = v_next,
      dead_letter_at = CASE WHEN v_status = 'dead_letter' THEN now()
                            WHEN p_status = 'sent' THEN NULL ELSE dead_letter_at END,
      updated_at = now() WHERE id = ev.link_id;
  END IF;
  RETURN jsonb_build_object('event_id', ev.id, 'status', ev.status, 'note', ev.note,
    'attempt_count', ev.attempt_count, 'next_retry_at', ev.next_retry_at,
    'dead_letter_at', ev.dead_letter_at);
END $$;

-- 263: semantic apply of one inbound Jira payload onto the local entity
-- itself (register record data, task values/due date, site name/custom).
-- The app.jira_inbound guard stops the derive trigger echoing it back out.
CREATE OR REPLACE FUNCTION public.jira_apply_local(p_link public.sync_links, p_payload jsonb)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_data jsonb; v_applied boolean := false;
BEGIN
  -- Definer door, never a free write: only the signed inbound/sync jobs
  -- (jira_sync_inbound) or a signed-in admin with write rights may apply.
  IF public.app_ctx_get('job_name') NOT IN ('sync_inbound', 'jira_sync') THEN
    PERFORM public.ext_require_write();
  END IF;
  PERFORM public.ext_require_enabled('jira');
  PERFORM set_config('app.jira_inbound', '1', true);
  -- Mapped/custom local fields ride along (field_mapping reverse already
  -- typed them in the payload); reserved sync keys never land in local data.
  v_data := COALESCE((SELECT jsonb_object_agg(k, v) FROM jsonb_each(p_payload) AS t(k, v)
    WHERE k NOT IN ('external_id', 'external_key', 'project_key', 'issue_type',
      'event_type', 'changelog', 'comment', 'worklog', 'issue_link', 'user',
      'timestamp', 'webhook_identifier', 'dedup_key', 'comments', 'worklogs',
      'issue_links', 'attachments', 'status', 'local_status')), '{}'::jsonb);
  v_data := v_data || jsonb_strip_nulls(jsonb_build_object(
    'summary', p_payload->'summary', 'title', p_payload->'title',
    'description', p_payload->'description', 'status', p_payload->'local_status',
    'jira_status', p_payload->'status', 'assignee', p_payload->'assignee',
    'assignee_account_id', p_payload->'assignee_account_id',
    'priority', p_payload->'priority', 'labels', p_payload->'labels',
    'components', p_payload->'components', 'fix_versions', p_payload->'fix_versions',
    'due_date', p_payload->'due_date', 'parent_key', p_payload->'parent_key',
    'jira_key', p_payload->'external_key', 'jira_comments', p_payload->'comments',
    'jira_worklogs', p_payload->'worklogs', 'jira_issue_links', p_payload->'issue_links',
    'jira_attachments', p_payload->'attachments'));
  -- An issue with no pre-existing local entity applies onto the mirror row
  -- itself (entity_type jira_issue, local_id = the Jira key): the mirror is
  -- the local record the settings/issues door reads, tied to the link by FK.
  IF p_link.entity_type = 'jira_issue' THEN
    INSERT INTO public.jira_issues (issue_key, project_key, summary, status, assignee,
      jira_updated_at, external_id, link_id)
    VALUES (left(p_link.local_id, 40),
            COALESCE(NULLIF(p_payload->>'project_key', ''), p_link.project_key),
            left(COALESCE(p_payload->>'summary', p_payload->>'title', ''), 500),
            left(COALESCE(NULLIF(p_payload->>'status', ''), 'unknown'), 100),
            NULLIF(p_payload->>'assignee', ''),
            CASE WHEN (p_payload->>'updated') ~ '^\d{4}-\d{2}-\d{2}T'
                 THEN (p_payload->>'updated')::timestamptz ELSE now() END,
            p_link.external_id, p_link.id)
    ON CONFLICT (issue_key) DO UPDATE SET
      project_key = COALESCE(EXCLUDED.project_key, public.jira_issues.project_key),
      summary = EXCLUDED.summary, status = EXCLUDED.status,
      assignee = EXCLUDED.assignee, jira_updated_at = EXCLUDED.jira_updated_at,
      external_id = COALESCE(EXCLUDED.external_id, public.jira_issues.external_id),
      link_id = EXCLUDED.link_id, synced_at = clock_timestamp();
    v_applied := true;
  ELSIF p_link.local_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    UPDATE public.register_records SET data = data || v_data, updated_at = now()
     WHERE is_current AND (entity_id = p_link.local_id::uuid OR id = p_link.local_id::uuid);
    v_applied := FOUND;
    IF NOT v_applied AND p_link.entity_type = 'task' THEN
      UPDATE public.task_instances SET
        values = COALESCE(values, '{}'::jsonb) || v_data,
        due_date = CASE WHEN (p_payload->>'due_date') ~ '^\d{4}-\d{2}-\d{2}$'
                        THEN (p_payload->>'due_date')::date ELSE due_date END,
        updated_at = now()
       WHERE id = p_link.local_id::uuid;
      v_applied := FOUND;
    END IF;
    IF NOT v_applied AND p_link.entity_type = 'site' THEN
      UPDATE public.sites SET
        name = COALESCE(NULLIF(p_payload->>'summary', ''), name),
        custom = COALESCE(custom, '{}'::jsonb) || v_data, updated_at = now()
       WHERE id = p_link.local_id::uuid;
      v_applied := FOUND;
    END IF;
  END IF;
  PERFORM set_config('app.jira_inbound', '', true);
  RETURN v_applied;
END $$;

-- 263: policy-aware inbound, extended: full semantic payload, comment /
-- worklog / issue-link / delete events, and apply onto the local entity.
CREATE OR REPLACE FUNCTION public.jira_sync_inbound(p_json jsonb, p_policy text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ev public.sync_events%ROWTYPE; link public.sync_links%ROWTYPE;
  v_status text := 'processed'; v_note text; v_existed boolean := false;
  v_conflict boolean := false; v_why text := ''; v_payload jsonb;
  v_apply boolean := false; v_applied boolean := false;
  v_entity text; v_local text;
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('sync_inbound', 'jira_sync') THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sync_inbound or jira_sync job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('jira');
  IF p_policy NOT IN ('manual', 'external_wins', 'local_wins') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'conflict_policy is manual, external_wins or local_wins.'));
  END IF;
  v_payload := COALESCE(p_json->'payload', '{}'::jsonb);
  -- Single comment/worklog/link/delete webhook events fold into the arrays.
  IF v_payload ? 'comment' AND jsonb_typeof(v_payload->'comment') = 'object' THEN
    v_payload := v_payload || jsonb_build_object('comments',
      COALESCE(v_payload->'comments', '[]'::jsonb) || jsonb_build_array(v_payload->'comment'));
  END IF;
  IF v_payload ? 'worklog' AND jsonb_typeof(v_payload->'worklog') = 'object' THEN
    v_payload := v_payload || jsonb_build_object('worklogs',
      COALESCE(v_payload->'worklogs', '[]'::jsonb) || jsonb_build_array(v_payload->'worklog'));
  END IF;
  IF v_payload ? 'issue_link' AND jsonb_typeof(v_payload->'issue_link') = 'object' THEN
    v_payload := v_payload || jsonb_build_object('issue_links',
      COALESCE(v_payload->'issue_links', '[]'::jsonb) || jsonb_build_array(v_payload->'issue_link'));
  END IF;
  INSERT INTO public.sync_events (system, direction, event_type, external_id, dedup_key, payload)
  VALUES ('jira', 'inbound', COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'update'),
          NULLIF(btrim(COALESCE(p_json->>'external_id', '')), ''),
          COALESCE(NULLIF(btrim(COALESCE(p_json->>'dedup_key', '')), ''),
                   'jira-inbound:' || md5(p_json::text)),
          v_payload)
  ON CONFLICT (dedup_key) DO NOTHING RETURNING * INTO ev;
  IF ev.id IS NULL THEN RETURN jsonb_build_object('duplicate', true); END IF;
  -- Identity precedence: the immutable external_id wins; the human key is
  -- only a fallback. An OR match can pick a different link that happens to
  -- carry the key and then collide with UNIQUE(system, external_id).
  SELECT * INTO link FROM public.sync_links
   WHERE system = 'jira'
     AND NULLIF(btrim(COALESCE(p_json->>'external_id', '')), '') IS NOT NULL
     AND external_id = btrim(p_json->>'external_id')
   FOR UPDATE;
  IF NOT FOUND THEN
    SELECT * INTO link FROM public.sync_links
     WHERE system = 'jira'
       AND NULLIF(btrim(COALESCE(p_json->>'external_key', '')), '') IS NOT NULL
       AND external_key = btrim(p_json->>'external_key')
     ORDER BY updated_at DESC
     FOR UPDATE;
  END IF;
  IF FOUND THEN v_existed := true; END IF;
  IF NOT FOUND THEN
    -- No pre-existing link: the issue still applies, never note-only. With a
    -- caller-supplied local entity the link binds to it; without one the
    -- local entity is the mirror row (jira_issue / the Jira key, inbound
    -- only), so the payload lands on a real local record, the mirror FK is
    -- set, and later pulls find the stored external_version instead of
    -- re-applying or dropping the issue as unlinked.
    IF NULLIF(btrim(COALESCE(p_json->>'local_id', '')), '') IS NOT NULL THEN
      v_entity := COALESCE(NULLIF(p_json->>'entity_type', ''), 'record');
      v_local := btrim(p_json->>'local_id');
    ELSE
      v_entity := 'jira_issue';
      v_local := COALESCE(NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''),
                          NULLIF(btrim(COALESCE(p_json->>'external_id', '')), ''));
    END IF;
    IF v_local IS NOT NULL THEN
      INSERT INTO public.sync_links (system, entity_type, local_id, external_id, external_key,
        project_key, direction, payload)
      VALUES ('jira', v_entity, v_local,
              NULLIF(btrim(COALESCE(p_json->>'external_id', '')), ''),
              NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''),
              NULLIF(btrim(COALESCE(p_json->>'project_key', '')), ''),
              CASE WHEN v_entity = 'jira_issue' THEN 'inbound' ELSE 'two_way' END,
              v_payload)
      ON CONFLICT (system, entity_type, local_id) DO UPDATE SET
        external_id = COALESCE(EXCLUDED.external_id, public.sync_links.external_id),
        external_key = COALESCE(EXCLUDED.external_key, public.sync_links.external_key),
        project_key = COALESCE(EXCLUDED.project_key, public.sync_links.project_key),
        updated_at = now()
      RETURNING * INTO link;
    END IF;
  END IF;
  IF link.id IS NULL THEN
    v_note := 'unlinked: no external identity to apply';
  ELSIF link.direction = 'outbound' THEN
    v_status := 'conflict';
    v_note := 'link is outbound only; inbound payload not applied';
  ELSIF link.project_key IS NOT NULL
        AND NULLIF(btrim(COALESCE(p_json->>'project_key', v_payload->>'project_key', '')), '') IS NOT NULL
        AND link.project_key <> btrim(COALESCE(p_json->>'project_key', v_payload->>'project_key')) THEN
    v_status := 'conflict';
    v_note := 'inbound project does not match the link project; not applied';
  ELSE
    IF v_existed THEN
      IF link.status = 'conflict' THEN
        v_conflict := true; v_why := 'unresolved conflict on this link';
      ELSIF NULLIF(p_json->>'base_version', '') IS NOT NULL AND link.external_version IS NOT NULL
            AND p_json->>'base_version' <> link.external_version THEN
        v_conflict := true; v_why := 'stale base version; the link needs a manual decision';
      ELSIF link.local_version IS NOT NULL AND link.last_synced_at IS NOT NULL
            AND link.updated_at > link.last_synced_at THEN
        v_conflict := true; v_why := 'local record changed since the last sync';
      END IF;
    END IF;
    IF v_conflict AND p_policy = 'local_wins' THEN
      v_note := 'local version kept (conflict_policy local_wins): ' || v_why;
    ELSIF v_conflict AND p_policy = 'manual' THEN
      v_status := 'conflict'; v_note := v_why;
      UPDATE public.sync_links SET status = 'conflict', last_error = v_note, updated_at = now()
       WHERE id = link.id;
    ELSE
      v_apply := true;
      UPDATE public.sync_links SET status = 'synced', last_error = NULL, last_synced_at = now(),
        external_id = COALESCE(NULLIF(btrim(COALESCE(p_json->>'external_id', '')), ''), external_id),
        external_version = COALESCE(NULLIF(p_json->>'external_version', ''), external_version),
        external_key = COALESCE(NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''), external_key),
        project_key = COALESCE(NULLIF(btrim(COALESCE(p_json->>'project_key', '')), ''), project_key),
        payload = payload || v_payload, updated_at = now()
        WHERE id = link.id RETURNING * INTO link;
      v_note := 'applied to link ' || link.id::text
        || CASE WHEN v_conflict THEN ' (conflict resolved: external wins)' ELSE '' END;
    END IF;
  END IF;
  IF v_apply AND link.id IS NOT NULL THEN
    v_applied := public.jira_apply_local(link, v_payload);
    -- Only an issue deletion pauses the link; a deleted comment/worklog/link
    -- is an ordinary update (the old LIKE '%deleted%' paused on all three).
    IF (p_json->>'event_type') IN ('jira:issue_deleted', 'issue_deleted') THEN
      UPDATE public.sync_links SET status = 'paused',
        last_error = 'Jira issue deleted; link paused', updated_at = now() WHERE id = link.id;
      v_note := v_note || '; Jira issue deleted, link paused';
    END IF;
  END IF;
  UPDATE public.sync_events SET status = v_status, note = v_note, link_id = link.id,
    processed_at = now() WHERE id = ev.id RETURNING * INTO ev;
  PERFORM public.ext_audit('sync_event_inbound', 'sync_event', ev.id::text, NULL,
    jsonb_build_object('system', 'jira', 'status', v_status, 'external_id', ev.external_id,
                       'applied_local', v_applied),
    'Inbound Jira sync.');
  RETURN jsonb_build_object('duplicate', false, 'event_id', ev.id, 'status', v_status,
    'note', v_note, 'link_id', link.id, 'applied_local', v_applied);
END $$;

-- 263: the legacy mirror write, now inside the new engine: the signed
-- jira_sync job or a signed-in admin running a manual sync. No env, no
-- parallel engine; jira_issues_json()/jira_sync_info_json() (7230) stay
-- the read doors and are exposed again by the settings controller.
CREATE OR REPLACE FUNCTION public.jira_mirror_upsert(p_items jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e jsonb; n int := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'jira_sync' THEN
    PERFORM public.ext_require_write();
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN PERFORM public.wf_err('validation_failed'); END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    CONTINUE WHEN COALESCE(e->>'issue_key', '') = '' OR COALESCE(e->>'jira_updated_at', '') = '';
    INSERT INTO public.jira_issues (issue_key, project_key, summary, status, assignee, jira_updated_at,
      external_id, link_id)
    VALUES (left(e->>'issue_key', 40), e->>'project_key', left(COALESCE(e->>'summary', ''), 500),
            left(COALESCE(NULLIF(e->>'status', ''), 'unknown'), 100), e->>'assignee',
            (e->>'jira_updated_at')::timestamptz,
            NULLIF(e->>'external_id', ''),
            (SELECT l.id FROM public.sync_links l WHERE l.system = 'jira'
              AND ((NULLIF(e->>'external_id', '') IS NOT NULL AND l.external_id = e->>'external_id')
                   OR l.external_key = e->>'issue_key')
              ORDER BY (NULLIF(e->>'external_id', '') IS NOT NULL
                        AND l.external_id = e->>'external_id') DESC, l.updated_at DESC
              LIMIT 1))
    ON CONFLICT (issue_key) DO UPDATE SET
      project_key = EXCLUDED.project_key, summary = EXCLUDED.summary, status = EXCLUDED.status,
      assignee = EXCLUDED.assignee, jira_updated_at = EXCLUDED.jira_updated_at,
      external_id = COALESCE(EXCLUDED.external_id, public.jira_issues.external_id),
      link_id = COALESCE(EXCLUDED.link_id, public.jira_issues.link_id),
      synced_at = clock_timestamp();
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

-- 264: derive the outbound payload from the local entity itself when it
-- changes. One trigger function on the entity tables that back the link
-- entity types; it only acts while Jira is enabled and a link exists, it
-- stamps the link payload + local_version, and it enqueues exactly one
-- deduped automation_event_outbox row (source + event + version). The
-- scheduled/manual push then sends the derived payload, never a stale
-- hand-written one. Inbound applies set app.jira_inbound and never echo.
CREATE OR REPLACE FUNCTION public.jira_derive_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row jsonb := to_jsonb(NEW); v_data jsonb; link public.sync_links%ROWTYPE;
  v_local text; v_version text; v_payload jsonb; v_dedupe text; v_subject jsonb;
BEGIN
  IF COALESCE(current_setting('app.jira_inbound', true), '') = '1' THEN RETURN NEW; END IF;
  IF NOT public.ext_enabled('jira') THEN RETURN NEW; END IF;
  v_data := COALESCE(v_row->'data', v_row->'values', v_row->'custom', '{}'::jsonb);
  v_local := COALESCE(v_row->>'entity_id', v_row->>'id');
  IF v_local IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO link FROM public.sync_links
   WHERE system = 'jira' AND local_id = v_local AND direction <> 'inbound'
     AND status NOT IN ('paused', 'conflict')
     AND dead_letter_at IS NULL
     AND (TG_TABLE_NAME <> 'task_instances' OR entity_type = 'task')
     AND (TG_TABLE_NAME <> 'sites' OR entity_type = 'site')
   ORDER BY updated_at DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
  v_version := COALESCE(v_row->>'version', v_row->>'version_no', v_row->>'updated_at', '');
  v_payload := jsonb_strip_nulls(jsonb_build_object(
    'summary', COALESCE(NULLIF(v_data->>'summary', ''), NULLIF(v_data->>'title', ''),
                        NULLIF(v_data->>'name', ''), NULLIF(v_row->>'name', ''),
                        NULLIF(v_row->>'site_code', '')),
    'description', COALESCE(v_data->'description', v_data->'notes', v_data->'body'),
    'status', COALESCE(NULLIF(v_data->>'status', ''), NULLIF(v_row->>'state', ''),
                       NULLIF(v_row->>'overall_status', '')),
    'priority', v_data->'priority', 'labels', v_data->'labels',
    'components', v_data->'components', 'fix_versions', v_data->'fix_versions',
    'due_date', COALESCE(v_data->>'due_date', left(COALESCE(v_row->>'due_date', ''), 10)),
    'assignee_account_id', v_data->'assignee_account_id',
    'parent_key', v_data->'parent_key',
    'comments', CASE WHEN jsonb_typeof(v_data->'comments') = 'array' THEN v_data->'comments'
                     WHEN jsonb_typeof(v_data->'jira_comments') = 'array' THEN v_data->'jira_comments' END,
    'worklogs', v_data->'worklogs', 'issue_links', v_data->'issue_links',
    'attachments', v_data->'attachments',
    'idempotency_key', link.entity_type || ':' || link.local_id,
    'derived_from', TG_TABLE_NAME, 'derived_version', v_version));
  -- Carry every other local field for field_mapping to pick from.
  v_payload := v_data || v_payload;
  IF link.payload @> v_payload AND link.local_version IS NOT DISTINCT FROM v_version THEN
    RETURN NEW;
  END IF;
  UPDATE public.sync_links SET payload = payload || v_payload,
    local_version = v_version, status = CASE WHEN status = 'synced' THEN 'linked' ELSE status END,
    updated_at = now() WHERE id = link.id;
  v_dedupe := 'jira-sync:' || link.entity_type || ':' || link.local_id || ':' || v_version;
  v_subject := jsonb_build_object('entity_type', link.entity_type, 'local_id', link.local_id,
    'link_id', link.id, 'version', v_version, 'occurrence_key', v_dedupe);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (v_dedupe, 'jira_sync', 'entity_changed', v_subject,
          public.automation_event_subject_key(v_subject, v_dedupe))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['register_records', 'task_instances', 'sites'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS zz_jira_derive ON public.%I', t);
      EXECUTE format('CREATE TRIGGER zz_jira_derive AFTER INSERT OR UPDATE ON public.%I '
        'FOR EACH ROW EXECUTE FUNCTION public.jira_derive_trg()', t);
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['sync_link_json(sync_links)', 'jira_link_claim(jsonb,text)',
      'jira_link_bind(uuid,text,text,text)', 'jira_sync_event_mark(uuid,text,text)',
      'jira_apply_local(sync_links,jsonb)', 'jira_sync_inbound(jsonb,text)',
      'jira_mirror_upsert(jsonb)', 'jira_derive_trg()', 'jira_mirror_link_trg()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('jira_complete_sync_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9999992, 'items', jsonb_build_array(260, 261, 262, 263, 264, 265),
          'tables', jsonb_build_array('sync_links', 'sync_events', 'jira_issues', 'automation_event_outbox')),
        'Complete Jira sync inside the one external-integrations engine (items 260-265), off by default.');

-- 261: saving a link without an external id yet (create-from-local) stores
-- NULL, never an empty string; project_key rides along for multi-project.
CREATE OR REPLACE FUNCTION public.sync_link_save(p_json jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.sync_links%ROWTYPE; v_system text := lower(btrim(COALESCE(p_json->>'system', '')));
BEGIN
  PERFORM public.ext_require_enabled(v_system);
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  -- Saving a real local link for an issue that only has its auto mirror link
  -- (jira_issue) adopts it: delete the mirror link first so the unique
  -- external identity moves to the real entity instead of colliding.
  IF v_system = 'jira' AND COALESCE(p_json->>'entity_type', '') <> 'jira_issue' THEN
    DELETE FROM public.sync_links
     WHERE system = 'jira' AND entity_type = 'jira_issue'
       AND ((NULLIF(btrim(COALESCE(p_json->>'external_id', '')), '') IS NOT NULL
             AND external_id = btrim(p_json->>'external_id'))
         OR (NULLIF(btrim(COALESCE(p_json->>'external_key', '')), '') IS NOT NULL
             AND external_key = btrim(p_json->>'external_key')));
  END IF;
  INSERT INTO public.sync_links (system, entity_type, local_id, external_id, external_key,
    project_key, direction, local_version, external_version, payload, created_by)
  VALUES (v_system, p_json->>'entity_type', btrim(p_json->>'local_id'),
          NULLIF(btrim(COALESCE(p_json->>'external_id', '')), ''),
          NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''),
          NULLIF(btrim(COALESCE(p_json->>'project_key', '')), ''),
          COALESCE(NULLIF(p_json->>'direction', ''), 'two_way'),
          NULLIF(p_json->>'local_version', ''), NULLIF(p_json->>'external_version', ''),
          COALESCE(p_json->'payload', '{}'::jsonb), public.app_actor())
  ON CONFLICT (system, entity_type, local_id) DO UPDATE SET
    external_id = COALESCE(EXCLUDED.external_id, public.sync_links.external_id),
    external_key = COALESCE(EXCLUDED.external_key, public.sync_links.external_key),
    project_key = COALESCE(EXCLUDED.project_key, public.sync_links.project_key),
    direction = EXCLUDED.direction,
    local_version = COALESCE(EXCLUDED.local_version, public.sync_links.local_version),
    external_version = COALESCE(EXCLUDED.external_version, public.sync_links.external_version),
    payload = public.sync_links.payload || EXCLUDED.payload,
    status = CASE WHEN public.sync_links.status IN ('conflict', 'paused')
                   OR public.sync_links.dead_letter_at IS NOT NULL
                  THEN public.sync_links.status ELSE 'linked' END,
    last_error = CASE WHEN public.sync_links.status IN ('conflict', 'paused')
                      THEN public.sync_links.last_error ELSE NULL END,
    updated_at = now()
  RETURNING * INTO row;
  PERFORM public.ext_audit('sync_link_save', 'sync_link', row.id::text, NULL,
    jsonb_build_object('system', row.system, 'entity_type', row.entity_type,
                       'local_id', row.local_id, 'external_id', row.external_id), btrim(p_reason));
  RETURN public.sync_link_json(row);
END $$;
ALTER FUNCTION public.sync_link_save(jsonb, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.sync_link_save(jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_link_save(jsonb, text) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.sync_link_save(jsonb, text) TO pmis_app;
  END IF;
END $$;

-- Audit repair (package 18): delete the old jira.enabled system-values
-- surface. The legacy env-based mirror it switched is gone; the one Jira
-- surface is Settings > External integrations (ext_setting_save), where
-- direction, interval, pull window and retry policy already live in the
-- Jira config. The three 7230 keys leave the settings registry, any stored
-- system values, and the system_values_catalogue() body, so no second
-- switch can be read or saved anywhere. ERP keys are untouched.
DELETE FROM public.settings_registry
 WHERE key IN ('jira.enabled', 'jira.sync_interval_minutes', 'jira.max_items_per_run');
DO $$
DECLARE def text;
BEGIN
  IF to_regclass('public.system_values') IS NOT NULL THEN
    DELETE FROM public.system_values
     WHERE key IN ('jira.enabled', 'jira.sync_interval_minutes', 'jira.max_items_per_run');
  END IF;
  def := pg_get_functiondef('public.system_values_catalogue()'::regprocedure);
  IF position('"jira.enabled"' IN def) > 0 THEN
    def := regexp_replace(def,
      '\{[^{}]*"key":\s*"jira\.(enabled|sync_interval_minutes|max_items_per_run)"[^{}]*\},?',
      '', 'g');
    def := regexp_replace(def, '\[\s*,', '[', 'g');
    def := regexp_replace(def, ',\s*\]', ']', 'g');
    EXECUTE def;
  END IF;
END $$;

-- First-activation backfill mark: the sync pass records a project's full
-- pull in the server-only _jira_backfill config entry. Only the signed
-- jira_sync job or a signed-in admin with write rights may mark it, only
-- while Jira is enabled, and only for the base URL the pass actually
-- pulled from, so a stale pass can never mark a new instance done.
CREATE OR REPLACE FUNCTION public.jira_backfill_mark(p_project_key text,
  p_base_url text, p_total integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; state jsonb; v_base text := rtrim(btrim(COALESCE(p_base_url, '')), '/');
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'jira_sync' THEN
    PERFORM public.ext_require_write();
  END IF;
  PERFORM public.ext_require_enabled('jira');
  IF btrim(COALESCE(p_project_key, '')) !~ '^[A-Z][A-Z0-9_]{1,19}$' OR v_base = ''
     OR p_total IS NULL OR p_total < 0 THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT config INTO cfg FROM public.ext_integration_settings WHERE kind = 'jira' FOR UPDATE;
  IF rtrim(btrim(COALESCE(cfg->>'base_url', '')), '/') <> v_base THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'The backfill base URL no longer matches the configured Jira connection.'));
  END IF;
  state := CASE WHEN cfg->'_jira_backfill'->>'base_url' = v_base
                THEN cfg->'_jira_backfill'
                ELSE jsonb_build_object('base_url', v_base, 'projects', '{}'::jsonb) END;
  state := jsonb_set(state, ARRAY['projects', btrim(p_project_key)],
    jsonb_build_object('completed_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                       'total', p_total), true);
  UPDATE public.ext_integration_settings
     SET config = cfg || jsonb_build_object('_jira_backfill', state), updated_at = now()
   WHERE kind = 'jira';
  PERFORM public.ext_audit('jira_backfill_mark', 'ext_integration_setting', 'jira', NULL,
    jsonb_build_object('project_key', btrim(p_project_key), 'total', p_total),
    'First-activation Jira backfill completed for this project.');
  RETURN jsonb_build_object('project_key', btrim(p_project_key), 'total', p_total,
    'backfill', state);
END $$;
ALTER FUNCTION public.jira_backfill_mark(text, text, integer) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.jira_backfill_mark(text, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.jira_backfill_mark(text, text, integer) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.jira_backfill_mark(text, text, integer) TO pmis_app;
  END IF;
END $$;

-- Pull watermark: the sync pass records, per project and base URL, the start
-- instant of the last pull that drained every page. The next pass looks back
-- from that watermark (plus the configured overlap window), never from now,
-- so downtime longer than the window and a per-run cap that stops mid-window
-- can no longer drop issues: an undrained pass leaves the watermark where it
-- was and the next pass re-scans the same span (dedupe/unchanged skip the
-- records already applied). Server-only _jira_pull_state config entry, same
-- guards as jira_backfill_mark.
CREATE OR REPLACE FUNCTION public.jira_pull_state_mark(p_project_key text,
  p_base_url text, p_watermark timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; state jsonb; v_base text := rtrim(btrim(COALESCE(p_base_url, '')), '/');
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'jira_sync' THEN
    PERFORM public.ext_require_write();
  END IF;
  PERFORM public.ext_require_enabled('jira');
  IF btrim(COALESCE(p_project_key, '')) !~ '^[A-Z][A-Z0-9_]{1,19}$' OR v_base = ''
     OR p_watermark IS NULL THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT config INTO cfg FROM public.ext_integration_settings WHERE kind = 'jira' FOR UPDATE;
  IF rtrim(btrim(COALESCE(cfg->>'base_url', '')), '/') <> v_base THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'The pull-state base URL no longer matches the configured Jira connection.'));
  END IF;
  state := CASE WHEN cfg->'_jira_pull_state'->>'base_url' = v_base
                THEN cfg->'_jira_pull_state'
                ELSE jsonb_build_object('base_url', v_base, 'projects', '{}'::jsonb) END;
  -- The watermark only moves forward: a slower overlapping pass finishing
  -- late must never rewind it and re-open a drained span as new work.
  IF COALESCE((state->'projects'->btrim(p_project_key)->>'watermark')::timestamptz,
              '-infinity'::timestamptz) < p_watermark THEN
    state := jsonb_set(state, ARRAY['projects', btrim(p_project_key)],
      jsonb_build_object('watermark',
        to_char(p_watermark AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')), true);
    UPDATE public.ext_integration_settings
       SET config = cfg || jsonb_build_object('_jira_pull_state', state), updated_at = now()
     WHERE kind = 'jira';
  END IF;
  RETURN jsonb_build_object('project_key', btrim(p_project_key), 'pull_state', state);
END $$;
ALTER FUNCTION public.jira_pull_state_mark(text, text, timestamptz) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.jira_pull_state_mark(text, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.jira_pull_state_mark(text, text, timestamptz) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.jira_pull_state_mark(text, text, timestamptz) TO pmis_app;
  END IF;
END $$;
