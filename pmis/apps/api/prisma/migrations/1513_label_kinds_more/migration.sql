-- 1513_label_kinds_more (contract 0.15.1513): personal labels reach snags, companies and warehouse items (WH-26, consolidated list item 26).
-- Mirror: apps/api/prisma/migrations/1513_label_kinds_more/migration.sql (kept byte-identical in db/sql/1513_label_kinds_more.sql).
--
-- Additive and personal, like 0740: no new table, no new routine, no grant and no permission change. Only the CHECK on
-- user_label_links.kind and the kind lists inside label_assign and label_links grow by 'snag', 'company' and
-- 'warehouse_item'. A label and its links still belong to the person who made them; the screens read the snag, company
-- or item through their own checks, so a label link never widens what a person can see.
-- Merge-safe with 1446 (personal labels on tasks and document slots): the constraint is rebuilt from the kinds already
-- present plus the three new ones, and the function patch extends whichever kind list it finds, so the final list is
-- the union in every apply order.

DO $$
DECLARE
  c record;
  have text[];
  final text[];
  canon text[] := ARRAY['site','register_record','task','document','snag','company','warehouse_item'];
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
      (SELECT string_agg(quote_literal(x), ',' FROM unnest(final) AS x)));
  END LOOP;
END $$;

-- The two routines with a kind list: extend the list they carry, keeping the kinds of 1446 when they are there.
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
    IF position('''warehouse_item''' IN def) = 0 THEN
      IF position('''site'',''register_record'',''task'',''document''' IN def) > 0 THEN
        def := replace(def, '''site'',''register_record'',''task'',''document''', '''site'',''register_record'',''task'',''document'',''snag'',''company'',''warehouse_item''');
      ELSIF position('''site'',''register_record''' IN def) > 0 THEN
        def := replace(def, '''site'',''register_record''', '''site'',''register_record'',''snag'',''company'',''warehouse_item''');
      ELSE
        RAISE EXCEPTION '% : the kind list anchor was not found', p.proname;
      END IF;
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('label_kinds_more_applied', 'labels', NULL,
        jsonb_build_object('kinds_added', jsonb_build_array('snag','company','warehouse_item')),
        'WH-26 (migration 1513): personal labels reach snags, companies and warehouse items, personal data only, no grant or permission change. (migration 1513, contract 0.15.1513).');
