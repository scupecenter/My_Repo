-- REL-23 (12821): one handover state machine. The 999722 family
-- (OPEN -> DECIDED/CLOSED) is canonical; legacy 999721 statuses are
-- mapped onto it, the DLP tick covers every decided PAC batch however
-- it was confirmed, and finalize gains the 999721 rules that were not
-- yet in it: zero open critical snags for FAC and a frozen dossier
-- hash per accepted item. DLP months/alert days read om.handover only
-- (REL-12 single source).
-- Byte order runs 12821 before the O&M carriers on a fresh install:
-- the whole body is one guarded EXECUTE, a no-op until the carrier
-- tables exist (their source migration carries the same final doors).
DO $om12821$ BEGIN
  IF to_regclass('public.handover_batches') IS NULL OR to_regclass('public.handover_dlp_alerts') IS NULL OR to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  EXECUTE $om12821body$
SELECT set_config('app.migration', '12821', true);

-- Legacy status mapping: CONFIRMED was the 999721 terminal state for a
-- decided batch; SUBMITTED_TO_OM was its open state.
UPDATE public.handover_batches SET status = 'DECIDED', updated_at = now()
 WHERE status = 'CONFIRMED' AND trigger_type IN ('PAC', 'HOTO');
UPDATE public.handover_batches SET status = 'CLOSED', updated_at = now()
 WHERE status = 'CONFIRMED' AND trigger_type IN ('FAC', 'LEGACY_HOTO_BACKFILL');
UPDATE public.handover_batches SET status = 'OPEN', updated_at = now()
 WHERE status IN ('SUBMITTED_TO_OM', 'open');
UPDATE public.handover_batches SET status = 'DECIDED', updated_at = now()
 WHERE status = 'decided';

-- DLP tick: DECIDED and any not-yet-mapped CONFIRMED PAC batch alike,
-- so every PAC batch with DLP end inside an alert threshold gets a row.
CREATE OR REPLACE FUNCTION public.om_dlp_alerts_tick() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_handover_cfg(); b public.handover_batches%ROWTYPE;
  th int; days int; n int := 0; u uuid;
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean THEN RETURN 0; END IF;
  FOR b IN SELECT * FROM public.handover_batches
            WHERE status IN ('DECIDED', 'CONFIRMED') AND trigger_type = 'PAC'
              AND dlp_end IS NOT NULL AND dlp_end >= public.cal_today()
            ORDER BY dlp_end LOOP
    days := b.dlp_end - public.cal_today();
    FOR th IN SELECT (x #>> '{}')::int FROM jsonb_array_elements(cfg -> 'dlp_alert_days') x LOOP
      IF days <= th THEN
        INSERT INTO public.handover_dlp_alerts (batch_id, threshold_days, dlp_end, days_left)
        VALUES (b.id, th, b.dlp_end, days)
        ON CONFLICT (batch_id, threshold_days, dlp_end) DO NOTHING;
        IF FOUND THEN
          n := n + 1;
          PERFORM public.om_handover_emit('dlp_expiring', b,
            jsonb_build_object('threshold_days', th, 'days_left', days,
                               'occurrence_key', 'dlp:' || th::text || ':' || b.dlp_end::text));
          FOR u IN SELECT DISTINCT h.user_id FROM public.reg_entry_holders('readiness_handover', b.region_id) h LOOP
            INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
            VALUES (u, 'in_app', 'om_dlp_expiring',
                    'DLP ends in ' || days || ' days: ' || b.code,
                    'PAC batch ' || b.code || ' (' || b.scope || ') DLP ends ' || b.dlp_end::text || '; plan FAC.',
                    '/om/handover');
          END LOOP;
          PERFORM public.log_audit_write('om_handover_dlp_alert', 'handover_batch', b.id::text, NULL,
            jsonb_build_object('threshold_days', th, 'days_left', days, 'dlp_end', b.dlp_end), NULL);
        END IF;
      END IF;
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

-- FAC zero-critical-snags + dossier-hash freeze, enforced at the one
-- transition into DECIDED/CLOSED so no door can bypass them. The
-- snag count reads the snags register of the batch site/discipline
-- (the same source handover_item_decide_om gates on); the dossier
-- hash is stamped on the frozen dossier when it is missing.
CREATE OR REPLACE FUNCTION public.handover_finalize_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE crit int;
BEGIN
  IF OLD.status = 'OPEN' AND NEW.status IN ('DECIDED', 'CLOSED') THEN
    IF NEW.trigger_type = 'FAC' THEN
      SELECT count(*) INTO crit FROM public.snags s
       WHERE s.site_id = NEW.site_id AND s.scope = NEW.scope
         AND upper(coalesce(s.severity, '')) = 'CRITICAL'
         AND s.status IN ('open', 'fix_uploaded', 'in_review');
      IF crit > 0 THEN
        PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
          'FAC is blocked while ' || crit || ' critical snags are open on this site.'));
      END IF;
    END IF;
    UPDATE public.handover_dossiers d
       SET dossier_hash = encode(sha256(convert_to(
             coalesce(d.snapshot::text, '') || ':' || d.batch_id::text || ':' || d.version::text,
             'UTF8')), 'hex')
     WHERE d.batch_id = NEW.id AND d.dossier_hash IS NULL;
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'handover_finalize_guard' AND NOT tgisinternal) THEN
    CREATE TRIGGER handover_finalize_guard
      BEFORE UPDATE OF status ON public.handover_batches
      FOR EACH ROW EXECUTE FUNCTION public.handover_finalize_guard();
  END IF;
END $$;

-- Registry: om.handover is the one DLP/hypercare source (REL-12);
-- its screen is the REL-11 om tab section.
UPDATE public.settings_registry
   SET screen = '/admin/settings/om/handover-dlp',
       editor = coalesce(editor, '{}'::jsonb)
         || jsonb_build_object('control', 'om', 'section', 'om/handover-dlp'),
       updated_at = now()
 WHERE key = 'om.handover';

$om12821body$;
END $om12821$;
