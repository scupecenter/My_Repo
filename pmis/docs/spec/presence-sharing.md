# Shared presence (N-103, migration 0903, contract 0.15.903)

Opt-in online presence, visible to specified roles only. Own choice on the Profile page; the door in Settings > Security > Presence (System Admin only).

## Rules

- Sharing is the person's choice: `users.presence_share` (default false) changes only through `PUT /me/presence-share` by the person themselves, never by an admin. Audited `presence_share_update`.
- The door `security.presence` (`{enabled: false, visible_to_roles: []}`) is off with no roles by default and changes only through `admin_set_presence` (System Admin, reason, step-up, If-Match, change-only, audited `presence_settings_update`).
- `GET /presence/online` shows the opted-in users with a live session: name, employee id and online/idle (the 5-minute activity threshold of Online now). Nothing else: no location, no IP, no screen, no history. Visible to a System Admin or a holder of an active assignment of a listed role; 403 `action_forbidden` otherwise; `enabled: false` with an empty list while the door is off.
- No permission change, no new table.

## Data reset

No new table. `users.presence_share` is a personal choice on an existing KEEP table and resets with it (nothing to patch).
