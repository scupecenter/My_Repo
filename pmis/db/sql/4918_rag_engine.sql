-- 4918_rag_engine (contract 0.15.4918): ENG-19, the unified RAG thresholds engine. Mirror: db/sql/4918_rag_engine.sql (kept byte-identical).
--
-- WHAT. One shared colouring engine and one Settings home (Settings > RAG thresholds) for every red/amber/green threshold of the product:
--   1. rag_colour(value, green, amber, direction): the one engine, 'green'|'amber'|'red'|'none'. 'higher' means a higher value is better
--      (green from green, amber from amber), 'lower' means a lower value is better (green at or below green, amber at or below amber).
--      A null value or threshold is 'none'.
--   2. rag_catalogue(): the closed list of threshold contexts, each {code, grp, label_en, label_ar, unit, min, max, direction,
--      default_green, default_amber}. The ten kpi_* rows mirror the KPI catalogue of dashboard_settings_catalogue() (read live, so the
--      two never drift); the rest are listed here.
--   3. The guarded setting `rag.thresholds` {code: {enabled, green, amber}}. rag_thresholds_json() is the full read (stored or suggested
--      numbers, enabled, version, updated_at/by); rag_contexts_resolved() is what consumers colour with: the stored numbers while a
--      context is enabled, the catalogue defaults otherwise. admin_save_rag_thresholds (the full-editor door: every context present)
--      and rag_thresholds_merge (the shared partial writer the adapter doors use) share one door shape with
--      admin_save_progress_rag: admin.settings edit for all regions, a reason, If-Match on the store version, one audit row
--      (default rag_thresholds_update) with before and after.
--   4. Carry-over: the store is seeded once from the thresholds that exist today (dashboard.progress_rag with its on/off flags,
--      dashboard.settings thresholds, contractors.performance pairs converted), so nothing is recoloured and nothing resets on deploy.
--      The risk context keeps its defaults (enabled off, the current bands).
--   5. The five existing implementations move onto the engine: sla_colour() becomes a rag_colour wrapper (same historic answers);
--      progress_rag_json()/admin_save_progress_rag() and contractor_perf_thresholds_json()/admin_set_contractor_perf_thresholds()
--      become adapters over the store (contracts, screens and audit action names unchanged; min_sample stays in
--      contractors.performance); dashboard_settings_json() overlays the KPI thresholds from the store and
--      admin_save_dashboard_settings keeps its contract (its thresholds part is routed into the store by a patch, one home, the
--      every-catalogue-KPI rule unchanged); the risk bands read the risk_matrix context in the API and the web (green = the low edge,
--      amber = the medium edge; high up to 16 and critical from 20 stay structural to the 5x5 matrix).
--   6. kpi_threshold alert rules point at the same thresholds: the rule's own `value` is now optional; a rule without it fires at the
--      KPI's shared green edge.
--   7. The health score bands are the health_score context: dashboard.health_bands is carried over once (enabled, same
--      numbers), health_bands_json()/admin_save_health_bands() become adapters over the store (contract and audit action
--      unchanged), and dash_sec_health bands the one health computation from rag_contexts_resolved(). The contractor
--      ranking bands are the contractor_ranking context. No second thresholds store remains editable.
-- No table, no permission-key or role change: one guarded settings key. The 17 functions named in section 7 get the standard 0113
-- grants (pmis_definer owns, PUBLIC revoked, pmis_app EXECUTE) - execution rights on the doors the app calls, no table access.
-- Every new context (site health, milestone, warehouse, contractor ranking) is off by default, so nothing changes on deploy; the carried
-- contexts (progress flags, stored KPI thresholds, contractor measures, health bands) keep their historic numbers and behaviour.

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The engine
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rag_colour(p_value numeric, p_green numeric, p_amber numeric, p_direction text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE
    WHEN p_value IS NULL OR p_green IS NULL OR p_amber IS NULL THEN 'none'
    WHEN p_direction = 'higher' THEN CASE WHEN p_value >= p_green THEN 'green' WHEN p_value >= p_amber THEN 'amber' ELSE 'red' END
    WHEN p_direction = 'lower'  THEN CASE WHEN p_value <= p_green THEN 'green' WHEN p_value <= p_amber THEN 'amber' ELSE 'red' END
    ELSE 'none' END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The catalogue of threshold contexts
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rag_catalogue() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'code', 'kpi_' || (e ->> 'code'), 'grp', 'kpi',
             'label_en', e ->> 'label_en', 'label_ar', e ->> 'label_ar',
             'unit', e ->> 'unit', 'min', 0, 'max', 100000,
             'direction', e ->> 'direction',
             'default_green', e -> 'default_green', 'default_amber', e -> 'default_amber'
           ) ORDER BY ord), '[]'::jsonb)
    FROM jsonb_array_elements(public.dashboard_settings_catalogue() -> 'kpis') WITH ORDINALITY AS t(e, ord)
  ) || '[
    {"code":"progress_spi","grp":"progress","label_en":"Progress vs plan index (SPI)","label_ar":"مؤشر التقدم مقابل الخطة (SPI)","unit":"index","min":0,"max":5,"direction":"higher","default_green":0.95,"default_amber":0.85},
    {"code":"progress_gap","grp":"progress","label_en":"Progress against plan (points)","label_ar":"التقدم مقابل الخطة (نقاط)","unit":"points","min":-100,"max":100,"direction":"higher","default_green":-2,"default_amber":-5},
    {"code":"progress_velocity","grp":"progress","label_en":"Weekly velocity (points per week)","label_ar":"السرعة الأسبوعية (نقاط في الأسبوع)","unit":"points_per_week","min":-100,"max":100,"direction":"higher","default_green":1.5,"default_amber":0.75},
    {"code":"contractor_snag_overdue_pct","grp":"contractors","label_en":"Contractors: overdue snags","label_ar":"المقاولون: الملاحظات المتأخرة","unit":"pct","min":0,"max":100,"direction":"lower","default_green":10,"default_amber":25},
    {"code":"contractor_snag_return_pct","grp":"contractors","label_en":"Contractors: returned snags","label_ar":"المقاولون: الملاحظات المعادة","unit":"pct","min":0,"max":100,"direction":"lower","default_green":20,"default_amber":40},
    {"code":"contractor_quality_fail_pct","grp":"contractors","label_en":"Contractors: failed quality inspections","label_ar":"المقاولون: فحوص الجودة الراسبة","unit":"pct","min":0,"max":100,"direction":"lower","default_green":10,"default_amber":20},
    {"code":"contractor_contract_expiry_days","grp":"contractors","label_en":"Contractors: days left to the contract end","label_ar":"المقاولون: الأيام المتبقية لنهاية العقد","unit":"days","min":0,"max":365,"direction":"higher","default_green":60,"default_amber":15},
    {"code":"risk_matrix","grp":"risk","label_en":"Risk matrix bands (low and medium edges)","label_ar":"نطاقات مصفوفة المخاطر (حدا المنخفض والمتوسط)","unit":"score","min":1,"max":16,"direction":"lower","default_green":4,"default_amber":9},
    {"code":"site_tasks_late_pct","grp":"site","label_en":"Site health: late tasks","label_ar":"صحة الموقع: المهام المتأخرة","unit":"pct","min":0,"max":100,"direction":"lower","default_green":5,"default_amber":10},
    {"code":"site_open_snags","grp":"site","label_en":"Site health: open snags","label_ar":"صحة الموقع: الملاحظات المفتوحة","unit":"count","min":0,"max":100000,"direction":"lower","default_green":0,"default_amber":3},
    {"code":"site_docs_missing_pct","grp":"site","label_en":"Site health: missing required documents","label_ar":"صحة الموقع: المستندات المطلوبة الناقصة","unit":"pct","min":0,"max":100,"direction":"lower","default_green":2,"default_amber":5},
    {"code":"site_sla_breach_pct","grp":"site","label_en":"Site health: SLA breaches of open tasks","label_ar":"صحة الموقع: تجاوزات SLA للمهام المفتوحة","unit":"pct","min":0,"max":100,"direction":"lower","default_green":5,"default_amber":10},
    {"code":"delay_risk","grp":"site","label_en":"Site delay risk score","label_ar":"درجة خطر التأخير في الموقع","unit":"score","min":1,"max":100,"direction":"lower","default_green":29,"default_amber":59},
    {"code":"milestone_late_days","grp":"milestone","label_en":"Milestone: days past the planned date","label_ar":"المعلم: الأيام بعد التاريخ المخطط","unit":"days","min":0,"max":3650,"direction":"lower","default_green":0,"default_amber":7},
    {"code":"warehouse_receive_rate","grp":"warehouse","label_en":"Warehouse: receipts naming a Procurement order","label_ar":"المستودع: سندات الاستلام المرتبطة بأمر مشتريات","unit":"pct","min":0,"max":100,"direction":"higher","default_green":90,"default_amber":75},
    {"code":"warehouse_stock_shortage_pct","grp":"warehouse","label_en":"Warehouse: items under the reorder point","label_ar":"المستودع: الأصناف تحت نقطة إعادة الطلب","unit":"pct","min":0,"max":100,"direction":"lower","default_green":2,"default_amber":5},
    {"code":"health_score","grp":"site","label_en":"Health score bands","label_ar":"نطاقات درجة الصحة","unit":"score","min":0,"max":100,"direction":"higher","default_green":85,"default_amber":70},
    {"code":"contractor_ranking","grp":"contractors","label_en":"Contractor ranking bands","label_ar":"نطاقات ترتيب المقاولين","unit":"score","min":0,"max":100,"direction":"higher","default_green":80,"default_amber":60}
  ]'::jsonb
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The store, its readers and its writers
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('rag.thresholds', '{}'::jsonb, 'ENG-19 (migration 4918): the RAG threshold contexts, one row per context {enabled, green, amber}. Read through rag_thresholds_json, changed only through admin_save_rag_thresholds / rag_thresholds_merge, audited.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TRIGGER b_settings_rag_thresholds BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'rag.thresholds') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_rag_thresholds_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'rag.thresholds' OR NEW.key = 'rag.thresholds') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_rag_thresholds_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'rag.thresholds') EXECUTE FUNCTION settings_guarded_keys();

-- The raw stored overrides {code: {enabled, green, amber}}.
CREATE OR REPLACE FUNCTION rag_thresholds_store() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT s.value FROM public.settings s WHERE s.key = 'rag.thresholds'), '{}'::jsonb)
$$;

-- The full read of the Settings screen: every context with its stored or suggested numbers, the enabled flag and the store version.
CREATE OR REPLACE FUNCTION rag_thresholds_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s record; items jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'rag.thresholds';
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'code', e ->> 'code', 'grp', e ->> 'grp', 'label_en', e ->> 'label_en', 'label_ar', e ->> 'label_ar', 'unit', e ->> 'unit',
           'min', e -> 'min', 'max', e -> 'max', 'direction', e ->> 'direction',
           'default_green', e -> 'default_green', 'default_amber', e -> 'default_amber',
           'enabled', coalesce((s.value -> (e ->> 'code') ->> 'enabled')::boolean, false),
           'green', coalesce(s.value -> (e ->> 'code') -> 'green', e -> 'default_green'),
           'amber', coalesce(s.value -> (e ->> 'code') -> 'amber', e -> 'default_amber'))
         ORDER BY ord), '[]'::jsonb)
    INTO items FROM jsonb_array_elements(public.rag_catalogue()) WITH ORDINALITY AS t(e, ord);
  RETURN jsonb_build_object(
    'items', items,
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

-- What consumers colour with: the stored numbers while a context is enabled, the catalogue defaults otherwise.
CREATE OR REPLACE FUNCTION rag_contexts_resolved() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'code', e ->> 'code', 'direction', e ->> 'direction',
           'enabled', coalesce((store.value -> (e ->> 'code') ->> 'enabled')::boolean, false),
           'green', CASE WHEN coalesce((store.value -> (e ->> 'code') ->> 'enabled')::boolean, false)
                         THEN coalesce(store.value -> (e ->> 'code') -> 'green', e -> 'default_green')
                         ELSE e -> 'default_green' END,
           'amber', CASE WHEN coalesce((store.value -> (e ->> 'code') ->> 'enabled')::boolean, false)
                         THEN coalesce(store.value -> (e ->> 'code') -> 'amber', e -> 'default_amber')
                         ELSE e -> 'default_amber' END)
         ORDER BY ord), '[]'::jsonb)
  FROM jsonb_array_elements(public.rag_catalogue()) WITH ORDINALITY AS t(e, ord),
       (SELECT public.rag_thresholds_store() AS value) store
$$;

-- The shared partial writer. Every door (the unified screen, the progress figures, the contractor measures, the dashboard KPI
-- thresholds) funnels here, so the checks, the version rule and the audit shape live once. p_audit NULL skips the audit row for a
-- door that writes its own (the contractor and the dashboard doors keep their historic audit actions).
CREATE OR REPLACE FUNCTION rag_thresholds_merge(p_items jsonb, p_reason text, p_version integer DEFAULT NULL, p_audit text DEFAULT 'rag_thresholds_update', p_api_keys jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; e jsonb; k text; it jsonb; g numeric; a numeric; dk text;
  -- p_api_keys maps a store key back to the caller's own vocabulary, so adapter doors report errors in the keys their client sent.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('rag.thresholds', '{}'::jsonb, 'ENG-19 (migration 4918): the RAG threshold contexts, one row per context {enabled, green, amber}. Read through rag_thresholds_json, changed only through admin_save_rag_thresholds / rag_thresholds_merge, audited.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'rag.thresholds' FOR UPDATE;
  cur := public.rag_thresholds_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/items', 'required', 'An object with one entry per context.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_items) LOOP
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.rag_catalogue()) c WHERE c ->> 'code' = k) THEN
      errs := errs || public.reg_err_item('/items/' || left(coalesce(p_api_keys ->> k, k), 60), 'unknown_key', 'Not one of the RAG threshold contexts.');
    END IF;
  END LOOP;
  FOR e IN SELECT c FROM jsonb_array_elements(public.rag_catalogue()) c LOOP
    k := e ->> 'code';
    dk := coalesce(p_api_keys ->> k, k);
    it := p_items -> k;
    IF it IS NULL THEN CONTINUE; END IF;
    IF jsonb_typeof(it) IS DISTINCT FROM 'object' OR jsonb_typeof(it -> 'enabled') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(it -> 'green') IS DISTINCT FROM 'number' OR jsonb_typeof(it -> 'amber') IS DISTINCT FROM 'number'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(it) kk WHERE kk NOT IN ('enabled', 'green', 'amber')) THEN
      errs := errs || public.reg_err_item('/items/' || dk, 'required', 'enabled (true or false), green and amber (numbers) are required.');
      CONTINUE;
    END IF;
    g := (it ->> 'green')::numeric;
    a := (it ->> 'amber')::numeric;
    IF g < (e ->> 'min')::numeric OR g > (e ->> 'max')::numeric OR a < (e ->> 'min')::numeric OR a > (e ->> 'max')::numeric THEN
      errs := errs || public.reg_err_item('/items/' || dk, 'invalid', 'Between ' || (e ->> 'min') || ' and ' || (e ->> 'max') || '.');
    ELSIF (e ->> 'direction') = 'higher' AND g < a THEN
      errs := errs || public.reg_err_item('/items/' || dk, 'invalid_order', 'For this figure green must not be below amber.');
    ELSIF (e ->> 'direction') = 'lower' AND g > a THEN
      errs := errs || public.reg_err_item('/items/' || dk, 'invalid_order', 'For this figure green must not be above amber.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.rag_thresholds_store();
  -- The version is the update time in whole seconds, so a save in the same second as the one before must still move it:
  -- the stamp steps at least one second past the previous one, and a stale If-Match can never pass twice.
  UPDATE public.settings
  SET value = value || p_items, updated_by = public.app_actor(),
      updated_at = greatest(clock_timestamp(), updated_at + interval '1 second')
  WHERE key = 'rag.thresholds';
  after := public.rag_thresholds_store();
  IF p_audit IS NOT NULL THEN
    -- Each door keeps its own audit entity: the adapter doors audit under the setting their screen has always named,
    -- the unified screen under the store itself.
    PERFORM public.log_audit_write(p_audit, 'setting',
      CASE p_audit
        WHEN 'progress_rag_update' THEN 'dashboard.progress_rag'
        WHEN 'health_bands_update' THEN 'dashboard.health_bands'
        ELSE 'rag.thresholds'
      END, before, after, btrim(p_reason));
  END IF;
  RETURN public.rag_thresholds_json();
END
$$;

-- The editor door of Settings > RAG thresholds: any non-empty subset of the catalogue contexts (partial saves).
CREATE OR REPLACE FUNCTION admin_save_rag_thresholds(p_items jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; e jsonb;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'object' OR p_items = '{}'::jsonb THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/items', 'required', 'An object with at least one context entry.')));
  END IF;
  -- a partial write is the feature: absent contexts keep their stored values (rag_thresholds_merge skips them).
  RETURN public.rag_thresholds_merge(p_items, p_reason, p_version, 'rag_thresholds_update');
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Carry-over: seed the store from the thresholds that exist today (idempotent, nothing recolours on deploy)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE cur jsonb; pr jsonb; ds jsonb; cp jsonb; seed jsonb := '{}'::jsonb; e jsonb; pair jsonb; mk text;
BEGIN
  cur := public.rag_thresholds_store();
  IF cur <> '{}'::jsonb THEN RETURN; END IF;
  SELECT s.value INTO pr FROM public.settings s WHERE s.key = 'dashboard.progress_rag';
  SELECT s.value INTO ds FROM public.settings s WHERE s.key = 'dashboard.settings';
  SELECT s.value INTO cp FROM public.settings s WHERE s.key = 'contractors.performance';
  -- the progress figures keep their saved numbers and on/off flags
  FOR e IN SELECT c FROM jsonb_array_elements(public.progress_rag_catalogue()) c LOOP
    seed := seed || jsonb_build_object((CASE WHEN left(e ->> 'code', 9) = 'progress_' THEN e ->> 'code' ELSE 'progress_' || (e ->> 'code') END), jsonb_build_object(
      'enabled', coalesce((pr -> (e ->> 'code') ->> 'enabled')::boolean, false),
      'green', coalesce(pr -> (e ->> 'code') -> 'green', e -> 'default_green'),
      'amber', coalesce(pr -> (e ->> 'code') -> 'amber', e -> 'default_amber')));
  END LOOP;
  -- the dashboard KPI thresholds, when stored
  FOR e IN SELECT c FROM jsonb_array_elements(public.dashboard_settings_catalogue() -> 'kpis') c LOOP
    IF jsonb_typeof(ds -> 'thresholds' -> (e ->> 'code')) = 'object' THEN
      seed := seed || jsonb_build_object('kpi_' || (e ->> 'code'), jsonb_build_object(
        'enabled', true,
        'green', ds -> 'thresholds' -> (e ->> 'code') -> 'green',
        'amber', ds -> 'thresholds' -> (e ->> 'code') -> 'amber'));
    END IF;
  END LOOP;
  -- the contractor measures: the old amber is the engine's green edge, the old red is the engine's amber edge
  FOREACH mk IN ARRAY ARRAY['snag_overdue_pct', 'snag_return_pct', 'quality_fail_pct', 'contract_expiry_days'] LOOP
    pair := cp -> mk;
    IF jsonb_typeof(pair) = 'object' AND jsonb_typeof(pair -> 'amber') = 'number' AND jsonb_typeof(pair -> 'red') = 'number' THEN
      seed := seed || jsonb_build_object('contractor_' || mk, jsonb_build_object(
        'enabled', true, 'green', pair -> 'amber', 'amber', pair -> 'red'));
    END IF;
  END LOOP;
  IF seed <> '{}'::jsonb THEN
    UPDATE public.settings SET value = seed WHERE key = 'rag.thresholds';
  END IF;
END $$;

-- The health bands carry over once, even when the store was already seeded
-- by an earlier deploy: while the health_score context is absent, the
-- dashboard.health_bands numbers land enabled, so nothing recolours. A
-- stored context (enabled or not) is never overwritten here.
DO $$
DECLARE hb jsonb;
BEGIN
  IF public.rag_thresholds_store() ? 'health_score' THEN RETURN; END IF;
  SELECT s.value INTO hb FROM public.settings s WHERE s.key = 'dashboard.health_bands';
  UPDATE public.settings
     SET value = value || jsonb_build_object('health_score', jsonb_build_object(
           'enabled', true,
           'green', coalesce((hb ->> 'green')::numeric, 85),
           'amber', coalesce((hb ->> 'amber')::numeric, 70)))
   WHERE key = 'rag.thresholds';
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The five migrations onto the engine
-- ---------------------------------------------------------------------------------------------------------------------

-- 5a. Task/kanban SLA colour: one wrapper, same historic answers (the thresholds stay per SLA rule, edited in Settings > Workflow).
CREATE OR REPLACE FUNCTION sla_colour(p_elapsed integer, p_min integer, p_max integer) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT public.rag_colour(p_elapsed::numeric, p_min::numeric, p_max::numeric, 'lower')
$$;

-- 5b. dashboard.progress_rag: the three figures are the progress_* contexts; the doors adapt, the contract is unchanged.
CREATE OR REPLACE FUNCTION progress_rag_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; items jsonb; store jsonb;
BEGIN
  store := public.rag_thresholds_store();
  SELECT updated_at, updated_by INTO s FROM public.settings WHERE key = 'rag.thresholds';
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'code', e ->> 'code', 'label_en', e ->> 'label_en', 'label_ar', e ->> 'label_ar', 'unit', e ->> 'unit',
           'min', e -> 'min', 'max', e -> 'max',
           'default_green', e -> 'default_green', 'default_amber', e -> 'default_amber',
           'enabled', coalesce((store -> ((CASE WHEN left(e ->> 'code', 9) = 'progress_' THEN e ->> 'code' ELSE 'progress_' || (e ->> 'code') END)) ->> 'enabled')::boolean, false),
           'green', coalesce(store -> ((CASE WHEN left(e ->> 'code', 9) = 'progress_' THEN e ->> 'code' ELSE 'progress_' || (e ->> 'code') END)) -> 'green', e -> 'default_green'),
           'amber', coalesce(store -> ((CASE WHEN left(e ->> 'code', 9) = 'progress_' THEN e ->> 'code' ELSE 'progress_' || (e ->> 'code') END)) -> 'amber', e -> 'default_amber'))
         ORDER BY ord), '[]'::jsonb)
    INTO items FROM jsonb_array_elements(public.progress_rag_catalogue()) WITH ORDINALITY AS t(e, ord);
  RETURN jsonb_build_object(
    'items', items,
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_progress_rag(p_items jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; e jsonb; mapped jsonb := '{}'::jsonb; api jsonb := '{}'::jsonb;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/items', 'required', 'An object with one entry per figure.')));
  END IF;
  FOR e IN SELECT c FROM jsonb_array_elements(public.progress_rag_catalogue()) c LOOP
    IF NOT (p_items ? (e ->> 'code')) THEN
      errs := errs || public.reg_err_item('/items/' || (e ->> 'code'), 'missing_key', 'Every figure is required.');
    ELSE
      mapped := mapped || jsonb_build_object((CASE WHEN left(e ->> 'code', 9) = 'progress_' THEN e ->> 'code' ELSE 'progress_' || (e ->> 'code') END), p_items -> (e ->> 'code'));
      api := api || jsonb_build_object((CASE WHEN left(e ->> 'code', 9) = 'progress_' THEN e ->> 'code' ELSE 'progress_' || (e ->> 'code') END), e ->> 'code');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM public.rag_thresholds_merge(mapped, p_reason, p_version, 'progress_rag_update', api);
  RETURN public.progress_rag_json();
END
$$;

-- 5b2. dashboard.health_bands: the health score bands are the health_score context; the doors adapt, the contract
-- (green, amber, version, updated_at/by; whole numbers, green above amber; audit action health_bands_update) is unchanged.
CREATE OR REPLACE FUNCTION health_bands_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; ctx jsonb;
BEGIN
  SELECT c INTO ctx FROM jsonb_array_elements(public.rag_contexts_resolved()) c WHERE c ->> 'code' = 'health_score';
  SELECT updated_at, updated_by INTO s FROM public.settings WHERE key = 'rag.thresholds';
  RETURN jsonb_build_object(
    'green', coalesce((ctx ->> 'green')::int, 85),
    'amber', coalesce((ctx ->> 'amber')::int, 70),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_health_bands(p_green integer, p_amber integer, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb;
BEGIN
  IF p_green IS NULL OR p_green < 1 OR p_green > 100 THEN
    errs := errs || public.reg_err_item('/green', 'invalid', 'A whole number from 1 to 100.');
  END IF;
  IF p_amber IS NULL OR p_amber < 0 OR p_amber > 99 THEN
    errs := errs || public.reg_err_item('/amber', 'invalid', 'A whole number from 0 to 99.');
  END IF;
  IF jsonb_array_length(errs) = 0 AND p_green <= p_amber THEN
    errs := errs || public.reg_err_item('/green', 'invalid_order', 'Green must be above amber.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM public.rag_thresholds_merge(
    jsonb_build_object('health_score', jsonb_build_object('enabled', true, 'green', p_green, 'amber', p_amber)),
    p_reason, p_version, 'health_bands_update');
  RETURN public.health_bands_json();
END
$$;

-- The one health computation (dash_sec_health, migration 0039) bands from
-- the health_score context of the one thresholds store, not from the old
-- dashboard.health_bands key. Patched in place; the anchor is the exact
-- calc_setting call of the only definition.
DO $$
DECLARE def text; anchor text := $a$public.calc_setting('dashboard.health_bands', '{"green":85,"amber":70}'::jsonb)$a$;
BEGIN
  def := pg_get_functiondef('public.dash_sec_health(date,boolean,integer[],boolean,jsonb,jsonb)'::regprocedure);
  IF position('rag_contexts_resolved' IN def) > 0 THEN RETURN; END IF;
  IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'dash_sec_health has no dashboard.health_bands anchor'; END IF;
  def := replace(def, anchor,
    $r$(SELECT jsonb_build_object('green', c -> 'green', 'amber', c -> 'amber') FROM jsonb_array_elements(public.rag_contexts_resolved()) c WHERE c ->> 'code' = 'health_score')$r$);
  EXECUTE def;
END $$;

-- 5c. contractors.performance: the four measures are the contractor_* contexts; min_sample stays in the old key. The version
-- covers both stores, so a change through either door is seen by the other's readers.
CREATE OR REPLACE FUNCTION contractor_perf_version() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT ('x' || substr(md5(s.value::text || '|' || extract(epoch FROM s.updated_at)::text), 1, 7))::bit(28)::int
                   FROM public.settings s WHERE s.key = 'contractors.performance'), 0)
         + public.settings_etag('rag.thresholds')
$$;

CREATE OR REPLACE FUNCTION contractor_perf_thresholds_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; res jsonb; m jsonb; rag_up timestamptz; rag_by uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'contractors.performance';
  SELECT x.updated_at, x.updated_by INTO rag_up, rag_by FROM public.settings x WHERE x.key = 'rag.thresholds';
  res := (SELECT coalesce(jsonb_object_agg(c ->> 'code', c), '{}'::jsonb) FROM jsonb_array_elements(public.rag_contexts_resolved()) c WHERE c ->> 'code' LIKE 'contractor\_%');
  m := jsonb_build_object(
    'min_sample', coalesce((s.value ->> 'min_sample')::int, 3),
    'snag_overdue_pct', jsonb_build_object('amber', res -> 'contractor_snag_overdue_pct' -> 'green', 'red', res -> 'contractor_snag_overdue_pct' -> 'amber'),
    'snag_return_pct', jsonb_build_object('amber', res -> 'contractor_snag_return_pct' -> 'green', 'red', res -> 'contractor_snag_return_pct' -> 'amber'),
    'quality_fail_pct', jsonb_build_object('amber', res -> 'contractor_quality_fail_pct' -> 'green', 'red', res -> 'contractor_quality_fail_pct' -> 'amber'),
    'contract_expiry_days', jsonb_build_object('amber', res -> 'contractor_contract_expiry_days' -> 'green', 'red', res -> 'contractor_contract_expiry_days' -> 'amber'));
  RETURN jsonb_build_object('thresholds', m,
    'updated_at', greatest(s.updated_at, rag_up),
    'updated_by', coalesce(rag_by, s.updated_by),
    'version', public.contractor_perf_version(),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_contractor_perf_thresholds(p_thresholds jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; k text; v jsonb; ms numeric; a numeric; r numeric; items jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_thresholds IS NULL OR jsonb_typeof(p_thresholds) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/thresholds', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_thresholds) LOOP
    IF k NOT IN ('min_sample', 'snag_overdue_pct', 'snag_return_pct', 'quality_fail_pct', 'contract_expiry_days') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/thresholds/' || left(k, 40), 'unknown_key', 'Unknown key.')));
    END IF;
  END LOOP;
  -- the least sample: a whole number from 1 to 100
  IF jsonb_typeof(p_thresholds -> 'min_sample') IS DISTINCT FROM 'number' OR (p_thresholds ->> 'min_sample') !~ '^[0-9]{1,3}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/thresholds/min_sample', 'out_of_range', 'A whole number from 1 to 100.')));
  END IF;
  ms := (p_thresholds ->> 'min_sample')::numeric;
  IF ms < 1 OR ms > 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/thresholds/min_sample', 'out_of_range', 'A whole number from 1 to 100.')));
  END IF;
  FOREACH k IN ARRAY ARRAY['snag_overdue_pct', 'snag_return_pct', 'quality_fail_pct', 'contract_expiry_days'] LOOP
    v := p_thresholds -> k;
    IF jsonb_typeof(v) IS DISTINCT FROM 'object'
       OR jsonb_typeof(v -> 'amber') IS DISTINCT FROM 'number' OR jsonb_typeof(v -> 'red') IS DISTINCT FROM 'number'
       OR (v ->> 'amber') !~ '^[0-9]{1,3}$' OR (v ->> 'red') !~ '^[0-9]{1,3}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/thresholds/' || k, 'invalid', 'An object with whole numbers amber and red, from 0 to 365.')));
    END IF;
    a := (v ->> 'amber')::numeric; r := (v ->> 'red')::numeric;
    IF a > 365 OR r > 365 OR (k <> 'contract_expiry_days' AND (a > 100 OR r > 100)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/thresholds/' || k, 'out_of_range', 'A percentage is from 0 to 100, days from 0 to 365.')));
    END IF;
    -- a percentage turns red above amber; the days left turn red below amber
    IF (k <> 'contract_expiry_days' AND r < a) OR (k = 'contract_expiry_days' AND r > a) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/thresholds/' || k, 'order',
        CASE WHEN k = 'contract_expiry_days' THEN 'Red must not be more than amber.' ELSE 'Red must not be less than amber.' END)));
    END IF;
    -- the old amber is the engine's green edge, the old red is the engine's amber edge
    items := items || jsonb_build_object('contractor_' || k, jsonb_build_object('enabled', true, 'green', a::integer, 'amber', r::integer));
  END LOOP;
  PERFORM 1 FROM public.settings WHERE key = 'contractors.performance' FOR UPDATE;
  cur := public.contractor_perf_thresholds_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur -> 'thresholds') = jsonb_build_object(
       'min_sample', ms::integer,
       'snag_overdue_pct', p_thresholds -> 'snag_overdue_pct', 'snag_return_pct', p_thresholds -> 'snag_return_pct',
       'quality_fail_pct', p_thresholds -> 'quality_fail_pct', 'contract_expiry_days', p_thresholds -> 'contract_expiry_days') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The thresholds are already these.'));
  END IF;
  UPDATE public.settings
  SET value = jsonb_build_object('min_sample', ms::integer), updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'contractors.performance';
  PERFORM public.rag_thresholds_merge(items, p_reason, NULL, NULL);
  res := public.contractor_perf_thresholds_json();
  PERFORM public.log_audit_write('contractor_performance_thresholds_update', 'setting', 'contractors.performance',
    jsonb_build_object('thresholds', cur -> 'thresholds', 'updated_at', cur -> 'updated_at', 'updated_by', cur -> 'updated_by'),
    jsonb_build_object('thresholds', res -> 'thresholds', 'updated_at', res -> 'updated_at', 'updated_by', res -> 'updated_by'), btrim(p_reason));
  RETURN res;
END $$;

-- 5d. The dashboard KPI thresholds read from the store (the writer of 0108/0113 routes them into it by the patch below).
CREATE OR REPLACE FUNCTION dashboard_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  c jsonb := public.dashboard_settings_cfg();
  cat jsonb := public.dashboard_settings_catalogue();
  res jsonb := public.rag_contexts_resolved();
  th jsonb;
  tabs jsonb := '{}'::jsonb;
  tb text;
BEGIN
  SELECT coalesce(jsonb_object_agg(e ->> 'code', coalesce(
           (SELECT jsonb_build_object('green', r -> 'green', 'amber', r -> 'amber')
            FROM jsonb_array_elements(res) r WHERE r ->> 'code' = 'kpi_' || (e ->> 'code')),
           jsonb_build_object('green', e -> 'default_green', 'amber', e -> 'default_amber'))), '{}'::jsonb)
    INTO th FROM jsonb_array_elements(cat -> 'kpis') e;
  FOREACH tb IN ARRAY ARRAY['pmo', 'cw', 'te'] LOOP
    tabs := tabs || jsonb_build_object(tb, coalesce(c -> 'tabs' -> tb, '{"order":[],"hidden":[]}'::jsonb));
  END LOOP;
  RETURN jsonb_build_object(
    'version', coalesce((c ->> 'version')::int, 0),
    'targets', coalesce(c -> 'targets', '{"sites_per_batch":null,"monthly_on_air":null}'::jsonb),
    'thresholds', th,
    'tabs', tabs,
    'stale_idle_days', coalesce((c ->> 'stale_idle_days')::int, 2),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'dashboard.settings'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'dashboard.settings'),
    'catalogue', cat);
END
$$;

-- The validated KPI thresholds of a dashboard settings save are routed into the store (one home; the audit keeps covering the
-- whole dashboard config). Patched in place, idempotent.
DO $$
DECLARE def text; needle text; cnt int;
BEGIN
  def := pg_get_functiondef('public.admin_save_dashboard_settings(jsonb,text,integer)'::regprocedure);
  IF position('rag_thresholds_merge' IN def) = 0 THEN
    needle := E'  after := public.dashboard_settings_json();\n  PERFORM public.log_audit_write(''dashboard_settings_update'', ''setting'', ''dashboard.settings'', before,';
    cnt := (length(def) - length(replace(def, needle, ''))) / length(needle);
    IF cnt <> 1 THEN RAISE EXCEPTION 'admin_save_dashboard_settings: the audit anchor is there % times, expected 1', cnt; END IF;
    def := replace(def, needle,
      E'  PERFORM public.rag_thresholds_merge((SELECT coalesce(jsonb_object_agg(''kpi_'' || (e ->> ''code''), jsonb_build_object(''enabled'', true, ''green'', (p_config -> ''thresholds'' -> (e ->> ''code'')) -> ''green'', ''amber'', (p_config -> ''thresholds'' -> (e ->> ''code'')) -> ''amber'')), ''{}''::jsonb) FROM jsonb_array_elements(cat -> ''kpis'') e), p_reason, NULL, NULL);\n' || needle);
    EXECUTE def;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. kpi_threshold alert rules point at the same thresholds: the rule's own value is optional; without it the rule fires at
--    the KPI's shared green edge. (alert_rules_kpi_run is redefined from its only definition, 0348; alert_rule_params_errs
--    is patched in place like every kind since 0348 does.)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION alert_rules_kpi_run(p_values jsonb, p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d date := coalesce(p_day, public.cal_today());
  cat jsonb := public.dashboard_settings_catalogue() -> 'kpis';
  res jsonb := public.rag_contexts_resolved();
  r public.alert_rules; k jsonb; v numeric; th numeric; vs text; ts text; hit boolean;
  n integer := 0; t_en text; t_ar text; b_en text; b_ar text;
BEGIN
  -- 4918: the daily alert-rules job (job_name of the signed session context) or a System Admin; no other caller fires the rules
  IF nullif(public.app_ctx_get('job_name'), '') IS NULL AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION 'alert_rules_kpi_run: the alert-rules job or a System Admin required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_values IS NULL OR jsonb_typeof(p_values) <> 'object' THEN RETURN 0; END IF;
  FOR r IN SELECT * FROM public.alert_rules x WHERE x.enabled AND x.kind = 'kpi_threshold' ORDER BY x.code LOOP
    SELECT e INTO k FROM jsonb_array_elements(cat) e WHERE e ->> 'code' = r.params ->> 'kpi';
    IF k IS NULL THEN CONTINUE; END IF;
    IF jsonb_typeof(p_values -> (r.params ->> 'kpi')) IS DISTINCT FROM 'number' THEN CONTINUE; END IF;
    v := (p_values ->> (r.params ->> 'kpi'))::numeric;
    IF jsonb_typeof(r.params -> 'value') = 'number' THEN
      th := (r.params ->> 'value')::numeric;
      ts := r.params ->> 'value';
    ELSE
      SELECT (x ->> 'green')::numeric INTO th FROM jsonb_array_elements(res) x WHERE x ->> 'code' = 'kpi_' || (r.params ->> 'kpi');
      IF th IS NULL THEN CONTINUE; END IF;
      ts := to_char(th, 'FM999999990.######');
    END IF;
    hit := (r.params ->> 'op' = 'above' AND v > th) OR (r.params ->> 'op' = 'below' AND v < th);
    IF NOT hit THEN CONTINUE; END IF;
    vs := p_values ->> (r.params ->> 'kpi');   -- the exact text the job computed (to_char with # rounds)
    t_en := replace(replace(replace(r.title_en, '{{kpi}}', k ->> 'label_en'), '{{value}}', vs), '{{threshold}}', ts);
    t_ar := replace(replace(replace(r.title_ar, '{{kpi}}', coalesce(k ->> 'label_ar', k ->> 'label_en')), '{{value}}', vs), '{{threshold}}', ts);
    b_en := replace(replace(replace(r.body_en, '{{kpi}}', k ->> 'label_en'), '{{value}}', vs), '{{threshold}}', ts);
    b_ar := replace(replace(replace(r.body_ar, '{{kpi}}', coalesce(k ->> 'label_ar', k ->> 'label_en')), '{{value}}', vs), '{{threshold}}', ts);
    n := n + public.alert_rule_notify(r.id, 'day:' || d::text, r.params ->> 'kpi', NULL,
              jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
              coalesce(r.link, '/dashboard'), 'dashboard');
  END LOOP;
  RETURN n;
END $$;

DO $$
DECLARE def text; needle text; cnt int;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('or left empty to follow the shared RAG threshold' IN def) = 0 THEN
    needle := E'    IF jsonb_typeof(p_params -> ''value'') IS DISTINCT FROM ''number''\n       OR (p_params ->> ''value'')::numeric < 0 OR (p_params ->> ''value'')::numeric > 100000 THEN\n      errs := errs || jsonb_build_object(''path'', ''/params/value'', ''code'', ''invalid'', ''message'', ''A number from 0 to 100000, in the unit of the KPI.'');\n    END IF;';
    cnt := (length(def) - length(replace(def, needle, ''))) / length(needle);
    IF cnt <> 1 THEN RAISE EXCEPTION 'alert_rule_params_errs: the kpi_threshold value check is there % times, expected 1', cnt; END IF;
    def := replace(def, needle,
      E'    IF p_params ? ''value'' AND (jsonb_typeof(p_params -> ''value'') IS DISTINCT FROM ''number''\n       OR (p_params ->> ''value'')::numeric < 0 OR (p_params ->> ''value'')::numeric > 100000) THEN\n      errs := errs || jsonb_build_object(''path'', ''/params/value'', ''code'', ''invalid'', ''message'', ''A number from 0 to 100000, or left empty to follow the shared RAG threshold.'');\n    END IF;');
    EXECUTE def;
  END IF;
END $$;


-- ---------------------------------------------------------------------------------------------------------------------
-- ENG-19 consumer: the milestone lateness of the pipeline (dash_sec_milestones gains avg_overdue_days_open; redefined from
-- the full 0039 text, its only definition, with the one aggregate and the one output field added)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION dash_sec_milestones(p_ref date, p_stream text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out_ jsonb;
BEGIN
  WITH wfs AS (
    SELECT wf AS id FROM _dsite UNION SELECT id FROM (SELECT id FROM public.workflow_definitions WHERE status = 'published' ORDER BY version DESC LIMIT 1) l
  ), names AS (
    SELECT DISTINCT ON (sd.code) sd.code, sd.name_en, sd.name_ar, sd.seq, sd.stream_code, sd.counts_in_project_status
    FROM public.stage_definitions sd JOIN public.workflow_definitions wd ON wd.id = sd.workflow_id
    WHERE sd.workflow_id IN (SELECT id FROM wfs) AND sd.is_active AND (p_stream IS NULL OR sd.stream_code = p_stream)
    ORDER BY sd.code, wd.version DESC
  ), m AS (
    SELECT m.code, m.state, m.d, m.base, m.var_wd, m.gate_open, m.blocked FROM _dms m JOIN _dsite s ON s.id = m.site_id WHERE NOT s.cancelled
  ), agg AS (
    SELECT code,
      count(*) FILTER (WHERE state <> 'na') AS applicable, count(*) FILTER (WHERE state = 'na') AS na, count(*) FILTER (WHERE state = 'done') AS done,
      count(*) FILTER (WHERE state = 'open' AND gate_open AND NOT blocked) AS in_work, count(*) FILTER (WHERE state = 'open' AND NOT gate_open) AS waiting,
      count(*) FILTER (WHERE state = 'open' AND blocked) AS blocked,
      count(*) FILTER (WHERE state <> 'na' AND base IS NOT NULL AND base <= p_ref) AS plan,
      count(*) FILTER (WHERE state <> 'na' AND base IS NULL) AS baseline_missing,
      count(*) FILTER (WHERE state = 'open' AND base < p_ref) AS overdue_open,
      count(*) FILTER (WHERE state = 'done' AND base IS NOT NULL AND d > base) AS achieved_late,
      count(*) FILTER (WHERE state = 'done' AND base IS NOT NULL AND d <= base) AS on_time,
      avg(var_wd) FILTER (WHERE state = 'done' AND base IS NOT NULL) AS avg_variance,
      avg(var_wd) FILTER (WHERE state = 'done' AND base IS NOT NULL AND d > base) AS avg_delay,
      -- ENG-19 (4918): the mean calendar days past the planned date of the open sites past it, for the milestone RAG context
      avg(p_ref - base) FILTER (WHERE state = 'open' AND base < p_ref) AS avg_overdue_days_open
    FROM m GROUP BY code
  ), gates AS (
    SELECT DISTINCT ON (g.to_code) g.to_code AS code, g.link_code, g.name_en, g.name_ar
    FROM public.phase_gate_rules g JOIN public.workflow_definitions wd ON wd.id = g.workflow_id
    WHERE g.workflow_id IN (SELECT id FROM wfs) AND g.is_active ORDER BY g.to_code, wd.version DESC
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'code', n.code, 'name_en', n.name_en, 'name_ar', n.name_ar, 'order', n.seq, 'stream_code', n.stream_code, 'counts_in_project_status', n.counts_in_project_status,
      'sites_total', coalesce(a.applicable, 0), 'completed', coalesce(a.done, 0), 'in_progress', coalesce(a.in_work, 0), 'late', coalesce(a.overdue_open, 0),
      'not_started', coalesce(a.waiting, 0), 'not_applicable', coalesce(a.na, 0), 'blocked', coalesce(a.blocked, 0),
      'completed_pct', CASE WHEN coalesce(a.applicable, 0) > 0 THEN round(a.done * 100.0 / a.applicable, 2) ELSE 0 END,
      'plan', coalesce(a.plan, 0), 'vs_plan', coalesce(a.done, 0) - coalesce(a.plan, 0), 'baseline_missing', coalesce(a.baseline_missing, 0),
      'overdue_open', coalesce(a.overdue_open, 0), 'achieved_late', coalesce(a.achieved_late, 0), 'on_time', coalesce(a.on_time, 0),
      'avg_variance_wd', round(a.avg_variance, 2), 'avg_delay_wd', round(a.avg_delay, 2), 'avg_working_days', round(a.avg_variance, 2),
      'avg_overdue_days_open', round(a.avg_overdue_days_open, 1),
      'gate', CASE WHEN g.link_code IS NULL THEN NULL ELSE jsonb_build_object('code', g.link_code, 'name_en', g.name_en, 'name_ar', g.name_ar) END
    ) ORDER BY n.seq), '[]'::jsonb)
  INTO out_ FROM names n LEFT JOIN agg a ON a.code = n.code LEFT JOIN gates g ON g.code = n.code;
  RETURN out_;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Owners and grants (the 0113 pattern)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'rag_colour(numeric,numeric,numeric,text)', 'rag_catalogue()', 'rag_thresholds_store()', 'rag_thresholds_json()',
    'rag_contexts_resolved()', 'rag_thresholds_merge(jsonb,text,integer,text,jsonb)', 'admin_save_rag_thresholds(jsonb,text,integer)',
    'sla_colour(integer,integer,integer)', 'progress_rag_json()', 'admin_save_progress_rag(jsonb,text,integer)',
    'health_bands_json()', 'admin_save_health_bands(integer,integer,text,integer)',
    'contractor_perf_version()', 'contractor_perf_thresholds_json()', 'admin_set_contractor_perf_thresholds(jsonb,text,integer)',
    'dashboard_settings_json()', 'alert_rules_kpi_run(jsonb,date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'rag_colour(numeric,numeric,numeric,text)', 'rag_catalogue()', 'rag_thresholds_store()', 'rag_thresholds_json()',
      'rag_contexts_resolved()', 'rag_thresholds_merge(jsonb,text,integer,text,jsonb)', 'admin_save_rag_thresholds(jsonb,text,integer)',
      'sla_colour(integer,integer,integer)', 'progress_rag_json()', 'admin_save_progress_rag(jsonb,text,integer)',
    'health_bands_json()', 'admin_save_health_bands(integer,integer,text,integer)',
      'contractor_perf_version()', 'contractor_perf_thresholds_json()', 'admin_set_contractor_perf_thresholds(jsonb,text,integer)',
      'dashboard_settings_json()', 'alert_rules_kpi_run(jsonb,date)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- ENG-19 warehouse consumer: wh_stock_summary (only definition 0885; nothing patches it later) gains the figures the
-- warehouse_receive_rate and warehouse_stock_shortage_pct contexts colour: the share of the period's receipts that name a
-- Procurement order, and the share of the reorder-limited items that sit at or under their limit. Same output plus the new
-- keys; the grants and the owner carry over. The API colours the totals (ragColour, src/common/rag.ts); the database stays neutral.
CREATE OR REPLACE FUNCTION wh_stock_summary(p_from date, p_to date, p_regions integer[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out_ jsonb; d_to date := coalesce(p_to, public.cal_today()); d_from date := coalesce(p_from, public.cal_today() - 29);
BEGIN
  IF d_from > d_to THEN
    PERFORM public.sv_fail('validation_failed', 'The period starts after it ends.', '{"errors":[{"path":"/from","code":"invalid_range"}]}');
  END IF;
  WITH fl AS (
    SELECT i.item_group AS grp, m.kind, m.region_id, li.qty
    FROM public.wh_movement_lines li JOIN public.wh_movements m ON m.id = li.movement_id AND m.status = 'posted'
    JOIN public.warehouse_items i ON i.id = li.item_id
    WHERE m.kind IN ('receipt', 'issue', 'return') AND (m.posted_at AT TIME ZONE 'Africa/Tripoli')::date BETWEEN d_from AND d_to
      AND (m.kind = 'receipt' OR p_regions IS NULL OR m.region_id = ANY (p_regions))
  ), rc AS (
    -- ENG-19 (0.15.4918): the receipts of the period and how many of them name a Procurement order (the document record of
    -- the movement carries procurement_order_id, 0181/0320). Receipts are central, so p_regions does not limit them (as with received).
    SELECT count(*)::int AS receipts,
           count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.register_records rr
                                          WHERE rr.entity_id = m.entity_id AND rr.is_current
                                            AND rr.data ->> 'procurement_order_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-'))::int AS ordered_receipts
    FROM public.wh_movements m
    WHERE m.kind = 'receipt' AND m.status = 'posted' AND (m.posted_at AT TIME ZONE 'Africa/Tripoli')::date BETWEEN d_from AND d_to
  ), ul AS (
    -- The items under their reorder limit (warehouse_reorder_limits, 0413): monitored = the items with a limit, under_reorder = at or under it.
    SELECT i.item_group AS grp, count(*)::int AS monitored,
           count(*) FILTER (WHERE s.available <= l.reorder_level)::int AS under_reorder
    FROM public.warehouse_reorder_limits l
    JOIN public.warehouse_items i ON i.id = l.item_id
    JOIN public.wh_stock_levels(NULL, NULL) s ON s.item_id = l.item_id
    GROUP BY i.item_group
  ), sl AS (
    SELECT i.item_group AS grp, count(*) AS items, count(DISTINCT i.unit) FILTER (WHERE i.unit IS NOT NULL) AS units,
           sum(s.on_hand) AS on_hand, sum(s.reserved) AS reserved, sum(s.available) AS available
    FROM public.warehouse_items i JOIN public.wh_stock_levels(NULL, NULL) s ON s.item_id = i.id GROUP BY i.item_group
  ), g AS (
    SELECT sl.grp, sl.items, sl.units, sl.on_hand, sl.reserved, sl.available,
      coalesce((SELECT sum(qty) FROM fl WHERE fl.grp = sl.grp AND fl.kind = 'receipt'), 0) AS received,
      coalesce((SELECT sum(qty) FROM fl WHERE fl.grp = sl.grp AND fl.kind = 'issue'), 0) AS issued,
      coalesce((SELECT sum(qty) FROM fl WHERE fl.grp = sl.grp AND fl.kind = 'return'), 0) AS returned,
      coalesce(ul.monitored, 0) AS monitored, coalesce(ul.under_reorder, 0) AS under_reorder
    FROM sl LEFT JOIN ul ON ul.grp = sl.grp
  ), r AS (
    SELECT fl.grp, fl.region_id, sum(fl.qty) FILTER (WHERE fl.kind = 'issue') AS issued, sum(fl.qty) FILTER (WHERE fl.kind = 'return') AS returned
    FROM fl WHERE fl.kind IN ('issue', 'return') AND fl.region_id IS NOT NULL GROUP BY fl.grp, fl.region_id
  )
  SELECT jsonb_build_object('from', d_from, 'to', d_to,
    'totals', jsonb_build_object('received', coalesce(sum(g.received), 0)::float8, 'issued', coalesce(sum(g.issued), 0)::float8, 'returned', coalesce(sum(g.returned), 0)::float8,
      'on_hand', coalesce(sum(g.on_hand), 0)::float8, 'reserved', coalesce(sum(g.reserved), 0)::float8, 'available', coalesce(sum(g.available), 0)::float8,
      'receipts', max(rc.receipts), 'ordered_receipts', max(rc.ordered_receipts),
      'receive_rate', (CASE WHEN max(rc.receipts) > 0 THEN round(100.0 * max(rc.ordered_receipts) / max(rc.receipts), 1) END)::float8,
      'monitored', coalesce(sum(g.monitored), 0)::int, 'under_reorder', coalesce(sum(g.under_reorder), 0)::int,
      'shortage_pct', (CASE WHEN sum(g.monitored) > 0 THEN round(100.0 * sum(g.under_reorder) / sum(g.monitored), 1) END)::float8),
    'groups', coalesce(jsonb_agg(jsonb_build_object('group', g.grp, 'items', g.items, 'mixed_units', g.units > 1,
      'received', g.received::float8, 'issued', g.issued::float8, 'returned', g.returned::float8,
      'on_hand', g.on_hand::float8, 'reserved', g.reserved::float8, 'available', g.available::float8,
        'monitored', g.monitored, 'under_reorder', g.under_reorder,
        'shortage_pct', (CASE WHEN g.monitored > 0 THEN round(100.0 * g.under_reorder / g.monitored, 1) END)::float8,
      'by_region', coalesce((SELECT jsonb_agg(jsonb_build_object('region_id', r.region_id, 'issued', coalesce(r.issued, 0)::float8, 'returned', coalesce(r.returned, 0)::float8)
                                ORDER BY r.region_id) FROM r WHERE r.grp = g.grp), '[]'::jsonb)) ORDER BY g.grp), '[]'::jsonb))
  INTO out_ FROM g, rc;
  RETURN out_;
END $$;
