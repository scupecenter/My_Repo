-- 99984_duplicate_merge_registry_guard (#4016 repair): late binding for migration 10840
-- (contractor merge, imports.duplicate_merge).
-- Mirror: db/sql/99984_duplicate_merge_registry_guard.sql (kept byte-identical).
--
-- Why a guard: migrations replay in lexicographic order, so 10840 runs before 8460 (the original
-- contractor_merge_preview, without the similarity fields) and before 9639 (settings_registry).
-- On a fresh database the 8460 bodies therefore overwrote the 10840 ones: the preview carried
-- no similarity/duplicate_merge/auto_suggested, and admin_merge_contractors, contractor_merge_pick
-- and contractor_merge_log fell back to the 8460 admin.settings gate (and an unconditional reason),
-- while the imports.duplicate_merge key seeded by
-- 10840 was never declared in the central registry, so the completeness check flagged it.
-- 99984 sorts after 8460 and 9639/9657 and before 9998_definer_doors_strix, so this declaration
-- and the 10840 preview, merge, pick and log bodies are final and the 9998 door patch still applies after them.
-- No default value changes and an admin-set value is never touched. No permission, role or grant
-- change beyond re-asserting the 10840 grants on the preview, merge, pick and log doors; RLS is unchanged.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('imports.duplicate_merge', 'imports', 'object', '{"enabled":false,"similarity_threshold":0.9,"candidate_threshold":0.4,"require_preview":true,"require_reason":true,"version":1}'::jsonb, 'admin_set_duplicate_merge_settings', '/settings/imports', 'Duplicate contractor merge suggestion thresholds (migration 10840). Off by default; the manual merge stays available.',
   'duplicate merge registry guard (99984): key seeded by 10840, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","similarity_threshold","candidate_threshold","require_preview","require_reason","version"]}'::jsonb, '{"control":"json","section":"data/imports","label_en":"Duplicate merge thresholds","label_ar":"عتبات دمج المكرر","order":95}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/imports","en":"Merge duplicate contractors screen","ar":"شاشة دمج المقاولين المكررين"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- The 10840 preview body, re-asserted after 8460 so the similarity fields survive a fresh replay.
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

-- The 10840 merge, pick and log bodies, re-asserted after 8460 so the merge_allowed door and the
-- require_reason setting survive a fresh replay (8460 gated them on admin.settings and always
-- required a reason).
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
  FOREACH f IN ARRAY ARRAY['contractor_merge_preview(uuid,uuid)', 'admin_merge_contractors(uuid,uuid,text)', 'contractor_merge_log(integer)', 'contractor_merge_pick(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION contractor_merge_preview(uuid,uuid), admin_merge_contractors(uuid,uuid,text), contractor_merge_log(integer), contractor_merge_pick(text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('duplicate_merge_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 99984, 'registered', 1),
        'The imports.duplicate_merge key declared in the central registry and the 10840 contractor merge preview, merge, pick and log re-asserted after 8460 (migration 99984, #4016).');
