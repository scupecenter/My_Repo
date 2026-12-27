-- 999501_erp_item_mirror (contract 0.15.12316, FT-34): the ERP item-master mirror, off by default.
-- Mirror: apps/api/prisma/migrations/999501_erp_item_mirror/migration.sql (kept identical).
-- Direct activation only: a System Admin enters the ERP base URL and secret in Settings > External
-- integrations (kind `erp`, secret sealed and never returned), tests the connection, and enables it.
-- No environment variable, no code and no restart are needed at the customer. The interval, the
-- per-run item cap, the direction, the conflict policy and the push path ride in the same `erp`
-- config and are applied by every run and by the sync-link doors below: inbound mirrors, outbound
-- pushes the mirror state to push_path, two_way does both; external_wins overwrites a differing
-- row, local_wins keeps the mirror row, manual parks the difference and counts it.
-- erp_items is a copy of external data: RLS forced, no grant; reads through erp_items_json()
-- (admin.settings view), writes through erp_mirror_upsert(jsonb) (the erp_sync job only).
-- The job_registry row is seeded ON like jira_sync: the loop does nothing while the `erp`
-- integration is off, so a registry row never switches an external channel on.
-- Adds no trigger, no role, no permission key.

CREATE TABLE public.erp_items (
  item_code text PRIMARY KEY,
  name text NOT NULL,
  unit text,
  quantity_on_hand numeric,
  erp_updated_at timestamptz NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE public.erp_items OWNER TO pmis_definer;
REVOKE ALL ON public.erp_items FROM PUBLIC;
ALTER TABLE public.erp_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp_items FORCE ROW LEVEL SECURITY;

/** Reads: the mirrored items, by code (admin.settings view). */
CREATE FUNCTION public.erp_items_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE items jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'item_code', i.item_code, 'name', i.name, 'unit', i.unit,
    'quantity_on_hand', i.quantity_on_hand, 'erp_updated_at', i.erp_updated_at, 'synced_at', i.synced_at
  ) ORDER BY i.item_code), '[]'::jsonb) INTO items FROM public.erp_items i;
  RETURN jsonb_build_object('items', items, 'count', jsonb_array_length(items));
END
$$;

/** The status door: mirror count, last sync, connector health inputs from the
 *  recorded erp_sync job_runs (last run, last success, last error, consecutive
 *  failures). admin.settings view; the erp_sync job itself reads it for the
 *  delta watermark. */
CREATE FUNCTION public.erp_sync_info_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int; last_at timestamptz; last_run record; last_ok timestamptz; fails int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'erp_sync' THEN
    PERFORM public.calc_require_admin('admin.settings', false);
  END IF;
  SELECT count(*), max(synced_at) INTO n, last_at FROM public.erp_items;
  SELECT outcome, started_at, finished_at, error INTO last_run
    FROM public.job_runs WHERE name = 'erp_sync' AND outcome <> 'running'
    ORDER BY started_at DESC LIMIT 1;
  SELECT max(finished_at) INTO last_ok FROM public.job_runs
    WHERE name = 'erp_sync' AND outcome = 'ok';
  SELECT count(*) INTO fails FROM public.job_runs j
    WHERE j.name = 'erp_sync' AND j.outcome = 'failed'
      AND (last_ok IS NULL OR j.started_at > last_ok);
  RETURN jsonb_build_object(
    'count', n, 'last_synced_at', last_at,
    'last_run_outcome', last_run.outcome,
    'last_run_at', coalesce(last_run.finished_at, last_run.started_at),
    'last_success_at', last_ok,
    'last_error', CASE WHEN last_run.outcome = 'failed' THEN last_run.error ELSE NULL END,
    'consecutive_failures', coalesce(fails, 0));
END
$$;

/** The sync job write: upsert the items of one fetch. Returns the number of rows written. Not audited row by row; the job_runs row is the record. */
CREATE FUNCTION public.erp_mirror_upsert(p_items jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE e jsonb; n int := 0;
BEGIN
  -- grant-gate: called only by the ERP sync job with the item rows it just read; the tables are read-only to the app role and the sync is off by default
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'erp_sync' THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the ERP sync job writes the item mirror.')); END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN PERFORM public.wf_err('validation_failed'); END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    INSERT INTO public.erp_items (item_code, name, unit, quantity_on_hand, erp_updated_at)
    VALUES (e ->> 'item_code', e ->> 'name', e ->> 'unit', (e ->> 'quantity_on_hand')::numeric, (e ->> 'erp_updated_at')::timestamptz)
    ON CONFLICT (item_code) DO UPDATE SET
      name = EXCLUDED.name, unit = EXCLUDED.unit, quantity_on_hand = EXCLUDED.quantity_on_hand,
      erp_updated_at = EXCLUDED.erp_updated_at, synced_at = clock_timestamp();
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;

/** The sync job apply: the fetched items under the saved conflict policy. Returns the counts and the
 * mirror snapshot (capped) the outbound push sends, so a push never carries a raw fetch that the
 * policy refused. An empty item list writes nothing and only reads the snapshot (outbound-only). */
CREATE FUNCTION public.erp_mirror_apply(p_items jsonb, p_policy text, p_limit int) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE e jsonb; cur public.erp_items%ROWTYPE; v_stored int := 0; v_skipped int := 0; v_conflicts int := 0; v_snapshot jsonb;
BEGIN
  -- grant-gate: called only by the ERP sync job with the item rows it just read; the tables are read-only to the app role and the sync is off by default
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'erp_sync' THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the ERP sync job writes the item mirror.')); END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_policy NOT IN ('manual', 'external_wins', 'local_wins') THEN PERFORM public.wf_err('validation_failed'); END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO cur FROM public.erp_items WHERE item_code = e ->> 'item_code' FOR UPDATE;
    IF NOT FOUND THEN
      INSERT INTO public.erp_items (item_code, name, unit, quantity_on_hand, erp_updated_at)
      VALUES (e ->> 'item_code', e ->> 'name', e ->> 'unit', (e ->> 'quantity_on_hand')::numeric, (e ->> 'erp_updated_at')::timestamptz);
      v_stored := v_stored + 1;
    ELSIF cur.name IS NOT DISTINCT FROM (e ->> 'name')
      AND cur.unit IS NOT DISTINCT FROM (e ->> 'unit')
      AND cur.quantity_on_hand IS NOT DISTINCT FROM (e ->> 'quantity_on_hand')::numeric
      AND cur.erp_updated_at IS NOT DISTINCT FROM (e ->> 'erp_updated_at')::timestamptz THEN
      UPDATE public.erp_items SET synced_at = clock_timestamp() WHERE item_code = cur.item_code;
      v_stored := v_stored + 1;
    ELSIF p_policy = 'external_wins' THEN
      UPDATE public.erp_items SET name = e ->> 'name', unit = e ->> 'unit',
        quantity_on_hand = (e ->> 'quantity_on_hand')::numeric,
        erp_updated_at = (e ->> 'erp_updated_at')::timestamptz, synced_at = clock_timestamp()
      WHERE item_code = cur.item_code;
      v_stored := v_stored + 1;
    ELSIF p_policy = 'local_wins' THEN
      v_skipped := v_skipped + 1;
    ELSE
      -- manual: the difference is parked, never silently applied; the run counts it and the admin
      -- resolves it by choosing external_wins or local_wins in Settings and running again.
      v_conflicts := v_conflicts + 1;
    END IF;
  END LOOP;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'item_code', i.item_code, 'name', i.name, 'unit', i.unit,
      'quantity_on_hand', i.quantity_on_hand, 'erp_updated_at', i.erp_updated_at
    ) ORDER BY i.item_code), '[]'::jsonb) INTO v_snapshot
  FROM (SELECT * FROM public.erp_items ORDER BY item_code LIMIT greatest(1, least(coalesce(p_limit, 100), 500))) i;
  RETURN jsonb_build_object('stored', v_stored, 'skipped', v_skipped, 'conflicts', v_conflicts, 'items', v_snapshot);
END
$$;

-- The saved direction and conflict policy also bind the sync-link doors (4296): an outbound-only
-- integration refuses inbound events, an inbound-only one refuses pushes, and a stale-base inbound
-- event follows the policy instead of always parking. Unset keeps the 4296 behaviour (two_way,
-- manual). CREATE OR REPLACE keeps the owner and grants of both functions.
CREATE OR REPLACE FUNCTION public.sync_event_inbound(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_system text := lower(btrim(COALESCE(p_json->>'system', '')));
  ev public.sync_events%ROWTYPE; link public.sync_links%ROWTYPE; v_status text := 'processed'; v_note text;
  v_direction text; v_policy text;
BEGIN
  -- Door rule: a public inbound sync door runs only as its signed job; the API verifies the webhook signature before calling.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'sync_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sync_inbound job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled(v_system);
  SELECT coalesce(nullif(s.config->>'direction', ''), 'two_way'),
         coalesce(nullif(s.config->>'conflict_policy', ''), 'manual')
    INTO v_direction, v_policy
    FROM public.ext_integration_settings s WHERE s.kind = v_system;
  v_direction := coalesce(v_direction, 'two_way');
  v_policy := coalesce(v_policy, 'manual');
  IF v_direction = 'outbound' THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This integration is outbound only.'));
  END IF;
  INSERT INTO public.sync_events (system, direction, event_type, external_id, dedup_key, payload)
  VALUES (v_system, 'inbound', COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'update'),
          NULLIF(btrim(COALESCE(p_json->>'external_id', '')), ''), btrim(p_json->>'dedup_key'),
          COALESCE(p_json->'payload', '{}'::jsonb))
  ON CONFLICT (dedup_key) DO NOTHING RETURNING * INTO ev;
  IF ev.id IS NULL THEN RETURN jsonb_build_object('duplicate', true); END IF;
  SELECT * INTO link FROM public.sync_links
   WHERE system = v_system AND external_id = btrim(COALESCE(p_json->>'external_id', '')) FOR UPDATE;
  IF NOT FOUND AND NULLIF(btrim(COALESCE(p_json->>'local_id', '')), '') IS NOT NULL
     AND NULLIF(p_json->>'entity_type', '') IS NOT NULL THEN
    INSERT INTO public.sync_links (system, entity_type, local_id, external_id, external_key, payload)
    VALUES (v_system, p_json->>'entity_type', btrim(p_json->>'local_id'),
            btrim(p_json->>'external_id'), NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''),
            COALESCE(p_json->'payload', '{}'::jsonb))
    ON CONFLICT (system, entity_type, local_id) DO UPDATE SET updated_at = now()
    RETURNING * INTO link;
  END IF;
  IF link.id IS NULL THEN
    v_note := 'unlinked: no sync link for this external id';
  ELSIF link.direction = 'outbound' THEN
    v_status := 'conflict';
    v_note := 'this link is outbound only; the inbound event was not applied';
    UPDATE public.sync_links SET status = 'conflict', last_error = v_note, updated_at = now() WHERE id = link.id;
  ELSIF NULLIF(p_json->>'base_version', '') IS NOT NULL AND link.external_version IS NOT NULL
        AND p_json->>'base_version' <> link.external_version AND v_policy = 'manual' THEN
    v_status := 'conflict';
    v_note := 'stale base version; the link needs a manual decision';
    UPDATE public.sync_links SET status = 'conflict', last_error = v_note, updated_at = now() WHERE id = link.id;
  ELSIF NULLIF(p_json->>'base_version', '') IS NOT NULL AND link.external_version IS NOT NULL
        AND p_json->>'base_version' <> link.external_version AND v_policy = 'local_wins' THEN
    v_note := 'stale base version; local wins, the inbound event was not applied';
    UPDATE public.sync_links SET status = 'synced', last_error = NULL, updated_at = now() WHERE id = link.id;
  ELSE
    UPDATE public.sync_links SET status = 'synced', last_error = NULL, last_synced_at = now(),
      external_version = COALESCE(NULLIF(p_json->>'external_version', ''), external_version),
      external_key = COALESCE(NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''), external_key),
      payload = payload || COALESCE(p_json->'payload', '{}'::jsonb), updated_at = now()
      WHERE id = link.id RETURNING * INTO link;
    v_note := 'applied to link ' || link.id::text;
  END IF;
  UPDATE public.sync_events SET status = v_status, note = v_note, link_id = link.id,
    processed_at = now() WHERE id = ev.id RETURNING * INTO ev;
  PERFORM public.ext_audit('sync_event_inbound', 'sync_event', ev.id::text, NULL,
    jsonb_build_object('system', v_system, 'status', v_status, 'external_id', ev.external_id),
    'Inbound sync webhook.');
  RETURN jsonb_build_object('duplicate', false, 'event_id', ev.id, 'status', v_status,
    'note', v_note, 'link_id', link.id);
END $$;

CREATE OR REPLACE FUNCTION public.sync_event_outbound(p_link uuid, p_dedup text, p_payload jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE link public.sync_links%ROWTYPE; ev public.sync_events%ROWTYPE; v_direction text;
BEGIN
  -- 96311 guard kept: this restatement sorts after 96311_erp_scheduled_sync, so it must carry
  -- that patch itself or the signed ext_sync_tick job loses its push door. The scheduled sync
  -- tick (signed job ext_sync_tick, no person) records its pushes here; anyone else still needs
  -- the signed-in System Admin proof.
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_sync_tick' THEN
      RAISE EXCEPTION 'permission denied: this door runs only as the signed ext_sync_tick job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO link FROM public.sync_links WHERE id = p_link FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_require_enabled(link.system);
  SELECT coalesce(nullif(s.config->>'direction', ''), 'two_way') INTO v_direction
    FROM public.ext_integration_settings s WHERE s.kind = link.system;
  IF coalesce(v_direction, 'two_way') = 'inbound' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This integration is inbound only.'));
  END IF;
  IF link.direction = 'inbound' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This link is inbound only.'));
  END IF;
  INSERT INTO public.sync_events (system, direction, event_type, external_id, link_id, dedup_key, status, payload)
  VALUES (link.system, 'outbound', 'push', link.external_id, link.id, p_dedup, 'queued',
          COALESCE(p_payload, '{}'::jsonb))
  RETURNING * INTO ev;
  PERFORM public.ext_audit('sync_event_outbound', 'sync_event', ev.id::text, NULL,
    jsonb_build_object('system', link.system, 'external_id', link.external_id), btrim(p_reason));
  RETURN jsonb_build_object('event_id', ev.id, 'system', link.system, 'external_id', link.external_id,
    'external_key', link.external_key, 'entity_type', link.entity_type, 'local_id', link.local_id,
    'status', ev.status);
END $$;


-- 9633 guard kept: 9633_sso_identity_completion sorts after 96311_erp_scheduled_sync and restates
-- sync_event_mark without the ext_sync_tick branch, so this restatement (999501 sorts after 9633)
-- carries the 9633 definition exactly, plus the signed ext_sync_tick job branch from 96311: the
-- scheduled tick (no person) marks its pushes here; anyone else still needs the System Admin proof.
-- The 9633 enabled/queued checks stay for every caller, the tick included.
CREATE OR REPLACE FUNCTION public.sync_event_mark(p_event uuid, p_status text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev public.sync_events%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_sync_tick' THEN
      RAISE EXCEPTION 'permission denied: this door runs only as the signed ext_sync_tick job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT * INTO ev FROM public.sync_events WHERE id = p_event FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_require_enabled(ev.system);
  IF ev.direction <> 'outbound' OR ev.status <> 'queued' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'Only a queued outbound event can be marked.'));
  END IF;
  UPDATE public.sync_events SET status = p_status, note = p_note, processed_at = now()
   WHERE id = p_event RETURNING * INTO ev;
  IF ev.link_id IS NOT NULL THEN
    UPDATE public.sync_links SET
      status = CASE WHEN p_status = 'sent' THEN 'synced' ELSE 'error' END,
      last_error = CASE WHEN p_status = 'sent' THEN NULL ELSE p_note END,
      last_synced_at = CASE WHEN p_status = 'sent' THEN now() ELSE last_synced_at END,
      updated_at = now() WHERE id = ev.link_id;
  END IF;
  RETURN jsonb_build_object('event_id', ev.id, 'status', ev.status, 'note', ev.note);
END $$;

/** Delete connection (activation card 05): removes the ERP config and sealed secret in one audited write; the item mirror stays. */
CREATE OR REPLACE FUNCTION public.erp_connection_delete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.ext_integration_settings%ROWTYPE; v_deleted boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.ext_integration_settings WHERE kind = 'erp' FOR UPDATE;
  v_deleted := cur.kind IS NOT NULL;
  DELETE FROM public.ext_integration_settings WHERE kind = 'erp';
  PERFORM public.ext_audit('erp_connection_delete', 'ext_integration_setting', 'erp',
    CASE WHEN v_deleted THEN jsonb_build_object('enabled', cur.enabled, 'config', cur.config,
      'has_secret', cur.secret_enc IS NOT NULL) ELSE NULL END,
    jsonb_build_object('deleted', v_deleted), btrim(p_reason));
  RETURN jsonb_build_object('kind', 'erp', 'deleted', v_deleted, 'enabled', false,
    'config', '{}'::jsonb, 'has_secret', false);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['erp_items_json()', 'erp_sync_info_json()', 'erp_mirror_upsert(jsonb)', 'erp_mirror_apply(jsonb, text, int)', 'erp_connection_delete(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- The data reset (0152) refuses a table without a decision; the mirror is a cache of external data and goes with the sites part, the site_weather
-- decision of 5067. data_reset_plan() and data_reset_core() are accumulating functions: patched in place and idempotently (0887 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''erp_items''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the site_weather row was not found'; END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''erp_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''erp_items''' IN def) = 0 THEN
    IF position('''site_weather''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the site_weather anchor was not found'; END IF;
    def := replace(def, '''site_weather'', ', '''site_weather'', ''erp_items'', ');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, DELETE ON public.erp_items TO pmis_reset_owner;

INSERT INTO job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('erp_sync', 'ERP item mirror sync', 'مزامنة مرآة أصناف ERP', 'hourly', true)
ON CONFLICT (code) DO NOTHING;

-- The Integration ops menu entry (web NAV_SIDE key `integration`, group data) joins the catalogue like every other screen.
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES ('integration', 'data', 95, '999501')
ON CONFLICT (key) DO NOTHING;
