# Google Meet integration (migration 99989, PLAN14-11)

Activation only: a System Admin enters client_id, calendar_id, organizer_email,
timezone and send_updates in Settings > Integrations > Google Meet, seals the
secret envelope {"client_secret","refresh_token"} (write-only, never returned),
runs the recorded connection test, and activates. Enabling names every missing
field (422). Deactivate and delete (clear secret) use the framework setting
doors; a deleted secret never resurrects.

Meetings: create/update/cancel for a Connect meeting through Google Calendar
API with conferenceData.createRequest (hangoutsMeet, requestId = Connect
meeting id). Only an https://meet.google.com/ link returned by Google is
accepted; success writes provider='google_meet' and join_url on the meeting,
failure records status failed with the reason and no join_url. Fixed Google
hosts only, pinned HTTPS transport, redirects never followed.

Tables google_meet_meeting_links (one per meeting) and
google_meet_connection_tests: guarded trigger, forced RLS, definer doors,
data-reset KEEP, audited marks.
