# Spec: Per-user hide of menu items, stored on the server

Status: ALREADY ON MAIN; this PR adds the missing test of the hide/show UI. Nothing about the feature changes.

## Where it already lives
- Contract 0.15.231, migration 0242 (owner approval 2026-11-27, improvement proposal item 4): `UiNav.hidden` in `ui_prefs.sidebar`, written through the existing profile PATCH.
- `lib/sidebarPrefs.ts`: sanitize (`isHideable`, the Dashboard can never be hidden) and `applySidebarOverlay` (the menu drops the hidden screens).
- `pages/Profile.tsx` (My sidebar): per-item hide/show eye toggles (`pf-sb-hide-<key>`), order, badges, mode, with the unsaved guard.
- Covered by `components/sidebar.test.tsx` (0242: the menu hides and reorders by the server list).

## What this PR adds
`apps/web/src/pages/profileSidebarHide.test.tsx`: the Profile > My sidebar path itself — the toggle, the save into `ui_prefs.sidebar.hidden` through the profile PATCH, the menu without the hidden screen, the show-again, and the Dashboard's disabled toggle.

## Source
AUD-MENU-HIDE-PER-USER, approved 2026-12-04 16:05 / push 16:17 (Africa/Tripoli); `docs/plans/2026-11-25-columns-and-direct-edit.md` line 125.
