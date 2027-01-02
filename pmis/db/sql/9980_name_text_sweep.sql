-- 9980_name_text_sweep: the old names (GSDN / Aljeel) leave the live database texts.
--
-- Applied migrations are never edited (db/README.md): their files keep the
-- names they were applied with, and their checksums stay valid on every
-- installed database. This forward migration achieves the same end state in
-- the live database instead: every function definition, table/column
-- comment and stored label/description/note that still carries the old
-- names is rewritten to Sham. Idempotent: a database with no old name left
-- changes nothing. Numbered 9980 so it sorts after 9979 in the lexicographic
-- migration order and sweeps the final definition of every function.
-- Mirror: db/sql/9980_name_text_sweep.sql (kept identical to this file).

SELECT set_config('app.region_ids', '*', true);

-- Migration role (the settings guard refuses any other writer).
DO $$
BEGIN
  IF NOT public.app_is_seeding() THEN
    RAISE EXCEPTION '9980: run as the migration role (member of pmis_migrator)';
  END IF;
END $$;

-- 1. Function definitions: patch the stored definition in place, so owner,
--    grants, triggers and dependents are preserved (the 8857 pattern).
DO $$
DECLARE r record; def text; patched text; n int := 0;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p
      JOIN pg_namespace ns ON ns.oid = p.pronamespace
     WHERE ns.nspname = 'public' AND p.prokind IN ('f', 'p')
       AND (p.prosrc LIKE '%GSDN%' OR p.prosrc LIKE '%Aljeel%' OR p.prosrc LIKE '%الجيل%')
     ORDER BY p.proname
  LOOP
    def := pg_get_functiondef(r.sig);
    patched := replace(replace(replace(replace(replace(def,
      'GSDN_Site_Master.xlsx', 'Sham_Site_Master.xlsx'),
      'GSDN Workspace', 'Sham Workspace'),
      'GSDN', 'Sham'),
      'Aljeel', 'Sham'),
      'الجيل', 'شام');
    IF patched <> def THEN
      EXECUTE patched;
      n := n + 1;
    END IF;
  END LOOP;
  RAISE NOTICE '9980: renamed the old names in % function definition(s)', n;
END $$;

-- 2. Table and column comments.
DO $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN
    SELECT c.relname, obj_description(c.oid, 'pg_class') AS d
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
       AND obj_description(c.oid, 'pg_class') ~ 'GSDN|Aljeel|الجيل'
  LOOP
    EXECUTE format('COMMENT ON TABLE public.%I IS %L', r.relname,
      replace(replace(replace(replace(replace(r.d,
        'GSDN_Site_Master.xlsx', 'Sham_Site_Master.xlsx'),
        'GSDN Workspace', 'Sham Workspace'),
        'GSDN', 'Sham'),
        'Aljeel', 'Sham'),
        'الجيل', 'شام'));
    n := n + 1;
  END LOOP;
  FOR r IN
    SELECT c.relname, a.attname, col_description(c.oid, a.attnum) AS d
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
     WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
       AND col_description(c.oid, a.attnum) ~ 'GSDN|Aljeel|الجيل'
  LOOP
    EXECUTE format('COMMENT ON COLUMN public.%I.%I IS %L', r.relname, r.attname,
      replace(replace(replace(replace(replace(r.d,
        'GSDN_Site_Master.xlsx', 'Sham_Site_Master.xlsx'),
        'GSDN Workspace', 'Sham Workspace'),
        'GSDN', 'Sham'),
        'Aljeel', 'Sham'),
        'الجيل', 'شام'));
    n := n + 1;
  END LOOP;
  RAISE NOTICE '9980: renamed the old names in % comment(s)', n;
END $$;

-- 3. Stored texts: setting descriptions, register field labels, SLA notes.
DO $$
BEGIN
  IF to_regclass('public.settings') IS NOT NULL THEN
    UPDATE settings
       SET description = replace(replace(replace(replace(replace(description,
             'GSDN_Site_Master.xlsx', 'Sham_Site_Master.xlsx'),
             'GSDN Workspace', 'Sham Workspace'),
             'GSDN', 'Sham'),
             'Aljeel', 'Sham'),
             'الجيل', 'شام'),
           updated_at = now()
     WHERE description ~ 'GSDN|Aljeel|الجيل';
  END IF;
  IF to_regclass('public.register_fields') IS NOT NULL THEN
    UPDATE register_fields
       SET label_en = replace(replace(label_en, 'Aljeel', 'Sham'), 'GSDN', 'Sham'),
           label_ar = replace(label_ar, 'الجيل', 'شام')
     WHERE label_en ~ 'GSDN|Aljeel' OR label_ar LIKE '%الجيل%';
  END IF;
  IF to_regclass('public.sla_master_columns') IS NOT NULL THEN
    UPDATE sla_master_columns
       SET note = replace(replace(note, 'GSDN Workspace', 'Sham Workspace'), 'GSDN', 'Sham')
     WHERE note LIKE '%GSDN%';
  END IF;
END $$;

-- Self-check: no old name remains in a live function, comment or stored text.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
   WHERE ns.nspname = 'public' AND p.prokind IN ('f', 'p')
     AND (p.prosrc LIKE '%GSDN%' OR p.prosrc LIKE '%Aljeel%' OR p.prosrc LIKE '%الجيل%');
  IF n > 0 THEN RAISE EXCEPTION '9980: % function definition(s) still carry an old name', n; END IF;
  SELECT count(*) INTO n
    FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
   WHERE ns.nspname = 'public' AND obj_description(c.oid, 'pg_class') ~ 'GSDN|Aljeel|الجيل';
  IF n > 0 THEN RAISE EXCEPTION '9980: % table comment(s) still carry an old name', n; END IF;
END $$;
