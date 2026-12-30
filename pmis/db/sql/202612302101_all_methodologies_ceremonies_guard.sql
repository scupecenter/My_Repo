-- 202612302101_all_methodologies_ceremonies_guard: late bindings for 202612302100.
-- Re-asserts the methodology.* registry declarations (owner door, screen,
-- consumers) after later sweeps, the least-privilege EXECUTE grants of the
-- 202612302100 doors, and the definer read grants the hybrid rollup joins on.
-- Additive, SAFE TO REPEAT.
-- Mirror: apps/api/prisma/migrations/202612302101_all_methodologies_ceremonies_guard/migration.sql
-- (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source,
   updated_at, scopes, validation, editor, audit_policy, consumers)
SELECT 'methodology.' || k, 'pmo',
       CASE jsonb_typeof(v) WHEN 'boolean' THEN 'bool'
            WHEN 'number' THEN 'int' WHEN 'array' THEN 'array'
            WHEN 'object' THEN 'object' ELSE 'text' END,
       v, 'methodology_settings_save', '/admin/settings/pmo/methodology-agile',
       'Multi-methodology (97033/202612302100): ' || k
         || '. Hierarchical value resolves Project > Program > Portfolio > Org '
         || 'through governance_scope_policies.methodology_config; Scrum DoR/DoD, '
         || 'Sprint Goal/capacity, Kanban WIP/classes/flow and Hybrid rollup '
         || 'knobs are consumed by the agile doors and flow metrics (202612302100).',
       'settings registry all-methodologies guard (202612302101)', now(), ARRAY['global'],
       '{}'::jsonb,
       jsonb_build_object('control', 'json', 'section', 'pmo/methodology-agile',
         'label_en', 'Methodology: ' || k, 'label_ar', 'المنهجية: ' || k, 'order', 108),
       '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/pmo/methodology-agile","en":"Methodology and Agile settings","ar":"إعدادات المنهجية والأجايل"},{"surface":"api","route":"settings/methodology","en":"Methodology settings door","ar":"باب إعدادات المنهجية"}]'::jsonb
  FROM jsonb_each(public.methodology_default_config()) AS e(k, v)
 WHERE k <> 'version'
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE fn text; BEGIN
  REVOKE ALL ON FUNCTION public.methodology_settings_read() FROM PUBLIC;
  FOREACH fn IN ARRAY ARRAY[
    'public.methodology_settings_save(jsonb,text,int)',
    'public.agile_work_item_save(uuid,uuid,jsonb,text,int)',
    'public.agile_sprint_save(uuid,uuid,jsonb,text,int)',
    'public.agile_flow_metrics(uuid)',
    'public.methodology_hybrid_rollup(uuid)',
    'public.agile_board(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', fn);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', fn);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'GRANT SELECT ON public.pmo_wbs_nodes, public.task_instances, '
      || 'public.sites TO sham_definer';
  END IF;
END $$;

-- Data reset classification (ARC-03 catalogue rows): methodology linkage
-- and AI decision tables are project delivery data, deleted with the sites
-- part; every row cascades from its project.
DO $$
BEGIN
  IF to_regprocedure('public.cat_reset_table_upsert(text,text,text,text,integer,text,text)') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('methodology_ceremony_links', 'delete', 'sites',
      'ARRAY[''sites'']', 0, 'projects', 'Ceremony links to Connect meetings (project delivery data)');
    PERFORM public.cat_reset_table_upsert('methodology_ceremony_outputs', 'delete', 'sites',
      'ARRAY[''sites'']', 0, 'projects', 'Ceremony outputs and conversions (project delivery data)');
    PERFORM public.cat_reset_table_upsert('handover_batches', 'delete', 'sites',
      'ARRAY[''sites'']', 0, 'projects', 'PAC/DLP/FAC handover batches (project delivery data)');
    PERFORM public.cat_reset_table_upsert('custody_transfers', 'delete', 'sites',
      'ARRAY[''sites'']', 0, 'projects', 'Custody transfers of handover batches (project delivery data)');
    PERFORM public.cat_reset_table_upsert('steering_methodology_ai_decisions', 'delete', 'sites',
      'ARRAY[''sites'']', 0, 'projects', 'Local AI suggestion decisions (project delivery data)');
  END IF;
END $$;

-- Delete-order place for the five tables above: they cascade from their
-- project, so they join the cascaded list of data_reset_core (5067 pattern;
-- reviewed exception in catalogue-patch-exceptions.txt, because the core
-- still reads its ord/cascaded arrays from stored text, not cat_reset_table).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''methodology_ceremony_links''' IN def) = 0 THEN
    IF position('''team_scope_checks'', ''comment_mentions'', ' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found';
    END IF;
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ',
      '''team_scope_checks'', ''comment_mentions'', ''methodology_ceremony_links'', '
      || '''methodology_ceremony_outputs'', ''handover_batches'', ''custody_transfers'', '
      || '''steering_methodology_ai_decisions'', ');
    EXECUTE def;
  END IF;
END $$;
