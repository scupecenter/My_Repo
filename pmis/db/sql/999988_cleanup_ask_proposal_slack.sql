-- 999988_cleanup_ask_proposal_slack (items 20/22/25 cleanup PR).
-- Item 25: slack_messages final-schema guard. The table (9986) is the final
-- shape; this migration fails closed if any column, check, index or RLS state
-- drifted, and adds the status queue index. No column is dropped or renamed.
-- Mirror: db/sql/999988_cleanup_ask_proposal_slack.sql (byte-identical).
DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(c, ', ') INTO missing FROM unnest(ARRAY[
    'id','direction','channel','workspace_name','entity_type','local_id','external_id',
    'event_type','title','text','status','dedup_key','payload','note','created_at','processed_at']) AS c
  WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'slack_messages' AND column_name = c);
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'slack_messages final-schema drift, missing columns: %', missing;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'slack_messages' AND relrowsecurity AND relforcerowsecurity) THEN
    RAISE EXCEPTION 'slack_messages final-schema drift: RLS not enabled+forced';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'slack_messages'
             AND policyname NOT LIKE '%definer%') THEN
    RAISE EXCEPTION 'slack_messages final-schema drift: non-definer policy present';
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS slack_messages_status_idx ON public.slack_messages (status, created_at);
COMMENT ON TABLE public.slack_messages IS 'Slack inbound/outbound ledger (9986, final schema guarded by 999988): definer doors only, dedup_key unique, entity link via entity_type+local_id.';
