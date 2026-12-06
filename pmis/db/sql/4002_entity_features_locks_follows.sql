-- 4002_entity_features_locks_follows (FR-6 step 4 and the follows half of step 1, contract 0.15.4002). Additive: no table, column, grant, role or right is created or changed.
-- Mirror: db/sql/4002_entity_features_locks_follows.sql (kept byte-identical).
--
--   1. entity_features may list the feature `locks`. The CHECK list of 0924 gets a fourth word; nothing else about the table changes.
--   2. Five rows, one per kind that 1116 makes lockable (site, company, task, snag, document), stored in `record_locks` and governed by the kind's own module. They are catalogue
--      rows only: the Settings screen shows them, and the names, the order and the active flag are editable like every other row. They do NOT switch enforcement. Whether a lock
--      refuses a write is still decided only by the setting `locks.records` (1116) and its excluded kinds; hiding a `locks` row changes nothing about who can write or lock.
--   3. x_follow() reads the kind from the catalogue: a kind needs an ACTIVE `follows` row. Same two kinds today (site, register record), same read rule per kind, same messages.
--      The read rule is not touched: only what the caller can read can be followed. Hiding a `follows` row stops NEW follows on that kind; x_unfollow() has no gate, so a person
--      can always stop following. A kind added to the catalogue still needs its own read rule written before it can be followed (that is a permission rule, not a catalogue row).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT con.conname FROM pg_constraint con
           WHERE con.conrelid = 'public.entity_features'::regclass AND con.contype = 'c' AND pg_get_constraintdef(con.oid) LIKE '%comments%follows%labels%' LOOP
    EXECUTE format('ALTER TABLE public.entity_features DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
ALTER TABLE entity_features ADD CONSTRAINT entity_features_feature_check CHECK (feature IN ('comments', 'follows', 'labels', 'locks'));

INSERT INTO entity_features (code, kind, feature, name_en, name_ar, store_table, module_key, sort_order)
SELECT v.code, v.kind, 'locks', v.name_en, v.name_ar, 'record_locks', k.module_key, v.sort_order
FROM (VALUES
  ('site_locks',     'site',     'Site locks',     'أقفال الموقع',        70),
  ('company_locks',  'company',  'Company locks',  'أقفال الشركة',        80),
  ('task_locks',     'task',     'Task locks',     'أقفال المهمة',        90),
  ('snag_locks',     'snag',     'Snag locks',     'أقفال ملاحظة الجودة', 100),
  ('document_locks', 'document', 'Document locks', 'أقفال المستند',       110)
) AS v(code, kind, name_en, name_ar, sort_order)
JOIN entity_kinds k ON k.kind = v.kind
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION x_follow(p_type text, p_id uuid, p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); s public.sites%ROWTYPE; r public.register_records%ROWTYPE; regs int[]; mod text; w public.watches%ROWTYPE; made boolean := false;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_type IS NULL OR NOT EXISTS (SELECT 1 FROM public.entity_features f WHERE f.kind = p_type AND f.feature = 'follows' AND f.is_active) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only a site or a register record can be followed.'));
  END IF;
  IF p_type = 'site' THEN
    SELECT * INTO s FROM public.sites WHERE id = p_id;
    regs := public.wf_actor_regions('sites', 'view');
    IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.'));
    END IF;
    INSERT INTO public.watches (user_id, entity_type, entity_id, site_id, region_id) VALUES (actor, 'site', s.id, s.id, s.region_id)
      ON CONFLICT (user_id, entity_type, entity_id) DO NOTHING RETURNING * INTO w;
    made := FOUND;
  ELSIF p_type = 'register_record' THEN
    SELECT * INTO r FROM public.register_records WHERE id = p_id AND register_key = p_key;
    mod := public.reg_module(p_key);
    regs := CASE WHEN mod IS NULL THEN ARRAY[]::int[] ELSE public.wf_actor_regions(mod, 'view') END;
    IF NOT FOUND OR (regs IS NOT NULL AND (cardinality(regs) = 0 OR NOT (r.is_global OR r.region_id = ANY (regs)))) THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.'));
    END IF;
    INSERT INTO public.watches (user_id, entity_type, entity_id, site_id, register_key, region_id) VALUES (actor, 'register_record', r.entity_id, r.site_id, r.register_key, r.region_id)
      ON CONFLICT (user_id, entity_type, entity_id) DO NOTHING RETURNING * INTO w;
    made := FOUND;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Only a site or a register record can be followed.'));
  END IF;
  IF NOT made THEN
    SELECT * INTO w FROM public.watches WHERE user_id = actor AND entity_type = p_type AND entity_id = CASE WHEN p_type = 'site' THEN p_id ELSE r.entity_id END;
  ELSE
    INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, after, actor_id)
    VALUES ('follow', 'watch', w.id::text, w.site_id, w.region_id, jsonb_build_object('entity_type', w.entity_type, 'entity_id', w.entity_id, 'register_key', w.register_key), actor);
  END IF;
  RETURN jsonb_build_object('id', w.id, 'entity_type', w.entity_type, 'entity_id', w.entity_id, 'register_key', w.register_key, 'site_id', w.site_id, 'created_at', w.created_at);
END $$;
