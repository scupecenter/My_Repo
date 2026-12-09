-- 9556_idle_recipe_seeds: the default idle-record recipes of the automation builder (automation gap 10; the seed slice 8038 deferred with
-- the note "seeds are PR 4281" — this is that seed). Notifications only, additive.
-- Mirror: db/sql/9556_idle_recipe_seeds.sql (kept identical to prisma/migrations/9556_idle_recipe_seeds/migration.sql).
--
-- One record_idle recipe for each main register that exists and is enabled: a record that stays in the entry state, untouched for 14
-- business days (8038 counts working days on the working-day calendar), notifies the entry holders of the record's region with an EN/AR
-- template (8038 renders {{record}} per recipient locale).
-- This folds in the rule set of the retired alert_rules seed (1612_alert_defaults, PR #1708, superseded): the same registers and the
-- same 14 days, carried to the recipe engine. The old 'permits' key is today's 'permits_hse' (renamed since 1612); both keys are listed and
-- the guard picks whichever exists and is enabled. The policy is unchanged and follows the standing rule for new automatic options: every
-- default is created SWITCHED OFF. An admin switches it on in Settings > Alerts > Recipes; a recipe that exists is never touched, so the
-- seed is idempotent and a rerun changes nothing.
-- Additive. SAFE TO REPEAT. No table, grant, role or permission key change: the insert runs as the migration role, which the
-- rls_seed_write policy of 4240 allows. No new endpoint and no contract change.

DO $$
DECLARE d record; n integer := 0;
BEGIN
  FOR d IN SELECT rd.register_key, rd.name_en, rd.name_ar FROM public.register_definitions rd
            WHERE rd.is_active AND rd.enabled
              AND rd.register_key IN ('acquisition', 'procurement', 'change_control', 'issues', 'risks', 'rf_design', 'permits', 'permits_hse', 'gecol', 'hlc')
            ORDER BY rd.sort_order, rd.register_key LOOP
    IF NOT EXISTS (SELECT 1 FROM public.automation_recipes r
                    WHERE r.register_key = d.register_key AND r.trigger_event = 'record_idle') THEN
      INSERT INTO public.automation_recipes (name, register_key, trigger_event, trigger_value, trigger_days, actions, enabled)
      VALUES ('Idle ' || d.name_en || ' record (14 business days)', d.register_key, 'record_idle', 'entry', 14,
              jsonb_build_array(jsonb_build_object(
                'kind', 'notify',
                'target', 'entry_holders',
                'title_en', d.name_en || ': {{record}} has been in entry for 14 business days',
                'title_ar', coalesce(d.name_ar, d.name_en) || ': السجل {{record}} في حالة الإدخال منذ 14 يوم عمل',
                'body_en', 'No change for 14 business days. Open the record and move it on, or leave a comment.',
                'body_ar', 'لا تغيير منذ 14 يوم عمل. افتح السجل وحرّكه أو اترك تعليقاً.')),
              false);
      n := n + 1;
    END IF;
  END LOOP;
  RAISE NOTICE '9556_idle_recipe_seeds: % idle recipes seeded, all switched off', n;
END $$;
