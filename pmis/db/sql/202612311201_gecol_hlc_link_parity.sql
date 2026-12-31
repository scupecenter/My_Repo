-- 202612311201_gecol_hlc_link_parity
-- Mirror: db/sql/202612311201_gecol_hlc_link_parity.sql (byte-identical).
-- MRG-05 port of ah71b/gecol-hlc-link-parity 889b98750a55 (ex-4176/4178/4179 combined).
-- 4176_gecol_link_pr: grid power gets the auto-derived procurement link optical fiber has (AH-71 G-B11).
-- Mirror: db/sql/4176_gecol_link_pr.sql (kept identical to prisma/migrations/4176_gecol_link_pr/migration.sql).
--
-- Q56 (owner decision 2026-10-29): each team enters its own purchase request in its own register; the GECOL team enters the GECOL purchase
-- request in the GECOL register, and Procurement scope GECOL is refused as wrong_register (018). There is therefore NO scope-GECOL procurement
-- set: the link below is the latest approved, non-voided, non-cancelled Procurement record of the site, of ANY scope, with a non-empty PR number.
-- (Optical fiber has a scope of its own, HLC, and its link picks the latest approved scope-HLC request, 041.)
--
--   reg_gecol_pr(p_site)          the latest approved Procurement record of the site (any scope), by approval date then PR date
--   reg_gecol_link_pr()           BEFORE trigger b_reg_gecol_link_pr on register_records: on every entry write of a GECOL record it rewrites
--                                 procurement_record_id / pr_no from reg_gecol_pr(). While no approved order exists the typed values are LEFT
--                                 untouched (unlike 041 for HLC, which could strip them because hlc.pr_no was always derived): the typed Q56
--                                 PR number is the GECOL team's own entry and must not be silently erased.
--   gecol.procurement_record_id   becomes derived (read-only): the link is system-owned from here on, like hlc.procurement_record_id.
--                                 The form hides it and the save path refuses a typed value (field_read_only, Q45); the L1 names requests
--                                 through the purchase-requests panel (4178), not by typing an id.
--
-- Additive: one function, one trigger, one field flag. No table, no grant, no permission change; nothing is deleted.
SELECT set_config('app.region_ids', '*', true);

-- The latest approved, non-voided, non-cancelled Procurement record of the site, of any scope, with a PR number.
CREATE OR REPLACE FUNCTION reg_gecol_pr(p_site uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT r.id FROM public.register_records r
  WHERE r.register_key = 'procurement' AND r.site_id = p_site AND r.is_current AND r.state = 'approved'
    AND NOT public.proc_order_cancelled(r.data ->> 'order_status')
    AND btrim(coalesce(r.data ->> 'pr_no', '')) <> ''
  ORDER BY r.approved_at DESC NULLS LAST, (r.data ->> 'pr_date')::date DESC NULLS LAST, r.id
  LIMIT 1
$$;

-- The derived link of the GECOL record: rewritten on every entry write from the latest approved order of the site; left alone while there is none.
CREATE OR REPLACE FUNCTION reg_gecol_link_pr() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec uuid; pr_no text;
BEGIN
  IF NEW.site_id IS NULL THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry')) THEN RETURN NEW; END IF;
  rec := public.reg_gecol_pr(NEW.site_id);
  IF rec IS NOT NULL THEN
    SELECT r.data ->> 'pr_no' INTO pr_no FROM public.register_records r WHERE r.id = rec;
    NEW.data := NEW.data || jsonb_build_object('procurement_record_id', rec::text, 'pr_no', pr_no);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS b_reg_gecol_link_pr ON register_records;
CREATE TRIGGER b_reg_gecol_link_pr BEFORE INSERT OR UPDATE ON register_records FOR EACH ROW
  WHEN (NEW.register_key = 'gecol') EXECUTE FUNCTION reg_gecol_link_pr();

-- The link is system-owned from here on: derived, so the form shows it read-only and the save path refuses a typed value (Q45).
UPDATE register_fields SET derived = true WHERE register_key = 'gecol' AND code = 'procurement_record_id';

SELECT tpl_sync_all();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('gecol_link_pr_applied', 'register_definitions', NULL,
        jsonb_build_object('link', 'gecol.procurement_record_id <- latest approved Procurement record of the site (any scope, Q56)', 'derived', true),
        'Migration 4176 (AH-71 G-B11): grid power gets the auto-derived procurement link optical fiber has.');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reg_gecol_pr(uuid)', 'reg_gecol_link_pr()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;

-- 4178_gecol_pr_links: grid power gets the multi-purchase-request machinery optical fiber has (AH-71 G-B13).
-- Mirror: db/sql/4178_gecol_pr_links.sql (kept identical to prisma/migrations/4178_gecol_pr_links/migration.sql).
--
-- Mirror of 0063 (Q150/Q148) for GECOL, adapted where the two registers differ:
--   * No Procurement scope exists for GECOL (Q56): the set has NO scope filter. The unnamed fallback is the SINGLE latest approved
--     Procurement record of the site (reg_gecol_pr, 4176) -- NOT every submitted order, as HLC does: with no scope, "every submitted
--     same-site order" would make pr_no a comma-list of unrelated CW/TE requests and "complete" nearly unreachable.
--   * No HLC-approval-date analogue exists for GECOL: gecol_pr_status has no date columns; complete = at least one request and every
--     named one approved. The derived link is pr_no (+ procurement_record_id, only when the set is complete or single).
--   * No pr_exception mechanism exists for GECOL (no such field): the gate has no exception path.
--   * The gate fires ONLY while the record names requests AND holds an execution date (installation_finish, aat_acceptance_date,
--     power_on_date). A record that names nothing is never gated: the typed Q56 PR is the GECOL team's own entry.
--
--   gecol_pr_links            one row per GECOL version x Procurement entity (the requests the version names)
--   gecol_links_of            the named entities of a version (empty = none named)
--   gecol_pr_set              the required requests of a site: the named ones, or while none is named the single latest approved order
--   gecol_pr_status           the state of that set (n, n_approved, complete, last_record, pr_list)
--   reg_gecol_link_pr()       REDEFINED from 4176 to the set-based version: the derived link follows the required set
--   gecol_pr_links_copy()     a new GECOL version names the same requests as the version it replaces
--   gecol_set_pr_links()      the L1 of a GECOL record in entry names the requests that cover it (max 20, audited)
--   gecol_pr_view()           what the record view shows (contract GecolPurchaseRequests)
--   gecol_pr_gate()           the check shared by the submit (reg_validate) and the final approval (trigger): execution needs every
--                             named request approved (no_approved_gecol_pr)
--   proc_gecol_ready_notify() when a Procurement record is approved, the entry holders of the GECOL row that NAMES it are told
--                             (register_assigned, linked to the Procurement record). A site-wide notify on any approval would mislead:
--                             most approvals are unrelated CW/TE orders, and F6 (#2984) deliberately excludes GECOL.
--
-- Composition: reg_validate is WRAPPED, not rewritten (rename to reg_validate_pre_4178, as 0063 did), so whatever an earlier
-- migration put in it is kept. Ownership: every function is SECURITY DEFINER with a fixed search_path,
-- closed to PUBLIC; pmis_app calls only gecol_pr_view and gecol_set_pr_links. pmis_app stays read-only on the table.
SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Table: the GECOL record <-> purchase request links (Q150 for GECOL)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE gecol_pr_links (
  gecol_record_id       UUID        NOT NULL REFERENCES register_records (id) ON DELETE CASCADE,   -- the GECOL version that names the request
  procurement_entity_id UUID        NOT NULL,                                                       -- the logical Procurement record (any scope, Q56)
  site_id               UUID        NOT NULL,
  region_id             INTEGER     NOT NULL,
  created_by            UUID,
  created_at            TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (gecol_record_id, procurement_entity_id)
);
CREATE INDEX gecol_pr_links_entity_idx ON gecol_pr_links (procurement_entity_id);
COMMENT ON TABLE gecol_pr_links IS '4178 (AH-71 G-B13): the Procurement requests a GECOL execution record version covers. Written only by gecol_set_pr_links, the new-version copy, and the link-pick adoption of 4179.';

CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON gecol_pr_links FOR EACH ROW EXECUTE FUNCTION reg_backstop();
ALTER TABLE gecol_pr_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE gecol_pr_links FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON gecol_pr_links FOR SELECT  TO sham_app, pmis_app, sham_migrator, sham_reset_owner, sham_definer, sham_identity_owner USING (app_region_read(false, region_id));
CREATE POLICY rls_seed_write ON gecol_pr_links FOR ALL  TO sham_app, pmis_app, sham_migrator, sham_reset_owner, sham_definer, sham_identity_owner USING (app_is_seeding()) WITH CHECK (app_is_seeding());
CREATE POLICY project_isolation ON gecol_pr_links AS RESTRICTIVE FOR ALL TO sham_app, pmis_app, sham_migrator, sham_reset_owner, sham_definer, sham_identity_owner USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)) WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id));

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The required Procurement requests of a site (no scope filter, Q56)
-- ---------------------------------------------------------------------------------------------------------------------
-- The requests a GECOL record version names (empty = none named).
CREATE OR REPLACE FUNCTION gecol_links_of(p_gecol_record uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(l.procurement_entity_id ORDER BY l.created_at, l.procurement_entity_id), ARRAY[]::uuid[]) FROM public.gecol_pr_links l WHERE l.gecol_record_id = p_gecol_record
$$;

-- The required requests of a site: the named ones (p_links), or while none is named the single latest approved Procurement record of the site
-- (reg_gecol_pr, 4176). Cancelled and voided requests are left out. record_id = the approved version in force, else the latest version.
CREATE OR REPLACE FUNCTION gecol_pr_set(p_site uuid, p_links uuid[]) RETURNS TABLE (entity_id uuid, record_id uuid, pr_no text, pr_date date, approved boolean, linked boolean, state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH ent AS (
    SELECT r.entity_id, (array_agg(r.id ORDER BY r.version_no DESC))[1] AS latest_id
    FROM public.register_records r
    WHERE r.register_key = 'procurement' AND r.site_id = p_site AND r.state <> 'voided'
    GROUP BY r.entity_id
  )
  SELECT e.entity_id, coalesce(c.id, l.id), coalesce(c.data, l.data) ->> 'pr_no', (coalesce(c.data, l.data) ->> 'pr_date')::date,
         c.id IS NOT NULL, e.entity_id = ANY (coalesce(p_links, ARRAY[]::uuid[])), l.state
  FROM ent e
  JOIN public.register_records l ON l.id = e.latest_id
  LEFT JOIN public.register_records c ON c.entity_id = e.entity_id AND c.is_current AND c.state = 'approved'
  WHERE NOT public.proc_order_cancelled(c.data ->> 'order_status')
    AND CASE WHEN cardinality(coalesce(p_links, ARRAY[]::uuid[])) > 0 THEN e.entity_id = ANY (p_links)
             ELSE c.id = public.reg_gecol_pr(p_site) END
$$;

-- The state of that set: complete = at least one request and every one approved; last_record = the approved request with the latest PR date.
CREATE OR REPLACE FUNCTION gecol_pr_status(p_site uuid, p_links uuid[])
RETURNS TABLE (n integer, n_approved integer, complete boolean, last_record uuid, pr_list text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT count(*)::int, (count(*) FILTER (WHERE s.approved))::int,
    count(*) > 0 AND count(*) = count(*) FILTER (WHERE s.approved),
    (array_agg(s.record_id ORDER BY s.pr_date DESC NULLS LAST, s.record_id) FILTER (WHERE s.approved))[1],
    string_agg(s.pr_no, ', ' ORDER BY s.pr_date NULLS LAST, s.pr_no) FILTER (WHERE s.approved AND s.pr_no IS NOT NULL)
  FROM public.gecol_pr_set(p_site, p_links) s
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The derived link of the GECOL record (4176, now set-based)
-- ---------------------------------------------------------------------------------------------------------------------
-- Filled while the record is in entry and when it leaves entry. One request: its link as before. Several: the PR numbers of the approved
-- ones, and the record only once all are approved. While no request of the set is approved the typed values are left alone (Q56).
CREATE OR REPLACE FUNCTION reg_gecol_link_pr() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; links uuid[];
BEGIN
  IF NEW.site_id IS NULL THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry')) THEN RETURN NEW; END IF;
  links := CASE WHEN TG_OP = 'INSERT' THEN ARRAY[]::uuid[] ELSE public.gecol_links_of(NEW.id) END;
  IF cardinality(links) = 0 AND TG_OP = 'INSERT' AND NEW.supersedes_id IS NOT NULL THEN links := public.gecol_links_of(NEW.supersedes_id); END IF;   -- copied after the insert
  SELECT * INTO s FROM public.gecol_pr_status(NEW.site_id, links);
  IF s.n_approved > 0 THEN
    IF s.n = 1 THEN
      NEW.data := NEW.data || jsonb_build_object('procurement_record_id', s.last_record::text, 'pr_no', s.pr_list);
    ELSE
      NEW.data := NEW.data || jsonb_build_object('pr_no', s.pr_list);
      IF s.complete THEN NEW.data := NEW.data || jsonb_build_object('procurement_record_id', s.last_record::text); END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- A new GECOL version names the same requests as the version it replaces (it can change them while in entry).
CREATE OR REPLACE FUNCTION gecol_pr_links_copy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- grant-gate: trigger-only internal function on register_records; no direct caller, copies only the gecol_pr_links rows of the superseded version.
BEGIN
  INSERT INTO public.gecol_pr_links (gecol_record_id, procurement_entity_id, site_id, region_id, created_by)
  SELECT NEW.id, l.procurement_entity_id, NEW.site_id, NEW.region_id, NEW.created_by FROM public.gecol_pr_links l WHERE l.gecol_record_id = NEW.supersedes_id
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS gecol_pr_links_new_version ON register_records;
CREATE TRIGGER gecol_pr_links_new_version AFTER INSERT ON register_records FOR EACH ROW
  WHEN (NEW.register_key = 'gecol' AND NEW.supersedes_id IS NOT NULL) EXECUTE FUNCTION gecol_pr_links_copy();

-- The L1 of a GECOL record in entry names the requests that cover it (replaces the list; an empty list = the single latest approved order).
CREATE OR REPLACE FUNCTION gecol_set_pr_links(p_record uuid, p_version integer, p_entities uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); r public.register_records%ROWTYPE; before uuid[]; e uuid; i int := 0; errs jsonb := '[]'::jsonb; ents uuid[];
BEGIN
  r := public.reg_lock(p_record, p_version);
  IF r.register_key <> 'gecol' THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The record does not exist or is not visible to you.')); END IF;
  IF r.state <> 'entry' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'The purchase requests are named while the record is in entry: create a new version to change an approved record.'));
  END IF;
  PERFORM public.reg_require_grant('gecol', r.region_id, 'edit');
  PERFORM public.reg_require_actor(p_record, 'entry', actor);
  ents := ARRAY(SELECT DISTINCT x FROM unnest(coalesce(p_entities, ARRAY[]::uuid[])) x WHERE x IS NOT NULL);
  IF cardinality(ents) > 20 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/procurement_entity_ids', 'too_many', 'At most 20 purchase requests.')));
  END IF;
  FOREACH e IN ARRAY ents LOOP
    IF NOT EXISTS (SELECT 1 FROM public.register_records p WHERE p.entity_id = e AND p.register_key = 'procurement' AND p.site_id = r.site_id
                   AND p.state <> 'voided') THEN
      errs := errs || public.reg_err_item('/procurement_entity_ids/' || i, 'not_gecol_pr', 'Not a purchase request (Procurement) of this site.');
    END IF;
    i := i + 1;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := public.gecol_links_of(p_record);
  DELETE FROM public.gecol_pr_links WHERE gecol_record_id = p_record;
  INSERT INTO public.gecol_pr_links (gecol_record_id, procurement_entity_id, site_id, region_id, created_by)
  SELECT p_record, x, r.site_id, r.region_id, actor FROM unnest(ents) x;
  UPDATE public.register_records SET version = version + 1, updated_at = now() WHERE id = p_record;   -- re-derives the link (reg_gecol_link_pr)
  PERFORM public.log_audit_write('gecol_pr_links_set', 'register_record', p_record::text, jsonb_build_object('procurement_entity_ids', to_jsonb(before)),
    jsonb_build_object('procurement_entity_ids', to_jsonb(ents)), NULL, r.site_id, r.region_id);
  RETURN to_jsonb(ents);
END $$;

-- What the record view shows (contract GecolPurchaseRequests): the required set, every request of the site the L1 may name, and whether the set is complete.
CREATE OR REPLACE FUNCTION gecol_pr_view(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; links uuid[]; s record; req jsonb; cand jsonb;
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'gecol_pr_view: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO r FROM public.register_records x WHERE x.id = p_record AND x.register_key = 'gecol' AND public.app_region_read(x.is_global, x.region_id);
  IF NOT FOUND OR r.site_id IS NULL THEN RETURN NULL; END IF;
  links := public.gecol_links_of(r.id);
  SELECT * INTO s FROM public.gecol_pr_status(r.site_id, links);
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('entity_id', x.entity_id, 'record_id', x.record_id, 'pr_no', x.pr_no, 'pr_date', x.pr_date,
           'approved', x.approved, 'state', x.state)) ORDER BY x.pr_date NULLS LAST, x.pr_no), '[]'::jsonb)
    INTO req FROM public.gecol_pr_set(r.site_id, links) x;
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('entity_id', c.entity_id, 'record_id', c.id, 'pr_no', c.data ->> 'pr_no', 'pr_date', c.data ->> 'pr_date',
           'state', c.state, 'cancelled', public.proc_order_cancelled(c.data ->> 'order_status'), 'linked', c.entity_id = ANY (links))) ORDER BY c.data ->> 'pr_date', c.id), '[]'::jsonb)
    INTO cand
    FROM (SELECT DISTINCT ON (p.entity_id) p.* FROM public.register_records p
          WHERE p.register_key = 'procurement' AND p.site_id = r.site_id AND p.state <> 'voided'
          ORDER BY p.entity_id, p.is_current DESC, p.version_no DESC) c;
  RETURN jsonb_build_object('linked_explicitly', cardinality(links) > 0, 'complete', s.complete, 'required', s.n, 'approved', s.n_approved,
    'items', req, 'candidates', cand);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The approval gate: execution needs every named request approved (no exception mechanism for GECOL)
-- ---------------------------------------------------------------------------------------------------------------------
-- The first execution date of the record (installation, AAT acceptance, power-on), or NULL while the record has none.
CREATE OR REPLACE FUNCTION gecol_exec_field(p_data jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_data ? 'installation_finish' THEN 'installation_finish' WHEN p_data ? 'aat_acceptance_date' THEN 'aat_acceptance_date'
              WHEN p_data ? 'power_on_date' THEN 'power_on_date' END
$$;

-- The GECOL check shared by the submit (reg_validate) and the final approval (trigger below). Returns field errors.
-- Fires only while the record names requests AND holds an execution date; a record that names nothing is never gated (Q56).
CREATE OR REPLACE FUNCTION gecol_pr_gate(p_record uuid, p_data jsonb, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; ef text := public.gecol_exec_field(p_data); s record; links uuid[];
BEGIN
  IF ef IS NULL OR p_site IS NULL THEN RETURN errs; END IF;
  links := public.gecol_links_of(p_record);
  IF cardinality(links) = 0 THEN RETURN errs; END IF;
  SELECT * INTO s FROM public.gecol_pr_status(p_site, links);
  IF s.complete THEN RETURN errs; END IF;
  errs := errs || public.reg_err_item('/data/' || ef, 'no_approved_gecol_pr',
    CASE WHEN s.n = 0 THEN 'Execution needs the named purchase request(s) of the grid-power record: they are no longer active (cancelled or voided). Name the requests that cover this record.'
         ELSE 'Execution needs every named purchase request of the grid-power record approved: ' || s.n_approved || ' of ' || s.n || ' so far.' END);
  RETURN errs;
END $$;

CREATE OR REPLACE FUNCTION reg_validate_gecol(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;
  IF r.register_key = 'gecol' THEN RETURN public.gecol_pr_gate(r.id, r.data, r.site_id); END IF;
  RETURN '[]'::jsonb;
END $$;

ALTER FUNCTION reg_validate(uuid) RENAME TO reg_validate_pre_4178;
CREATE FUNCTION reg_validate(p_record uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.reg_validate_pre_4178(p_record) || public.reg_validate_gecol(p_record)
$$;

-- The gate again at the final approval of a GECOL record (the requests may have changed since the submit).
CREATE OR REPLACE FUNCTION gecol_approval_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb;
BEGIN
  errs := public.gecol_pr_gate(NEW.id, NEW.data, NEW.site_id);
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_gecol_approval_guard ON register_records;
CREATE TRIGGER b_gecol_approval_guard BEFORE UPDATE OF state ON register_records FOR EACH ROW
  WHEN (NEW.register_key = 'gecol' AND NEW.state = 'approved' AND OLD.state IS DISTINCT FROM 'approved') EXECUTE FUNCTION gecol_approval_guard();

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Ready-notify: an approved Procurement record sends on the GECOL row that names it
-- ---------------------------------------------------------------------------------------------------------------------
-- When a Procurement record is approved, the entry holders of the GECOL row in entry that NAMES it (through gecol_pr_links, or through the
-- derived procurement_record_id of the record) get an in-app notification "Procurement approved: the linked order of the grid-power record
-- is approved", linked to the Procurement record. The holders come from the Matrix (reg_entry_holders('gecol', region)): no new permission.
-- It reuses the existing notification kind register_assigned. Nothing is sent when: no GECOL row in entry names the record, the record is a
-- historical direct approval, the load is seeding, or the holder is the person who approved it. A site-wide notify on ANY approval would
-- mislead (most approvals are unrelated CW/TE orders); GECOL has no Procurement scope (Q56), so no scope-keyed notify can exist, and F6
-- (#2984) deliberately excludes GECOL.
CREATE OR REPLACE FUNCTION proc_gecol_ready_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE h record; actor uuid := public.app_actor();
BEGIN
  IF public.app_is_seeding() OR NEW.historical_direct_approved THEN RETURN NULL; END IF;
  IF NEW.site_id IS NULL THEN RETURN NULL; END IF;
  -- is_current marks the latest APPROVED version, so an entry row is never is_current: state alone decides here.
  IF NOT EXISTS (SELECT 1 FROM public.register_records g
                 WHERE g.register_key = 'gecol' AND g.site_id = NEW.site_id AND g.state = 'entry'
                   AND (EXISTS (SELECT 1 FROM public.gecol_pr_links l WHERE l.gecol_record_id = g.id AND l.procurement_entity_id = NEW.entity_id)
                        OR NEW.entity_id = (SELECT p.entity_id FROM public.register_records p
                                            WHERE p.id = CASE WHEN (g.data ->> 'procurement_record_id') ~* '^[0-9a-f-]{36}$'
                                                              THEN (g.data ->> 'procurement_record_id')::uuid END))) THEN RETURN NULL; END IF;
  FOR h IN SELECT e.user_id FROM public.reg_entry_holders('gecol', NEW.region_id) e LOOP
    IF actor IS NULL OR h.user_id <> actor THEN
      PERFORM public.reg_notify(h.user_id, 'register_assigned', 'Procurement approved: the linked order of the grid-power record is approved', public.reg_label(NEW.id), NEW.id);
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS z_proc_gecol_ready_notify ON register_records;
CREATE TRIGGER z_proc_gecol_ready_notify AFTER UPDATE OF state ON register_records FOR EACH ROW
  WHEN (OLD.state IS DISTINCT FROM NEW.state AND NEW.state = 'approved' AND NEW.register_key = 'procurement') EXECUTE FUNCTION proc_gecol_ready_notify();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('gecol_pr_links_applied', 'register_definitions', NULL,
        jsonb_build_object('table', 'gecol_pr_links', 'gate', 'named requests must be approved before execution (no_approved_gecol_pr)',
                           'notify', 'an approved Procurement record notifies the entry holders of the GECOL row that names it'),
        'Migration 4178 (AH-71 G-B13): grid power gets the multi-purchase-request machinery optical fiber has.');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'gecol_links_of(uuid)', 'gecol_pr_set(uuid,uuid[])', 'gecol_pr_status(uuid,uuid[])', 'reg_gecol_link_pr()', 'gecol_pr_links_copy()',
    'gecol_set_pr_links(uuid,integer,uuid[])', 'gecol_pr_view(uuid)', 'gecol_exec_field(jsonb)', 'gecol_pr_gate(uuid,jsonb,uuid)',
    'reg_validate_gecol(uuid)', 'reg_validate_pre_4178(uuid)', 'reg_validate(uuid)', 'gecol_approval_guard()', 'proc_gecol_ready_notify()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  -- The ready-notify trigger is SECURITY DEFINER and its first guard is
  -- app_is_seeding() (pg_has_role(current_user, 'sham_migrator')). Owned by
  -- the migration role (postgres in mig_probe / fresh install) that guard
  -- is always true and the notice never sends. Own it by sham_definer --
  -- bypassrls, not a migrator -- like reg_notify / reg_entry_holders.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.gecol_exec_field(jsonb) TO sham_definer';
    EXECUTE 'ALTER FUNCTION public.proc_gecol_ready_notify() OWNER TO sham_definer';
    EXECUTE 'GRANT SELECT ON public.gecol_pr_links TO sham_definer';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['gecol_pr_view(uuid)', 'gecol_set_pr_links(uuid,integer,uuid[])'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
  -- The wrapped reg_validate is the submit door every register calls as the
  -- app role: it must stay executable by sham_app/pmis_app or every submit
  -- fails permission denied (403). The pre-4178 body stays definer-only.
  -- Definer submit doors call reg_validate as sham_definer too:
  -- without the grant every register submit fails permission denied (403).
  FOREACH f IN ARRAY ARRAY['sham_app', 'pmis_app', 'sham_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = f) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.reg_validate(uuid) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.reg_validate_pre_4178(uuid) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.reg_validate_gecol(uuid) TO %I', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.gecol_pr_gate(uuid,jsonb,uuid) TO %I', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON gecol_pr_links FROM sham_app, pmis_app;
    GRANT SELECT ON gecol_pr_links TO sham_app, pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): the PR links of a GECOL version are project data, wiped with the GECOL register and the Procurement part (copy of the hlc_pr_links step).
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
-- data-reset classification is registered by the reset carrier; no in-place function patch here.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
    GRANT SELECT, DELETE ON public.gecol_pr_links TO sham_reset_owner;
  END IF;

END $$;

-- 4179_hlc_gecol_link_pick: a user-picked procurement link sticks (AH-71 G-B14).
-- Mirror: db/sql/4179_hlc_gecol_link_pick.sql (kept identical to prisma/migrations/4179_hlc_gecol_link_pick/migration.sql).
--
-- The conflict: hlc.procurement_record_id (and, from 4176, gecol.procurement_record_id) is both a declared pickable link
-- (register_links, 0409/1080) and system-overwritten on every entry write by reg_hlc_link_pr() / reg_gecol_link_pr(). A value picked
-- for the link was derived over and did not stick. Resolution, both halves of it:
--   * The picker already reflects the auto-derived set: the field is hidden in the form (hlc since 0042, gecol from 4178) and the
--     save path refuses a typed derived value with a clear field_read_only (Q45), never silently; the L1 names requests through the
--     purchase-requests panel (hlc_set_pr_links / gecol_set_pr_links), which shows the auto-derived set and lets the L1 choose within it.
--   * The mechanism now ADOPTS a valid explicit pick: on an entry write where procurement_record_id CHANGED, if it names a valid
--     Procurement record of the site (scope HLC for hlc, any scope for gecol; non-voided, non-cancelled), the named set becomes
--     exactly that request and the link derives from it. An invalid pick is ignored and the set derives as before.
--   * The new-version copy keeps an adopted pick: hlc_pr_links_copy() / gecol_pr_links_copy() copy the inherited set only while the
--     new version names nothing yet (an adopted pick wins over the inherited set).
--   * register_link_options() is NOT changed: the generic picker is never rendered for a derived field (the form hides it, the drawer
--     skips hidden/read-only fields), so changing it would risk the link catalogue screens for zero user-facing gain.
--   * On INSERT there is no pick to adopt: the field is hidden and the save path refuses a typed derived value, so a pick can only
--     arrive on an entry write of an existing record; the links row could not be written before the parent row exists in any case.
--     The set-picker panel is the creation-time path (create the record, then name its requests).
--
-- Additive in effect: two function bodies gain the adoption block, two copy functions gain the guard. No table, no trigger, no grant,
-- no permission change; nothing is deleted.
SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. HLC: adopt a valid explicit pick of the link (062 body, plus the adoption block)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION reg_hlc_link_pr() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; links uuid[]; out jsonb := '{}'::jsonb; pick uuid; pick_ent uuid;
BEGIN
  IF NEW.site_id IS NULL THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry')) THEN RETURN NEW; END IF;
  links := CASE WHEN TG_OP = 'INSERT' THEN ARRAY[]::uuid[] ELSE public.hlc_links_of(NEW.id) END;
  IF cardinality(links) = 0 AND TG_OP = 'INSERT' AND NEW.supersedes_id IS NOT NULL THEN links := public.hlc_links_of(NEW.supersedes_id); END IF;   -- copied after the insert
  -- 4179 (G-B14): a valid explicit pick sticks. On an entry write where procurement_record_id changed, if it names a non-voided,
  -- non-cancelled scope-HLC Procurement record of the site, the named set becomes exactly that request. An invalid pick is ignored
  -- and the set derives as before. (An unapproved pick sticks in the set, not in the data: the strip below still applies, and the
  -- data follows once the request is approved -- the same as a named-but-unapproved request from the panel.)
  IF TG_OP = 'UPDATE' AND (NEW.data ->> 'procurement_record_id') IS DISTINCT FROM (OLD.data ->> 'procurement_record_id') THEN
    pick := CASE WHEN (NEW.data ->> 'procurement_record_id') ~* '^[0-9a-f-]{36}$' THEN (NEW.data ->> 'procurement_record_id')::uuid END;
    IF pick IS NOT NULL THEN
      SELECT p.entity_id INTO pick_ent FROM public.register_records p
      WHERE p.id = pick AND p.register_key = 'procurement' AND p.site_id = NEW.site_id AND p.state <> 'voided';
      IF pick_ent IS NOT NULL AND EXISTS (SELECT 1 FROM public.register_records p2
          WHERE p2.entity_id = pick_ent AND p2.register_key = 'procurement' AND p2.site_id = NEW.site_id AND p2.state <> 'voided'
            AND p2.data ->> 'scope' = 'HLC' AND NOT public.proc_order_cancelled(p2.data ->> 'order_status')) THEN
        DELETE FROM public.hlc_pr_links WHERE hlc_record_id = NEW.id;
        INSERT INTO public.hlc_pr_links (hlc_record_id, procurement_entity_id, site_id, region_id, created_by)
        VALUES (NEW.id, pick_ent, NEW.site_id, NEW.region_id, public.app_actor())
        ON CONFLICT DO NOTHING;
        links := ARRAY[pick_ent];
      END IF;
    END IF;
  END IF;
  SELECT * INTO s FROM public.hlc_pr_status(NEW.site_id, links);
  IF s.n_approved > 0 THEN
    IF s.n = 1 THEN
      out := jsonb_build_object('procurement_record_id', s.last_record::text, 'pr_no', s.pr_list, 'hlc_approval_date', s.last_date::text);
    ELSE
      out := jsonb_build_object('pr_no', s.pr_list);
      IF s.complete THEN out := out || jsonb_build_object('procurement_record_id', s.last_record::text, 'hlc_approval_date', s.last_date::text); END IF;
    END IF;
  END IF;
  NEW.data := (NEW.data - 'procurement_record_id' - 'pr_no' - 'hlc_approval_date') || jsonb_strip_nulls(out);
  RETURN NEW;
END $$;

-- A new HLC version names the same requests as the version it replaces -- unless it already names some (an adopted pick wins).
CREATE OR REPLACE FUNCTION hlc_pr_links_copy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- grant-gate: trigger-only internal function on register_records; no direct caller, copies only the hlc_pr_links rows of the superseded version.
BEGIN
  IF EXISTS (SELECT 1 FROM public.hlc_pr_links l WHERE l.hlc_record_id = NEW.id) THEN RETURN NULL; END IF;
  INSERT INTO public.hlc_pr_links (hlc_record_id, procurement_entity_id, site_id, region_id, created_by)
  SELECT NEW.id, l.procurement_entity_id, NEW.site_id, NEW.region_id, NEW.created_by FROM public.hlc_pr_links l WHERE l.hlc_record_id = NEW.supersedes_id
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. GECOL: adopt a valid explicit pick of the link (4178 body, plus the adoption block)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION reg_gecol_link_pr() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; links uuid[]; pick uuid; pick_ent uuid;
BEGIN
  IF NEW.site_id IS NULL THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry')) THEN RETURN NEW; END IF;
  links := CASE WHEN TG_OP = 'INSERT' THEN ARRAY[]::uuid[] ELSE public.gecol_links_of(NEW.id) END;
  IF cardinality(links) = 0 AND TG_OP = 'INSERT' AND NEW.supersedes_id IS NOT NULL THEN links := public.gecol_links_of(NEW.supersedes_id); END IF;   -- copied after the insert
  -- 4179 (G-B14): a valid explicit pick sticks. On an entry write where procurement_record_id changed, if it names a non-voided,
  -- non-cancelled Procurement record of the site (any scope, Q56), the named set becomes exactly that request. An invalid pick is
  -- ignored and the set derives as before. (No strip here, unlike HLC: the pick stays visible in the data until the set derives, Q56.)
  IF TG_OP = 'UPDATE' AND (NEW.data ->> 'procurement_record_id') IS DISTINCT FROM (OLD.data ->> 'procurement_record_id') THEN
    pick := CASE WHEN (NEW.data ->> 'procurement_record_id') ~* '^[0-9a-f-]{36}$' THEN (NEW.data ->> 'procurement_record_id')::uuid END;
    IF pick IS NOT NULL THEN
      SELECT p.entity_id INTO pick_ent FROM public.register_records p
      WHERE p.id = pick AND p.register_key = 'procurement' AND p.site_id = NEW.site_id AND p.state <> 'voided';
      IF pick_ent IS NOT NULL AND EXISTS (SELECT 1 FROM public.register_records p2
          WHERE p2.entity_id = pick_ent AND p2.register_key = 'procurement' AND p2.site_id = NEW.site_id AND p2.state <> 'voided'
            AND NOT public.proc_order_cancelled(p2.data ->> 'order_status')) THEN
        DELETE FROM public.gecol_pr_links WHERE gecol_record_id = NEW.id;
        INSERT INTO public.gecol_pr_links (gecol_record_id, procurement_entity_id, site_id, region_id, created_by)
        VALUES (NEW.id, pick_ent, NEW.site_id, NEW.region_id, public.app_actor())
        ON CONFLICT DO NOTHING;
        links := ARRAY[pick_ent];
      END IF;
    END IF;
  END IF;
  SELECT * INTO s FROM public.gecol_pr_status(NEW.site_id, links);
  IF s.n_approved > 0 THEN
    IF s.n = 1 THEN
      NEW.data := NEW.data || jsonb_build_object('procurement_record_id', s.last_record::text, 'pr_no', s.pr_list);
    ELSE
      NEW.data := NEW.data || jsonb_build_object('pr_no', s.pr_list);
      IF s.complete THEN NEW.data := NEW.data || jsonb_build_object('procurement_record_id', s.last_record::text); END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- A new GECOL version names the same requests as the version it replaces -- unless it already names some (an adopted pick wins).
CREATE OR REPLACE FUNCTION gecol_pr_links_copy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  -- grant-gate: trigger-only internal function on register_records; no direct caller, copies only the gecol_pr_links rows of the superseded version.
BEGIN
  IF EXISTS (SELECT 1 FROM public.gecol_pr_links l WHERE l.gecol_record_id = NEW.id) THEN RETURN NULL; END IF;
  INSERT INTO public.gecol_pr_links (gecol_record_id, procurement_entity_id, site_id, region_id, created_by)
  SELECT NEW.id, l.procurement_entity_id, NEW.site_id, NEW.region_id, NEW.created_by FROM public.gecol_pr_links l WHERE l.gecol_record_id = NEW.supersedes_id
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('hlc_gecol_link_pick_applied', 'register_definitions', NULL,
        jsonb_build_object('adopt', 'a valid explicit procurement_record_id pick becomes the named set (hlc scope HLC, gecol any scope)',
                           'copy_guard', 'a new version keeps an adopted pick over the inherited set',
                           'not_changed', 'register_link_options() (never rendered for a derived field)'),
        'Migration 4179 (AH-71 G-B14): a user-picked procurement link sticks.');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reg_hlc_link_pr()', 'hlc_pr_links_copy()', 'reg_gecol_link_pr()', 'gecol_pr_links_copy()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;


-- MRG-05 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['gecol_approval_guard','gecol_exec_field','gecol_links_of','gecol_pr_gate','gecol_pr_links_copy','gecol_pr_set','gecol_pr_status','gecol_pr_view','gecol_set_pr_links','hlc_pr_links_copy','proc_gecol_ready_notify','reg_gecol_link_pr','reg_gecol_pr','reg_hlc_link_pr','reg_validate_gecol'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['gecol_pr_set','gecol_pr_view','gecol_set_pr_links','gecol_pr_status'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
