-- 9491_automation_rules (contract 0.15.9491): the no-code automation builder, stages 1 to 3 of docs/specs/i1-automation-builder.md (I-1, G-C10).
-- Mirror: db/sql/9491_automation_rules.sql (kept identical).
--
-- One rule = trigger + conditions + action, a Settings row: switchable, versioned (If-Match), audited with a reason, EN/AR labels, System Admin only.
-- The strongest action is a notification. Nothing is written into a record. The older engines stay as they are and appear in the same Settings list
-- through their own readers (alert_rules_json, link_triggers_json): link triggers still only PROPOSE, PM schedules still create drafts when a person presses the button.
--
-- TRIGGERS (closed): state_reached {state}, version_created {}, date_reached {field, days (-365..365, negative = before)}, record_idle {state, days 1..3650},
--   weekly_status_missing {}. The first two only look at versions changed after the rule was switched on (armed_at), so switching a rule on never floods.
-- CONDITIONS: {register_key?, record_type?, region_id?, fields?: [{code, op: eq|in, value}]} on the latest version of each record, evaluated server side.
-- ACTION (closed): notify, audience system_admin | module {module} | entry_holders | ball_holder | group {group_id}. In app only; mail stays opt-in through
--   mail.notification_kinds (kind alert_rule, the kind of the alert rules).
-- FIRE LOG: automation_fires (rule, period, target) is the dedupe record: a rule fires once per record and period key.
-- Seeded starter rules (is_starter) ship OFF (G-C10): the owner reviews and switches them on.

CREATE TABLE public.automation_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
  label_en text NOT NULL, label_ar text NOT NULL,
  trigger_kind text NOT NULL CHECK (trigger_kind IN ('state_reached', 'version_created', 'date_reached', 'record_idle', 'weekly_status_missing')),
  trigger_params jsonb NOT NULL DEFAULT '{}'::jsonb,
  conditions jsonb NOT NULL DEFAULT '{}'::jsonb,
  action_kind text NOT NULL DEFAULT 'notify' CHECK (action_kind IN ('notify')),
  audience jsonb NOT NULL,
  title_en text NOT NULL, title_ar text NOT NULL,
  body_en text NOT NULL, body_ar text NOT NULL,
  link text,
  enabled boolean NOT NULL DEFAULT false,
  is_starter boolean NOT NULL DEFAULT false,
  armed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid REFERENCES public.users(id)
);

CREATE TABLE public.automation_fires (
  rule_id uuid NOT NULL REFERENCES public.automation_rules(id) ON DELETE CASCADE,
  period_key text NOT NULL,
  target text NOT NULL,
  notified integer NOT NULL DEFAULT 0,
  fired_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (rule_id, period_key, target)
);
CREATE INDEX automation_fires_target ON public.automation_fires (target);

-- The field errors of a rule (an empty array when valid). Closed trigger params, closed conditions, closed audience, templates.
CREATE OR REPLACE FUNCTION automation_rule_errs(p_rule jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  errs jsonb := '[]'::jsonb; k text := p_rule ->> 'trigger_kind'; tp jsonb := coalesce(p_rule -> 'trigger_params', '{}'::jsonb);
  c jsonb := coalesce(p_rule -> 'conditions', '{}'::jsonb); a jsonb := p_rule -> 'audience'; f jsonb; i integer := 0; rk text;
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
  IF k IN ('state_reached', 'version_created', 'date_reached', 'record_idle') THEN NULL;
  ELSIF a ->> 'type' IN ('entry_holders', 'ball_holder') THEN
    errs := errs || jsonb_build_object('path', '/audience', 'code', 'invalid', 'message', 'This audience needs a record trigger.');
  END IF;
  IF a IS NULL OR jsonb_typeof(a) <> 'object' OR coalesce(a ->> 'type', '') NOT IN ('system_admin', 'module', 'entry_holders', 'ball_holder', 'group')
     OR (a ->> 'type' = 'module' AND coalesce(a ->> 'module', '') !~ '^[a-z0-9_]{1,60}$')
     OR (a ->> 'type' = 'group' AND (coalesce(a ->> 'group_id', '') !~ '^[0-9a-f-]{36}$' OR NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.id = (a ->> 'group_id')::uuid))) THEN
    errs := errs || jsonb_build_object('path', '/audience', 'code', 'invalid', 'message', 'system_admin, module {module}, entry_holders, ball_holder or group {group_id}.');
  END IF;
  IF length(btrim(coalesce(p_rule ->> 'title_en', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/title_en', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
  IF length(btrim(coalesce(p_rule ->> 'title_ar', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || jsonb_build_object('path', '/title_ar', 'code', 'invalid', 'message', '1 to 200 chars.'); END IF;
  IF length(btrim(coalesce(p_rule ->> 'body_en', ''))) NOT BETWEEN 1 AND 2000 THEN errs := errs || jsonb_build_object('path', '/body_en', 'code', 'invalid', 'message', '1 to 2000 chars.'); END IF;
  IF length(btrim(coalesce(p_rule ->> 'body_ar', ''))) NOT BETWEEN 1 AND 2000 THEN errs := errs || jsonb_build_object('path', '/body_ar', 'code', 'invalid', 'message', '1 to 2000 chars.'); END IF;
  IF (p_rule ? 'link') AND p_rule ->> 'link' IS NOT NULL AND coalesce(p_rule ->> 'link', '') !~ '^/[a-zA-Z0-9/?=&_-]{1,200}$' THEN
    errs := errs || jsonb_build_object('path', '/link', 'code', 'invalid', 'message', 'An in-app path.'); END IF;
  RETURN errs;
END $$;

-- The rules for the Settings list (admin.settings, as the other system settings).
CREATE OR REPLACE FUNCTION automation_rules_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'code', r.code, 'label_en', r.label_en, 'label_ar', r.label_ar, 'trigger_kind', r.trigger_kind, 'trigger_params', r.trigger_params,
      'conditions', r.conditions, 'action_kind', r.action_kind, 'audience', r.audience,
      'title_en', r.title_en, 'title_ar', r.title_ar, 'body_en', r.body_en, 'body_ar', r.body_ar, 'link', r.link,
      'enabled', r.enabled, 'is_starter', r.is_starter, 'version', r.version, 'created_at', r.created_at, 'updated_at', r.updated_at,
      'last_fired_at', (SELECT max(f.fired_at) FROM public.automation_fires f WHERE f.rule_id = r.id)) ORDER BY r.is_starter DESC, r.code)
    FROM public.automation_rules r), '[]'::jsonb);
END $$;

-- Create (p_id null) or update (If-Match p_version). admin.settings edit for all regions, a reason, one audit row. Switching a rule on sets armed_at.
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
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.automation_rules (code, label_en, label_ar, trigger_kind, trigger_params, conditions, action_kind, audience,
                                         title_en, title_ar, body_en, body_ar, link, enabled, armed_at, created_by, updated_by)
    VALUES (p_rule ->> 'code', btrim(p_rule ->> 'label_en'), btrim(p_rule ->> 'label_ar'), p_rule ->> 'trigger_kind',
            coalesce(p_rule -> 'trigger_params', '{}'::jsonb), coalesce(p_rule -> 'conditions', '{}'::jsonb), 'notify', p_rule -> 'audience',
            btrim(p_rule ->> 'title_en'), btrim(p_rule ->> 'title_ar'), btrim(p_rule ->> 'body_en'), btrim(p_rule ->> 'body_ar'),
            p_rule ->> 'link', en, CASE WHEN en THEN now() END, public.app_actor(), public.app_actor())
    RETURNING automation_rules.id INTO rid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.automation_rules x WHERE x.id = rid;
    PERFORM public.log_audit_write('automation_rule_create', 'automation_rule', rid::text, NULL, after, btrim(p_reason));
  ELSE
    rid := p_id;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO before FROM public.automation_rules x WHERE x.id = rid;
    UPDATE public.automation_rules x SET
      label_en = btrim(p_rule ->> 'label_en'), label_ar = btrim(p_rule ->> 'label_ar'), trigger_kind = p_rule ->> 'trigger_kind',
      trigger_params = coalesce(p_rule -> 'trigger_params', '{}'::jsonb), conditions = coalesce(p_rule -> 'conditions', '{}'::jsonb), audience = p_rule -> 'audience',
      title_en = btrim(p_rule ->> 'title_en'), title_ar = btrim(p_rule ->> 'title_ar'), body_en = btrim(p_rule ->> 'body_en'), body_ar = btrim(p_rule ->> 'body_ar'),
      link = p_rule ->> 'link', enabled = en,
      armed_at = CASE WHEN en AND NOT x.enabled THEN now() WHEN en THEN x.armed_at ELSE NULL END,
      version = x.version + 1, updated_at = now(), updated_by = public.app_actor()
    WHERE x.id = rid;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.automation_rules x WHERE x.id = rid;
    PERFORM public.log_audit_write('automation_rule_update', 'automation_rule', rid::text, before, after, btrim(p_reason));
  END IF;
  RETURN (SELECT jsonb_build_object('id', x.id, 'version', x.version) FROM public.automation_rules x WHERE x.id = rid);
END $$;

-- The targets of a rule on a day: one row per record (or region) the rule would act on now, already-fired ones excluded. Read only.
-- target = the record id (or the region id), period = the dedupe key of the fire. At most p_limit rows.
CREATE OR REPLACE FUNCTION automation_targets(p_rule_id uuid, p_day date DEFAULT NULL, p_limit integer DEFAULT 500)
RETURNS TABLE (target text, period_key text, region_id integer, record_id uuid, register_key text, label text, state text, due text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.automation_rules; d date := coalesce(p_day, public.cal_today()); wk date := coalesce(p_day, public.cal_today()) - extract(dow FROM coalesce(p_day, public.cal_today()))::int;
  tp jsonb; c jsonb; rk text; rt text; rg integer; fl jsonb;
BEGIN
  SELECT * INTO r FROM public.automation_rules x WHERE x.id = p_rule_id;
  IF NOT FOUND THEN RETURN; END IF;
  tp := r.trigger_params; c := r.conditions; rk := nullif(c ->> 'register_key', ''); rt := nullif(c ->> 'record_type', '');
  rg := nullif(c ->> 'region_id', '')::int; fl := coalesce(c -> 'fields', '[]'::jsonb);
  IF r.trigger_kind = 'weekly_status_missing' THEN
    RETURN QUERY SELECT g.id::text, 'week:' || wk::text, g.id, NULL::uuid, NULL::text, g.name_en, NULL::text, wk::text
      FROM public.regions g
      WHERE (rg IS NULL OR g.id = rg)
        AND NOT EXISTS (SELECT 1 FROM public.status_updates s WHERE s.scope = 'region' AND s.region_id = g.id AND s.week_start = wk)
        AND NOT EXISTS (SELECT 1 FROM public.automation_fires f WHERE f.rule_id = r.id AND f.period_key = 'week:' || wk::text AND f.target = g.id::text)
      ORDER BY g.id LIMIT p_limit;
    RETURN;
  END IF;
  RETURN QUERY
  SELECT rec.id::text,
         CASE r.trigger_kind WHEN 'record_idle' THEN 'day:' || d::text WHEN 'date_reached' THEN 'date:' || (rec.data ->> (tp ->> 'field')) ELSE 'once' END,
         rec.region_id, rec.id, rec.register_key,
         coalesce(rec.data ->> 'code', rec.data ->> 'name', rec.entity_id::text), rec.state,
         CASE WHEN r.trigger_kind = 'date_reached' THEN rec.data ->> (tp ->> 'field') END
  FROM public.register_records rec
  WHERE rec.state <> 'voided'
    AND NOT EXISTS (SELECT 1 FROM public.register_records n WHERE n.supersedes_id = rec.id)   -- the latest version of the record
    AND (rk IS NULL OR rec.register_key = rk) AND (rt IS NULL OR rec.record_type = rt) AND (rg IS NULL OR rec.region_id = rg)
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(fl) f WHERE NOT (
          CASE f.value ->> 'op' WHEN 'eq' THEN rec.data ->> (f.value ->> 'code') = f.value ->> 'value'
               ELSE (rec.data ->> (f.value ->> 'code')) IN (SELECT jsonb_array_elements_text(f.value -> 'value')) END))
    AND CASE r.trigger_kind
          WHEN 'state_reached' THEN rec.state = tp ->> 'state' AND rec.updated_at >= coalesce(r.armed_at, 'infinity'::timestamptz)
          WHEN 'version_created' THEN rec.created_at >= coalesce(r.armed_at, 'infinity'::timestamptz)
          WHEN 'record_idle' THEN rec.state = tp ->> 'state' AND rec.updated_at <= now() - make_interval(days => (tp ->> 'days')::int)
          WHEN 'date_reached' THEN (rec.data ->> (tp ->> 'field')) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
               AND ((rec.data ->> (tp ->> 'field'))::date + (tp ->> 'days')::int) BETWEEN d - 3 AND d
          ELSE false END
    AND NOT EXISTS (SELECT 1 FROM public.automation_fires f WHERE f.rule_id = r.id AND f.target = rec.id::text
          AND f.period_key = CASE r.trigger_kind WHEN 'record_idle' THEN 'day:' || d::text WHEN 'date_reached' THEN 'date:' || (rec.data ->> (tp ->> 'field')) ELSE 'once' END)
  ORDER BY rec.id LIMIT p_limit;
END $$;

-- The preview of a rule (dry run): what it would do now, nothing is written. admin.settings view.
CREATE OR REPLACE FUNCTION automation_rule_preview(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n integer; t jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF NOT EXISTS (SELECT 1 FROM public.automation_rules x WHERE x.id = p_id) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT count(*) INTO n FROM public.automation_targets(p_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object('target', x.target, 'label', x.label, 'state', x.state, 'register_key', x.register_key, 'record_id', x.record_id, 'region_id', x.region_id)), '[]'::jsonb)
    INTO t FROM (SELECT * FROM public.automation_targets(p_id, NULL, 20)) x;
  RETURN jsonb_build_object('would_fire', n, 'targets', t, 'armed', (SELECT enabled FROM public.automation_rules WHERE id = p_id));
END $$;

-- The fire log of a rule (the latest 50). admin.settings view.
CREATE OR REPLACE FUNCTION automation_rule_log(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  IF NOT EXISTS (SELECT 1 FROM public.automation_rules x WHERE x.id = p_id) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('fires', coalesce((SELECT jsonb_agg(jsonb_build_object('period_key', f.period_key, 'target', f.target, 'notified', f.notified, 'fired_at', f.fired_at) ORDER BY f.fired_at DESC)
    FROM (SELECT * FROM public.automation_fires WHERE rule_id = p_id ORDER BY fired_at DESC LIMIT 50) f), '[]'::jsonb));
END $$;

-- The daily run (jobs.service). Safe to repeat: a fire is written once per rule, period and target. Returns the notifications written. No actor.
CREATE OR REPLACE FUNCTION automation_rules_run(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.automation_rules; t record; n integer := 0; w integer; ra record; mod text; ti jsonb; bo jsonb; rf integer; rn integer;
BEGIN
  -- grant-gate: job runner only. The caller must carry the signed job context (via = job, job_name = automation_rules, set by JobRunsService) or be a superuser session.
  IF public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_rules' THEN
    IF coalesce(current_setting('is_superuser', true), 'off') <> 'on' THEN RAISE EXCEPTION 'automation_rules_run: job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  END IF;
  FOR r IN SELECT * FROM public.automation_rules x WHERE x.enabled AND x.action_kind = 'notify' ORDER BY x.code LOOP
    rf := 0; rn := 0;
    FOR t IN SELECT * FROM public.automation_targets(r.id, p_day, 500) LOOP
      INSERT INTO public.automation_fires (rule_id, period_key, target) VALUES (r.id, t.period_key, t.target) ON CONFLICT DO NOTHING;
      IF NOT FOUND THEN CONTINUE; END IF;
      SELECT d.module_key, d.name_en INTO ra FROM public.register_definitions d WHERE d.register_key = t.register_key;
      mod := coalesce(ra.module_key, 'sites');
      ti := jsonb_build_object('en', public.automation_render(r.title_en, r, to_jsonb(t), ra.name_en), 'ar', public.automation_render(r.title_ar, r, to_jsonb(t), ra.name_en));
      bo := jsonb_build_object('en', public.automation_render(r.body_en, r, to_jsonb(t), ra.name_en), 'ar', public.automation_render(r.body_ar, r, to_jsonb(t), ra.name_en));
      INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
      SELECT u.user_id, 'in_app', 'alert_rule',
             coalesce(nullif(ti ->> u.loc, ''), ti ->> 'en'), coalesce(nullif(bo ->> u.loc, ''), bo ->> 'en'),
             coalesce(r.link, CASE WHEN t.register_key IS NOT NULL THEN '/registers/' || t.register_key ELSE '/status-updates' END), mod
      FROM (
        SELECT x.user_id, CASE WHEN x.locale = 'ar' THEN 'ar' ELSE 'en' END AS loc FROM (
          SELECT gm.user_id, ux.locale FROM public.group_members gm
            JOIN public.groups g ON g.id = gm.group_id AND g.is_active AND ((r.audience ->> 'type' = 'system_admin' AND g.is_system_admins) OR (r.audience ->> 'type' = 'group' AND g.id = (r.audience ->> 'group_id')::uuid))
            JOIN public.users ux ON ux.id = gm.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
          WHERE r.audience ->> 'type' IN ('system_admin', 'group')
          UNION
          SELECT a.user_id, ux.locale FROM public.user_role_assignments a
            JOIN public.users ux ON ux.id = a.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
          WHERE r.audience ->> 'type' = 'module'
            AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
            AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m WHERE m.assignment_id = a.id AND m.module_key = r.audience ->> 'module'))
            AND (t.region_id IS NULL OR a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions y WHERE y.assignment_id = a.id AND y.region_id = t.region_id))
          UNION
          SELECT e.user_id, ux.locale FROM public.reg_entry_holders(t.register_key, t.region_id) e
            JOIN public.users ux ON ux.id = e.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
          WHERE r.audience ->> 'type' = 'entry_holders' AND t.register_key IS NOT NULL
          UNION
          SELECT rec.ball_in_court_user_id, ux.locale FROM public.register_records rec
            JOIN public.users ux ON ux.id = rec.ball_in_court_user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
          WHERE r.audience ->> 'type' = 'ball_holder' AND rec.id = t.record_id
        ) x
      ) u
      -- recipients of a group or ball-holder rule on a regional record must hold a role in that region and module (the same test as the module audience): no disclosure path past the region scope
      WHERE r.audience ->> 'type' NOT IN ('group', 'ball_holder') OR t.region_id IS NULL
         OR EXISTS (SELECT 1 FROM public.user_role_assignments a2
                     WHERE a2.user_id = u.user_id AND a2.valid_from <= now() AND (a2.valid_to IS NULL OR a2.valid_to > now())
                       AND (a2.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m2 WHERE m2.assignment_id = a2.id AND m2.module_key = mod))
                       AND (a2.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions y2 WHERE y2.assignment_id = a2.id AND y2.region_id = t.region_id)));
      GET DIAGNOSTICS w = ROW_COUNT;
      UPDATE public.automation_fires f SET notified = w WHERE f.rule_id = r.id AND f.period_key = t.period_key AND f.target = t.target;
      n := n + w; rf := rf + 1; rn := rn + w;
    END LOOP;
    IF rf > 0 THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
      VALUES ('automation_rule_run', 'automation_rule', r.id::text, jsonb_build_object('code', r.code, 'trigger_kind', r.trigger_kind, 'fires', rf, 'notifications', rn),
              'Automatic run of an automation rule: in-app notifications only, no record changed', 'job', 'automation_rules');
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- p_t is the target row as jsonb (a SQL function cannot take a record argument).
-- Placeholders of the templates: {{record}}, {{state}}, {{days}}, {{register}}, {{region}}, {{date}}, {{week}}. Unknown ones stay as written.
CREATE OR REPLACE FUNCTION automation_render(p_text text, p_rule public.automation_rules, p_t jsonb, p_register text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT replace(replace(replace(replace(replace(replace(replace(p_text,
    '{{record}}', coalesce(CASE WHEN (p_t ->> 'record_id') IS NOT NULL THEN (p_t ->> 'label') END, '')),
    '{{state}}', coalesce((p_t ->> 'state'), p_rule.trigger_params ->> 'state', '')),
    '{{days}}', coalesce(p_rule.trigger_params ->> 'days', '')),
    '{{register}}', coalesce(p_register, '')),
    '{{region}}', CASE WHEN (p_t ->> 'record_id') IS NULL THEN coalesce((p_t ->> 'label'), '') ELSE coalesce((p_t ->> 'region_id'), '') END),
    '{{date}}', coalesce((p_t ->> 'due'), '')),
    '{{week}}', CASE WHEN (p_t ->> 'record_id') IS NULL THEN coalesce((p_t ->> 'due'), '') ELSE '' END)
$$;

-- The Automations tab of a record: the rules that fired for it (the log) and the enabled rules that match its register now. Runs as the caller, so a record
-- the caller cannot read answers nothing (row security of register_records).
-- The Automations tab of a record: a definer door (the app has no table access) that applies the record read check itself; a record the caller cannot read answers NULL (404).
CREATE OR REPLACE FUNCTION record_automations_json(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec public.register_records;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  -- the record read check of the table policy (rls_select on register_records), done here because the reads below are the definer's
  SELECT * INTO rec FROM public.register_records x WHERE x.id = p_record AND public.app_region_read(x.is_global, x.region_id);
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'fired', coalesce((SELECT jsonb_agg(jsonb_build_object('code', r.code, 'label_en', r.label_en, 'label_ar', r.label_ar, 'trigger_kind', r.trigger_kind, 'period_key', f.period_key, 'notified', f.notified, 'fired_at', f.fired_at) ORDER BY f.fired_at DESC)
      FROM public.automation_fires f JOIN public.automation_rules r ON r.id = f.rule_id WHERE f.target IN (p_record::text, rec.entity_id::text)), '[]'::jsonb),
    'watching', coalesce((SELECT jsonb_agg(jsonb_build_object('code', r.code, 'label_en', r.label_en, 'label_ar', r.label_ar, 'trigger_kind', r.trigger_kind, 'trigger_params', r.trigger_params) ORDER BY r.code)
      FROM public.automation_rules r WHERE r.enabled AND r.trigger_kind <> 'weekly_status_missing'
        AND (nullif(r.conditions ->> 'register_key', '') IS NULL OR r.conditions ->> 'register_key' = rec.register_key)
        AND (nullif(r.conditions ->> 'record_type', '') IS NULL OR r.conditions ->> 'record_type' = rec.record_type)
        AND (nullif(r.conditions ->> 'region_id', '') IS NULL OR (r.conditions ->> 'region_id')::int = rec.region_id)), '[]'::jsonb));
END $$;

ALTER TABLE public.automation_rules OWNER TO pmis_definer;
ALTER TABLE public.automation_fires OWNER TO pmis_definer;
REVOKE ALL ON public.automation_rules FROM PUBLIC;
REVOKE ALL ON public.automation_fires FROM PUBLIC;
ALTER TABLE public.automation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.automation_rules FOR SELECT USING (current_user IN ('pmis_definer', 'pmis_reset_owner') OR app_is_seeding());
CREATE POLICY rls_seed_write ON public.automation_rules FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
ALTER TABLE public.automation_fires ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_fires FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.automation_fires FOR SELECT USING (current_user IN ('pmis_definer', 'pmis_reset_owner') OR app_is_seeding());
CREATE POLICY rls_seed_write ON public.automation_fires FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

GRANT SELECT ON public.users, public.group_members, public.groups, public.user_role_assignments, public.user_role_assignment_regions,
  public.user_role_assignment_modules, public.register_definitions, public.regions, public.status_updates, public.register_records TO pmis_definer;
GRANT INSERT ON public.notifications, public.audit_log TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON public.automation_rules TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON public.automation_fires TO pmis_definer;

-- Starter rules, all OFF (G-C10): the owner reviews and switches them on. EN and AR on every field. Seeded as the system (no actor).
INSERT INTO public.automation_rules (code, label_en, label_ar, trigger_kind, trigger_params, conditions, audience, title_en, title_ar, body_en, body_ar, enabled, is_starter) VALUES
  ('starter-late-approval', 'Late approval reminder to the ball holder', 'تذكير باعتماد متأخر لمن عليه الدور', 'record_idle', '{"state":"in_approval","days":3}', '{}',
   '{"type":"ball_holder"}', 'Waiting for your approval: {{record}}', 'بانتظار اعتمادك: {{record}}', '{{record}} ({{register}}) has waited in approval for at least {{days}} days.', '{{record}} ({{register}}) ينتظر الاعتماد منذ {{days}} أيام على الأقل.', false, true),
  ('starter-idle-entry', 'Idle draft reminder to the people who enter', 'تذكير بمسودة بلا حركة لمن يدخل البيانات', 'record_idle', '{"state":"entry","days":14}', '{}',
   '{"type":"entry_holders"}', 'Draft idle for {{days}} days: {{record}}', 'مسودة بلا حركة منذ {{days}} يوما: {{record}}', '{{record}} ({{register}}) has been a draft for at least {{days}} days. Submit it or void it.', '{{record}} ({{register}}) مسودة منذ {{days}} يوما على الأقل. قدّمها أو ألغها.', false, true),
  ('starter-returned', 'Tell the people who enter when a record is returned', 'إبلاغ من يدخل البيانات عند إعادة سجل', 'state_reached', '{"state":"entry"}', '{"fields":[]}',
   '{"type":"ball_holder"}', 'Returned to you: {{record}}', 'أُعيد إليك: {{record}}', '{{record}} ({{register}}) is back in {{state}}.', '{{record}} ({{register}}) عاد إلى حالة {{state}}.', false, true),
  ('starter-weekly-status', 'Weekly status missing', 'التحديث الأسبوعي غير مسلّم', 'weekly_status_missing', '{}', '{}',
   '{"type":"system_admin"}', 'Weekly status missing: {{region}}', 'التحديث الأسبوعي غير مسلّم: {{region}}', 'No weekly status update for {{region}} for the week of {{week}}.', 'لا يوجد تحديث أسبوعي للمنطقة {{region}} لأسبوع {{week}}.', false, true)
ON CONFLICT (code) DO NOTHING;

DO $$
DECLARE r text;
BEGIN
  ALTER FUNCTION automation_rule_errs(jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION automation_rules_json() OWNER TO pmis_definer;
  ALTER FUNCTION admin_automation_rule_save(jsonb, text, uuid, integer) OWNER TO pmis_definer;
  ALTER FUNCTION automation_targets(uuid, date, integer) OWNER TO pmis_definer;
  ALTER FUNCTION automation_rule_preview(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION automation_rule_log(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION automation_rules_run(date) OWNER TO pmis_definer;
  ALTER FUNCTION record_automations_json(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION automation_render(text, public.automation_rules, jsonb, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION automation_rule_errs(jsonb) FROM PUBLIC;
  REVOKE ALL ON FUNCTION automation_rules_json() FROM PUBLIC;
  REVOKE ALL ON FUNCTION admin_automation_rule_save(jsonb, text, uuid, integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION automation_targets(uuid, date, integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION automation_rule_preview(uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION automation_rule_log(uuid) FROM PUBLIC;
  REVOKE ALL ON FUNCTION automation_rules_run(date) FROM PUBLIC;
  REVOKE ALL ON FUNCTION automation_render(text, public.automation_rules, jsonb, text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION record_automations_json(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION automation_rule_errs(jsonb), automation_rules_json(), admin_automation_rule_save(jsonb, text, uuid, integer), automation_targets(uuid, date, integer),
    automation_rule_preview(uuid), automation_rule_log(uuid), automation_rules_run(date), automation_render(text, public.automation_rules, jsonb, text), record_automations_json(uuid) TO pmis_definer;
  FOREACH r IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION automation_rules_json(), admin_automation_rule_save(jsonb, text, uuid, integer), automation_rule_preview(uuid), automation_rule_log(uuid), automation_rules_run(date), record_automations_json(uuid) TO %I', r);
      EXECUTE format('REVOKE ALL ON public.automation_rules, public.automation_fires FROM %I', r);  -- the app reads only through the definer functions
    END IF;
  END LOOP;
END $$;

-- Data reset coverage (0152): automation_rules is configuration (KEEP), automation_fires is the firing journal (LOG), patched in place and idempotently (5067 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''automation_rules''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''automation_rules''');
  END IF;
  IF position('''automation_fires''' IN def) = 0 THEN
    IF position('''job_runs''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log list anchor was not found'; END IF;
    def := replace(def, '''job_runs''', '''job_runs'', ''automation_fires''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.automation_rules, public.automation_fires TO pmis_reset_owner;
