-- 202701021249_qr_labels_guard_registry_reset (contract 0.15.12522): the signed QR
-- label register of migration 12521 closed behind definer doors.
-- Mirror: db/sql/202701021249_qr_labels_guard_registry_reset.sql (kept byte-identical).
--
-- Migration 12521 created qr_signed_labels with a read policy USING (true)
-- and direct SELECT/INSERT/UPDATE for the application roles, and the API
-- issued or revoked a label for any signed-in caller without checking the
-- owning family. Issuing supersedes the previous active label of the same
-- family and reference, so that was a write on another family's register.
-- Here the table is reachable only through qr_label_issue / qr_label_revoke /
-- qr_label_status / qr_label_revoke_target (SECURITY DEFINER, owner
-- sham_definer): the write doors first resolve the reference in its owning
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
-- Guard doors and RLS only, deliberately: in lexical migration order 12522
-- sorts before the settings registry (9639) and before the data-reset
-- anchors (9974), so declaring qr_labels.trust in settings_registry or
-- classifying qr_signed_labels for the data reset here would fail on a
-- fresh database. Both live in this carrier's own 9974_warehouse_registry_
-- reset instead, which sorts after the table (12521), the registry (9639)
-- and the settings engine (9640), and before 9979. Nothing in this file
-- touches settings_registry or the data_reset_* functions.

SELECT set_config('app.region_ids', '*', true);

-- The register is no longer readable by everyone and no longer writable
-- directly by the application roles; the definer doors below are the way in.
DROP POLICY IF EXISTS rls_select ON public.qr_signed_labels;
CREATE POLICY rls_select ON public.qr_signed_labels FOR SELECT
  TO sham_app, pmis_app
  USING (public.app_actor_is_system_admin() OR issued_by = public.app_actor() OR revoked_by = public.app_actor());

DO $$ BEGIN
  REVOKE ALL ON public.qr_signed_labels FROM PUBLIC;
  GRANT SELECT, INSERT, UPDATE ON public.qr_signed_labels TO sham_definer;
  -- One REVOKE naming both application roles that exist (app_grants.sql
  -- grants sham_app directly, so revoking sham_app alone would leave the
  -- direct grant in place); roles absent on a fresh database are skipped.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app')) THEN
    EXECUTE 'REVOKE ALL ON public.qr_signed_labels FROM '
      || (SELECT string_agg(quote_ident(rolname), ', ' ORDER BY rolname)
            FROM pg_roles WHERE rolname IN ('sham_app', 'sham_app'));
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
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['sham_app', 'sham_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.qr_label_write_allowed(text, text, text), '
        || 'public.qr_label_issue(uuid, text, text, text, text, timestamptz), '
        || 'public.qr_label_revoke_target(uuid), public.qr_label_revoke(uuid, text), '
        || 'public.qr_label_status(uuid) TO %I', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('qr_labels_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 12522, 'guard_doors', 4),
        'The signed QR label register closed behind definer doors with a per-family write guard and a restricted read policy (migration 12522; the registry declaration and data-reset classification live in 9974, after 9639 in lexical order).');
