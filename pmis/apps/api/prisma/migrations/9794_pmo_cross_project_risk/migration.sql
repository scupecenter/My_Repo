-- 9794_pmo_cross_project_risk (contract 0.15.9905, PMO-05): cross-project risk response, aggregation and exposure trend.
-- Mirror: db/sql/9794_pmo_cross_project_risk.sql (kept byte-identical).
--
-- The risk registers themselves are NOT rebuilt: the Risks register (register_records, register_key = 'risks'), the editable
-- 5x5 matrix (N-077), the derived score and level (0780, score = probability x impact; the low/medium band edges are the
-- risk_matrix context of the one thresholds store rag.thresholds #1944, catalogue defaults low 1-4 / medium 5-9, high
-- to 16 and critical from 20 structural), the RG "Create issue" on a Materialized risk (5139) and the issue<->risk link (0322) are all reused as they are.
-- What this adds is the missing cross-project layer on top of them:
--   1. RESPONSE: portfolio-level responses to a risk (strategy, status, owner, due date, notes), one risk can hold several,
--      each linked to a site and to a portfolio. The single-risk `response` / `mitigation` text of the register is untouched.
--   2. AGGREGATION: the risks of every project rolled up into one portfolio view (per-site rows plus portfolio totals,
--      band counts, top risks, open and overdue responses). Projects are sites in this system: there is no projects table
--      on main (9611), so a site (site_code) is the project-level cut.
--   3. TREND: weekly snapshots of the portfolio exposure, so the exposure over time is a series, not a single reading.
-- The PMO type is a setting, never a gate: `pmo.type` (supportive, controlling, directive, strategic; seeded
-- "controlling", the starting type) is read and reported only; every feature here is available in every type.
-- The type switch itself belongs to PMO-13 (migration 9612, PR #3865: `pmo_type_get` / `pmo_type_set`); this item only
-- seeds the same key with the same value (`ON CONFLICT DO NOTHING`, so whichever lands first wins and they agree).
-- Portfolio linkage is a join contract for PMO-01, which owns the portfolio structure: `portfolio_id` on the two new
-- tables holds the PMO-01 portfolio key (uuid, no foreign key until that table exists). The aggregation narrows by
-- portfolio on its own as soon as a `pmo_portfolio_sites(portfolio_id, site_id)` membership table exists (checked with
-- to_regclass at run time; `portfolio_membership_applied` says whether it did); until then a portfolio roll-up covers
-- every risk in the caller's scope. Nothing here creates or owns a portfolio table.
-- Additive and idempotent: two new tables, twelve new functions, one trigger, two seeded settings rows. No existing table,
-- function, register field, permission or default is changed. The caller's regions always limit the risks
-- (the p_scope parameter, the 0869 pattern); the API passes its own risks regions in. A snapshot freezes the
-- capturer's region scope with the numbers (region_ids: NULL = every region, else the captured regions) and the
-- trend returns a snapshot only to a caller whose scope covers it (all regions, or a superset of region_ids),
-- so a portfolio snapshot captured in one region never leaks its totals to another.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS pmo_risk_responses (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  risk_entity_id  uuid NOT NULL, -- the Risks register record (entity_id); checked by the writing function, not a
                                 -- constraint, because a register link is checked by its function (0322 pattern)
  strategy        text NOT NULL CHECK (strategy IN ('avoid', 'mitigate', 'transfer', 'accept', 'escalate')),
  status          text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'done', 'cancelled')),
  owner_name      text CHECK (owner_name IS NULL OR char_length(owner_name) BETWEEN 1 AND 200),
  due_date        date,
  notes           text CHECK (notes IS NULL OR char_length(notes) <= 2000),
  portfolio_id    uuid, -- the PMO-01 portfolio key (join contract; no foreign key until PMO-01 lands its table)
  site_id         uuid REFERENCES sites (id) ON UPDATE CASCADE,
  created_by      uuid REFERENCES users (id) ON UPDATE CASCADE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  completed_at    timestamptz, -- set when the status becomes done, cleared when it leaves done
  row_version     integer NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS pmo_risk_responses_risk ON pmo_risk_responses (risk_entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pmo_risk_responses_site ON pmo_risk_responses (site_id, status);
CREATE INDEX IF NOT EXISTS pmo_risk_responses_portfolio ON pmo_risk_responses (portfolio_id, status);
CREATE INDEX IF NOT EXISTS pmo_risk_responses_due ON pmo_risk_responses (due_date) WHERE status IN ('planned', 'in_progress');
ALTER TABLE pmo_risk_responses ENABLE ROW LEVEL SECURITY; -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, UPDATE ON pmo_risk_responses TO pmis_definer;

CREATE TABLE IF NOT EXISTS pmo_risk_exposure_snapshots (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_date   date NOT NULL,
  scope           text NOT NULL CHECK (scope IN ('portfolio', 'site')),
  site_id         uuid REFERENCES sites (id) ON UPDATE CASCADE,
  portfolio_id    uuid, -- the PMO-01 portfolio key (join contract; no foreign key until PMO-01 lands its table)
  risk_total      integer NOT NULL DEFAULT 0 CHECK (risk_total >= 0),
  open_total      integer NOT NULL DEFAULT 0 CHECK (open_total >= 0),
  total_exposure  integer NOT NULL DEFAULT 0 CHECK (total_exposure >= 0),
  critical_total  integer NOT NULL DEFAULT 0 CHECK (critical_total >= 0),
  high_total      integer NOT NULL DEFAULT 0 CHECK (high_total >= 0),
  medium_total    integer NOT NULL DEFAULT 0 CHECK (medium_total >= 0),
  low_total       integer NOT NULL DEFAULT 0 CHECK (low_total >= 0),
  top_risks       jsonb NOT NULL DEFAULT '[]'::jsonb,
  region_ids      integer[], -- captured region scope: NULL = every region, else the capturer's regions
  captured_by     uuid REFERENCES users (id) ON UPDATE CASCADE,
  captured_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope = 'site') = (site_id IS NOT NULL))
);
ALTER TABLE pmo_risk_exposure_snapshots ADD COLUMN IF NOT EXISTS region_ids integer[];
-- One row per day / scope / site / portfolio / captured region scope: a scoped
-- capture refreshes only its own scope's row, never the all-regions row.
DROP INDEX IF EXISTS pmo_risk_exposure_snapshots_day;
CREATE UNIQUE INDEX pmo_risk_exposure_snapshots_day
  ON pmo_risk_exposure_snapshots (snapshot_date, scope,
    COALESCE(site_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(portfolio_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(region_ids, ARRAY[-1]::integer[]));
CREATE INDEX IF NOT EXISTS pmo_risk_exposure_snapshots_scope ON pmo_risk_exposure_snapshots (scope, snapshot_date DESC);
ALTER TABLE pmo_risk_exposure_snapshots ENABLE ROW LEVEL SECURITY; -- no policy: only the doors below (owner pmis_definer, BYPASSRLS)
GRANT SELECT, INSERT, UPDATE ON pmo_risk_exposure_snapshots TO pmis_definer;

-- portfolio_id is the PMO-01 portfolio key: once pmo_portfolios exists (9643, before
-- 9794 in migration order) both tables carry a real foreign key to it. NOT VALID so
-- a pre-existing orphan row can never fail the migration; every new write is checked
-- by the key, and the doors below additionally validate membership and region scope.
DO $$
BEGIN
  IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_risk_responses_portfolio_fk') THEN
      ALTER TABLE public.pmo_risk_responses
        ADD CONSTRAINT pmo_risk_responses_portfolio_fk
        FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_risk_exposure_snapshots_portfolio_fk') THEN
      ALTER TABLE public.pmo_risk_exposure_snapshots
        ADD CONSTRAINT pmo_risk_exposure_snapshots_portfolio_fk
        FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) NOT VALID;
    END IF;
  END IF;
END $$;

-- Multi Project isolation (9432): both tables are site-bound, so each carries the restrictive
-- project_isolation policy through its site. It only narrows: with no permissive policy the
-- application role still reaches these tables solely through the definer doors below.
DROP POLICY IF EXISTS project_isolation ON public.pmo_risk_responses;
CREATE POLICY project_isolation ON public.pmo_risk_responses AS RESTRICTIVE FOR ALL
  USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))
  WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id));
DROP POLICY IF EXISTS project_isolation ON public.pmo_risk_exposure_snapshots;
CREATE POLICY project_isolation ON public.pmo_risk_exposure_snapshots AS RESTRICTIVE FOR ALL
  USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))
  WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id));

-- The stamp on a response row: updated_at follows every update (the writing function moves row_version).
CREATE OR REPLACE FUNCTION pmo_risk_response_touch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_pmo_risk_response_touch ON pmo_risk_responses;
CREATE TRIGGER a_pmo_risk_response_touch BEFORE UPDATE ON pmo_risk_responses
  FOR EACH ROW EXECUTE FUNCTION pmo_risk_response_touch();

-- ---------------------------------------------------------------------------
-- Settings: pmo.risk only. PMO type owned solely by #3865; read-only consumer, no seed/default/enum copy.
-- ---------------------------------------------------------------------------

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('pmo.risk', '{"trend_weeks": 12, "snapshot_weekday": 1, "top_risks": 10, "include_closed": false}'::jsonb,
   'Cross-project risk (PMO-05): the default trend window in weeks, the weekday a snapshot is taken (0 = Sunday, 1 = Monday), how many top risks the roll-up lists, and whether closed risks count in the risk total.', now())
ON CONFLICT (key) DO NOTHING;

-- Central settings registry (9639): pmo.risk declared once with its complete seed default, global
-- scope, editor labels (ar + en), owner door, screen and consumers, so the completeness check is
-- empty and an admin sees the key in one place. No default value changes.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.risk', 'pmo', 'object', '{"trend_weeks":12,"snapshot_weekday":1,"top_risks":10,"include_closed":false}'::jsonb, 'admin_save_pmo_risk_settings', '/settings/screens/pmo-risk', 'Cross-project risk (PMO-05, migration 9794): the default trend window in weeks, the weekday a snapshot is taken (0 = Sunday, 1 = Monday), how many top risks the roll-up lists, and whether closed risks count in the risk total.',
   'settings registry PMO risk key (9794): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["trend_weeks","snapshot_weekday","top_risks","include_closed"]}'::jsonb, '{"control":"json","section":"screens/pmo-risk","label_en":"Cross-project risk","label_ar":"المخاطر عبر المشاريع","order":102}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/screens/pmo-risk","en":"Cross-project risk settings screen","ar":"شاشة إعدادات المخاطر عبر المشاريع"},{"surface":"web","route":"/pmo/risks","en":"Cross-project risk page","ar":"صفحة المخاطر عبر المشاريع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- The settings of this item: only these keys, each in its range. A stored row that breaks them is refused on save;
-- the reader below still answers with the defaults for a key it cannot read, so a bad row never breaks a read.
CREATE OR REPLACE FUNCTION public.pmo_risk_settings_validate(p jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; k text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('', 'invalid', 'An object.'))));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('trend_weeks', 'snapshot_weekday', 'top_risks', 'include_closed') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF p -> 'trend_weeks' IS NOT NULL AND ((p ->> 'trend_weeks') !~ '^[0-9]+$' OR (p ->> 'trend_weeks')::int NOT BETWEEN 4 AND 52) THEN
    errs := errs || public.reg_err_item('/trend_weeks', 'out_of_range', 'A whole number from 4 to 52.');
  END IF;
  IF p -> 'snapshot_weekday' IS NOT NULL AND ((p ->> 'snapshot_weekday') !~ '^[0-9]+$' OR (p ->> 'snapshot_weekday')::int NOT BETWEEN 0 AND 6) THEN
    errs := errs || public.reg_err_item('/snapshot_weekday', 'out_of_range', 'A whole number from 0 to 6.');
  END IF;
  IF p -> 'top_risks' IS NOT NULL AND ((p ->> 'top_risks') !~ '^[0-9]+$' OR (p ->> 'top_risks')::int NOT BETWEEN 1 AND 25) THEN
    errs := errs || public.reg_err_item('/top_risks', 'out_of_range', 'A whole number from 1 to 25.');
  END IF;
  IF p -> 'include_closed' IS NOT NULL AND jsonb_typeof(p -> 'include_closed') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/include_closed', 'invalid', 'true or false.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
END $$;

-- The effective settings: the stored row wins per key, the defaults fill the rest; pmo.type rides along for display.
CREATE OR REPLACE FUNCTION public.pmo_risk_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Settings read door: a signed-in actor with risks view/edit or admin.settings
  -- view/edit (the internal doors call this under the same actor, so they pass;
  -- a caller with neither permission reads no settings at all).
  IF public.app_actor() IS NULL
     OR NOT (public.pmo_risk_global_admin()
             OR public.app_actor_is_admin('admin.settings', 'view')
             OR public.app_actor_is_admin('admin.settings', 'edit')
             OR public.app_has_permission(public.app_actor(), 'risks', 'view'::"PermissionAction")
             OR public.app_has_permission(public.app_actor(), 'risks', 'edit'::"PermissionAction")) THEN
    RAISE EXCEPTION 'pmo risk settings: risks or admin.settings permission required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object(
    'trend_weeks', coalesce((SELECT CASE WHEN (s.value ->> 'trend_weeks') ~ '^[0-9]+$' THEN (s.value ->> 'trend_weeks')::int END
                              FROM public.settings s WHERE s.key = 'pmo.risk'), 12),
    'snapshot_weekday', coalesce((SELECT CASE WHEN (s.value ->> 'snapshot_weekday') ~ '^[0-9]+$' THEN (s.value ->> 'snapshot_weekday')::int END
                                  FROM public.settings s WHERE s.key = 'pmo.risk'), 1),
    'top_risks', coalesce((SELECT CASE WHEN (s.value ->> 'top_risks') ~ '^[0-9]+$' THEN (s.value ->> 'top_risks')::int END
                           FROM public.settings s WHERE s.key = 'pmo.risk'), 10),
    'include_closed', coalesce((SELECT (s.value ->> 'include_closed')::boolean
                                FROM public.settings s WHERE s.key = 'pmo.risk' AND jsonb_typeof(s.value -> 'include_closed') = 'boolean'), false),
    'pmo_type', nullif(btrim((SELECT t.value #>> '{}' FROM public.settings t WHERE t.key = 'pmo.type')), ''),
    'version', public.settings_etag('pmo.risk')));
END $$;

-- Saves the pmo.risk settings (admin.settings edit only, reason, audited). pmo.type is not written here: its switch belongs to PMO-13.
-- p_version is the If-Match version the caller read (settings_etag): the row is
-- locked first, so the check and the write are atomic and a stale version
-- refuses with precondition_failed (412) instead of overwriting a newer save.
DROP FUNCTION IF EXISTS public.admin_save_pmo_risk_settings(jsonb, text);
CREATE OR REPLACE FUNCTION public.admin_save_pmo_risk_settings(p_settings jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); old jsonb;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_admin('admin.settings', 'edit') THEN
    RAISE EXCEPTION 'pmo risk settings: admin.settings edit only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.pmo_risk_settings_validate(p_settings);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.risk', '{"trend_weeks": 12, "snapshot_weekday": 1, "top_risks": 10, "include_closed": false}'::jsonb,
   'Cross-project risk (PMO-05): the default trend window in weeks, the weekday a snapshot is taken (0 = Sunday, 1 = Monday), how many top risks the roll-up lists, and whether closed risks count in the risk total.', now())
  ON CONFLICT (key) DO NOTHING;
  SELECT value INTO old FROM public.settings WHERE key = 'pmo.risk' FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.risk') THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('pmo.risk', p_settings, 'Cross-project risk (PMO-05): the default trend window in weeks, the weekday a snapshot is taken (0 = Sunday, 1 = Monday), how many top risks the roll-up lists, and whether closed risks count in the risk total.', a, clock_timestamp())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = clock_timestamp();
  PERFORM public.log_audit_write('pmo_risk_settings_update', 'setting', 'pmo.risk', old, p_settings, btrim(p_reason));
  RETURN public.pmo_risk_settings();
END $$;

-- ---------------------------------------------------------------------------
-- Shared pieces: the visible risks, their score and band, and their sites
-- ---------------------------------------------------------------------------
-- A risk is visible when it is a current, not voided Risks record inside the caller's regions (p_scope NULL = every
-- region). Open means its status is not Closed; a risk with no status counts as open. The score is probability x impact
-- (each a whole number 1 to 5, stored as a number or as text, the withRiskScore tolerance); the band is the 5x5 matrix
-- band of the score (edges from the one thresholds store, see below). A risk is attributed to every site in its affected_site_list that exists, else to the record's own
-- site, else to no site (unassigned). p_site_id narrows to the risks attributed to that site; p_portfolio_id narrows to
-- the risks attributed to a member site once PMO-01 provides pmo_portfolio_sites, and unassigned risks stay in the
-- portfolio totals either way (they are counted in unassigned_total, not in any site row).

CREATE OR REPLACE FUNCTION public.pmo_risk_visible(p_scope integer[])
RETURNS TABLE (entity_id uuid, record_id uuid, risk_code text, statement text, status_norm text, score integer, band text,
               site_ids uuid[], is_open boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH edges AS (
    -- The low/medium edges are the risk_matrix context of the one
    -- thresholds store (rag.thresholds, #1944) while it is enabled and
    -- valid; the catalogue defaults (4 / 9) otherwise. High to 16 and
    -- critical from 20 stay structural to the 5x5 matrix.
    SELECT CASE WHEN ctx.enabled AND ctx.green >= 1 AND ctx.amber <= 16 AND ctx.green < ctx.amber THEN ctx.green ELSE 4 END AS green,
           CASE WHEN ctx.enabled AND ctx.green >= 1 AND ctx.amber <= 16 AND ctx.green < ctx.amber THEN ctx.amber ELSE 9 END AS amber
      FROM (SELECT coalesce((s.value -> 'risk_matrix' ->> 'enabled')::boolean, false) AS enabled,
                   (s.value -> 'risk_matrix' ->> 'green')::numeric AS green,
                   (s.value -> 'risk_matrix' ->> 'amber')::numeric AS amber
              FROM (SELECT 1 AS one) dummy
              LEFT JOIN public.settings s ON s.key = 'rag.thresholds') ctx
  ), scored AS (
    SELECT r.entity_id, r.id,
      coalesce(nullif(btrim(r.data ->> 'risk_id'), ''), r.entity_id::text) AS risk_code,
      r.data ->> 'risk_statement' AS statement,
      lower(btrim(coalesce(r.data ->> 'status', ''))) AS status_norm,
      CASE WHEN (r.data ->> 'probability') ~ '^[1-5]$' AND (r.data ->> 'impact') ~ '^[1-5]$'
           THEN (r.data ->> 'probability')::int * (r.data ->> 'impact')::int END AS score,
      -- Site attribution never leaves the caller's regions: an affected site (or
      -- the record's own site) outside p_scope is not named, so per-site rows and
      -- top-risk site lists cannot leak another region's sites through a global
      -- or multi-site risk.
      coalesce((SELECT array_agg(DISTINCT (x)::uuid) FROM jsonb_array_elements_text(
                  CASE WHEN jsonb_typeof(r.data -> 'affected_site_list') = 'array' THEN r.data -> 'affected_site_list' ELSE '[]'::jsonb END) x
                WHERE x ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  AND EXISTS (SELECT 1 FROM public.sites st WHERE st.id = x::uuid
                               AND (p_scope IS NULL OR st.region_id = ANY (p_scope)))),
               CASE WHEN r.site_id IS NOT NULL
                         AND EXISTS (SELECT 1 FROM public.sites st WHERE st.id = r.site_id
                                      AND (p_scope IS NULL OR st.region_id = ANY (p_scope)))
                    THEN ARRAY[r.site_id] ELSE ARRAY[]::uuid[] END) AS site_ids,
      lower(btrim(coalesce(r.data ->> 'status', ''))) <> 'closed' AS is_open
    FROM public.register_records r
    WHERE r.register_key = 'risks' AND r.is_current AND r.state <> 'voided'
      AND (p_scope IS NULL OR r.is_global OR r.region_id = ANY (p_scope))
  )
  SELECT s.entity_id, s.id, s.risk_code, s.statement, s.status_norm, s.score,
    CASE WHEN s.score IS NULL THEN NULL
         WHEN s.score <= e.green THEN 'low'
         WHEN s.score <= e.amber THEN 'medium'
         WHEN s.score <= 16 THEN 'high'
         WHEN s.score >= 20 THEN 'critical' END,
    s.site_ids, s.is_open
  FROM scored s CROSS JOIN edges e
$$;

-- The member sites of a portfolio, once PMO-01 provides the membership table; NULL (no narrowing) until then.
CREATE OR REPLACE FUNCTION public.pmo_portfolio_site_ids(p_portfolio_id uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ids uuid[] := NULL;
BEGIN
  IF p_portfolio_id IS NOT NULL AND to_regclass('public.pmo_portfolio_sites') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(array_agg(site_id), ARRAY[]::uuid[]) FROM public.pmo_portfolio_sites WHERE portfolio_id = $1'
      INTO ids USING p_portfolio_id;
  END IF;
  RETURN ids;
END $$;


-- ---------------------------------------------------------------------------
-- Actor region scope: the passed p_scope is never trusted on its own. Every
-- door intersects it with the actor's CURRENT risks regions
-- (wf_actor_regions, the same resolver the API's AccessService.regions uses:
-- NULL = every region, [] = none), so a caller can only ever narrow, never
-- widen. The one exception is a global admin (System Admin, or an
-- admin.settings editor for all regions): the 9673 risk_snapshot tick and
-- other system doors call pmo_risk_exposure_now(NULL, site, NULL, 10) under
-- an admin actor, and that path keeps working exactly as passed.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pmo_risk_global_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor() IS NOT NULL
     AND (public.app_actor_is_system_admin()
          OR (public.app_actor_is_admin('admin.settings', 'edit')
              AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL))
$$;

CREATE OR REPLACE FUNCTION public.pmo_risk_effective_scope(p_scope integer[], p_action text)
RETURNS integer[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_action NOT IN ('view', 'edit') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Scope action is view or edit.'));
  END IF;
  IF public.pmo_risk_global_admin() THEN RETURN p_scope; END IF;
  regs := public.wf_actor_regions('risks', p_action::"PermissionAction");
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail',
      'Current risks ' || p_action || ' permission is required; membership alone grants nothing and a withdrawn permission refuses with no read or write.'));
  END IF;
  IF p_scope IS NULL THEN RETURN regs; END IF;
  IF regs IS NULL THEN RETURN p_scope; END IF;
  RETURN (SELECT coalesce(array_agg(DISTINCT x ORDER BY x), ARRAY[]::integer[])
            FROM unnest(p_scope) x WHERE x = ANY (regs));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_risk_site_in_scope(p_site_id uuid, p_scope integer[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_site_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.sites s
     WHERE s.id = p_site_id AND (p_scope IS NULL OR s.region_id = ANY (p_scope)))
$$;

-- A named site must exist inside the effective scope; a named portfolio must
-- have member sites (once PMO-01's membership view exists), at least one of
-- them inside the effective scope, and a named site must be a member.
CREATE OR REPLACE FUNCTION public.pmo_risk_require_site_portfolio(
  p_portfolio_id uuid, p_site_id uuid, p_scope integer[])
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE members uuid[];
BEGIN
  IF p_site_id IS NOT NULL AND NOT public.pmo_risk_site_in_scope(p_site_id, p_scope) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail',
      'This site is not available in your current risks regions.'));
  END IF;
  IF p_portfolio_id IS NOT NULL THEN
    -- A named portfolio must exist (once PMO-01's table is present). An
    -- existing but empty portfolio is not an error: it reads as zero
    -- (the 9673 tick snapshots every portfolio, empty ones included),
    -- and the exposure filter excludes unassigned risks for it.
    IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
      DECLARE portfolio_exists boolean;
      BEGIN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.pmo_portfolios WHERE id = $1)'
          INTO portfolio_exists USING p_portfolio_id;
        IF NOT portfolio_exists THEN
          PERFORM public.wf_err('not_found', jsonb_build_object('detail',
            'This portfolio does not exist.'));
        END IF;
      END;
    END IF;
    members := public.pmo_portfolio_site_ids(p_portfolio_id);
    IF members IS NOT NULL THEN
      IF p_scope IS NOT NULL AND cardinality(members) > 0 AND NOT EXISTS (
           SELECT 1 FROM public.sites s WHERE s.id = ANY (members) AND s.region_id = ANY (p_scope)) THEN
        PERFORM public.wf_err('not_found', jsonb_build_object('detail',
          'This portfolio has no member site in your current risks regions.'));
      END IF;
      IF p_site_id IS NOT NULL AND NOT (p_site_id = ANY (members)) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
          public.reg_err_item('/site_id', 'invalid', 'The site is not a member of this portfolio.')));
      END IF;
    END IF;
  END IF;
END $$;

-- The live exposure of an ALREADY-VALIDATED effective scope (internal: the
-- doors below compute the effective scope first; this is never granted to
-- the app role). Totals, band counts and the top risks; p_top clamped 1..25.
CREATE OR REPLACE FUNCTION public.pmo_risk_exposure_now_scoped(p_portfolio_id uuid, p_site_id uuid, p_scope integer[], p_top integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE member_ids uuid[] := public.pmo_portfolio_site_ids(p_portfolio_id);
        topn integer := least(greatest(coalesce(p_top, (public.pmo_risk_settings() ->> 'top_risks')::int, 10), 1), 25);
        inc_closed boolean := coalesce((public.pmo_risk_settings() ->> 'include_closed')::boolean, false);
        out_ jsonb;
BEGIN
  WITH v AS (
    SELECT * FROM public.pmo_risk_visible(p_scope)
    WHERE (p_site_id IS NULL OR p_site_id = ANY (site_ids))
      AND (member_ids IS NULL
           OR (cardinality(member_ids) > 0 AND (cardinality(site_ids) = 0 OR site_ids && member_ids)))
  )
  SELECT jsonb_build_object(
    'as_of', public.cal_today(),
    'portfolio_membership_applied', member_ids IS NOT NULL,
    'risk_total', (SELECT count(*) FROM v WHERE inc_closed OR is_open),
    'open_total', (SELECT count(*) FROM v WHERE is_open),
    'unassigned_total', (SELECT count(*) FROM v WHERE cardinality(site_ids) = 0 AND (inc_closed OR is_open)),
    'total_exposure', (SELECT coalesce(sum(score), 0) FROM v WHERE is_open AND score IS NOT NULL),
    'by_band', jsonb_build_object(
      'low', (SELECT count(*) FROM v WHERE is_open AND band = 'low'),
      'medium', (SELECT count(*) FROM v WHERE is_open AND band = 'medium'),
      'high', (SELECT count(*) FROM v WHERE is_open AND band = 'high'),
      'critical', (SELECT count(*) FROM v WHERE is_open AND band = 'critical'),
      'unrated', (SELECT count(*) FROM v WHERE is_open AND score IS NULL)),
    'by_status', (SELECT coalesce(jsonb_agg(jsonb_build_object('status', status_norm, 'count', n) ORDER BY n DESC, status_norm), '[]'::jsonb)
                  FROM (SELECT status_norm, count(*) AS n FROM v WHERE inc_closed OR is_open GROUP BY status_norm) s),
    'top_risks', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'entity_id', entity_id, 'record_id', record_id, 'risk_id', risk_code, 'statement', statement, 'score', score, 'band', band,
        'status', status_norm, 'site_ids', site_ids) ORDER BY score DESC NULLS LAST, risk_code), '[]'::jsonb)
      FROM (SELECT * FROM v WHERE is_open AND score IS NOT NULL ORDER BY score DESC NULLS LAST, risk_code LIMIT topn) t))
  INTO out_;
  RETURN out_;
END $$;

-- Public door (signature unchanged): actor + current risks VIEW regions,
-- intersected with the passed scope; a named site/portfolio is validated
-- against that effective scope. A global admin keeps the passed scope, so
-- the 9673 risk_snapshot tick (NULL, site, NULL, 10) under an admin actor
-- reads exactly as before.
CREATE OR REPLACE FUNCTION public.pmo_risk_exposure_now(p_portfolio_id uuid, p_site_id uuid, p_scope integer[], p_top integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eff integer[] := public.pmo_risk_effective_scope(p_scope, 'view');
BEGIN
  PERFORM public.pmo_risk_require_site_portfolio(p_portfolio_id, p_site_id, eff);
  RETURN public.pmo_risk_exposure_now_scoped(p_portfolio_id, p_site_id, eff, p_top);
END $$;

-- ---------------------------------------------------------------------------
-- Aggregation: the portfolio view
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.pmo_risk_aggregation(p_portfolio_id uuid, p_site_id uuid, p_scope integer[], p_top integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eff integer[] := public.pmo_risk_effective_scope(p_scope, 'view');
        member_ids uuid[] := public.pmo_portfolio_site_ids(p_portfolio_id);
        topn integer := least(greatest(coalesce(p_top, (public.pmo_risk_settings() ->> 'top_risks')::int, 10), 1), 25);
        inc_closed boolean := coalesce((public.pmo_risk_settings() ->> 'include_closed')::boolean, false);
        now_ jsonb;
        today date := public.cal_today();
        out_ jsonb;
BEGIN
  PERFORM public.pmo_risk_require_site_portfolio(p_portfolio_id, p_site_id, eff);
  now_ := public.pmo_risk_exposure_now_scoped(p_portfolio_id, p_site_id, eff, p_top);
  WITH v AS (
    SELECT * FROM public.pmo_risk_visible(eff)
    WHERE (p_site_id IS NULL OR p_site_id = ANY (site_ids))
      AND (member_ids IS NULL
           OR (cardinality(member_ids) > 0 AND (cardinality(site_ids) = 0 OR site_ids && member_ids)))
  ), per_site AS (
    SELECT s.id AS site_id, s.site_code,
      count(DISTINCT v.entity_id) FILTER (WHERE v.is_open OR inc_closed) AS risk_total,
      count(DISTINCT v.entity_id) FILTER (WHERE v.is_open) AS open_total,
      coalesce(sum(v.score) FILTER (WHERE v.is_open), 0)::integer AS total_exposure,
      count(DISTINCT v.entity_id) FILTER (WHERE v.is_open AND v.band = 'low') AS low_total,
      count(DISTINCT v.entity_id) FILTER (WHERE v.is_open AND v.band = 'medium') AS medium_total,
      count(DISTINCT v.entity_id) FILTER (WHERE v.is_open AND v.band = 'high') AS high_total,
      count(DISTINCT v.entity_id) FILTER (WHERE v.is_open AND v.band = 'critical') AS critical_total,
      count(DISTINCT v.entity_id) FILTER (WHERE v.is_open AND v.score IS NULL) AS unrated_total
    FROM public.sites s
    JOIN v ON s.id = ANY (v.site_ids)
    -- A per-site row is itself region-scoped: a site outside the effective
    -- regions never appears, even through a global/multi-site risk.
    WHERE (eff IS NULL OR s.region_id = ANY (eff))
      AND (p_site_id IS NULL OR s.id = p_site_id) AND (member_ids IS NULL OR s.id = ANY (member_ids))
    GROUP BY s.id, s.site_code
  ), resp AS (
    SELECT r.*, (r.due_date < today AND r.status IN ('planned', 'in_progress')) AS overdue
    FROM public.pmo_risk_responses r
    WHERE r.risk_entity_id IN (SELECT entity_id FROM v)
      -- Exact portfolio match: a response with no portfolio (or another
      -- portfolio) never counts into this portfolio's totals, and a
      -- response pinned to a site outside the effective regions is hidden.
      AND (p_portfolio_id IS NULL OR r.portfolio_id = p_portfolio_id)
      AND (r.site_id IS NULL OR public.pmo_risk_site_in_scope(r.site_id, eff))
      AND (p_site_id IS NULL OR r.site_id IS NULL OR r.site_id = p_site_id)
  )
  SELECT jsonb_build_object(
    'available', true,
    'as_of', today,
    'scope', jsonb_build_object('portfolio_id', p_portfolio_id, 'site_id', p_site_id),
    'portfolio_membership_applied', member_ids IS NOT NULL,
    'pmo_type', public.pmo_risk_settings() ->> 'pmo_type',
    'portfolio', jsonb_build_object(
      'risk_total', (now_ ->> 'risk_total')::int,
      'open_total', (now_ ->> 'open_total')::int,
      'unassigned_total', (now_ ->> 'unassigned_total')::int,
      'total_exposure', (now_ ->> 'total_exposure')::int,
      'by_band', now_ -> 'by_band',
      'by_status', now_ -> 'by_status'),
    'sites', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'site_id', site_id, 'site_code', site_code, 'risk_total', risk_total, 'open_total', open_total,
        'total_exposure', total_exposure,
        'by_band', jsonb_build_object('low', low_total, 'medium', medium_total, 'high', high_total, 'critical', critical_total, 'unrated', unrated_total),
        'top_risks', (SELECT coalesce(jsonb_agg(jsonb_build_object(
            'entity_id', v2.entity_id, 'record_id', v2.record_id, 'risk_id', v2.risk_code, 'statement', v2.statement, 'score', v2.score, 'band', v2.band, 'status', v2.status_norm)
            ORDER BY v2.score DESC NULLS LAST, v2.risk_code), '[]'::jsonb)
          FROM (SELECT * FROM v WHERE v.is_open AND v.score IS NOT NULL AND ps.site_id = ANY (v.site_ids)
                ORDER BY v.score DESC NULLS LAST, v.risk_code LIMIT topn) v2))
        ORDER BY total_exposure DESC, site_code), '[]'::jsonb) FROM per_site ps),
    'top_risks', now_ -> 'top_risks',
    'responses', jsonb_build_object(
      'open_total', (SELECT count(*) FROM resp WHERE status IN ('planned', 'in_progress')),
      'overdue_total', (SELECT count(*) FROM resp WHERE overdue),
      'by_strategy', (SELECT coalesce(jsonb_agg(jsonb_build_object('strategy', strategy, 'count', n) ORDER BY n DESC, strategy), '[]'::jsonb)
                      FROM (SELECT strategy, count(*) AS n FROM resp GROUP BY strategy) s),
      'by_status', (SELECT coalesce(jsonb_agg(jsonb_build_object('status', status, 'count', n) ORDER BY n DESC, status), '[]'::jsonb)
                    FROM (SELECT status, count(*) AS n FROM resp GROUP BY status) s)))
  INTO out_;
  RETURN out_;
END $$;

-- ---------------------------------------------------------------------------
-- Exposure trend: weekly snapshots plus the live reading
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.pmo_risk_exposure_trend(p_portfolio_id uuid, p_site_id uuid, p_scope integer[], p_weeks integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eff integer[] := public.pmo_risk_effective_scope(p_scope, 'view');
        n integer := least(greatest(coalesce(p_weeks, (public.pmo_risk_settings() ->> 'trend_weeks')::int, 12), 4), 52);
        today date := public.cal_today();
        first_w date := date_trunc('week', today::timestamp)::date - 7 * (n - 1);
        live jsonb;
        out_ jsonb;
BEGIN
  PERFORM public.pmo_risk_require_site_portfolio(p_portfolio_id, p_site_id, eff);
  live := public.pmo_risk_exposure_now_scoped(p_portfolio_id, p_site_id, eff, 10);
  WITH w AS (
    SELECT g::date AS ws, least(g::date + 6, today) AS we
    FROM generate_series(first_w::timestamp, date_trunc('week', today::timestamp), interval '7 days') g
  ), snap AS (
    SELECT DISTINCT ON (date_trunc('week', s.snapshot_date)::date) date_trunc('week', s.snapshot_date)::date AS ws,
           s.snapshot_date, s.risk_total, s.open_total, s.total_exposure, s.critical_total, s.high_total, s.medium_total, s.low_total
    FROM public.pmo_risk_exposure_snapshots s
    WHERE s.snapshot_date BETWEEN first_w AND today
      -- Exact portfolio match: an overall snapshot never stands in for a
      -- named portfolio's trend, and a named portfolio's snapshot never
      -- stands in for the overall trend (no scope mixing either way).
      AND s.portfolio_id IS NOT DISTINCT FROM p_portfolio_id
      AND CASE WHEN p_site_id IS NOT NULL THEN s.scope = 'site' AND s.site_id = p_site_id
               ELSE s.scope = 'portfolio' END
      -- Region scope: an all-regions snapshot (region_ids NULL) only for an
      -- all-regions caller; a scoped snapshot only when the caller's scope
      -- covers every captured region. No snapshot in scope = no reading.
      AND (eff IS NULL OR (s.region_ids IS NOT NULL AND s.region_ids <@ eff))
    ORDER BY date_trunc('week', s.snapshot_date)::date,
             (s.region_ids IS NULL) DESC, cardinality(s.region_ids) DESC NULLS LAST,
             s.snapshot_date DESC, s.captured_at DESC
  )
  SELECT jsonb_build_object(
    'available', true, 'as_of', today, 'weeks', n,
    'scope', jsonb_build_object('portfolio_id', p_portfolio_id, 'site_id', p_site_id),
    'live', jsonb_build_object('total_exposure', (live ->> 'total_exposure')::int,
                               'risk_total', (live ->> 'risk_total')::int, 'open_total', (live ->> 'open_total')::int),
    'items', coalesce(jsonb_agg(jsonb_build_object(
        'week_start', w.ws, 'week_end', w.we,
        'exposure', sn.total_exposure, 'risk_count', sn.risk_total, 'open_count', sn.open_total,
        'critical', sn.critical_total, 'high', sn.high_total, 'medium', sn.medium_total, 'low', sn.low_total,
        'snapshot_date', sn.snapshot_date) ORDER BY w.ws), '[]'::jsonb))
  INTO out_ FROM w LEFT JOIN snap sn ON sn.ws = w.ws;
  RETURN out_;
END $$;

-- ---------------------------------------------------------------------------
-- Responses: read, create, update
-- ---------------------------------------------------------------------------

-- The responses of one risk, newest first. The risk must be a risk the caller may see.
CREATE OR REPLACE FUNCTION public.pmo_risk_responses_json(p_risk uuid, p_scope integer[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE eff integer[] := public.pmo_risk_effective_scope(p_scope, 'view');
        today date := public.cal_today(); out_ jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pmo_risk_visible(eff) v WHERE v.entity_id = p_risk) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This risk is not available.'));
  END IF;
  SELECT jsonb_build_object('risk_id', p_risk, 'items', coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'risk_entity_id', r.risk_entity_id, 'strategy', r.strategy, 'status', r.status,
      'owner', r.owner_name, 'due_date', r.due_date, 'notes', r.notes,
      'portfolio_id', r.portfolio_id, 'site_id', r.site_id, 'site_code', s.site_code,
      'overdue', (r.due_date < today AND r.status IN ('planned', 'in_progress')),
      'created_by', r.created_by, 'created_at', r.created_at, 'updated_at', r.updated_at,
      'completed_at', r.completed_at, 'row_version', r.row_version)
    ORDER BY r.created_at DESC, r.id), '[]'::jsonb))
  INTO out_ FROM public.pmo_risk_responses r LEFT JOIN public.sites s ON s.id = r.site_id
  WHERE r.risk_entity_id = p_risk
    AND (r.site_id IS NULL OR public.pmo_risk_site_in_scope(r.site_id, eff));
  RETURN out_;
END $$;

-- Creates one response to a risk. p_scope is the caller's risks EDIT regions (NULL = every region).
CREATE OR REPLACE FUNCTION public.pmo_risk_response_create(
  p_risk uuid, p_strategy text, p_status text, p_owner text, p_due_date date, p_notes text,
  p_portfolio_id uuid, p_site_id uuid, p_scope integer[]) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rid uuid; errs jsonb := '[]'::jsonb; st text := coalesce(nullif(btrim(coalesce(p_status, '')), ''), 'planned');
        eff integer[];
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  eff := public.pmo_risk_effective_scope(p_scope, 'edit');
  IF NOT EXISTS (SELECT 1 FROM public.pmo_risk_visible(eff) v WHERE v.entity_id = p_risk) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This risk is not available.'));
  END IF;
  IF p_strategy NOT IN ('avoid', 'mitigate', 'transfer', 'accept', 'escalate') THEN
    errs := errs || public.reg_err_item('/strategy', 'invalid', 'avoid, mitigate, transfer, accept or escalate.');
  END IF;
  IF st NOT IN ('planned', 'in_progress', 'done', 'cancelled') THEN
    errs := errs || public.reg_err_item('/status', 'invalid', 'planned, in_progress, done or cancelled.');
  END IF;
  -- Any site may not be pinned: the site must exist inside the actor's
  -- current risks EDIT regions, and a named portfolio must exist with
  -- member sites in scope and contain the named site.
  IF p_site_id IS NOT NULL AND NOT public.pmo_risk_site_in_scope(p_site_id, eff) THEN
    errs := errs || public.reg_err_item('/site_id', 'not_found', 'No site with this id in your current risks regions.');
  END IF;
  IF p_portfolio_id IS NOT NULL AND public.pmo_portfolio_site_ids(p_portfolio_id) IS NOT NULL THEN
    IF cardinality(public.pmo_portfolio_site_ids(p_portfolio_id)) = 0
       OR (eff IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites s
              WHERE s.id = ANY (public.pmo_portfolio_site_ids(p_portfolio_id)) AND s.region_id = ANY (eff))) THEN
      errs := errs || public.reg_err_item('/portfolio_id', 'not_found', 'No portfolio with member sites in your current risks regions.');
    ELSIF p_site_id IS NOT NULL AND NOT (p_site_id = ANY (public.pmo_portfolio_site_ids(p_portfolio_id))) THEN
      errs := errs || public.reg_err_item('/site_id', 'invalid', 'The site is not a member of this portfolio.');
    END IF;
  END IF;
  IF p_due_date IS NOT NULL AND p_due_date > public.cal_today() + interval '5 years' THEN
    errs := errs || public.reg_err_item('/due_date', 'out_of_range', 'A due date within five years.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  INSERT INTO public.pmo_risk_responses (risk_entity_id, strategy, status, owner_name, due_date, notes, portfolio_id, site_id, created_by, completed_at)
  VALUES (p_risk, p_strategy, st, nullif(btrim(coalesce(p_owner, '')), ''), p_due_date,
          nullif(btrim(coalesce(p_notes, '')), ''), p_portfolio_id, p_site_id, a, CASE WHEN st = 'done' THEN now() END)
  RETURNING id INTO rid;
  PERFORM public.log_audit_write('pmo_risk_response_created', 'pmo_risk_response', rid::text, NULL,
    jsonb_build_object('risk_entity_id', p_risk, 'strategy', p_strategy, 'status', st, 'portfolio_id', p_portfolio_id, 'site_id', p_site_id), NULL);
  RETURN rid;
END $$;

-- Updates one response. NULL keeps the field; p_version is the If-Match row_version (NULL skips the check).
CREATE OR REPLACE FUNCTION public.pmo_risk_response_update(
  p_id uuid, p_strategy text, p_status text, p_owner text, p_due_date date, p_notes text, p_version integer, p_scope integer[])
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r public.pmo_risk_responses%ROWTYPE; errs jsonb := '[]'::jsonb;
        st text; strat text; out_ jsonb; eff integer[];
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  eff := public.pmo_risk_effective_scope(p_scope, 'edit');
  SELECT * INTO r FROM public.pmo_risk_responses WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This response does not exist.')); END IF;
  IF r.site_id IS NOT NULL AND NOT public.pmo_risk_site_in_scope(r.site_id, eff) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This response does not exist.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_risk_visible(eff) v WHERE v.entity_id = r.risk_entity_id) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This risk is not available.'));
  END IF;
  IF p_version IS NOT NULL AND p_version <> r.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  strat := coalesce(p_strategy, r.strategy);
  st := coalesce(p_status, r.status);
  IF strat NOT IN ('avoid', 'mitigate', 'transfer', 'accept', 'escalate') THEN
    errs := errs || public.reg_err_item('/strategy', 'invalid', 'avoid, mitigate, transfer, accept or escalate.');
  END IF;
  IF st NOT IN ('planned', 'in_progress', 'done', 'cancelled') THEN
    errs := errs || public.reg_err_item('/status', 'invalid', 'planned, in_progress, done or cancelled.');
  END IF;
  IF p_due_date IS NOT NULL AND p_due_date > public.cal_today() + interval '5 years' THEN
    errs := errs || public.reg_err_item('/due_date', 'out_of_range', 'A due date within five years.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  UPDATE public.pmo_risk_responses SET
    strategy = strat, status = st,
    owner_name = CASE WHEN p_owner IS NULL THEN r.owner_name ELSE nullif(btrim(p_owner), '') END,
    due_date = CASE WHEN p_due_date IS NULL THEN r.due_date ELSE p_due_date END,
    notes = CASE WHEN p_notes IS NULL THEN r.notes ELSE nullif(btrim(p_notes), '') END,
    completed_at = CASE WHEN st = 'done' THEN coalesce(r.completed_at, now()) ELSE NULL END,
    row_version = r.row_version + 1
  WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_risk_response_updated', 'pmo_risk_response', p_id::text,
    jsonb_build_object('strategy', r.strategy, 'status', r.status),
    jsonb_build_object('strategy', strat, 'status', st), NULL);
  SELECT jsonb_build_object('id', x.id, 'risk_entity_id', x.risk_entity_id, 'strategy', x.strategy, 'status', x.status,
      'owner', x.owner_name, 'due_date', x.due_date, 'notes', x.notes, 'portfolio_id', x.portfolio_id,
      'site_id', x.site_id, 'site_code', s.site_code,
      'overdue', (x.due_date < public.cal_today() AND x.status IN ('planned', 'in_progress')),
      'created_by', x.created_by, 'created_at', x.created_at, 'updated_at', x.updated_at,
      'completed_at', x.completed_at, 'row_version', x.row_version)
  INTO out_ FROM public.pmo_risk_responses x LEFT JOIN public.sites s ON s.id = x.site_id WHERE x.id = p_id;
  RETURN out_;
END $$;

-- ---------------------------------------------------------------------------
-- Exposure capture: freezes today's live exposure as one snapshot row per scope
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.pmo_risk_exposure_capture(p_scope text, p_site_id uuid, p_portfolio_id uuid, p_regions integer[])
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); today date := public.cal_today();
        live jsonb; bands jsonb; sid uuid := NULL; pid uuid := p_portfolio_id; out_ jsonb;
        regs integer[] := NULL; -- normalized captured scope (NULL = every region)
        eff integer[];
BEGIN
  -- Capture is a write: a signed-in actor with current risks EDIT regions
  -- covering the capture scope. The passed regions are intersected with the
  -- actor's own (a global admin keeps the passed scope, as the tick does),
  -- and the snapshot freezes that effective scope, never a wider claim.
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  eff := public.pmo_risk_effective_scope(p_regions, 'edit');
  IF eff IS NOT NULL THEN
    SELECT coalesce(array_agg(DISTINCT x ORDER BY x), ARRAY[]::integer[]) INTO regs FROM unnest(eff) x;
  END IF;
  IF p_scope IS NULL OR p_scope NOT IN ('portfolio', 'site') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('/scope', 'invalid', 'portfolio or site.'))));
  END IF;
  IF p_scope = 'site' AND p_site_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('/site_id', 'required', 'A site capture needs a site.'))));
  END IF;
  IF p_scope = 'site' AND NOT public.pmo_risk_site_in_scope(p_site_id, eff) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('/site_id', 'not_found', 'No site with this id in your current risks regions.'))));
  END IF;
  IF p_scope = 'site' THEN sid := p_site_id; END IF;
  PERFORM public.pmo_risk_require_site_portfolio(pid, sid, eff);
  live := public.pmo_risk_exposure_now_scoped(pid, sid, eff, NULL);
  bands := live -> 'by_band';
  INSERT INTO public.pmo_risk_exposure_snapshots
    (snapshot_date, scope, site_id, portfolio_id, risk_total, open_total, total_exposure,
     critical_total, high_total, medium_total, low_total, top_risks, region_ids, captured_by)
  VALUES (today, p_scope, sid, pid, (live ->> 'risk_total')::int, (live ->> 'open_total')::int,
          (live ->> 'total_exposure')::int, (bands ->> 'critical')::int, (bands ->> 'high')::int,
          (bands ->> 'medium')::int, (bands ->> 'low')::int, live -> 'top_risks', regs, a)
  ON CONFLICT (snapshot_date, scope,
               COALESCE(site_id, '00000000-0000-0000-0000-000000000000'::uuid),
               COALESCE(portfolio_id, '00000000-0000-0000-0000-000000000000'::uuid),
               COALESCE(region_ids, ARRAY[-1]::integer[]))
  DO UPDATE SET risk_total = EXCLUDED.risk_total, open_total = EXCLUDED.open_total,
    total_exposure = EXCLUDED.total_exposure, critical_total = EXCLUDED.critical_total,
    high_total = EXCLUDED.high_total, medium_total = EXCLUDED.medium_total, low_total = EXCLUDED.low_total,
    top_risks = EXCLUDED.top_risks, captured_by = EXCLUDED.captured_by, captured_at = now()
  RETURNING jsonb_build_object('id', id, 'snapshot_date', snapshot_date, 'scope', scope, 'site_id', site_id,
    'portfolio_id', portfolio_id, 'risk_total', risk_total, 'open_total', open_total, 'total_exposure', total_exposure,
    'critical', critical_total, 'high', high_total, 'medium', medium_total, 'low', low_total,
    'top_risks', top_risks, 'captured_at', captured_at) INTO out_;
  PERFORM public.log_audit_write('pmo_risk_exposure_captured', 'pmo_risk_exposure_snapshot', out_ ->> 'id', NULL,
    jsonb_build_object('scope', p_scope, 'site_id', sid, 'portfolio_id', pid,
      'open_total', (out_ ->> 'open_total')::int, 'total_exposure', (out_ ->> 'total_exposure')::int), NULL);
  RETURN out_;
END $$;

-- Live risk exposure of one site, for competing-project prioritisation (PMO8-20261214-02,
-- consumed guarded by #3916 migration 12226): open-risk count, summed exposure score and
-- band counts for risks linked to the site. No scope argument: the caller is a SECURITY
-- DEFINER door that already checked its own admin.settings view; this returns aggregates
-- only, never risk statements.
CREATE OR REPLACE FUNCTION public.pmo_risk_site_exposure_json(p_site_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out_ jsonb; eff integer[];
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'pmo risk site exposure: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- A region-restricted admin.settings delegate reads only sites inside
  -- their delegation regions; a global admin reads every region.
  eff := CASE WHEN public.pmo_risk_global_admin() THEN NULL
              ELSE public.wf_actor_regions('admin.settings', 'view'::"PermissionAction") END;
  IF NOT public.pmo_risk_site_in_scope(p_site_id, eff) THEN
    RAISE EXCEPTION 'pmo risk site exposure: site outside your regions' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH v AS (
    SELECT * FROM public.pmo_risk_visible(eff)
    WHERE p_site_id = ANY (site_ids) AND is_open
  )
  SELECT jsonb_build_object(
    'site_id', p_site_id,
    'open_total', (SELECT count(*) FROM v),
    'total_exposure', (SELECT coalesce(sum(score), 0) FROM v WHERE score IS NOT NULL),
    'by_band', jsonb_build_object(
      'low', (SELECT count(*) FROM v WHERE band = 'low'),
      'medium', (SELECT count(*) FROM v WHERE band = 'medium'),
      'high', (SELECT count(*) FROM v WHERE band = 'high'),
      'critical', (SELECT count(*) FROM v WHERE band = 'critical'),
      'unrated', (SELECT count(*) FROM v WHERE score IS NULL)))
  INTO out_;
  RETURN out_;
END $$;

-- ---------------------------------------------------------------------------
-- Owners, grants, data-reset coverage
-- ---------------------------------------------------------------------------

DO $$
DECLARE f text;
BEGIN
  -- Doors the app role may call (each re-checks actor/permission/regions
  -- inside). Internal helpers (visible/settings validation/portfolio
  -- membership/scope resolvers/the pre-validated scoped exposure) are
  -- definer-only: pmo_risk_visible(NULL) or the scoped exposure in app
  -- hands would be an unscoped read, so any earlier app grant is revoked.
  FOREACH f IN ARRAY ARRAY[
    'pmo_risk_settings()',
    'admin_save_pmo_risk_settings(jsonb,text,integer)',
    'pmo_risk_exposure_now(uuid,uuid,integer[],integer)',
    'pmo_risk_aggregation(uuid,uuid,integer[],integer)',
    'pmo_risk_exposure_trend(uuid,uuid,integer[],integer)',
    'pmo_risk_responses_json(uuid,integer[])',
    'pmo_risk_response_create(uuid,text,text,text,date,text,uuid,uuid,integer[])',
    'pmo_risk_response_update(uuid,text,text,text,date,text,integer,integer[])',
    'pmo_risk_exposure_capture(text,uuid,uuid,integer[])',
    'pmo_risk_site_exposure_json(uuid)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'pmo_risk_settings_validate(jsonb)',
    'pmo_risk_visible(integer[])',
    'pmo_portfolio_site_ids(uuid)',
    'pmo_risk_global_admin()',
    'pmo_risk_effective_scope(integer[],text)',
    'pmo_risk_site_in_scope(uuid,integer[])',
    'pmo_risk_require_site_portfolio(uuid,uuid,integer[])',
    'pmo_risk_exposure_now_scoped(uuid,uuid,integer[],integer)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM sham_app', f);
    END IF;
  END LOOP;
  ALTER FUNCTION public.pmo_risk_response_touch() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.pmo_risk_response_touch() FROM PUBLIC;
END $$;

-- Data reset coverage (0152): responses and snapshots are working rows tied to risks, so KEEP, next to access_requests.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_risk_responses''' IN def) = 0 THEN
    IF position('''access_requests''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: access_requests anchor was not found'; END IF;
    def := replace(def, '''access_requests''', '''access_requests'', ''pmo_risk_responses'', ''pmo_risk_exposure_snapshots''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.pmo_risk_responses TO pmis_reset_owner;
GRANT SELECT, UPDATE ON public.pmo_risk_exposure_snapshots TO pmis_reset_owner;

-- Tick seam (9673, merged before this carrier): pmo_tick_risk_snapshot() calls
-- pmo_risk_exposure_now() above when it exists and writes each reading through
-- pmo_risk_snapshot_one(). The 9673 writer assumed an exposure/data document
-- column plus created_by, and replaced the same-day row with DELETE. This
-- table carries typed columns plus captured_by, and pmis_definer holds only
-- SELECT, INSERT, UPDATE on it, so that writer failed with permission denied
-- (and would have stored zeroed rows). Redefine the writer, guarded on the
-- tick existing, to upsert the real exposure into the typed columns on the
-- same unique key the capture door uses (region_ids NULL = every region, so
-- a tick refresh never touches a region-scoped capture).
DO $do$ BEGIN
  IF to_regprocedure('public.pmo_risk_snapshot_one(text,uuid,uuid,jsonb,uuid)') IS NOT NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.pmo_risk_snapshot_one(p_scope text, p_site_id uuid, p_portfolio_id uuid, p_now jsonb, p_actor uuid) RETURNS void
      LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $body$
      DECLARE bands jsonb := coalesce(p_now -> 'by_band', '{}'::jsonb);
      BEGIN
        IF to_regclass('public.pmo_risk_exposure_snapshots') IS NULL THEN RETURN; END IF;
        INSERT INTO public.pmo_risk_exposure_snapshots
          (snapshot_date, scope, site_id, portfolio_id, risk_total, open_total, total_exposure,
           critical_total, high_total, medium_total, low_total, top_risks, region_ids, captured_by)
        VALUES (public.cal_today(), p_scope, p_site_id, p_portfolio_id,
                coalesce((p_now ->> 'risk_total')::int, 0), coalesce((p_now ->> 'open_total')::int, 0),
                coalesce((p_now ->> 'total_exposure')::int, 0), coalesce((bands ->> 'critical')::int, 0),
                coalesce((bands ->> 'high')::int, 0), coalesce((bands ->> 'medium')::int, 0),
                coalesce((bands ->> 'low')::int, 0), coalesce(p_now -> 'top_risks', '[]'::jsonb), NULL, p_actor)
        ON CONFLICT (snapshot_date, scope,
                     COALESCE(site_id, '00000000-0000-0000-0000-000000000000'::uuid),
                     COALESCE(portfolio_id, '00000000-0000-0000-0000-000000000000'::uuid),
                     COALESCE(region_ids, ARRAY[-1]::integer[]))
        DO UPDATE SET risk_total = EXCLUDED.risk_total, open_total = EXCLUDED.open_total,
          total_exposure = EXCLUDED.total_exposure, critical_total = EXCLUDED.critical_total,
          high_total = EXCLUDED.high_total, medium_total = EXCLUDED.medium_total, low_total = EXCLUDED.low_total,
          top_risks = EXCLUDED.top_risks, captured_by = EXCLUDED.captured_by, captured_at = now();
      END $body$
    $fn$;
    EXECUTE 'ALTER FUNCTION public.pmo_risk_snapshot_one(text,uuid,uuid,jsonb,uuid) OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION public.pmo_risk_snapshot_one(text,uuid,uuid,jsonb,uuid) FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.pmo_risk_snapshot_one(text,uuid,uuid,jsonb,uuid) TO pmis_definer';
  END IF;
END $do$;
