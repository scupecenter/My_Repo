-- 9494_automation_pm_draft_action (contract 0.15.8028): the PM draft action of the automation builder (I-1, G-C10). Stacked on 8026 (#3175); carries #3095 (4234) for pm.schedules.
-- Mirror: db/sql/9494_automation_pm_draft_action.sql (kept identical).
--
-- A rule gains a second action, pm_draft, next to notify. When the rule's trigger hits a record (state reached, version created, date reached, record idle), the
-- daily job creates ONE entry draft from the named PM schedule's template (register, record type, data) for the SITE OF THAT RECORD, as the named user
-- (action_params {schedule_id, create_as}), through reg_save_record, the register's own create path: the rights, the region rules, the entry-holder rule and the
-- field rules apply unchanged, the draft starts in entry and goes through the normal review and approval. The rule never approves anything and never writes into an
-- existing record. The schedule's own timer (4234) and its next due date are not touched. Dedupe is the fire log (once per rule, period and record). A failure
-- (lost right, a one-per-site record already there, invalid data) is one audit row (automation_pm_draft_failed), its fire row is removed so the next daily run retries it, and the run goes on.
-- Every created draft has its own audit row (automation_pm_draft_created: rule, creator, new record, source record). At most 50 drafts per rule and run. At run time a rule whose register equals the schedule's register, or whose creator is no longer an active user, is skipped and audited as a failure.
-- No chains: a pm_draft rule cannot watch a register an enabled pm_draft rule creates in.
-- Guards: the rule must watch ONE register other than the one the schedule creates in (no rule fires on its own drafts); weekly_status_missing has no record, so no draft.
-- A pm_draft rule carries no audience or texts (stored as {"type":"none"} and empty). The action of a rule does not change after it is created. Seeded rules stay as they are (OFF).
-- Existing functions are redefined with CREATE OR REPLACE (owner and grants kept); automation_rules_run is untouched (it runs notify rules only).
-- ONE table grant is added: DELETE on automation_fires for pmis_definer only (the failure handler removes the fire row so the next run retries; 8026 gave the definer SELECT, INSERT, UPDATE).
-- Not for pmis_app, and pmis_reset_owner is unchanged. The one new function gets EXECUTE for pmis_definer and pmis_app, the same convention as automation_rules_run.

ALTER TABLE public.automation_rules ADD COLUMN IF NOT EXISTS action_params jsonb NOT NULL DEFAULT '{}'::jsonb;
DO $$
DECLARE c text;
BEGIN
  FOR c IN SELECT con.conname FROM pg_constraint con WHERE con.conrelid = 'public.automation_rules'::regclass AND con.contype = 'c' AND pg_get_constraintdef(con.oid) LIKE '%action_kind%' LOOP
    EXECUTE format('ALTER TABLE public.automation_rules DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE public.automation_rules ADD CONSTRAINT automation_rules_action_kind_check CHECK (action_kind IN ('notify', 'pm_draft'));
END $$;

-- 1. the rule check
CREATE OR REPLACE FUNCTION automation_rule_errs(p_rule jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  errs jsonb := '[]'::jsonb; k text := p_rule ->> 'trigger_kind'; tp jsonb := coalesce(p_rule -> 'trigger_params', '{}'::jsonb);
  c jsonb := coalesce(p_rule -> 'conditions', '{}'::jsonb); a jsonb := p_rule -> 'audience'; f jsonb; i integer := 0; rk text;
  ak text := coalesce(p_rule ->> 'action_kind', 'notify'); ap jsonb := coalesce(p_rule -> 'action_params', '{}'::jsonb); sch jsonb;
BEGIN
  IF jsonb_typeof(tp) <> 'object' THEN RETURN jsonb_build_array(jsonb_build_object('path', '/trigger_params', 'code', 'invalid', 'message', 'trigger_params is an object.')); END IF;
  IF jsonb_typeof(c) <> 'object' THEN RETURN jsonb_build_array(jsonb_build_object('path', '/conditions', 'code', 'invalid', 'message', 'conditions is an object.')); END IF;
  IF length(btrim(coalesce(p_rule ->> 'label_en', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/label_en', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
  IF length(btrim(coalesce(p_rule ->> 'label_ar', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/label_ar', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
  IF k = 'state_reached' THEN
    IF coalesce(tp ->> 'state', '') NOT IN ('entry', 'in_review', 'in_approval', 'approved', 'voided') OR (SELECT count(*) FROM jsonb_object_keys(tp)) <> 1 THEN
      errs := errs || jsonb_build_object('path', '/trigger_params/state', 'code', 'invalid', 'message', 'One of entry, in_review, in_approval, approved, voided.'); END IF;
  ELSIF k = 'version_created' THEN
    IF tp <> '{}'::jsonb THEN errs := errs || jsonb_build_object('path', '/trigger_params', 'code', 'invalid', 'message', 'This trigger takes no params.'); END IF;
  ELSIF k = 'record_idle' THEN
    IF coalesce(tp ->> 'state', '') NOT IN ('entry', 'in_review', 'in_approval', 'approved') THEN
      errs := errs || jsonb_build_object('path', '/trigger_params/state', 'code', 'invalid', 'message', 'One of entry, in_review, in_approval, approved.'); END IF;
    IF coalesce(tp ->> 'days', '') !~ '^[0-9]{1,4}$' OR NOT ((tp ->> 'days')::int BETWEEN 1 AND 3650) THEN
      errs := errs || jsonb_build_object('path', '/trigger_params/days', 'code', 'invalid', 'message', 'days is 1 to 3650.'); END IF;
  ELSIF k = 'date_reached' THEN
    IF coalesce(tp ->> 'field', '') !~ '^[a-z][a-z0-9_]{0,60}$' THEN errs := errs || jsonb_build_object('path', '/trigger_params/field', 'code', 'invalid', 'message', 'A date field code.'); END IF;
    IF coalesce(tp ->> 'days', '') !~ '^-?[0-9]{1,3}$' OR NOT ((tp ->> 'days')::int BETWEEN -365 AND 365) THEN
      errs := errs || jsonb_build_object('path', '/trigger_params/days', 'code', 'invalid', 'message', 'days is -365 to 365.'); END IF;
    IF coalesce(c ->> 'register_key', '') = '' THEN errs := errs || jsonb_build_object('path', '/conditions/register_key', 'code', 'required', 'message', 'A date field belongs to one register.'); END IF;
  ELSIF k = 'weekly_status_missing' THEN
    IF tp <> '{}'::jsonb THEN errs := errs || jsonb_build_object('path', '/trigger_params', 'code', 'invalid', 'message', 'This trigger takes no params.'); END IF;
    IF c - 'region_id' <> '{}'::jsonb THEN errs := errs || jsonb_build_object('path', '/conditions', 'code', 'invalid', 'message', 'Only region_id applies to this trigger.'); END IF;
  ELSE
    errs := errs || jsonb_build_object('path', '/trigger_kind', 'code', 'invalid', 'message', 'Unknown trigger.');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(c) x WHERE x NOT IN ('register_key', 'record_type', 'region_id', 'fields')) THEN
    errs := errs || jsonb_build_object('path', '/conditions', 'code', 'invalid', 'message', 'register_key, record_type, region_id and fields only.'); END IF;
  rk := nullif(c ->> 'register_key', '');
  IF rk IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = rk) THEN
    errs := errs || jsonb_build_object('path', '/conditions/register_key', 'code', 'invalid', 'message', 'A known register key.'); END IF;
  IF (c ? 'region_id') AND (coalesce(c ->> 'region_id', '') !~ '^[0-9]{1,6}$' OR NOT EXISTS (SELECT 1 FROM public.regions g WHERE g.id = (c ->> 'region_id')::int)) THEN
    errs := errs || jsonb_build_object('path', '/conditions/region_id', 'code', 'invalid', 'message', 'A known region.'); END IF;
  IF (c ? 'fields') THEN
    IF jsonb_typeof(c -> 'fields') <> 'array' OR jsonb_array_length(c -> 'fields') > 10 THEN
      errs := errs || jsonb_build_object('path', '/conditions/fields', 'code', 'invalid', 'message', 'A list of at most 10 field conditions.');
    ELSE
      FOR f IN SELECT value FROM jsonb_array_elements(c -> 'fields') LOOP
        IF jsonb_typeof(f) <> 'object' OR coalesce(f ->> 'code', '') !~ '^[a-z][a-z0-9_]{0,60}$' OR coalesce(f ->> 'op', '') NOT IN ('eq', 'in')
           OR (f ->> 'op' = 'eq' AND jsonb_typeof(f -> 'value') <> 'string')
           OR (f ->> 'op' = 'in' AND (jsonb_typeof(f -> 'value') <> 'array' OR jsonb_array_length(f -> 'value') NOT BETWEEN 1 AND 50)) THEN
          errs := errs || jsonb_build_object('path', '/conditions/fields/' || i, 'code', 'invalid', 'message', '{code, op eq with a text value, or op in with a list of 1 to 50}.');
        END IF;
        i := i + 1;
      END LOOP;
    END IF;
  END IF;
  IF ak NOT IN ('notify', 'pm_draft') THEN
    errs := errs || jsonb_build_object('path', '/action_kind', 'code', 'invalid', 'message', 'notify or pm_draft.');
  ELSIF ak = 'notify' THEN
    IF ap <> '{}'::jsonb THEN errs := errs || jsonb_build_object('path', '/action_params', 'code', 'invalid', 'message', 'A notify rule takes no action params.'); END IF;
  ELSE
    -- pm_draft (9494): one entry draft from a PM schedule's template, for the site of the record the rule fired on, as the named user, through the register's own create path
    IF k = 'weekly_status_missing' THEN errs := errs || jsonb_build_object('path', '/trigger_kind', 'code', 'invalid', 'message', 'A PM draft needs a record trigger.'); END IF;
    IF jsonb_typeof(ap) <> 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(ap) x WHERE x NOT IN ('schedule_id', 'create_as')) THEN
      errs := errs || jsonb_build_object('path', '/action_params', 'code', 'invalid', 'message', 'schedule_id and create_as only.');
    ELSE
      SELECT s INTO sch FROM jsonb_array_elements(public.pm_schedules_json() -> 'schedules') s WHERE s ->> 'id' = ap ->> 'schedule_id' LIMIT 1;
      IF sch IS NULL THEN errs := errs || jsonb_build_object('path', '/action_params/schedule_id', 'code', 'invalid', 'message', 'A PM schedule of Settings, PM schedules.'); END IF;
      IF coalesce(ap ->> 'create_as', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        errs := errs || jsonb_build_object('path', '/action_params/create_as', 'code', 'required', 'message', 'The person the draft is created as (an active user).');
      ELSIF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = ap ->> 'create_as' AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass) THEN
        errs := errs || jsonb_build_object('path', '/action_params/create_as', 'code', 'unknown_user', 'message', 'Not an active user.');
      END IF;
      -- a rule on the register it creates in would fire on its own drafts
      IF coalesce(c ->> 'register_key', '') = '' THEN errs := errs || jsonb_build_object('path', '/conditions/register_key', 'code', 'required', 'message', 'A PM draft rule watches one register.');
      ELSIF sch IS NOT NULL AND c ->> 'register_key' = sch ->> 'register_key' THEN
        errs := errs || jsonb_build_object('path', '/conditions/register_key', 'code', 'invalid', 'message', 'The rule must watch another register than the one the schedule creates in.');
      END IF;
      -- no chains: a rule may not watch the register an enabled draft rule creates in, so rules cannot trigger one another, in a ring or in a line
      IF EXISTS (SELECT 1 FROM public.automation_rules x JOIN LATERAL jsonb_array_elements(public.pm_schedules_json() -> 'schedules') s2 ON s2 ->> 'id' = x.action_params ->> 'schedule_id'
                  WHERE x.enabled AND x.action_kind = 'pm_draft' AND x.code <> coalesce(p_rule ->> 'code', '') AND s2 ->> 'register_key' = c ->> 'register_key') THEN
        errs := errs || jsonb_build_object('path', '/conditions/register_key', 'code', 'invalid', 'message', 'An enabled draft rule already creates in this register: a rule cannot watch it.');
      END IF;
    END IF;
  END IF;
  IF k IN ('state_reached', 'version_created', 'date_reached', 'record_idle') THEN NULL;
  ELSIF a ->> 'type' IN ('entry_holders', 'ball_holder') THEN
    errs := errs || jsonb_build_object('path', '/audience', 'code', 'invalid', 'message', 'This audience needs a record trigger.');
  END IF;
  IF ak <> 'notify' THEN NULL;
  ELSIF a IS NULL OR jsonb_typeof(a) <> 'object' OR coalesce(a ->> 'type', '') NOT IN ('system_admin', 'module', 'entry_holders', 'ball_holder', 'group')
     OR (a ->> 'type' = 'module' AND coalesce(a ->> 'module', '') !~ '^[a-z0-9_]{1,60}$')
     OR (a ->> 'type' = 'group' AND (coalesce(a ->> 'group_id', '') !~ '^[0-9a-f-]{36}$' OR NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.id = (a ->> 'group_id')::uuid))) THEN
    errs := errs || jsonb_build_object('path', '/audience', 'code', 'invalid', 'message', 'system_admin, module {module}, entry_holders, ball_holder or group {group_id}.');
  END IF;
  IF ak = 'notify' AND length(btrim(coalesce(p_rule ->> 'title_en', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/title_en', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
  IF ak = 'notify' AND length(btrim(coalesce(p_rule ->> 'title_ar', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/title_ar', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
  IF ak = 'notify' AND length(btrim(coalesce(p_rule ->> 'body_en', ''))) NOT BETWEEN 1 AND 2000 THEN errs := errs || jsonb_build_object('path', '/body_en', 'code', 'invalid', 'message', '1 to 2000 chars.'); END IF;
  IF ak = 'notify' AND length(btrim(coalesce(p_rule ->> 'body_ar', ''))) NOT BETWEEN 1 AND 2000 THEN errs := errs || jsonb_build_object('path', '/body_ar', 'code', 'invalid', 'message', '1 to 2000 chars.'); END IF;
  IF (p_rule ? 'link') AND p_rule ->> 'link' IS NOT NULL AND coalesce(p_rule ->> 'link', '') !~ '^/[a-zA-Z0-9/?=&_-]{1,200}$' THEN
    errs := errs || jsonb_build_object('path', '/link', 'code', 'invalid', 'message', 'An in-app path.'); END IF;
  RETURN errs;
END $$;

-- 2. the list
CREATE OR REPLACE FUNCTION automation_rules_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'code', r.code, 'label_en', r.label_en, 'label_ar', r.label_ar, 'trigger_kind', r.trigger_kind, 'trigger_params', r.trigger_params,
      'conditions', r.conditions, 'action_kind', r.action_kind, 'action_params', r.action_params, 'audience', r.audience,
      'title_en', r.title_en, 'title_ar', r.title_ar, 'body_en', r.body_en, 'body_ar', r.body_ar, 'link', r.link,
      'enabled', r.enabled, 'is_starter', r.is_starter, 'version', r.version, 'created_at', r.created_at, 'updated_at', r.updated_at,
      'last_fired_at', (SELECT max(f.fired_at) FROM public.automation_fires f WHERE f.rule_id = r.id)) ORDER BY r.is_starter DESC, r.code)
    FROM public.automation_rules r), '[]'::jsonb);
END $$;

-- 3. the writer
CREATE OR REPLACE FUNCTION admin_automation_rule_save(p_rule jsonb, p_reason text, p_id uuid DEFAULT NULL, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  errs jsonb := '[]'::jsonb; cur public.automation_rules; rid uuid; before jsonb; after jsonb; en boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_rule IS NULL OR jsonb_typeof(p_rule) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'The rule is a JSON object.'))));
  END IF;
  en := coalesce((p_rule ->> 'enabled')::boolean, false);
  IF p_id IS NULL THEN
    IF coalesce(p_rule ->> 'code', '') !~ '^[a-z0-9][a-z0-9-]{1,60}$' THEN
      errs := errs || jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'Lowercase letters, digits and dashes, 2 to 61 chars.');
    ELSIF EXISTS (SELECT 1 FROM public.automation_rules x WHERE x.code = p_rule ->> 'code') THEN
      errs := errs || jsonb_build_object('path', '/code', 'code', 'conflict', 'message', 'The code is taken.');
    END IF;
  ELSE
    SELECT * INTO cur FROM public.automation_rules x WHERE x.id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NULL OR p_version <> cur.version THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The rule changed since you read it. Reload and try again.'));
    END IF;
    IF (p_rule ? 'code') AND p_rule ->> 'code' IS DISTINCT FROM cur.code THEN
      errs := errs || jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'The code does not change.');
    END IF;
  END IF;
  errs := errs || public.automation_rule_errs(p_rule);
  IF p_id IS NOT NULL AND coalesce(p_rule ->> 'action_kind', 'notify') <> cur.action_kind THEN
    errs := errs || jsonb_build_object('path', '/action_kind', 'code', 'invalid', 'message', 'The action of a rule does not change.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.automation_rules (code, label_en, label_ar, trigger_kind, trigger_params, conditions, action_kind, action_params, audience,
                                         title_en, title_ar, body_en, body_ar, link, enabled, armed_at, created_by, updated_by)
    VALUES (p_rule ->> 'code', btrim(p_rule ->> 'label_en'), btrim(p_rule ->> 'label_ar'), p_rule ->> 'trigger_kind',
            coalesce(p_rule -> 'trigger_params', '{}'::jsonb), coalesce(p_rule -> 'conditions', '{}'::jsonb), coalesce(p_rule ->> 'action_kind', 'notify'), coalesce(p_rule -> 'action_params', '{}'::jsonb), coalesce(p_rule -> 'audience', '{"type":"none"}'::jsonb),
            coalesce(btrim(p_rule ->> 'title_en'), ''), coalesce(btrim(p_rule ->> 'title_ar'), ''), coalesce(btrim(p_rule ->> 'body_en'), ''), coalesce(btrim(p_rule ->> 'body_ar'), ''),
            p_rule ->> 'link', en, CASE WHEN en THEN now() END, public.app_actor(), public.app_actor())
    RETURNING automation_rules.id INTO rid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.automation_rules x WHERE x.id = rid;
    PERFORM public.log_audit_write('automation_rule_create', 'automation_rule', rid::text, NULL, after, btrim(p_reason));
  ELSE
    rid := p_id;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO before FROM public.automation_rules x WHERE x.id = rid;
    UPDATE public.automation_rules x SET
      label_en = btrim(p_rule ->> 'label_en'), label_ar = btrim(p_rule ->> 'label_ar'), trigger_kind = p_rule ->> 'trigger_kind',
      trigger_params = coalesce(p_rule -> 'trigger_params', '{}'::jsonb), conditions = coalesce(p_rule -> 'conditions', '{}'::jsonb), audience = coalesce(p_rule -> 'audience', '{"type":"none"}'::jsonb), action_params = coalesce(p_rule -> 'action_params', '{}'::jsonb),
      title_en = coalesce(btrim(p_rule ->> 'title_en'), ''), title_ar = coalesce(btrim(p_rule ->> 'title_ar'), ''), body_en = coalesce(btrim(p_rule ->> 'body_en'), ''), body_ar = coalesce(btrim(p_rule ->> 'body_ar'), ''),
      link = p_rule ->> 'link', enabled = en,
      armed_at = CASE WHEN en AND NOT x.enabled THEN now() WHEN en THEN x.armed_at ELSE NULL END,
      version = x.version + 1, updated_at = now(), updated_by = public.app_actor()
    WHERE x.id = rid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.automation_rules x WHERE x.id = rid;
    PERFORM public.log_audit_write('automation_rule_update', 'automation_rule', rid::text, before, after, btrim(p_reason));
  END IF;
  RETURN (SELECT jsonb_build_object('id', x.id, 'version', x.version) FROM public.automation_rules x WHERE x.id = rid);
END $$;

-- The daily step for the pm_draft rules (jobs.service, after automation_rules_run). Safe to repeat: a fire is written once per rule, period and record.
CREATE OR REPLACE FUNCTION automation_pm_drafts_run(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.automation_rules; t record; sch jsonb; n integer := 0; rf integer; rc integer; rfail integer; rid uuid; emsg text; site uuid; cap constant integer := 50;
  prev_user text := current_setting('app.user_id', true); prev_regions text := current_setting('app.region_ids', true);
BEGIN
  -- grant-gate: job runner only. The caller must carry the signed job context (via = job, job_name = automation_pm_drafts, set by JobRunsService) or be a superuser session.
  IF public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_pm_drafts' THEN
    IF coalesce(current_setting('is_superuser', true), 'off') <> 'on' THEN RAISE EXCEPTION 'automation_pm_drafts_run: job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  END IF;
  FOR r IN SELECT * FROM public.automation_rules x WHERE x.enabled AND x.action_kind = 'pm_draft' ORDER BY x.code LOOP
    rf := 0; rc := 0; rfail := 0;
    FOR t IN SELECT * FROM public.automation_targets(r.id, p_day, 200) LOOP
      EXIT WHEN rc >= cap;   -- at most 50 drafts per rule and run; the rest stay unfired and are met the next day
      INSERT INTO public.automation_fires (rule_id, period_key, target) VALUES (r.id, t.period_key, t.target) ON CONFLICT DO NOTHING;
      IF NOT FOUND THEN CONTINUE; END IF;
      rf := rf + 1;
      BEGIN
        SELECT s INTO sch FROM jsonb_array_elements(public.pm_schedules_json() -> 'schedules') s WHERE s ->> 'id' = r.action_params ->> 'schedule_id' LIMIT 1;
        IF sch IS NULL THEN RAISE EXCEPTION 'the PM schedule % no longer exists', r.action_params ->> 'schedule_id'; END IF;
        IF sch ->> 'register_key' = r.conditions ->> 'register_key' THEN RAISE EXCEPTION 'the rule watches the register the schedule creates in'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = r.action_params ->> 'create_as' AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass) THEN
          RAISE EXCEPTION 'the person the draft is created as is not an active user';
        END IF;
        SELECT rec.site_id INTO site FROM public.register_records rec WHERE rec.id = t.record_id;
        PERFORM set_config('app.user_id', r.action_params ->> 'create_as', true);
        PERFORM set_config('app.region_ids', public.app_resolve_region_ids((r.action_params ->> 'create_as')::uuid), true);
        rid := public.reg_save_record(sch ->> 'register_key', NULL::uuid, NULL::int, site,
          CASE WHEN coalesce(sch ->> 'record_type', '') <> '' THEN sch ->> 'record_type' ELSE NULL::text END,
          coalesce(sch -> 'data', '{}'::jsonb), NULL::jsonb, NULL::uuid, false);
        UPDATE public.automation_fires f SET notified = 1 WHERE f.rule_id = r.id AND f.period_key = t.period_key AND f.target = t.target;
        PERFORM public.log_audit_write('automation_pm_draft_created', 'register_record', rid::text, '{}'::jsonb,
          jsonb_build_object('code', r.code, 'rule', r.id, 'record', rid, 'created_by', r.action_params ->> 'create_as', 'source_record', t.target, 'schedule', r.action_params ->> 'schedule_id'), 'automatic PM draft created');
        rc := rc + 1; n := n + 1;
      EXCEPTION WHEN others THEN
        rfail := rfail + 1;
        GET STACKED DIAGNOSTICS emsg = MESSAGE_TEXT;
        -- the fire row goes with the failed attempt, so the next daily run tries this record again (a failure is audited every day it repeats; at most 200 records are tried per rule and run)
        DELETE FROM public.automation_fires f WHERE f.rule_id = r.id AND f.period_key = t.period_key AND f.target = t.target;
        PERFORM public.log_audit_write('automation_pm_draft_failed', 'automation_rule', r.id::text, '{}'::jsonb,
          jsonb_build_object('code', r.code, 'record', t.target, 'error', left(emsg, 500)), 'automatic PM draft failed');
      END;
    END LOOP;
    IF rf > 0 THEN
      PERFORM public.log_audit_write('automation_pm_draft_run', 'automation_rule', r.id::text, '{}'::jsonb,
        jsonb_build_object('code', r.code, 'fires', rf, 'drafts', rc, 'failed', rfail), 'Automatic run of an automation rule: entry drafts only, no existing record changed');
    END IF;
  END LOOP;
  PERFORM set_config('app.user_id', coalesce(prev_user, ''), true);
  PERFORM set_config('app.region_ids', coalesce(prev_regions, ''), true);
  RETURN n;
END $$;

GRANT DELETE ON public.automation_fires TO pmis_definer;

DO $$
BEGIN
  ALTER FUNCTION automation_pm_drafts_run(date) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION automation_pm_drafts_run(date) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION automation_pm_drafts_run(date) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION automation_pm_drafts_run(date) TO pmis_app;
  END IF;
END $$;
