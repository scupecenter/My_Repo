-- LS-5 (Settings fix B4, 0.15.1092): the conversion of a Company Type (the Settings list of the Contractors register) to the type of the
-- external party was a fixed table that only a migration could change (Q110, 0061). It is now a Settings-managed list:
-- Settings > Contractors > Party type map edits the rows with a reason and an audit line, so a new company type of the list gets its
-- party type without a migration. The seven engine types themselves are code (they drive the GECOL / HLC reads and the order
-- eligibility); only the mapping is editable, and a row is never deleted: a mapping that should not apply is pointed at other,
-- exactly the fallback an unmapped type gets today (with the review alert of 0061). Nothing else changes: the Company Type list,
-- the review alert and the party writes of catalog_on_approved / p4b_contractors_on_approved stay as they are.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.external_party_type_map ADD COLUMN rev integer NOT NULL DEFAULT 1;

CREATE OR REPLACE FUNCTION public.party_type_map_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'map', (SELECT coalesce(jsonb_agg(jsonb_build_object('source', m.source, 'party_type', m.party_type::text) ORDER BY m.source), '[]'::jsonb) FROM public.external_party_type_map m),
    'party_types', (SELECT coalesce(jsonb_agg(e.enumlabel ORDER BY e.enumsortorder), '[]'::jsonb) FROM pg_enum e JOIN pg_type y ON y.oid = e.enumtypid WHERE y.typname = 'ExternalPartyType'),
    'company_types', (SELECT coalesce(jsonb_agg(v.code ORDER BY v.sort_order, v.code), '[]'::jsonb) FROM public.list_values v WHERE v.catalogue_code = 'CompanyType' AND v.is_active),
    'version', (SELECT coalesce(sum(m.rev), 0)::integer FROM public.external_party_type_map m),
    'can_edit', (public.app_actor_is_admin('admin.settings', 'edit') AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_party_type_map(p_map jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE before jsonb; e jsonb; i integer := 0; errs jsonb := '[]'::jsonb; seen text[] := ARRAY[]::text[]; src text; pt text; o public.external_party_type_map%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  LOCK TABLE public.external_party_type_map IN SHARE ROW EXCLUSIVE MODE;
  before := public.party_type_map_json();
  IF p_version IS NOT NULL AND p_version <> (before ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_map IS NULL OR jsonb_typeof(p_map) <> 'array' OR jsonb_array_length(p_map) > 200 THEN
    errs := errs || public.reg_err_item('/map', 'invalid', 'A list of at most 200 mappings.');
  ELSE
    FOR e IN SELECT * FROM jsonb_array_elements(p_map) LOOP
      i := i + 1;
      IF jsonb_typeof(e) <> 'object' THEN
        errs := errs || public.reg_err_item('/map/' || i, 'invalid', 'An object with source and party_type.');
      ELSE
        src := public.p4b_norm(coalesce(e ->> 'source', ''));
        pt := coalesce(e ->> 'party_type', '');
        IF src = '' THEN errs := errs || public.reg_err_item('/map/' || i || '/source', 'invalid', 'The company type, as in the Company Type list.'); END IF;
        IF src = ANY (seen) THEN errs := errs || public.reg_err_item('/map/' || i, 'duplicate', 'One mapping per company type.'); END IF;
        seen := seen || src;
        IF NOT EXISTS (SELECT 1 FROM pg_enum en JOIN pg_type y ON y.oid = en.enumtypid WHERE y.typname = 'ExternalPartyType' AND en.enumlabel = pt) THEN
          errs := errs || public.reg_err_item('/map/' || i || '/party_type', 'unknown_type', pt || ' is not a party type.');
        END IF;
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  FOR e IN SELECT * FROM jsonb_array_elements(p_map) LOOP
    src := public.p4b_norm(e ->> 'source'); pt := e ->> 'party_type';
    SELECT * INTO o FROM public.external_party_type_map m WHERE m.source = src;
    IF FOUND THEN
      UPDATE public.external_party_type_map SET party_type = pt::"ExternalPartyType", rev = o.rev + 1 WHERE source = src AND party_type <> pt::"ExternalPartyType";
    ELSE
      INSERT INTO public.external_party_type_map (source, party_type) VALUES (src, pt::"ExternalPartyType");
    END IF;
  END LOOP;
  IF (public.party_type_map_json() -> 'map') IS DISTINCT FROM (before -> 'map') THEN
    PERFORM public.log_audit_write('party_type_map_update', 'setting', 'external_party_type_map', before -> 'map', public.party_type_map_json() -> 'map', p_reason);
  END IF;
  RETURN public.party_type_map_json();
END $$;

-- every Company Type of the Settings list gets a row, so the screen shows the effective mapping of each one (0061 seeded only the
-- seven engine labels; a list value like 'GECOL Contractor' normalized away from the engine label mapped to other with a review alert)
INSERT INTO public.external_party_type_map (source, party_type)
SELECT public.p4b_norm(v.code),
  coalesce((SELECT en.enumlabel::text FROM pg_enum en JOIN pg_type y ON y.oid = en.enumtypid
            WHERE y.typname = 'ExternalPartyType' AND public.p4b_norm(replace(en.enumlabel::text, '_', ' ')) = public.p4b_norm(v.code) LIMIT 1),
           CASE public.p4b_norm(v.code) WHEN 'gecolcontractor' THEN 'gecol' ELSE 'other' END)::"ExternalPartyType"
FROM public.list_values v
WHERE v.catalogue_code = 'CompanyType' AND v.is_active
ON CONFLICT (source) DO NOTHING;
