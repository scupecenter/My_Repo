-- 1446_label_task_document (contract 0.15.1446): ENG-9a, personal labels on tasks and on document slots.
-- Mirror: db/sql/1446_label_task_document.sql (kept byte-identical).
--
-- Extends the personal labels of 0740 to two more kinds of record: `task` (a task id) and `document` (a document slot id). Same rules as before: a label
-- and its links belong to the person who made them, nobody else sees them, no access is widened. No new table, no new routine, no new grant: only the CHECK
-- on user_label_links.kind and the kind lists inside label_assign and label_links change. The screens read the task or document through their own checks.

DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.user_label_links'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%register_record%' LOOP
    EXECUTE format('ALTER TABLE public.user_label_links DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.user_label_links ADD CONSTRAINT user_label_links_kind_check CHECK (kind IN ('site','register_record','task','document'));
END $$;

DO $$
DECLARE def text; f regprocedure;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.label_assign(uuid,text,uuid,boolean,text)'::regprocedure, 'public.label_links(text,uuid)'::regprocedure] LOOP
    def := pg_get_functiondef(f);
    IF position('''document''' IN def) = 0 THEN
      IF position('''site'',''register_record''' IN def) = 0 THEN RAISE EXCEPTION '% : the kind list anchor was not found', f; END IF;
      def := replace(def, '''site'',''register_record''', '''site'',''register_record'',''task'',''document''');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

-- Ownership and grants stay as 0740 left them (CREATE OR REPLACE keeps both).
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('label_task_document_applied', 'workflow', NULL,
        jsonb_build_object('kinds', jsonb_build_array('site','register_record','task','document')),
        'ENG-9a (migration 1446): personal labels on tasks and document slots, personal data only. (migration 1446, contract 0.15.1446).');
