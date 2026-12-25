-- 999712_handover_chain_generation: sequential generation
-- Handover -> As-Built -> Warranty/DLP -> Lessons Learned.
-- Mirror: db/sql/999712_handover_chain_generation.sql (byte-identical to
-- prisma/migrations/999712_handover_chain_generation/migration.sql).
--
-- What existed: the four enabled registers and declared links only
-- (readiness_handover.as_built_id 1081, warranty_dlp.as_built_record_id
-- 1137, lessons_learned 0184). Warranty rows were created by hand and
-- lessons were optional, so an approved handover opened nothing.
--
-- What this adds, over the existing engines only (no new table, no
-- parallel chain engine, no new trigger): one generation function folded
-- into the existing outbound_on_register_record() trigger function (the
-- 999711 fold pattern, trigger budget unchanged). On final approval it
-- opens ONE entry draft (never an approved record) in the next register,
-- prefilled and linked by entity_id through the declared register_links:
--   readiness_handover approved + Handover gate passed
--     -> as_built draft (handover_record_id)
--   as_built approved
--     -> warranty_dlp draft (SiteDlp, PAC start from the linked handover
--        O&M/HOTO date, months/end from settings, as_built_record_id)
--   warranty_dlp approved
--     -> lessons_learned draft (mandatory by default: while
--        lessons_mandatory is on, generate_lessons=false cannot switch
--        the draft off; handover_record_id + warranty_record_id links)
-- Handover gate: an O&M acceptance date or a HOTO package date must be
-- present (om_checklist N/A needs its reason, already validated), and no
-- open critical NCR may stand for the site (the same blocker the
-- acceptance door enforces). A failed gate generates nothing and is
-- audited + emitted as handover_chain_blocked with the reasons; the
-- approval itself is never blocked or written in place.
-- Idempotency: an existing non-voided next record linked to the source
-- (or, for as_built, the one-per-site record) is linked/reused, never
-- duplicated; every step emits exactly one deduped event through the
-- one Outbox door automation_emit_event (source handover_chain) and one
-- audit row. Settings live in register_definitions.rules.handover_chain
-- of readiness_handover (Settings > Register rules shows the object;
-- code defaults below fill a missing or malformed value).
-- Sorts after 999711 (whose outbound fold anchor this patches) and
-- before the 9997 policy sweep / 9998 definer patch in lexicographic
-- order; 999712 verified free on main c33874e39105 and in the registry.

SELECT set_config('app.region_ids', '*', true);

-- 1. Link fields the generated drafts carry back to their source.
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.register_key, v.code, v.label_en, v.label_ar, 'text', false, false, false, NULL::jsonb, false, 'Links', v.sort_order
  FROM (VALUES
    ('as_built', 'handover_record_id', 'Handover Record', 'سجل التسليم', 900),
    ('lessons_learned', 'handover_record_id', 'Handover Record', 'سجل التسليم', 110),
    ('lessons_learned', 'warranty_record_id', 'Warranty / DLP Record', 'سجل الضمان وفترة العيوب', 120)
  ) AS v(register_key, code, label_en, label_ar, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, 'Links', 'الروابط', 900
  FROM (VALUES ('as_built'), ('lessons_learned')) AS v(register_key)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
   AND NOT EXISTS (SELECT 1 FROM register_sections x
                    WHERE x.register_key = v.register_key AND x.name_en = 'Links');

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('as_built', 'handover_record_id', 'readiness_handover', NULL::text, true, ARRAY['om_acceptance_date', 'hoto_package_actual_date']::text[], false, 1710),
  ('lessons_learned', 'handover_record_id', 'readiness_handover', NULL::text, true, ARRAY['om_acceptance_date', 'hoto_package_actual_date']::text[], false, 1711),
  ('lessons_learned', 'warranty_record_id', 'warranty_dlp', NULL::text, true, ARRAY['warranty_kind', 'start_date']::text[], false, 1712)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();

-- 2. Settings seed (admin-editable object; never overwrites an admin edit).
UPDATE register_definitions
   SET rules = rules || jsonb_build_object('handover_chain', jsonb_build_object(
         'enabled', true,
         'generate_as_built', true,
         'generate_warranty', true,
         'generate_lessons', true,
         'lessons_mandatory', true,
         'require_handover_dates', true,
         'block_on_open_critical_ncr', true,
         'warranty_months', 12,
         'warranty_start_basis', 'PAC'))
 WHERE register_key = 'readiness_handover'
   AND NOT (rules ? 'handover_chain');

-- 3. The one settings reader: stored object over code defaults.
CREATE OR REPLACE FUNCTION public.handover_chain_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
           'enabled', true, 'generate_as_built', true, 'generate_warranty', true,
           'generate_lessons', true, 'lessons_mandatory', true,
           'require_handover_dates', true, 'block_on_open_critical_ncr', true,
           'warranty_months', 12, 'warranty_start_basis', 'PAC')
         || coalesce((SELECT d.rules -> 'handover_chain' FROM public.register_definitions d
                       WHERE d.register_key = 'readiness_handover'
                         AND jsonb_typeof(d.rules -> 'handover_chain') = 'object'), '{}'::jsonb)
$$;

-- 4. Best-effort Outbox emit: generation never depends on the intake
--    switches or on an actor being present (the 999711 pattern); the
--    audit row written by the caller is the durable evidence either way.
CREATE OR REPLACE FUNCTION public.handover_chain_emit(p_event text, p_subject jsonb, p_dedupe text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NULL THEN RETURN; END IF;
  BEGIN
    PERFORM public.automation_emit_event('handover_chain', p_event,
      p_subject || jsonb_build_object('occurrence_key', p_dedupe), p_dedupe);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
END $$;

-- 5. Sequential generation on final approval.
CREATE OR REPLACE FUNCTION public.handover_chain_on_register_change(
  p_op text, p_old public.register_records, p_new public.register_records) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cfg jsonb := public.handover_chain_settings();
  src public.register_records := p_new;
  nxt public.register_records;
  hov public.register_records;
  reasons text[] := ARRAY[]::text[];
  start_date date;
  months int;
  dedupe text;
  subj jsonb;
BEGIN
  IF p_op <> 'UPDATE' OR src.state <> 'approved'
     OR (p_old IS NOT NULL AND p_old.state = 'approved') THEN
    RETURN;
  END IF;
  IF coalesce(cfg ->> 'enabled', 'true') = 'false' THEN RETURN; END IF;
  IF src.register_key NOT IN ('readiness_handover', 'as_built', 'warranty_dlp') THEN RETURN; END IF;
  IF src.site_id IS NULL THEN RETURN; END IF;

  subj := jsonb_build_object(
    'register_key', src.register_key, 'record_id', src.entity_id::text,
    'version_id', src.id::text, 'site_id', src.site_id::text,
    'region_id', src.region_id, 'origin_actor', 'handover_chain',
    'label_en', 'Handover chain: ' || src.register_key || ' approved',
    'label_ar', 'سلسلة التسليم: اعتُمد ' || src.register_key,
    'link', '/registers/' || src.register_key);

  IF src.register_key = 'readiness_handover' THEN
    IF coalesce(cfg ->> 'generate_as_built', 'true') = 'false' THEN RETURN; END IF;
    -- Handover gate.
    IF coalesce(cfg ->> 'require_handover_dates', 'true') <> 'false'
       AND coalesce(src.data ->> 'om_acceptance_date', '') = ''
       AND coalesce(src.data ->> 'hoto_package_actual_date', '') = '' THEN
      reasons := reasons || ARRAY['handover_dates_missing'];
    END IF;
    IF lower(coalesce(src.data ->> 'om_checklist', '')) = 'n/a'
       AND btrim(coalesce(src.data ->> 'na_reason', '')) = '' THEN
      reasons := reasons || ARRAY['om_na_reason_missing'];
    END IF;
    IF coalesce(cfg ->> 'block_on_open_critical_ncr', 'true') <> 'false'
       AND EXISTS (SELECT 1 FROM public.register_records q
                    WHERE q.register_key = 'quality' AND q.record_type = 'ncr'
                      AND q.site_id = src.site_id AND q.state <> 'voided'
                      AND lower(coalesce(q.data ->> 'severity', '')) = 'critical'
                      AND lower(coalesce(q.data ->> 'ncr_status', 'open')) NOT IN ('closed', 'verified')
                      AND NOT EXISTS (SELECT 1 FROM public.register_records n
                                       WHERE n.entity_id = q.entity_id AND n.version_no > q.version_no)) THEN
      reasons := reasons || ARRAY['open_critical_ncr'];
    END IF;
    IF cardinality(reasons) > 0 THEN
      dedupe := 'handover-chain:blocked:' || src.entity_id::text || ':' || src.id::text;
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
      VALUES ('handover_chain_blocked', 'register_record', src.entity_id::text,
              subj || jsonb_build_object('reasons', to_jsonb(reasons)),
              'Handover gate refused As-Built generation (migration 999712).');
      PERFORM public.handover_chain_emit('handover_chain_blocked',
        subj || jsonb_build_object('reasons', to_jsonb(reasons)), dedupe);
      RETURN;
    END IF;
    -- Reuse/link: the declared link first, then the one-per-site record.
    SELECT * INTO nxt FROM public.register_records x
     WHERE x.register_key = 'as_built' AND x.state <> 'voided'
       AND (x.entity_id::text = coalesce(src.data ->> 'as_built_id', '')
            OR x.site_id = src.site_id)
       AND NOT EXISTS (SELECT 1 FROM public.register_records n
                        WHERE n.entity_id = x.entity_id AND n.version_no > x.version_no)
     ORDER BY (x.entity_id::text = coalesce(src.data ->> 'as_built_id', '')) DESC, x.created_at
     LIMIT 1;
    IF nxt.id IS NULL THEN
      INSERT INTO public.register_records
        (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, created_by, data, source)
      VALUES (gen_random_uuid(), 'as_built', NULL, src.site_id, src.region_id, false, true, 'entry', NULL,
              jsonb_build_object('handover_record_id', src.entity_id::text), 'automation')
      RETURNING * INTO nxt;
    ELSIF nxt.state = 'entry' AND coalesce(nxt.data ->> 'handover_record_id', '') = '' THEN
      UPDATE public.register_records
         SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object('handover_record_id', src.entity_id::text),
             updated_at = now()
       WHERE id = nxt.id;
    END IF;
    dedupe := 'handover-chain:as_built:' || src.entity_id::text;
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('handover_chain_generated', 'register_record', nxt.entity_id::text,
            subj || jsonb_build_object('target_register', 'as_built',
              'target_record_id', nxt.entity_id::text, 'target_state', nxt.state),
            'Approved handover generated/linked the As-Built draft (migration 999712).');
    PERFORM public.handover_chain_emit('as_built_generated',
      subj || jsonb_build_object('target_register', 'as_built',
        'target_record_id', nxt.entity_id::text), dedupe);

  ELSIF src.register_key = 'as_built' THEN
    IF coalesce(cfg ->> 'generate_warranty', 'true') = 'false' THEN RETURN; END IF;
    SELECT * INTO nxt FROM public.register_records x
     WHERE x.register_key = 'warranty_dlp' AND x.state <> 'voided'
       AND x.data ->> 'as_built_record_id' = src.entity_id::text
       AND coalesce(x.data ->> 'warranty_kind', 'SiteDlp') = 'SiteDlp'
       AND NOT EXISTS (SELECT 1 FROM public.register_records n
                        WHERE n.entity_id = x.entity_id AND n.version_no > x.version_no)
     ORDER BY x.created_at LIMIT 1;
    IF nxt.id IS NOT NULL THEN RETURN; END IF;
    SELECT * INTO hov FROM public.register_records x
     WHERE x.register_key = 'readiness_handover' AND x.state <> 'voided'
       AND (x.entity_id::text = coalesce(src.data ->> 'handover_record_id', '')
            OR x.site_id = src.site_id)
       AND NOT EXISTS (SELECT 1 FROM public.register_records n
                        WHERE n.entity_id = x.entity_id AND n.version_no > x.version_no)
     ORDER BY (x.entity_id::text = coalesce(src.data ->> 'handover_record_id', '')) DESC, x.created_at
     LIMIT 1;
    start_date := coalesce(
      nullif(hov.data ->> 'om_acceptance_date', '')::date,
      nullif(hov.data ->> 'hoto_package_actual_date', '')::date,
      current_date);
    months := CASE WHEN coalesce(cfg ->> 'warranty_months', '') ~ '^[0-9]{1,3}$'
                   THEN least(greatest((cfg ->> 'warranty_months')::int, 1), 240) ELSE 12 END;
    INSERT INTO public.register_records
      (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, created_by, data, source)
    VALUES (gen_random_uuid(), 'warranty_dlp', NULL, src.site_id, src.region_id, false, true, 'entry', NULL,
            jsonb_build_object(
              'warranty_kind', 'SiteDlp',
              'start_basis', CASE WHEN cfg ->> 'warranty_start_basis' IN ('PAC', 'Install', 'OnAir') THEN cfg ->> 'warranty_start_basis' ELSE 'PAC' END,
              'start_date', start_date::text,
              'months', months,
              'end_date', (start_date + make_interval(months => months))::date::text,
              'claim_status', 'None',
              'as_built_record_id', src.entity_id::text,
              'remark', 'Generated from the approved As-Built record (handover chain 999712).'),
            'automation')
    RETURNING * INTO nxt;
    dedupe := 'handover-chain:warranty_dlp:' || src.entity_id::text;
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('handover_chain_generated', 'register_record', nxt.entity_id::text,
            subj || jsonb_build_object('target_register', 'warranty_dlp',
              'target_record_id', nxt.entity_id::text, 'start_date', start_date::text, 'months', months),
            'Approved As-Built generated the Warranty/DLP draft (migration 999712).');
    PERFORM public.handover_chain_emit('warranty_generated',
      subj || jsonb_build_object('target_register', 'warranty_dlp',
        'target_record_id', nxt.entity_id::text), dedupe);

  ELSE -- warranty_dlp
    -- Mandatory lessons: while lessons_mandatory is on, the draft is
    -- generated even if generate_lessons was switched off.
    IF coalesce(cfg ->> 'lessons_mandatory', 'true') = 'false'
       AND coalesce(cfg ->> 'generate_lessons', 'true') = 'false' THEN
      RETURN;
    END IF;
    SELECT * INTO nxt FROM public.register_records x
     WHERE x.register_key = 'lessons_learned' AND x.state <> 'voided'
       AND x.data ->> 'warranty_record_id' = src.entity_id::text
       AND NOT EXISTS (SELECT 1 FROM public.register_records n
                        WHERE n.entity_id = x.entity_id AND n.version_no > x.version_no)
     ORDER BY x.created_at LIMIT 1;
    IF nxt.id IS NOT NULL THEN RETURN; END IF;
    SELECT * INTO hov FROM public.register_records x
     WHERE x.register_key = 'readiness_handover' AND x.site_id = src.site_id AND x.state <> 'voided'
       AND NOT EXISTS (SELECT 1 FROM public.register_records n
                        WHERE n.entity_id = x.entity_id AND n.version_no > x.version_no)
     ORDER BY x.created_at LIMIT 1;
    INSERT INTO public.register_records
      (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, created_by, data, source)
    VALUES (gen_random_uuid(), 'lessons_learned', NULL, src.site_id, src.region_id, false, true, 'entry', NULL,
            jsonb_build_object(
              'lesson_date', current_date::text,
              'title', 'Lessons from handover, as-built and warranty/DLP',
              'category', 'Quality',
              'source', 'handover_chain',
              'description', 'Mandatory lessons draft generated when the Warranty/DLP record was approved; complete what happened, the lesson and the recommendation before approval.',
              'lesson', 'To be completed by the lesson owner.',
              'warranty_record_id', src.entity_id::text)
            || CASE WHEN hov.id IS NULL THEN '{}'::jsonb
                    ELSE jsonb_build_object('handover_record_id', hov.entity_id::text) END,
            'automation')
    RETURNING * INTO nxt;
    dedupe := 'handover-chain:lessons_learned:' || src.entity_id::text;
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('handover_chain_generated', 'register_record', nxt.entity_id::text,
            subj || jsonb_build_object('target_register', 'lessons_learned',
              'target_record_id', nxt.entity_id::text,
              'lessons_mandatory', coalesce(cfg ->> 'lessons_mandatory', 'true') <> 'false'),
            'Approved Warranty/DLP generated the mandatory Lessons draft (migration 999712).');
    PERFORM public.handover_chain_emit('lessons_generated',
      subj || jsonb_build_object('target_register', 'lessons_learned',
        'target_record_id', nxt.entity_id::text), dedupe);
  END IF;
END $$;

-- 6. Fold into the existing trigger function (no new trigger).
DO $$
DECLARE def text;
  anchor text := '  IF TG_OP = ''UPDATE'' THEN PERFORM public.reg_emit_change_row(TG_OP, OLD, NEW); ELSE PERFORM public.reg_emit_change_row(TG_OP, NULL, NEW); END IF;';
BEGIN
  def := pg_get_functiondef('public.outbound_on_register_record()'::regprocedure);
  IF position('handover_chain_on_register_change' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN
      RAISE EXCEPTION '999712: outbound_on_register_record anchor not found';
    END IF;
    EXECUTE replace(def, anchor,
      '  IF TG_OP = ''UPDATE'' THEN PERFORM public.handover_chain_on_register_change(TG_OP, OLD, NEW); END IF;' || E'\n' || anchor);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['handover_chain_settings()',
                           'handover_chain_emit(text,jsonb,text)',
                           'handover_chain_on_register_change(text,public.register_records,public.register_records)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
VALUES ('handover_chain_applied', 'workflow', NULL,
        jsonb_build_object('migration', '999712',
          'chain', jsonb_build_array('readiness_handover', 'as_built', 'warranty_dlp', 'lessons_learned')),
        'Sequential Handover to As-Built to Warranty/DLP to Lessons generation over the existing Outbox (migration 999712).');
