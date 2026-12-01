# Who is working, batch 1: the register roster (API)

- Migration 1372 (`db/sql/1372_who_working.sql`, byte-identical prisma mirror): `edit_presence_register(text)` on the 0345 heartbeat rows; ui.features section `presence` {`registers`, `record`} default on, patched in place (1371 mechanism). Additive; no table, no permission change.
- `GET /presence/editing/register?key=` in the presence controller; the roster applies `app_region_read` per record and never lists the caller.
- `away` = no real activity inside the 5-minute presence window (the window of Online now; heartbeats and polls never count).
- Contract 0.15.1372: history line, the path, `EditPresenceRegisterEditor`, `UiPresence` on `UiFeatures`/`UiFeaturesPatch`; `schema.d.ts` regenerated; web seed + mock validation branch.
- Tests: `test/presence.test.ts` roster cases (visibility, away, never-self, stop, 422), `test/ui-features.test.ts` presence seed + validation. b2 adds the avatars (web), b3 the Settings card.
