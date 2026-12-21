-- 4030 (unification U-26, contract 0.15.4030): master_header_aliases joins entity_aliases as the kind master_header.
--
-- WHY. Region, role, site, contractor and user aliases share one table and one door (/import-aliases). The known renamed headers of the legacy Master import
-- (master_header_aliases, 0070) sat outside it. Now they are rows of entity_aliases with kind = master_header.
--
-- WHAT CHANGES.
--   - entity_aliases.kind also accepts master_header. A master header names a Master column (a letter such as CL), not a row with a uuid, so the table gets
--     target_key (the letter) and target_id may be empty for this kind only (a check keeps the two shapes apart). Existing rows and writers are unchanged.
--   - alias = alias_norm(header) as for every kind; label keeps the header exactly as written, and the import still compares it exactly (the check stays exact).
--   - every row of master_header_aliases is copied (same text, same is_active, same note). The old table stays for history and is no longer read.
--     The old key is letter+alias and entity_aliases holds an alias once per kind, so the same renamed header listed for two columns cannot be
--     copied twice: the migration refuses and names it instead of dropping one column's header silently.
--   - mi_stage_open reads the alias list from entity_aliases. It is patched in place from pg_get_functiondef() (the 9611 pattern), never rebuilt
--     from the 0132 copy, so only its two alias lookups change: its body, checks, owner, search_path and grants stay exactly as they are,
--     including the removal of its 5000-row cap by 9611, in whichever order the two migrations run.
-- No new table, role, permission, setting key or grant. Nothing about who may write an alias changes (still only the definer functions and migrations).

DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.entity_aliases'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%kind%' LOOP
    EXECUTE format('ALTER TABLE public.entity_aliases DROP CONSTRAINT %I', c);
  END LOOP;
END $$;
ALTER TABLE entity_aliases ADD CONSTRAINT entity_aliases_kind_check CHECK (kind IN ('site', 'contractor', 'user', 'master_header'));
ALTER TABLE entity_aliases ADD COLUMN IF NOT EXISTS target_key TEXT;
ALTER TABLE entity_aliases ALTER COLUMN target_id DROP NOT NULL;
ALTER TABLE entity_aliases ADD CONSTRAINT entity_aliases_target_shape CHECK (
  (kind = 'master_header' AND target_id IS NULL AND target_key IS NOT NULL) OR (kind <> 'master_header' AND target_id IS NOT NULL AND target_key IS NULL));
CREATE INDEX IF NOT EXISTS entity_aliases_target_key_idx ON entity_aliases (kind, target_key) WHERE target_key IS NOT NULL;

DO $$
DECLARE dup text;
BEGIN
  SELECT string_agg(format('%s (%s)', n, letters), '; ' ORDER BY n) INTO dup FROM (
    SELECT public.alias_norm(a.alias) AS n, string_agg(a.letter || ' "' || a.alias || '"', ', ' ORDER BY a.letter, a.alias) AS letters
    FROM public.master_header_aliases a GROUP BY public.alias_norm(a.alias) HAVING count(*) > 1) q;
  IF dup IS NOT NULL THEN
    RAISE EXCEPTION '4030: the same renamed header is listed for more than one Master column and entity_aliases holds it once: %. Remove or rename the duplicate in master_header_aliases, then run this migration again.', dup;
  END IF;
END $$;

-- ON CONFLICT only covers a second run of this migration: a duplicate inside master_header_aliases is refused above, never dropped.
INSERT INTO entity_aliases (kind, alias, label, target_id, target_key, source, is_active, note)
SELECT 'master_header', public.alias_norm(a.alias), a.alias, NULL, a.letter, 'manual', a.is_active, a.note FROM master_header_aliases a
ON CONFLICT (kind, alias) DO NOTHING;

COMMENT ON TABLE master_header_aliases IS 'U-26 (4030): superseded by entity_aliases kind master_header. Kept for history; nothing reads it any more.';

DO $$
DECLARE
  d text;
  o1 text := $q$SELECT m.group_mid || ' / ' || a.alias FROM public.master_columns m JOIN public.master_header_aliases a ON a.letter = m.letter AND a.is_active$q$;
  n1 text := $q$SELECT m.group_mid || ' / ' || a.label FROM public.master_columns m JOIN public.entity_aliases a ON a.kind = 'master_header' AND a.target_key = m.letter AND a.is_active$q$;
  o2 text := $q$SELECT a.alias FROM public.master_header_aliases a WHERE a.letter = cols.letter AND a.is_active$q$;
  n2 text := $q$SELECT a.label FROM public.entity_aliases a WHERE a.kind = 'master_header' AND a.target_key = cols.letter AND a.is_active$q$;
BEGIN
  IF to_regprocedure('public.mi_stage_open(text,text,bigint,text,jsonb,jsonb,integer,text)') IS NULL THEN
    RAISE EXCEPTION '4030: mi_stage_open does not exist';
  END IF;
  d := pg_get_functiondef('public.mi_stage_open(text,text,bigint,text,jsonb,jsonb,integer,text)'::regprocedure);
  IF position(o1 IN d) > 0 AND position(o2 IN d) > 0 THEN
    d := replace(replace(d, o1, n1), o2, n2);
    d := replace(d, 'a known renamed header of this column (master_header_aliases)', 'a known renamed header of this column (entity_aliases, kind master_header since 4030)');
    IF position('master_header_aliases' IN d) > 0 THEN RAISE EXCEPTION '4030: mi_stage_open still reads master_header_aliases, patch not applied'; END IF;
    EXECUTE d;
  ELSIF position(n1 IN d) = 0 OR position(n2 IN d) = 0 THEN
    RAISE EXCEPTION '4030: the alias lookups of mi_stage_open changed, patch not applied';
  END IF;
END $$;
