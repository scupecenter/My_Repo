-- 99977_automation_flows_entry_holders_cross_register (contract 0.15.99977): the three proven
-- automation-builder-8024 (#4127) differences, completed inside the ONE existing automation_flows
-- engine (4297/4298) -- no automation_rules engine, no second table, #4127 itself untouched.
-- Mirror: db/sql/99977_automation_flows_entry_holders_cross_register.sql (byte-identical to
-- prisma/migrations/99977_automation_flows_entry_holders_cross_register/migration.sql).
-- Sorts lexicographically after 4297/4298 (the engine), 9672 (PMO registry) and 9971 (fire alias
-- repair), and before the 9997 RLS sweep and the 9998 definer-door patch, so both stay final.
--
-- 1) ENTRY HOLDERS AUDIENCE. notify/escalate/email gain audience {type: entry_holders} beside the
--    six existing audiences (system_admin, module, group, role, ball_holder, explicit): the people
--    who may enter the record's register in the record's region, resolved by the existing
--    reg_entry_holders(register_key, region_id) -- the same resolver link_proposal already tells.
--    Refused for triggers with no record (weekly, PMO/engine event, scheduled, settings_changed),
--    exactly as ball_holder is.
-- 2) CROSS-REGISTER RULES + version_created + armed_at. register_key is now OPTIONAL on
--    state_changed, record_idle, record_event and the new version_created {register_key?}: absent
--    means every register. date_reached keeps register_key required (a date field belongs to one
--    register). A cross-register rule takes no conditions tree (the filter grammar is per register;
--    the API and this save door both refuse it). version_created fires once per live record version
--    created at or after the rule was armed. Switching a rule ON sets armed_at (a trigger on
--    automation_flows, so every door -- Settings save, PMO toggle, any later door -- arms the same
--    way; switching OFF clears it): state_changed and version_created only look at versions
--    changed/created at or after armed_at, so switching a rule on never floods old records.
--    Rules already enabled at migration time are armed at migration time for the same reason.
--    record_idle/date_reached/weekly keep their windows (an idle starter must catch old drafts).
-- 3) FOUR STARTER RULES, seeded OFF (is_starter): late approval (record_idle in_approval 3d,
--    ball_holder), idle draft (record_idle entry 14d, entry_holders), returned record
--    (state_changed to returned, ball_holder), weekly status missing (system_admin) -- all
--    cross-register where a record is involved, EN/AR, reviewed and switched on by the owner.
--    Seeded as the system: created_by/updated_by become nullable (admin-created rules still always
--    carry their actor through the save door); ON CONFLICT DO NOTHING keeps admin edits.
-- 4) RECORD AUTOMATIONS TAB. GET /register-records/{record_id}/automations (absent from main) is
--    served by record_automations_json(): what fired for the record (any version of its entity)
--    and the enabled rules watching its register. The caller must hold view on the register's
--    module in the record's region and project scope -- checked in the API and again here, so a
--    record the caller cannot read answers NULL (404), never a hint it exists. Rule actions and
--    conditions are not exposed to record readers.
-- Preview (simulation) now evaluates a switched-off rule too, as if armed now, and writes nothing.
-- No new table, permission, setting, mail kind or grant beyond the replaced/new function doors;
-- automation_flows stays KEEP and automation_flow_fires LOG in the data reset. Rules still start
-- OFF, saves still need System Admin + reason + If-Match and are audited as before.

ALTER TABLE public.automation_flows
  ADD COLUMN IF NOT EXISTS armed_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_starter boolean NOT NULL DEFAULT false;
ALTER TABLE public.automation_flows ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE public.automation_flows ALTER COLUMN updated_by DROP NOT NULL;
CREATE INDEX IF NOT EXISTS automation_flow_fires_target ON public.automation_flow_fires (target);

-- Arming is a property of switching on, whichever door does it.
CREATE OR REPLACE FUNCTION automation_flow_armed_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.enabled AND (TG_OP = 'INSERT' OR NOT OLD.enabled OR NEW.armed_at IS NULL) THEN
    NEW.armed_at := now();
  ELSIF NOT NEW.enabled THEN
    NEW.armed_at := NULL;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS automation_flow_armed ON public.automation_flows;
CREATE TRIGGER automation_flow_armed BEFORE INSERT OR UPDATE OF enabled, armed_at ON public.automation_flows
  FOR EACH ROW EXECUTE FUNCTION public.automation_flow_armed_trg();

-- Rules already on are armed now: their state/version triggers must not flood old records.
UPDATE public.automation_flows SET armed_at = now() WHERE enabled AND armed_at IS NULL;

-- The live version of a record; p_key NULL means every register (cross-register rules).
CREATE OR REPLACE FUNCTION automation_flow_live_record(p_key text) RETURNS SETOF public.register_records
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT r.* FROM public.register_records r
  WHERE (p_key IS NULL OR r.register_key = p_key)
    AND (r.state IN ('entry', 'in_review', 'in_approval')
         OR (r.is_current AND NOT EXISTS (SELECT 1 FROM public.register_records o WHERE o.entity_id = r.entity_id AND o.state IN ('entry', 'in_review', 'in_approval'))))
$$;

-- The closed per-kind trigger check. register_key is optional (cross-register) except date_reached.
CREATE OR REPLACE FUNCTION automation_flow_trigger_errs(p_trigger jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; k text; keys text[]; v jsonb;
BEGIN
  IF p_trigger IS NULL OR jsonb_typeof(p_trigger) <> 'object' THEN
    RETURN jsonb_build_array(jsonb_build_object('path', '/trigger', 'code', 'invalid', 'message', 'trigger is an object.'));
  END IF;
  k := p_trigger ->> 'kind';
  IF k = 'state_changed' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'register_key', 'to']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'state_changed takes kind, register_key (optional: absent is every register) and to.'); END IF;
    IF (p_trigger ? 'register_key') AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = p_trigger ->> 'register_key') THEN
      errs := errs || jsonb_build_object('path', '/trigger/register_key', 'code', 'invalid', 'message', 'A known register key, or absent for every register.');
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
  ELSIF k = 'version_created' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'register_key']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'version_created takes kind and register_key (optional: absent is every register).'); END IF;
    IF (p_trigger ? 'register_key') AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = p_trigger ->> 'register_key') THEN
      errs := errs || jsonb_build_object('path', '/trigger/register_key', 'code', 'invalid', 'message', 'A known register key, or absent for every register.');
    END IF;
  ELSIF k = 'date_reached' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'register_key', 'date_field', 'days_before', 'days_after']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'date_reached takes kind, register_key, date_field, days_before and days_after.'); END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = p_trigger ->> 'register_key') THEN
      errs := errs || jsonb_build_object('path', '/trigger/register_key', 'code', 'invalid', 'message', 'A known register key (a date field belongs to one register).');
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
    IF NOT (keys <@ ARRAY['kind', 'register_key', 'state', 'days']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'record_idle takes kind, register_key (optional: absent is every register), state and days.'); END IF;
    IF (p_trigger ? 'register_key') AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = p_trigger ->> 'register_key') THEN
      errs := errs || jsonb_build_object('path', '/trigger/register_key', 'code', 'invalid', 'message', 'A known register key, or absent for every register.');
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
  ELSIF k = 'engine_event' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'source', 'event']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'engine_event takes kind, source and event.'); END IF;
    IF coalesce(p_trigger ->> 'source', '') !~ '^[a-z][a-z0-9_]{1,60}$' THEN
      errs := errs || jsonb_build_object('path', '/trigger/source', 'code', 'invalid', 'message', 'A source engine code.');
    END IF;
    IF coalesce(p_trigger ->> 'event', '') !~ '^[a-z][a-z0-9_]{1,60}$' THEN
      errs := errs || jsonb_build_object('path', '/trigger/event', 'code', 'invalid', 'message', 'An event code.');
    END IF;
  ELSIF k = 'record_event' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'register_key', 'event', 'field']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'record_event takes kind, register_key (optional: absent is every register), event and field.'); END IF;
    IF (p_trigger ? 'register_key') AND NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = p_trigger ->> 'register_key') THEN
      errs := errs || jsonb_build_object('path', '/trigger/register_key', 'code', 'invalid', 'message', 'A known register key, or absent for every register.');
    END IF;
    IF coalesce(p_trigger ->> 'event', '') NOT IN ('created', 'updated', 'field_changed') THEN
      errs := errs || jsonb_build_object('path', '/trigger/event', 'code', 'invalid', 'message', 'event is created, updated or field_changed.');
    END IF;
    IF (p_trigger ->> 'event') = 'field_changed' AND (p_trigger ? 'register_key') AND NOT EXISTS (
      SELECT 1 FROM public.register_fields f WHERE f.register_key = p_trigger ->> 'register_key' AND f.code = p_trigger ->> 'field' AND f.is_active) THEN
      errs := errs || jsonb_build_object('path', '/trigger/field', 'code', 'invalid', 'message', 'An active field of that register.');
    END IF;
    IF (p_trigger ->> 'event') = 'field_changed' AND NOT (p_trigger ? 'register_key') AND NOT EXISTS (
      SELECT 1 FROM public.register_fields f JOIN public.register_definitions d ON d.register_key = f.register_key
       WHERE d.is_active AND f.code = p_trigger ->> 'field' AND f.is_active) THEN
      errs := errs || jsonb_build_object('path', '/trigger/field', 'code', 'invalid', 'message', 'An active field code of some register.');
    END IF;
    IF (p_trigger ->> 'event') <> 'field_changed' AND (p_trigger ? 'field') THEN
      errs := errs || jsonb_build_object('path', '/trigger/field', 'code', 'unknown_key', 'message', 'field is only for field_changed.');
    END IF;
  ELSIF k = 'settings_changed' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'setting_key', 'key_prefix']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'settings_changed takes kind, setting_key and key_prefix.'); END IF;
    IF (p_trigger ? 'setting_key') AND (p_trigger ? 'key_prefix') THEN
      errs := errs || jsonb_build_object('path', '/trigger', 'code', 'invalid', 'message', 'setting_key or key_prefix, not both.');
    END IF;
    IF (p_trigger ? 'setting_key') AND coalesce(p_trigger ->> 'setting_key', '') !~ '^[a-z][a-z0-9_.-]{1,120}$' THEN
      errs := errs || jsonb_build_object('path', '/trigger/setting_key', 'code', 'invalid', 'message', 'A setting key.');
    END IF;
    IF (p_trigger ? 'key_prefix') AND coalesce(p_trigger ->> 'key_prefix', '') !~ '^[a-z][a-z0-9_.-]{1,120}$' THEN
      errs := errs || jsonb_build_object('path', '/trigger/key_prefix', 'code', 'invalid', 'message', 'A setting key prefix.');
    END IF;
  ELSIF k = 'scheduled' THEN
    keys := ARRAY(SELECT jsonb_object_keys(p_trigger));
    IF NOT (keys <@ ARRAY['kind', 'every_hours']) THEN errs := errs || jsonb_build_object('path', '/trigger', 'code', 'unknown_key', 'message', 'scheduled takes kind and every_hours.'); END IF;
    IF coalesce(p_trigger ->> 'every_hours', '') !~ '^[0-9]+$' OR NOT ((p_trigger ->> 'every_hours')::int BETWEEN 1 AND 720) THEN
      errs := errs || jsonb_build_object('path', '/trigger/every_hours', 'code', 'invalid', 'message', 'every_hours is 1 to 720.');
    END IF;
  ELSE
    errs := errs || jsonb_build_object('path', '/trigger/kind', 'code', 'invalid', 'message', 'Unknown automation trigger kind.');
  END IF;
  RETURN errs;
END $$;
-- The closed actions check (99977: entry_holders beside the six audiences). p_trigger is the rule's trigger: a weekly rule has no record, so a link proposal and a ball-holder/entry-holders audience are refused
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
    IF t IN ('notify', 'escalate', 'email') THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'audience', 'title_en', 'title_ar', 'body_en', 'body_ar', 'link']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'notify, escalate and email take type, audience, title_en, title_ar, body_en, body_ar and link.'); END IF;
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
      ELSIF au ->> 'type' = 'entry_holders' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'entry_holders takes no other key.'); END IF;
        IF p_trigger ->> 'kind' IN ('weekly_status_missing', 'pmo_event', 'engine_event', 'scheduled', 'settings_changed') THEN
          errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/type', 'code', 'invalid', 'message', 'This trigger has no record, so no entry holders.');
        END IF;
      ELSIF au ->> 'type' = 'ball_holder' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'ball_holder takes no other key.'); END IF;
        IF p_trigger ->> 'kind' IN ('weekly_status_missing', 'pmo_event', 'engine_event', 'scheduled', 'settings_changed') THEN
          errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/type', 'code', 'invalid', 'message', 'This trigger has no record, so no ball holder.');
        END IF;
      ELSIF au ->> 'type' = 'explicit' THEN
        IF NOT (ARRAY(SELECT jsonb_object_keys(au)) <@ ARRAY['type']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience', 'code', 'unknown_key', 'message', 'explicit takes no other key.'); END IF;
        IF p_trigger ->> 'kind' NOT IN ('pmo_event', 'engine_event', 'record_event', 'settings_changed') THEN
          errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/type', 'code', 'invalid', 'message', 'An explicit audience needs an event trigger (the subject carries recipient_ids).');
        END IF;
      ELSE
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/audience/type', 'code', 'invalid', 'message', 'audience is system_admin, module, group, role, ball_holder, entry_holders or explicit.');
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
      IF p_trigger ->> 'kind' IN ('weekly_status_missing', 'pmo_event', 'engine_event', 'scheduled', 'settings_changed') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/type', 'code', 'invalid', 'message', 'This trigger has no record to propose from.');
      ELSIF coalesce(a ->> 'link_trigger_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.link_triggers x WHERE x.id::text = a ->> 'link_trigger_id') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/link_trigger_id', 'code', 'invalid', 'message', 'A link trigger.');
      END IF;
    ELSIF t = 'pm_draft' THEN
      IF p_trigger ->> 'kind' = 'pmo_event' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/type', 'code', 'invalid', 'message', 'A PMO event rule does not draft PM work.');
      END IF;
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'schedule_id']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'pm_draft takes type and schedule_id.'); END IF;
      SELECT s.value -> 'schedules' INTO sched FROM public.settings s WHERE s.key = 'pm.schedules';
      IF sched IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(sched, '[]'::jsonb)) e WHERE e ->> 'id' = a ->> 'schedule_id') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/schedule_id', 'code', 'invalid', 'message', 'A PM schedule.');
      END IF;
    ELSIF t = 'assign' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'user_id']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'assign takes type and user_id.'); END IF;
      IF coalesce(a ->> 'user_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id::text = a ->> 'user_id' AND u.status = 'active' AND u.deleted_at IS NULL) THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/user_id', 'code', 'invalid', 'message', 'An active user.');
      END IF;
    ELSIF t = 'transition' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'to_state']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'transition takes type and to_state.'); END IF;
      IF coalesce(a ->> 'to_state', '') NOT IN ('entry', 'review') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/to_state', 'code', 'invalid', 'message', 'to_state is entry or review (never approved or voided).');
      END IF;
    ELSIF t = 'create' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'register_key', 'record_type', 'fields']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'create takes type, register_key, record_type and fields.'); END IF;
      IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.is_active AND d.register_key = a ->> 'register_key') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/register_key', 'code', 'invalid', 'message', 'A known register key.');
      END IF;
      IF (a ? 'fields') AND jsonb_typeof(a -> 'fields') <> 'object' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/fields', 'code', 'invalid', 'message', 'fields is an object.');
      END IF;
      IF (a ? 'record_type') AND jsonb_typeof(a -> 'record_type') <> 'string' THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/record_type', 'code', 'invalid', 'message', 'record_type is a string.');
      END IF;
    ELSIF t = 'fill' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'field', 'value']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'fill takes type, field and value.'); END IF;
      IF coalesce(a ->> 'field', '') !~ '^[a-z][a-z0-9_]{1,60}$' OR NOT (a ? 'value') THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/field', 'code', 'invalid', 'message', 'fill field is a field code and value is required.');
      END IF;
    ELSIF t = 'comment' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type', 'text']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'comment takes type and text.'); END IF;
      IF length(btrim(coalesce(a ->> 'text', ''))) NOT BETWEEN 1 AND 1000 THEN
        errs := errs || jsonb_build_object('path', '/actions/' || i || '/text', 'code', 'invalid', 'message', '1 to 1000 chars.');
      END IF;
    ELSIF t = 'webhook' THEN
      keys := ARRAY(SELECT jsonb_object_keys(a));
      IF NOT (keys <@ ARRAY['type']) THEN errs := errs || jsonb_build_object('path', '/actions/' || i, 'code', 'unknown_key', 'message', 'webhook takes only type.'); END IF;
    ELSE
      errs := errs || jsonb_build_object('path', '/actions/' || i || '/type', 'code', 'invalid', 'message', 'An action is notify, escalate, email, webhook, assign, transition, create, fill, comment, link_proposal or pm_draft.');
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
        'actions', r.actions, 'enabled', r.enabled, 'is_starter', r.is_starter, 'armed_at', r.armed_at, 'version', r.version, 'created_at', r.created_at, 'updated_at', r.updated_at) ORDER BY r.is_starter DESC, r.code)
      FROM public.automation_flows r), '[]'::jsonb),
    'alert_rules', (SELECT coalesce(jsonb_agg(s.v), '[]'::jsonb) FROM (SELECT value AS v FROM jsonb_array_elements(public.alert_rules_json()) WHERE value ->> 'kind' IN ('weekly_status_missing', 'record_idle')) s),
    'link_triggers', public.link_triggers_json(),
    'orchestration', public.automation_orchestration_settings_json());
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
  IF (trig ->> 'kind') IN ('weekly_status_missing', 'pmo_event', 'engine_event', 'scheduled', 'settings_changed') AND (p_rule ? 'conditions') AND jsonb_typeof(p_rule -> 'conditions') = 'object' THEN
    errs := errs || jsonb_build_object('path', '/conditions', 'code', 'invalid', 'message', 'This trigger has no record to filter.');
  END IF;
  IF (trig ->> 'kind') IN ('state_changed', 'record_idle', 'record_event', 'version_created') AND NOT (trig ? 'register_key')
     AND (p_rule ? 'conditions') AND jsonb_typeof(p_rule -> 'conditions') = 'object' THEN
    errs := errs || jsonb_build_object('path', '/conditions', 'code', 'invalid', 'message', 'A cross-register rule (no register_key) takes no conditions: the filter grammar is per register.');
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


-- The pending targets of one rule, before conditions: at most 500, in record order. p_preview
-- (simulation) evaluates a switched-off rule as if armed now and writes nothing; the daily job
-- and automation_flows_pending() keep the enabled-only behaviour. state_changed/version_created
-- only look at versions changed/created at or after armed_at (no flood of old records).
DROP FUNCTION IF EXISTS automation_flow_pending(uuid, date);
CREATE OR REPLACE FUNCTION automation_flow_pending(p_rule uuid, p_day date DEFAULT NULL, p_preview boolean DEFAULT false) RETURNS TABLE (period_key text, target text, target_kind text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.automation_flows; d date := coalesce(p_day, public.cal_today()); wk date := d - extract(dow FROM d)::int;
  t text; b int; a int; key text; fld text; st text; days int; armed timestamptz;
BEGIN
  -- 4297: the daily automation job (signed job context) or an admin of settings (the rule preview); no other caller reads the pending targets.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows' THEN PERFORM public.calc_require_admin('admin.settings', false); END IF;
  SELECT * INTO r FROM public.automation_flows x WHERE x.id = p_rule AND (x.enabled OR coalesce(p_preview, false));
  IF NOT FOUND THEN RETURN; END IF;
  key := r.trigger ->> 'register_key';
  armed := coalesce(r.armed_at, CASE WHEN coalesce(p_preview, false) AND NOT r.enabled THEN now() ELSE 'infinity'::timestamptz END);
  IF r.trigger ->> 'kind' = 'state_changed' THEN
    FOR t IN SELECT e FROM jsonb_array_elements_text(r.trigger -> 'to') e LOOP
      RETURN QUERY
        SELECT ('state:' || t || ':' || rec.return_count)::text, rec.id::text, 'record'::text
        FROM public.automation_flow_live_record(key) rec
        WHERE rec.updated_at >= armed
          AND ((t = 'submitted' AND rec.submitted_at IS NOT NULL AND rec.state IN ('in_review', 'in_approval', 'approved'))
           OR (t = 'in_review' AND rec.state = 'in_review')
           OR (t = 'approved' AND rec.state = 'approved')
           OR (t = 'returned' AND rec.state = 'entry' AND rec.return_count > 0))
        ORDER BY rec.id LIMIT 500;
    END LOOP;
  ELSIF r.trigger ->> 'kind' = 'version_created' THEN
    RETURN QUERY
      SELECT 'version_created'::text, rec.id::text, 'record'::text
      FROM public.automation_flow_live_record(key) rec
      WHERE rec.state <> 'voided' AND rec.created_at >= armed
      ORDER BY rec.id LIMIT 500;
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
  ELSIF r.trigger ->> 'kind' = 'weekly_status_missing' THEN
    RETURN QUERY
      SELECT ('week:' || wk::text)::text, rg.id::text, 'region'::text
      FROM public.regions rg
      WHERE NOT EXISTS (SELECT 1 FROM public.status_updates s WHERE s.scope = 'region' AND s.region_id = rg.id AND s.week_start = wk)
      ORDER BY rg.id LIMIT 500;
  ELSIF r.trigger ->> 'kind' = 'scheduled' THEN
    RETURN QUERY
      SELECT ('sched:' || floor(extract(epoch FROM now()) / ((r.trigger ->> 'every_hours')::int * 3600))::bigint::text)::text,
             'schedule'::text, 'schedule'::text;
  END IF;
  -- pmo_event, engine_event and record_event have no pending rows: automation_emit_event fires them at intake.
END $$;

-- The recipients of one audience: system_admin, module, group, role, ball_holder, entry_holders
-- (99977: reg_entry_holders of the record's register and region), or explicit (the event
-- subject's recipient_ids). One resolver for notify, escalate and email. p_register is the
-- record's register; the subject's register_key is the fallback for event subjects.
DROP FUNCTION IF EXISTS automation_flow_recipients(jsonb, integer, uuid, jsonb);
CREATE OR REPLACE FUNCTION automation_flow_recipients(p_audience jsonb, p_region integer, p_ball uuid, p_subject jsonb DEFAULT NULL, p_register text DEFAULT NULL)
RETURNS TABLE (user_id uuid, locale text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT x.user_id, CASE WHEN x.locale = 'ar' THEN 'ar' ELSE 'en' END
  FROM (
    SELECT gm.user_id, ux.locale FROM public.group_members gm
      JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
      JOIN public.users ux ON ux.id = gm.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
    WHERE p_audience ->> 'type' = 'system_admin'
    UNION
    SELECT a.user_id, ux.locale FROM public.user_role_assignments a
      JOIN public.users ux ON ux.id = a.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
    WHERE p_audience ->> 'type' = 'module'
      AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
      AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m WHERE m.assignment_id = a.id AND m.module_key = p_audience ->> 'module'))
      AND (p_region IS NULL OR a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions y WHERE y.assignment_id = a.id AND y.region_id = p_region))
    UNION
    SELECT gm.user_id, ux.locale FROM public.group_members gm
      JOIN public.groups g ON g.id = gm.group_id AND g.id::text = p_audience ->> 'group_id' AND g.is_active
      JOIN public.users ux ON ux.id = gm.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
    WHERE p_audience ->> 'type' = 'group' AND (p_region IS NULL OR public.wf_user_in_scope(gm.user_id, p_region))
    UNION
    SELECT a.user_id, ux.locale FROM public.user_role_assignments a
      JOIN public.roles ro ON ro.id = a.role_id AND ro.code = p_audience ->> 'role' AND ro.is_active
      JOIN public.users ux ON ux.id = a.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
    WHERE p_audience ->> 'type' = 'role'
      AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
      AND (p_region IS NULL OR a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions y WHERE y.assignment_id = a.id AND y.region_id = p_region))
    UNION
    SELECT ux.id, ux.locale FROM public.users ux
    WHERE p_audience ->> 'type' = 'ball_holder' AND p_ball IS NOT NULL AND ux.id = p_ball AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
    UNION
    SELECT e.user_id, ux.locale FROM public.reg_entry_holders(coalesce(p_register, p_subject ->> 'register_key'), p_region) e
      JOIN public.users ux ON ux.id = e.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
    WHERE p_audience ->> 'type' = 'entry_holders' AND coalesce(p_register, p_subject ->> 'register_key') IS NOT NULL
    UNION
    SELECT ux.id, ux.locale FROM public.users ux
    WHERE p_audience ->> 'type' = 'explicit' AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
      AND ux.id::text IN (SELECT e #>> '{}' FROM jsonb_array_elements(coalesce(p_subject -> 'recipient_ids', '[]'::jsonb)) e)
  ) x
$$;

-- One notification per recipient of a notify/escalate action (99977: p_register for entry_holders).
DROP FUNCTION IF EXISTS automation_flow_notify(uuid, text, text, integer, jsonb, jsonb, text, text, jsonb, uuid, jsonb);
CREATE OR REPLACE FUNCTION automation_flow_notify(p_rule_id uuid, p_period text, p_target text, p_region integer, p_title jsonb, p_body jsonb, p_link text, p_module text, p_audience jsonb, p_ball uuid, p_subject jsonb DEFAULT NULL, p_register text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n integer := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows'
     AND coalesce(current_setting('app.automation_emit', true), '') <> '1'
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION '%: the automation job, the event intake or a System Admin required', 'automation_flow_notify' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(sum(public.notify_emit(u.ids, 'alert_rule',
         coalesce(nullif(p_title ->> u.locale, ''), p_title ->> 'en'),
         coalesce(nullif(p_body ->> u.locale, ''), p_body ->> 'en'),
         p_link, NULL, p_region, p_module, 'none', NULL)), 0)::integer INTO n
  FROM (SELECT array_agg(r.user_id) AS ids, r.locale
        FROM public.automation_flow_recipients(p_audience, p_region, p_ball, p_subject, p_register) r GROUP BY r.locale) u;
  RETURN n;
END $$;

-- The Automations tab of a record (99977): what fired for it (any version of its entity) and the
-- enabled rules watching its register. The caller must read the record (module view, region and
-- project scope, as the register record door decides); otherwise NULL, never a hint it exists.
CREATE OR REPLACE FUNCTION record_automations_json(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec public.register_records; mod text; regs integer[]; projs text[]; proj uuid;
BEGIN
  SELECT * INTO rec FROM public.register_records x WHERE x.id = p_record;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT d.module_key INTO mod FROM public.register_definitions d WHERE d.register_key = rec.register_key;
  IF mod IS NULL OR public.app_actor() IS NULL
     OR NOT coalesce(public.app_has_permission(public.app_actor(), mod, 'view'::"PermissionAction"), false) THEN
    RETURN NULL;
  END IF;
  regs := public.wf_actor_regions(mod, 'view'::"PermissionAction");
  IF regs IS NOT NULL AND NOT rec.is_global AND NOT (rec.region_id = ANY (regs)) THEN RETURN NULL; END IF;
  projs := (SELECT public.app_actor_project_filter(mod, 'view'::"PermissionAction")::text[]);
  IF projs IS NOT NULL AND rec.site_id IS NOT NULL THEN
    SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = rec.site_id;
    IF proj IS NOT NULL AND NOT (proj::text = ANY (projs)) THEN RETURN NULL; END IF;
  END IF;
  RETURN jsonb_build_object(
    'record_id', rec.id, 'register_key', rec.register_key,
    'fired', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'code', r.code, 'name_en', r.name_en, 'name_ar', r.name_ar, 'trigger', r.trigger,
        'period_key', f.period_key, 'target', f.target, 'fired_at', f.fired_at) ORDER BY f.fired_at DESC)
      FROM (SELECT * FROM public.automation_flow_fires ff
             WHERE ff.target = rec.entity_id::text
                OR ff.target IN (SELECT v.id::text FROM public.register_records v WHERE v.entity_id = rec.entity_id)
             ORDER BY ff.fired_at DESC LIMIT 50) f
      JOIN public.automation_flows r ON r.id = f.rule_id), '[]'::jsonb),
    'watching', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'code', r.code, 'name_en', r.name_en, 'name_ar', r.name_ar, 'trigger', r.trigger,
        'enabled', r.enabled, 'is_starter', r.is_starter, 'armed_at', r.armed_at) ORDER BY r.is_starter DESC, r.code)
      FROM public.automation_flows r
      WHERE r.enabled
        AND r.trigger ->> 'kind' IN ('state_changed', 'version_created', 'date_reached', 'record_idle', 'record_event')
        AND (NOT (r.trigger ? 'register_key') OR r.trigger ->> 'register_key' = rec.register_key)), '[]'::jsonb));
END $$;

-- In-place: cross-register record_event rules match every register at the one intake door, and
-- automation_flow_fire passes the record's register to the audience resolver (entry_holders).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.automation_emit_dispatch(text,text,jsonb,text)'::regprocedure);
  IF position('NOT (x.trigger ? ''register_key'')' IN def) = 0 THEN
    IF position('x.trigger ->> ''register_key'' = subj ->> ''register_key''' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_emit_dispatch: the record_event register anchor was not found';
    END IF;
    def := replace(def, 'x.trigger ->> ''register_key'' = subj ->> ''register_key''',
      '(NOT (x.trigger ? ''register_key'') OR x.trigger ->> ''register_key'' = subj ->> ''register_key'')');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.automation_flow_fire(uuid,text,text,jsonb)'::regprocedure);
  IF position('rec.ball_in_court_user_id, subj, rec.register_key' IN def) = 0 THEN
    IF position('public.automation_flow_recipients(a -> ''audience'', region, rec.ball_in_court_user_id, subj)' IN def) = 0
       OR position('a -> ''audience'', rec.ball_in_court_user_id, subj)' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_flow_fire: the audience resolver anchors were not found';
    END IF;
    def := replace(def, 'public.automation_flow_recipients(a -> ''audience'', region, rec.ball_in_court_user_id, subj)',
      'public.automation_flow_recipients(a -> ''audience'', region, rec.ball_in_court_user_id, subj, rec.register_key)');
    def := replace(def, 'a -> ''audience'', rec.ball_in_court_user_id, subj)',
      'a -> ''audience'', rec.ball_in_court_user_id, subj, rec.register_key)');
    EXECUTE def;
  END IF;
END $$;

-- Starter rules, all OFF (99977): the owner reviews and switches them on. Cross-register, EN/AR.
INSERT INTO public.automation_flows (code, name_en, name_ar, trigger, conditions, actions, enabled, is_starter, created_by, updated_by) VALUES
  ('starter-late-approval', 'Late approval reminder to the ball holder', 'تذكير باعتماد متأخر لمن عليه الدور',
   '{"kind":"record_idle","state":"in_approval","days":3}'::jsonb, NULL,
   '[{"type":"notify","audience":{"type":"ball_holder"},"title_en":"Waiting for your approval: {{record}}","title_ar":"بانتظار اعتمادك: {{record}}","body_en":"{{record}} ({{register}}) has waited in approval for at least {{days}} days.","body_ar":"{{record}} ({{register}}) ينتظر الاعتماد منذ {{days}} أيام على الأقل."}]'::jsonb,
   false, true, NULL, NULL),
  ('starter-idle-entry', 'Idle draft reminder to the people who enter', 'تذكير بمسودة بلا حركة لمن يدخل البيانات',
   '{"kind":"record_idle","state":"entry","days":14}'::jsonb, NULL,
   '[{"type":"notify","audience":{"type":"entry_holders"},"title_en":"Draft idle for {{days}} days: {{record}}","title_ar":"مسودة بلا حركة منذ {{days}} يوما: {{record}}","body_en":"{{record}} ({{register}}) has been a draft for at least {{days}} days. Submit it or void it.","body_ar":"{{record}} ({{register}}) مسودة منذ {{days}} يوما على الأقل. قدّمها أو ألغها."}]'::jsonb,
   false, true, NULL, NULL),
  ('starter-returned', 'Tell the people who enter when a record is returned', 'إبلاغ من يدخل البيانات عند إعادة سجل',
   '{"kind":"state_changed","to":["returned"]}'::jsonb, NULL,
   '[{"type":"notify","audience":{"type":"ball_holder"},"title_en":"Returned to you: {{record}}","title_ar":"أُعيد إليك: {{record}}","body_en":"{{record}} ({{register}}) is back in {{state}}.","body_ar":"{{record}} ({{register}}) عاد إلى حالة {{state}}."}]'::jsonb,
   false, true, NULL, NULL),
  ('starter-weekly-status', 'Weekly status missing', 'التحديث الأسبوعي غير مسلّم',
   '{"kind":"weekly_status_missing"}'::jsonb, NULL,
   '[{"type":"notify","audience":{"type":"system_admin"},"title_en":"Weekly status missing: {{region}}","title_ar":"التحديث الأسبوعي غير مسلّم: {{region}}","body_en":"No weekly status update for {{region}} for the week of {{week}}.","body_ar":"لا يوجد تحديث أسبوعي للمنطقة {{region}} لأسبوع {{week}}."}]'::jsonb,
   false, true, NULL, NULL)
ON CONFLICT (code) DO NOTHING;

GRANT SELECT ON public.register_definitions, public.register_fields, public.register_records, public.regions, public.status_updates, public.groups, public.group_members, public.roles, public.user_role_assignments, public.user_role_assignment_regions, public.user_role_assignment_modules, public.users, public.sites TO pmis_definer;

DO $$
BEGIN
  ALTER FUNCTION automation_flow_armed_trg() OWNER TO pmis_definer;
  ALTER FUNCTION automation_flow_live_record(text) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flow_trigger_errs(jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flow_action_errs(jsonb, jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flows_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_automation_flow_save(jsonb, text, uuid, integer) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flow_pending(uuid, date, boolean) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flow_recipients(jsonb, integer, uuid, jsonb, text) OWNER TO pmis_definer;
  ALTER FUNCTION automation_flow_notify(uuid, text, text, integer, jsonb, jsonb, text, text, jsonb, uuid, jsonb, text) OWNER TO pmis_definer;
  ALTER FUNCTION record_automations_json(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION automation_flow_armed_trg(), automation_flow_live_record(text), automation_flow_trigger_errs(jsonb),
    automation_flow_action_errs(jsonb, jsonb), automation_flows_json(), admin_automation_flow_save(jsonb, text, uuid, integer),
    automation_flow_pending(uuid, date, boolean), automation_flow_recipients(jsonb, integer, uuid, jsonb, text),
    automation_flow_notify(uuid, text, text, integer, jsonb, jsonb, text, text, jsonb, uuid, jsonb, text),
    record_automations_json(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION automation_flow_live_record(text), automation_flow_trigger_errs(jsonb),
    automation_flow_action_errs(jsonb, jsonb), automation_flows_json(), admin_automation_flow_save(jsonb, text, uuid, integer),
    automation_flow_pending(uuid, date, boolean), automation_flow_recipients(jsonb, integer, uuid, jsonb, text),
    automation_flow_notify(uuid, text, text, integer, jsonb, jsonb, text, text, jsonb, uuid, jsonb, text),
    record_automations_json(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION automation_flows_json(), admin_automation_flow_save(jsonb, text, uuid, integer),
      automation_flow_pending(uuid, date, boolean), record_automations_json(uuid) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION automation_flows_json(), admin_automation_flow_save(jsonb, text, uuid, integer),
      automation_flow_pending(uuid, date, boolean), record_automations_json(uuid) TO sham_app;
  END IF;
  -- record_automations_json (owner pmis_definer) re-checks the project scope through
  -- app_actor_project_filter (owner pmis_identity_owner, EXECUTE granted to the app role only in 12312):
  -- the definer owner needs EXECUTE too, or the tab door answers permission denied.
  IF to_regprocedure('public.app_actor_project_filter(text,"PermissionAction")') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.app_actor_project_filter(text, "PermissionAction") TO pmis_definer;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      GRANT EXECUTE ON FUNCTION public.app_actor_project_filter(text, "PermissionAction") TO sham_definer;
    END IF;
  END IF;
END $$;
