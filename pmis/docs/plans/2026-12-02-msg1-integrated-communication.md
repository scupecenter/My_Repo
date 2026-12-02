# MSG-1 Integrated communication system (Connect): umbrella spec and plan

This is the umbrella of the Connect program. It holds the scope, the module map, a line-by-line coverage check against the module PRs, and the list of items no module covers yet. The module PRs hold the designs. This file replaces the earlier spec-only design of this PR (`2026-12-02-msg1-internal-messaging-widen.md`, kept below it for history; its tables and doors were built as M1 and M2 instead).

Source of the scope: the MSG-1 and M1 to M11 rows of the master list, as relayed from the owner's decisions on 2026-12-02. This file records them; it does not grant anything. Every module is default OFF behind Settings switches, internal only.

## Module map

| Module | Scope | PR | Migration |
|---|---|---|---|
| M1 Comms core | open 1:1 messaging any-to-any, attachments, record links, edit/delete with versions, forward, per-message read state, search, `message_received` notice, Settings > Connect > Messaging | #1916 | 2100 |
| M2 Channels | group channels (3 to N members), membership, rename, archive, mute, `channels.admin` | #1918 | 2110 |
| M3 Meetings | meetings with invites, RSVP, Zoom/Meet/Teams join link, minutes, decisions linked to tasks, calendar feed, availability picker (M7 picker), site-side minutes list (M11) | #1920 | 2120 |
| M4 Attendance | GPS clock-in and clock-out, radius, off-site refused or marked, exceptions queue, `attendance.read`, webhook `attendance_punched`, dashboard card | #1915 | 2150 |
| M5 Mail | per-employee company mailbox inside the system, shared inboxes, `mail.self` | #1917 | 2200 |
| M6 VoIP | click-to-call, call log, PBX CDR import, `calls.log` | #1919 | 2210 |
| M7 Presence | status picker built in #1920; quiet hours (DND) not built, waits for an owner decision | #1920 | 2120 |
| M8 Shifts | shifts and the Libya holiday calendar | #1989 | 2250 |
| M9 Off-site approval | approval flow for out-of-range punches | #1990 | 2260 |
| M10 Payroll CSV | payroll CSV from attendance | #1991 | 2270 |
| M11 Minutes on the site | folded into M3 (site Meetings section) | #1920 | 2120 |

## Coverage, line by line

| Umbrella item | Covered by | State |
|---|---|---|
| Any user messages any user (D1), picker shows name plus company ID or email, display configurable | M1 (`recipient_id_display`, default employee number) | covered |
| Groups | M2 | covered |
| Attachments (file upload), scan gate | M1 | covered |
| Record links as chips | M1 | covered |
| Per-message read state | M1 | covered |
| Edit, delete, resend (forward), all standard options, full Settings, internal only | M1 | covered |
| Company email per employee, inside the system | M5 | covered |
| Chat, channels | M1, M2 | covered |
| VoIP and call log | M6 | covered |
| Meetings with invites, Zoom/Meet/Teams link | M3 | covered |
| Clock-in and clock-out, GPS, radius, off-site refused or marked, coordinates on clock-out, tied to task at the site | M4 | covered |
| Off-site approval, shifts and holidays, payroll CSV | M9, M8, M10 | covered |
| Meeting minutes linked to the site | M3 (M11 fold) | covered |
| Attendance exceptions queue | M4 | covered |
| Meeting decisions to tasks | M3 links decisions to existing tasks; creating a task from a decision was decided out | covered as decided |
| Permission keys attendance.read, channels.admin, mail.self, calls.log | M4, M2, M5, M6 | covered |
| Presence status picker | M3 | covered |
| Voice (voice messages) | none | GAP-1 |
| Saved replies | none | GAP-2 |
| Message to task: any member proposes a task from a message or minutes, only a holder of the create-task right converts, the task shows its source | none (M3 only links a decision to an existing task) | GAP-3 |
| Quiet hours (DND) and per-channel notification preferences | M2 has per-thread mute only; M7 DND not built | GAP-4 (DND waits for an owner decision) |
| Announcement read analytics | none | GAP-5 |
| Outbound webhooks for messages, meetings and calls (all OFF by default, admin enables) | only `attendance_punched` exists (M4); M6 has an inbound CDR endpoint, a different thing | GAP-6 |
| Chat attachments follow message retention, period set in Settings | M1 plan does not state it | GAP-7 (confirm, small) |
| Benchmark against WeLink and similar platforms | no written benchmark in the repo | GAP-8 (done: `2026-12-02-msg1-welink-benchmark.md`) |

The coverage rows were checked against the module plan files on each PR branch, not against running code; CI and the owners confirm behaviour.

## Gaps to build (stacked on the owning module, one PR each, complete)

| Gap | Owner module | Proposed shape | New table, key or RLS |
|---|---|---|---|
| GAP-1 voice | M1 | record a voice note in the browser and attach it as an audio file through the existing attachment path and scan gate; allowed audio types and a max length in Messaging settings | none (file store reuse) |
| GAP-2 saved replies | M1 | personal list of saved replies the sender inserts into a message; own rows only | new table `message_saved_replies` plus RLS: needs the owner's yes |
| GAP-3 message to task | M1 and M2 | "Propose a task" on a message creates a proposal row; a holder of the existing create-task right converts it | new table `message_task_proposals` plus RLS: needs the owner's yes; no new key |
| GAP-4 per-channel preferences | M2 | extend `message_thread_prefs` (mute exists) with a notify level; DND stays with M7 | column on an existing table; DND waits |
| GAP-5 announcement analytics | M2 or announcements | read and answer rates per announcement from existing results data, a card in Settings | none expected (read only) |
| GAP-6 webhooks | M1, M3, M6 | add event kinds to the existing outbound engine: message sent, meeting created or updated, call logged; ids only, no body or number; OFF unless the switch and a destination list them | none (same engine) |
| GAP-7 attachment retention | M1 | state and expose the Settings period in the plan; no auto-delete | none |
| GAP-8 benchmark | umbrella | written: `2026-12-02-msg1-welink-benchmark.md` (public sources only) | none |

Merge order: M1, then M2, M3, then the attendance chain (M4, M8, M9, M10), M5, M6. This PR (the umbrella) merges any time; it changes docs only.

## Open for the owner
- DND and quiet hours (M7): per-user, none by default, critical alerts bypass; not built until decided.
- The tables of GAP-2 and GAP-3.
- Whether site-wide minutes visibility (all meetings of a site, for any site viewer) is wanted: it would widen table access (M3 lists it, not shipped).
