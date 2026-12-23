-- 1673 (LH-11, R3-26): guards against a link to itself, the same link twice and a loop, set per link type in Settings > Registers > Link types.
-- Additive. Stacked on 0922 (record_links, link_types). No permission, RLS or grant change on an existing table; the enforce switch of register_links is untouched.
--   * link_types gains block_self (default on), block_duplicate (default on) and block_loop (default off: a loop is only refused for a type an admin marks so).
--   * register_link_guard(): a BEFORE trigger on register_records, entry only and only for a link value that changed (old data are never refused later), for
--     every active declared link of the register. It refuses (422 validation_failed, one error per field):
--       link_to_self       the link field holds the record itself;
--       link_duplicate     two link fields of the same record to the same target register hold the same record;
--       link_loop          the target already links, through declared links, back to this record (depth 25).
--     It runs after the enforce check (b_register_links) and reads the register records, so it does not depend on the order of the mirror sync.
--   * link_types_json() and admin_save_link_type() carry the three switches (reason, If-Match, audited, as before).
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE link_types ADD COLUMN IF NOT EXISTS block_self boolean NOT NULL DEFAULT true;
ALTER TABLE link_types ADD COLUMN IF NOT EXISTS block_duplicate boolean NOT NULL DEFAULT true;
ALTER TABLE link_types ADD COLUMN IF NOT EXISTS block_loop boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION link_types_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'name_en', t.name_en, 'name_ar', t.name_ar, 'from_kind', t.from_kind, 'to_kind', t.to_kind,
    'source', t.source, 'is_active', t.is_active, 'block_self', t.block_self, 'block_duplicate', t.block_duplicate, 'block_loop', t.block_loop, 'sort_order', t.sort_order, 'version', t.version,
    'link_count', (SELECT count(*) FROM public.record_links l WHERE l.link_type = t.code)) ORDER BY t.sort_order, t.code), '[]'::jsonb)
  FROM public.link_types t);
END $$;

CREATE OR REPLACE FUNCTION admin_save_link_type(p_code text, p_patch jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.link_types%ROWTYPE; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; k text; n_en text; n_ar text; act boolean; srt int; b_self boolean; b_dup boolean; b_loop boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.link_types WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown link type.')); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(p_patch) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF NOT (k = ANY (ARRAY['name_en', 'name_ar', 'is_active', 'sort_order', 'block_self', 'block_duplicate', 'block_loop'])) THEN errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'name_en, name_ar, is_active, sort_order, block_self, block_duplicate or block_loop.'); END IF;
  END LOOP;
  n_en := coalesce(p_patch ->> 'name_en', cur.name_en);
  n_ar := CASE WHEN p_patch ? 'name_ar' THEN nullif(btrim(p_patch ->> 'name_ar'), '') ELSE cur.name_ar END;
  IF char_length(btrim(n_en)) NOT BETWEEN 2 AND 100 THEN errs := errs || public.reg_err_item('/name_en', 'invalid', '2 to 100 characters.'); END IF;
  FOREACH k IN ARRAY ARRAY['is_active', 'block_self', 'block_duplicate', 'block_loop'] LOOP
    IF p_patch ? k AND jsonb_typeof(p_patch -> k) <> 'boolean' THEN errs := errs || public.reg_err_item('/' || k, 'invalid', 'true or false.'); END IF;
  END LOOP;
  IF p_patch ? 'sort_order' AND (jsonb_typeof(p_patch -> 'sort_order') <> 'number' OR (p_patch ->> 'sort_order') !~ '^[0-9]{1,5}$') THEN errs := errs || public.reg_err_item('/sort_order', 'invalid', 'A whole number 0 to 99999.'); END IF;
  IF errs <> '[]'::jsonb THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  act := coalesce((p_patch ->> 'is_active')::boolean, cur.is_active);
  srt := coalesce((p_patch ->> 'sort_order')::int, cur.sort_order);
  b_self := coalesce((p_patch ->> 'block_self')::boolean, cur.block_self);
  b_dup := coalesce((p_patch ->> 'block_duplicate')::boolean, cur.block_duplicate);
  b_loop := coalesce((p_patch ->> 'block_loop')::boolean, cur.block_loop);
  before := jsonb_build_object('code', cur.code, 'name_en', cur.name_en, 'name_ar', cur.name_ar, 'is_active', cur.is_active, 'sort_order', cur.sort_order, 'block_self', cur.block_self, 'block_duplicate', cur.block_duplicate, 'block_loop', cur.block_loop, 'version', cur.version);
  UPDATE public.link_types SET name_en = btrim(n_en), name_ar = n_ar, is_active = act, sort_order = srt, block_self = b_self, block_duplicate = b_dup, block_loop = b_loop, version = version + 1, updated_at = now(), updated_by = public.app_actor() WHERE code = p_code;
  SELECT jsonb_build_object('code', t.code, 'name_en', t.name_en, 'name_ar', t.name_ar, 'is_active', t.is_active, 'sort_order', t.sort_order, 'block_self', t.block_self, 'block_duplicate', t.block_duplicate, 'block_loop', t.block_loop, 'version', t.version) INTO after FROM public.link_types t WHERE t.code = p_code;
  PERFORM public.log_audit_write('link_type_update', 'link_type', p_code, before, after, btrim(p_reason));
  RETURN after || jsonb_build_object('from_kind', cur.from_kind, 'to_kind', cur.to_kind, 'source', cur.source,
    'link_count', (SELECT count(*) FROM public.record_links l WHERE l.link_type = p_code));
END $$;


CREATE OR REPLACE FUNCTION register_link_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  t public.link_types%ROWTYPE; k public.register_links%ROWTYPE; v text; errs jsonb := '[]'::jsonb; hit boolean;
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF NEW.state = 'voided' THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry')) THEN RETURN NEW; END IF;
  SELECT * INTO t FROM public.link_types x WHERE x.code = 'register_field' AND x.is_active;
  IF NOT FOUND OR NOT (t.block_self OR t.block_duplicate OR t.block_loop) THEN RETURN NEW; END IF;
  FOR k IN SELECT * FROM public.register_links x WHERE x.register_key = NEW.register_key AND x.is_active ORDER BY x.sort_order, x.field_code LOOP
    v := NEW.data ->> k.field_code;
    IF v IS NULL OR v !~* uuid_re THEN CONTINUE; END IF;
    IF TG_OP = 'UPDATE' AND OLD.data ->> k.field_code IS NOT DISTINCT FROM v THEN CONTINUE; END IF;
    IF t.block_self AND (v::uuid = NEW.entity_id OR v::uuid = NEW.id) THEN
      errs := errs || public.reg_err_item('/data/' || k.field_code, 'link_to_self', 'A record cannot link to itself.');
      CONTINUE;
    END IF;
    IF t.block_duplicate THEN
      SELECT EXISTS (SELECT 1 FROM public.register_links o
                      WHERE o.register_key = k.register_key AND o.is_active AND o.field_code <> k.field_code AND o.target_register = k.target_register
                        AND lower(coalesce(NEW.data ->> o.field_code, '')) = lower(v)) INTO hit;
      IF hit THEN
        errs := errs || public.reg_err_item('/data/' || k.field_code, 'link_duplicate', 'This record is already linked in another link field.');
        CONTINUE;
      END IF;
    END IF;
    IF t.block_loop THEN
      WITH RECURSIVE walk(id, depth) AS (
        SELECT v::uuid, 1
        UNION
        SELECT CASE WHEN (r.data ->> o.field_code) ~* uuid_re THEN (r.data ->> o.field_code)::uuid END, w.depth + 1
          FROM walk w
          JOIN public.register_records r ON r.entity_id = w.id AND r.is_current AND r.state <> 'voided'
          JOIN public.register_links o ON o.register_key = r.register_key AND o.is_active
         WHERE w.depth < 25)
      SELECT EXISTS (SELECT 1 FROM walk WHERE id = NEW.entity_id) INTO hit;
      IF hit THEN
        errs := errs || public.reg_err_item('/data/' || k.field_code, 'link_loop', 'This link would make a loop: the linked record already links back to this one.');
      END IF;
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a0_register_links_guard ON register_records;
CREATE TRIGGER a0_register_links_guard BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW EXECUTE FUNCTION register_link_guard();

DO $$
BEGIN
  ALTER FUNCTION register_link_guard() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION register_link_guard() FROM PUBLIC;
END $$;
