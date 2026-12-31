-- LINK-02: automation can create records in every register.
-- Generated drafts stored their origin in custom under the reserved keys
-- automation / link_rule / wh_auto, and registers with custom-field
-- validation refuse unknown keys, so automatic purchase requests,
-- permits, risks, NCRs and change requests were impossible in 15
-- registers. Provenance now lives in register_records.origin (jsonb);
-- the three writers (automation_create_draft + core dedupe,
-- link_rule_open_drafts, wh_auto_record_ensure) write and read dedupe
-- keys there, custom_validate strips the reserved keys unless the
-- entity really declares such a field, existing markers are backfilled
-- out of custom, and the dedupe keys are indexed. Dismantle refuses any
-- custom value; with origin separate its drafts carry custom = {}.
-- Mirror: db/sql/202612312200_link02_register_origin.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.register_records
  ADD COLUMN IF NOT EXISTS origin jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN public.register_records.origin IS
  'LINK-02 provenance of a generated record: {automation|link_rule|wh_auto: {...}}; never a custom field.';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'register_records_origin_object'
                    AND conrelid = 'public.register_records'::regclass) THEN
    ALTER TABLE public.register_records
      ADD CONSTRAINT register_records_origin_object
      CHECK (jsonb_typeof(origin) = 'object');
  END IF;
END $$;

-- Backfill: move reserved markers out of custom into origin (origin wins
-- on a key already present), then strip them from custom.
UPDATE public.register_records r
   SET origin = (CASE WHEN r.custom ? 'automation'
                      THEN jsonb_build_object('automation', r.custom -> 'automation')
                      ELSE '{}'::jsonb END)
             || (CASE WHEN r.custom ? 'link_rule'
                      THEN jsonb_build_object('link_rule', r.custom -> 'link_rule')
                      ELSE '{}'::jsonb END)
             || (CASE WHEN r.custom ? 'wh_auto'
                      THEN jsonb_build_object('wh_auto', r.custom -> 'wh_auto')
                      ELSE '{}'::jsonb END)
             || r.origin,
       custom = r.custom - 'automation' - 'link_rule' - 'wh_auto'
 WHERE r.custom ?| ARRAY['automation', 'link_rule', 'wh_auto'];

CREATE INDEX IF NOT EXISTS register_records_origin_automation_idx
  ON public.register_records (register_key, (origin -> 'automation' ->> 'flow_id'))
  WHERE origin ? 'automation';
CREATE INDEX IF NOT EXISTS register_records_origin_link_rule_idx
  ON public.register_records (register_key, (origin -> 'link_rule' ->> 'dedupe'))
  WHERE origin ? 'link_rule';
CREATE INDEX IF NOT EXISTS register_records_origin_wh_auto_idx
  ON public.register_records (register_key, (origin -> 'wh_auto' ->> 'dedupe'))
  WHERE origin ? 'wh_auto';

CREATE OR REPLACE FUNCTION custom_validate() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  e "FieldEntityType" := TG_ARGV[0]::"FieldEntityType";
  newc jsonb := coalesce(NEW.custom, '{}'::jsonb);
  oldc jsonb;
  tcode text;
  f field_definitions%ROWTYPE; k text; v jsonb; changed boolean; err text;
BEGIN
  -- LINK-02: automation/link_rule/wh_auto are reserved origin markers,
  -- never custom fields. Unless the entity really declares a field with
  -- that code, strip them so a generated draft can land in every
  -- register; provenance lives in register_records.origin.
  FOR k IN SELECT jsonb_object_keys(newc) LOOP
    IF k IN ('automation', 'link_rule', 'wh_auto')
       AND NOT EXISTS (SELECT 1 FROM field_definitions d
                        WHERE d.entity_type = e AND d.code = k) THEN
      newc := newc - k;
    END IF;
  END LOOP;
  IF TG_OP = 'INSERT' AND newc = '{}'::jsonb
     AND NOT EXISTS (SELECT 1 FROM field_definitions d WHERE d.entity_type = e AND d.is_active AND (d.required OR d.default_value IS NOT NULL)) THEN
    NEW.custom := newc;
    RETURN NEW;
  END IF;
  oldc := CASE WHEN TG_OP = 'UPDATE' THEN coalesce(OLD.custom, '{}'::jsonb) ELSE '{}'::jsonb END;
  tcode := CASE WHEN TG_ARGV[0] = 'task_instance' THEN (SELECT td.code FROM task_definitions td WHERE td.id = (to_jsonb(NEW)->>'task_def_id')::uuid) END;
  IF jsonb_typeof(newc) <> 'object' THEN
    RAISE EXCEPTION 'custom must be a JSON object' USING ERRCODE = 'check_violation';
  END IF;
  FOR k IN SELECT jsonb_object_keys(newc) LOOP
    IF NOT EXISTS (SELECT 1 FROM field_definitions d WHERE d.entity_type = e AND d.code = k AND (d.task_code IS NULL OR d.task_code = tcode)) THEN
      RAISE EXCEPTION 'unknown custom field "%" on %', k, TG_TABLE_NAME USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  FOR f IN SELECT * FROM field_definitions d WHERE d.entity_type = e AND (d.task_code IS NULL OR d.task_code = tcode) LOOP
    IF TG_OP = 'INSERT' AND f.is_active AND f.default_value IS NOT NULL AND NOT newc ? f.code THEN
      newc := newc || jsonb_build_object(f.code, f.default_value);
    END IF;
    v := newc -> f.code;
    changed := v IS DISTINCT FROM (oldc -> f.code);
    IF NOT f.is_active THEN
      IF changed THEN RAISE EXCEPTION 'field "%" is deactivated: its values are kept but cannot be changed', f.code USING ERRCODE = 'check_violation'; END IF;
      CONTINUE;
    END IF;
    IF (v IS NULL OR v = 'null'::jsonb) THEN
      IF f.required AND (TG_OP = 'INSERT' OR changed) THEN
        RAISE EXCEPTION 'field "%" is required', f.code USING ERRCODE = 'check_violation';
      END IF;
    ELSIF changed THEN
      err := custom_check_value(f, v);
      IF err IS NOT NULL THEN RAISE EXCEPTION 'field "%": %', f.code, err USING ERRCODE = 'check_violation'; END IF;
    END IF;
  END LOOP;
  NEW.custom := newc;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.automation_create_draft(
  p_register_key text, p_record_type text, p_site_id uuid, p_region_id integer,
  p_fields jsonb, p_custom jsonb, p_created_by uuid, p_owner uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d record; clean jsonb; rid uuid; levels int; who uuid; org jsonb; cust jsonb;
BEGIN
  -- ARC-19 caller check: a writing definer door needs an actor or a
  -- named background job; sham_app alone is not a caller.
  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()
     AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'automation door: an actor or a signed job is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO d FROM public.register_definitions dd
   WHERE dd.register_key = p_register_key AND dd.is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'create register % is not an active register', p_register_key;
  END IF;
  IF coalesce((to_jsonb(d) ->> 'site_scoped')::boolean, false) THEN
    IF p_site_id IS NULL THEN
      RAISE EXCEPTION 'create register % is site-scoped and needs a site', p_register_key;
    END IF;
    IF to_regprocedure('public.reg_scope_ok(text,uuid)') IS NOT NULL
       AND NOT public.reg_scope_ok(p_register_key, p_site_id) THEN
      RAISE EXCEPTION 'create register % scope says N/A for this site', p_register_key;
    END IF;
    IF coalesce((to_jsonb(d) ->> 'multiple_per_site')::boolean, true) IS NOT TRUE
       AND EXISTS (SELECT 1 FROM public.register_records x
                    WHERE x.register_key = p_register_key AND x.site_id = p_site_id
                      AND x.version_no = 1 AND x.state <> 'voided') THEN
      RAISE EXCEPTION 'create register % already has a record for this site', p_register_key;
    END IF;
  END IF;
  IF p_record_type IS NOT NULL
     AND NOT (p_record_type = ANY (coalesce((SELECT array_agg(e) FROM jsonb_array_elements_text(to_jsonb(d) -> 'record_types') e), ARRAY[]::text[]))) THEN
    RAISE EXCEPTION 'create record_type % is not a type of %', p_record_type, p_register_key;
  END IF;
  clean := CASE WHEN to_regprocedure('public.reg_clean_data(text,jsonb)') IS NOT NULL
                THEN public.reg_clean_data(p_register_key, coalesce(p_fields, '{}'::jsonb))
                ELSE coalesce(p_fields, '{}'::jsonb) END;
  levels := coalesce(nullif(to_jsonb(d) ->> 'approval_levels', '')::int,
                     nullif(to_jsonb(d) ->> 'levels_required', '')::int, 2);
  who := coalesce(p_created_by,
                  CASE WHEN to_regprocedure('public.system_user_id()') IS NOT NULL
                       THEN public.system_user_id() END);
  -- LINK-02: reserved origin markers go to origin, never to custom
  -- (custom-field validation refuses unknown keys in most registers).
  org := '{}'::jsonb; cust := coalesce(p_custom, '{}'::jsonb);
  IF cust ? 'automation' THEN org := org || jsonb_build_object('automation', cust -> 'automation'); cust := cust - 'automation'; END IF;
  IF cust ? 'link_rule' THEN org := org || jsonb_build_object('link_rule', cust -> 'link_rule'); cust := cust - 'link_rule'; END IF;
  IF cust ? 'wh_auto' THEN org := org || jsonb_build_object('wh_auto', cust -> 'wh_auto'); cust := cust - 'wh_auto'; END IF;
  INSERT INTO public.register_records
    (entity_id, register_key, record_type, site_id, region_id, is_global, is_current,
     state, current_level, levels_required, created_by, ball_in_court_user_id,
     data, custom, origin, source, level_opened_at)
  VALUES (gen_random_uuid(), p_register_key, p_record_type, p_site_id, p_region_id,
          p_site_id IS NULL, true, 'entry', 1, levels, who, p_owner,
          CASE WHEN to_regprocedure('public.reg_merge_data(jsonb,jsonb)') IS NOT NULL
               THEN public.reg_merge_data('{}'::jsonb, clean) ELSE clean END,
          cust, org, 'automation', now())
  RETURNING id INTO rid;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    PERFORM public.reg_step(rid, 1, 'create', who, NULL, NULL, 'entry', false, false);
  END IF;
  IF to_regprocedure('public.reg_audit(text,uuid,jsonb,jsonb,text)') IS NOT NULL
     AND to_regprocedure('public.reg_snap(uuid)') IS NOT NULL THEN
    PERFORM public.reg_audit('register_record_create', rid, NULL, public.reg_snap(rid), NULL);
  END IF;
  RETURN rid;
END $$;

CREATE OR REPLACE FUNCTION public.automation_core_execute(
  p_rule uuid, p_period text, p_target text, p_record uuid, p_subject jsonb)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record; rec public.register_records%ROWTYPE; a jsonb; total int := 0; n int; new_id uuid;
  fields jsonb; k text; v jsonb; who uuid; to_st text; subj jsonb := coalesce(p_subject, '{}'::jsonb);
  region int; lbl text; mod text; reg text; u record; d record; did uuid; lt record; pend record; h record;
BEGIN
  -- ARC-19 caller check: a writing definer door needs an actor or a
  -- named background job; sham_app alone is not a caller.
  IF public.app_actor() IS NULL AND NOT public.app_ctx_legacy()
     AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'automation door: an actor or a signed job is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.automation_flows WHERE id = p_rule AND enabled;
  IF NOT FOUND THEN RETURN 0; END IF;
  SELECT * INTO rec FROM public.register_records WHERE id = p_record;
  region := coalesce(rec.region_id, nullif(subj ->> 'region_id', '')::int);
  lbl := coalesce(subj ->> 'label', p_target);
  mod := coalesce(subj ->> 'module_key', 'sites');
  reg := coalesce(rec.register_key, subj ->> 'register_key', '');
  IF rec.id IS NOT NULL THEN
    lbl := coalesce(public.reg_label(rec.id), lbl);
    SELECT dd.module_key, dd.name_en INTO mod, reg FROM public.register_definitions dd
     WHERE dd.register_key = rec.register_key;
  END IF;
  FOR a IN SELECT e FROM jsonb_array_elements(r.actions) e LOOP
    n := 0; new_id := NULL;
    IF a ->> 'type' IN ('notify', 'escalate') THEN
      IF a ->> 'type' = 'notify'
         OR to_regprocedure('public.automation_orchestration_enabled(text)') IS NULL
         OR public.automation_orchestration_enabled('escalate') THEN
        n := public.automation_flow_notify(p_rule, p_period, p_target, region,
          jsonb_build_object('en', replace(coalesce(a ->> 'title_en', ''), '{{record}}', lbl),
                             'ar', replace(coalesce(a ->> 'title_ar', ''), '{{record}}', lbl)),
          jsonb_build_object('en', replace(coalesce(a ->> 'body_en', ''), '{{record}}', lbl),
                             'ar', replace(coalesce(a ->> 'body_ar', ''), '{{record}}', lbl)),
          coalesce(a ->> 'link', CASE WHEN rec.register_key IS NOT NULL
            THEN '/registers/' || rec.register_key ELSE '/admin/settings/alerts/automation-flows' END),
          coalesce(mod, 'sites'), a -> 'audience', rec.ball_in_court_user_id, subj, rec.register_key);
      END IF;
    ELSIF a ->> 'type' = 'email' THEN
      IF to_regprocedure('public.automation_orchestration_enabled(text)') IS NULL
         OR public.automation_orchestration_enabled('email') THEN
        FOR u IN SELECT * FROM public.automation_flow_recipients(
            a -> 'audience', region, rec.ball_in_court_user_id, subj, rec.register_key) LOOP
          PERFORM public.mail_send_to_user('automation_flow.action', u.user_id,
            '[PMIS] ' || regexp_replace(left(CASE WHEN u.locale = 'ar' THEN a ->> 'title_ar' ELSE a ->> 'title_en' END, 180), '[\r\n]+', ' ', 'g'),
            (CASE WHEN u.locale = 'ar' THEN a ->> 'body_ar' ELSE a ->> 'body_en' END)
              || E'\n\nAutomation rule ' || r.code || '.',
            'automationflow:' || p_rule::text || ':' || p_period || ':' || p_target || ':' || u.user_id::text, false);
          n := n + 1;
        END LOOP;
      END IF;
    ELSIF a ->> 'type' IN ('assign', 'transition', 'fill', 'create', 'comment', 'webhook')
          AND to_regprocedure('public.automation_orchestration_enabled(text)') IS NOT NULL
          AND NOT public.automation_orchestration_enabled(a ->> 'type') THEN
      n := 0; -- orchestration switch OFF: the action is skipped, as in the legacy loop
    ELSIF a ->> 'type' = 'assign' AND rec.id IS NOT NULL AND rec.state IN ('entry', 'in_review') THEN
      who := public.automation_assign_resolve(a, rec.id);
      IF who IS NOT NULL THEN
        UPDATE public.register_records SET ball_in_court_user_id = who, updated_at = now()
         WHERE id = rec.id AND state IN ('entry', 'in_review') AND voided_at IS NULL;
        GET DIAGNOSTICS n = ROW_COUNT;
      END IF;
    ELSIF a ->> 'type' = 'transition' AND rec.id IS NOT NULL THEN
      -- AUTO-20: through the submit/return door, never a direct state write,
      -- never approved. A refusal is logged, not swallowed.
      to_st := CASE WHEN a ->> 'to_state' = 'review' THEN 'in_review' ELSE a ->> 'to_state' END;
      IF to_st NOT IN ('entry', 'in_review') THEN
        RAISE EXCEPTION 'automation transition to % is refused (never approved)', coalesce(to_st, '(null)');
      END IF;
      BEGIN
        IF to_st = 'in_review' AND rec.state = 'entry' THEN
          PERFORM public.reg_transition_record(rec.id, rec.version, 'submit', 'automation rule ' || r.code, true);
          n := 1;
        ELSIF to_st = 'entry' AND rec.state = 'in_review' THEN
          PERFORM public.reg_transition_record(rec.id, rec.version, 'reject', 'automation rule ' || r.code, true);
          n := 1;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        INSERT INTO public.automation_flow_skips (rule_id, period_key, target, reason, detail)
        VALUES (p_rule, p_period, p_target, 'transition_refused', left(SQLERRM, 500))
        ON CONFLICT (rule_id, period_key, target, reason) DO UPDATE SET detail = EXCLUDED.detail;
        n := 0;
      END;
    ELSIF a ->> 'type' = 'fill' AND rec.id IS NOT NULL AND rec.state IN ('entry', 'in_review') THEN
      v := public.automation_template_resolve(a -> 'value', rec.id, subj);
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(a ->> 'field', v),
             version = version + 1, updated_at = now()
       WHERE id = rec.id AND state IN ('entry', 'in_review') AND voided_at IS NULL
         AND EXISTS (SELECT 1 FROM public.register_fields f
                      WHERE f.register_key = rec.register_key AND f.code = a ->> 'field'
                        AND f.is_active AND NOT f.derived);
      GET DIAGNOSTICS n = ROW_COUNT;
    ELSIF a ->> 'type' = 'create' THEN
      -- AUTO-07: templated fields, declared link back to the source entity,
      -- idempotent per (flow, source entity, link field), owner = the entry
      -- holder of the target register/region, provenance in origin (LINK-02).
      fields := '{}'::jsonb;
      FOR k, v IN SELECT key, value FROM jsonb_each(coalesce(a -> 'fields', '{}'::jsonb)) LOOP
        fields := fields || jsonb_build_object(k, public.automation_template_resolve(v, rec.id, subj));
      END LOOP;
      IF (a ->> 'link_field') IS NOT NULL THEN
        IF rec.id IS NULL OR NOT EXISTS (
            SELECT 1 FROM public.register_links l
             WHERE l.register_key = a ->> 'register_key' AND l.field_code = a ->> 'link_field'
               AND l.target_register = rec.register_key) THEN
          RAISE EXCEPTION 'create link_field % is not a declared link from % to the source register %',
            a ->> 'link_field', a ->> 'register_key', coalesce(rec.register_key, '(none)');
        END IF;
        fields := fields || jsonb_build_object(a ->> 'link_field', rec.entity_id::text);
        IF EXISTS (SELECT 1 FROM public.register_records x
                    WHERE x.register_key = a ->> 'register_key' AND x.is_current
                      AND x.state <> 'voided' AND x.voided_at IS NULL
                      AND x.data ->> (a ->> 'link_field') = rec.entity_id::text
                      AND coalesce(x.origin -> 'automation' ->> 'flow_id', x.custom -> 'automation' ->> 'flow_id') = p_rule::text) THEN
          n := 0; -- idempotent: this flow already created the linked record
        ELSE
          n := -1;
        END IF;
      ELSE
        n := -1;
      END IF;
      IF n = -1 THEN
        IF NOT EXISTS (SELECT 1 FROM public.register_definitions dd
                        WHERE dd.register_key = a ->> 'register_key' AND dd.is_active) THEN
          RAISE EXCEPTION 'create register % is not an active register', a ->> 'register_key';
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_object_keys(fields) kk
                    WHERE NOT EXISTS (SELECT 1 FROM public.register_fields f
                                       WHERE f.register_key = a ->> 'register_key' AND f.code = kk
                                         AND f.is_active AND NOT f.derived)) THEN
          RAISE EXCEPTION 'create fields name a field % does not declare', a ->> 'register_key';
        END IF;
        SELECT e.user_id INTO who FROM public.reg_entry_holders(a ->> 'register_key', region) e
          JOIN public.users ux ON ux.id = e.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL
         ORDER BY e.user_id LIMIT 1;
        -- AUTO-07 tail (999607): through the one draft door (clean/merge,
        -- scope, levels, step, audit), never a bare insert. fa_new_draft
        -- does not exist on main (verified 2026-12-28 in 018/4297/99977);
        -- reg_save_record needs a signed-in entry holder, so the door
        -- follows the automation_flow_pm_draft cleaned path instead.
        new_id := public.automation_create_draft(
          a ->> 'register_key', nullif(a ->> 'record_type', ''),
          rec.site_id, coalesce(rec.region_id, region), fields,
          jsonb_build_object('automation', jsonb_build_object(
            'flow_id', p_rule::text, 'event_seq', p_period,
            'source_entity_id', rec.entity_id::text)),
          r.created_by, who);
        n := 1;
      END IF;
    ELSIF a ->> 'type' = 'comment' AND rec.id IS NOT NULL AND rec.region_id IS NOT NULL THEN
      INSERT INTO public.comments (region_id, entity_type, entity_id, author_id, body)
      VALUES (rec.region_id, 'register_record', rec.entity_id, r.created_by, btrim(a ->> 'text'))
      RETURNING id INTO new_id;
      n := 1;
    ELSIF a ->> 'type' = 'webhook' AND public.outbound_enabled_now()
          AND to_regclass('public.outbound_deliveries') IS NOT NULL THEN
      FOR d IN SELECT * FROM public.outbound_destinations
                WHERE active AND archived_at IS NULL AND 'automation_flow' = ANY (events) LOOP
        INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload)
        VALUES (d.id, 'automation_flow', gen_random_uuid(),
          jsonb_build_object('event', 'automation_flow', 'rule_code', r.code, 'trigger', r.trigger,
                             'period', p_period, 'target', p_target, 'subject', subj, 'at', clock_timestamp()))
        RETURNING id INTO did;
        IF d.kind = 'email' THEN
          PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, left('automation_flow: ' || r.code, 200),
            coalesce(lbl, r.code), 'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
          UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
        END IF;
        n := n + 1;
      END LOOP;
    ELSIF a ->> 'type' = 'link_proposal' AND rec.id IS NOT NULL THEN
      SELECT * INTO lt FROM public.link_triggers x WHERE x.id = (a ->> 'link_trigger_id')::uuid AND x.enabled;
      IF FOUND THEN
        SELECT * INTO pend FROM public.link_trigger_pending(lt.id) WHERE source_record = rec.id LIMIT 1;
        IF FOUND THEN
          INSERT INTO public.link_trigger_proposals
            (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
          VALUES (lt.id, pend.source_record, pend.target_entity, pend.target_record, pend.target_register,
                  lt.target_field, pend.before_value, pend.after_value)
          ON CONFLICT (trigger_id, source_record) DO NOTHING;
          IF FOUND THEN n := 1; END IF;
        END IF;
      END IF;
    END IF;
    -- pm_draft stays with the daily scan (automation_flow_pm_draft), as in
    -- the legacy fire loop, which never executed it on an event.
    IF n > 0 THEN
      total := total + n;
      IF to_regprocedure('public.log_audit_write(text,text,text,jsonb,jsonb,text)') IS NOT NULL THEN
        PERFORM public.log_audit_write('automation_action', 'automation_flow', p_rule::text, NULL,
          jsonb_build_object('type', a ->> 'type', 'period', p_period, 'target', p_target,
                             'created_record_id', new_id, 'core', true),
          left('automatic, rule ' || r.code, 2000));
      END IF;
      IF rec.id IS NOT NULL THEN SELECT * INTO rec FROM public.register_records WHERE id = rec.id; END IF;
    END IF;
  END LOOP;
  RETURN total;
END $$;

CREATE OR REPLACE FUNCTION public.link_rule_open_drafts(p_source uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  src public.register_records%ROWTYPE; rule record; data jsonb; k text;
  rid uuid; opened int := 0; dedupe text; who uuid; levels int;
BEGIN
  SELECT * INTO src FROM public.register_records
   WHERE id = p_source OR entity_id = p_source
   ORDER BY version_no DESC LIMIT 1;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF src.state <> 'approved' THEN
    RETURN jsonb_build_object('opened', 0, 'skipped', 'not_approved',
      'can_execute', false);
  END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  FOR rule IN
    SELECT * FROM public.automation_link_rules r
     WHERE r.enabled AND r.action_kind = 'open_draft'
       AND r.register_key = src.register_key
       AND (r.record_type = '' OR r.record_type = coalesce(src.record_type, ''))
     ORDER BY r.sort_order
  LOOP
    dedupe := 'link-rule:' || rule.id::text || ':' || src.entity_id::text;
    PERFORM pg_advisory_xact_lock(hashtextextended(dedupe, 0));
    IF EXISTS (SELECT 1 FROM public.register_records x
                WHERE x.register_key = rule.target_register
                  AND coalesce(x.origin -> 'link_rule' ->> 'dedupe', x.custom -> 'link_rule' ->> 'dedupe') = dedupe) THEN
      CONTINUE;
    END IF;
    data := '{}'::jsonb;
    FOR k IN SELECT jsonb_object_keys(rule.prefill) LOOP
      IF src.data ? (rule.prefill ->> k) THEN
        data := data || jsonb_build_object(k, src.data -> (rule.prefill ->> k));
      END IF;
    END LOOP;
    IF rule.link_field IS NOT NULL THEN
      data := data || jsonb_build_object(rule.link_field, src.entity_id::text);
    END IF;
    SELECT coalesce(d.levels_required, 2) INTO levels
      FROM public.register_definitions d WHERE d.register_key = rule.target_register;
    INSERT INTO public.register_records
      (entity_id, register_key, record_type, site_id, region_id, is_global,
       is_current, state, current_level, levels_required, data, custom, origin,
       created_by, level_opened_at, source)
    VALUES (gen_random_uuid(), rule.target_register,
       nullif(rule.record_type, ''), src.site_id, src.region_id,
       src.site_id IS NULL, false, 'entry', 1, coalesce(levels, 2), data, '{}'::jsonb,
       jsonb_build_object('link_rule', jsonb_build_object(
         'dedupe', dedupe, 'rule_id', rule.id,
         'source_entity_id', src.entity_id, 'can_execute', false)),
       who, now(), 'automation')
    RETURNING id INTO rid;
    IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
      EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, ''entry'', false, false)'
        USING rid, who;
    END IF;
    INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
    VALUES ('link-rule:open-draft:' || rule.id::text || ':' || src.entity_id::text,
            'link_rules', 'link_rule_draft_opened',
            jsonb_build_object('rule_id', rule.id, 'source_entity_id', src.entity_id,
              'target_register', rule.target_register, 'draft_id', rid,
              'can_execute', false),
            public.automation_event_subject_key(
              jsonb_build_object('source_entity_id', src.entity_id::text),
              'link-rule:open-draft:' || rule.id::text || ':' || src.entity_id::text))
    ON CONFLICT (dedupe_key) DO NOTHING;
    opened := opened + 1;
  END LOOP;
  RETURN jsonb_build_object('opened', opened, 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.wh_auto_record_ensure(
  p_register text, p_site uuid, p_region int, p_data jsonb, p_dedupe text)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.register_definitions%ROWTYPE; eid uuid; rid uuid; who uuid;
BEGIN
  SELECT * INTO d FROM public.register_definitions
   WHERE register_key = p_register AND is_active AND enabled;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT r.entity_id INTO eid FROM public.register_records r
   WHERE r.register_key = p_register AND r.state <> 'voided'
     AND coalesce(r.origin -> 'wh_auto' ->> 'dedupe', r.custom -> 'wh_auto' ->> 'dedupe') = p_dedupe
   ORDER BY r.version_no DESC LIMIT 1;
  IF eid IS NOT NULL THEN RETURN eid; END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  eid := gen_random_uuid();
  INSERT INTO public.register_records
    (entity_id, register_key, record_type, site_id, region_id, is_global,
     is_current, state, levels_required, data, custom, origin, created_by,
     level_opened_at, source)
  VALUES (eid, p_register,
     CASE WHEN p_register = 'procurement' THEN 'pr' END,
     p_site, p_region, p_site IS NULL, true, 'entry', d.approval_levels,
     coalesce(p_data, '{}'::jsonb), '{}'::jsonb,
     jsonb_build_object('wh_auto', jsonb_build_object(
       'dedupe', p_dedupe, 'generated_at', now())),
     who, now(), 'automation')
  RETURNING id INTO rid;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, ''entry'', false, false)'
      USING rid, who;
  END IF;
  IF to_regprocedure('public.reg_audit(text,uuid,jsonb,jsonb,text)') IS NOT NULL
     AND to_regprocedure('public.reg_snap(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_audit(''register_record_create'', $1, NULL, public.reg_snap($1), NULL)'
      USING rid;
  END IF;
  RETURN eid;
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'automation_create_draft(text,text,uuid,integer,jsonb,jsonb,uuid,uuid)',
      'automation_core_execute(uuid,text,text,uuid,jsonb)',
      'link_rule_open_drafts(uuid)',
      'wh_auto_record_ensure(text,uuid,integer,jsonb,text)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
