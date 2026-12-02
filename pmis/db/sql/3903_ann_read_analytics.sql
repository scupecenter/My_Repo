-- 3903_ann_read_analytics: GAP-5 of the MSG-1 umbrella (docs/plans/2026-12-02-msg1-integrated-communication.md),
-- stacked on M2 (2110_msg_channels).
-- Mirror: db/sql/3903_ann_read_analytics.sql (kept identical to prisma/migrations/3903_ann_read_analytics/migration.sql).
--
-- Announcement read analytics, read only. The announcement pop-up cannot be dismissed without answering (ADR 0013), so a
-- recipient with any session activity after the send was shown the announcement: ann_read_count counts them from the
-- existing user_sessions data. No new table, no read marker is written, nothing changes for a recipient. The same gate as
-- the rest of the results (ann_can_read_results: the sender or a System Admin) applies; anyone else gets 0, the same way
-- the other counts read as zeros for a recipient.

CREATE OR REPLACE FUNCTION public.ann_read_count(p_ann uuid) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN NOT public.ann_can_read_results(p_ann) THEN 0::bigint
    ELSE (SELECT count(*) FROM public.announcement_recipients r
          JOIN public.announcements a ON a.id = r.announcement_id
          WHERE r.announcement_id = p_ann
            AND EXISTS (SELECT 1 FROM public.user_sessions s
                        WHERE s.user_id = r.user_id AND s.last_activity_at >= a.created_at))
  END $$;

REVOKE ALL ON FUNCTION public.ann_read_count(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ann_read_count(uuid) TO pmis_app;
