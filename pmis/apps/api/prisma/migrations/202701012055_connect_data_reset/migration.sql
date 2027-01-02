-- 202701012055_connect_data_reset: the data reset plan covers the nine tables of the Connect
-- program (M1 messaging, M3 meetings, M7 status) as KEEP, with the other communication between
-- users and personal preferences. Modern form of carrier #3637's 9427_connect_data_reset: the
-- legacy number sorts before the last main migration (ARC-05) and data_reset_plan() text patching
-- is superseded by the cat_reset_table catalogue (99999991) filled in 202612282201, so the rows
-- are written through the official catalogue writer instead. Idempotent: re-running sets the
-- same keep rows. A meeting's site link is ON DELETE SET NULL, so a reset that removes sites
-- leaves the meeting. The reset owner gets SELECT and UPDATE, as on every other kept table
-- (the reset role takes its table locks and writes the row guard).
-- Mirror: db/sql/202701012055_connect_data_reset.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$ BEGIN
  IF to_regprocedure('public.cat_reset_table_upsert(text,text,text,text,integer,text,text)') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('message_attachments', 'keep', NULL, NULL, 0, NULL,
      'Connect data reset keep: message attachment records (2100, written only through the message doors).');
    PERFORM public.cat_reset_table_upsert('message_links', 'keep', NULL, NULL, 0, NULL,
      'Connect data reset keep: links from a message to a site, register or record (2100).');
    PERFORM public.cat_reset_table_upsert('message_versions', 'keep', NULL, NULL, 0, NULL,
      'Connect data reset keep: earlier versions of an edited message (2100).');
    PERFORM public.cat_reset_table_upsert('message_reads', 'keep', NULL, NULL, 0, NULL,
      'Connect data reset keep: per-user read marks of a message (2100).');
    PERFORM public.cat_reset_table_upsert('message_thread_prefs', 'keep', NULL, NULL, 0, NULL,
      'Connect data reset keep: per-user thread mute and mute-until (2110).');
    PERFORM public.cat_reset_table_upsert('connect_meetings', 'keep', NULL, NULL, 0, NULL,
      'Connect data reset keep: meetings, optional site link set to null if the site goes (2120).');
    PERFORM public.cat_reset_table_upsert('connect_meeting_participants', 'keep', NULL, NULL, 0, NULL,
      'Connect data reset keep: meeting participants and their answers (2120).');
    PERFORM public.cat_reset_table_upsert('connect_meeting_decisions', 'keep', NULL, NULL, 0, NULL,
      'Connect data reset keep: decisions recorded on a meeting (2120).');
    PERFORM public.cat_reset_table_upsert('user_presence', 'keep', NULL, NULL, 0, NULL,
      'Connect data reset keep: per-user status and status message (2120, personal).');
  END IF;
END $$;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['message_attachments', 'message_links', 'message_versions',
    'message_reads', 'message_thread_prefs', 'connect_meetings',
    'connect_meeting_participants', 'connect_meeting_decisions', 'user_presence'] LOOP
    FOREACH r IN ARRAY ARRAY['sham_reset_owner'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
