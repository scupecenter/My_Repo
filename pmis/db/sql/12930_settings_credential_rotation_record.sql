-- 12930_settings_credential_rotation_record: SET-05 tail. The health door
-- (9999999) lists audit rows that carried an unmasked credential; audit rows
-- are append-only and never rewritten, so closure is: rotate the credential
-- in its own settings door, then record the rotation here. The status door
-- subtracts rotations from the health list, so a rotated key leaves the
-- rotate list while the historical audit row stays untouched. A later
-- unmasked row for the same key reopens it (only rows after rotated_at count).
-- Mirror: db/sql/12930_settings_credential_rotation_record.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.settings_credential_rotations (
  key text PRIMARY KEY,
  rotated_at timestamptz NOT NULL DEFAULT now(),
  rotated_by uuid,
  note text NOT NULL DEFAULT '',
  kek_version int
);
ALTER TABLE public.settings_credential_rotations ADD COLUMN IF NOT EXISTS kek_version int;
ALTER TABLE public.settings_credential_rotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings_credential_rotations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS settings_credential_rotations_admin ON public.settings_credential_rotations;
-- Role list filtered to roles that exist (12340 pattern): on a fresh database
-- 12930 replays before sham_migrator and kin are created (CI shard3 job
-- 162125031099: role "sham_migrator" does not exist), and naming the pmis_*
-- alias roles is refused by ARC-04 in carrier #4536. Only the app roles are
-- named here; 99999992_rls_closure_arc08 recreates this policy with the full
-- sham role list once those roles exist in both fresh and upgrade paths, so
-- migrate-both-ways ends identical.
DO $$ DECLARE roles text; BEGIN
  SELECT string_agg(quote_ident(r), ', ') INTO roles
    FROM unnest(ARRAY['sham_app','pmis_app']) AS r
    JOIN pg_roles ON rolname = r;
  IF roles IS NOT NULL THEN
    EXECUTE format('CREATE POLICY settings_credential_rotations_admin ON public.settings_credential_rotations FOR ALL TO %s USING (public.app_actor_is_system_admin()) WITH CHECK (public.app_actor_is_system_admin())', roles);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.settings_credential_rotation_record(p_key text, p_note text DEFAULT '', p_kek_version int DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_key IS NULL OR btrim(p_key) = '' THEN
    RAISE EXCEPTION 'settings key is required' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.settings_credential_rotations (key, rotated_at, rotated_by, note, kek_version)
  VALUES (btrim(p_key), now(), public.app_actor(), coalesce(p_note, ''), p_kek_version)
  ON CONFLICT (key) DO UPDATE
    SET rotated_at = EXCLUDED.rotated_at, rotated_by = EXCLUDED.rotated_by, note = EXCLUDED.note,
        kek_version = coalesce(EXCLUDED.kek_version, public.settings_credential_rotations.kek_version);
  RETURN public.settings_credential_rotation_status();
END $$;

CREATE OR REPLACE FUNCTION public.settings_credential_rotation_status()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE health jsonb; open_rows jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  health := public.settings_credential_rotation_health();
  SELECT coalesce(jsonb_agg(r ORDER BY (r ->> 'audit_id')::bigint), '[]'::jsonb) INTO open_rows
    FROM jsonb_array_elements(coalesce(health -> 'affected_rows', '[]'::jsonb)) r
   WHERE NOT EXISTS (
     SELECT 1 FROM public.settings_credential_rotations rot
      WHERE rot.key = r ->> 'key'
        AND rot.rotated_at >= coalesce((r ->> 'at')::timestamptz, '-infinity'::timestamptz));
  RETURN jsonb_build_object(
    'affected_rows', open_rows,
    'affected_count', jsonb_array_length(open_rows),
    'keys_to_rotate', coalesce((SELECT jsonb_agg(DISTINCT x ->> 'key')
                                  FROM jsonb_array_elements(open_rows) x), '[]'::jsonb),
    'rotated_keys', coalesce((SELECT jsonb_agg(key ORDER BY key)
                                FROM public.settings_credential_rotations), '[]'::jsonb),
    'metadata', coalesce((SELECT jsonb_agg(jsonb_build_object(
                                'name', key, 'status', 'rotated',
                                'kek_version', kek_version, 'last_rotation', rotated_at)
                              ORDER BY key)
                            FROM public.settings_credential_rotations), '[]'::jsonb),
    'action', CASE WHEN jsonb_array_length(open_rows) > 0
                   THEN 'rotate these credentials, then record the rotation; audit rows are append-only'
                   ELSE 'none' END);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.settings_credential_rotation_record(text,text,int)',
    'public.settings_credential_rotation_status()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE ON public.settings_credential_rotations TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'REVOKE ALL ON public.settings_credential_rotations FROM sham_app';
  END IF;
END $$;

-- Data-reset classification (CI shard3 legal-hold on the union head):
-- settings_credential_rotations is SET-05 rotation closure state over the
-- append-only audit rows, configuration like settings_scoped/settings_registry;
-- a reset keeps it (KEEP in docs/ops/data-reset.md).
DO $$
DECLARE def text; anchor text := '''data_reset_marker''';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''settings_credential_rotations''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: keep-list anchor not found';
    END IF;
    EXECUTE replace(def, anchor, anchor || ', ''settings_credential_rotations''');
  END IF;
END $$;

-- ARC-03 catalogue row (carrier #4536 union): when the cat_* catalogue
-- exists, declare the keep decision as a row as well; on a fresh replay
-- 12930 runs before 99999991 creates it, so this is guarded and the
-- data_reset_plan keep-list entry above remains the operative declaration
-- until data_reset_plan reads cat_reset_table.
DO $$
BEGIN
  IF to_regclass('public.cat_reset_table') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert(
      'settings_credential_rotations', 'keep', NULL, NULL, 0, NULL,
      '12930: SET-05 rotation closure state over append-only audit rows; reset keeps it');
  END IF;
END $$;

-- The reset role must hold SELECT and UPDATE on every KEEP table
-- (data_reset_core coverage check; 10961 pattern), for whichever reset
-- roles this install carries (12930 replays before the sham roles exist).
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['sham_reset_owner'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT, UPDATE ON public.settings_credential_rotations TO %I', r);
    END IF;
  END LOOP;
END $$;
