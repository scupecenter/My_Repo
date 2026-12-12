-- 2041_label_kinds_more (contract 0.15.2041): item 26, personal labels on three more kinds of record: `snag` (a snag id), `company` (a contractor company id) and
-- `warehouse_item` (a warehouse item id).
-- Mirror: db/sql/2041_label_kinds_more.sql (kept byte-identical).
--
-- Same rules as 0740 and 1446: a label and its links belong to the person who made them, nobody else sees them, no access is widened, and a link carries only a kind and an id.
-- No new table, no new routine, no new grant: only the CHECK on user_label_links.kind and the kind lists inside label_assign and label_links change (the 1446 pattern, idempotent).
-- The screens read the snag, company or item through their own checks; a link to a record the person can no longer open shows as a bare id in My labels.

DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.user_label_links'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%register_record%' LOOP
    EXECUTE format('ALTER TABLE public.user_label_links DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.user_label_links ADD CONSTRAINT user_label_links_kind_check
    CHECK (kind IN ('site','register_record','task','document','snag','company','warehouse_item'));
END $$;

DO $$
DECLARE def text; f regprocedure;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.label_assign(uuid,text,uuid,boolean,text)'::regprocedure, 'public.label_links(text,uuid)'::regprocedure] LOOP
    def := pg_get_functiondef(f);
    IF position('''warehouse_item''' IN def) = 0 THEN
      IF position('''site'',''register_record'',''task'',''document''' IN def) = 0 THEN RAISE EXCEPTION '% : the kind list anchor was not found (apply 1446 first)', f; END IF;
      def := replace(def, '''site'',''register_record'',''task'',''document''', '''site'',''register_record'',''task'',''document'',''snag'',''company'',''warehouse_item''');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

-- Ownership and grants stay as 0740 left them (CREATE OR REPLACE keeps both).
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('label_kinds_more_applied', 'workflow', NULL,
        jsonb_build_object('kinds', jsonb_build_array('site','register_record','task','document','snag','company','warehouse_item')),
        'Item 26 (migration 2041): personal labels on snags, companies and warehouse items, personal data only. (migration 2041, contract 0.15.2041).');
