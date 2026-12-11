-- 9698_pmo_audit_packages: scheduled audit/compliance packages and controlled documents (PMO bundle J-4, H-10 + H-14, 2026-12-11).
-- Mirror: db/sql/9698_pmo_audit_packages.sql (kept byte-identical to prisma/migrations/9698_pmo_audit_packages/migration.sql).
--
-- WHAT THIS ADDS. On main, the audit log exists but has no grouped output, and the document centre exists
-- but no gate carries a linked evidence package. This migration adds both:
--   1. pmo_audit_packages + pmo_audit_package_items: a scheduled evidence package (portfolio, kind gate,
--      approval, audit_log or retention, period, status draft or sealed). Building a package counts the
--      evidence it covers and stores the counts and the id ranges — it never copies the audit log. A
--      package of kind audit_log covers at most 31 days and 5000 rows; a package of kind retention cites
--      the archive of #2928 (audit_log_archive) when it exists, and otherwise records retention_basis
--      unavailable_until_2928 with no retention proof. Sealing writes a SHA-256 over the item range
--      (the same shape as the sealed audit exports), so an external auditor can recompute it.
--   2. pmo_gate_evidence: a document file linked to a gate (gate code, optional site, optional project,
--      the document_files row). The file itself stays in the document centre; this table is the link.
--   3. pmo_controlled_documents: a controlled document (portfolio, document file, control status draft,
--      controlled or superseded, the gate it evidences). Only forward transitions are allowed:
--      draft to controlled to superseded.
--   4. pmo_audit_package_build() / pmo_audit_package_seal() / pmo_gate_evidence_save() /
--      pmo_controlled_document_save(): guarded writers (admin.settings edit, a reason). Building or
--      sealing a package needs audit.packages_enabled on (default OFF); controlled documents need
--      documents.controlled_enabled on (default OFF). Readers enforce portfolio membership.
-- DEPENDENCIES. J-1 (projects, portfolios); J-2 (the unified audit log and gate decisions feed the
-- packages); #2928 (2928) or #3829 (1844, HELD) for retention proof. No behaviour change to old migrations.
-- RESET. Packages and items are configuration-ish evidence (KEEP); gate evidence and controlled documents
-- are project data (DELETE, part 'sites').
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.pmo_audit_packages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id    uuid NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('gate', 'approval', 'audit_log', 'retention')),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sealed')),
  period_start    date NOT NULL,
  period_end      date NOT NULL,
  evidence_jsonb  jsonb NOT NULL DEFAULT '{}'::jsonb,
  retention_basis text NOT NULL DEFAULT 'not_applicable' CHECK (retention_basis IN ('not_applicable', 'retention_2928', 'unavailable_until_2928')),
  sealed_by       uuid REFERENCES public.users (id),
  sealed_at       timestamptz,
  created_by      uuid REFERENCES public.users (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (period_start <= period_end)
);
CREATE INDEX IF NOT EXISTS pmo_audit_packages_portfolio ON public.pmo_audit_packages (portfolio_id);

CREATE TABLE IF NOT EXISTS public.pmo_audit_package_items (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id    uuid NOT NULL REFERENCES public.pmo_audit_packages (id) ON DELETE CASCADE,
  evidence_kind text NOT NULL CHECK (evidence_kind IN ('gate_decision', 'approval', 'audit_row', 'retention_proof')),
  ref_id        text NOT NULL CHECK (char_length(btrim(ref_id)) BETWEEN 1 AND 200),
  detail        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_audit_package_items_package ON public.pmo_audit_package_items (package_id);

CREATE TABLE IF NOT EXISTS public.pmo_gate_evidence (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gate_code        text NOT NULL CHECK (char_length(btrim(gate_code)) BETWEEN 1 AND 40),
  site_id          uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  project_id       uuid,
  document_file_id uuid NOT NULL REFERENCES public.document_files (id) ON DELETE CASCADE,
  kind             text NOT NULL DEFAULT 'evidence' CHECK (kind IN ('evidence', 'approval', 'minutes')),
  added_by         uuid REFERENCES public.users (id),
  added_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_gate_evidence_gate ON public.pmo_gate_evidence (gate_code);
CREATE INDEX IF NOT EXISTS pmo_gate_evidence_project ON public.pmo_gate_evidence (project_id);

CREATE TABLE IF NOT EXISTS public.pmo_controlled_documents (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id     uuid NOT NULL,
  document_file_id uuid NOT NULL REFERENCES public.document_files (id) ON DELETE CASCADE,
  control_status   text NOT NULL DEFAULT 'draft' CHECK (control_status IN ('draft', 'controlled', 'superseded')),
  gate_code        text CHECK (gate_code IS NULL OR char_length(btrim(gate_code)) BETWEEN 1 AND 40),
  added_by         uuid REFERENCES public.users (id),
  added_at         timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  row_version      integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);
CREATE INDEX IF NOT EXISTS pmo_controlled_documents_portfolio ON public.pmo_controlled_documents (portfolio_id);
CREATE INDEX IF NOT EXISTS pmo_controlled_documents_gate ON public.pmo_controlled_documents (gate_code);

-- The SHA-256 over an id range of audit-log rows, so an external auditor can recompute a package seal.
CREATE OR REPLACE FUNCTION public.pmo_audit_log_range_hash(p_first bigint, p_last bigint) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT encode(digest(coalesce(string_agg(
    a.id::text || '|' || a.action || '|' || coalesce(a.entity_type, '') || '|' || coalesce(a.entity_id, ''),
    chr(10) ORDER BY a.id), ''), 'sha256'), 'hex')
  FROM public.audit_log a WHERE a.id BETWEEN p_first AND p_last $$;

CREATE OR REPLACE FUNCTION public.pmo_audit_package_json(p_package uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  SELECT jsonb_build_object(
      'id', p.id, 'portfolio_id', p.portfolio_id, 'kind', p.kind, 'status', p.status,
      'period_start', p.period_start, 'period_end', p.period_end, 'evidence_jsonb', p.evidence_jsonb,
      'retention_basis', p.retention_basis, 'sealed_by', p.sealed_by, 'sealed_at', p.sealed_at,
      'created_at', p.created_at,
      'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', i.id, 'evidence_kind', i.evidence_kind, 'ref_id', i.ref_id, 'detail', i.detail,
          'created_at', i.created_at) ORDER BY i.created_at), '[]'::jsonb)
        FROM public.pmo_audit_package_items i WHERE i.package_id = p.id))
    INTO r FROM public.pmo_audit_packages p WHERE p.id = p_package;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.pmo_features_can_view_portfolio(p_user, (r ->> 'portfolio_id')::uuid) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_audit_packages_json(p_user uuid, p_portfolio uuid, p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'portfolio_id', p.portfolio_id, 'kind', p.kind, 'status', p.status,
      'period_start', p.period_start, 'period_end', p.period_end, 'evidence_jsonb', p.evidence_jsonb,
      'retention_basis', p.retention_basis, 'sealed_at', p.sealed_at, 'created_at', p.created_at,
      'item_count', (SELECT count(*)::int FROM public.pmo_audit_package_items i WHERE i.package_id = p.id))
    ORDER BY p.created_at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_audit_packages p
    WHERE public.pmo_features_can_view_portfolio(p_user, p.portfolio_id)
      AND (p_portfolio IS NULL OR p.portfolio_id = p_portfolio)
      AND (p_kind IS NULL OR p.kind = p_kind);
  RETURN jsonb_build_object('packages', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_gate_evidence_json(p_user uuid, p_gate_code text, p_project uuid, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'gate_code', e.gate_code, 'site_id', e.site_id, 'project_id', e.project_id,
      'document_file_id', e.document_file_id, 'kind', e.kind, 'added_at', e.added_at)
    ORDER BY e.added_at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_gate_evidence e
    WHERE (p_gate_code IS NULL OR e.gate_code = p_gate_code)
      AND (p_project IS NULL OR e.project_id = p_project)
      AND (p_site IS NULL OR e.site_id = p_site);
  RETURN jsonb_build_object('evidence', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_controlled_documents_json(p_user uuid, p_portfolio uuid, p_gate_code text, p_status text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id, 'portfolio_id', d.portfolio_id, 'document_file_id', d.document_file_id,
      'control_status', d.control_status, 'gate_code', d.gate_code, 'row_version', d.row_version,
      'added_at', d.added_at, 'updated_at', d.updated_at)
    ORDER BY d.added_at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_controlled_documents d
    WHERE public.pmo_features_can_view_portfolio(p_user, d.portfolio_id)
      AND (p_portfolio IS NULL OR d.portfolio_id = p_portfolio)
      AND (p_gate_code IS NULL OR d.gate_code = p_gate_code)
      AND (p_status IS NULL OR d.control_status = p_status);
  RETURN jsonb_build_object('documents', rows, 'total', jsonb_array_length(rows));
END $$;

-- Build a package: count the evidence it covers and store the counts and id ranges. An audit_log package
-- covers at most 31 days and 5000 rows; a retention package cites the #2928 archive when it exists.
CREATE OR REPLACE FUNCTION public.pmo_audit_package_build(p_portfolio uuid, p_kind text, p_from date, p_to date, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid; ev jsonb; n bigint; first_id bigint; last_id bigint; rbasis text := 'not_applicable'; g jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('audit.packages_enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/audit/packages_enabled', 'invalid', 'Audit packages are off. Turn them on in Settings > Data > PMO features first.'))));
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('gate', 'approval', 'audit_log', 'retention') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/kind', 'invalid', 'gate, approval, audit_log or retention.'))));
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/period', 'invalid', 'A period from a start date to an end date is required.'))));
  END IF;
  IF p_kind = 'audit_log' AND (p_to - p_from) > 31 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/period', 'invalid', 'An audit-log package covers at most 31 days.'))));
  END IF;
  IF p_kind = 'audit_log' THEN
    SELECT count(*)::bigint, min(id), max(id) INTO n, first_id, last_id FROM public.audit_log a
      WHERE a.at::date BETWEEN p_from AND p_to;
    IF coalesce(n, 0) > 5000 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/period', 'invalid', 'An audit-log package covers at most 5000 rows. Narrow the period.'))));
    END IF;
    ev := jsonb_build_object('row_count', coalesce(n, 0), 'first_id', first_id, 'last_id', last_id,
      'sha256', CASE WHEN first_id IS NULL THEN NULL ELSE public.pmo_audit_log_range_hash(first_id, last_id) END);
  ELSIF p_kind = 'gate' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('gate_code', x.gate_code, 'sites', x.n) ORDER BY x.gate_code), '[]'::jsonb)
      INTO g FROM (SELECT gate_code, count(*)::int AS n FROM public.site_gate_state GROUP BY gate_code) x;
    SELECT count(*)::bigint INTO n FROM public.pmo_gate_evidence e WHERE e.added_at::date BETWEEN p_from AND p_to;
    ev := jsonb_build_object('gate_state_rows', (SELECT count(*)::int FROM public.site_gate_state), 'by_gate', g, 'linked_evidence', n);
  ELSIF p_kind = 'approval' THEN
    SELECT count(*)::bigint INTO n FROM public.audit_log a WHERE a.action = 'approve' AND a.at::date BETWEEN p_from AND p_to;
    ev := jsonb_build_object('approval_rows', n);
  ELSE
    IF to_regclass('public.audit_log_archive') IS NULL THEN
      rbasis := 'unavailable_until_2928';
      SELECT count(*)::bigint INTO n FROM public.audit_log a WHERE a.at::date BETWEEN p_from AND p_to;
      ev := jsonb_build_object('archived_rows', 0, 'unarchived_rows_in_period', n);
    ELSE
      rbasis := 'retention_2928';
      EXECUTE 'SELECT count(*)::bigint FROM public.audit_log_archive a WHERE a.at::date BETWEEN $1 AND $2' INTO n USING p_from, p_to;
      ev := jsonb_build_object('archived_rows', n);
    END IF;
  END IF;
  INSERT INTO public.pmo_audit_packages (portfolio_id, kind, period_start, period_end, evidence_jsonb, retention_basis, created_by)
  VALUES (p_portfolio, p_kind, p_from, p_to, ev, rbasis, public.app_actor()) RETURNING id INTO nid;
  INSERT INTO public.pmo_audit_package_items (package_id, evidence_kind, ref_id, detail)
  VALUES (nid, CASE p_kind WHEN 'gate' THEN 'gate_decision' WHEN 'approval' THEN 'approval' WHEN 'retention' THEN 'retention_proof' ELSE 'audit_row' END,
    p_kind || ':' || p_from::text || '..' || p_to::text, ev);
  PERFORM public.log_audit_write('pmo_audit_package_build', 'audit_package', nid::text, NULL,
    jsonb_build_object('portfolio_id', p_portfolio, 'kind', p_kind, 'evidence', ev), btrim(p_reason));
  RETURN public.pmo_audit_package_json(nid, public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION public.pmo_audit_package_seal(p_package uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p public.pmo_audit_packages%ROWTYPE; h text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('audit.packages_enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/audit/packages_enabled', 'invalid', 'Audit packages are off. Turn them on in Settings > Data > PMO features first.'))));
  END IF;
  SELECT * INTO p FROM public.pmo_audit_packages WHERE id = p_package FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p.status = 'sealed' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'The package is already sealed.'))));
  END IF;
  SELECT encode(digest(coalesce(string_agg(i.id::text || '|' || i.evidence_kind || '|' || i.ref_id, chr(10) ORDER BY i.created_at), ''), 'sha256'), 'hex')
    INTO h FROM public.pmo_audit_package_items i WHERE i.package_id = p_package;
  UPDATE public.pmo_audit_packages SET status = 'sealed', sealed_by = public.app_actor(), sealed_at = now(),
    evidence_jsonb = evidence_jsonb || jsonb_build_object('seal_sha256', h) WHERE id = p_package;
  PERFORM public.log_audit_write('pmo_audit_package_seal', 'audit_package', p_package::text, NULL,
    jsonb_build_object('seal_sha256', h), btrim(p_reason));
  RETURN public.pmo_audit_package_json(p_package, public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION public.pmo_gate_evidence_save(p_gate_code text, p_site uuid, p_project uuid, p_document_file uuid, p_kind text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_gate_code IS NULL OR char_length(btrim(p_gate_code)) NOT BETWEEN 1 AND 40 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/gate_code', 'invalid', '1 to 40 characters.'))));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.document_files f WHERE f.id = p_document_file) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/document_file_id', 'unknown', 'No such document file.'))));
  END IF;
  IF p_site IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = p_site) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/site_id', 'unknown', 'No such site.'))));
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('evidence', 'approval', 'minutes') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/kind', 'invalid', 'evidence, approval or minutes.'))));
  END IF;
  INSERT INTO public.pmo_gate_evidence (gate_code, site_id, project_id, document_file_id, kind, added_by)
  VALUES (btrim(p_gate_code), p_site, p_project, p_document_file, p_kind, public.app_actor()) RETURNING id INTO nid;
  PERFORM public.log_audit_write('pmo_gate_evidence_save', 'gate_evidence', nid::text, NULL,
    jsonb_build_object('gate_code', btrim(p_gate_code), 'document_file_id', p_document_file), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'gate_code', btrim(p_gate_code), 'site_id', p_site, 'project_id', p_project,
    'document_file_id', p_document_file, 'kind', p_kind);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_controlled_document_save(p_id uuid, p_portfolio uuid, p_document_file uuid, p_status text, p_gate_code text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_controlled_documents%ROWTYPE; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('documents.controlled_enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/documents/controlled_enabled', 'invalid', 'Controlled documents are off. Turn them on in Settings > Data > PMO features first.'))));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.document_files f WHERE f.id = p_document_file) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/document_file_id', 'unknown', 'No such document file.'))));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('draft', 'controlled', 'superseded') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/control_status', 'invalid', 'draft, controlled or superseded.'))));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_controlled_documents (portfolio_id, document_file_id, control_status, gate_code, added_by)
    VALUES (p_portfolio, p_document_file, p_status, NULLIF(btrim(coalesce(p_gate_code, '')), ''), public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_controlled_documents WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    IF (t.control_status = 'controlled' AND p_status = 'draft') OR (t.control_status = 'superseded' AND p_status <> 'superseded') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/control_status', 'invalid', 'A controlled document only moves forward: draft to controlled to superseded.'))));
    END IF;
    UPDATE public.pmo_controlled_documents SET portfolio_id = p_portfolio, document_file_id = p_document_file,
      control_status = p_status, gate_code = NULLIF(btrim(coalesce(p_gate_code, '')), ''), updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_controlled_document_create' ELSE 'pmo_controlled_document_update' END, 'controlled_document', nid::text, NULL, jsonb_build_object('id', nid, 'control_status', p_status), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'portfolio_id', p_portfolio, 'document_file_id', p_document_file, 'control_status', p_status, 'gate_code', NULLIF(btrim(coalesce(p_gate_code, '')), ''));
END $$;

DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_gate_evidence_project_fk') THEN
    ALTER TABLE public.pmo_gate_evidence ADD CONSTRAINT pmo_gate_evidence_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
  END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_audit_packages_portfolio_fk') THEN
      ALTER TABLE public.pmo_audit_packages ADD CONSTRAINT pmo_audit_packages_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_controlled_documents_portfolio_fk') THEN
      ALTER TABLE public.pmo_controlled_documents ADD CONSTRAINT pmo_controlled_documents_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_audit_packages', 'pmo_audit_package_items', 'pmo_gate_evidence', 'pmo_controlled_documents'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH t IN ARRAY ARRAY['pmo_audit_packages', 'pmo_audit_package_items', 'pmo_gate_evidence', 'pmo_controlled_documents'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_audit_packages, public.pmo_controlled_documents TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_audit_package_items, public.pmo_gate_evidence TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_audit_log_range_hash(bigint,bigint)', 'pmo_audit_package_json(uuid,uuid)',
                           'pmo_audit_packages_json(uuid,uuid,text)', 'pmo_gate_evidence_json(uuid,text,uuid,uuid)',
                           'pmo_controlled_documents_json(uuid,uuid,text,text)',
                           'pmo_audit_package_build(uuid,text,date,date,text)', 'pmo_audit_package_seal(uuid,text)',
                           'pmo_gate_evidence_save(text,uuid,uuid,uuid,text,text)',
                           'pmo_controlled_document_save(uuid,uuid,uuid,text,text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_audit_log_range_hash(bigint,bigint)', 'pmo_audit_package_json(uuid,uuid)',
                             'pmo_audit_packages_json(uuid,uuid,text)', 'pmo_gate_evidence_json(uuid,text,uuid,uuid)',
                             'pmo_controlled_documents_json(uuid,uuid,text,text)',
                             'pmo_audit_package_build(uuid,text,date,date,text)', 'pmo_audit_package_seal(uuid,text)',
                             'pmo_gate_evidence_save(text,uuid,uuid,uuid,text,text)',
                             'pmo_controlled_document_save(uuid,uuid,uuid,text,text,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
