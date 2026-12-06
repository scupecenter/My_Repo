-- 5156 STA / ST analysis scope match (completes D37; owner answers Q97, Q141, Q143). Mirror: db/sql/5156_an_analysis_scope_match.sql (kept identical).
--
-- STA and ST are analysis types of task B5 (stage 2 PRE-CW, conditional, done by an analysis provider). Orders with scope STA or ST refused any named
-- team (0043 placeholder: no group, no code allowed), and since 0061 / 0066 the groups of team_specializations.func_groups and
-- team_scope_match_groups.func_group were limited to CW and TE, so no team could ever be qualified.
--   1. Both CHECKs accept the group 'AN' (analysis).
--   2. admin_save_team_scope_match and team_scope_match_json are patched in place (anchored, idempotent, from pg_get_functiondef): the groups of a
--      specialization and of a scope may be CW, TE and AN (up to three), and the table reports the groups CW, TE, AN.
--   3. One analysis specialization ANALYSIS ("Analysis provider") of group AN is seeded INACTIVE (the admin activates it in Settings > Scope Match
--      and then picks it in the Contractors register); the list TeamSpecialization is mirrored by the existing sync.
--   4. STA and ST allow the group AN only, when the admin has not set them (no allowed group and no allowed code). CW and TE stay refused for them
--      unless the admin ticks them. An order with no team is still not checked (the provider is verified through the contractor / contract).
--   5. team_scope_problem is patched in place: for STA and ST the refusal says the scope needs an analysis specialization (reg_team_scope_check
--      and the save warnings use that message).
-- No table, no column, no permission key, no role, no grant; the version of the match table moves when the seed rows are added.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The CHECKs
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT con.conname, con.conrelid::regclass::text AS tbl FROM pg_constraint con
           WHERE con.contype = 'c' AND con.conrelid IN ('public.team_specializations'::regclass, 'public.team_scope_match_groups'::regclass)
             AND pg_get_constraintdef(con.oid) ~ 'func_group' AND pg_get_constraintdef(con.oid) ~ '''CW''' AND pg_get_constraintdef(con.oid) !~ '''AN'''
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.tbl, c.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'team_specializations_func_groups_an_check' AND conrelid = 'public.team_specializations'::regclass) THEN
    ALTER TABLE public.team_specializations ADD CONSTRAINT team_specializations_func_groups_an_check CHECK (func_groups <@ ARRAY['CW', 'TE', 'AN']::TEXT[]);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'team_scope_match_groups_func_group_an_check' AND conrelid = 'public.team_scope_match_groups'::regclass) THEN
    ALTER TABLE public.team_scope_match_groups ADD CONSTRAINT team_scope_match_groups_func_group_an_check CHECK (func_group IN ('CW', 'TE', 'AN'));
  END IF;
END $$;
COMMENT ON COLUMN public.team_specializations.func_groups IS 'Q292, D37: the functional groups (CW, TE, AN analysis) of the specialization; a scope that allows a group allows every active specialization of it.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The writer and the reader accept AN (in-place patches)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE v text; n text;
BEGIN
  v := pg_get_functiondef('public.admin_save_team_scope_match(jsonb,text,integer)'::regprocedure);
  IF position('''AN''' IN v) = 0 THEN
    n := replace(v, 'NOT IN (''CW'', ''TE'')', 'NOT IN (''CW'', ''TE'', ''AN'')');
    n := replace(n, '''CW, TE or null.''', '''CW, TE, AN or null.''');
    n := replace(n, '''A list of the groups CW and TE.''', '''A list of the groups CW, TE and AN.''');
    n := replace(n, 'jsonb_array_length(el -> ''groups'') > 2', 'jsonb_array_length(el -> ''groups'') > 3');
    IF n = v OR position('NOT IN (''CW'', ''TE'', ''AN'')' IN n) = 0 OR position('> 3' IN n) = 0 THEN
      RAISE EXCEPTION 'admin_save_team_scope_match: patch anchors not found';
    END IF;
    EXECUTE n;
  END IF;
  v := pg_get_functiondef('public.team_scope_match_json()'::regprocedure);
  IF position('"AN"' IN v) = 0 THEN
    n := replace(v, '''["CW", "TE"]''::jsonb', '''["CW", "TE", "AN"]''::jsonb');
    IF n = v THEN RAISE EXCEPTION 'team_scope_match_json: patch anchor not found'; END IF;
    EXECUTE n;
  END IF;
  v := pg_get_functiondef('public.team_scope_problem(text,uuid)'::regprocedure);
  IF position('needs an analysis specialization' IN v) = 0 THEN
    n := replace(v, '''message'', ''A '' || labels || '' team ('' || coalesce(tname, ''?'') || '') cannot take a '' || p_scope || '' order (Settings, team / scope match).''',
      '''message'', CASE WHEN p_scope IN (''STA'', ''ST'') THEN ''The scope '' || p_scope || '' needs an analysis specialization; a '' || labels || '' team ('' || coalesce(tname, ''?'') || '') cannot take it (Settings, team / scope match).'' '
      || 'ELSE ''A '' || labels || '' team ('' || coalesce(tname, ''?'') || '') cannot take a '' || p_scope || '' order (Settings, team / scope match).'' END');
    IF n = v THEN RAISE EXCEPTION 'team_scope_problem: patch anchor not found'; END IF;
    EXECUTE n;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3 and 4. The analysis specialization (inactive) and the analysis group on STA and ST
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE n integer := 0; k integer;
BEGIN
  INSERT INTO public.team_specializations (code, label_en, label_ar, func_groups, sort_order, is_active)
  SELECT 'ANALYSIS', 'Analysis provider', 'جهة التحليل', ARRAY['AN']::TEXT[], coalesce(max(sort_order), 0) + 10, false FROM public.team_specializations
  ON CONFLICT (code) DO NOTHING;
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  INSERT INTO public.team_scope_match_groups (scope, func_group)
  SELECT s.scope, 'AN' FROM public.team_scope_match_scopes s
  WHERE s.scope IN ('STA', 'ST')
    AND NOT EXISTS (SELECT 1 FROM public.team_scope_match_groups g WHERE g.scope = s.scope)
    AND NOT EXISTS (SELECT 1 FROM public.team_scope_match c WHERE c.scope = s.scope AND c.allowed)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  IF n > 0 THEN UPDATE public.team_scope_match_meta SET version = version + 1, updated_at = now() WHERE id; END IF;
END $$;
