## 2026-12-08: جداول المراسلة والاجتماعات في خطة إعادة ضبط البيانات (#1916)

**تغيير**
- الجداول (message_attachments message_links message_versions message_reads message_thread_prefs connect_meetings connect_meeting_participants connect_meeting_decisions user_presence) تُصنَّف KEEP في data_reset_plan() فلا يرفض حارس التغطية إعادة الضبط.
