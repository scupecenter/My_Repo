-- 4129_labels_snag_issue_warehouse: CP-02 (joint review 2026-12-05). Personal labels (0740, extended by 1446 to tasks and document
-- slots) now also name three more kinds of record: `snag` (a QC snag id), `issue` (an Issue Log record id) and `warehouse_item` (a
-- warehouse item id). Same rules as before: a label and its links belong to the person who made them, nobody else sees them, no access
-- is widened. No new table, no new routine, no new grant: only the CHECK on user_label_links.kind and the kind lists inside
-- label_assign and label_links change (the 1446 pattern). The screens read the snag, issue or item through their own checks.
-- Mirror: db/sql/4129_labels_snag_issue_warehouse.sql (kept byte-identical with apps/api/prisma/migrations/4129_labels_snag_issue_warehouse/migration.sql).

DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.user_label_links'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%register_record%' LOOP
    EXECUTE format('ALTER TABLE public.user_label_links DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.user_label_links ADD CONSTRAINT user_label_links_kind_check CHECK (kind IN ('site','register_record','task','document','snag','issue','warehouse_item'));
END $$;

DO $$
DECLARE def text; f regprocedure;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.label_assign(uuid,text,uuid,boolean,text)'::regprocedure, 'public.label_links(text,uuid)'::regprocedure] LOOP
    def := pg_get_functiondef(f);
    IF position('''snag''' IN def) = 0 THEN
      IF position('''site'',''register_record'',''task'',''document''' IN def) = 0 THEN RAISE EXCEPTION '% : the kind list anchor was not found', f; END IF;
      def := replace(def, '''site'',''register_record'',''task'',''document''', '''site'',''register_record'',''task'',''document'',''snag'',''issue'',''warehouse_item''');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

-- Ownership and grants stay as 0740/1446 left them (CREATE OR REPLACE keeps both). The context rule of label_assign is unchanged: a
-- context (register key) belongs to register_record only, so the new kinds take no context.
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('label_snag_issue_warehouse_applied', 'workflow', NULL,
        jsonb_build_object('kinds', jsonb_build_array('site','register_record','task','document','snag','issue','warehouse_item')),
        'CP-02 (migration 4129): personal labels on QC snags, Issue Log records and warehouse items, personal data only.');
