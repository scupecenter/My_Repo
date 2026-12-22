## 2026-12-08: Messaging and meetings tables in the data-reset plan (#1916)

**Changed**
- The tables (message_attachments message_links message_versions message_reads message_thread_prefs connect_meetings connect_meeting_participants connect_meeting_decisions user_presence) are classified KEEP in data_reset_plan() so the coverage guard does not refuse the reset.
