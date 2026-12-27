-- 9999903_repo_audit_completion (packages 11/32/52 GitHub inbound /
-- Release publishing / GitLab+Bitbucket, FINAL-AUDIT-60 completion):
--   * central catalogue tab 9 (development_release) seeded in
--     settings_registry for github-inbound, release and gitlab-bitbucket
--     (Arabic/English, OFF by default, web/report/mobile consumers);
--   * the ONE automation_event_outbox is the only queue: link changes and
--     delivery retry/dead-letter state mirror into it by trigger (dedupe
--     keys, no secret/payload body), requeue reopens its row, and a
--     complete repository delete removes its outbox rows with the links
--     and events. integration_outbox is no longer written by this carrier;
--     github_events stays the delivery log the admin reads.
--   * FORCE RLS on github_repos / github_links / github_events with the
--     definer + seeding policies every other register carries; secrets
--     stay sealed, zero env. Additive, SAFE TO REPEAT.
-- Mirror: apps/api/prisma/migrations/9999903_repo_audit_completion/migration.sql
-- (byte-identical).

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at)
    SELECT 'integrations.' || x.kind, 'integrations', 'object',
      '{"enabled": false, "tab": 9}'::jsonb, 'github_repo_delete',
      '/settings/integrations/repo-providers',
      x.label || ' (package ' || x.pkg || '), central catalogue tab 9 development_release. Off by default; sealed webhook secret and API token only, never env; Test fingerprint before activation; custom field mapping and conflict policy; full delete from the same screen.',
      'repo audit completion (9999903)', now()
    FROM (VALUES
      ('github_inbound', 'GitHub', 11),
      ('release', 'Release publishing', 32),
      ('gitlab_bitbucket', 'GitLab / Bitbucket', 52)
    ) AS x(kind, label, pkg)
    ON CONFLICT (key) DO NOTHING;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'settings_registry'
                  AND column_name = 'editor') THEN
      EXECUTE $q$
        UPDATE public.settings_registry
           SET editor = coalesce(editor, '{}'::jsonb) || jsonb_build_object(
                 'tab', 9, 'tab_key', 'development_release',
                 'section', 'integrations/development_release',
                 'label_en', CASE key WHEN 'integrations.github_inbound' THEN 'GitHub'
                                      WHEN 'integrations.release' THEN 'Release publishing'
                                      ELSE 'GitLab / Bitbucket' END,
                 'label_ar', CASE key WHEN 'integrations.github_inbound' THEN 'جيت هب'
                                      WHEN 'integrations.release' THEN 'نشر الإصدارات'
                                      ELSE 'مستودعات إضافية' END)
         WHERE key IN ('integrations.github_inbound', 'integrations.release',
                       'integrations.gitlab_bitbucket')$q$;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'settings_registry'
                  AND column_name = 'consumers') THEN
      EXECUTE $q$
        UPDATE public.settings_registry
           SET consumers = jsonb_build_array(
                 jsonb_build_object('surface', 'web', 'route', '/settings/integrations/repo-providers'),
                 jsonb_build_object('surface', 'report', 'route', '/reports'),
                 jsonb_build_object('surface', 'mobile', 'route', 'repo-links'))
         WHERE key IN ('integrations.github_inbound', 'integrations.release',
                       'integrations.gitlab_bitbucket')
           AND (consumers IS NULL OR consumers = '[]'::jsonb)$q$;
    END IF;
  END IF;
END $$;

-- One queue: a link change is one pending automation_event_outbox row.
CREATE OR REPLACE FUNCTION public.repo_link_outbox_track()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.github_links; v_payload jsonb; v_key text;
BEGIN
  IF to_regclass('public.automation_event_outbox') IS NULL THEN
    RETURN coalesce(NEW, OLD);
  END IF;
  r := coalesce(NEW, OLD);
  v_payload := jsonb_build_object('repo_id', r.repo_id, 'pr_number', r.pr_number,
    'external_kind', r.external_kind, 'state', r.state,
    'sync_status', r.sync_status, 'task_id', r.task_id,
    'record_register', r.record_register, 'record_id', r.record_id,
    'deleted', TG_OP = 'DELETE');
  v_key := 'repo-link:' || encode(sha256(convert_to(v_payload::text, 'UTF8')), 'hex');
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, status, available_at, updated_at)
  VALUES (v_key, 'repo', 'link_changed', v_payload, 'pending', now(), now())
  ON CONFLICT (dedupe_key) DO UPDATE
    SET status = 'pending', subject = EXCLUDED.subject,
        available_at = now(), processed_at = NULL, updated_at = now();
  RETURN coalesce(NEW, OLD);
END;
$$;
DROP TRIGGER IF EXISTS github_links_outbox_track ON public.github_links;
CREATE TRIGGER github_links_outbox_track
  AFTER INSERT OR UPDATE OR DELETE ON public.github_links
  FOR EACH ROW EXECUTE FUNCTION public.repo_link_outbox_track();

-- Delivery retry / dead-letter state lives on the same one outbox;
-- github_events remains the readable delivery log (no payload/secret copy).
CREATE OR REPLACE FUNCTION public.repo_event_outbox_track()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_status text;
BEGIN
  IF to_regclass('public.automation_event_outbox') IS NULL THEN RETURN NEW; END IF;
  IF NEW.processed THEN v_status := 'done';
  ELSIF NEW.dead_at IS NOT NULL THEN v_status := 'dead';
  ELSIF NEW.attempts > 0 THEN v_status := 'pending';
  ELSE RETURN NEW; END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, status, attempts, available_at,
     last_error, processed_at, updated_at)
  VALUES ('repo-delivery:' || NEW.repo_id::text || ':' || left(NEW.delivery_id, 180),
    'repo', 'delivery_' || v_status,
    jsonb_build_object('repo_id', NEW.repo_id, 'delivery_id', left(NEW.delivery_id, 500),
      'event', NEW.event),
    v_status, NEW.attempts, coalesce(NEW.next_retry_at, now()), NEW.note,
    CASE WHEN v_status IN ('done', 'dead') THEN now() END, now())
  ON CONFLICT (dedupe_key) DO UPDATE
    SET status = EXCLUDED.status, attempts = EXCLUDED.attempts,
        available_at = EXCLUDED.available_at, last_error = EXCLUDED.last_error,
        processed_at = EXCLUDED.processed_at, updated_at = now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS github_events_outbox_track ON public.github_events;
CREATE TRIGGER github_events_outbox_track
  AFTER INSERT OR UPDATE OF processed, attempts, dead_at, next_retry_at
  ON public.github_events
  FOR EACH ROW EXECUTE FUNCTION public.repo_event_outbox_track();

-- Requeue reopens the one outbox row too (same transaction as the log).
CREATE OR REPLACE FUNCTION public.repo_dead_letter_requeue(p_id uuid, p_delivery_id text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_event text; v_payload jsonb;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.calc_require_admin('admin.settings', true);
  UPDATE public.github_events SET attempts = 0, dead_at = NULL, next_retry_at = now()
  WHERE repo_id = p_id AND delivery_id = left(p_delivery_id, 500) AND NOT processed
  RETURNING event, payload INTO v_event, v_payload;
  IF NOT FOUND THEN RAISE EXCEPTION 'wf:not_found:{}'; END IF;
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    INSERT INTO public.automation_event_outbox
      (dedupe_key, source, event, subject, status, attempts, available_at, updated_at)
    VALUES ('repo-delivery:' || p_id::text || ':' || left(p_delivery_id, 180),
      'repo', 'delivery_pending',
      jsonb_build_object('repo_id', p_id, 'delivery_id', left(p_delivery_id, 500),
        'event', v_event),
      'pending', 0, now(), now())
    ON CONFLICT (dedupe_key) DO UPDATE
      SET status = 'pending', attempts = 0, available_at = now(),
          processed_at = NULL, updated_at = now();
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, actor_id)
  VALUES ('repo_dead_letter_requeued', 'github_repo', p_id::text,
    jsonb_build_object('delivery_id', left(p_delivery_id, 500)), p_reason, public.app_actor());
  RETURN jsonb_build_object('requeued', true, 'delivery_id', left(p_delivery_id, 500),
    'event', v_event, 'payload', coalesce(v_payload, '{}'::jsonb));
END;
$$;

-- Complete delete also removes this repository's outbox rows.
CREATE OR REPLACE FUNCTION public.repo_outbox_cleanup()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    DELETE FROM public.automation_event_outbox
     WHERE source = 'repo' AND subject ->> 'repo_id' = OLD.id::text;
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS github_repos_outbox_cleanup ON public.github_repos;
CREATE TRIGGER github_repos_outbox_cleanup
  AFTER DELETE ON public.github_repos
  FOR EACH ROW EXECUTE FUNCTION public.repo_outbox_cleanup();

-- FORCE RLS on the three repository tables (definer doors + seeding only).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['github_repos', 'github_links', 'github_events'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)',
                     t || '_definer', t);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                     AND tablename = t AND policyname = 'rls_seed_write') THEN
      EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    END IF;
  END LOOP;
END $$;
