# Who is working, batch 3: the Settings card

- `pages/settings/PresenceSettings.tsx` in Settings > Screens > Interface (beside InterfaceSettings, the TreeSettings pattern): ui.features section `presence` - `registers` (the register avatar stack of b2) and `record` (the drawer Away chips of b2), both default on (the seed of migration 4835).
- Saved with a reason, If-Match and an audit row like the other interface features; read-only without the display-defaults right.
- Tests: `pages/settings/presenceSettings.test.tsx` (defaults, save with reason + If-Match, read-only role); Playwright `e2e/presence-settings.spec.ts` EN/AR (off: the register avatars disappear; back on at the end).
- No migration, no contract change. With this batch the spec `docs/plans/specs/who-is-working.md` is fully built: b1 API (#1440), b2 avatars (#1441), b3 this card.
