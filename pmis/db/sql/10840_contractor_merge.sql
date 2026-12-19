-- 10840 (data intake, contractor merge, contract 0.15.10840): merge a duplicate contractor into the one that stays, the way 0823 does for sites. Depends on 0935 (merge_allowed) and 0930.
--
-- Nothing is deleted. The duplicate contractor is hidden (is_active = false) and points at the one that stays (merged_into_party_id, merged_at, merged_by); its row and name stay,
-- so old references keep resolving. Every column that references external_parties(id) is found from the database catalog (contractor_merge_refs), so a register added later is
-- covered without a code change; the rows of the duplicate in those columns move to the contractor that stays in one transaction. The entity aliases that meant the duplicate now mean
-- the one that stays. A merge needs two chosen contractors and a reason, and is audited with the counts.
--   * contractor_merge_preview(keep, dup): read only. The tables and the number of rows that would move, the aliases that would move, and the conflicts that make the merge refuse
--     (same contractor, either one hidden, a different type, a table that holds one row per contractor and has a row for both, a column the merge may not update).
--   * admin_merge_contractors(keep, dup, reason): the same door as the site merge (merge_allowed(): the System Admin, or a templates edit holder while imports.merge allows it).
--     A unique key that the move would break (a team name both contractors use, for example) refuses the whole merge and names the table; nothing is half moved.
--   * contractor_merge_log(): who merged which contractor into which, and when.
-- Duplicate-merge threshold settings (imports.duplicate_merge, off by default): {enabled:false, similarity_threshold:0.9, candidate_threshold:0.4,
-- require_preview:true, require_reason:true}. While enabled, a pair at or above similarity_threshold is suggested for merge and the match engine
-- offers contractor candidates at or above candidate_threshold (instead of the fixed 0.4); while off, nothing is auto-suggested and the fixed
-- 0.4 candidate floor stays. The manual merge below is always available to the same door, whatever the thresholds say; the thresholds govern
-- suggestion only, never permission. require_preview / require_reason govern the merge flow (preview first / a reason on the merge).
--   * duplicate_merge_settings_json(): the settings, for the people who may merge.
--   * admin_set_duplicate_merge_settings(cfg, reason, version): merge_allowed + reason + If-Match version, audited.
-- Names written as text inside register rows (not as a reference) are not rewritten; the aliases cover the next import. No permission key is added, the rights are only read.
ALTER TABLE external_parties ADD COLUMN IF NOT EXISTS merged_into_party_id uuid REFERENCES external_parties (id);
ALTER TABLE external_parties ADD COLUMN IF NOT EXISTS merged_at timestamptz;
ALTER TABLE external_parties ADD COLUMN IF NOT EXISTS merged_by uuid;
COMMENT ON COLUMN external_parties.merged_into_party_id IS '10840: the contractor this duplicate was merged into (the row is hidden, never deleted).';

-- Every column that references external_parties(id): table, column, and whether a unique key holds that column alone (one row per contractor).
CREATE OR REPLACE FUNCTION contractor_merge_refs() RETURNS TABLE (tbl text, col text, one_per_party boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT c.conrelid::regclass::text, a.attname::text,
         EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indisunique AND i.indnatts = 1 AND i.indkey[0] = a.attnum)
    FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
   WHERE c.contype = 'f' AND c.confrelid = 'public.external_parties'::regclass AND cardinality(c.conkey) = 1 AND c.conrelid <> 'public.external_parties'::regclass
   ORDER BY 1, 2
$$;

DO $$
DECLARE r record;
BEGIN
  GRANT SELECT, UPDATE (is_active, merged_into_party_id, merged_at, merged_by) ON public.external_parties TO pmis_definer;
  FOR r IN SELECT * FROM public.contractor_merge_refs() LOOP
    EXECUTE format('GRANT SELECT, UPDATE (%I) ON %s TO pmis_definer', r.col, r.tbl);
  END LOOP;
  GRANT SELECT, UPDATE (target_id, label) ON public.entity_aliases TO pmis_definer;
END $$;

-- Duplicate-merge threshold settings: seed (off by default) and the read/write doors.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('imports.duplicate_merge',
        '{"enabled":false,"similarity_threshold":0.9,"candidate_threshold":0.4,"require_preview":true,"require_reason":true,"version":1}'::jsonb,
        'Duplicate contractor merge suggestion thresholds (off by default; manual merge always available).', now())
ON CONFLICT (key) DO NOTHING;

-- The normalised settings (defaults fill anything missing or malformed); internal, the gated door below is what callers use.
CREATE OR REPLACE FUNCTION duplicate_merge_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'enabled', CASE WHEN jsonb_typeof(v -> 'enabled') = 'boolean' THEN (v ->> 'enabled')::boolean ELSE false END,
    'similarity_threshold', CASE WHEN jsonb_typeof(v -> 'similarity_threshold') = 'number'
      THEN least(1, greatest(0, (v ->> 'similarity_threshold')::numeric)) ELSE 0.9 END,
    'candidate_threshold', CASE WHEN jsonb_typeof(v -> 'candidate_threshold') = 'number'
      THEN least(1, greatest(0, (v ->> 'candidate_threshold')::numeric)) ELSE 0.4 END,
    'require_preview', CASE WHEN jsonb_typeof(v -> 'require_preview') = 'boolean' THEN (v ->> 'require_preview')::boolean ELSE true END,
    'require_reason', CASE WHEN jsonb_typeof(v -> 'require_reason') = 'boolean' THEN (v ->> 'require_reason')::boolean ELSE true END,
    'version', CASE WHEN jsonb_typeof(v -> 'version') = 'number' THEN greatest(1, (v ->> 'version')::int) ELSE 1 END)
  FROM (SELECT coalesce((SELECT value FROM public.settings WHERE key = 'imports.duplicate_merge'), '{}'::jsonb) AS v) x
$$;

CREATE OR REPLACE FUNCTION duplicate_merge_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.merge_allowed() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Duplicate-merge settings are for the people who may merge.'));
  END IF;
  RETURN public.duplicate_merge_cfg() || jsonb_build_object(
    'updated_at', (SELECT updated_at FROM public.settings WHERE key = 'imports.duplicate_merge'),
    'updated_by', (SELECT updated_by FROM public.settings WHERE key = 'imports.duplicate_merge'));
END $$;

CREATE OR REPLACE FUNCTION admin_set_duplicate_merge_settings(p_cfg jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; nv int; sim numeric; cand numeric;
BEGIN
  IF NOT public.merge_allowed() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Duplicate-merge settings are for the people who may merge.'));
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason is required.'); END IF;
  IF p_cfg IS NULL OR jsonb_typeof(p_cfg) <> 'object' THEN
    errs := errs || jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'The settings are an object.');
  ELSE
    IF jsonb_typeof(p_cfg -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || jsonb_build_object('path', '/enabled', 'code', 'invalid', 'message', 'enabled is a boolean.'); END IF;
    IF jsonb_typeof(p_cfg -> 'require_preview') IS DISTINCT FROM 'boolean' THEN errs := errs || jsonb_build_object('path', '/require_preview', 'code', 'invalid', 'message', 'require_preview is a boolean.'); END IF;
    IF jsonb_typeof(p_cfg -> 'require_reason') IS DISTINCT FROM 'boolean' THEN errs := errs || jsonb_build_object('path', '/require_reason', 'code', 'invalid', 'message', 'require_reason is a boolean.'); END IF;
    IF (CASE WHEN jsonb_typeof(p_cfg -> 'similarity_threshold') IS DISTINCT FROM 'number' THEN true
            ELSE (p_cfg ->> 'similarity_threshold')::numeric < 0 OR (p_cfg ->> 'similarity_threshold')::numeric > 1 END) THEN
      errs := errs || jsonb_build_object('path', '/similarity_threshold', 'code', 'out_of_range', 'message', 'similarity_threshold is between 0 and 1.');
    END IF;
    IF (CASE WHEN jsonb_typeof(p_cfg -> 'candidate_threshold') IS DISTINCT FROM 'number' THEN true
            ELSE (p_cfg ->> 'candidate_threshold')::numeric < 0 OR (p_cfg ->> 'candidate_threshold')::numeric > 1 END) THEN
      errs := errs || jsonb_build_object('path', '/candidate_threshold', 'code', 'out_of_range', 'message', 'candidate_threshold is between 0 and 1.');
    END IF;
    IF (CASE WHEN jsonb_typeof(p_cfg -> 'similarity_threshold') = 'number' AND jsonb_typeof(p_cfg -> 'candidate_threshold') = 'number'
            THEN (p_cfg ->> 'candidate_threshold')::numeric > (p_cfg ->> 'similarity_threshold')::numeric ELSE false END) THEN
      errs := errs || jsonb_build_object('path', '/candidate_threshold', 'code', 'out_of_range', 'message', 'candidate_threshold is not above similarity_threshold.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('imports.duplicate_merge', '{"enabled":false,"similarity_threshold":0.9,"candidate_threshold":0.4,"require_preview":true,"require_reason":true,"version":1}'::jsonb,
          'Duplicate contractor merge suggestion thresholds (off by default; manual merge always available).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'imports.duplicate_merge' FOR UPDATE;
  cur := public.duplicate_merge_cfg();
  IF p_version IS NULL OR p_version <> (cur ->> 'version')::int THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The duplicate-merge settings changed since you read them.'));
  END IF;
  sim := (p_cfg ->> 'similarity_threshold')::numeric; cand := (p_cfg ->> 'candidate_threshold')::numeric;
  nv := (cur ->> 'version')::int + 1;
  UPDATE public.settings SET value = jsonb_build_object(
      'enabled', (p_cfg ->> 'enabled')::boolean, 'similarity_threshold', sim, 'candidate_threshold', cand,
      'require_preview', (p_cfg ->> 'require_preview')::boolean, 'require_reason', (p_cfg ->> 'require_reason')::boolean,
      'version', nv),
    updated_by = public.app_actor(), updated_at = now()
  WHERE key = 'imports.duplicate_merge';
  PERFORM public.log_audit_write('duplicate_merge_settings', 'setting', 'imports.duplicate_merge', cur,
    public.duplicate_merge_cfg(), btrim(p_reason));
  RETURN public.duplicate_merge_settings_json();
END $$;

CREATE OR REPLACE FUNCTION contractor_merge_preview(p_keep uuid, p_dup uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k public.external_parties%ROWTYPE; d public.external_parties%ROWTYPE; r record; moving jsonb := '[]'::jsonb; conflicts jsonb := '[]'::jsonb; n_dup bigint; n_keep bigint; na bigint; cfg jsonb := public.duplicate_merge_cfg(); sim numeric;
BEGIN
  IF NOT public.merge_allowed() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Merging contractors needs the System Admin or, when the setting allows it, templates edit for all regions.'));
  END IF;
  SELECT * INTO k FROM public.external_parties WHERE id = p_keep;
  SELECT * INTO d FROM public.external_parties WHERE id = p_dup;
  IF k.id IS NULL OR d.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'conflicts', jsonb_build_array(jsonb_build_object('code', 'unknown_contractor'))); END IF;
  IF k.id = d.id THEN conflicts := conflicts || jsonb_build_object('code', 'same_contractor'); END IF;
  IF NOT k.is_active THEN conflicts := conflicts || jsonb_build_object('code', 'keep_hidden'); END IF;
  IF NOT d.is_active OR d.merged_into_party_id IS NOT NULL THEN conflicts := conflicts || jsonb_build_object('code', 'duplicate_already_hidden'); END IF;
  IF k.type IS DISTINCT FROM d.type THEN conflicts := conflicts || jsonb_build_object('code', 'different_type'); END IF;
  FOR r IN SELECT * FROM public.contractor_merge_refs() LOOP
    IF NOT has_column_privilege('pmis_definer', r.tbl::regclass, r.col, 'UPDATE') THEN
      conflicts := conflicts || jsonb_build_object('code', 'no_access', 'table', r.tbl, 'column', r.col); CONTINUE;
    END IF;
    EXECUTE format('SELECT count(*) FROM %s WHERE %I = $1', r.tbl, r.col) INTO n_dup USING p_dup;
    IF n_dup = 0 THEN CONTINUE; END IF;
    moving := moving || jsonb_build_object('table', r.tbl, 'column', r.col, 'rows', n_dup);
    IF r.one_per_party THEN
      EXECUTE format('SELECT count(*) FROM %s WHERE %I = $1', r.tbl, r.col) INTO n_keep USING p_keep;
      IF n_keep > 0 THEN conflicts := conflicts || jsonb_build_object('code', 'both_have_row', 'table', r.tbl); END IF;
    END IF;
  END LOOP;
  SELECT count(*) INTO na FROM public.entity_aliases WHERE kind = 'contractor' AND target_id = p_dup;
  sim := round(similarity(public.alias_norm(k.name), public.alias_norm(d.name))::numeric, 4);
  RETURN jsonb_build_object('ok', jsonb_array_length(conflicts) = 0,
    'keep', jsonb_build_object('id', k.id, 'name', k.name, 'type', k.type), 'duplicate', jsonb_build_object('id', d.id, 'name', d.name, 'type', d.type),
    'moves', moving, 'aliases', na, 'conflicts', conflicts,
    'similarity', sim, 'duplicate_merge', cfg,
    'is_candidate', sim >= (cfg ->> 'candidate_threshold')::numeric,
    'meets_similarity_threshold', sim >= (cfg ->> 'similarity_threshold')::numeric,
    'auto_suggested', (cfg ->> 'enabled')::boolean AND sim >= (cfg ->> 'similarity_threshold')::numeric);
END $$;

CREATE OR REPLACE FUNCTION admin_merge_contractors(p_keep uuid, p_dup uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pv jsonb; m jsonb; moved jsonb := '[]'::jsonb; n bigint; na bigint;
BEGIN
  IF NOT public.merge_allowed() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Merging contractors needs the System Admin or, when the setting allows it, templates edit for all regions.'));
  END IF;
  IF (public.duplicate_merge_cfg() ->> 'require_reason')::boolean THEN PERFORM public.calc_require_reason(p_reason); END IF;
  PERFORM 1 FROM public.external_parties WHERE id IN (p_keep, p_dup) ORDER BY id FOR UPDATE;
  pv := public.contractor_merge_preview(p_keep, p_dup);
  IF NOT (pv ->> 'ok')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/duplicate', 'merge_refused', pv -> 'conflicts' ->> 0)));
  END IF;
  FOR m IN SELECT x FROM jsonb_array_elements(pv -> 'moves') x LOOP
    BEGIN
      EXECUTE format('UPDATE %s SET %I = $1 WHERE %I = $2', m ->> 'table', m ->> 'column', m ->> 'column') USING p_keep, p_dup;
      GET DIAGNOSTICS n = ROW_COUNT;
    EXCEPTION WHEN unique_violation THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/duplicate', 'merge_refused',
        'unique_clash in ' || (m ->> 'table') || ': both contractors hold a row that the table allows only once.')));
    END;
    moved := moved || jsonb_build_object('table', m ->> 'table', 'column', m ->> 'column', 'rows', n);
  END LOOP;
  UPDATE public.entity_aliases SET target_id = p_keep, label = pv -> 'keep' ->> 'name' WHERE kind = 'contractor' AND target_id = p_dup;
  GET DIAGNOSTICS na = ROW_COUNT;
  UPDATE public.external_parties SET is_active = false, merged_into_party_id = p_keep, merged_at = now(), merged_by = public.app_actor() WHERE id = p_dup;
  PERFORM public.log_audit_write('contractor_merge', 'external_party', p_dup::text, jsonb_build_object('contractor', pv -> 'duplicate'),
    jsonb_build_object('merged_into', pv -> 'keep', 'moved', moved, 'aliases', na), coalesce(btrim(p_reason), ''));
  RETURN jsonb_build_object('ok', true, 'keep', pv -> 'keep', 'duplicate', pv -> 'duplicate', 'moved', moved, 'aliases', na);
END $$;

-- A contractor named by its exact name (any case) or by id: its id, or an error when none or more than one has that name.
CREATE OR REPLACE FUNCTION contractor_merge_pick(p_text text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t text := btrim(coalesce(p_text, '')); ids uuid[];
BEGIN
  IF NOT public.merge_allowed() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Merging contractors needs the System Admin or, when the setting allows it, templates edit for all regions.'));
  END IF;
  SELECT coalesce(array_agg(e.id), '{}'::uuid[]) INTO ids FROM public.external_parties e WHERE e.id::text = t OR lower(e.name) = lower(t);
  IF cardinality(ids) <> 1 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contractor', CASE WHEN cardinality(ids) = 0 THEN 'not_found' ELSE 'ambiguous' END, 'No single contractor has this name.')));
  END IF;
  RETURN ids[1];
END $$;

CREATE OR REPLACE FUNCTION contractor_merge_log(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.merge_allowed() THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The merge log is for the people who may merge.'));
  END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.merged_at DESC) FROM (
    SELECT d.id AS duplicate_id, d.name AS duplicate_name, k.id AS keep_id, k.name AS keep_name, d.merged_at, u.display_name AS merged_by
    FROM public.external_parties d JOIN public.external_parties k ON k.id = d.merged_into_party_id LEFT JOIN public.users u ON u.id = d.merged_by
    ORDER BY d.merged_at DESC NULLS LAST LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['contractor_merge_refs()', 'contractor_merge_preview(uuid,uuid)', 'admin_merge_contractors(uuid,uuid,text)', 'contractor_merge_log(integer)', 'contractor_merge_pick(text)', 'duplicate_merge_cfg()', 'duplicate_merge_settings_json()', 'admin_set_duplicate_merge_settings(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION contractor_merge_preview(uuid,uuid), admin_merge_contractors(uuid,uuid,text), contractor_merge_log(integer), contractor_merge_pick(text), duplicate_merge_settings_json(), admin_set_duplicate_merge_settings(jsonb,text,integer) TO pmis_app;
  END IF;
END $$;

-- A hidden (merged) contractor is no candidate of the match engine, and its candidate floor is the candidate_threshold while duplicate-merge
-- suggestion is enabled (the fixed 0.4 while off). data_match is patched in place, once, and raises when an anchor is gone.
DO $$
DECLARE def text; a1 text := 'WHERE p_kind = ''contractor'' AND public.alias_norm(e.name) = nv'; a2 text := 'WHERE p_kind = ''contractor'' AND similarity(public.alias_norm(e.name), nv) >= 0.4';
BEGIN
  def := pg_get_functiondef('public.data_match(text,text,integer)'::regprocedure);
  IF position('e.is_active' IN def) = 0 THEN
    IF (length(def) - length(replace(def, a1, ''))) / length(a1) <> 1 OR (length(def) - length(replace(def, a2, ''))) / length(a2) <> 1 THEN
      RAISE EXCEPTION 'data_match: the contractor anchors to patch were not found once each';
    END IF;
    def := replace(replace(def, a1, a1 || ' AND e.is_active'), a2,
      'WHERE p_kind = ''contractor'' AND similarity(public.alias_norm(e.name), nv) >= '
      || 'coalesce((SELECT CASE WHEN (value ->> ''enabled'')::boolean AND jsonb_typeof(value -> ''candidate_threshold'') = ''number'' '
      || 'THEN least(1, greatest(0, (value ->> ''candidate_threshold'')::double precision)) END '
      || 'FROM public.settings WHERE key = ''imports.duplicate_merge''), 0.4) AND e.is_active');
    EXECUTE def;
  END IF;
END $$;
