-- 4240_automation_recipes: user-configurable no-code automations, trigger -> action recipes (records review 2026-12-05, gap I-1; docs/plans/2026-12-05-automation-recipes.md).
--
-- The largest end-user gap in the review (§5.7 item 16): every platform the review compares against has a trigger -> action builder; we had only
-- DB triggers and the two propose-only mechanisms (link_triggers 0629, register_link_fills 0772), both shipped with zero rules and neither writable
-- from a builder. This migration adds the builder's data model and engine; the API (settings/automation-recipes) and the Settings page
-- (Settings > Alerts > Recipes) sit on top of it. It does NOT build a parallel automation engine: the daily job step that runs the scheduled
-- recipes is one call to automation_recipes_run(), next to the link_triggers step, and the synchronous path is one row trigger.
--
-- What it adds:
--   1. automation_recipes: one row per recipe. Trigger: record_created | record_updated | field_changed | status_entered | scheduled.
--      field_changed names one field of the register; status_entered names one record state; scheduled names an interval in hours plus an
--      optional one-field filter. Actions (jsonb, 1..10): assign, set_field, notify (EXECUTED in this slice), set_status, comment,
--      create_task, create_record, webhook (VALIDATED and stored, executed in phase 2 — see the plan doc).
--   2. automation_runs: the journal of every firing (fired / skipped / failed), who and when. A notification is never sent twice for the
--      same recipe + record + action inside an hour.
--   3. automation_recipe_save / automation_recipes_json / automation_recipe_preview / automation_recipe_runs_json (System Admin, reason,
--      audit, If-Match-style rev) and automation_recipes_run() (the job: scheduled recipes only).
--   4. Trigger a_automation_recipes BEFORE INSERT OR UPDATE OF data, state ON register_records. It fires EARLY on purpose (the name sorts
--      before b_register_links and register_records_computed) so a set_field/assign the recipe makes is still seen by the link check, the
--      computed fields and the validation of the same save. Mutations apply only while the record is in entry or in_review: an approved
--      record is never rewritten in place (whole-record versioning); the run is logged as skipped instead. Notify writes a notification.
--      The trigger does nothing while seeding, and nothing while the job runner is applying actions itself (app.automation_runner flag).
--   5. Trigger-budget: this is the one new register_records trigger the budget test allows by raising the cap in the same PR (total 49 -> 50,
--      insert 31 -> 32, update 43 -> 44, data_save 32 -> 33); the reason is recorded in docs/ops/trigger-load.md. The function returns after
--      one indexed lookup when no enabled recipe matches the register, so a save with no recipes pays ~1 query.
-- Additive. SAFE TO REPEAT. No grant, role or permission key changes: the doors require a System Admin (admin.settings), the same gate as the
-- link triggers; the trigger itself runs as pmis_definer.
-- Mirror: db/sql/4240_automation_recipes.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.automation_recipes (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                  text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  register_key          text NOT NULL REFERENCES public.register_definitions (register_key) ON DELETE CASCADE ON UPDATE CASCADE,
  trigger_event         text NOT NULL CHECK (trigger_event IN ('record_created', 'record_updated', 'field_changed', 'status_entered', 'scheduled')),
  trigger_field         text CHECK (trigger_field IS NULL OR trigger_field ~ '^[a-z][a-z0-9_]{0,40}$'),
  trigger_value         text CHECK (trigger_value IS NULL OR trigger_value IN ('entry', 'in_review', 'in_approval', 'approved', 'voided')),
  schedule_every_hours  integer CHECK (schedule_every_hours IS NULL OR schedule_every_hours BETWEEN 1 AND 720),
  trigger_filter        jsonb NOT NULL DEFAULT '{}'::jsonb,
  actions               jsonb NOT NULL DEFAULT '[]'::jsonb,
  enabled               boolean NOT NULL DEFAULT false,
  last_run_at           timestamptz,
  rev                   integer NOT NULL DEFAULT 1,
  created_by            uuid REFERENCES public.users (id),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS automation_recipes_register ON public.automation_recipes (register_key, enabled);

CREATE TABLE IF NOT EXISTS public.automation_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_id   uuid NOT NULL REFERENCES public.automation_recipes (id) ON DELETE CASCADE,
  record_id   uuid,
  event       text NOT NULL,
  status      text NOT NULL CHECK (status IN ('fired', 'skipped', 'failed')),
  detail      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS automation_runs_recipe ON public.automation_runs (recipe_id, created_at DESC);

ALTER TABLE public.automation_recipes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_recipes FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.automation_recipes FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
CREATE POLICY rls_definer ON public.automation_recipes FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
ALTER TABLE public.automation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.automation_runs FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
CREATE POLICY rls_definer ON public.automation_runs FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

-- The shared shape check for a recipe object (the save door and the preview use it). Returns the errors array, empty when the recipe is valid.
CREATE OR REPLACE FUNCTION public.automation_recipe_check(p_recipe jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; ev text; a jsonb; i int := 0; k text; kinds text[] := ARRAY[]::text[];
  fld text; val text; tgt jsonb; n int;
BEGIN
  IF jsonb_typeof(p_recipe) <> 'object' THEN RETURN jsonb_build_array(public.reg_err_item('/', 'invalid', 'A recipe is an object.')); END IF;
  FOR k IN SELECT jsonb_object_keys(p_recipe) LOOP
    IF k NOT IN ('name', 'register_key', 'trigger_event', 'trigger_field', 'trigger_value', 'schedule_every_hours', 'trigger_filter', 'actions', 'enabled') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF char_length(btrim(coalesce(p_recipe ->> 'name', ''))) NOT BETWEEN 1 AND 120 THEN
    errs := errs || public.reg_err_item('/name', 'invalid', 'A name of 1 to 120 characters.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = p_recipe ->> 'register_key') THEN
    errs := errs || public.reg_err_item('/register_key', 'unknown_register', 'Not a register.');
  END IF;
  ev := p_recipe ->> 'trigger_event';
  IF ev NOT IN ('record_created', 'record_updated', 'field_changed', 'status_entered', 'scheduled') THEN
    errs := errs || public.reg_err_item('/trigger_event', 'invalid', 'record_created, record_updated, field_changed, status_entered or scheduled.');
  END IF;
  IF ev = 'field_changed' THEN
    IF coalesce(p_recipe ->> 'trigger_field', '') = '' THEN
      errs := errs || public.reg_err_item('/trigger_field', 'required', 'A field_changed trigger names one field.');
    ELSIF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_recipe ->> 'register_key' AND f.code = p_recipe ->> 'trigger_field' AND f.is_active AND NOT f.derived) THEN
      errs := errs || public.reg_err_item('/trigger_field', 'invalid', 'An active field of the register (not derived).');
    END IF;
  ELSIF ev = 'status_entered' THEN
    IF coalesce(p_recipe ->> 'trigger_value', '') NOT IN ('entry', 'in_review', 'in_approval', 'approved', 'voided') THEN
      errs := errs || public.reg_err_item('/trigger_value', 'invalid', 'A record state.');
    END IF;
  ELSIF ev = 'scheduled' THEN
    IF jsonb_typeof(p_recipe -> 'schedule_every_hours') <> 'number' OR (p_recipe ->> 'schedule_every_hours')::numeric NOT BETWEEN 1 AND 720
       OR (p_recipe ->> 'schedule_every_hours')::numeric <> trunc((p_recipe ->> 'schedule_every_hours')::numeric) THEN
      errs := errs || public.reg_err_item('/schedule_every_hours', 'invalid', 'Whole hours, 1 to 720.');
    END IF;
  END IF;
  IF jsonb_typeof(p_recipe -> 'trigger_filter') NOT IN ('object', 'null') THEN
    errs := errs || public.reg_err_item('/trigger_filter', 'invalid', 'An object, or empty.');
  ELSIF jsonb_typeof(p_recipe -> 'trigger_filter') = 'object' AND p_recipe -> 'trigger_filter' <> '{}'::jsonb THEN
    fld := p_recipe -> 'trigger_filter' ->> 'field';
    IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_recipe ->> 'register_key' AND f.code = fld AND f.is_active) THEN
      errs := errs || public.reg_err_item('/trigger_filter/field', 'invalid', 'An active field of the register.');
    END IF;
    IF coalesce(p_recipe -> 'trigger_filter' ->> 'op', '') NOT IN ('eq', 'ne', 'empty', 'not_empty') THEN
      errs := errs || public.reg_err_item('/trigger_filter/op', 'invalid', 'eq, ne, empty or not_empty.');
    END IF;
  END IF;
  IF jsonb_typeof(p_recipe -> 'actions') <> 'array' THEN
    errs := errs || public.reg_err_item('/actions', 'invalid', 'A list of actions.');
    RETURN errs;
  END IF;
  n := jsonb_array_length(p_recipe -> 'actions');
  IF n < 1 OR n > 10 THEN errs := errs || public.reg_err_item('/actions', 'invalid', '1 to 10 actions.'); END IF;
  FOR a IN SELECT value FROM jsonb_array_elements(p_recipe -> 'actions') LOOP
    k := a ->> 'kind';
    IF k NOT IN ('assign', 'set_field', 'notify', 'set_status', 'comment', 'create_task', 'create_record', 'webhook') THEN
      errs := errs || public.reg_err_item('/actions/' || i || '/kind', 'invalid', 'assign, set_field, notify, set_status, comment, create_task, create_record or webhook.');
    ELSE
      IF k = 'assign' AND 'assign' = ANY (kinds) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/kind', 'duplicate', 'One assign action at most.');
      ELSIF k = 'set_field' AND ('set_field:' || coalesce(a ->> 'field', '')) = ANY (kinds) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/field', 'duplicate', 'One set_field per field at most.');
      ELSE
        kinds := kinds || CASE WHEN k = 'set_field' THEN 'set_field:' || coalesce(a ->> 'field', '') ELSE k END;
      END IF;
    END IF;
    IF k = 'assign' THEN
      IF coalesce(a ->> 'user_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (a ->> 'user_id')::uuid) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/user_id', 'invalid', 'A user id.');
      END IF;
    ELSIF k = 'set_field' THEN
      fld := a ->> 'field';
      IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_recipe ->> 'register_key' AND f.code = fld AND f.is_active AND NOT f.derived) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/field', 'invalid', 'An active field of the register (not derived).');
      ELSE
        val := a ->> 'value';
        IF val IS NULL THEN errs := errs || public.reg_err_item('/actions/' || i || '/value', 'required', 'A value.');
        ELSIF (SELECT f.field_type FROM public.register_fields f WHERE f.register_key = p_recipe ->> 'register_key' AND f.code = fld) = 'number'
              AND val !~ '^-?[0-9]+(\.[0-9]+)?$' THEN
          errs := errs || public.reg_err_item('/actions/' || i || '/value', 'invalid', 'A number.');
        ELSIF (SELECT f.field_type FROM public.register_fields f WHERE f.register_key = p_recipe ->> 'register_key' AND f.code = fld) = 'date'
              AND val !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
          errs := errs || public.reg_err_item('/actions/' || i || '/value', 'invalid', 'A date (YYYY-MM-DD).');
        ELSIF char_length(val) > 1000 THEN
          errs := errs || public.reg_err_item('/actions/' || i || '/value', 'invalid', 'At most 1000 characters.');
        END IF;
      END IF;
    ELSIF k = 'notify' THEN
      tgt := a -> 'target';
      IF NOT (tgt = '"entry_holders"'::jsonb OR tgt = '"ball_in_court"'::jsonb
              OR (jsonb_typeof(tgt) = 'object' AND (tgt ->> 'user_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (tgt ->> 'user_id')::uuid))) THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/target', 'invalid', 'entry_holders, ball_in_court or a user id.');
      END IF;
      IF char_length(btrim(coalesce(a ->> 'title', ''))) NOT BETWEEN 1 AND 120 THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/title', 'invalid', 'A title of 1 to 120 characters.');
      END IF;
    ELSIF k = 'set_status' THEN
      IF coalesce(a ->> 'status', '') NOT IN ('entry', 'in_review', 'in_approval', 'approved', 'voided') THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/status', 'invalid', 'A record state.');
      END IF;
    ELSIF k = 'comment' THEN
      IF char_length(btrim(coalesce(a ->> 'text', ''))) NOT BETWEEN 1 AND 1000 THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/text', 'invalid', 'A comment of 1 to 1000 characters.');
      END IF;
    ELSIF k = 'create_task' THEN
      IF coalesce(a ->> 'task_code', '') = '' OR NOT EXISTS (SELECT 1 FROM public.task_definitions d WHERE d.code = a ->> 'task_code') THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/task_code', 'invalid', 'A task code.');
      END IF;
    ELSIF k = 'create_record' THEN
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = a ->> 'register_key') THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/register_key', 'unknown_register', 'Not a register.');
      END IF;
    ELSIF k = 'webhook' THEN
      IF coalesce(a ->> 'url', '') !~ '^https://[^/[:space:]]+' THEN
        errs := errs || public.reg_err_item('/actions/' || i || '/url', 'invalid', 'An https URL.');
      END IF;
    END IF;
    i := i + 1;
  END LOOP;
  RETURN errs;
END $$;

-- The builder's read: recipes plus the catalogue the builder needs (registers and their writable fields, states). System Admin only.
CREATE OR REPLACE FUNCTION public.automation_recipes_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object(
    'recipes', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'register_key', r.register_key, 'trigger_event', r.trigger_event,
        'trigger_field', r.trigger_field, 'trigger_value', r.trigger_value, 'schedule_every_hours', r.schedule_every_hours, 'trigger_filter', r.trigger_filter,
        'actions', r.actions, 'enabled', r.enabled, 'rev', r.rev, 'runs', (SELECT count(*) FROM public.automation_runs x WHERE x.recipe_id = r.id),
        'last_fired', (SELECT max(x.created_at) FROM public.automation_runs x WHERE x.recipe_id = r.id AND x.status = 'fired'))
        ORDER BY r.register_key, r.name), '[]'::jsonb) FROM public.automation_recipes r),
    'registers', (SELECT coalesce(jsonb_agg(jsonb_build_object('register_key', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar,
        'fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'field_type', f.field_type) ORDER BY f.code), '[]'::jsonb)
                    FROM public.register_fields f WHERE f.register_key = d.register_key AND f.is_active AND NOT f.derived))
        ORDER BY d.register_key), '[]'::jsonb) FROM public.register_definitions d WHERE d.enabled),
    'states', '["entry", "in_review", "in_approval", "approved", "voided"]'::jsonb,
    'executed_now', '["assign", "set_field", "notify"]'::jsonb,
    'phase_2', '["set_status", "comment", "create_task", "create_record", "webhook"]'::jsonb);
END $$;

-- The save door: insert or update one recipe. System Admin, reason, audit, rev bump on update.
CREATE OR REPLACE FUNCTION public.automation_recipe_save(p_id uuid, p_recipe jsonb, p_reason text, p_enabled boolean DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb; cur public.automation_recipes%ROWTYPE; before jsonb; after jsonb; rid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  errs := public.automation_recipe_check(p_recipe);
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.automation_recipes WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such recipe.')); END IF;
    SELECT to_jsonb(cur) - 'created_at' - 'updated_at' INTO before;
    UPDATE public.automation_recipes SET name = btrim(p_recipe ->> 'name'), register_key = p_recipe ->> 'register_key',
      trigger_event = p_recipe ->> 'trigger_event', trigger_field = nullif(p_recipe ->> 'trigger_field', ''), trigger_value = nullif(p_recipe ->> 'trigger_value', ''),
      schedule_every_hours = CASE WHEN jsonb_typeof(p_recipe -> 'schedule_every_hours') = 'number' THEN (p_recipe ->> 'schedule_every_hours')::int END,
      trigger_filter = coalesce(p_recipe -> 'trigger_filter', '{}'::jsonb), actions = p_recipe -> 'actions',
      enabled = coalesce(p_enabled, cur.enabled), rev = cur.rev + 1, updated_at = now() WHERE id = p_id;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.automation_recipes x WHERE x.id = p_id;
    PERFORM public.log_audit_write('automation_recipe_update', 'automation_recipe', p_id::text, before, after, btrim(p_reason));
    rid := p_id;
  ELSE
    INSERT INTO public.automation_recipes (name, register_key, trigger_event, trigger_field, trigger_value, schedule_every_hours, trigger_filter, actions, enabled, created_by)
    VALUES (btrim(p_recipe ->> 'name'), p_recipe ->> 'register_key', p_recipe ->> 'trigger_event', nullif(p_recipe ->> 'trigger_field', ''),
      nullif(p_recipe ->> 'trigger_value', ''),
      CASE WHEN jsonb_typeof(p_recipe -> 'schedule_every_hours') = 'number' THEN (p_recipe ->> 'schedule_every_hours')::int END,
      coalesce(p_recipe -> 'trigger_filter', '{}'::jsonb), p_recipe -> 'actions', coalesce(p_enabled, false), public.app_actor())
    RETURNING id INTO rid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.automation_recipes x WHERE x.id = rid;
    PERFORM public.log_audit_write('automation_recipe_create', 'automation_recipe', rid::text, NULL, after, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('id', rid);
END $$;

-- The dry run: what a recipe would fire on now. Writes nothing.
CREATE OR REPLACE FUNCTION public.automation_recipe_preview(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.automation_recipes%ROWTYPE; total int; sample jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT * INTO r FROM public.automation_recipes WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such recipe.')); END IF;
  SELECT count(*) INTO total FROM public.register_records x WHERE x.register_key = r.register_key AND x.is_current AND x.state <> 'voided';
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'code', q.data ->> 'code') ORDER BY q.created_at DESC), '[]'::jsonb) INTO sample
    FROM (SELECT x.id, x.data, x.created_at FROM public.register_records x WHERE x.register_key = r.register_key AND x.is_current AND x.state <> 'voided' ORDER BY x.created_at DESC LIMIT 5) q;
  RETURN jsonb_build_object('dry_run', true, 'recipe', r.name, 'register_key', r.register_key, 'trigger_event', r.trigger_event,
    'current_records', total, 'sample', sample,
    'executed_now', (SELECT coalesce(jsonb_agg(DISTINCT a ->> 'kind'), '[]'::jsonb) FROM jsonb_array_elements(r.actions) a WHERE a ->> 'kind' IN ('assign', 'set_field', 'notify')),
    'phase_2', (SELECT coalesce(jsonb_agg(DISTINCT a ->> 'kind'), '[]'::jsonb) FROM jsonb_array_elements(r.actions) a WHERE a ->> 'kind' NOT IN ('assign', 'set_field', 'notify')));
END $$;

-- The run journal for one recipe (or all when NULL). System Admin only.
CREATE OR REPLACE FUNCTION public.automation_recipe_runs_json(p_recipe uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'recipe_id', x.recipe_id, 'record_id', x.record_id, 'event', x.event,
      'status', x.status, 'detail', x.detail, 'created_at', x.created_at) ORDER BY x.created_at DESC, x.id)
    FROM (SELECT * FROM public.automation_runs WHERE p_recipe IS NULL OR recipe_id = p_recipe ORDER BY created_at DESC LIMIT 100) x), '[]'::jsonb);
END $$;

-- One notify action: the recipients of a recipe action for a record. entry_holders = the Matrix entry holders of the record's register+region
-- (same source as the link-trigger proposals); ball_in_court = whoever holds the record now.
CREATE OR REPLACE FUNCTION public.automation_notify_targets(p_recipe public.automation_recipes, p_record public.register_records, p_action jsonb) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE tgt jsonb := p_action -> 'target'; out uuid[] := ARRAY[]::uuid[];
BEGIN
  IF tgt = '"entry_holders"'::jsonb THEN
    SELECT array_agg(DISTINCT e.user_id) INTO out FROM public.reg_entry_holders(p_record.register_key, p_record.region_id) e;
  ELSIF tgt = '"ball_in_court"'::jsonb THEN
    IF p_record.ball_in_court_user_id IS NOT NULL THEN out := ARRAY[p_record.ball_in_court_user_id]; END IF;
  ELSIF jsonb_typeof(tgt) = 'object' AND tgt ? 'user_id' THEN
    out := ARRAY[(tgt ->> 'user_id')::uuid];
  END IF;
  RETURN coalesce(out, ARRAY[]::uuid[]);
END $$;

-- Apply the executable actions of one recipe to one record. NEW is the row being saved (trigger) or the row the runner already holds.
-- Returns the (possibly changed) record plus, in p_applied / p_skipped, what ran. Mutations only while entry/in_review.
CREATE OR REPLACE FUNCTION public.automation_apply_actions(p_recipe public.automation_recipes, p_record public.register_records,
  OUT o_record public.register_records, OUT o_applied jsonb, OUT o_skipped jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a jsonb; applied jsonb := '[]'::jsonb; skipped jsonb := '[]'::jsonb; u uuid; mk text; mutable boolean;
BEGIN
  o_record := p_record;
  mutable := p_record.state IN ('entry', 'in_review');
  SELECT d.module_key INTO mk FROM public.register_definitions d WHERE d.register_key = p_record.register_key;
  FOR a IN SELECT value FROM jsonb_array_elements(p_recipe.actions) LOOP
    IF a ->> 'kind' = 'assign' THEN
      IF NOT mutable THEN skipped := skipped || jsonb_build_object('kind', 'assign', 'reason', 'record_not_mutable');
      ELSIF o_record.ball_in_court_user_id IS DISTINCT FROM (a ->> 'user_id')::uuid THEN
        o_record.ball_in_court_user_id := (a ->> 'user_id')::uuid;
        applied := applied || jsonb_build_object('kind', 'assign');
      END IF;
    ELSIF a ->> 'kind' = 'set_field' THEN
      IF NOT mutable THEN skipped := skipped || jsonb_build_object('kind', 'set_field', 'reason', 'record_not_mutable');
      ELSIF (o_record.data ->> (a ->> 'field')) IS DISTINCT FROM (a ->> 'value') THEN
        o_record.data := jsonb_set(o_record.data, ARRAY[a ->> 'field'], to_jsonb(a ->> 'value'), true);
        applied := applied || jsonb_build_object('kind', 'set_field', 'field', a ->> 'field');
      END IF;
    ELSIF a ->> 'kind' = 'notify' THEN
      FOREACH u IN ARRAY public.automation_notify_targets(p_recipe, o_record, a) LOOP
        IF NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = u AND n.kind = 'automation' AND n.link = '/registers/' || p_record.register_key || '/records/' || p_record.id
                         AND n.read_at IS NULL AND n.created_at > now() - interval '1 hour' AND n.title = left(a ->> 'title', 120)) THEN
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key, region_id)
          VALUES (u, 'in_app', 'automation', left(a ->> 'title', 120), nullif(a ->> 'body', ''), '/registers/' || p_record.register_key || '/records/' || p_record.id, mk, p_record.region_id);
          applied := applied || jsonb_build_object('kind', 'notify', 'user_id', u::text);
        END IF;
      END LOOP;
    ELSE
      skipped := skipped || jsonb_build_object('kind', a ->> 'kind', 'reason', 'phase_2');
    END IF;
  END LOOP;
  o_applied := applied; o_skipped := skipped;
END $$;

-- The synchronous engine: one row trigger, early in the order (a_ sorts before b_register_links and register_records_computed, so a
-- set_field/assign is still seen by the link check, the computed fields and the validation of the same save).
CREATE OR REPLACE FUNCTION public.automation_recipe_fire() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.automation_recipes%ROWTYPE; events text[] := ARRAY[]::text[]; changed text[] := ARRAY[]::text[];
  ev text; applied jsonb; skipped jsonb; rec public.register_records%ROWTYPE; k text; aa record;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF coalesce(current_setting('app.automation_runner', true), '') = '1' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.data IS NOT DISTINCT FROM NEW.data AND OLD.state IS NOT DISTINCT FROM NEW.state THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN events := ARRAY['record_created'];
  ELSE
    IF OLD.state IS DISTINCT FROM NEW.state THEN events := array_append(events, 'status_entered'); END IF;
    IF OLD.data IS DISTINCT FROM NEW.data THEN
      events := array_append(events, 'record_updated');
      SELECT array_agg(k) INTO changed FROM (
        SELECT k FROM jsonb_object_keys(NEW.data) k WHERE (OLD.data ->> k) IS DISTINCT FROM (NEW.data ->> k)
        UNION SELECT k FROM jsonb_object_keys(OLD.data) k WHERE NOT (NEW.data ? k)) x;
      IF coalesce(array_length(changed, 1), 0) > 0 THEN events := array_append(events, 'field_changed'); END IF;
    END IF;
  END IF;
  IF events = ARRAY[]::text[] THEN RETURN NEW; END IF;
  FOR r IN SELECT * FROM public.automation_recipes WHERE register_key = NEW.register_key AND enabled AND trigger_event <> 'scheduled' ORDER BY name, id LOOP
    IF NOT (r.trigger_event = ANY (events)) THEN CONTINUE; END IF;
    IF r.trigger_event = 'field_changed' AND NOT (r.trigger_field = ANY (changed)) THEN CONTINUE; END IF;
    IF r.trigger_event = 'status_entered' AND r.trigger_value IS DISTINCT FROM NEW.state THEN CONTINUE; END IF;
    SELECT * INTO aa FROM public.automation_apply_actions(r, NEW) aa;
    rec := aa.o_record; applied := aa.o_applied; skipped := aa.o_skipped;
    NEW := rec;
    INSERT INTO public.automation_runs (recipe_id, record_id, event, status, detail)
    VALUES (r.id, NEW.id, r.trigger_event, CASE WHEN jsonb_array_length(applied) > 0 THEN 'fired' ELSE 'skipped' END,
            jsonb_build_object('applied', applied, 'skipped', skipped));
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_automation_recipes ON public.register_records;
CREATE TRIGGER a_automation_recipes BEFORE INSERT OR UPDATE OF data, state ON public.register_records
  FOR EACH ROW EXECUTE FUNCTION public.automation_recipe_fire();

-- The job: scheduled recipes whose interval has passed. The runner flag stops the row trigger re-firing on the updates the runner makes.
-- A matching record gets assign/set_field on entry/in_review rows, notify, and create_record (a new entry-state record of the configured
-- register, same site/region, which then goes through the normal validation triggers). Returns the actions applied.
CREATE OR REPLACE FUNCTION public.automation_recipes_run() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.automation_recipes%ROWTYPE; rec public.register_records%ROWTYPE; total int := 0; applied jsonb; skipped jsonb;
  out_rec public.register_records%ROWTYPE; a jsonb; n int := 0; f jsonb; ok boolean; aa record;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_recipes' THEN
    RAISE EXCEPTION 'automation_recipes_run: the signed automation_recipes job context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM set_config('app.automation_runner', '1', true);
  FOR r IN SELECT * FROM public.automation_recipes WHERE enabled AND trigger_event = 'scheduled'
           AND (last_run_at IS NULL OR now() >= last_run_at + make_interval(hours => schedule_every_hours)) ORDER BY name, id LOOP
    n := 0;
    FOR rec IN SELECT * FROM public.register_records WHERE register_key = r.register_key AND is_current AND state <> 'voided' ORDER BY created_at LOOP
      f := r.trigger_filter;
      ok := true;
      IF jsonb_typeof(f) = 'object' AND f <> '{}'::jsonb THEN
        ok := CASE f ->> 'op'
          WHEN 'eq' THEN (rec.data ->> (f ->> 'field')) = (f ->> 'value')
          WHEN 'ne' THEN (rec.data ->> (f ->> 'field')) IS DISTINCT FROM (f ->> 'value')
          WHEN 'empty' THEN coalesce(rec.data ->> (f ->> 'field'), '') = ''
          WHEN 'not_empty' THEN coalesce(rec.data ->> (f ->> 'field'), '') <> ''
          ELSE true END;
      END IF;
      IF NOT ok THEN CONTINUE; END IF;
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(r.actions) a WHERE a ->> 'kind' = 'create_record') THEN
        FOR a IN SELECT value FROM jsonb_array_elements(r.actions) WHERE value ->> 'kind' = 'create_record' LOOP
          INSERT INTO public.register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, source)
          VALUES (gen_random_uuid(), 1, a ->> 'register_key', rec.site_id, rec.region_id, 'entry', true,
                  coalesce(a -> 'field_values', '{}'::jsonb), 'automation');
          n := n + 1;
        END LOOP;
      END IF;
      IF rec.state IN ('entry', 'in_review') OR EXISTS (SELECT 1 FROM jsonb_array_elements(r.actions) a WHERE a ->> 'kind' = 'notify') THEN
        SELECT * INTO aa FROM public.automation_apply_actions(r, rec) aa;
        out_rec := aa.o_record; applied := aa.o_applied; skipped := aa.o_skipped;
        IF out_rec.data IS DISTINCT FROM rec.data OR out_rec.ball_in_court_user_id IS DISTINCT FROM rec.ball_in_court_user_id THEN
          UPDATE public.register_records SET data = out_rec.data, ball_in_court_user_id = out_rec.ball_in_court_user_id WHERE id = rec.id;
        END IF;
        IF jsonb_array_length(applied) > 0 THEN
          n := n + jsonb_array_length(applied);
          INSERT INTO public.automation_runs (recipe_id, record_id, event, status, detail)
          VALUES (r.id, rec.id, 'scheduled', 'fired', jsonb_build_object('applied', applied, 'skipped', skipped));
        END IF;
      END IF;
    END LOOP;
    UPDATE public.automation_recipes SET last_run_at = now() WHERE id = r.id;
    IF n > 0 THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
      VALUES ('automation_recipe_run', 'automation_recipe', r.id::text, jsonb_build_object('register', r.register_key, 'actions', n),
              'Scheduled run of an automation recipe', 'job', 'automation_recipes');
      total := total + n;
    END IF;
  END LOOP;
  RETURN total;
END $$;

-- data reset (0152): recipes are configuration (KEEP), runs a journal (LOG). Patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''automation_recipes''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''automation_recipes''');
  END IF;
  IF position('''automation_runs''' IN def) = 0 THEN
    IF position('''job_runs''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log list anchor was not found'; END IF;
    def := replace(def, '''job_runs''', '''job_runs'', ''automation_runs''');
  END IF;
  EXECUTE def;
END $$;

ALTER TABLE public.automation_recipes OWNER TO pmis_definer;
ALTER TABLE public.automation_runs OWNER TO pmis_definer;
REVOKE ALL ON public.automation_recipes, public.automation_runs FROM PUBLIC;
GRANT SELECT, UPDATE ON public.automation_recipes TO pmis_reset_owner;
GRANT SELECT ON public.automation_recipes, public.automation_runs TO pmis_definer;
GRANT SELECT, INSERT ON public.automation_runs TO pmis_definer;
GRANT SELECT, INSERT ON public.notifications TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON public.register_records TO pmis_definer;
GRANT SELECT ON public.register_definitions, public.register_fields, public.users, public.task_definitions TO pmis_definer;
DO $$
BEGIN
  ALTER FUNCTION public.automation_recipe_check(jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_recipes_json() OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_recipe_save(uuid, jsonb, text, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_recipe_preview(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_recipe_runs_json(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_notify_targets(public.automation_recipes, public.register_records, jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_apply_actions(public.automation_recipes, public.register_records) OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_recipe_fire() OWNER TO pmis_definer;
  ALTER FUNCTION public.automation_recipes_run() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.automation_recipe_check(jsonb), public.automation_recipes_json(), public.automation_recipe_save(uuid, jsonb, text, boolean),
    public.automation_recipe_preview(uuid), public.automation_recipe_runs_json(uuid),
    public.automation_notify_targets(public.automation_recipes, public.register_records, jsonb),
    public.automation_apply_actions(public.automation_recipes, public.register_records),
    public.automation_recipe_fire(), public.automation_recipes_run() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.automation_recipe_check(jsonb), public.automation_recipes_json(), public.automation_recipe_save(uuid, jsonb, text, boolean),
    public.automation_recipe_preview(uuid), public.automation_recipe_runs_json(uuid),
    public.automation_notify_targets(public.automation_recipes, public.register_records, jsonb),
    public.automation_apply_actions(public.automation_recipes, public.register_records),
    public.automation_recipe_fire(), public.automation_recipes_run() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.automation_recipes_json(), public.automation_recipe_save(uuid, jsonb, text, boolean),
      public.automation_recipe_preview(uuid), public.automation_recipe_runs_json(uuid), public.automation_recipes_run() TO pmis_app;
  END IF;
END $$;
