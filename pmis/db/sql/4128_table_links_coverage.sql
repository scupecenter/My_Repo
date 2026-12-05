-- 4128_table_links_coverage: F13 (joint review 2026-12-05). The 8 table links (register_table_links, 1088/1089: cluster,
-- company_contact, document_slot, task_definition, phase_gate) were second-class next to the register links (0409): no orphan or
-- conflict report, no empty-link alert, no Related-panel entry, no enforce, and no link trigger could ever name one. This extends the
-- same coverage to them with the same queries over the unioned catalogue.
-- Mirror: db/sql/4128_table_links_coverage.sql (kept byte-identical with apps/api/prisma/migrations/4128_table_links_coverage/migration.sql).
--
--   * register_link_orphans() and register_link_conflicts(): union the table links; the existence/activity target is the fixed source
--     (cluster -> clusters.id, company_contact -> company_contacts.id, document_slot -> document_slots.id, task_definition ->
--     task_definitions.code, phase_gate -> phase_gate_rules.link_code). A "conflict" of a table link is a linked source row that
--     exists but is no longer active (clusters and document slots have no lifecycle: conflict count 0). Both stay definer-only.
--   * The link_empty alert branch (1083, inside alert_rules_run) and the link_empty/link_conflict parameter validation
--     (alert_rule_params_errs) read the unioned catalogue, so a table link can be named in those rules (target label = the source key
--     when the source has no view register).
--   * record_related(): the declared-link list also unions the new definer door register_table_link_pairs() (table links whose source
--     maps to a view register, today company_contact -> contractors). Mechanism only: the stored value is the source row id, so a
--     matching register record is found only where the id spaces coincide.
--   * Enforce: register_table_links gains `enforce boolean NOT NULL DEFAULT false` (additive); register_link_rules() additionally
--     validates the enforced table links of a record while it is in entry and the value changed (existence and, where the source has
--     one, activity; region visibility for cluster and document_slot; same_site for document_slot). Every existing row keeps
--     enforce = false, so no old row is refused — switch on per link after the orphan report, as for register links.
--   * Link triggers: the FK of link_triggers(register_key, field_code) -> register_links is replaced by a BEFORE trigger
--     (link_triggers_link_check) that admits the unioned catalogue restricted to table links whose target is a register
--     (table_link_view_register <> ''), and the json/save/preview/run paths read the same unioned catalogue, so a table link such as
--     rf_design.site_owner_contact_id (view register contractors) can carry a trigger. The catalogue is configuration: deleting a
--     link row no longer cascades to link_triggers; a trigger over a removed link simply matches nothing at run time. Link triggers
--     stay opt-in (enabled = false) and propose-only.
-- Additive: one column (default false), one new door, one new trigger function, redefined reports and patched readers. No data is
-- rewritten, no grant of a role is widened, no permission or visibility change.

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.register_table_links ADD COLUMN IF NOT EXISTS enforce boolean NOT NULL DEFAULT false;

-- the unioned catalogue used by the readers below (register columns in register_links order, so a %ROWTYPE assignment keeps working)
-- register targets only for the trigger paths; the full catalogue for the alert/report paths.

-- 1. orphan report: unioned
CREATE OR REPLACE FUNCTION register_link_orphans() RETURNS TABLE (register_key text, field_code text, target_register text, rows_with_value bigint, orphan_rows bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT k.register_key, k.field_code, k.target_register,
         count(*) FILTER (WHERE coalesce(r.data ->> k.field_code, '') <> ''),
         count(*) FILTER (WHERE coalesce(r.data ->> k.field_code, '') <> ''
                            AND NOT EXISTS (SELECT 1 FROM public.register_records t WHERE t.register_key = k.target_register AND t.is_current
                                            AND (t.entity_id::text = r.data ->> k.field_code OR t.id::text = r.data ->> k.field_code))))
    FROM public.register_links k
    LEFT JOIN public.register_records r ON r.register_key = k.register_key AND r.is_current AND r.state <> 'voided'
   WHERE k.is_active GROUP BY k.register_key, k.field_code, k.target_register, k.sort_order
  UNION ALL
  SELECT t.register_key, t.field_code, coalesce(nullif(public.table_link_view_register(t.source_key), ''), t.source_key),
         count(*) FILTER (WHERE coalesce(r.data ->> t.field_code, '') <> ''),
         count(*) FILTER (WHERE coalesce(r.data ->> t.field_code, '') <> '' AND NOT EXISTS (
           SELECT 1 FROM public.clusters s WHERE t.source_key = 'cluster' AND s.id::text = r.data ->> t.field_code
           UNION ALL SELECT 1 FROM public.company_contacts s WHERE t.source_key = 'company_contact' AND s.id::text = r.data ->> t.field_code
           UNION ALL SELECT 1 FROM public.document_slots s WHERE t.source_key = 'document_slot' AND s.id::text = r.data ->> t.field_code
           UNION ALL SELECT 1 FROM public.task_definitions s WHERE t.source_key = 'task_definition' AND s.is_active AND s.code = r.data ->> t.field_code
           UNION ALL SELECT 1 FROM public.phase_gate_rules s WHERE t.source_key = 'phase_gate' AND s.is_active AND s.link_code = r.data ->> t.field_code))
    FROM public.register_table_links t
    LEFT JOIN public.register_records r ON r.register_key = t.register_key AND r.is_current AND r.state <> 'voided'
   WHERE t.is_active GROUP BY t.register_key, t.field_code, t.source_key, t.sort_order
  ORDER BY 1, 2
$$;

-- 2. conflict report: unioned (a table-link conflict is a linked source row that exists but is no longer active)
CREATE OR REPLACE FUNCTION register_link_conflicts() RETURNS TABLE (register_key text, field_code text, target_register text, rows_with_value bigint, conflict_rows bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT k.register_key, k.field_code, k.target_register,
         count(*) FILTER (WHERE coalesce(r.data ->> k.field_code, '') <> ''),
         count(*) FILTER (WHERE coalesce(r.data ->> k.field_code, '') <> ''
                            AND EXISTS (SELECT 1 FROM public.register_records t WHERE t.register_key = k.target_register AND t.is_current
                                        AND t.state NOT IN ('approved', 'voided')
                                        AND (t.entity_id::text = r.data ->> k.field_code OR t.id::text = r.data ->> k.field_code))))
    FROM public.register_links k
    LEFT JOIN public.register_records r ON r.register_key = k.register_key AND r.is_current AND r.state = 'approved'
   WHERE k.is_active GROUP BY k.register_key, k.field_code, k.target_register, k.sort_order
  UNION ALL
  SELECT t.register_key, t.field_code, coalesce(nullif(public.table_link_view_register(t.source_key), ''), t.source_key),
         count(*) FILTER (WHERE coalesce(r.data ->> t.field_code, '') <> ''),
         count(*) FILTER (WHERE coalesce(r.data ->> t.field_code, '') <> '' AND EXISTS (
           SELECT 1 FROM public.company_contacts s WHERE t.source_key = 'company_contact' AND NOT s.is_active AND s.id::text = r.data ->> t.field_code
           UNION ALL SELECT 1 FROM public.task_definitions s WHERE t.source_key = 'task_definition' AND NOT s.is_active AND s.code = r.data ->> t.field_code
           UNION ALL SELECT 1 FROM public.phase_gate_rules s WHERE t.source_key = 'phase_gate' AND NOT s.is_active AND s.link_code = r.data ->> t.field_code))
    FROM public.register_table_links t
    LEFT JOIN public.register_records r ON r.register_key = t.register_key AND r.is_current AND r.state = 'approved'
   WHERE t.is_active GROUP BY t.register_key, t.field_code, t.source_key, t.sort_order
  ORDER BY 1, 2
$$;

-- 3. record_related(): the link list also reads the table links whose source maps to a view register (definer door: the catalogue
-- table is definer-owned and record_related is SECURITY INVOKER)
CREATE OR REPLACE FUNCTION register_table_link_pairs() RETURNS TABLE (register_key text, field_code text, target_register text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT t.register_key, t.field_code, public.table_link_view_register(t.source_key)
    FROM public.register_table_links t WHERE t.is_active AND public.table_link_view_register(t.source_key) <> ''
$$;

DO $$
DECLARE def text; n text;
BEGIN
  def := pg_get_functiondef('public.record_related(text,uuid)'::regprocedure);
  IF position('register_table_link_pairs' IN def) = 0 THEN
    n := replace(def, 'UNION SELECT p.register_key, p.field_code, p.target_register FROM public.register_link_pairs() p',
                      'UNION SELECT p.register_key, p.field_code, p.target_register FROM public.register_link_pairs() p UNION SELECT q.register_key, q.field_code, q.target_register FROM public.register_table_link_pairs() q');
    IF n = def THEN RAISE EXCEPTION 'record_related() has no declared-link union to patch'; END IF;
    EXECUTE n;
  END IF;
END $$;

-- 4. the link_empty alert branch (1083) reads the unioned catalogue; the link_conflict branch reads register_link_conflicts(),
-- already unioned above
DO $$
DECLARE def text; n text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('register_table_links' IN def) = 0 THEN
    n := replace(def, $q$FROM public.register_links k
               JOIN public.register_records x ON x.register_key = k.register_key AND x.is_current AND x.state <> 'voided'
                                              AND coalesce(x.data ->> k.field_code, '') = ''$q$,
                      $q$FROM (SELECT k2.register_key, k2.field_code, k2.target_register, k2.sort_order, k2.is_active FROM public.register_links k2
                                UNION ALL
                                SELECT t2.register_key, t2.field_code, coalesce(nullif(public.table_link_view_register(t2.source_key), ''), t2.source_key), t2.sort_order, t2.is_active FROM public.register_table_links t2) k
               JOIN public.register_records x ON x.register_key = k.register_key AND x.is_current AND x.state <> 'voided'
                                              AND coalesce(x.data ->> k.field_code, '') = ''$q$);
    IF n = def THEN RAISE EXCEPTION 'alert_rules_run: the link_empty branch was not found'; END IF;
    EXECUTE n;
  END IF;
END $$;

-- 5. link_empty / link_conflict parameter validation admits table links
DO $$
DECLARE def text; n text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('register_table_links' IN def) = 0 THEN
    n := replace(def, $q$FROM public.register_links k WHERE k.register_key = p_params ->> 'register_key'$q$,
                      $q$FROM (SELECT register_key, field_code FROM public.register_links UNION ALL SELECT register_key, field_code FROM public.register_table_links) k WHERE k.register_key = p_params ->> 'register_key'$q$);
    IF n = def THEN RAISE EXCEPTION 'alert_rule_params_errs: the register_links lookups were not found'; END IF;
    EXECUTE n;
  END IF;
END $$;

-- 6. enforce: register_link_rules() also validates the enforced table links of the record (none today: the new column defaults false)
CREATE OR REPLACE FUNCTION register_link_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  k public.register_links; v text; t public.register_records%ROWTYPE; regs int[]; errs jsonb := '[]'::jsonb;
  tl record; ok boolean; sid uuid;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided')) THEN RETURN NEW; END IF;
  FOR k IN SELECT * FROM public.register_links x WHERE x.register_key = NEW.register_key AND x.enforce AND x.is_active ORDER BY x.sort_order, x.field_code LOOP
    v := NEW.data ->> k.field_code;
    IF coalesce(v, '') = '' THEN
      IF NEW.data ? k.field_code THEN NEW.data := NEW.data - k.field_code; END IF;
      CONTINUE;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.data ->> k.field_code IS NOT DISTINCT FROM v THEN CONTINUE; END IF;
    IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      errs := errs || public.reg_err_item('/data/' || k.field_code, 'invalid', 'A record id of ' || k.target_register || '.');
      CONTINUE;
    END IF;
    regs := public.wf_actor_regions(k.target_register, 'view');
    SELECT * INTO t FROM public.register_records x
     WHERE x.register_key = k.target_register AND x.entity_id = v::uuid AND x.is_current AND x.state = k.target_state
       AND (k.target_record_type IS NULL OR x.record_type = k.target_record_type)
       AND public.app_region_read(x.is_global, x.region_id) AND (regs IS NULL OR x.is_global OR x.region_id = ANY (regs));
    IF NOT FOUND THEN
      errs := errs || public.reg_err_item('/data/' || k.field_code, 'link_not_found', 'Not a ' || k.target_state || ' record of ' || k.target_register || ' that you can see.');
    ELSIF k.same_site AND NEW.site_id IS NOT NULL AND t.site_id IS DISTINCT FROM NEW.site_id THEN
      errs := errs || public.reg_err_item('/data/' || k.field_code, 'link_other_site', 'The linked record belongs to another site.');
    END IF;
  END LOOP;
  -- 4128 (F13): the enforced table links, same gates (entry rows, changed values, opt-in per link)
  FOR tl IN SELECT x.*, public.table_link_view_register(x.source_key) AS view_reg FROM public.register_table_links x
            WHERE x.register_key = NEW.register_key AND x.enforce AND x.is_active ORDER BY x.sort_order, x.field_code LOOP
    v := NEW.data ->> tl.field_code;
    IF coalesce(v, '') = '' THEN
      IF NEW.data ? tl.field_code THEN NEW.data := NEW.data - tl.field_code; END IF;
      CONTINUE;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.data ->> tl.field_code IS NOT DISTINCT FROM v THEN CONTINUE; END IF;
    ok := false; sid := NULL;
    IF tl.source_key = 'cluster' THEN
      SELECT true INTO ok FROM public.clusters s WHERE s.id::text = v AND public.app_region_read(s.is_global, s.region_id);
    ELSIF tl.source_key = 'company_contact' THEN
      SELECT true INTO ok FROM public.company_contacts s WHERE s.id::text = v AND s.is_active;
    ELSIF tl.source_key = 'document_slot' THEN
      SELECT true, s.site_id INTO ok, sid FROM public.document_slots s WHERE s.id::text = v AND public.app_region_read(false, s.region_id);
    ELSIF tl.source_key = 'task_definition' THEN
      SELECT true INTO ok FROM public.task_definitions s WHERE s.code = v AND s.is_active;
    ELSIF tl.source_key = 'phase_gate' THEN
      SELECT true INTO ok FROM public.phase_gate_rules s WHERE s.link_code = v AND s.is_active;
    END IF;
    ok := coalesce(ok, false);
    IF NOT ok THEN
      errs := errs || public.reg_err_item('/data/' || tl.field_code, 'link_not_found', 'Not a ' || tl.source_key || ' row that you can see.');
    ELSIF tl.same_site AND sid IS NOT NULL AND NEW.site_id IS NOT NULL AND sid IS DISTINCT FROM NEW.site_id THEN
      errs := errs || public.reg_err_item('/data/' || tl.field_code, 'link_other_site', 'The linked row belongs to another site.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;

-- register_links_of() reports the real enforce flag of a table link (was a hardcoded false)
DO $$
DECLARE def text; n text;
BEGIN
  def := pg_get_functiondef('public.register_links_of(text)'::regprocedure);
  IF position($q$'enforce', false$q$ IN def) > 0 THEN
    n := replace(def, $q$'enforce', false$q$, $q$'enforce', t.enforce$q$);
    EXECUTE n;
  END IF;
END $$;

-- 7. link triggers over table links whose target is a register: the FK becomes a guard trigger over the unioned catalogue
ALTER TABLE public.link_triggers DROP CONSTRAINT IF EXISTS link_triggers_register_key_field_code_fkey;

CREATE OR REPLACE FUNCTION public.link_triggers_link_check() RETURNS trigger
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.register_links k WHERE k.register_key = NEW.register_key AND k.field_code = NEW.field_code)
     AND NOT EXISTS (SELECT 1 FROM public.register_table_links t WHERE t.register_key = NEW.register_key AND t.field_code = NEW.field_code
                                 AND public.table_link_view_register(t.source_key) <> '') THEN
    RAISE EXCEPTION 'link_triggers: %.% is not a declared link', NEW.register_key, NEW.field_code USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_link_triggers_link ON public.link_triggers;
CREATE TRIGGER b_link_triggers_link BEFORE INSERT OR UPDATE OF register_key, field_code ON public.link_triggers
  FOR EACH ROW EXECUTE FUNCTION public.link_triggers_link_check();

-- the trigger paths read the unioned catalogue (register targets only for table links), same columns in register_links order
DO $$
DECLARE f text; def text; n text; uni text;
BEGIN
  uni := $u$(SELECT k2.register_key, k2.field_code, k2.target_register, k2.target_record_type, k2.target_state, k2.same_site, k2.label_fields, k2.enforce, k2.is_active, k2.sort_order FROM public.register_links k2 UNION ALL SELECT t2.register_key, t2.field_code, public.table_link_view_register(t2.source_key), NULL::text, 'approved'::text, t2.same_site, ARRAY['code','name']::text[], false, t2.is_active, 100000 + t2.sort_order FROM public.register_table_links t2 WHERE public.table_link_view_register(t2.source_key) <> '')$u$;
  FOREACH f IN ARRAY ARRAY['link_triggers_json()', 'link_trigger_save(uuid,text,text,text,text,boolean,text)', 'link_trigger_preview(uuid)', 'link_triggers_run()'] LOOP
    def := pg_get_functiondef(('public.' || f)::regprocedure);
    IF position('register_table_links' IN def) > 0 THEN CONTINUE; END IF;
    n := def;
    n := replace(n, 'FROM public.register_links k WHERE', 'FROM ' || uni || ' k WHERE');
    n := replace(n, 'FROM public.register_links x JOIN', 'FROM ' || uni || ' x JOIN');
    n := replace(n, 'FROM public.register_links x WHERE', 'FROM ' || uni || ' x WHERE');
    n := replace(n, 'JOIN public.register_links k ON', 'JOIN ' || uni || ' k ON');
    IF n = def THEN RAISE EXCEPTION '%: no register_links read to patch', f; END IF;
    EXECUTE n;
  END LOOP;
END $$;

-- owner and grants re-asserted (the 0155 convention); nothing widened
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['register_link_orphans()', 'register_link_conflicts()', 'register_table_link_pairs()', 'register_link_rules()', 'link_triggers_link_check()', 'record_related(text,uuid)', 'alert_rules_run(date)', 'alert_rule_params_errs(text,jsonb)', 'link_triggers_json()', 'link_trigger_save(uuid,text,text,text,text,boolean,text)', 'link_trigger_preview(uuid)', 'link_triggers_run()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION record_related(text, uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION register_table_link_pairs() TO pmis_app;
    GRANT EXECUTE ON FUNCTION alert_rules_run(date) TO pmis_app;
    GRANT EXECUTE ON FUNCTION link_triggers_json(), link_trigger_save(uuid, text, text, text, text, boolean, text), link_trigger_preview(uuid), link_triggers_run() TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('table_links_coverage_applied', 'workflow', NULL,
        jsonb_build_object('extended', jsonb_build_array('register_link_orphans', 'register_link_conflicts', 'link_empty', 'record_related', 'register_link_rules', 'link_triggers'), 'added_column', 'register_table_links.enforce', 'read', 'register_table_link_pairs'),
        'F13: the 8 table links join the link health checks, the Related panel list, enforce (off per link) and link triggers (migration 4128).');
