-- 1980_label_kinds_from_catalogue (FR-6 step 1, contract 0.15.1112, re-landed as 1980). Additive: no table, column, policy or grant changes, no data moves.
-- Mirror: db/sql/1980_label_kinds_from_catalogue.sql (kept byte-identical).
--
-- Personal labels kept their own list of kinds ('site', 'register_record') inside label_assign() and label_links(). The catalogue already knows which kinds have
-- labels (entity_features, 0924: kind + feature 'labels'), so both functions now read that list. A kind that gets a `labels` row in the catalogue gets labels with
-- no code change. Same two kinds today, same context rule, same messages. Labels stay personal: nothing here reads a record or widens who sees what.
--   * label_assign(): the kind must have an ACTIVE `labels` feature row (hiding the feature in Settings stops new labels, as the entity route already does).
--   * label_links(): the kind must exist in entity_kinds (reading one's own labels never stops because a feature is hidden).
-- Follows are not part of this migration: they check who may read the record, which is a permission rule and is decided separately.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION label_assign(p_label uuid, p_kind text, p_ref uuid, p_on boolean, p_context text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  IF p_kind IS NULL OR p_ref IS NULL OR NOT EXISTS (SELECT 1 FROM public.entity_features f WHERE f.kind = p_kind AND f.feature = 'labels' AND f.is_active) THEN
    PERFORM public.sv_fail('validation_failed', 'Give the kind and the id of the record.');
  END IF;
  IF p_context IS NOT NULL AND (p_kind <> 'register_record' OR p_context !~ '^[a-z][a-z0-9_-]{0,80}$') THEN PERFORM public.sv_fail('validation_failed', 'The context is the register key of a register record.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_labels x WHERE x.id = p_label AND x.user_id = a AND x.is_active) THEN PERFORM public.sv_fail('not_found', 'The label does not exist.'); END IF;
  IF p_on THEN
    INSERT INTO public.user_label_links (label_id, user_id, kind, ref_id, context) VALUES (p_label, a, p_kind, p_ref, p_context) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM public.user_label_links k WHERE k.label_id = p_label AND k.user_id = a AND k.kind = p_kind AND k.ref_id = p_ref;
  END IF;
  RETURN jsonb_build_object('label_id', p_label, 'kind', p_kind, 'ref_id', p_ref, 'on', p_on, 'context', p_context);
END $$;

CREATE OR REPLACE FUNCTION label_links(p_kind text, p_ref uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  IF p_kind IS NULL OR NOT EXISTS (SELECT 1 FROM public.entity_kinds e WHERE e.kind = p_kind) THEN PERFORM public.sv_fail('validation_failed', 'Give the kind of the record.'); END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('ref_id', g.ref_id, 'context', g.ctx, 'label_ids', g.ids) ORDER BY g.ref_id)
    FROM (SELECT k.ref_id, max(k.context) AS ctx, jsonb_agg(k.label_id ORDER BY k.created_at, k.label_id) AS ids
          FROM public.user_label_links k JOIN public.user_labels l ON l.id = k.label_id AND l.is_active
          WHERE k.user_id = a AND k.kind = p_kind AND (p_ref IS NULL OR k.ref_id = p_ref) GROUP BY k.ref_id) g), '[]'::jsonb);
END $$;

-- 1446 parity and the static CHECK (this re-land, 1980): main's 1446 lets tasks and document slots carry personal labels, so the catalogue
-- gets their rows too; the assignable kinds stay exactly the four of today, plus any kind that later gets an active labels row.
DO $$
BEGIN
  IF to_regclass('public.entity_features') IS NOT NULL THEN
    INSERT INTO entity_features (code, kind, feature, name_en, name_ar, store_table, module_key, sort_order) VALUES
      ('task_labels',              'task',            'labels',   'Task labels',              'تصنيفات المهمة',      'user_label_links', 'sites',  70),
      ('document_labels',          'document',        'labels',   'Document labels',          'تصنيفات المستند',     'user_label_links', 'sites',  80),
      -- Order-safety with 1513 (#1590): whichever migration lands first seeds the same three rows, so the second insert is a no-op.
      ('snag_labels',              'snag',            'labels',   'Snag labels',              'تصنيفات ملاحظات الجودة', 'user_label_links', 'quality',     90),
      ('company_labels',           'company',         'labels',   'Company labels',           'تصنيفات الشركة',         'user_label_links', 'contractors', 100),
      ('warehouse_item_labels',    'warehouse_item',  'labels',   'Warehouse item labels',    'تصنيفات صنف المخزن',     'user_label_links', 'warehouse',   110)
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

-- The static kind CHECK of 1446 contradicts the catalogue: a kind with an active labels row must be assignable with no code change,
-- so the list lives only in entity_features (assign) and entity_kinds (read) from here on.
ALTER TABLE public.user_label_links DROP CONSTRAINT IF EXISTS user_label_links_kind_check;
