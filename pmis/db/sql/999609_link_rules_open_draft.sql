-- 999609_link_rules_open_draft: AUTO-17 on feat/batch1c-loops.
-- Link rules gain action_kind open_draft: on source approval one target
-- draft opens (entry, prefill mapped, link_field stamped with the
-- source entity, one per source + rule). register_chain_rules rows
-- convert into link rules through register_chain_rules_convert(); the
-- seeded issues -> risks rule ships OFF. Byte order runs 999609 before
-- 628/8040, so automation_link_rules is the surviving store and the
-- executor reads it; link_triggers gains the same columns guarded when
-- it exists. Nothing is dropped: the chain table stays until a
-- conversion count proves every row converted.
-- Mirror: db/sql/999609_link_rules_open_draft.sql (byte-identical).
DO $b12847$ BEGIN
  IF to_regclass('public.register_records') IS NULL OR to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  EXECUTE $b12847body$
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.automation_link_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  register_key text NOT NULL,
  target_register text NOT NULL,
  record_type text NOT NULL DEFAULT '',
  action_kind text NOT NULL DEFAULT 'open_draft'
    CHECK (action_kind IN ('open_draft', 'field_copy')),
  link_field text,
  prefill jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order integer NOT NULL DEFAULT 10,
  enabled boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'manual',
  rev integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (register_key, target_register, record_type, action_kind)
);
ALTER TABLE public.automation_link_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_link_rules FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                  AND tablename = 'automation_link_rules'
                  AND policyname = 'automation_link_rules_door') THEN
    CREATE POLICY automation_link_rules_door ON public.automation_link_rules
       TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_actor() IS NOT NULL
             OR coalesce(public.app_ctx_get('job_name'), '') <> '')
      WITH CHECK (public.app_actor() IS NOT NULL
             OR coalesce(public.app_ctx_get('job_name'), '') <> '');
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE ON public.automation_link_rules TO sham_definer;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                    AND tablename = 'automation_link_rules'
                    AND policyname = 'automation_link_rules_door_sham') THEN
      CREATE POLICY automation_link_rules_door_sham ON public.automation_link_rules
        TO sham_definer USING (true) WITH CHECK (true);
    END IF;
  END IF;
END $$;
REVOKE ALL ON public.automation_link_rules FROM PUBLIC;

-- link_triggers gains the same shape when it exists (628 sorts after
-- 999609 on a fresh install, so this is guarded and the store above is
-- the one the executor reads).
DO $$ BEGIN
  IF to_regclass('public.link_triggers') IS NOT NULL THEN
    ALTER TABLE public.link_triggers
      ADD COLUMN IF NOT EXISTS action_kind text NOT NULL DEFAULT 'field_copy';
    ALTER TABLE public.link_triggers
      ADD COLUMN IF NOT EXISTS link_field text;
    ALTER TABLE public.link_triggers
      ADD COLUMN IF NOT EXISTS target_register text;
    ALTER TABLE public.link_triggers
      ADD COLUMN IF NOT EXISTS record_type text;
    ALTER TABLE public.link_triggers
      ADD COLUMN IF NOT EXISTS prefill jsonb NOT NULL DEFAULT '{}'::jsonb;
  END IF;
END $$;

-- Seeded issues -> risks, OFF (the 8040 chain, as a link rule).
INSERT INTO public.automation_link_rules
  (register_key, target_register, record_type, action_kind, prefill,
   sort_order, enabled, source)
VALUES ('issues', 'risks', '', 'open_draft',
        '{"risk_statement":"root_cause","mitigation_action":"corrective_action"}'::jsonb,
        10, false, 'seed_8040')
ON CONFLICT (register_key, target_register, record_type, action_kind) DO NOTHING;

CREATE OR REPLACE FUNCTION public.link_rules_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object('rules', coalesce((
    SELECT jsonb_agg(to_jsonb(r) ORDER BY r.sort_order, r.register_key)
      FROM public.automation_link_rules r), '[]'::jsonb),
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.link_rule_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rid uuid; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required',
        'message', 'A reason of at least 3 characters.'))));
  END IF;
  IF coalesce(p ->> 'register_key', '') = ''
     OR coalesce(p ->> 'target_register', '') = ''
     OR coalesce(p ->> 'action_kind', 'open_draft') NOT IN ('open_draft', 'field_copy') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid',
        'message', 'register_key, target_register and action_kind open_draft/field_copy.'))));
  END IF;
  SELECT to_jsonb(r) INTO before FROM public.automation_link_rules r
   WHERE r.id = nullif(p ->> 'id', '')::uuid;
  INSERT INTO public.automation_link_rules
    (id, register_key, target_register, record_type, action_kind, link_field,
     prefill, sort_order, enabled, source, created_by)
  VALUES (coalesce(nullif(p ->> 'id', '')::uuid, gen_random_uuid()),
     p ->> 'register_key', p ->> 'target_register',
     coalesce(p ->> 'record_type', ''),
     coalesce(p ->> 'action_kind', 'open_draft'),
     nullif(p ->> 'link_field', ''),
     CASE WHEN jsonb_typeof(p -> 'prefill') = 'object' THEN p -> 'prefill'
          ELSE '{}'::jsonb END,
     coalesce((p ->> 'sort_order')::int, 10),
     coalesce((p ->> 'enabled')::boolean, false), 'manual', public.app_actor())
  ON CONFLICT (register_key, target_register, record_type, action_kind)
  DO UPDATE SET link_field = EXCLUDED.link_field, prefill = EXCLUDED.prefill,
     sort_order = EXCLUDED.sort_order, enabled = EXCLUDED.enabled,
     rev = public.automation_link_rules.rev + 1, updated_at = now()
  RETURNING id INTO rid;
  SELECT to_jsonb(r) INTO after FROM public.automation_link_rules r WHERE r.id = rid;
  PERFORM public.log_audit_write('link_rule_save', 'automation_link_rule',
    rid::text, before, after, btrim(p_reason));
  RETURN jsonb_build_object('id', rid, 'can_execute', false);
END $$;

-- Convert register_chain_rules rows (4116 shape) into link rules.
-- Nothing is dropped here; the caller compares counts first.
CREATE OR REPLACE FUNCTION public.register_chain_rules_convert() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE src int := 0; converted int := 0; r record;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = ''
     AND NOT coalesce(public.app_is_seeding(), false) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF to_regclass('public.register_chain_rules') IS NULL THEN
    RETURN jsonb_build_object('source', 0, 'converted', 0,
      'skipped', 'chain_table_absent', 'can_execute', false);
  END IF;
  FOR r IN EXECUTE
    'SELECT register_key, target_register, coalesce(record_type, '''') AS record_type, '
    || 'coalesce(prefill, ''{}''::jsonb) AS prefill, coalesce(sort_order, 10) AS sort_order, '
    || 'coalesce(is_active, false) AS is_active FROM public.register_chain_rules'
  LOOP
    src := src + 1;
    INSERT INTO public.automation_link_rules
      (register_key, target_register, record_type, action_kind, prefill,
       sort_order, enabled, source)
    VALUES (r.register_key, r.target_register, r.record_type, 'open_draft',
            r.prefill, r.sort_order, r.is_active, 'chain_convert')
    ON CONFLICT (register_key, target_register, record_type, action_kind)
    DO UPDATE SET prefill = EXCLUDED.prefill, sort_order = EXCLUDED.sort_order,
       enabled = EXCLUDED.enabled, source = 'chain_convert',
       rev = public.automation_link_rules.rev + 1, updated_at = now();
    converted := converted + 1;
  END LOOP;
  RETURN jsonb_build_object('source', src, 'converted', converted,
    'complete', src = converted, 'can_execute', false);
END $$;

-- Executor: enabled open_draft rules for one approved source record.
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
                  AND x.custom -> 'link_rule' ->> 'dedupe' = dedupe) THEN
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
       is_current, state, current_level, levels_required, data, custom,
       created_by, level_opened_at, source)
    VALUES (gen_random_uuid(), rule.target_register,
       nullif(rule.record_type, ''), src.site_id, src.region_id,
       src.site_id IS NULL, false, 'entry', 1, coalesce(levels, 2), data,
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

CREATE OR REPLACE FUNCTION public.link_rule_approval_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.state = 'approved' AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'approved') THEN
    PERFORM public.link_rule_open_drafts(NEW.entity_id);
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.register_records') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger
                      WHERE tgname = 'link_rule_approval_trg' AND NOT tgisinternal) THEN
    CREATE TRIGGER link_rule_approval_trg
      AFTER INSERT OR UPDATE OF state ON public.register_records
      FOR EACH ROW EXECUTE FUNCTION public.link_rule_approval_trg();
  END IF;
END $$;

-- One-time conversion (no-op without the chain table).
SELECT public.register_chain_rules_convert();

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['link_rules_json()', 'link_rule_save(jsonb,text)',
      'register_chain_rules_convert()', 'link_rule_open_drafts(uuid)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  IF to_regprocedure('public.link_rule_approval_trg()') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      ALTER FUNCTION public.link_rule_approval_trg() OWNER TO sham_definer;
    END IF;
    REVOKE ALL ON FUNCTION public.link_rule_approval_trg() FROM PUBLIC;
  END IF;
END $$;

$b12847body$;
END $b12847$;
