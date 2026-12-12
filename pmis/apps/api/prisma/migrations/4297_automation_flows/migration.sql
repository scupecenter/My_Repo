-- 4297_automation_flows: I-1 automation builder, stage 1 (spec I-1, PR #3070; contract 0.15.4297). Additive.
-- Mirror: db/sql/4297_automation_flows.sql (kept identical to prisma/migrations/4297_automation_flows/migration.sql).
--
-- WHAT. One rule = trigger + conditions + actions ("when X happens, if Y, do Z"), a Settings row a System Admin manages (admin.settings edit for
-- all regions, If-Match version, a reason, audited). The engines stay the ones that exist: alert_rules kinds for the time-based triggers,
-- link_triggers for the propose-a-copy action, pm.schedules for the PM-draft action. Nothing is migrated; the alert rules of the two kinds and the
-- link triggers are read through in GET /settings/automation-flows so they appear in the same Settings list.
--
-- TABLES. automation_flows (configuration, KEEP in the data reset) and automation_flow_fires (the firing journal, LOG): one fire per rule, period
-- key and target, as alert_rule_fires. A rule never writes an approved record in place: its strongest action is a proposal or an entry draft that a
-- person with the right and the Matrix role confirms. Seeded rules ship OFF; a rule an admin creates starts OFF too (enabled false) until switched on.
--
-- TRIGGER (closed, stage 1). state_changed {register_key, to[]}: a live record version whose state moved to one of submitted, in_review, approved,
-- returned. The register states are entry, in_review, in_approval, approved, voided, so the spec words map onto the version's own lifecycle marks:
-- submitted = submitted_at is set and the version is past entry (a submit sets it in place); in_review / approved = the version's state;
-- returned = entry with return_count > 0 (a return bumps it). A new version starts with the marks cleared, so each version fires on its own. The
-- period key carries return_count, so a return and a resubmit fire again. date_reached {register_key, date_field, days_before? 0..365,
-- days_after? 0..365}: a current approved record whose date field falls from days_after days ago up to days_before days ahead (the date_approaching
-- shape, extended to past dates); period the date value, once per record and date. record_idle {register_key, state, days 1..3650}: a live record
-- in the state for at least days (alert record_idle reads is_current, which only approved versions carry, so it never matches an open state; the
-- automation trigger reads the live version instead: the open version when one exists, else the approved version in force). weekly_status_missing {}:
-- a region without a Weekly status update of the current working week; target the region, period the week start.
--
-- CONDITIONS. A filter tree in the saved-views grammar (FilterCatalogService, screen register-<key>), compiled server-side: the API validates the
-- tree at save against the admin's whitelist, and the daily job compiles it again with the system whitelist (no actor, all regions, no hidden
-- fields: the rule was validated at save, and the job reads system-wide like alert_rules_run). A weekly rule takes no conditions (it has no record).
-- A condition never widens what the trigger found; it only narrows.
--
-- ACTIONS (1..10, in order). notify {audience, title_en, title_ar, body_en, body_ar, link?}: one in-app notification per recipient (kind
-- alert_rule, so the mail opt-in of mail.notification_kinds applies unchanged), EN/AR templates with the placeholders {{record}}, {{region}},
-- {{state}}, {{days}}, {{due}}, {{field}}, {{register}}, {{week}}. Audience: system_admin (the System Admins group), module (the users whose
-- assignments cover the module, narrowed to the record's region), group (the members of an active group), role (the users holding a current
-- assignment of the role code, narrowed to the record's region), ball_holder (the record's ball_in_court_user_id). link_proposal {link_trigger_id}:
-- the daily job proposes what the named enabled link trigger would propose for this record (link_trigger_pending), one proposal per trigger and
-- source version, and tells the entry holders of the target row, exactly as link_triggers_run does. pm_draft {schedule_id}: one entry draft from a
-- pm.schedules schedule when it is due (next_due <= today), created as the internal System actor (system_user_id, as alert_auto_snag writes its
-- snag), with the schedule's register, site, record type and data cleaned as the person-press path cleans them (reg_clean_data, reg_merge_data),
-- the register's approval_levels, a create step and a register_record_create audit row; then pm_schedule_mark_generated moves the next due date on,
-- so one draft is made per due period whoever makes it. A pm draft is claimed once per rule, schedule and due date, not once per target: the rule's
-- targets only gate whether the rule fires at all. A notify or link action that no longer applies (record voided, trigger switched off, group
-- gone) is skipped for that target, never fails the run.
--
-- RUN. automation_flows_pending() lists the pending (rule, period_key, target) rows of the enabled rules, at most 500 per rule; the daily job
-- (jobs.service, automationFlows step) narrows them with the compiled conditions and calls automation_flow_fire() per target, which claims the fire
-- row (INSERT ON CONFLICT DO NOTHING) and runs the notify and link actions, then automation_flow_pm_draft() once per pm action of a rule that
-- fired. A second run adds nothing. Preview (GET /settings/automation-flows/{id}/preview) runs the same pending selection and conditions in the
-- API and writes nothing; targets already fired in the current period are left out.
--
-- No new right, role, grant or mail kind. The notification kind stays alert_rule. No table, permission or grant change beyond the two new tables.

CREATE TABLE IF NOT EXISTS public.automation_flows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  name_en text NOT NULL,
  name_ar text NOT NULL,
  trigger jsonb NOT NULL,
  conditions jsonb,
  actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  enabled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid NOT NULL REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid NOT NULL REFERENCES public.users(id)
);

CREATE TABLE IF NOT EXISTS public.automation_flow_fires (
  rule_id uuid NOT NULL REFERENCES public.automation_flows(id) ON DELETE CASCADE,
  period_key text NOT NULL,
  target text NOT NULL,
  fired_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, period_key, target)
);

ALTER TABLE public.automation_flows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_flows FORCE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'automation_flows' AND policyname = 'rls_seed_write') THEN CREATE POLICY rls_seed_write ON public.automation_flows FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding()); END IF; END $$;
ALTER TABLE public.automation_flow_fires ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_flow_fires FORCE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'automation_flow_fires' AND policyname = 'rls_seed_write') THEN CREATE POLICY rls_seed_write ON public.automation_flow_fires FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding()); END IF; END $$;

-- The live version of a record: the open version when one exists, else the approved version in force (is_current). A voided-only entity has none.
CREATE OR REPLACE FUNCTION automation_flow_live_record(p_key text) RETURNS SETOF public.register_records
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT r.* FROM public.register_records r
  WHERE r.register_key = p_key
    AND (r.state IN ('entry', 'in_review', 'in_approval')
         OR (r.is_current AND NOT EXISTS (SELECT 1 FROM public.register_records o WHERE o.entity_id = r.entity_id AND o.state IN ('entry', 'in_review', 'in_approval'))))
$$;

-- The closed per-kind trigger check. Returns the field errors (an empty array when valid).
CREATE OR REPLACE FUNCTION automation_flow_trigger_errs(p_trigger jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; k text; keys text[]; t text; v jsonb;
BEGIN
  IF p_trigger IS NULL OR jsonb_typeof(p_trigger) <> 'object' THEN
    RETURN jsonb_build_array(jsonb_build_object('path', '/trigger', 'code', 'invalid', 'message', 'trigger is an object.'));
  END IF;
  k := p_trigger ->> 'kind';
  IF k = 'state_changed' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'register_key', 'to']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'state_changed takes kind, register_key and to.'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = p_trigger ->> 'register_key') THEN
      errs := errs || jsonb_build_object('path', '/trigger/register_key', 'code', 'invalid', 'message', 'A known register key.');
    END IF;
    IF jsonb_typeof(p_trigger -> 'to') <> 'array' OR jsonb_array_length(p_trigger -> 'to') NOT BETWEEN 1 AND 4 THEN
      errs := errs || jsonb_build_object('path', '/trigger/to', 'code', 'invalid', 'message', 'to is 1 to 4 states.');
    ELSE
      FOR v IN SELECT e FROM jsonb_array_elements(p_trigger -> 'to') e LOOP
        IF jsonb_typeof(v) <> 'string' OR v #>> '{}' NOT IN ('submitted', 'in_review', 'approved', 'returned') THEN
          errs := errs || jsonb_build_object('path', '/trigger/to', 'code', 'invalid', 'message', 'to is submitted, in_review, approved or returned.');
        END IF;
      END LOOP;
      IF (SELECT count(DISTINCT e) <> count(*) FROM jsonb_array_elements_text(p_trigger -> 'to') e) THEN
        errs := errs || jsonb_build_object('path', '/trigger/to', 'code', 'invalid', 'message', 'to holds each state once.');
      END IF;
    END IF;
  ELSIF k = 'date_reached' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'register_key', 'date_field', 'days_before', 'days_after']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'date_reached takes kind, register_key, date_field, days_before and days_after.'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = p_trigger ->> 'register_key') THEN
      errs := errs || jsonb_build_object('path', '/trigger/register_key', 'code', 'invalid', 'message', 'A known register key.');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_trigger ->> 'register_key' AND f.code = p_trigger ->> 'date_field' AND f.field_type = 'date') THEN
      errs := errs || jsonb_build_object('path', '/trigger/date_field', 'code', 'invalid', 'message', 'A date field of that register.');
    END IF;
    IF NOT (p_trigger ? 'days_before') AND NOT (p_trigger ? 'days_after') THEN
      errs := errs || jsonb_build_object('path', '/trigger', 'code', 'invalid', 'message', 'days_before or days_after is required.');
    END IF;
    IF (p_trigger ? 'days_before') AND (coalesce(p_trigger ->> 'days_before', '') !~ '^[0-9]+$' OR NOT ((p_trigger ->> 'days_before')::int BETWEEN 0 AND 365)) THEN
      errs := errs || jsonb_build_object('path', '/trigger/days_before', 'code', 'invalid', 'message', 'days_before is 0 to 365.');
    END IF;
    IF (p_trigger ? 'days_after') AND (coalesce(p_trigger ->> 'days_after', '') !~ '^[0-9]+$' OR NOT ((p_trigger ->> 'days_after')::int BETWEEN 0 AND 365)) THEN
      errs := errs || jsonb_build_object('path', '/trigger/days_after', 'code', 'invalid', 'message', 'days_after is 0 to 365.');
    END IF;
  ELSIF k = 'record_idle' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'register_key', 'state', 'days']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'record_idle takes kind, register_key, state and days.'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = p_trigger ->> 'register_key') THEN
      errs := errs || jsonb_build_object('path', '/trigger/register_key', 'code', 'invalid', 'message', 'A known register key.');
    END IF;
    IF coalesce(p_trigger ->> 'state', '') NOT IN ('entry', 'in_review', 'in_approval', 'approved') THEN
      errs := errs || jsonb_build_object('path', '/trigger/state', 'code', 'invalid', 'message', 'state is entry, in_review, in_approval or approved.');
    END IF;
    IF coalesce(p_trigger ->> 'days', '') !~ '^[0-9]+$' OR NOT ((p_trigger ->> 'days')::int BETWEEN 1 AND 3650) THEN
      errs := errs || jsonb_build_object('path', '/trigger/days', 'code', 'invalid', 'message', 'days is 1 to 3650.');
    END IF;
  ELSIF k = 'weekly_status_missing' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'weekly_status_missing takes no params.'); END IF;
  ELSIF k = 'pmo_event' THEN
    -- PMO layer: a project event, fired by the emitting seam (gate decision / demand accepted),
    -- never by the daily job. project_id / portfolio_id optionally scope the rule to one project
    -- or one portfolio; absent means every project. The emitter matches the scope.
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'event', 'project_id', 'portfolio_id']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'pmo_event takes kind, event, project_id and portfolio_id.'); END IF;
    IF coalesce(p_trigger ->> 'event', '') NOT IN ('gate_decided', 'demand_accepted') THEN
      errs := errs || jsonb_build_object('path', '/trigger/event', 'code', 'invalid', 'message', 'event is gate_decided or demand_accepted.');
    END IF;
    IF (p_trigger ? 'project_id') AND coalesce(p_trigger ->> 'project_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      errs := errs || jsonb_build_object('path', '/trigger/project_id', 'code', 'invalid', 'message', 'A project id.');
    END IF;
    IF (p_trigger ? 'portfolio_id') AND coalesce(p_trigger ->> 'portfolio_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      errs := errs || jsonb_build_object('path', '/trigger/portfolio_id', 'code', 'invalid', 'message', 'A portfolio id.');
    END IF;
  ELSE
    errs := errs || jsonb_build_object('path', '/trigger/kind', 'code', 'invalid', 'message', 'Unknown automation trigger kind.');
  END IF;
  RETURN errs;
END $$;

-- The closed actions check. p_trigger is the rule's trigger: a weekly rule has no record, so a link proposal and a ball-holder audience are refused
-- for it. Returns the field errors (an empty array when valid).
CREATE OR REPLACE FUNCTION automation_flow_action_errs(p_actions jsonb, p_trigger jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; a jsonb; i int := 0; keys text[]; t text; au jsonb; sched jsonb;
BEGIN
  IF p_actions IS NULL OR jsonb_typeof(p_actions) <> 'array' OR jsonb_array_length(p_actions) NOT BETWEEN 1 AND 10 THEN
    RETURN jsonb_build_array(jsonb_build_object('path', '/actions', 'code', 'invalid', 'message', 'actions is 1 to 10 actions.'));
  END IF;
  FOR a IN SELECT e FROM jsonb_array_elements(p_actions) e LOOP
    i := i + 1;
    IF jsonb_typeof(a) <> 'object' THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'invalid', 'message', 'An action is an object.'); CONTINUE; END IF;
    t := a ->> 'type';
    IF t = 'notify' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'audience', 'title_en', 'title_ar', 'body_en', 'body_ar', 'link']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'notify takes type, audience, title_en, title_ar, body_en, body_ar and link.'); END IF;
      au := a -> 'audience';
      IF au IS NULL OR jsonb_typeof(au) <> 'object' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'invalid', 'message', 'audience is an object.');
      ELSIF au ->> 'type' = 'system_admin' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'system_admin takes no other key.'); END IF;
      ELSIF au ->> 'type' = 'module' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type', 'module']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'module takes type and module.'); END IF;
        IF coalesce(au ->> 'module', '') !~ '^[a-z0-9_]{1,60}$' THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/module', 'code', 'invalid', 'message', 'A module key.'); END IF;
      ELSIF au ->> 'type' = 'group' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type', 'group_id']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'group takes type and group_id.'); END IF;
        IF coalesce(au ->> 'group_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           OR NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.id::text = au ->> 'group_id' AND g.is_active) THEN
          errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/group_id', 'code', 'invalid', 'message', 'An active group.');
        END IF;
      ELSIF au ->> 'type' = 'role' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type', 'role']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'role takes type and role.'); END IF;
        IF NOT EXISTS (SELECT 1 FROM public.roles r WHERE r.code = au ->> 'role' AND r.is_active) THEN
          errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/role', 'code', 'invalid', 'message', 'An active role code.');
        END IF;
      ELSIF au ->> 'type' = 'ball_holder' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'ball_holder takes no other key.'); END IF;
        IF p_trigger ->> 'kind' IN ('weekly_status_missing', 'pmo_event') THEN
          errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/type', 'code', 'invalid', 'message', 'This rule has no record, so no ball holder.');
        END IF;
      ELSIF au ->> 'type' = 'explicit' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'explicit takes no other key.'); END IF;
        IF p_trigger ->> 'kind' <> 'pmo_event' THEN
          errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/type', 'code', 'invalid', 'message', 'explicit recipients come from a PMO event.');
        END IF;
      ELSE
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/type', 'code', 'invalid', 'message', 'audience is system_admin, module, group, role, ball_holder or explicit.');
      END IF;
      IF length(btrim(coalesce(a ->> 'title_en', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/title_en', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
      IF length(btrim(coalesce(a ->> 'title_ar', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/title_ar', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
      IF length(btrim(coalesce(a ->> 'body_en', ''))) NOT BETWEEN 1 AND 2000 THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/body_en', 'code', 'invalid', 'message', '1 to 2000 chars.'); END IF;
      IF length(btrim(coalesce(a ->> 'body_ar', ''))) NOT BETWEEN 1 AND 2000 THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/body_ar', 'code', 'invalid', 'message', '1 to 2000 chars.'); END IF;
      IF (a ? 'link') AND a ->> 'link' IS NOT NULL AND coalesce(a ->> 'link', '') !~ '^/[a-zA-Z0-9?=&_-][a-zA-Z0-9/?=&_-]{0,199}$' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/link', 'code', 'invalid', 'message', 'An in-app path (one leading slash, not //host).');
      END IF;
    ELSIF t = 'link_proposal' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'link_trigger_id']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'link_proposal takes type and link_trigger_id.'); END IF;
      IF p_trigger ->> 'kind' IN ('weekly_status_missing', 'pmo_event') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/type', 'code', 'invalid', 'message', 'This rule has no record to propose from.');
      ELSIF coalesce(a ->> 'link_trigger_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.link_triggers x WHERE x.id::text = a ->> 'link_trigger_id') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/link_trigger_id', 'code', 'invalid', 'message', 'A link trigger.');
      END IF;
    ELSIF t = 'pm_draft' THEN
      IF p_trigger ->> 'kind' = 'pmo_event' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/type', 'code', 'invalid', 'message', 'A PMO event rule notifies only.');
      END IF;
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'schedule_id']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'pm_draft takes type and schedule_id.'); END IF;
      SELECT s.value -> 'schedules' INTO sched FROM public.settings s WHERE s.key = 'pm.schedules';
      IF sched IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(sched, '[]'::jsonb)) e WHERE e ->> 'id' = a ->> 'schedule_id') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/schedule_id', 'code', 'invalid', 'message', 'A PM schedule.');
      END IF;
    ELSE
      errs := errs || jsonb_build_object('path', '/actions/' || i || '/type', 'code', 'invalid', 'message', 'An action is notify, link_proposal or pm_draft.');
    END IF;
  END LOOP;
  RETURN errs;
END $$;

-- The rules for the management screen (admin.settings edit, as the other system settings), with the alert rules of the two reused kinds and the link
-- triggers read through, not migrated.
CREATE OR REPLACE FUNCTION automation_flows_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object(
    'rules', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'code', r.code, 'name_en', r.name_en, 'name_ar', r.name_ar, 'trigger', r.trigger, 'conditions', r.conditions,
        'actions', r.actions, 'enabled', r.enabled, 'version', r.version, 'created_at', r.created_at, 'updated_at', r.updated_at) ORDER BY r.code)
      FROM public.automation_flows r), '[]'::jsonb),
    'alert_rules', (SELECT coalesce(jsonb_agg(s.v), '[]'::jsonb) FROM (SELECT value AS v FROM jsonb_array_elements(public.alert_rules_json()) WHERE value ->> 'kind' IN ('weekly_status_missing', 'record_idle')) s),
    'link_triggers', public.link_triggers_json());
END $$;

-- Create (p_id null) or update (If-Match p_version) a rule. admin.settings edit for all regions, a reason, one audit row. The conditions tree itself is
-- validated by the API (FilterCatalogService, the saved-views grammar on the register whitelist); the database checks only its shape here.
CREATE OR REPLACE FUNCTION admin_automation_flow_save(p_rule jsonb, p_reason text, p_id uuid DEFAULT NULL, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  errs jsonb := '[]'::jsonb; cur public.automation_flows; rid uuid; before jsonb; after jsonb; trig jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  -- 4297 review note: the API door is System Admin only; a delegate with settings edit must not pass through the database door either.
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin manages the automation rules.')); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_rule IS NULL OR jsonb_typeof(p_rule) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'The rule is a JSON object.'))));
  END IF;
  trig := p_rule -> 'trigger';

  IF p_id IS NULL THEN
    IF coalesce(p_rule ->> 'code', '') !~ '^[a-z0-9][a-z0-9-]{1,60}$' THEN
      errs := errs || jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'Lowercase letters, digits and dashes, 2 to 61 chars.');
    ELSIF EXISTS (SELECT 1 FROM public.automation_flows x WHERE x.code = p_rule ->> 'code') THEN
      errs := errs || jsonb_build_object('path', '/code', 'code', 'conflict', 'message', 'The code is taken.');
    END IF;
  ELSE
    SELECT * INTO cur FROM public.automation_flows x WHERE x.id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NULL OR p_version <> cur.version THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The rule changed since you read it. Reload and try again.'));
    END IF;
    IF (p_rule ? 'code') AND p_rule ->> 'code' IS DISTINCT FROM cur.code THEN
      errs := errs || jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'The code does not change.');
    END IF;
  END IF;

  IF length(btrim(coalesce(p_rule ->> 'name_en', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/name_en', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
  IF length(btrim(coalesce(p_rule ->> 'name_ar', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/name_ar', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
  errs := errs || public.automation_flow_trigger_errs(trig);
  IF (p_rule ? 'conditions') AND jsonb_typeof(p_rule -> 'conditions') NOT IN ('object', 'null') THEN
    errs := errs || jsonb_build_object('path', '/conditions', 'code', 'invalid', 'message', 'conditions is a filter tree object.');
  END IF;
  IF (trig ->> 'kind') = 'weekly_status_missing' AND (p_rule ? 'conditions') AND jsonb_typeof(p_rule -> 'conditions') = 'object' THEN
    errs := errs || jsonb_build_object('path', '/conditions', 'code', 'invalid', 'message', 'A weekly rule has no record to filter.');
  END IF;
  errs := errs || public.automation_flow_action_errs(coalesce(p_rule -> 'actions', '[]'::jsonb), trig);
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.automation_flows (code, name_en, name_ar, trigger, conditions, actions, enabled, created_by, updated_by)
    VALUES (p_rule ->> 'code', btrim(p_rule ->> 'name_en'), btrim(p_rule ->> 'name_ar'), trig,
            nullif(p_rule -> 'conditions', 'null'::jsonb),
            coalesce(p_rule -> 'actions', '[]'::jsonb), coalesce((p_rule ->> 'enabled')::boolean, false), public.app_actor(), public.app_actor())
    RETURNING automation_flows.id INTO rid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.automation_flows x WHERE x.id = rid;
    PERFORM public.log_audit_write('automation_flow_create', 'automation_flow', rid::text, NULL, after, btrim(p_reason));
  ELSE
    rid := p_id;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO before FROM public.automation_flows x WHERE x.id = rid;
    UPDATE public.automation_flows x SET
      name_en = btrim(p_rule ->> 'name_en'), name_ar = btrim(p_rule ->> 'name_ar'), trigger = trig,
      conditions = nullif(p_rule -> 'conditions', 'null'::jsonb),
      actions = coalesce(p_rule -> 'actions', '[]'::jsonb), enabled = coalesce((p_rule ->> 'enabled')::boolean, false),
      version = x.version + 1, updated_at = now(), updated_by = public.app_actor()
    WHERE x.id = rid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.automation_flows x WHERE x.id = rid;
    PERFORM public.log_audit_write('automation_flow_update', 'automation_flow', rid::text, before, after, btrim(p_reason));
  END IF;
  RETURN (SELECT jsonb_build_object('id', x.id, 'version', x.version) FROM public.automation_flows x WHERE x.id = rid);
END $$;

-- The pending targets of one rule, before conditions: at most 500, in record order. The daily job narrows them with the compiled conditions and
-- calls automation_flow_fire() per target; the preview shows them (minus the ones already fired in the period).
CREATE OR REPLACE FUNCTION automation_flow_pending(p_rule uuid, p_day date DEFAULT NULL) RETURNS TABLE (period_key text, target text, target_kind text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.automation_flows; d date := coalesce(p_day, public.cal_today()); wk date := d - extract(dow FROM d)::int;
  t text; b int; a int; key text; fld text; st text; days int;
BEGIN
  -- 4297: the daily automation job (signed job context) or an admin of settings (the rule preview); no other caller reads the pending targets.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows' THEN PERFORM public.calc_require_admin('admin.settings', false); END IF;
  SELECT * INTO r FROM public.automation_flows x WHERE x.id = p_rule AND x.enabled;
  IF NOT FOUND THEN RETURN; END IF;
  key := r.trigger ->> 'register_key';
  IF r.trigger ->> 'kind' = 'state_changed' THEN
    FOR t IN SELECT e FROM jsonb_array_elements_text(r.trigger -> 'to') e LOOP
      RETURN QUERY
        SELECT ('state:' || t || ':' || rec.return_count)::text, rec.id::text, 'record'::text
        FROM public.automation_flow_live_record(key) rec
        WHERE (t = 'submitted' AND rec.submitted_at IS NOT NULL AND rec.state IN ('in_review', 'in_approval', 'approved'))
           OR (t = 'in_review' AND rec.state = 'in_review')
           OR (t = 'approved' AND rec.state = 'approved')
           OR (t = 'returned' AND rec.state = 'entry' AND rec.return_count > 0)
        ORDER BY rec.id LIMIT 500;
    END LOOP;
  ELSIF r.trigger ->> 'kind' = 'date_reached' THEN
    fld := r.trigger ->> 'date_field';
    b := coalesce((r.trigger ->> 'days_before')::int, 0); a := coalesce((r.trigger ->> 'days_after')::int, 0);
    RETURN QUERY
      SELECT ('due:' || (rec.data ->> fld))::text, rec.id::text, 'record'::text
      FROM public.register_records rec
      WHERE rec.is_current AND rec.register_key = key AND rec.state = 'approved'
        AND CASE WHEN coalesce(rec.data ->> fld, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                 THEN (rec.data ->> fld)::date BETWEEN d - a AND d + b ELSE false END
      ORDER BY rec.id LIMIT 500;
  ELSIF r.trigger ->> 'kind' = 'record_idle' THEN
    st := r.trigger ->> 'state'; days := (r.trigger ->> 'days')::int;
    RETURN QUERY
      SELECT ('day:' || d::text)::text, rec.id::text, 'record'::text
      FROM public.automation_flow_live_record(key) rec
      WHERE rec.state = st AND rec.updated_at <= now() - make_interval(days => days)
      ORDER BY rec.id LIMIT 500;
  ELSIF r.trigger ->> 'kind' = 'pmo_event' THEN
    RETURN; -- event-driven: the PMO emitting seam fires it, the daily job never does
  ELSIF r.trigger ->> 'kind' = 'weekly_status_missing' THEN
    RETURN QUERY
      SELECT ('week:' || wk::text)::text, rg.id::text, 'region'::text
      FROM public.regions rg
      WHERE NOT EXISTS (SELECT 1 FROM public.status_updates s WHERE s.scope = 'region' AND s.region_id = rg.id AND s.week_start = wk)
      ORDER BY rg.id LIMIT 500;
  END IF;
END $$;

-- The pending targets of every enabled rule, with the rule rows the job needs (trigger, conditions, actions). No conditions are applied here.
CREATE OR REPLACE FUNCTION automation_flows_pending(p_day date DEFAULT NULL)
RETURNS TABLE (rule_id uuid, code text, trigger jsonb, conditions jsonb, actions jsonb, period_key text, target text, target_kind text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.automation_flows; q record;
BEGIN
  -- 4297: only the daily automation job (job_name of the signed job context) or a System Admin; the app role cannot call this on its own; only the job named automation_flows counts (4297 review note: any other job name is refused).
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows' AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION '%: the automation job or a System Admin required', 'automation_flows_pending' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR r IN SELECT * FROM public.automation_flows x WHERE x.enabled ORDER BY x.code LOOP
    FOR q IN SELECT * FROM public.automation_flow_pending(r.id, p_day) LOOP
      rule_id := r.id; code := r.code; trigger := r.trigger; conditions := r.conditions; actions := r.actions;
      period_key := q.period_key; target := q.target; target_kind := q.target_kind;
      RETURN NEXT;
    END LOOP;
  END LOOP;
END $$;

-- One notification per recipient of a notify action, as alert_rule_notify resolves its audience (plus group, role and the record's ball holder).
-- The caller claimed the fire row already; this only writes notifications. In-app only, kind alert_rule.
CREATE OR REPLACE FUNCTION automation_flow_notify(p_rule_id uuid, p_period text, p_target text, p_region integer, p_title jsonb, p_body jsonb, p_link text, p_module text, p_audience jsonb, p_ball uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n integer := 0; au text := p_audience ->> 'type';
BEGIN
  -- grant-gate: internal helper of automation_flow_fire. Same gate as its caller: the signed automation job or a System Admin (tighten-only; the caller already holds one of the two).
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows' AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION '%: the automation job or a System Admin required', 'automation_flow_notify' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Through the one notification door (notify_emit), once per locale so each recipient
  -- reads their own language; the fire claim already dedupes, so dedupe stays 'none'.
  SELECT coalesce(sum(public.notify_emit(u.ids, 'alert_rule',
         coalesce(nullif(p_title ->> u.loc, ''), p_title ->> 'en'),
         coalesce(nullif(p_body ->> u.loc, ''), p_body ->> 'en'),
         p_link, NULL, p_region, p_module, 'none', NULL)), 0)::integer INTO n
  FROM (SELECT array_agg(w.user_id) AS ids, w.loc FROM (
    SELECT x.user_id, CASE WHEN x.locale = 'ar' THEN 'ar' ELSE 'en' END AS loc
    FROM (
      SELECT gm.user_id, ux.locale FROM public.group_members gm
        JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
        JOIN public.users ux ON ux.id = gm.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
      WHERE au = 'system_admin'
      UNION
      SELECT a.user_id, ux.locale FROM public.user_role_assignments a
        JOIN public.users ux ON ux.id = a.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
      WHERE au = 'module'
        AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
        AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m WHERE m.assignment_id = a.id AND m.module_key = p_audience ->> 'module'))
        AND (p_region IS NULL OR a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions y WHERE y.assignment_id = a.id AND y.region_id = p_region))
      UNION
      SELECT gm.user_id, ux.locale FROM public.group_members gm
        JOIN public.groups g ON g.id = gm.group_id AND g.id::text = p_audience ->> 'group_id' AND g.is_active
        JOIN public.users ux ON ux.id = gm.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
      WHERE au = 'group' AND (p_region IS NULL OR public.wf_user_in_scope(gm.user_id, p_region))
      UNION
      SELECT a.user_id, ux.locale FROM public.user_role_assignments a
        JOIN public.roles ro ON ro.id = a.role_id AND ro.code = p_audience ->> 'role' AND ro.is_active
        JOIN public.users ux ON ux.id = a.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
      WHERE au = 'role'
        AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
        AND (p_region IS NULL OR a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions y WHERE y.assignment_id = a.id AND y.region_id = p_region))
      UNION
      SELECT ux.id, ux.locale FROM public.users ux
      WHERE au = 'ball_holder' AND p_ball IS NOT NULL AND ux.id = p_ball AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
    ) x
  ) w GROUP BY w.loc) u;
  RETURN n;
END $$;

-- Fire one rule for one target: claim the fire row (a second run adds nothing), then run the notify and link actions. A pm_draft action is not
-- run here: it is claimed once per rule, schedule and due date by automation_flow_pm_draft(). An action that no longer applies is skipped by its own checks; any other error stops the run (it is not swallowed). The caller is the
-- daily job or a System Admin. Returns the actions executed (notifications written plus proposals made).
CREATE OR REPLACE FUNCTION automation_flow_fire(p_rule uuid, p_period text, p_target text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.automation_flows; a jsonb; i int := 0; total integer := 0; n integer;
  rec public.register_records; region integer; lbl text; mod text; reg text; wk date;
  t_en text; t_ar text; b_en text; b_ar text; trg record; lt public.link_triggers; pend record; h record;
  rep text := '{{record}}'; rgp text := '{{region}}'; stp text := '{{state}}'; dap text := '{{days}}'; dup text := '{{due}}'; fip text := '{{field}}'; rnp text := '{{register}}'; wkp text := '{{week}}';
BEGIN
  -- 4297: only the daily automation job (job_name of the signed job context) or a System Admin; the app role cannot call this on its own; only the job named automation_flows counts (4297 review note: any other job name is refused).
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows' AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION '%: the automation job or a System Admin required', 'automation_flow_fire' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.automation_flows x WHERE x.id = p_rule AND x.enabled;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO public.automation_flow_fires (rule_id, period_key, target) VALUES (p_rule, p_period, p_target) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 0; END IF;
  wk := public.cal_today() - extract(dow FROM public.cal_today())::int;
  IF r.trigger ->> 'kind' = 'weekly_status_missing' THEN
    region := p_target::int;
  ELSE
    SELECT * INTO rec FROM public.register_records x WHERE x.id = p_target::uuid;
    IF NOT FOUND THEN RETURN 0; END IF;
    region := rec.region_id;
    lbl := coalesce(public.reg_label(rec.id), rec.id::text);
    SELECT d.module_key, d.name_en INTO mod, reg FROM public.register_definitions d WHERE d.register_key = rec.register_key;
  END IF;
  FOR a IN SELECT e FROM jsonb_array_elements(r.actions) e LOOP
    i := i + 1;
    BEGIN
      IF a ->> 'type' = 'notify' THEN
        t_en := replace(replace(replace(replace(replace(replace(replace(replace(a ->> 'title_en', rep, coalesce(lbl, '')), rgp, coalesce((SELECT name_en FROM public.regions WHERE id = region), '')), stp, coalesce(rec.state, '')), dap, coalesce(r.trigger ->> 'days', r.trigger ->> 'days_before', '')), dup, coalesce(rec.data ->> (r.trigger ->> 'date_field'), '')), fip, coalesce(r.trigger ->> 'date_field', '')), rnp, coalesce(reg, '')), wkp, wk::text);
        t_ar := replace(replace(replace(replace(replace(replace(replace(replace(a ->> 'title_ar', rep, coalesce(lbl, '')), rgp, coalesce((SELECT coalesce(name_ar, name_en) FROM public.regions WHERE id = region), '')), stp, coalesce(rec.state, '')), dap, coalesce(r.trigger ->> 'days', r.trigger ->> 'days_before', '')), dup, coalesce(rec.data ->> (r.trigger ->> 'date_field'), '')), fip, coalesce(r.trigger ->> 'date_field', '')), rnp, coalesce(reg, '')), wkp, wk::text);
        b_en := replace(replace(replace(replace(replace(replace(replace(replace(a ->> 'body_en', rep, coalesce(lbl, '')), rgp, coalesce((SELECT name_en FROM public.regions WHERE id = region), '')), stp, coalesce(rec.state, '')), dap, coalesce(r.trigger ->> 'days', r.trigger ->> 'days_before', '')), dup, coalesce(rec.data ->> (r.trigger ->> 'date_field'), '')), fip, coalesce(r.trigger ->> 'date_field', '')), rnp, coalesce(reg, '')), wkp, wk::text);
        b_ar := replace(replace(replace(replace(replace(replace(replace(replace(a ->> 'body_ar', rep, coalesce(lbl, '')), rgp, coalesce((SELECT coalesce(name_ar, name_en) FROM public.regions WHERE id = region), '')), stp, coalesce(rec.state, '')), dap, coalesce(r.trigger ->> 'days', r.trigger ->> 'days_before', '')), dup, coalesce(rec.data ->> (r.trigger ->> 'date_field'), '')), fip, coalesce(r.trigger ->> 'date_field', '')), rnp, coalesce(reg, '')), wkp, wk::text);
        n := public.automation_flow_notify(p_rule, p_period, p_target, region,
              jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
              coalesce(a ->> 'link', CASE WHEN r.trigger ->> 'kind' = 'weekly_status_missing' THEN '/status-updates' ELSE '/registers/' || rec.register_key END),
              coalesce(mod, 'sites'), a -> 'audience', rec.ball_in_court_user_id);
        total := total + n;
      ELSIF a ->> 'type' = 'link_proposal' THEN
        SELECT * INTO lt FROM public.link_triggers x WHERE x.id = (a ->> 'link_trigger_id')::uuid AND x.enabled;
        IF FOUND THEN
          SELECT * INTO pend FROM public.link_trigger_pending(lt.id) WHERE source_record = rec.id LIMIT 1;
          IF FOUND THEN
            INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
            VALUES (lt.id, pend.source_record, pend.target_entity, pend.target_record, pend.target_register, lt.target_field, pend.before_value, pend.after_value)
            ON CONFLICT (trigger_id, source_record) DO NOTHING;
            IF FOUND THEN
              total := total + 1;
              FOR h IN SELECT DISTINCT e.user_id FROM public.reg_entry_holders(pend.target_register, pend.target_region) e LOOP
                IF NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = h.user_id AND x.kind = 'alert_rule' AND x.link = '/link-proposals' AND x.read_at IS NULL
                                 AND x.title = 'Proposed update from a linked record') THEN
                  PERFORM public.notify_emit(ARRAY[h.user_id], 'alert_rule', 'Proposed update from a linked record',
                          'A linked record changed. Review the proposed new version of ' || coalesce(pend.target_code, pend.target_register) || ' (' || lt.target_field || ').', '/link-proposals',
                          NULL, pend.target_region,
                          (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = pend.target_register), 'none', NULL);
                END IF;
              END LOOP;
            END IF;
          END IF;
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- an action that no longer applies is already skipped by its own checks above; any other error stops the run loudly instead of leaving a claimed fire row with nothing done
      RAISE EXCEPTION 'automation_flow_fire % action %: %', p_rule, i, SQLERRM USING ERRCODE = SQLSTATE;
    END;
  END LOOP;
  RETURN total;
END $$;

-- One PM draft from a schedule of a rule that fired: claimed once per rule, schedule and due date, so a second run (or a second target) adds
-- nothing. The draft is an entry record as the internal System actor, cleaned as the person-press path cleans it; then the schedule moves on.
-- Returns the new record id, or NULL when there is nothing to make (schedule not due, not active, record already there, scope conflict).
CREATE OR REPLACE FUNCTION automation_flow_pm_draft(p_rule uuid, p_schedule text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.automation_flows; sched jsonb; today date := public.cal_today(); due date; d public.register_definitions%ROWTYPE;
  s public.sites; who uuid := public.system_user_id(); clean jsonb; rid uuid; cur jsonb;
BEGIN
  -- 4297: only the daily automation job (job_name of the signed job context) or a System Admin; the app role cannot call this on its own; only the job named automation_flows counts (4297 review note: any other job name is refused).
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows' AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION '%: the automation job or a System Admin required', 'automation_flow_pm_draft' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.automation_flows x WHERE x.id = p_rule AND x.enabled;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r.actions) e WHERE e ->> 'type' = 'pm_draft' AND e ->> 'schedule_id' = p_schedule) THEN RETURN NULL; END IF;
  SELECT value -> 'schedules' INTO cur FROM public.settings WHERE key = 'pm.schedules';
  SELECT e INTO sched FROM jsonb_array_elements(coalesce(cur, '[]'::jsonb)) e WHERE e ->> 'id' = p_schedule;
  IF sched IS NULL OR coalesce((sched ->> 'active')::boolean, true) IS NOT TRUE THEN RETURN NULL; END IF;
  due := (sched ->> 'next_due')::date;
  IF due IS NULL OR due > today THEN RETURN NULL; END IF;
  INSERT INTO public.automation_flow_fires (rule_id, period_key, target) VALUES (p_rule, 'pm:' || p_schedule || ':' || due::text, p_schedule) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN NULL; END IF;
  BEGIN
    SELECT * INTO d FROM public.register_definitions x WHERE x.register_key = sched ->> 'register_key' AND x.is_active AND x.enabled;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF sched ? 'record_type' AND sched ->> 'record_type' IS NOT NULL AND NOT ((sched ->> 'record_type') = ANY (d.record_types)) THEN RETURN NULL; END IF;
    IF d.site_scoped THEN
      SELECT * INTO s FROM public.sites x WHERE x.id::text = sched ->> 'site_id';
      IF NOT FOUND THEN RETURN NULL; END IF;
      IF NOT public.reg_scope_ok(d.register_key, s.id) THEN RETURN NULL; END IF;
      IF NOT d.multiple_per_site AND EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = d.register_key AND x.site_id = s.id AND x.version_no = 1 AND x.state <> 'voided') THEN RETURN NULL; END IF;
    ELSE
      IF coalesce(sched ->> 'site_id', '') <> '' THEN RETURN NULL; END IF;
    END IF;
    clean := public.reg_clean_data(d.register_key, coalesce(sched -> 'data', '{}'::jsonb));
    INSERT INTO public.register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, custom, external_party_id, ball_in_court_user_id, created_by, level_opened_at)
    VALUES (gen_random_uuid(), d.register_key, sched ->> 'record_type', s.id, s.region_id, NOT d.site_scoped, d.approval_levels,
            public.reg_merge_data('{}'::jsonb, clean), '{}'::jsonb, NULL, NULL, who, now())
    RETURNING id INTO rid;
    PERFORM public.reg_step(rid, 1, 'create', who, NULL, NULL, 'entry', false, false);
    PERFORM public.reg_audit('register_record_create', rid, NULL, public.reg_snap(rid), NULL);
    PERFORM public.pm_schedule_mark_generated(p_schedule, rid);
    RETURN rid;
  EXCEPTION WHEN OTHERS THEN
    -- the cases that mean "nothing to make" return NULL above; any other error stops the run loudly (the claim above rolls back with it)
    RAISE EXCEPTION 'automation_flow_pm_draft % schedule %: %', p_rule, p_schedule, SQLERRM USING ERRCODE = SQLSTATE;
  END;
END $$;

-- The fire log of one rule (admin.settings view). The fire rows are the run trail: no separate runs table in stage 1.
CREATE OR REPLACE FUNCTION automation_flow_log_json(p_rule uuid, p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF NOT EXISTS (SELECT 1 FROM public.automation_flows x WHERE x.id = p_rule) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('rule_id', p_rule, 'fires', coalesce((SELECT jsonb_agg(jsonb_build_object('fired_at', f.fired_at, 'period_key', f.period_key, 'target', f.target) ORDER BY f.fired_at DESC, f.target)
    FROM (SELECT * FROM public.automation_flow_fires WHERE rule_id = p_rule ORDER BY fired_at DESC LIMIT greatest(1, least(coalesce(p_limit, 50), 200))) f), '[]'::jsonb));
END $$;

-- Data reset coverage (0152): rules are configuration (KEEP), the fire log is a journal (LOG). data_reset_plan() is an accumulating function:
-- patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''automation_flows''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''automation_flows''');
  END IF;
  IF position('''automation_flow_fires''' IN def) = 0 THEN
    IF position('''job_runs''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log list anchor was not found'; END IF;
    def := replace(def, '''job_runs''', '''job_runs'', ''automation_flow_fires''');
  END IF;
  EXECUTE def;
END $$;

ALTER TABLE public.automation_flows OWNER TO pmis_definer;
ALTER TABLE public.automation_flow_fires OWNER TO pmis_definer;
REVOKE ALL ON public.automation_flows FROM PUBLIC;
REVOKE ALL ON public.automation_flow_fires FROM PUBLIC;

GRANT SELECT ON public.register_definitions, public.register_fields, public.register_records, public.register_links, public.link_triggers, public.regions, public.status_updates, public.groups, public.group_members, public.roles, public.user_role_assignments, public.user_role_assignment_regions, public.user_role_assignment_modules, public.users, public.settings, public.sites TO pmis_definer;
GRANT INSERT ON public.notifications, public.audit_log TO pmis_definer;
GRANT SELECT, INSERT ON public.link_trigger_proposals TO pmis_definer;
GRANT SELECT, UPDATE ON public.automation_flows, public.automation_flow_fires TO pmis_reset_owner;

DO $$
BEGIN
  ALTER FUNCTION automation_flow_live_record(text) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flow_trigger_errs(jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flow_action_errs(jsonb, jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flows_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_automation_flow_save(jsonb, text, uuid, integer) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flow_pending(uuid, date) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flows_pending(date) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flow_notify(uuid, text, text, integer, jsonb, jsonb, text, text, jsonb, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flow_fire(uuid, text, text) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flow_pm_draft(uuid, text) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flow_log_json(uuid, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION automation_flow_live_record(text), automation_flow_trigger_errs(jsonb), automation_flow_action_errs(jsonb, jsonb), automation_flows_json(),
    admin_automation_flow_save(jsonb, text, uuid, integer), automation_flow_pending(uuid, date), automation_flows_pending(date),
    automation_flow_notify(uuid, text, text, integer, jsonb, jsonb, text, text, jsonb, uuid), automation_flow_fire(uuid, text, text),
    automation_flow_pm_draft(uuid, text), automation_flow_log_json(uuid, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION automation_flow_live_record(text), automation_flow_trigger_errs(jsonb), automation_flow_action_errs(jsonb, jsonb), automation_flows_json(),
    admin_automation_flow_save(jsonb, text, uuid, integer), automation_flow_pending(uuid, date), automation_flows_pending(date),
    automation_flow_notify(uuid, text, text, integer, jsonb, jsonb, text, text, jsonb, uuid), automation_flow_fire(uuid, text, text),
    automation_flow_pm_draft(uuid, text), automation_flow_log_json(uuid, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION automation_flows_json(), admin_automation_flow_save(jsonb, text, uuid, integer), automation_flow_pending(uuid, date),
      automation_flows_pending(date), automation_flow_fire(uuid, text, text), automation_flow_pm_draft(uuid, text), automation_flow_log_json(uuid, integer) TO pmis_app;
  END IF;
END $$;
