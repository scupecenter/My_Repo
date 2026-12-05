-- STA / ST orders and the analysis provider (full-automation review 2026-12-05, gap G9; docs/plans/2026-12-05-team-scope-analysis.md).
-- NEEDS THE OWNER'S GO BEFORE IT IS MERGED: it widens two CHECK constraints and the Settings > Team / scope match screen.
-- Owner answer Q97 / Q143: an STA or ST order buys the analysis from a provider, so no CW or TE team is required; a team that is named needs an analysis-qualified
-- specialization and an explicit scope-match entry; Survey or CW do not qualify. Since 0061 both func_group CHECKs allowed only CW and TE, so an analysis specialization could
-- never be allowed on STA / ST. This migration:
--   1. widens team_specializations.func_groups and team_scope_match_groups.func_group to CW, TE and AN (analysis);
--   2. seeds ONE specialization ANALYSIS (group AN, INACTIVE) and the scope-match group rows (STA, AN) and (ST, AN). While ANALYSIS is inactive the rows match nothing (the
--      check joins active specializations only), so no order or team changes until an administrator activates it in Settings;
--   3. patches admin_save_team_scope_match() and team_scope_match_json() in place (anchored, idempotent) so the AN group can be ticked per scope and shown;
--   4. patches team_scope_problem() in place: for STA and ST the refusal says the order needs a team with an analysis specialization.
-- Unchanged: an order without a team is accepted, the no-contract warning, every CW and TE rule. A CW scope with an AN team is refused (the scope does not allow AN).
-- Mirror: apps/api/prisma/migrations/4218_team_scope_analysis/migration.sql (byte-identical). SAFE TO REPEAT.
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.team_specializations'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%func_groups%' LOOP
    EXECUTE format('ALTER TABLE public.team_specializations DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.team_specializations ADD CONSTRAINT team_specializations_func_groups_check CHECK (func_groups <@ ARRAY['CW', 'TE', 'AN']::text[]);
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.team_scope_match_groups'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%func_group%' LOOP
    EXECUTE format('ALTER TABLE public.team_scope_match_groups DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.team_scope_match_groups ADD CONSTRAINT team_scope_match_groups_func_group_check CHECK (func_group IN ('CW', 'TE', 'AN'));
END $$;

INSERT INTO team_specializations (code, label_en, label_ar, aliases, is_active, sort_order, func_groups)
SELECT 'ANALYSIS', 'Analysis (STA/ST)', 'التحليل (STA/ST)', ARRAY[]::text[], false, 90, ARRAY['AN']
WHERE NOT EXISTS (SELECT 1 FROM team_specializations WHERE code = 'ANALYSIS');

INSERT INTO team_scope_match_groups (scope, func_group)
SELECT s.scope, 'AN' FROM team_scope_match_scopes s WHERE s.scope IN ('STA', 'ST')
ON CONFLICT DO NOTHING;

DO $$
DECLARE def text; n int; prev text;
BEGIN
  def := pg_get_functiondef('public.admin_save_team_scope_match(jsonb,text,integer)'::regprocedure);
  IF position('''AN''' IN def) = 0 THEN
    IF position('NOT IN (''CW'', ''TE'')' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_team_scope_match() text has changed, cannot patch'; END IF;
    prev := def;
    def := replace(def, 'NOT IN (''CW'', ''TE'')', 'NOT IN (''CW'', ''TE'', ''AN'')');
    IF def = prev THEN RAISE EXCEPTION 'patch step changed nothing: step 1'; END IF;
    prev := def;
    def := replace(def, 'IN (''CW'', ''TE'') THEN', 'IN (''CW'', ''TE'', ''AN'') THEN');
    IF def = prev THEN RAISE EXCEPTION 'patch step changed nothing: step 2'; END IF;
    prev := def;
    def := replace(def, 'jsonb_array_length(el -> ''groups'') > 2', 'jsonb_array_length(el -> ''groups'') > 3');
    IF def = prev THEN RAISE EXCEPTION 'patch step changed nothing: step 3'; END IF;
    prev := def;
    def := replace(def, 'CW, TE or null.', 'CW, TE, AN or null.');
    IF def = prev THEN RAISE EXCEPTION 'patch step changed nothing: step 4'; END IF;
    prev := def;
    def := replace(def, 'A list of the groups CW and TE.', 'A list of the groups CW, TE and AN.');
    IF def = prev THEN RAISE EXCEPTION 'patch step changed nothing: step 5'; END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.team_scope_match_json()'::regprocedure);
  IF position('"AN"' IN def) = 0 THEN
    IF position('''["CW", "TE"]''::jsonb' IN def) = 0 THEN RAISE EXCEPTION 'team_scope_match_json() text has changed, cannot patch'; END IF;
    prev := def;
    def := replace(def, '''["CW", "TE"]''::jsonb', '''["CW", "TE", "AN"]''::jsonb');
    IF def = prev THEN RAISE EXCEPTION 'patch step changed nothing: step 6'; END IF;
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.team_scope_problem(text,uuid)'::regprocedure);
  IF position('analysis specialization' IN def) = 0 THEN
    n := position('''message'', ''A '' || labels || '' team ('' || coalesce(tname, ''?'') || '') cannot take a '' || p_scope || '' order (Settings, team / scope match).''' IN def);
    IF n = 0 THEN RAISE EXCEPTION 'team_scope_problem() text has changed, cannot patch'; END IF;
    prev := def;
    def := replace(def, '''message'', ''A '' || labels || '' team ('' || coalesce(tname, ''?'') || '') cannot take a '' || p_scope || '' order (Settings, team / scope match).''',
      '''message'', CASE WHEN p_scope IN (''STA'', ''ST'') THEN ''A '' || p_scope || '' order needs a team with an analysis specialization; the team '' || coalesce(tname, ''?'') || '' (''|| labels || '') does not qualify (Settings, team / scope match).'''
      || E'\n        ELSE ''A '' || labels || '' team ('' || coalesce(tname, ''?'') || '') cannot take a '' || p_scope || '' order (Settings, team / scope match).'' END');
    IF def = prev THEN RAISE EXCEPTION 'patch step changed nothing: step 7'; END IF;
    EXECUTE def;
  END IF;
END $$;
