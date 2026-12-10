-- 9317_l8_inbound_reject_overflow (L-8 of the 2026-12-08 audit): the flood guard of inbound_reject drops every rejected
-- request past 2000 per source and day with no trace at all, so an attacker who keeps a source over the cap hides the real
-- rejection attempts inside the silence. The cap stays (it is the guard), but every dropped rejection now moves an aggregate
-- counter: one row per source and day in inbound_reject_overflow, with the running dropped count and the last address,
-- reason and time. The admin overview shows the count next to the day's accepted/dry_run/rejected numbers, so a flood over
-- the cap is visible instead of silent. 4084 is applied on main, so it is not edited; the door keeps its signature and
-- grants. Additive and safe to repeat.
-- Mirror: db/sql/9317_l8_inbound_reject_overflow.sql (kept identical to prisma/migrations/9317_l8_inbound_reject_overflow/migration.sql).

-- One aggregate row per source and day: how many rejections the 2000/day flood guard dropped, and the last one seen.
CREATE TABLE IF NOT EXISTS inbound_reject_overflow (
  source_id uuid NOT NULL REFERENCES inbound_sources (id) ON DELETE CASCADE,
  day date NOT NULL,
  dropped integer NOT NULL DEFAULT 0,
  last_ip text,
  last_reason text,
  last_at timestamptz,
  PRIMARY KEY (source_id, day)
);
REVOKE ALL ON inbound_reject_overflow FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.inbound_reject_overflow TO pmis_definer;
-- RLS: definer-only (the counter is written and read only by the definer functions; pmis_reset_owner is BYPASSRLS)
ALTER TABLE public.inbound_reject_overflow ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbound_reject_overflow FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS inbound_reject_overflow_definer ON public.inbound_reject_overflow;
CREATE POLICY inbound_reject_overflow_definer ON public.inbound_reject_overflow FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

-- Logs a rejection of a known source (no nonce, no payload). A flood guard: at most 2000 rejected rows per source and day;
-- past the cap the rejection is not written but counted (L-8).
CREATE OR REPLACE FUNCTION inbound_reject(p_source uuid, p_key text, p_ip text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- door rule: the API opens the signed 'inbound_receive' job context before it logs a rejection (inbound.service.ts inJob); inbound_receive keeps it for its own calls
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'inbound_receive' THEN RAISE EXCEPTION 'inbound job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF (SELECT count(*) FROM public.inbound_requests x WHERE x.source_id = p_source AND x.status = 'rejected' AND x.received_at >= date_trunc('day', now())) >= 2000 THEN
    INSERT INTO public.inbound_reject_overflow (source_id, day, dropped, last_ip, last_reason, last_at)
    VALUES (p_source, date_trunc('day', now())::date, 1, left(p_ip, 64), left(p_reason, 200), now())
    ON CONFLICT (source_id, day) DO UPDATE SET dropped = inbound_reject_overflow.dropped + 1,
      last_ip = EXCLUDED.last_ip, last_reason = EXCLUDED.last_reason, last_at = EXCLUDED.last_at;
    RETURN;
  END IF;
  INSERT INTO public.inbound_requests (source_id, key_id, ip, status, reason) VALUES (p_source, left(p_key, 40), left(p_ip, 64), 'rejected', left(p_reason, 200));
END $$;

-- The overview gains the overflow count of the day per source (the rest is unchanged from 4084).
CREATE OR REPLACE FUNCTION inbound_overview_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);  -- door rule: the overview is for a System Admin, proved in the body
  RETURN (SELECT jsonb_build_object('sources', coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id, 'code', s.code, 'label', s.label, 'register_key', s.register_key, 'record_type', s.record_type, 'site_id', s.site_id, 'field_map', s.field_map,
    'enabled', s.enabled, 'dry_run', s.dry_run, 'daily_cap', s.daily_cap, 'rate_per_min', s.rate_per_min, 'ip_allowlist', to_jsonb(s.ip_allowlist),
    'archived', s.archived_at IS NOT NULL, 'rev', s.rev,
    'keys', (SELECT coalesce(jsonb_agg(jsonb_build_object('key_id', k.key_id, 'status', k.status, 'created_at', k.created_at, 'expires_at', k.expires_at, 'last_used_at', k.last_used_at) ORDER BY k.created_at), '[]'::jsonb)
               FROM public.inbound_keys k WHERE k.source_id = s.id),
    'today', (SELECT jsonb_build_object('accepted', count(*) FILTER (WHERE x.status = 'accepted'), 'dry_run', count(*) FILTER (WHERE x.status = 'dry_run'),
                'rejected', count(*) FILTER (WHERE x.status = 'rejected'), 'retry', count(*) FILTER (WHERE x.status IN ('retry', 'dead')),
                'rejected_overflow', (SELECT coalesce(o.dropped, 0) FROM public.inbound_reject_overflow o WHERE o.source_id = s.id AND o.day = date_trunc('day', now())::date))
                FROM public.inbound_requests x WHERE x.source_id = s.id AND x.received_at >= date_trunc('day', now()))
  ) ORDER BY s.code), '[]'::jsonb)) FROM public.inbound_sources s);
END $$;

-- Data reset: the overflow counter is a log like inbound_requests. data_reset_plan() is an accumulating function: patched in place, idempotently.
GRANT SELECT, UPDATE ON inbound_reject_overflow TO pmis_reset_owner;
DO $$
DECLARE def text; n2 text := '''inbound_requests'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('inbound_reject_overflow' IN def) = 0 THEN
    IF position(n2 IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the inbound_requests log entry was not found'; END IF;
    def := replace(def, n2, n2 || '''inbound_reject_overflow'', ');
    EXECUTE def;
  END IF;
END $$;
