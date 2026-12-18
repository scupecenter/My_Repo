> SUPERSEDED (2026-12-02): the design below was split into the modules M1 (#1916) and M2 (#1918). The current scope, module map, coverage and gaps are in `2026-12-02-msg1-integrated-communication.md`. Kept for history only.

# MSG-1: widen internal messaging — spec and build plan (decision draft, nothing built)

Status: **spec only**. Owner-approved scope (2026-12-02, ~14:02–14:03), no code, no migration, no contract line yet.
This document lists every new table, column, RLS policy, role/right and permission key the build would need.
The list goes to the owner for an explicit yes before any migration code is written.

## 1. Approved scope

1. Any user can start a thread with any other active user, replacing the direct-manager-only rule (existing rights still respected; see §7).
2. Group threads: more than two participants.
3. Attachments on messages, reusing the existing file store.
4. Links to records inside the message: a site, a register record, or any record the workspace knows; shown as chips that open the record.
5. Per-message read state (who read what, when), not only one `last_read_at` per participant.
6. A full internal messaging system: edit, delete and resend (forward) of messages, and every behaviour configurable in Settings; registers and other modules stay linked, nothing isolated.
7. Internal only: between users inside the system. No e-mail, SMS or outside parties, in this step or later unless the owner says so.
8. Existing threads and announcements keep working unchanged.

## 2. What exists today (base)

- Migration `0011_messages_announcements` + ADR 0013: `message_threads` (subject, created_by), `message_participants` (thread_id, user_id, last_read_at), `messages` (append-only, one `is_original` per thread), RLS limited to the two participants, definer functions `msg_start` / `msg_reply` / `msg_mark_read`, `msg_can_start` (manager link either way, or System Admin to anyone). API: `GET /messages/contacts`, `GET|POST /messages/threads`, `GET /messages/threads/{id}`, `POST .../replies`, `POST .../read`. Web: `Messages.tsx` (list + thread, unread filter, SavedViews screen key `messages`, PeoplePicker). Permissions: module key `messages`, actions view/create granted to every profile (seed 0013); `announcements` view/create (+ results read for sender/admins) unchanged by this plan.
- Settings pattern to follow: guarded settings (e.g. `ui.features`, `dashboard.tab_activities`): one setting row, `GET`/`PUT /settings/...`, read by any signed-in user, written by a System Admin or an all-regions delegate of `admin.settings` with a reason and If-Match, audited. No new configuration table needed.

## 3. Owner decisions so far

- **D1 (2026-12-02 14:10): open messaging confirmed.** Any registered user can pick any other registered user as a recipient. The recipient picker shows the person's name plus the company ID (the employee number, e.g. 4 digits, or as configured) or the e-mail address; which of the two is shown, and the company-ID format source, are display options configurable in Settings (§5, `messaging.features`: `recipient_id_display` = `employee_id` | `email`, default `employee_id`). Decision 2 in §4 is thereby decided in the any-to-any direction.

## 4. Decision points still open (the yes this document asks for)

1. **Append-only ends.** ADR 0013 and the `messages_append_only` trigger say a message is never edited or deleted. Scope item 6 asks for edit and delete. Proposal: edit and delete are allowed inside admin-set windows (defaults: edit 15 min, delete 60 min, own messages only), the original text is kept in `message_versions`, a deleted message stays as a tombstone ("message deleted", attachments unlinked), and every edit/delete is audited. The append-only trigger is replaced by one that blocks direct UPDATE/DELETE and forces both through the definer functions.
2. ~~Who may start~~ — **decided by D1**: any registered user to any registered user. `msg_can_start` becomes: any active user to any active user (direct or new group). Blocked/break-glass users stay unreachable.
3. **Admin privacy stays.** A System Admin who is not a participant still cannot read thread contents (RLS unchanged in spirit). Moderation, if ever wanted, is a separate ADR.
4. **Per-message read state is visible to thread participants only** (who in the thread read which message). Read state is never exposed outside the thread.
5. **Resend (forward)** copies a message into another thread the sender may write to, marked as forwarded with a link to the original thread (visible only if the reader is also a participant there); the copy is a new message row, so history stays exact.
6. **Messaging ignores regions**: people talk across regions, so the new functions do not apply region filters (same as today). Delegations and rights stay global for this module.
7. Announcements are untouched: audience, one-answer pop-up, results and export stay as they are.

## 5. Data changes (all additive; existing rows keep working)

### New tables
| Table | Columns (beyond id/created_at) | Purpose |
|---|---|---|
| `message_reads` | message_id FK, user_id FK, read_at; PK (message_id, user_id) | Per-message read state (scope 5). `message_participants.last_read_at` stays for unread counts. |
| `message_attachments` | message_id FK, file_id FK (existing `files`), position int; PK (message_id, file_id) | Attachments (scope 3); downloads keep the existing `GET /files/{file_id}/download` audit. |
| `message_links` | message_id FK, link_kind (`site`/`register`/`record`/`task`), register_key, entity_id, site_id; PK (message_id, link_kind, coalesce keys) | Record links (scope 4), rendered as chips; opening a chip still checks the reader's own rights on that record. |
| `message_versions` | message_id FK, version int, body, saved_at; PK (message_id, version) | Edit history (decision 1); written only by `msg_edit`. |

### Columns added to existing tables
- `message_threads`: `kind` (`direct`/`group`, default `direct`), `title_edited_at` nullable — group threads may rename the subject.
- `message_participants`: `added_by` FK nullable, `added_at` default now(), `left_at` nullable (leaving a group keeps old content readable up to `left_at`).
- `messages`: `edited_at` nullable, `deleted_at` nullable, `deleted_by` FK nullable, `forwarded_from_message_id` FK nullable.

### Settings (guarded setting, no new table)
- `messaging.features`: `allow_group_threads` (default on), `max_group_size` (default 25), `allow_edit` + `edit_window_minutes` (on, 15), `allow_delete` + `delete_window_minutes` (on, 60), `allow_forward` (on), `max_body_length` (5000), `max_attachments_per_message` (5), `max_attachment_size_mb` (25), `allowed_attachment_types` (the file store's default allow-list), `allow_record_links` (on), `show_read_state` (on), `recipient_id_display` (`employee_id`, D1 default; or `email`) and `employee_id_source` (which configured ID format the picker shows). `GET`/`PUT /settings/messaging-features` following the guarded-setting pattern (admin.settings edit, all regions, reason, If-Match, audited `messaging_features_update`).

## 6. Functions (SECURITY DEFINER, owned by `pmis_definer`, EXECUTE to `pmis_app` only)

- `msg_can_start(from, to)` — replaced: any active user (D1).
- `msg_start(to, subject, body)` — unchanged signature; keeps working.
- `msg_start_group(participants uuid[], subject, body)` — new; group threads, size limit from the setting.
- `msg_reply(thread, body, attachments uuid[], links jsonb)` — widened (attachments/links optional).
- `msg_edit(message, new_body)` — new; own message, inside window, writes `message_versions`, sets `edited_at`, audits.
- `msg_delete(message)` — new; own message, inside window, tombstone, audits.
- `msg_forward(message, to_thread)` — new; decision 5.
- `msg_mark_read(thread)` — unchanged; plus `msg_mark_message_read(message)` writing `message_reads` for group read state.
- `msg_add_participant(thread, user)` / `msg_leave_thread(thread)` — new; group membership (added people read from join time onward).
- `msg_settings` read helper + the guarded-setting writer for `messaging.features`.
- Trigger `messages_append_only` replaced by `messages_guarded_write` (decision 1). Seeding path (`app_is_seeding()`) unchanged.

## 7. RLS policies (SELECT only; writes stay definer-only)

| Table | Policy | Rule |
|---|---|---|
| `message_threads` | rls_select (replaced) | participant with `left_at IS NULL OR read window`, or seeding. |
| `message_participants` | rls_select (replaced) | same thread visibility. |
| `messages` | rls_select (replaced) | same thread visibility; deleted rows show the tombstone only. |
| `message_reads` | rls_select (new) | participant of the message's thread (and `show_read_state` on; otherwise only own rows). |
| `message_attachments` | rls_select (new) | participant of the message's thread; file download keeps its own checks. |
| `message_links` | rls_select (new) | participant of the message's thread. |
| `message_versions` | rls_select (new) | participant of the message's thread. |
| all seven | rls_seed_write | seeding only (as today). |

No new grants beyond `pmis_definer` SELECT/INSERT/UPDATE on the new tables and EXECUTE of the new functions to `pmis_app` (EXECUTE to `pmis_app` on new functions goes to the owner one by one per the standing rule; they are all on the messaging door, not a new settings door).

## 8. Roles, rights and permission keys

- **No new roles.** Profiles keep `messages` view + create.
- New action grants proposed on module key `messages` (PermissionAction enum already has them): `edit`, `delete` — default: granted to every profile that has `create` (own messages, inside the windows; the DB enforces the window, the right only switches the feature). `export` unchanged/none.
- Settings: the existing `admin.settings` module/action (edit, all regions) guards `messaging.features` — **no new module key** (decision: reuse, like `dashboard.tab_activities`).
- ModuleKey seed: no new module keys; `messages` and `announcements` already exist.

## 9. API surface (contract version assigned only after the owner's yes; additive, one history line, `version:` untouched)

- `GET /messages/contacts` → widened: every active user (paged search), replacing the manager/reports list; each item carries display name plus the company ID or e-mail per the `recipient_id_display` setting (D1); `can_message_anyone` stays for admins.
- `POST /messages/threads` gains `participant_ids` (group when more than one), `attachment_ids`, `links`.
- `GET /messages/threads/{id}` gains `kind`, participants with join/leave, per-message `read_by`, `edited_at`, `deleted`, `forwarded_from`, attachments, links.
- `PATCH /messages/{id}` (edit), `DELETE /messages/{id}` (tombstone), `POST /messages/{id}/forward` (body: thread id), `POST /messages/threads/{id}/participants`, `POST /messages/threads/{id}/leave`, `POST /messages/{id}/read`.
- `GET|PUT /settings/messaging-features` (§5).

## 10. Web plan (after the yes)

Messages.tsx: group threads (participant list, add/leave), attach files (existing uploader), record-link picker (site/register/record search), read state per message, edit/delete inside the window with history, forward dialog, unread counts unchanged. Settings > Messaging screen (EN/AR). Every testid kept; new suites for group/edit/delete/forward/read-state. Full EN/AR parity.

## 11. Migration

One additive migration (next free number after 1629 — recount before writing, open PRs claim numbers). Mirror `db/sql/` file per house rule. Existing `0011` objects are altered only as listed; no data backfill needed (`kind` defaults to `direct`).
