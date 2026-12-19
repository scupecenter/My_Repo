-- 10300_pmo_pack_versions: version register and archive for scheduled PMO packs (C1-9).
-- Mirror: db/sql/10300_pmo_pack_versions.sql (kept identical to prisma/migrations/10300_pmo_pack_versions/migration.sql).
--
-- WHAT THIS CHANGES. Every scheduled pack run records one immutable version (a number, an as-of date and the
-- snapshot as it was), so any two versions can be compared and any past pack can be opened and re-sent as it was.
--   1. Table pmo_pack_versions: one row per pack version (pack_key + version_no unique). Written only by
--      pmo_pack_version_record(); never updated (trigger). Read by pmo_pack_versions_json(), pmo_pack_version_diff()
--      and pmo_pack_archive_json().
--   2. pmo_pack_version_record(): assigns the next version number, enforces the per-pack version cap
--      (reports.pack_versions_per_pack, default 12) and the archive retention
--      (reports.pack_archive_retention_days, default 365) by deleting the oldest versions past either limit,
--      and audits the record and any purge in audit_log.
--   3. pmo_pack_version_diff(): the numeric leaf differences between two versions of one pack (value before/after,
--      change and percent change, ordered by size), flagging a change as major at or above
--      reports.pack_major_change_threshold_pct (default 10).
--   4. pmo_pack_archive_json(): the browseable archive of past packs (portfolio/project scope, kind, date range,
--      text search) over the version register.
--   5. Settings keys seeded: reports.pack_versions_per_pack (12), reports.pack_compare_enabled (false),
--      reports.pack_archive_retention_days (365), reports.pack_major_change_threshold_pct (10),
--      reports.pack_resend_enabled (false). No other table, grant, role or permission change.
-- The delivery log of the report schedules (R1-1) and the run snapshots (R1-3) do not exist on main yet; the
-- archive reads this register, and joins those rows when they land (same pack_key, same as-of date).

CREATE TABLE IF NOT EXISTS public.pmo_pack_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pack_key    text NOT NULL,
  version_no  integer NOT NULL CHECK (version_no >= 1),
  as_of       date NOT NULL,
  scope       text NOT NULL DEFAULT 'portfolio',
  scope_ref   text,
  kind        text NOT NULL DEFAULT 'weekly',
  format      text NOT NULL DEFAULT 'xlsx' CHECK (format IN ('xlsx', 'pdf')),
  owner_id    uuid,
  snapshot    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by  uuid,
  created_at  timestamptz(6) NOT NULL DEFAULT now(),
  CONSTRAINT pmo_pack_versions_pack_version_uniq UNIQUE (pack_key, version_no)
);
CREATE INDEX IF NOT EXISTS pmo_pack_versions_pack_created_idx ON public.pmo_pack_versions (pack_key, created_at DESC);
CREATE INDEX IF NOT EXISTS pmo_pack_versions_archive_idx ON public.pmo_pack_versions (scope, kind, as_of DESC);

ALTER TABLE public.pmo_pack_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_pack_versions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pmo_pack_versions_read ON public.pmo_pack_versions;
CREATE POLICY pmo_pack_versions_read ON public.pmo_pack_versions FOR SELECT TO pmis_definer, pmis_app USING (true);
DROP POLICY IF EXISTS rls_seed_write ON public.pmo_pack_versions;
CREATE POLICY rls_seed_write ON public.pmo_pack_versions FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_pack_versions TO pmis_definer;
GRANT SELECT ON public.pmo_pack_versions TO pmis_app;

-- Immutable versions: a recorded version is never changed in place; a new run records a new version.
CREATE OR REPLACE FUNCTION public.pmo_pack_versions_no_update()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'pmo_pack_version is immutable: record a new version instead';
END;
$$;
DROP TRIGGER IF EXISTS pmo_pack_versions_no_update_trg ON public.pmo_pack_versions;
CREATE TRIGGER pmo_pack_versions_no_update_trg
  BEFORE UPDATE ON public.pmo_pack_versions
  FOR EACH ROW EXECUTE FUNCTION public.pmo_pack_versions_no_update();

-- The settings this register reads, with their defaults when a key was never saved.
CREATE OR REPLACE FUNCTION public.pmo_pack_setting_int(p_key text, p_default integer)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(NULLIF((SELECT value #>> '{}' FROM public.settings WHERE key = p_key), '')::integer, p_default);
$$;
CREATE OR REPLACE FUNCTION public.pmo_pack_setting_bool(p_key text, p_default boolean)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(NULLIF((SELECT value #>> '{}' FROM public.settings WHERE key = p_key), '')::boolean, p_default);
$$;
REVOKE ALL ON FUNCTION public.pmo_pack_setting_int(text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pmo_pack_setting_bool(text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pmo_pack_setting_int(text, integer) TO pmis_definer, pmis_app;
GRANT EXECUTE ON FUNCTION public.pmo_pack_setting_bool(text, boolean) TO pmis_definer, pmis_app;

CREATE OR REPLACE FUNCTION public.pmo_pack_version_record(
  p_pack_key text, p_as_of date, p_scope text, p_scope_ref text, p_kind text,
  p_format text, p_owner_id uuid, p_snapshot jsonb, p_actor uuid
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_no integer;
  v_id uuid;
  v_cap integer := public.pmo_pack_setting_int('reports.pack_versions_per_pack', 12);
  v_ret integer := public.pmo_pack_setting_int('reports.pack_archive_retention_days', 365);
  v_purged integer := 0;
  v_row jsonb;
BEGIN
  IF p_pack_key IS NULL OR btrim(p_pack_key) = '' THEN RAISE EXCEPTION 'pmo_pack_version_record: pack_key is required'; END IF;
  IF p_snapshot IS NULL THEN RAISE EXCEPTION 'pmo_pack_version_record: snapshot is required'; END IF;
  IF p_format NOT IN ('xlsx', 'pdf') THEN RAISE EXCEPTION 'pmo_pack_version_record: format must be xlsx or pdf'; END IF;
  SELECT COALESCE(MAX(version_no), 0) + 1 INTO v_no FROM public.pmo_pack_versions WHERE pack_key = p_pack_key;
  INSERT INTO public.pmo_pack_versions (pack_key, version_no, as_of, scope, scope_ref, kind, format, owner_id, snapshot, created_by)
    VALUES (p_pack_key, v_no, p_as_of, COALESCE(p_scope, 'portfolio'), p_scope_ref, COALESCE(p_kind, 'weekly'), p_format, p_owner_id, p_snapshot, p_actor)
    RETURNING id INTO v_id;
  -- Retention: drop versions older than the retention window and any past the per-pack cap, keeping the new one.
  WITH gone AS (
    DELETE FROM public.pmo_pack_versions
    WHERE pack_key = p_pack_key AND id <> v_id
      AND (created_at < now() - (v_ret || ' days')::interval
        OR id IN (SELECT id FROM public.pmo_pack_versions WHERE pack_key = p_pack_key AND id <> v_id
                  ORDER BY version_no DESC OFFSET GREATEST(v_cap - 1, 0)))
    RETURNING id
  ) SELECT count(*)::integer INTO v_purged FROM gone;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after)
    VALUES ('pmo_pack_version_record', 'pmo_pack_version', v_id::text, p_actor,
            jsonb_build_object('pack_key', p_pack_key, 'version_no', v_no, 'as_of', p_as_of, 'purged', v_purged));
  IF v_purged > 0 THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after)
      VALUES ('pmo_pack_version_purge', 'pmo_pack_version', v_id::text, p_actor,
              jsonb_build_object('pack_key', p_pack_key, 'purged', v_purged, 'retention_days', v_ret, 'versions_per_pack', v_cap));
  END IF;
  SELECT jsonb_build_object('id', id, 'pack_key', pack_key, 'version_no', version_no, 'as_of', as_of,
          'scope', scope, 'scope_ref', scope_ref, 'kind', kind, 'format', format,
          'owner_id', owner_id, 'created_at', created_at)
    INTO v_row FROM public.pmo_pack_versions WHERE id = v_id;
  RETURN v_row;
END;
$$;
REVOKE ALL ON FUNCTION public.pmo_pack_version_record(text, date, text, text, text, text, uuid, jsonb, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pmo_pack_version_record(text, date, text, text, text, text, uuid, jsonb, uuid) TO pmis_definer, pmis_app;

CREATE OR REPLACE FUNCTION public.pmo_pack_versions_json(p_pack_key text, p_limit integer DEFAULT 50)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('pack_key', p_pack_key, 'versions',
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'version_no', version_no, 'as_of', as_of,
        'scope', scope, 'scope_ref', scope_ref, 'kind', kind, 'format', format, 'created_at', created_at)
        ORDER BY version_no DESC)
      FROM (SELECT * FROM public.pmo_pack_versions WHERE pack_key = p_pack_key ORDER BY version_no DESC LIMIT LEAST(GREATEST(p_limit, 1), 200)) s),
      '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.pmo_pack_versions_json(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pmo_pack_versions_json(text, integer) TO pmis_definer, pmis_app;

CREATE OR REPLACE FUNCTION public.pmo_pack_version_json(p_pack_key text, p_version integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', id, 'pack_key', pack_key, 'version_no', version_no, 'as_of', as_of,
      'scope', scope, 'scope_ref', scope_ref, 'kind', kind, 'format', format,
      'owner_id', owner_id, 'snapshot', snapshot, 'created_at', created_at)
    FROM public.pmo_pack_versions WHERE pack_key = p_pack_key AND version_no = p_version;
$$;
REVOKE ALL ON FUNCTION public.pmo_pack_version_json(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pmo_pack_version_json(text, integer) TO pmis_definer, pmis_app;

-- Numeric leaf differences between two versions, deepest change first. A leaf is a top-level number or a number
-- inside one level of object (the shape pack snapshots use: kpis and sections of numbers).
CREATE OR REPLACE FUNCTION public.pmo_pack_version_diff(p_pack_key text, p_a integer, p_b integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_sa jsonb; v_sb jsonb; v_aa date; v_ab date;
  v_threshold numeric := public.pmo_pack_setting_int('reports.pack_major_change_threshold_pct', 10)::numeric;
  v_changes jsonb := '[]'::jsonb;
  r record;
BEGIN
  SELECT snapshot, as_of INTO v_sa, v_aa FROM public.pmo_pack_versions WHERE pack_key = p_pack_key AND version_no = p_a;
  IF v_sa IS NULL THEN RAISE EXCEPTION 'pmo_pack_version_diff: version % of pack % does not exist', p_a, p_pack_key; END IF;
  SELECT snapshot, as_of INTO v_sb, v_ab FROM public.pmo_pack_versions WHERE pack_key = p_pack_key AND version_no = p_b;
  IF v_sb IS NULL THEN RAISE EXCEPTION 'pmo_pack_version_diff: version % of pack % does not exist', p_b, p_pack_key; END IF;
  FOR r IN
    WITH leaves AS (
      SELECT k AS path, (v_sa ->> k)::numeric AS a, (v_sb ->> k)::numeric AS b
        FROM (SELECT jsonb_object_keys(v_sa) AS k) keys
        WHERE jsonb_typeof(v_sa -> k) = 'number' AND jsonb_typeof(v_sb -> k) = 'number'
      UNION ALL
      SELECT k || '.' || k2 AS path, ((v_sa -> k) ->> k2)::numeric AS a, ((v_sb -> k) ->> k2)::numeric AS b
        FROM (SELECT jsonb_object_keys(v_sa) AS k) keys
        JOIN LATERAL (SELECT jsonb_object_keys(CASE WHEN jsonb_typeof(v_sa -> k) = 'object' THEN v_sa -> k ELSE '{}'::jsonb END) AS k2) keys2 ON true
        WHERE jsonb_typeof(v_sa -> k) = 'object' AND jsonb_typeof(v_sb -> k) = 'object'
          AND jsonb_typeof((v_sa -> k) -> k2) = 'number' AND jsonb_typeof((v_sb -> k) -> k2) = 'number'
    )
    SELECT path, a, b, (b - a) AS change,
      CASE WHEN a = 0 THEN NULL ELSE ROUND((b - a) / NULLIF(ABS(a), 0) * 100, 2) END AS pct
      FROM leaves WHERE a IS DISTINCT FROM b
  LOOP
    v_changes := v_changes || jsonb_build_array(jsonb_build_object('path', r.path, 'before', r.a, 'after', r.b,
      'change', r.change, 'pct_change', r.pct, 'major', r.pct IS NOT NULL AND ABS(r.pct) >= v_threshold));
  END LOOP;
  SELECT jsonb_agg(x ORDER BY COALESCE(ABS((x ->> 'pct_change')::numeric), 0) DESC) INTO v_changes
    FROM jsonb_array_elements(v_changes) x;
  RETURN jsonb_build_object('pack_key', p_pack_key, 'version_a', p_a, 'version_b', p_b,
    'as_of_a', v_aa, 'as_of_b', v_ab, 'major_threshold_pct', v_threshold,
    'changes', COALESCE(v_changes, '[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.pmo_pack_version_diff(text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pmo_pack_version_diff(text, integer, integer) TO pmis_definer, pmis_app;

CREATE OR REPLACE FUNCTION public.pmo_pack_archive_json(
  p_scope text DEFAULT NULL, p_kind text DEFAULT NULL,
  p_from date DEFAULT NULL, p_to date DEFAULT NULL,
  p_search text DEFAULT NULL, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0
)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH filtered AS (
    SELECT * FROM public.pmo_pack_versions
    WHERE (p_scope IS NULL OR scope = p_scope)
      AND (p_kind IS NULL OR kind = p_kind)
      AND (p_from IS NULL OR as_of >= p_from)
      AND (p_to IS NULL OR as_of <= p_to)
      AND (p_search IS NULL OR btrim(p_search) = ''
        OR pack_key ILIKE '%' || p_search || '%' OR COALESCE(scope_ref, '') ILIKE '%' || p_search || '%')
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM filtered),
    'resend_enabled', public.pmo_pack_setting_bool('reports.pack_resend_enabled', false),
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'pack_key', pack_key, 'version_no', version_no,
        'as_of', as_of, 'scope', scope, 'scope_ref', scope_ref, 'kind', kind, 'format', format, 'created_at', created_at)
        ORDER BY as_of DESC, version_no DESC)
      FROM (SELECT * FROM filtered ORDER BY as_of DESC, version_no DESC LIMIT LEAST(GREATEST(p_limit, 1), 200) OFFSET GREATEST(p_offset, 0)) s),
      '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.pmo_pack_archive_json(text, text, date, date, text, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pmo_pack_archive_json(text, text, date, date, text, integer, integer) TO pmis_definer, pmis_app;

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('reports.pack_versions_per_pack', '12'::jsonb, 'Versions kept per scheduled pack; older versions are purged when a new one is recorded.', now()),
  ('reports.pack_compare_enabled', 'false'::jsonb, 'Version comparison between two pack versions is available.', now()),
  ('reports.pack_archive_retention_days', '365'::jsonb, 'Days a pack version stays in the archive before it is purged.', now()),
  ('reports.pack_major_change_threshold_pct', '10'::jsonb, 'Percent change between two consecutive packs that notifies the portfolio board.', now()),
  ('reports.pack_resend_enabled', 'false'::jsonb, 'An archived pack can be re-sent to its recipients.', now())
ON CONFLICT (key) DO NOTHING;
