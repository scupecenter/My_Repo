-- 4130_label_kinds_more (contract 0.15.1513): personal labels reach snags, companies and warehouse items (WH-26, consolidated list item 26).
-- Mirror: apps/api/prisma/migrations/4130_label_kinds_more/migration.sql (kept byte-identical in db/sql/4130_label_kinds_more.sql).
--
-- Additive and personal, like 0740: no new table, no new routine, no grant and no permission change. The kinds 'snag', 'company' and
-- 'warehouse_item' become assignable. A label and its links still belong to the person who made them; the screens read the snag, company
-- or item through their own checks, so a label link never widens what a person can see.
-- Merge-safe in every apply order:
--   * with the static kind lists (main today, and 1446): the CHECK on user_label_links.kind is rebuilt from the kinds already present
--     plus the three new ones, and the list inside label_assign and label_links is extended from whichever list it finds.
--   * with the catalogue path (1980, FR-6): the functions read entity_features/entity_kinds instead of a static list and the CHECK is
--     gone, so nothing is patched; the three kinds arrive as `labels` rows in entity_features (the catalogue path), and entity_kinds
--     already knows them (0921). No anchor is required and nothing raises.

DO $$
DECLARE
  c record;
  have text[];
  final text[];
  canon text[] := ARRAY['site','register_record','task','document','snag','issue','company','warehouse_item'];
BEGIN
  FOR c IN
    SELECT con.oid, con.conname, pg_get_constraintdef(con.oid) AS def
    FROM pg_constraint con
    WHERE con.conrelid = 'public.user_label_links'::regclass AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%kind%'
  LOOP
    SELECT array_agg(DISTINCT m[1]) INTO have
    FROM regexp_matches(c.def, '''([a-z_]+)''', 'g') AS m(m)
    WHERE m[1] = ANY (canon);
    final := ARRAY(SELECT x FROM unnest(canon) AS x WHERE x = ANY (coalesce(have, '{}'::text[]) || ARRAY['snag','company','warehouse_item']));
    EXECUTE format('ALTER TABLE public.user_label_links DROP CONSTRAINT %I', c.conname);
    EXECUTE format('ALTER TABLE public.user_label_links ADD CONSTRAINT user_label_links_kind_check CHECK (kind IN (%s))',
      (SELECT string_agg(quote_literal(x), ',') FROM unnest(final) AS x));
  END LOOP;
END $$;

-- The static-list world only: extend the list the two routines carry, keeping the kinds of 1446 when they are there. When 1980 has
-- already replaced the routines with the catalogue path (entity_features/entity_kinds in the body), nothing is patched.
DO $$
DECLARE
  p record;
  def text;
BEGIN
  FOR p IN
    SELECT pr.oid, pr.proname
    FROM pg_proc pr JOIN pg_namespace n ON n.oid = pr.pronamespace
    WHERE n.nspname = 'public' AND pr.proname IN ('label_assign', 'label_links')
  LOOP
    def := pg_get_functiondef(p.oid);
    IF position('entity_features' IN def) > 0 OR position('entity_kinds' IN def) > 0 THEN
      CONTINUE;
    END IF;
    IF position('''company''' IN def) = 0 THEN
      IF position('''site'',''register_record'',''task'',''document'',''snag'',''issue'',''warehouse_item''' IN def) > 0 THEN
        def := replace(def, '''site'',''register_record'',''task'',''document'',''snag'',''issue'',''warehouse_item''', '''site'',''register_record'',''task'',''document'',''snag'',''issue'',''company'',''warehouse_item''');
      ELSIF position('''site'',''register_record'',''task'',''document''' IN def) > 0 THEN
        def := replace(def, '''site'',''register_record'',''task'',''document''', '''site'',''register_record'',''task'',''document'',''snag'',''issue'',''company'',''warehouse_item''');
      ELSIF position('''site'',''register_record''' IN def) > 0 THEN
        def := replace(def, '''site'',''register_record''', '''site'',''register_record'',''snag'',''issue'',''company'',''warehouse_item''');
      ELSE
        RAISE EXCEPTION '% : the kind list anchor was not found', p.proname;
      END IF;
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

-- The catalogue path (1980): the three kinds get an active `labels` feature row, the same shape as the site and register_record rows
-- of 0924 and the task and document rows of 1980. entity_kinds already seeds snag, company and warehouse_item (0921), so assign reads
-- the feature row and links read the kind row. Guarded: skipped when the catalogue does not exist yet (the static patch above applies).
DO $$
BEGIN
  IF to_regclass('public.entity_features') IS NOT NULL THEN
    INSERT INTO public.entity_features (code, kind, feature, name_en, name_ar, store_table, module_key, sort_order) VALUES
      ('snag_labels',           'snag',           'labels', 'Snag labels',           'تصنيفات ملاحظات الجودة', 'user_label_links', 'quality',     90),
      ('company_labels',        'company',        'labels', 'Company labels',        'تصنيفات الشركة',         'user_label_links', 'contractors', 100),
      ('warehouse_item_labels', 'warehouse_item', 'labels', 'Warehouse item labels', 'تصنيفات صنف المخزن',     'user_label_links', 'warehouse',   110)
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('label_kinds_more_applied', 'labels', NULL,
        jsonb_build_object('kinds_added', jsonb_build_array('snag','company','warehouse_item')),
        'WH-26 (migration 4130): personal labels reach snags, companies and warehouse items, personal data only, no grant or permission change. (migration 4130, contract 0.15.1513).');
