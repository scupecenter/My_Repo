# Personal sidebar (item 4) — 0242 / 0.15.231

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Owner approval 2026-11-27 of the improvements proposal: "the user chooses what appears in their sidebar, its order and its badge style, and it is saved in their profile" (with shortcuts pinned).

## Decisions

- **Storage**: the `sidebar` key inside `users.ui_prefs` (from 0196) — structure: `hidden` (hidden screens), `order` (order within the heading), `badge_style` (`full`/`dot`/`none`), `pins` (up to 20 shortcuts). No new column and no new door: the same `idm_update_own_profile` door and the same `profile_updated` audit (per key).
- **Independence from appearance dimensions**: `ui_prefs` text without `sidebar` keeps what is stored; text with only `sidebar` keeps the dimensions; the design lock (`allow_user_choice = false`) does not block the sidebar (it is not an appearance dimension) — the lock governs the dimensions of the submitted text, not the stored one.
- **Ordering**: the organisation order (`ui.nav_layout`) decides the headings and each screen's position; `order` arranges screens only within their heading (those named first, then the rest in organisation order), and subheadings stay fixed in place. The permissions list always filters first — the overlay never adds a screen.
- **Validation**: `ui_nav_check` in the database (unknown key / value outside the allowed set / more than 20 shortcuts = rejection), and the same in zod in the service. The front end knows the menu keys and ignores unknown ones when rendering.
- **Interface**: a "Sidebar" section in "My profile" with a live preview (the draft is written into the stored /me so the sidebar renders it immediately) and apply/revert like the appearance section. Shortcuts are managed from the menu star itself and saved in the profile; the old browser favourites (`pmis.nav.favs`) move into the profile once.
- Badges: `full` the number (the current default), `dot` always a dot, `none` no badge.

## Testing

- Front-end unit: `lib/sidebarPrefs.test.ts` (filtering, ordering and overlay); component: `sidebar.test.tsx` (hide/order/pin/dot badge/favourites migration).
- Server: `ui-identity.test.ts` (saving, audit and independence from dimensions, the rejections, the lock); and the door was verified locally on a real PostgreSQL before upload.

## Addendum: menu mode (migration 0527)

`ui_prefs.sidebar.mode` is `pinned` (default, not stored) or `autohide`. Order of precedence in the Shell: the click on the pin button in this session, the profile mode, the pin kept in this browser, the menu style of the appearance profile. The pin button now also saves the mode in the profile. Auto-hide opens on hover, focus, Ctrl+B (not while typing in a field) and touch; Escape or a touch elsewhere closes it. Profile > Sidebar has the selector.
