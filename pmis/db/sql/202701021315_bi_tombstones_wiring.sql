-- ---------------------------------------------------------------------------------------------------------------------
-- 202701021315_bi_tombstones_wiring: wires the tombstone table of 1842 into production (docs/spec/bi-feed-sync.md).
-- Mirror: db/sql/202701021315_bi_tombstones_wiring.sql (kept identical to prisma/migrations/202701021315_bi_tombstones_wiring/migration.sql).
-- 1842 created bi_tombstones, bi_tombstone_record() (signed job bi_feed) and bi_tombstones_read() (caller RLS), but no
-- source listed a <key>__deletes companion, nothing recorded a deletion, and there was no setting, admin view or
-- housekeeping. This migration adds exactly that missing wiring, on the existing table only:
-- 1. Setting integrations.bi_tombstones {enabled:true, retention_days:0}: recording is on by default so deletions are
--    already known when the feed (1701, off by default) is switched on; retention_days 0 keeps tombstones forever,
--    a positive value lets the daily bi_tombstones job purge older rows. One audited door, System Admin only,
--    reason and If-Match version, declared guarded in the central settings registry (99999981).
-- 2. bi_tombstones_admin_list(dataset?, limit, offset): the System Admin view behind Settings > Data > BI feed;
--    FORCE RLS still applies through the caller's region context, counts ride the same read.
-- 3. A delete trigger on sites records pmo_portfolio tombstones (row_key = the site id the feed serves, region of
--    the site) while recording is enabled; it never raises into the deleting transaction.
-- 4. bi_tombstones_purge(): the daily housekeeping door, signed job bi_tombstones only; deletes rows older than
--    retention_days (nothing while it is 0) and answers how many went. Job registry code bi_tombstones, daily.
-- No new table, no view, no permission key, no role. Function EXECUTE follows the 1701 convention: owner
-- sham_definer, revoked from PUBLIC, granted to sham_app only where the API calls it.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON bi_tombstones TO sham_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('integrations.bi_tombstones', '{"enabled": true, "retention_days": 0}'::jsonb,
        'BI feed tombstones (202701021315): deletion recording for the feed companions; retention_days 0 keeps them forever. Changed only through bi_tombstones_settings_save.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION bi_tombstones_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; en boolean := true; rd int := 0;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'integrations.bi_tombstones';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  IF jsonb_typeof(v -> 'enabled') = 'boolean' THEN en := (v ->> 'enabled')::boolean; END IF;
  IF jsonb_typeof(v -> 'retention_days') = 'number' AND (v ->> 'retention_days') ~ '^[0-9]{1,9}$' THEN rd := (v ->> 'retention_days')::int; END IF;
  RETURN jsonb_build_object('enabled', en, 'retention_days', rd);
END $$;

CREATE OR REPLACE FUNCTION bi_tombstones_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.bi_tombstones_cfg();
BEGIN
  PERFORM public.bi_feed_require_admin();
  SELECT * INTO s FROM public.settings WHERE key = 'integrations.bi_tombstones';
  RETURN jsonb_build_object('enabled', c -> 'enabled', 'retention_days', c -> 'retention_days',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('integrations.bi_tombstones'), 'can_edit', true);
END $$;

CREATE OR REPLACE FUNCTION bi_tombstones_settings_save(p_enabled boolean, p_retention_days integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.bi_feed_require_admin();
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether tombstone recording is on.'); END IF;
  IF p_retention_days IS NULL OR p_retention_days < 0 THEN PERFORM public.wfe_err1('/retention_days', 'invalid', 'retention_days is 0 (keep forever) or a positive number of days.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('integrations.bi_tombstones', '{"enabled": true, "retention_days": 0}'::jsonb,
          'BI feed tombstones (202701021315): deletion recording for the feed companions; retention_days 0 keeps them forever. Changed only through bi_tombstones_settings_save.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'integrations.bi_tombstones' FOR UPDATE;
  cur := public.bi_tombstones_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled AND (cur ->> 'retention_days')::int = p_retention_days THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the BI tombstone settings in force.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'retention_days', p_retention_days),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'integrations.bi_tombstones';
  res := public.bi_tombstones_state();
  PERFORM public.log_audit_write('bi_tombstones_update', 'setting', 'integrations.bi_tombstones',
    jsonb_build_object('enabled', cur -> 'enabled', 'retention_days', cur -> 'retention_days', 'version', cur -> 'version'),
    jsonb_build_object('enabled', res -> 'enabled', 'retention_days', res -> 'retention_days', 'version', res -> 'version'), btrim(p_reason));
  RETURN res;
END $$;

-- The admin view: one page of tombstones (newest first) plus the per-dataset counts, under the caller's region RLS.
CREATE OR REPLACE FUNCTION bi_tombstones_admin_list(p_dataset text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 50), 1), 500); off int := greatest(coalesce(p_offset, 0), 0);
BEGIN
  PERFORM public.bi_feed_require_admin();
  IF p_dataset IS NOT NULL AND p_dataset !~ '^[a-z][a-z0-9_.:-]{0,79}$' THEN
    PERFORM public.wfe_err1('/dataset', 'invalid', 'A dataset key, or none for every dataset.');
  END IF;
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.bi_tombstones t WHERE p_dataset IS NULL OR t.dataset = p_dataset),
    'limit', lim, 'offset', off,
    'items', coalesce((SELECT jsonb_agg(x ORDER BY x.deleted_at DESC, x.id DESC) FROM (
        SELECT t.id, t.dataset, t.row_key, t.is_global, t.region_id, t.deleted_at
          FROM public.bi_tombstones t
         WHERE p_dataset IS NULL OR t.dataset = p_dataset
         ORDER BY t.deleted_at DESC, t.id DESC
         LIMIT lim OFFSET off) x), '[]'::jsonb),
    'counts', coalesce((SELECT jsonb_agg(c ORDER BY c.dataset) FROM (
        SELECT t.dataset, count(*)::bigint AS n, min(t.deleted_at) AS oldest, max(t.deleted_at) AS newest
          FROM public.bi_tombstones t GROUP BY t.dataset) c), '[]'::jsonb));
END $$;

-- The recording trigger: a deleted site leaves a pmo_portfolio tombstone with the site's region, while recording
-- is enabled. It never raises into the deleting transaction; a failure is a warning, exactly as 1842 promised.
CREATE OR REPLACE FUNCTION bi_tombstone_site_deleted() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- grant-gate: trigger-only function, no direct caller; EXECUTE is revoked from PUBLIC and the app role below.
  BEGIN
    IF (public.bi_tombstones_cfg() ->> 'enabled')::boolean AND OLD.region_id BETWEEN 1 AND 99 THEN
      INSERT INTO public.bi_tombstones (dataset, row_key, is_global, region_id)
      VALUES ('pmo_portfolio', OLD.id::text, false, OLD.region_id)
      ON CONFLICT (dataset, row_key) DO UPDATE SET deleted_at = clock_timestamp(), is_global = EXCLUDED.is_global, region_id = EXCLUDED.region_id;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'bi tombstone for deleted site % was not recorded: %', OLD.id, SQLERRM;
  END;
  RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS bi_tombstone_site_deleted ON sites;
CREATE TRIGGER bi_tombstone_site_deleted AFTER DELETE ON sites
  FOR EACH ROW EXECUTE FUNCTION bi_tombstone_site_deleted();

-- The housekeeping door: only the signed bi_tombstones job, only past the retention the admin set.
CREATE OR REPLACE FUNCTION bi_tombstones_purge() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rd int := (public.bi_tombstones_cfg() ->> 'retention_days')::int; n int := 0;
BEGIN
  -- grant-gate: the signed bi_tombstones job only, checked by name immediately below.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'bi_tombstones' THEN
    RAISE EXCEPTION 'not the bi_tombstones job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF rd > 0 THEN
    DELETE FROM public.bi_tombstones WHERE deleted_at < clock_timestamp() - make_interval(days => rd);
    GET DIAGNOSTICS n = ROW_COUNT;
  END IF;
  RETURN n;
END $$;

INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('bi_tombstones', 'BI feed tombstone retention', 'احتفاظ علامات حذف تغذية BI', 'daily')
ON CONFLICT (code) DO NOTHING;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['bi_tombstones_cfg()', 'bi_tombstones_state()',
      'bi_tombstones_settings_save(boolean,integer,text,integer)',
      'bi_tombstones_admin_list(text,integer,integer)', 'bi_tombstone_site_deleted()',
      'bi_tombstones_purge()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION bi_tombstones_state(),
      bi_tombstones_settings_save(boolean, integer, text, integer),
      bi_tombstones_admin_list(text, integer, integer),
      bi_tombstones_purge() TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('bi_tombstones_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'integrations.bi_tombstones', 'enabled', true, 'retention_days', 0,
          'read', jsonb_build_array('bi_tombstones_state', 'bi_tombstones_admin_list'),
          'write', jsonb_build_array('bi_tombstones_settings_save', 'bi_tombstone_site_deleted', 'bi_tombstones_purge'),
          'dataset', 'pmo_portfolio', 'job', 'bi_tombstones'),
        'BI tombstones wiring (202701021315): companion recording on site delete, admin view, retention purge; recording on, kept forever by default.');

-- Declared in the central settings registry (9639, guarded by 99999981) so completeness stays empty:
-- complete seed default, owner door, screen and consumers.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers, guarded) VALUES
  ('integrations.bi_tombstones', 'integrations', 'object', '{"enabled": true, "retention_days": 0}'::jsonb,
   'bi_tombstones_settings_save', '/settings/bi',
   'BI feed tombstones (202701021315): deletion recording for the feed companions; retention_days 0 keeps them forever. Changed only through bi_tombstones_settings_save.',
   'BI tombstones wiring (202701021315): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","retention_days"]}'::jsonb,
   '{"control":"json","section":"bi","label_en":"BI feed tombstones","label_ar":"علامات حذف تغذية BI","order":110}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/bi","en":"BI feed settings screen","ar":"شاشة إعدادات تغذية BI"},{"surface":"job","route":"bi_tombstones","en":"Daily tombstone retention purge","ar":"تنقية يومية لاحتفاظ علامات الحذف"}]'::jsonb,
   true)
ON CONFLICT (key) DO NOTHING;
