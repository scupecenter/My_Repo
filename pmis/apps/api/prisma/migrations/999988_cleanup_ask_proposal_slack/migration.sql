-- 999988_cleanup_ask_proposal_slack (items 20/22/25 cleanup PR).
-- Item 25: slack_messages final-schema guard. The table (9986) is the final
-- shape; this migration fails closed if any column, check, index or RLS state
-- drifted (columns, dedup uniqueness, queue index, entity check, RLS).
-- No column is dropped or renamed and no redundant index is added:
-- slack_messages_queue_idx (99959) already covers the outbound queue.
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
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public'
                 AND tablename = 'slack_messages' AND indexname = 'slack_messages_queue_idx') THEN
    RAISE EXCEPTION 'slack_messages final-schema drift: queue index missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.slack_messages'::regclass
                 AND contype = 'u' AND pg_get_constraintdef(oid) LIKE '%dedup_key%') THEN
    RAISE EXCEPTION 'slack_messages final-schema drift: dedup_key uniqueness missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.slack_messages'::regclass
                 AND conname = 'slack_messages_entity_type_check'
                 AND pg_get_constraintdef(oid) LIKE '%decision%' AND pg_get_constraintdef(oid) LIKE '%meeting%') THEN
    RAISE EXCEPTION 'slack_messages final-schema drift: entity_type check not final';
  END IF;
END $$;
COMMENT ON TABLE public.slack_messages IS 'Slack inbound/outbound ledger (9986, final schema guarded by 999988): definer doors only, dedup_key unique, entity link via entity_type+local_id.';
