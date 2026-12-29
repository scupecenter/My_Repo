-- 999506_updater_audit_completion (#3345 audit): one outbox, full delete, FORCE RLS.
-- Mirror: db/sql/999506_updater_audit_completion.sql (identical).

/** Updater delivery log/DLQ on the one automation_event_outbox. */
CREATE OR REPLACE FUNCTION public.updater_outbox_record(
  p_event text, p_dedupe text, p_status text, p_attempt int, p_error text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid;
BEGIN
  IF p_status NOT IN ('pending', 'done', 'dead') THEN PERFORM public.wf_err('validation_failed'); END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts, last_error,
     available_at, processed_at)
  VALUES (left(p_dedupe, 240), 'updater_support', left(p_event, 120),
    jsonb_build_object('attempt', p_attempt),
    public.automation_event_subject_key('updater_support', p_event, '{}'::jsonb),
    p_status, greatest(0, p_attempt), left(p_error, 500),
    CASE WHEN p_status = 'pending'
      THEN clock_timestamp() + make_interval(secs => least(3600, 30 * power(2, greatest(0, p_attempt - 1))::int))
      ELSE clock_timestamp() END,
    CASE WHEN p_status IN ('done', 'dead') THEN clock_timestamp() ELSE NULL END)
  ON CONFLICT (dedupe_key) DO UPDATE SET status = EXCLUDED.status,
    attempts = EXCLUDED.attempts, last_error = EXCLUDED.last_error,
    available_at = EXCLUDED.available_at, processed_at = EXCLUDED.processed_at,
    updated_at = clock_timestamp()
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'status', p_status, 'outbox', 'automation_event_outbox');
END
$$;

/** Full delete: removes the updater.feed setting row itself. The remote
 * catalog row is deleted only through admin_delete_marketplace_setting. */
CREATE OR REPLACE FUNCTION public.updater_settings_delete(p_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_deleted int;
BEGIN
  IF p_key <> 'updater.feed' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  DELETE FROM public.settings WHERE key = p_key;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  DELETE FROM public.automation_event_outbox WHERE source = 'updater_support';
  PERFORM public.log_audit_write('updater_delete', 'setting', p_key,
    '{}'::jsonb, jsonb_build_object('rows_deleted', v_deleted), btrim(p_reason));
  RETURN jsonb_build_object('key', p_key, 'deleted', true, 'rows_deleted', v_deleted);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['updater_outbox_record(text,text,text,integer,text)',
                           'updater_settings_delete(text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.updater_outbox_record(text,text,text,integer,text),
      public.updater_settings_delete(text,text) TO pmis_app;
  END IF;
END $$;

ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;

/** Incoming FKs for installed packages: the settings registry stays the
 *  owner, this link table gives real foreign keys into register_definitions,
 *  users and marketplace_releases (never a parallel package store). */
CREATE TABLE IF NOT EXISTS public.marketplace_package_links (
  package_key  text PRIMARY KEY CHECK (package_key ~ '^[a-z][a-z0-9_-]{1,60}$'),
  register_key text REFERENCES public.register_definitions (register_key) ON UPDATE CASCADE ON DELETE SET NULL,
  installed_by uuid REFERENCES public.users (id) ON UPDATE CASCADE ON DELETE SET NULL,
  release_id   uuid REFERENCES public.marketplace_releases (id) ON UPDATE CASCADE ON DELETE SET NULL,
  version      text,
  enabled      boolean NOT NULL DEFAULT false,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS marketplace_package_links_register
  ON public.marketplace_package_links (register_key);
CREATE INDEX IF NOT EXISTS marketplace_package_links_release
  ON public.marketplace_package_links (release_id);
ALTER TABLE public.marketplace_package_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.marketplace_package_links FORCE ROW LEVEL SECURITY;

/** Sync links from the registry items; unknown register keys link as NULL
 *  (the FK is never violated) and removed packages lose their link row. */
CREATE OR REPLACE FUNCTION public.marketplace_package_links_sync(p_items jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE item jsonb; v_count int := 0;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN PERFORM public.wf_err('validation_failed'); END IF;
  DELETE FROM public.marketplace_package_links l
   WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x WHERE x ->> 'key' = l.package_key);
  FOR item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    INSERT INTO public.marketplace_package_links
      (package_key, register_key, installed_by, release_id, version, enabled, updated_at)
    VALUES (
      item ->> 'key',
      (SELECT register_key FROM public.register_definitions WHERE register_key = item ->> 'register_key'),
      public.app_actor(),
      (SELECT id FROM public.marketplace_releases
        WHERE card_key = 'package:' || (item ->> 'key') AND version = item ->> 'version'
        ORDER BY released_at DESC LIMIT 1),
      item ->> 'version',
      coalesce((item ->> 'enabled')::boolean, false),
      clock_timestamp())
    ON CONFLICT (package_key) DO UPDATE SET
      register_key = EXCLUDED.register_key,
      installed_by = coalesce(public.marketplace_package_links.installed_by, EXCLUDED.installed_by),
      release_id = EXCLUDED.release_id,
      version = EXCLUDED.version,
      enabled = EXCLUDED.enabled,
      updated_at = EXCLUDED.updated_at;
    v_count := v_count + 1;
  END LOOP;
  RETURN jsonb_build_object('links', v_count);
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.marketplace_package_links_sync(jsonb) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.marketplace_package_links_sync(jsonb) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.marketplace_package_links_sync(jsonb) TO pmis_app;
    GRANT SELECT ON public.marketplace_package_links TO pmis_app;
  END IF;
END $$;

/** Data-reset classification: installed-package links are configuration and
 *  audit evidence like marketplace_releases/requests, so a project data
 *  reset KEEPS marketplace_package_links (docs/ops/data-reset.md). */
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''marketplace_package_links''' IN def) = 0 THEN
    IF position('''marketplace_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: marketplace_requests anchor was not found'; END IF;
    def := replace(def, '''marketplace_requests''', '''marketplace_requests'', ''marketplace_package_links''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.marketplace_package_links TO pmis_reset_owner;
