-- 99984_duplicate_merge_registry_guard (#4016 repair): late binding for migration 10840
-- (contractor merge, imports.duplicate_merge).
-- Mirror: db/sql/99984_duplicate_merge_registry_guard.sql (kept byte-identical).
--
-- Why a guard: migrations replay in lexicographic order, so 10840 runs before 8460 (the original
-- contractor_merge_preview, without the similarity fields) and before 9639 (settings_registry).
-- On a fresh database the 8460 preview therefore overwrote the 10840 one, so the preview carried
-- no similarity/duplicate_merge/auto_suggested, and the imports.duplicate_merge key seeded by
-- 10840 was never declared in the central registry, so the completeness check flagged it.
-- 99984 sorts after 8460 and 9639/9657 and before 9998_definer_doors_strix, so this declaration
-- and the 10840 preview body are final and the 9998 door patch still applies after them.
-- No default value changes and an admin-set value is never touched. No permission, role or grant
-- change beyond re-asserting the 10840 grants on the preview door; RLS is unchanged.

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

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION contractor_merge_preview(uuid,uuid) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION contractor_merge_preview(uuid,uuid) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION contractor_merge_preview(uuid,uuid) TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION contractor_merge_preview(uuid,uuid) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('duplicate_merge_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 99984, 'registered', 1),
        'The imports.duplicate_merge key declared in the central registry and the 10840 contractor merge preview re-asserted after 8460 (migration 99984, #4016).');
