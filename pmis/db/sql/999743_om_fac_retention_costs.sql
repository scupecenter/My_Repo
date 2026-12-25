-- 999743_om_fac_retention_costs (O&M PR7 of 8): FAC, retention release
-- (building on the payment-milestone PO/IPC carrier #4452 / 999997), warranty
-- fault routing, CAPEX/OPEX cost lines and financial material reconciliation.
-- OFF by default. Mirror: db/sql/999743_om_fac_retention_costs.sql (identical).
--
-- WHAT
--   * om_fac_certificates: Final Acceptance per project/site/contractor.
--     Issuing requires no open critical fault in scope and DLP ended (or a
--     recorded waiver reason by a System Admin with step-up). FAC ends
--     contract custody: an append-only om_custody_transfers row moves
--     contract_owner custody to operational_custody (OM), dual-custody model.
--   * om_retention_releases: the retention (holdback) released against an
--     issued FAC, carrying the existing PO/IPC references from #4452
--     (procurement order + ipc_no) instead of a parallel finance ledger.
--     Creator never approves their own release; release emits via Outbox.
--   * Warranty routing: om_fault_warranty_route decides, for one fault,
--     whether it is a warranty/DLP fault (open warranty_dlp claim for the
--     site, or FAC not yet issued while DLP runs) and then creates exactly
--     one corrective_work_orders entry draft for the contractor (the 999999
--     pattern, idempotent), or an O&M fault that stays in om_faults.
--   * om_cost_lines: CAPEX/OPEX lines per project/fault/contractor with
--     custody holder; material reconciliation is financial: variance_qty =
--     issued - returned - consumed, variance_value = variance_qty x unit
--     cost; a line with non-zero variance cannot close without a reason and
--     a second-person approval recorded on the line.
-- Every door passes om_scope_check (999741) for its service surface
-- (documents for FAC, exports for retention, rules for routing, audit for
-- reconciliation reads): FORCE RLS + custody scope + project scope hold
-- unchanged. On-premise; project_id NOT NULL; contractors + custody holder
-- named wherever money or material moves; no tenant/SaaS; no trigger
-- dropped; AI can_execute hard false (AI proposes, a person approves).
-- Dependency: stacked on PR5/PR6 (999741/999742); O&M core PR1-PR4 not on
-- main, see 999741. 999743 verified free on main ab8e521fad8e and in
-- migration-reservations.md 2026-12-26; sorts after 999742, before 9997 sweep.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.fac',
        '{"version": 0, "enabled": false, "retention_release_pct": 100, "require_dlp_end": true, "material_variance_tolerance_qty": 0, "ai": {"can_execute": false}}'::jsonb,
        'O&M FAC and costs (999743): switch (off by default), retention release percent on FAC, DLP-end requirement and material variance tolerance. AI can_execute stays false. Changed only through admin_save_om_fac.',
        now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_fac' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_fac BEFORE INSERT ON public.settings FOR EACH ROW
      WHEN (NEW.key = 'om.fac') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_fac_update' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_fac_update BEFORE UPDATE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.fac' OR NEW.key = 'om.fac') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_fac_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_fac_delete BEFORE DELETE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.fac') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.fac', 'data', 'object',
   '{"version": 0, "enabled": false, "retention_release_pct": 100, "require_dlp_end": true, "material_variance_tolerance_qty": 0, "ai": {"can_execute": false}}'::jsonb,
   'admin_save_om_fac', '/admin/settings/operations/om-fac',
   'O&M FAC and costs (999743): switch (off by default), retention release percent, DLP-end requirement, material variance tolerance; AI can_execute hard false.',
   'om fac (999743): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","retention_release_pct","require_dlp_end","material_variance_tolerance_qty","ai"]}'::jsonb,
   '{"control":"json","section":"operations/om-fac","label_en":"O&M FAC and costs","label_ar":"القبول النهائي والتكاليف","order":121}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/operations/om-fac","en":"O&M FAC settings screen","ar":"شاشة إعدادات القبول النهائي"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.om_custody_transfers (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  site_id              uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  discipline           text NOT NULL DEFAULT 'site_hub' CHECK (discipline IN ('site_hub','grid_power','optical_fiber','other')),
  custody_kind         text NOT NULL CHECK (custody_kind IN ('contract_owner','operational_custody')),
  from_holder          text NOT NULL CHECK (char_length(btrim(from_holder)) BETWEEN 1 AND 200),
  to_holder            text NOT NULL CHECK (char_length(btrim(to_holder)) BETWEEN 1 AND 200),
  contractor_record_id uuid,
  custody_holder_id    uuid REFERENCES public.users (id) ON DELETE SET NULL,
  reason               text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  ai_can_execute       boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  created_by           uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS om_custody_transfers_project_idx
  ON public.om_custody_transfers (project_id, site_id, created_at DESC);
COMMENT ON TABLE public.om_custody_transfers IS '999743: append-only dual custody transfers by site and discipline (contract_owner vs operational_custody DELIVERY/OM).';

CREATE TABLE IF NOT EXISTS public.om_fac_certificates (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  site_id              uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  contractor_record_id uuid NOT NULL,
  custody_holder_id    uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  status               text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','rejected')),
  dlp_end              date,
  waiver_reason        text CHECK (waiver_reason IS NULL OR char_length(btrim(waiver_reason)) BETWEEN 3 AND 1000),
  retention_total      numeric(18,2) NOT NULL DEFAULT 0 CHECK (retention_total >= 0),
  currency             text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  issued_by            uuid REFERENCES public.users (id) ON DELETE SET NULL,
  issued_at            timestamptz,
  ai_can_execute       boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  version              integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by           uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'issued' OR (issued_by IS NOT NULL AND issued_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS om_fac_one_issued
  ON public.om_fac_certificates (project_id, coalesce(site_id, '00000000-0000-0000-0000-000000000000'::uuid), contractor_record_id)
  WHERE status = 'issued';
CREATE INDEX IF NOT EXISTS om_fac_project_idx ON public.om_fac_certificates (project_id, status);
COMMENT ON TABLE public.om_fac_certificates IS '999743: Final Acceptance certificates; issuing ends contract custody and unlocks retention release.';

CREATE TABLE IF NOT EXISTS public.om_retention_releases (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fac_id               uuid NOT NULL REFERENCES public.om_fac_certificates (id) ON DELETE RESTRICT,
  project_id           uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  contractor_record_id uuid NOT NULL,
  custody_holder_id    uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  amount               numeric(18,2) NOT NULL CHECK (amount > 0),
  currency             text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  po_ref               text CHECK (po_ref IS NULL OR char_length(btrim(po_ref)) BETWEEN 1 AND 200),
  ipc_no               text CHECK (ipc_no IS NULL OR char_length(btrim(ipc_no)) BETWEEN 1 AND 200),
  status               text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','released','rejected')),
  requested_by         uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  approved_by          uuid REFERENCES public.users (id) ON DELETE SET NULL,
  released_at          timestamptz,
  ai_can_execute       boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  version              integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (approved_by IS NULL OR approved_by <> requested_by),
  CHECK (status <> 'released' OR (approved_by IS NOT NULL AND released_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS om_retention_project_idx ON public.om_retention_releases (project_id, status);
COMMENT ON TABLE public.om_retention_releases IS '999743: retention (holdback) releases against an issued FAC, carrying PO/IPC references from #4452; creator never approves.';

CREATE TABLE IF NOT EXISTS public.om_cost_lines (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  fault_id             uuid REFERENCES public.om_faults (id) ON DELETE SET NULL,
  contractor_record_id uuid,
  custody_holder_id    uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  cost_class           text NOT NULL CHECK (cost_class IN ('CAPEX','OPEX')),
  description          text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 400),
  amount               numeric(18,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  currency             text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  material_ref         text CHECK (material_ref IS NULL OR char_length(btrim(material_ref)) BETWEEN 1 AND 200),
  qty_issued           numeric(18,4) NOT NULL DEFAULT 0 CHECK (qty_issued >= 0),
  qty_returned         numeric(18,4) NOT NULL DEFAULT 0 CHECK (qty_returned >= 0),
  qty_consumed         numeric(18,4) NOT NULL DEFAULT 0 CHECK (qty_consumed >= 0),
  unit_cost            numeric(18,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  variance_qty         numeric(18,4) GENERATED ALWAYS AS (qty_issued - qty_returned - qty_consumed) STORED,
  variance_value       numeric(18,2) GENERATED ALWAYS AS
    (round((qty_issued - qty_returned - qty_consumed) * unit_cost, 2)) STORED,
  status               text NOT NULL DEFAULT 'open' CHECK (status IN ('open','reconciled','closed')),
  variance_reason      text CHECK (variance_reason IS NULL OR char_length(btrim(variance_reason)) BETWEEN 3 AND 1000),
  variance_approved_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  ai_can_execute       boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  version              integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by           uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (qty_returned + qty_consumed <= qty_issued OR variance_reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS om_cost_lines_project_idx
  ON public.om_cost_lines (project_id, cost_class, status);
CREATE INDEX IF NOT EXISTS om_cost_lines_fault_idx ON public.om_cost_lines (fault_id) WHERE fault_id IS NOT NULL;
COMMENT ON TABLE public.om_cost_lines IS '999743: CAPEX/OPEX lines with financial material reconciliation (variance qty and value generated, never hand-written).';

CREATE OR REPLACE FUNCTION public.om_custody_transfers_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'om_custody_transfers is append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_custody_transfers_immutable'
                   AND tgrelid = 'public.om_custody_transfers'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER om_custody_transfers_immutable BEFORE UPDATE OR DELETE ON public.om_custody_transfers
      FOR EACH ROW EXECUTE FUNCTION public.om_custody_transfers_guard();
  END IF;
END $$;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_custody_transfers','om_fac_certificates','om_retention_releases','om_cost_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'rls_definer') THEN
      EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'om_project_scope') THEN
      EXECUTE format('CREATE POLICY om_project_scope ON public.%I AS RESTRICTIVE TO sham_app, pmis_app USING (public.app_project_visible(project_id)) WITH CHECK (public.app_project_visible(project_id))', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON public.%I FROM %I', t, r);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO pmis_definer', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('GRANT SELECT, DELETE ON public.%I TO pmis_reset_owner', t);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'om.fac'),
    '{"version":0,"enabled":false,"retention_release_pct":100,"require_dlp_end":true,"material_variance_tolerance_qty":0,"ai":{"can_execute":false}}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.om_fac_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_fac_cfg();
BEGIN
  PERFORM public.om_require_actor();
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'O&M FAC and costs are switched off in Settings.'));
  END IF;
  RETURN cfg;
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_emit(p_event text, p_subject jsonb, p_dedupe text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE prior text := coalesce(current_setting('app.automation_emit', true), '');
BEGIN
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN RETURN; END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN RETURN; END IF;
  BEGIN
    PERFORM public.automation_emit_event('om_fac', 'om_' || p_event, p_subject, p_dedupe);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.automation_event_outbox (source, event, subject, subject_key, dedupe_key, status, attempts, last_error, available_at)
    VALUES ('om_fac', 'om_' || p_event, p_subject, public.automation_event_subject_key(p_subject, p_dedupe), p_dedupe, 'pending', 0, left(SQLERRM, 500), now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END;
  PERFORM set_config('app.automation_emit', prior, true);
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  PERFORM public.om_require_actor();
  SELECT * INTO s FROM public.settings WHERE key = 'om.fac';
  RETURN public.om_fac_cfg() || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_om_fac(p_config jsonb, p_reason text, p_version integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; k text; errs jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'om fac: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'om.fac' FOR UPDATE;
  cur := public.om_fac_cfg();
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_config) LOOP
    IF k NOT IN ('enabled','retention_release_pct','require_dlp_end','material_variance_tolerance_qty','ai') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.');
  END IF;
  IF coalesce((p_config -> 'ai' ->> 'can_execute')::boolean, false) THEN
    errs := errs || public.reg_err_item('/ai/can_execute', 'invalid', 'AI can_execute stays false.');
  END IF;
  IF coalesce((p_config ->> 'retention_release_pct')::numeric, -1) NOT BETWEEN 0 AND 100 THEN
    errs := errs || public.reg_err_item('/retention_release_pct', 'invalid', 'Between 0 and 100.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  UPDATE public.settings
     SET value = (p_config || jsonb_build_object('version', v + 1, 'ai', jsonb_build_object('can_execute', false))),
         updated_by = public.app_actor(), updated_at = now()
   WHERE key = 'om.fac';
  PERFORM public.log_audit_write('om_fac_saved', 'setting', 'om.fac', cur, public.om_fac_cfg(), p_reason);
  RETURN public.om_fac_json();
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_create(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.om_fac_certificates%ROWTYPE;
  proj uuid := nullif(p_input ->> 'project_id', '')::uuid;
  contractor uuid := nullif(p_input ->> 'contractor_record_id', '')::uuid;
  custody uuid := nullif(p_input ->> 'custody_holder_id', '')::uuid;
BEGIN
  PERFORM public.om_fac_require_enabled();
  IF proj IS NULL OR contractor IS NULL OR custody IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'project_id, contractor and custody holder are required.'));
  END IF;
  IF NOT public.om_scope_check('documents', proj, contractor, custody) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  INSERT INTO public.om_fac_certificates
    (project_id, site_id, contractor_record_id, custody_holder_id, dlp_end,
     retention_total, currency, created_by)
  VALUES (proj, nullif(p_input ->> 'site_id', '')::uuid, contractor, custody,
     nullif(p_input ->> 'dlp_end', '')::date,
     coalesce((p_input ->> 'retention_total')::numeric, 0),
     coalesce(nullif(p_input ->> 'currency', ''), 'LYD'), public.app_actor())
  RETURNING * INTO f;
  PERFORM public.log_audit_write('om_fac_created', 'om_fac', f.id::text, NULL,
    jsonb_build_object('project_id', proj, 'contractor_record_id', contractor), NULL);
  RETURN to_jsonb(f) || jsonb_build_object('ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_fac_issue(p_fac uuid, p_waiver_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_fac_require_enabled(); f public.om_fac_certificates%ROWTYPE;
BEGIN
  SELECT * INTO f FROM public.om_fac_certificates WHERE id = p_fac FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_scope_check('documents', f.project_id, f.contractor_record_id, f.custody_holder_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  IF f.status <> 'draft' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a draft FAC can be issued.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.om_faults x WHERE x.project_id = f.project_id
               AND (f.site_id IS NULL OR x.site_id = f.site_id)
               AND x.severity = 'critical'
               AND x.status IN ('reported','assigned','dispatched','in_progress')) THEN
    PERFORM public.wf_err('open_snags', jsonb_build_object('detail', 'Open critical faults block FAC.'));
  END IF;
  IF coalesce((cfg ->> 'require_dlp_end')::boolean, true)
     AND f.dlp_end IS NOT NULL AND f.dlp_end > current_date THEN
    IF coalesce(btrim(p_waiver_reason), '') = '' OR NOT public.app_actor_is_system_admin()
       OR NOT public.app_ctx_stepup() THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
        'DLP has not ended; a System Admin waiver with reason and step-up is required.'));
    END IF;
  END IF;
  UPDATE public.om_fac_certificates
     SET status = 'issued', issued_by = public.app_actor(), issued_at = now(),
         waiver_reason = nullif(btrim(p_waiver_reason), ''), version = version + 1, updated_at = now()
   WHERE id = f.id RETURNING * INTO f;
  INSERT INTO public.om_custody_transfers
    (project_id, site_id, custody_kind, from_holder, to_holder, contractor_record_id, custody_holder_id, reason, created_by)
  VALUES (f.project_id, f.site_id, 'contract_owner', 'contractor', 'operational_custody:OM',
          f.contractor_record_id, f.custody_holder_id,
          'FAC issued: contract custody ends, operational custody (OM) begins.', public.app_actor());
  PERFORM public.log_audit_write('om_fac_issued', 'om_fac', f.id::text, NULL,
    jsonb_build_object('project_id', f.project_id, 'retention_total', f.retention_total), p_waiver_reason);
  PERFORM public.om_fac_emit('fac_issued',
    jsonb_build_object('event_name', 'om.fac_issued', 'record_id', f.id::text, 'fac_id', f.id::text,
      'project_id', f.project_id, 'site_id', f.site_id, 'contractor_record_id', f.contractor_record_id),
    'om:fac_issued:' || f.id::text || ':' || f.version::text);
  RETURN to_jsonb(f) || jsonb_build_object('ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_retention_request(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_fac_require_enabled();
  f public.om_fac_certificates%ROWTYPE; r public.om_retention_releases%ROWTYPE;
  amt numeric := coalesce((p_input ->> 'amount')::numeric, 0); already numeric;
BEGIN
  SELECT * INTO f FROM public.om_fac_certificates
   WHERE id = nullif(p_input ->> 'fac_id', '')::uuid FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_scope_check('exports', f.project_id, f.contractor_record_id, f.custody_holder_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  IF f.status <> 'issued' THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Retention releases only against an issued FAC.'));
  END IF;
  SELECT coalesce(sum(amount), 0) INTO already FROM public.om_retention_releases
   WHERE fac_id = f.id AND status IN ('requested','approved','released');
  IF amt <= 0 OR already + amt > f.retention_total * coalesce((cfg ->> 'retention_release_pct')::numeric, 100) / 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'Amount exceeds the releasable retention for this FAC.'));
  END IF;
  INSERT INTO public.om_retention_releases
    (fac_id, project_id, contractor_record_id, custody_holder_id, amount, currency, po_ref, ipc_no, requested_by)
  VALUES (f.id, f.project_id, f.contractor_record_id, f.custody_holder_id, amt, f.currency,
          nullif(p_input ->> 'po_ref', ''), nullif(p_input ->> 'ipc_no', ''), public.app_actor())
  RETURNING * INTO r;
  PERFORM public.log_audit_write('om_retention_requested', 'om_retention', r.id::text, NULL,
    jsonb_build_object('project_id', f.project_id, 'amount', amt, 'ipc_no', r.ipc_no), NULL);
  RETURN to_jsonb(r) || jsonb_build_object('ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_retention_decide(p_release uuid, p_action text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_retention_releases%ROWTYPE; nxt text;
BEGIN
  PERFORM public.om_fac_require_enabled();
  SELECT * INTO r FROM public.om_retention_releases WHERE id = p_release FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_scope_check('exports', r.project_id, r.contractor_record_id, r.custody_holder_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  nxt := CASE
    WHEN p_action = 'approve' AND r.status = 'requested' THEN 'approved'
    WHEN p_action = 'release' AND r.status = 'approved' THEN 'released'
    WHEN p_action = 'reject' AND r.status IN ('requested','approved') THEN 'rejected'
    ELSE NULL END;
  IF nxt IS NULL THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
      'Cannot ' || coalesce(p_action, '?') || ' a retention release in status ' || r.status || '.'));
  END IF;
  IF p_action IN ('approve','release') AND public.app_actor() = r.requested_by THEN
    PERFORM public.wf_err('self_approval_forbidden', jsonb_build_object('detail',
      'The requester cannot approve or release their own retention release.'));
  END IF;
  UPDATE public.om_retention_releases SET
    status = nxt,
    approved_by = CASE WHEN p_action = 'approve' THEN public.app_actor() ELSE approved_by END,
    released_at = CASE WHEN p_action = 'release' THEN now() ELSE released_at END,
    version = version + 1, updated_at = now()
  WHERE id = r.id RETURNING * INTO r;
  PERFORM public.log_audit_write('om_retention_' || nxt, 'om_retention', r.id::text, NULL,
    jsonb_build_object('project_id', r.project_id, 'amount', r.amount), NULL);
  IF nxt = 'released' THEN
    PERFORM public.om_fac_emit('retention_released',
      jsonb_build_object('event_name', 'om.retention_released', 'record_id', r.id::text,
        'project_id', r.project_id, 'amount', r.amount, 'currency', r.currency, 'ipc_no', r.ipc_no),
      'om:retention_released:' || r.id::text || ':' || r.version::text);
  END IF;
  RETURN to_jsonb(r) || jsonb_build_object('ai_can_execute', false);
END $$;

-- Warranty routing: DLP/warranty faults go to the contractor as exactly one
-- corrective_work_orders entry draft; everything else stays an O&M fault.
CREATE OR REPLACE FUNCTION public.om_fault_warranty_route(p_fault uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.om_faults%ROWTYPE; warranty boolean; cwo_id uuid;
BEGIN
  PERFORM public.om_fac_require_enabled();
  SELECT * INTO f FROM public.om_faults WHERE id = p_fault;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_scope_check('rules', f.project_id, f.contractor_record_id, f.custody_holder_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  warranty := EXISTS (SELECT 1 FROM public.register_records r
                       WHERE r.register_key = 'warranty_dlp' AND r.is_current AND r.state <> 'voided'
                         AND coalesce(r.data ->> 'claim_status', '') IN ('Raised','Accepted')
                         AND (r.site_id = f.site_id OR r.data ->> 'project_id' = f.project_id::text))
           OR EXISTS (SELECT 1 FROM public.om_fac_certificates c
                       WHERE c.project_id = f.project_id
                         AND (f.site_id IS NULL OR c.site_id = f.site_id)
                         AND c.status <> 'issued' AND c.dlp_end IS NOT NULL AND c.dlp_end >= current_date);
  IF warranty AND f.contractor_record_id IS NOT NULL THEN
    SELECT id INTO cwo_id FROM public.register_records c
     WHERE c.register_key = 'corrective_work_orders'
       AND c.data ->> 'source_om_fault_id' = f.id::text AND c.state <> 'voided'
     LIMIT 1;
    IF cwo_id IS NULL THEN
      INSERT INTO public.register_records
        (entity_id, register_key, site_id, is_global, is_current, state, created_by, data, source)
      VALUES (gen_random_uuid(), 'corrective_work_orders', f.site_id, false, true, 'entry', public.app_actor(),
        jsonb_build_object('wo_no', 'CWO-OM-' || left(f.id::text, 8), 'title', f.title,
          'source', 'Warranty', 'priority', CASE f.severity WHEN 'critical' THEN 'High' ELSE 'Medium' END,
          'status', 'Reported', 'reported_date', to_char(current_date, 'YYYY-MM-DD'),
          'contractor_record_id', f.contractor_record_id::text,
          'source_register', 'om_faults', 'source_om_fault_id', f.id::text,
          'project_id', f.project_id::text),
        'automation')
      RETURNING id INTO cwo_id;
    END IF;
    PERFORM public.log_audit_write('om_fault_warranty_routed', 'om_fault', f.id::text, NULL,
      jsonb_build_object('project_id', f.project_id, 'corrective_work_order_id', cwo_id), NULL);
    RETURN jsonb_build_object('route', 'warranty_contractor', 'fault_id', f.id,
      'corrective_work_order_id', cwo_id, 'ai_can_execute', false);
  END IF;
  RETURN jsonb_build_object('route', 'om_operations', 'fault_id', f.id, 'ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_cost_line_create(p_input jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.om_cost_lines%ROWTYPE;
  proj uuid := nullif(p_input ->> 'project_id', '')::uuid;
  contractor uuid := nullif(p_input ->> 'contractor_record_id', '')::uuid;
  custody uuid := nullif(p_input ->> 'custody_holder_id', '')::uuid;
BEGIN
  PERFORM public.om_fac_require_enabled();
  IF proj IS NULL OR custody IS NULL OR coalesce(p_input ->> 'cost_class', '') NOT IN ('CAPEX','OPEX') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'project_id, custody holder and CAPEX/OPEX class are required.'));
  END IF;
  IF NOT public.om_scope_check('audit', proj, contractor, custody) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  INSERT INTO public.om_cost_lines
    (project_id, fault_id, contractor_record_id, custody_holder_id, cost_class, description,
     amount, currency, material_ref, qty_issued, qty_returned, qty_consumed, unit_cost, created_by)
  VALUES (proj, nullif(p_input ->> 'fault_id', '')::uuid, contractor, custody,
     p_input ->> 'cost_class', btrim(p_input ->> 'description'),
     coalesce((p_input ->> 'amount')::numeric, 0), coalesce(nullif(p_input ->> 'currency', ''), 'LYD'),
     nullif(p_input ->> 'material_ref', ''),
     coalesce((p_input ->> 'qty_issued')::numeric, 0), coalesce((p_input ->> 'qty_returned')::numeric, 0),
     coalesce((p_input ->> 'qty_consumed')::numeric, 0), coalesce((p_input ->> 'unit_cost')::numeric, 0),
     public.app_actor())
  RETURNING * INTO c;
  PERFORM public.log_audit_write('om_cost_line_created', 'om_cost_line', c.id::text, NULL,
    jsonb_build_object('project_id', proj, 'cost_class', c.cost_class, 'variance_value', c.variance_value), NULL);
  RETURN to_jsonb(c) || jsonb_build_object('ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_cost_line_close(p_line uuid, p_variance_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_fac_require_enabled(); c public.om_cost_lines%ROWTYPE;
  tol numeric := coalesce((cfg ->> 'material_variance_tolerance_qty')::numeric, 0);
BEGIN
  SELECT * INTO c FROM public.om_cost_lines WHERE id = p_line FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.om_scope_check('audit', c.project_id, c.contractor_record_id, c.custody_holder_id) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project or custody scope.'));
  END IF;
  IF c.status = 'closed' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Cost line is already closed.'));
  END IF;
  IF abs(c.variance_qty) > tol THEN
    IF coalesce(btrim(p_variance_reason), '') = '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        'Material variance ' || c.variance_qty || ' (' || c.variance_value || ' ' || c.currency
        || ') needs a reason and second-person approval before closing.'));
    END IF;
    IF public.app_actor() = c.created_by THEN
      PERFORM public.wf_err('self_approval_forbidden', jsonb_build_object('detail',
        'The creator cannot approve their own material variance.'));
    END IF;
  END IF;
  UPDATE public.om_cost_lines SET
    status = 'closed',
    variance_reason = coalesce(nullif(btrim(p_variance_reason), ''), variance_reason),
    variance_approved_by = CASE WHEN abs(variance_qty) > tol THEN public.app_actor() ELSE variance_approved_by END,
    version = version + 1, updated_at = now()
  WHERE id = c.id RETURNING * INTO c;
  PERFORM public.log_audit_write('om_cost_line_closed', 'om_cost_line', c.id::text, NULL,
    jsonb_build_object('project_id', c.project_id, 'variance_qty', c.variance_qty,
      'variance_value', c.variance_value), p_variance_reason);
  RETURN to_jsonb(c) || jsonb_build_object('ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_cost_summary(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.om_fac_require_enabled();
  IF NOT public.om_scope_check('reports', p_project, NULL, NULL) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  RETURN jsonb_build_object(
    'project_id', p_project,
    'capex_total', coalesce((SELECT sum(amount) FROM public.om_cost_lines
      WHERE project_id = p_project AND cost_class = 'CAPEX'), 0),
    'opex_total', coalesce((SELECT sum(amount) FROM public.om_cost_lines
      WHERE project_id = p_project AND cost_class = 'OPEX'), 0),
    'open_variance_value', coalesce((SELECT sum(variance_value) FROM public.om_cost_lines
      WHERE project_id = p_project AND status <> 'closed'), 0),
    'retention_released', coalesce((SELECT sum(amount) FROM public.om_retention_releases
      WHERE project_id = p_project AND status = 'released'), 0),
    'ai_can_execute', false);
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_fac_cfg()','om_fac_require_enabled()','om_fac_emit(text,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'om_fac_json()','admin_save_om_fac(jsonb,text,integer)','om_fac_create(jsonb)',
    'om_fac_issue(uuid,text)','om_retention_request(jsonb)','om_retention_decide(uuid,text)',
    'om_fault_warranty_route(uuid)','om_cost_line_create(jsonb)','om_cost_line_close(uuid,text)',
    'om_cost_summary(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_cost_lines','om_retention_releases','om_fac_certificates','om_custody_transfers'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN
        RAISE EXCEPTION 'data_reset_plan: the site_weather row was not found';
      END IF;
      def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
        '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''' || t || ''', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
      EXECUTE def;
    END IF;
    def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''site_weather''' IN def) = 0 THEN
        RAISE EXCEPTION 'data_reset_core: the site_weather anchor was not found';
      END IF;
      def := replace(def, '''site_weather'', ', '''site_weather'', ''' || t || ''', ');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'om_fac_applied', 'setting', 'om.fac',
        jsonb_build_object('migration', 999743, 'enabled', false, 'ai_can_execute', false),
        'Migration 999743: FAC, retention release over PO/IPC (#4452), warranty fault routing, CAPEX/OPEX and financial material reconciliation; off by default.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_fac_applied');
