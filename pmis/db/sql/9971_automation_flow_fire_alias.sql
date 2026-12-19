-- ---------------------------------------------------------------------------------------------------------------------
-- 9971_automation_flow_fire_alias: repair automation_flow_fire for the record trigger kinds
-- (state_changed, date_reached, record_idle) and the webhook action.
-- Mirror: db/sql/9971_automation_flow_fire_alias.sql (kept identical to prisma/migrations/9971_automation_flow_fire_alias/migration.sql).
--
-- WHY. automation_flow_fire (4297) declares a record variable named d and also aliases
-- register_definitions as d in two queries. PL/pgSQL reads d.module_key as a field of the
-- unassigned record variable, so firing a record-kind rule fails with
-- 'record "d" is not assigned yet' before any action runs; the weekly and event kinds take
-- other branches (the event branch already aliases dd) and never hit it. The six-channel
-- end-to-end proof (decision 335, carrier #4047) is the first test to fire a record kind.
-- This migration patches the two aliases to dd in place (the 9941 pattern), guarded and
-- idempotent: a definition that no longer carries the broken alias is left alone.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.automation_flow_fire(uuid,text,text,jsonb)'::regprocedure);
  IF position('SELECT d.module_key, d.name_en INTO mod, reg FROM public.register_definitions d WHERE d.register_key = rec.register_key' IN def) > 0 THEN
    def := replace(def,
      'SELECT d.module_key, d.name_en INTO mod, reg FROM public.register_definitions d WHERE d.register_key = rec.register_key',
      'SELECT dd.module_key, dd.name_en INTO mod, reg FROM public.register_definitions dd WHERE dd.register_key = rec.register_key');
  END IF;
  IF position('(SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = pend.target_register)' IN def) > 0 THEN
    def := replace(def,
      '(SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = pend.target_register)',
      '(SELECT dd.module_key FROM public.register_definitions dd WHERE dd.register_key = pend.target_register)');
  END IF;
  IF position('register_definitions d WHERE d.register_key' IN def) > 0 THEN
    RAISE EXCEPTION 'automation_flow_fire: a register_definitions alias still shadows the record variable d';
  END IF;
  EXECUTE def;
END $$;
