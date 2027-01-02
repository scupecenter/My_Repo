-- 999629_rel_tail_qr_mapping_parity: REL-17/18/20/25 tail on
-- feat/rel-17-25-relations-closure (#4537).
--   * REL-17: 'asset' joins QR labels end to end. 12810 widened the
--     qr_labels CHECK only where the table already existed; byte order
--     runs 999629 (and 12810) before 999685 creates qr_labels on a fresh
--     install, so rel_tail_bind() re-applies the widened CHECK and the
--     qr_entity_info asset branch at API boot (EntityRelatedService)
--     and at the end of this migration on upgrade installs. The asset
--     branch is existence-guarded: assets land with the O&M carriers.
--   * REL-18: rel_link_mapping_queue() lists unresolved reference-like
--     text values with exact-code candidates (suggestions only, no
--     value is guessed or rewritten); rel_register_links_reenforce()
--     re-runs the orphan-free enforce switch after mapping, with counts.
--   * REL-25: engine_family_parity() proves union counts against the
--     five family tables and reports the steering unions; the physical
--     per-family table merge stays one release per family at a merged
--     base with row-count proof, not faked here. Steering votes and
--     meetings gain origin-tagged union views beside committees.
--   * REL-20: no new delete path; void/RESTRICT from 12813 stand, and
--     the O&M delete buttons live in the O&M carriers, not main.
-- Mirror: db/sql/999629_rel_tail_qr_mapping_parity.sql (byte-identical).
-- No stored body is patched by text anchor; counts are read live.
SELECT set_config('app.region_ids', '*', true);
-- rel_tail_bind runs as sham_definer and installs views by DDL; CREATE on
-- the schema is the one privilege that DDL needs.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT CREATE ON SCHEMA public TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT CREATE ON SCHEMA public TO pmis_definer;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.rel_tail_bind() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $bind$
DECLARE bound jsonb := '[]'::jsonb; c text; src text;
BEGIN
  IF to_regclass('public.qr_labels') IS NOT NULL THEN
    FOR c IN
      SELECT conname FROM pg_constraint
       WHERE conrelid = 'public.qr_labels'::regclass AND contype = 'c'
         AND pg_get_constraintdef(oid) LIKE '%entity_type%'
         AND pg_get_constraintdef(oid) NOT LIKE '%''asset''%'
    LOOP
      EXECUTE format('ALTER TABLE public.qr_labels DROP CONSTRAINT %I', c);
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conrelid = 'public.qr_labels'::regclass
                      AND conname = 'qr_labels_entity_type_check') THEN
      ALTER TABLE public.qr_labels ADD CONSTRAINT qr_labels_entity_type_check
        CHECK (entity_type IN ('site','warehouse_lot','warehouse_serial','tools_equipment',
                               'vehicle','as_built','deliverables','asset'));
      bound := bound || '"qr_asset_check"'::jsonb;
    END IF;
  END IF;
  IF to_regprocedure('public.qr_entity_info(text,text)') IS NOT NULL THEN
    SELECT p.prosrc INTO src
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'qr_entity_info';
    IF src IS NULL OR position('999629 asset branch' IN src) = 0 THEN
      EXECUTE $qrddl$
CREATE OR REPLACE FUNCTION public.qr_entity_info(p_type text, p_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  IF p_id IS NULL OR p_id !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RETURN NULL;
  END IF;
  IF p_type = 'site' THEN
    SELECT jsonb_build_object('entity_type', 'site', 'entity_id', s.id::text, 'code', s.site_code,
      'name', s.name, 'name_ar', s.name_ar, 'project_id', s.project_id, 'site_id', s.id,
      'region_id', s.region_id, 'module', 'sites', 'assigned_party_id', NULL,
      'target_path', '/sites/' || s.id::text)
    INTO r FROM public.sites s WHERE s.id = p_id::uuid;
  ELSIF p_type = 'warehouse_lot' THEN
    SELECT jsonb_build_object('entity_type', 'warehouse_lot', 'entity_id', lo.id::text,
      'code', i.item_code || ' / ' || lo.lot_no, 'name', i.name, 'name_ar', NULL,
      'project_id', s.project_id, 'site_id', m.site_id, 'region_id', m.region_id,
      'module', 'warehouse', 'assigned_party_id', NULL, 'target_path', '/warehouse')
    INTO r FROM public.wh_movement_lots lo
      JOIN public.warehouse_items i ON i.id = lo.item_id
      JOIN public.wh_movements m ON m.id = lo.movement_id
      LEFT JOIN public.sites s ON s.id = m.site_id
     WHERE lo.id = p_id::uuid;
  ELSIF p_type = 'warehouse_serial' THEN
    SELECT jsonb_build_object('entity_type', 'warehouse_serial', 'entity_id', ws.id::text,
      'code', ws.serial_no, 'name', i.name, 'name_ar', NULL,
      'project_id', s.project_id, 'site_id', ws.site_id, 'region_id', ws.region_id,
      'module', 'warehouse', 'assigned_party_id', NULL, 'target_path', '/warehouse')
    INTO r FROM public.warehouse_serials ws
      JOIN public.warehouse_items i ON i.id = ws.item_id
      LEFT JOIN public.sites s ON s.id = ws.site_id
     WHERE ws.id = p_id::uuid;
  ELSIF p_type IN ('tools_equipment', 'as_built', 'deliverables', 'vehicle') THEN
    SELECT jsonb_build_object('entity_type', p_type, 'entity_id', rr.entity_id::text,
      'code', coalesce(nullif(rr.data ->> 'equipment_no', ''), nullif(rr.data ->> 'plate_no', ''),
                       nullif(rr.data ->> 'code', ''), nullif(rr.data ->> 'reference', ''), rr.entity_id::text),
      'name', coalesce(nullif(rr.data ->> 'name', ''), nullif(rr.data ->> 'title', ''), nullif(rr.data ->> 'model', '')),
      'name_ar', nullif(rr.data ->> 'name_ar', ''),
      'project_id', s.project_id, 'site_id', rr.site_id, 'region_id', rr.region_id,
      'module', CASE WHEN p_type = 'vehicle' THEN 'car_dispatcher' ELSE p_type END,
      'assigned_party_id', rr.external_party_id,
      'target_path', '/registers/' || rr.register_key || '?record=' || rr.entity_id::text)
    INTO r FROM public.register_records rr
      LEFT JOIN public.sites s ON s.id = rr.site_id
     WHERE rr.is_current AND rr.state <> 'voided'
       AND rr.register_key = CASE WHEN p_type = 'vehicle' THEN 'car_dispatcher' ELSE p_type END
       AND (p_type <> 'vehicle' OR rr.record_type = 'vehicle')
       AND (rr.id = p_id::uuid OR rr.entity_id = p_id::uuid)
     ORDER BY rr.version_no DESC LIMIT 1;
  ELSIF p_type = 'asset' THEN
    -- 999629 asset branch (REL-17): assets land with the O&M carriers;
    -- until then the kind answers NULL, never an error. Code/name only.
    IF to_regclass('public.assets') IS NOT NULL THEN
      EXECUTE $asset$
        SELECT jsonb_build_object('entity_type', 'asset', 'entity_id', a.id::text,
          'code', coalesce(to_jsonb(a) ->> 'asset_code', to_jsonb(a) ->> 'code', a.id::text),
          'name', coalesce(to_jsonb(a) ->> 'name', to_jsonb(a) ->> 'title'),
          'name_ar', to_jsonb(a) ->> 'name_ar',
          'project_id', s.project_id, 'site_id', nullif(to_jsonb(a) ->> 'site_id', '')::uuid,
          'region_id', nullif(to_jsonb(a) ->> 'region_id', '')::int,
          'module', 'sites', 'assigned_party_id', NULL,
          'target_path', '/assets/' || a.id::text)
          FROM public.assets a
          LEFT JOIN public.sites s ON s.id::text = to_jsonb(a) ->> 'site_id'
         WHERE a.id = $1
      $asset$ INTO r USING p_id::uuid;
    END IF;
  END IF;
  RETURN r;
END $$;

$qrddl$;
      bound := bound || '"qr_entity_info_asset"'::jsonb;
    END IF;
  END IF;
  IF to_regclass('public.steering_votes') IS NOT NULL
     AND to_regclass('public.plc22_steering_votes') IS NOT NULL THEN
    EXECUTE $v$
      CREATE OR REPLACE VIEW public.steering_votes_all
        WITH (security_invoker = true) AS
        SELECT 'steering'::text AS origin, id, to_jsonb(t) AS row_json
          FROM public.steering_votes t
        UNION ALL
        SELECT 'plc22'::text, id, to_jsonb(t) FROM public.plc22_steering_votes t
    $v$;
    bound := bound || '"steering_votes_all"'::jsonb;
  END IF;
  IF to_regclass('public.plc22_steering_meetings') IS NOT NULL THEN
    EXECUTE $v$
      CREATE OR REPLACE VIEW public.steering_meetings_all
        WITH (security_invoker = true) AS
        SELECT 'plc22'::text AS origin, id,
               coalesce(to_jsonb(t) ->> 'title', to_jsonb(t) ->> 'name', id::text) AS name,
               to_jsonb(t) AS row_json
          FROM public.plc22_steering_meetings t
    $v$;
    bound := bound || '"steering_meetings_all"'::jsonb;
  END IF;
  RETURN jsonb_build_object('bound', bound);
END $bind$;

-- REL-18 mapping queue: unresolved text references + exact candidates.
CREATE OR REPLACE FUNCTION public.rel_link_mapping_queue(p_limit integer DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out_rows jsonb;
BEGIN
  IF to_regprocedure('public.calc_require_admin(text,boolean)') IS NOT NULL THEN
    PERFORM public.calc_require_admin('admin.settings', false);
  END IF;
  IF to_regclass('public.register_field_targets') IS NULL THEN
    RETURN jsonb_build_object('queue', '[]'::jsonb, 'skipped', 'field_targets_absent');
  END IF;
  SELECT coalesce(jsonb_agg(q ORDER BY q ->> 'register_key', q ->> 'field_code'), '[]'::jsonb)
    INTO out_rows
    FROM (
      SELECT jsonb_build_object(
               'register_key', t.register_key, 'field_code', t.field_code,
               'target_kind', t.target_kind, 'link_type', t.link_type,
               'value', v.value, 'rows', v.rows,
               'candidates', coalesce((
                 SELECT jsonb_agg(jsonb_build_object(
                          'register_key', cand.register_key,
                          'entity_id', cand.entity_id,
                          'code', cand.data ->> 'code'))
                   FROM (SELECT x.register_key, x.entity_id, x.data
                           FROM public.register_records x
                          WHERE x.is_current AND x.state <> 'voided'
                            AND x.data ->> 'code' = v.value
                          ORDER BY x.register_key LIMIT 5) cand), '[]'::jsonb)) AS q
        FROM public.register_field_targets t
        JOIN LATERAL (
          SELECT r.data ->> t.field_code AS value, count(*) AS rows
            FROM public.register_records r
           WHERE r.register_key = t.register_key AND r.is_current
             AND r.state <> 'voided'
             AND coalesce(btrim(r.data ->> t.field_code), '') <> ''
             AND (r.data ->> t.field_code) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           GROUP BY r.data ->> t.field_code
        ) v ON true
       WHERE t.is_active
       LIMIT least(greatest(coalesce(p_limit, 100), 1), 500)
    ) s;
  RETURN jsonb_build_object('queue', out_rows);
END $$;

-- REL-18: re-run the orphan-free enforce switch after mapping. Only the
-- links wired by 999625 (sort_order 910-930) are switched; a deliberate
-- pre-existing enforce=false decision is preserved.
CREATE OR REPLACE FUNCTION public.rel_register_links_reenforce() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k record; orphans bigint; switched int := 0; held int := 0;
BEGIN
  IF to_regprocedure('public.calc_require_admin(text,boolean)') IS NOT NULL THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  FOR k IN SELECT * FROM public.register_links
            WHERE is_active AND sort_order BETWEEN 910 AND 930 LOOP
    SELECT count(*) INTO orphans
      FROM public.register_records r
     WHERE r.register_key = k.register_key AND r.is_current AND r.state <> 'voided'
       AND (r.data ->> k.field_code) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       AND NOT EXISTS (SELECT 1 FROM public.register_records t
                        WHERE t.register_key = k.target_register AND t.is_current
                          AND t.entity_id = (r.data ->> k.field_code)::uuid);
    IF orphans = 0 THEN
      UPDATE public.register_links SET enforce = true
       WHERE register_key = k.register_key AND field_code = k.field_code;
      switched := switched + 1;
    ELSE
      held := held + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('enforced', switched, 'held_report_mode', held);
END $$;

-- REL-25 parity proof: family sums against the union views, live counts.
CREATE OR REPLACE FUNCTION public.engine_family_parity() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE fam text; r bigint; total_r bigint := 0; total_e bigint := 0; total_o bigint := 0;
        union_r bigint; union_e bigint; union_o bigint; families jsonb := '[]'::jsonb;
BEGIN
  FOREACH fam IN ARRAY ARRAY['ai48','perf57','plc15','plc22','plc28'] LOOP
    IF to_regclass('public.' || fam || '_records') IS NULL THEN
      families := families || jsonb_build_object('family', fam, 'present', false);
      CONTINUE;
    END IF;
    EXECUTE format('SELECT count(*) FROM public.%I', fam || '_records') INTO r;
    total_r := total_r + r;
    families := families || jsonb_build_object('family', fam, 'present', true, 'records', r);
    IF to_regclass('public.' || fam || '_events') IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', fam || '_events') INTO r;
      total_e := total_e + r;
    END IF;
    IF to_regclass('public.' || fam || '_outbox') IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', fam || '_outbox') INTO r;
      total_o := total_o + r;
    END IF;
  END LOOP;
  IF to_regclass('public.engine_records_all') IS NOT NULL THEN
    SELECT count(*) INTO union_r FROM public.engine_records_all;
  END IF;
  IF to_regclass('public.engine_events_all') IS NOT NULL THEN
    SELECT count(*) INTO union_e FROM public.engine_events_all;
  END IF;
  IF to_regclass('public.engine_outbox_all') IS NOT NULL THEN
    SELECT count(*) INTO union_o FROM public.engine_outbox_all;
  END IF;
  RETURN jsonb_build_object(
    'families', families,
    'family_totals', jsonb_build_object('records', total_r, 'events', total_e, 'outbox', total_o),
    'union_totals', jsonb_build_object('records', union_r, 'events', union_e, 'outbox', union_o),
    'parity', (union_r IS NULL OR union_r = total_r)
              AND (union_e IS NULL OR union_e = total_e)
              AND (union_o IS NULL OR union_o = total_o),
    'steering_committees_all', CASE WHEN to_regclass('public.steering_committees_all') IS NULL
      THEN NULL ELSE (SELECT count(*) FROM public.steering_committees_all) END,
    'steering_votes_all', CASE WHEN to_regclass('public.steering_votes_all') IS NULL
      THEN NULL ELSE (SELECT count(*) FROM public.steering_votes_all) END,
    'steering_meetings_all', CASE WHEN to_regclass('public.steering_meetings_all') IS NULL
      THEN NULL ELSE (SELECT count(*) FROM public.steering_meetings_all) END);
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rel_tail_bind()', 'rel_link_mapping_queue(integer)',
      'rel_register_links_reenforce()', 'engine_family_parity()'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    IF to_regclass('public.steering_votes_all') IS NOT NULL THEN
      GRANT SELECT ON public.steering_votes_all TO sham_app;
    END IF;
    IF to_regclass('public.steering_meetings_all') IS NOT NULL THEN
      GRANT SELECT ON public.steering_meetings_all TO sham_app;
    END IF;
  END IF;
END $$;

SELECT public.rel_tail_bind();
