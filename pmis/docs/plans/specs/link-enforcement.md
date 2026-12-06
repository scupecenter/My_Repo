# Link enforcement switch (FINAL-R5, migration 1096)

The per-link checks `enforce` and `same_site` exist since D60 (0409) and are edited one by one in Settings > Register links (0713).
FINAL-R5 adds the one audited action over the whole list, on the same screen. It is OFF by default: every seeded link keeps both flags
false, and nothing changes until a System Admin (or an all-regions delegate of settings) runs the action with a reason. Switching the
checks on is a separate decision of the owner, taken on the screen, never by this migration.

- `POST /settings/register-links/enforce-all` with `mode`: `enforce` sets the enforce check on every active declared link, `same_site`
  sets the same-site check on every active link whose target register is site-scoped, `off` clears both on every link.
- Reason, If-Match (the register_links rev sum of 0713), audited `link_enforcement_update` with the mode and the number of links changed.
- The per-link switches of 0713 keep working one by one. A link is never deleted.
