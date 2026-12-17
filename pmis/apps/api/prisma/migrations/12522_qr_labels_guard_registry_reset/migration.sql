-- 12522_qr_labels_guard_registry_reset (contract 0.15.12522): the signed QR
-- label register of migration 12521 closed behind definer doors, its settings
-- key declared in the central registry, and its table classified for the
-- project data reset.
-- Mirror: db/sql/12522_qr_labels_guard_registry_reset.sql (kept byte-identical).
--
-- Migration 12521 created qr_signed_labels with a read policy USING (true)
-- and direct SELECT/INSERT/UPDATE for the application roles, and the API
-- issued or revoked a label for any signed-in caller without checking the
-- owning family. Issuing supersedes the previous active label of the same
-- family and reference, so that was a write on another family's register.
-- Here the table is reachable only through qr_label_issue / qr_label_revoke /
-- qr_label_status / qr_label_revoke_target (SECURITY DEFINER, owner
-- pmis_definer): the write doors first resolve the reference in its owning
-- table, require the code to match that row, and require the caller's write
-- grant on the owning module in the row's region (fail-closed: a family or
-- reference that cannot be proven is refused, and a revoke of a label the
-- caller may not write answers exactly like a label that does not exist).
-- The owning grants are the catalogue keys the rest of the system checks:
-- register_record uses the record's own register_key with edit, warehouse
-- item/serial and site_sign use warehouse edit, library_form uses
-- library.forms create, asset uses contract_lifecycle edit, document uses
-- sites.documents edit. Direct table rights of the application roles are
-- revoked; the read policy names only the issuer, the revoker or a System
-- Admin, and the public verify door reads the minimal status through the
-- definer function under the per-family settings switch in the API.
--
-- The settings key qr_labels.trust seeded by 12521 is declared once in
-- settings_registry (9639) with its complete seed default, global scope,
-- validation, an editor with Arabic and English labels, the settings-engine
-- write door admin_save_setting (9640, the declared door for keys with no
-- dedicated screen; reason, step-up and confirmation from the audit policy),
-- the registry screen, and its where-used consumers. No default changes and
-- an admin-set value is never touched.
--
-- qr_signed_labels is classified mixed in data_reset_plan(): a label row
-- belongs to the part of its family (warehouse for warehouse_item,
-- warehouse_serial and site_sign; documents for library_form and document;
-- sites for asset; the register's own part for register_record, resolved
-- through data_reset_register_part, kept when that register is master data),
-- so a reset that deletes the referenced entity deletes its labels with it
-- and a narrower reset keeps them. The delete order places the table before
-- the warehouse movements, sites and users its rows name. data_reset_plan()
-- and data_reset_core() are accumulating functions: the stored text is
-- patched in place, idempotently, and a missing anchor raises instead of
-- silently skipping (9974 pattern). docs/ops/data-reset.md carries the same
-- decision row.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('qr_labels.trust', 'trust', 'object', '{"enabled": true, "revoked_kids": [], "families": {"register_record": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}, "warehouse_item": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}, "warehouse_serial": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}, "library_form": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}, "site_sign": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}, "asset": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}, "document": {"enabled": true, "ttl_days": 0, "public_verify": false, "require_signed_scan": false}}}'::jsonb, 'admin_save_setting', '/settings/registry', 'Signed QR labels (migration 12521): per-family enable, label lifetime days (0 = no expiry), public verify, signed-scan requirement and revoked signing key ids for the seven label families.', 'qr labels guard registry reset (12522): key seeded by 12521, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","families","revoked_kids"]}'::jsonb, '{"control":"json","section":"registry","label_en":"Signed QR labels","label_ar":"ملصقات QR الموقّعة","order":102}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/registry","en":"Settings registry screen","ar":"شاشة سجل الإعدادات"},{"surface":"api","route":"/qr-labels/issue","en":"Signed QR label issue and revoke","ar":"إصدار وإلغاء ملصقات QR الموقّعة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- The register is no longer readable by everyone and no longer writable
-- directly by the application roles; the definer doors below are the way in.
DROP POLICY IF EXISTS rls_select ON public.qr_signed_labels;
CREATE POLICY rls_select ON public.qr_signed_labels FOR SELECT
  USING (public.app_actor_is_system_admin() OR issued_by = public.app_actor() OR revoked_by = public.app_actor());

DO $$ BEGIN
  REVOKE ALL ON public.qr_signed_labels FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE ON public.qr_signed_labels TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.qr_signed_labels FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.qr_signed_labels FROM pmis_app;
  END IF;
END $$;

-- May the signed-in actor write a label of this family for this reference?
-- The reference must exist in its owning table with this code, and the actor
-- must hold the owning module's write grant in the row's region. Anything
-- unproven answers false; the caller decides between 403 and 404.
CREATE OR REPLACE FUNCTION public.qr_label_write_allowed(p_family text, p_ref text, p_code text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor();
  v_module text;
  v_action text;
  v_region integer;
  v_global boolean := false;
BEGIN
  IF a IS NULL OR p_family IS NULL OR p_ref IS NULL OR p_code IS NULL THEN RETURN false; END IF;
  IF p_family = 'register_record' THEN
    SELECT r.register_key, r.region_id, r.is_global INTO v_module, v_region, v_global
      FROM public.register_records r
     WHERE r.is_current AND (r.id::text = p_ref OR r.entity_id::text = p_ref)
       AND (p_code = r.register_key OR p_code = r.data ->> 'code' OR p_code = r.custom ->> 'code')
     LIMIT 1;
    v_action := 'edit';
  ELSIF p_family = 'warehouse_item' THEN
    SELECT 'warehouse', NULL::integer, true INTO v_module, v_region, v_global
      FROM public.warehouse_items i
     WHERE (i.id::text = p_ref OR i.item_code = p_ref) AND i.item_code = p_code
     LIMIT 1;
    v_action := 'edit';
    IF v_module IS NOT NULL AND public.app_has_permission(a, 'warehouse_items', 'edit'::"PermissionAction") THEN
      RETURN true;
    END IF;
  ELSIF p_family = 'warehouse_serial' THEN
    SELECT 'warehouse', s.region_id, s.is_global INTO v_module, v_region, v_global
      FROM public.warehouse_serials s
     WHERE (s.id::text = p_ref OR s.serial_no = p_ref) AND s.serial_no = p_code
     LIMIT 1;
    v_action := 'edit';
  ELSIF p_family = 'library_form' THEN
    SELECT 'library.forms', NULL::integer, true INTO v_module, v_region, v_global
      FROM public.library_form_templates t
     WHERE t.status = 'approved' AND (t.id::text = p_ref OR t.code = p_ref) AND t.code = p_code
     LIMIT 1;
    v_action := 'create';
    IF v_module IS NOT NULL AND public.app_has_permission(a, 'library', 'create'::"PermissionAction") THEN
      RETURN true;
    END IF;
  ELSIF p_family = 'site_sign' THEN
    SELECT 'warehouse', r.region_id, false INTO v_module, v_region, v_global
      FROM public.site_sign_receipts r
     WHERE r.id::text = p_ref AND r.pod_no = p_code
     LIMIT 1;
    v_action := 'edit';
  ELSIF p_family = 'asset' THEN
    SELECT 'contract_lifecycle', NULL::integer, true INTO v_module, v_region, v_global
      FROM public.asset_lifecycle x
     WHERE x.removed_at IS NULL AND (x.id::text = p_ref OR x.code = p_ref OR x.asset_ref = p_ref)
       AND (x.code = p_code OR x.asset_ref = p_code)
       AND public.site_esg_asset_scope_visible(x.site_ref)
     LIMIT 1;
    v_action := 'edit';
  ELSIF p_family = 'document' THEN
    SELECT 'sites.documents', s.region_id, false INTO v_module, v_region, v_global
      FROM public.document_files f
      JOIN public.document_slots s ON s.id = f.slot_id
     WHERE f.id::text = p_ref AND f.is_current AND f.withdrawn_at IS NULL
       AND (f.stored_name = p_code OR f.original_name = p_code)
     LIMIT 1;
    v_action := 'edit';
    IF v_module IS NOT NULL AND v_region IS NOT NULL
       AND public.app_has_permission(a, 'sites', 'edit'::"PermissionAction")
       AND (public.wf_actor_regions('sites', 'edit'::"PermissionAction") IS NULL
            OR v_region = ANY (public.wf_actor_regions('sites', 'edit'::"PermissionAction"))) THEN
      RETURN true;
    END IF;
  ELSE
    RETURN false;
  END IF;
  IF v_module IS NULL THEN RETURN false; END IF;
  IF NOT public.app_has_permission(a, v_module, v_action::"PermissionAction") THEN RETURN false; END IF;
  IF v_region IS NULL THEN RETURN v_global; END IF;
  RETURN public.wf_actor_regions(v_module, v_action::"PermissionAction") IS NULL
      OR v_region = ANY (public.wf_actor_regions(v_module, v_action::"PermissionAction"));
END $$;

CREATE OR REPLACE FUNCTION public.qr_label_require_write(p_family text, p_ref text, p_code text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.qr_label_write_allowed(p_family, p_ref, p_code) THEN
    RAISE EXCEPTION 'qr label reference not found' USING ERRCODE = 'P0001';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.qr_label_issue(p_jti uuid, p_family text, p_ref text, p_code text, p_kid text, p_expires_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.qr_signed_labels%ROWTYPE;
BEGIN
  PERFORM public.qr_label_require_write(p_family, p_ref, p_code);
  INSERT INTO public.qr_signed_labels (jti, family, ref_id, code, kid, issued_by, issued_at, expires_at)
  VALUES (p_jti, p_family, p_ref, p_code, p_kid, public.app_actor(), now(), p_expires_at)
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

-- The revoke target is visible only to a caller who may write that label;
-- anyone else sees the same null as for a label that does not exist.
CREATE OR REPLACE FUNCTION public.qr_label_revoke_target(p_jti uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.qr_signed_labels%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.qr_signed_labels WHERE jti = p_jti AND status = 'active';
  IF NOT FOUND OR NOT public.qr_label_write_allowed(r.family, r.ref_id, r.code) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('jti', r.jti, 'family', r.family, 'ref_id', r.ref_id, 'code', r.code, 'status', r.status);
END $$;

CREATE OR REPLACE FUNCTION public.qr_label_revoke(p_jti uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.qr_signed_labels%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.qr_signed_labels WHERE jti = p_jti AND status = 'active' FOR UPDATE;
  IF NOT FOUND OR NOT public.qr_label_write_allowed(r.family, r.ref_id, r.code) THEN
    RAISE EXCEPTION 'qr label not found' USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.qr_signed_labels
     SET status = 'revoked', revoked_at = now(), revoked_by = public.app_actor(), revoke_reason = p_reason
   WHERE jti = p_jti
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;

-- Minimal status for the verify doors; the API applies the per-family
-- public-verify switch before it calls this for a signed-out caller.
CREATE OR REPLACE FUNCTION public.qr_label_status(p_jti uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN (SELECT jsonb_build_object('jti', jti, 'family', family, 'ref_id', ref_id, 'code', code,
                                    'status', status, 'kid', kid, 'issued_at', issued_at,
                                    'expires_at', expires_at, 'revoked_at', revoked_at,
                                    'superseded_by', superseded_by, 'updated_at', updated_at)
            FROM public.qr_signed_labels WHERE jti = p_jti);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['qr_label_write_allowed(text, text, text)', 'qr_label_require_write(text, text, text)',
                           'qr_label_issue(uuid, text, text, text, text, timestamptz)',
                           'qr_label_revoke_target(uuid)', 'qr_label_revoke(uuid, text)',
                           'qr_label_status(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['sham_app', 'pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.qr_label_write_allowed(text, text, text), '
        || 'public.qr_label_issue(uuid, text, text, text, text, timestamptz), '
        || 'public.qr_label_revoke_target(uuid), public.qr_label_revoke(uuid, text), '
        || 'public.qr_label_status(uuid) TO %I', f);
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE def text; anchor text := '(''wh_movements'', ''delete'', ''warehouse'', ''ARRAY[''''warehouse'''']''),'; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''qr_signed_labels''' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_plan: wh_movements anchor found % times, expected exactly 1', n; END IF;
    EXECUTE replace(def, anchor, anchor || ' (''qr_signed_labels'', ''mixed'', ''*'', ''CASE WHEN t.family IN (''''warehouse_item'''',''''warehouse_serial'''',''''site_sign'''') THEN ARRAY[''''warehouse''''] WHEN t.family IN (''''library_form'''',''''document'''') THEN ARRAY[''''documents''''] WHEN t.family = ''''asset'''' THEN ARRAY[''''sites''''] WHEN t.family = ''''register_record'''' THEN coalesce((SELECT CASE WHEN public.data_reset_register_part(r.register_key) IS NULL THEN ''''{}''''::text[] ELSE ARRAY[public.data_reset_register_part(r.register_key)] END FROM public.register_records r WHERE r.id::text = t.ref_id OR r.entity_id::text = t.ref_id ORDER BY r.is_current DESC LIMIT 1), ARRAY[''''sites'''']) ELSE ARRAY[''''sites''''] END''),');
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := '''site_sign_claims'', ''site_sign_links'', ''site_sign_lines'', ''site_sign_receipts'', ''wh_movement_lines'', ''wh_movements'','; n int;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''qr_signed_labels''' IN def) = 0 THEN
    n := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF n <> 1 THEN RAISE EXCEPTION 'data_reset_core: site_sign delete-order anchor found % times, expected exactly 1', n; END IF;
    EXECUTE replace(def, anchor, '''qr_signed_labels'', ' || anchor);
  END IF;
END $$;

-- The reset owner reads and deletes the classified table (9974 pattern).
GRANT SELECT, DELETE ON public.qr_signed_labels TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('qr_labels_guard_registry_reset_applied', 'workflow', NULL,
        jsonb_build_object('migration', 12522, 'registered', 1, 'classified', 1),
        'The signed QR label register closed behind definer doors with a per-family write guard, its settings key declared in the central registry, and its table classified for the data reset (migration 12522).');
