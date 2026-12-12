# M3 - Connect > Meetings

The communication program ("Connect") is a program of modules, each its own draft PR, default OFF behind Settings switches (owner decision 2026-12-02). M3 is meetings in Connect, stacked on M2 (migration 2110).

## What it is

Migration `2120_meetings`, contract 0.15.2120. A meeting has a title, a body, an optional site, a start and an end, a join link and participants with an RSVP. While the switch `meetings.features` is off (the default), no meeting can be created or changed; the Connect Meetings tab stays hidden.

- **Create:** `POST /meetings` with at least one other active invitee; the creator is the organizer and answers yes; every invitee gets a `meeting_invite` notification.
- **Join links:** provider none, Zoom, Google Meet, Teams or other, with an https-only join URL (while `allow_join_links`).
- **RSVP:** yes, no or maybe (`maybe` while `allow_maybe`); the organizer is notified `meeting_rsvp`.
- **Update and cancel:** the organizer only, update with If-Match (invitees are re-notified with the updated details); a cancelled meeting stays cancelled.
- **Minutes:** `minutes`, `minutes_by`, `minutes_at`; the organizer writes them, or every participant while `minutes_edit = participants`.
- **Decisions to tasks:** participants record decisions; a decision links to an existing task the caller can see, on the same site when the meeting has one. The system has no ad-hoc task creation (task instances are spawned by the site flow), so linking - not creating - is what ships.
- **Invites by feed and mail:** meetings join the personal calendar feed under the existing `meeting` feed switch, gated on the module; `meeting_invite` and `meeting_rsvp` join the mail kind catalogue (nothing is mailed until an admin lists them in `mail.notification_kinds`).
- **Availability status** (the M7 picker, shipped here): `user_presence` - available, busy, away or DND, an optional message and an optional until (an expired until reads as available). `PUT /me/presence` sets mine; `GET /meetings/presence` reads any users for the pickers; the Connect header carries the picker and the participant list shows the dots. DND as quiet hours is wired in M7.

## Doors and security

Doors `meeting_create`, `meeting_update`, `meeting_cancel`, `meeting_respond`, `meeting_minutes_set`, `meeting_decision_add`, `meeting_decision_link_task`, `presence_set`, `presence_of`, `meeting_is_participant`; setting doors `meetings_features`, `meetings_open`, `meetings_features_state`, `admin_set_meetings_features` (System Admin or all-regions `admin.settings`, reason + step-up + If-Match, audited `meetings_features_update`; the PUT merges the sent keys). RLS: `meetings`, `meeting_participants` and `meeting_decisions` are read by participants (or the creator) only; `user_presence` is read by any signed-in user (it shows in pickers); the application role has no direct writes (REVOKE in `app_grants.sql`). EXECUTE on the new doors goes to the application role.

Permission: no new key, role or grant. Any signed-in user creates a meeting while the module is on; the organizer administers their own.

## Settings

Settings > Connect > Meetings: master switch, join links, maybe answers, who may edit the minutes. Off freezes create and every change.

## Decisions taken in the build (no approval needed)

- Decisions link to existing tasks instead of creating tasks: the system has no ad-hoc task creation. A create-from-decision capability is a separate decision for the owner.
- Meetings join the personal calendar feed under the existing `meeting` feed switch (1444 pattern) instead of a new switch.
- Optional mail is the existing machinery only: the two kinds join the catalogue and an admin lists them in `mail.notification_kinds`.
- The availability batch read lives at `GET /meetings/presence` (declared before `/meetings/{meeting_id}`): the existing edit-presence controller of 0345 owns `/presence/editing`.
- If-Match failures raise `precondition_failed` (the code the problem mapper knows), matching the messaging door of 2100.

## M11 fold (2026-12-02): the site-side view of meeting minutes

M11 ("meeting minutes linked to the site") is delivered inside this module instead of a separate PR: a Meetings section on the
Site page (shown only while meetings.features is on) lists the caller's meetings of that site, upcoming and past, each with a
minutes chip, deep-linked to the detail at /connect/meetings/:meetingId. GET /meetings takes an optional site_id filter; the
read stays caller-scoped (RLS unchanged).

Owner decision 2026-12-03 (site-wide minutes visibility = yes): the site view is widened to every meeting of the site for
any site viewer, with audit logging of every read (migration 2121). A "site viewer" is the same rule the Site page itself
uses: the session regions cover the site's region. The RLS of 2120 is unchanged - the ordinary reads stay participant-only -
and the site-level reads go through two new SECURITY DEFINER doors, each writing one audit_log row per read:
meeting_site_minutes_list(site) (the headers of every meeting of the site, `mine` flags the caller's own;
audit meeting_minutes_site_list) and meeting_site_minutes_read(meeting) (the header and the minutes of one meeting, no
participants or decisions; audit meeting_minutes_site_read). Routes GET /meetings/site/{site_id}/minutes and
GET /meetings/{meeting_id}/site-view; contract 0.15.2121. On the Site page the caller's own meetings keep deep-linking to
Connect; any other meeting of the site opens its minutes inline through the audited read.
