-- 99999988_settings_labels_backfill
-- Mirror: db/sql/99999988_settings_labels_backfill.sql (kept byte-identical).
-- NUMBERING: renumbered from 12732 on 2026-12-28 with 99999987: 12732 sorts before
-- 9639 creates settings_registry, so the backfill was a no-op on a
-- fresh database. 99999988 sorts after the registry exists.
--
-- Registry editor labels: every key renders with a label in both languages.
-- Rows whose editor jsonb lacks label_en/label_ar get a label derived from
-- the key itself (never an invented feature name); label_ar falls back to
-- the consumer surface Arabic name when one is declared, else to the
-- derived English label so the gap is visible in one place and reviewable,
-- instead of a blank control. Existing labels are never overwritten.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'settings_registry' AND column_name = 'editor') THEN
    UPDATE public.settings_registry r
       SET editor = coalesce(r.editor, '{}'::jsonb)
         || jsonb_build_object(
              'label_en', coalesce(nullif(btrim(r.editor ->> 'label_en'), ''),
                                   initcap(replace(replace(r.key, '.', ' '), '_', ' '))),
              'label_ar', coalesce(nullif(btrim(r.editor ->> 'label_ar'), ''),
                                   (SELECT nullif(btrim(c ->> 'ar'), '')
                                      FROM jsonb_array_elements(coalesce(r.consumers, '[]'::jsonb)) c
                                     WHERE nullif(btrim(c ->> 'ar'), '') IS NOT NULL
                                     LIMIT 1),
                                   initcap(replace(replace(r.key, '.', ' '), '_', ' ')))),
           updated_at = now()
     WHERE nullif(btrim(r.editor ->> 'label_en'), '') IS NULL
        OR nullif(btrim(r.editor ->> 'label_ar'), '') IS NULL;
  END IF;
END $$;
