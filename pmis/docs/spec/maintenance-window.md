---
spec_version: 1.0
status: current
---

# Maintenance window — banner and announcement (N-108, announce part)

A scheduled maintenance window with a text in English and Arabic. From the save
until the end has passed, a calm banner at the top of every screen tells every
signed-in user when the workspace is down, and on request one announcement goes
to everyone through the usual Announcements path (contracts >= 0.15.894).

The banner blocks nothing: the workspace stays usable the whole time, and no
sign-in behavior changes. Blocking sign-in while a window is active is a
separate change behind its own explicit switch, not part of this work.

## Rule

- The window is one row of settings (`ops.maintenance_window`): start, end,
  the banner text in English, and the banner text in Arabic. It is never empty
  or malformed: either both times are set with the end strictly after the
  start, or both are empty, and each text is at most 200 characters.
- The banner shows on every screen once a window is saved, from that moment
  until the end has passed. Everyone signed in sees it, in their language.
  Clearing the window (start and end empty) removes it at once.
- Saving with "send an announcement" posts one announcement to everyone with
  the text and the window in both languages, through the usual Announcements
  path. The announcement is posted with the change that asks for it, or not
  at all.
- Nothing else changes while a window is set: sign-in, screens and work all
  behave as before.

## Edge cases

- The window empty (never set or cleared) → no banner, nothing announced.
- Only one of the two times, or an end before or at the start, or a text over
  200 characters → rejected by the API; nothing is saved and no announcement is
  sent.
- Saving the exact window already in force → rejected as a no-change save.
- Two System Admins saving at once → the first save wins; the second is
  rejected for a stale copy.
- The end passing while someone works → the banner simply stops showing; no
  one is signed out and no work is lost.

## Permissions

- Every signed-in user sees the banner while a window is set; no role hides
  it, because it says when the workspace is down, not who may act.
- Reading the current window in Settings needs the Settings: Data tab.
- Setting the window (and sending the announcement) is restricted to System
  Admin, with the audit reason and the password step-up; each change is
  written to the audit log. Project Managers cannot set it.

## Default

- No window set: no banner and no announcement, until a System Admin sets one.

## Limits

- One window at a time: setting a new one replaces the old one.
- The banner is the only notice: nothing is emailed or messaged, and nothing
  is blocked.
- Sign-in blocking while a window is active is separate work behind its own
  switch.
- There is no recurring maintenance: each window is set by hand.
- The banner refreshes within about a minute; it is not real-time to the
  second.

## Migration

0894_maintenance_window: adds the `ops.maintenance_window` setting with the
guarded-settings rules and functions, the read door `maintenance_window_state`
(open to every signed-in user, since the banner shows to everyone), and the
setter `admin_set_maintenance_window` (sysadmin, audit reason, If-Match,
change-only, both-null-or-ends-after-starts, texts capped at 200). No table
holds the window, so the reset plan and the ownership grants needed no change.
The mirror `db/sql/894_maintenance_window.sql` is byte-identical to the Prisma
migration file.
