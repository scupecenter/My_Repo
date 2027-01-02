# C2-9 — Sidebar improvements: collapse, read tracking, mobile collapse, last section (combined proposal v2)

Item: ر-9. Depends on C2-2 (search match counters). No new migration: the state lives in `users.ui_prefs`.

## What it builds

- **Collapse groups**: each group card on the Settings home folds to its header (toggle button, `aria-expanded`);
  the folded state is saved per user and follows them across devices.
- **Reading-position tracking**: the section just opened is marked read and remembered as the last section. Read
  sections carry a small mark in the section nav and on the group cards; the save is best effort (a failed save
  never blocks the page) and an unchanged value is never sent again.
- **Mobile collapse**: on small screens the settings nav collapses to a nav drawer (a button opens it; it closes
  on navigation). The drawer starts collapsed by default (`mobile_collapsed`, true unless the user changes it).
- **Last section as optional home**: a "Start at last section" switch in the Settings header. When on, opening
  Settings goes to the last visited section; when off (default), it goes to the first tab. A hidden last section
  falls back to the default home — the sidebar only ever shows the groups the role may see.

## API

- `GET /settings/ui-prefs` — the current `settings_sidebar` prefs, with the profile version for If-Match.
- `PUT /settings/ui-prefs` — replaces the `settings_sidebar` prefs (If-Match on the profile version, 428 when
  missing, 412 when stale). Body: `{ settings_sidebar: { collapsed?, read?, last_section?, home?, mobile_collapsed? } }`.
  - `collapsed`: tab group ids (a tab, e.g. `alerts`, or a `tab/section`), at most 50.
  - `read`: section ids (`tab/section`), at most 500, most recent first.
  - `last_section`: a section id or null. `home`: `default` | `last_section` (default `default`).
  - `mobile_collapsed`: boolean (default true).
- Writes go through the same database door as the profile (`idm_update_own_profile`), so they are audited once
  with before and after (`profile_updated`); the merged `ui_prefs` object is written, so the personal sidebar and
  the appearance dimensions are never wiped by this call. Like the personal sidebar, the settings sidebar is not
  an appearance dimension, so a change stays allowed when the admin locks appearance
  (`profile.service.ts` exempts `settings_sidebar` alongside `sidebar`).
- The key is also accepted by `PATCH /me/profile` (`profileUiPrefsSchema` extends it), so the profile and the
  settings endpoint cannot drift apart.

## Web

- `apps/web/src/api/settingsSidebar.ts` — `useSettingsSidebar`, `useSaveSettingsSidebar`, and the pure helpers
  `sanitizeSettingsSidebar`, `toggleCollapsed`, `markSectionRead`, `resolveSettingsHome`.
- `apps/web/src/pages/settings/SettingsSidebar.tsx` — `CollapsibleGroupCard` (with the match-count badge slot),
  `ReadMark`, `MobileNavDrawer`.
- `Settings.tsx` — `Layout` renders the drawer button on mobile and the "Start at last section" switch;
  `TabFrame` marks the open section read and remembers it; `SettingsIndex` folds per group and shows the read
  marks; the index route redirects through `SettingsHomeRedirect`.

## Search match counters (C2-2 slot)

`SettingsIndex` accepts an optional `matchCounts?: Record<tab, number>` prop. A folded group shows its match
count as a badge, so folding never hides search results. C2-2 wires the real counts into that prop; until then
the slot stays empty and no badge is shown. This PR codes the slot as specified and does not depend on C2-2's code.

## Tests

- `pmis/apps/api/test/settings-sidebar.test.ts` — sanitize (valid groups/sections kept, bad ids and unknown keys
  dropped) and the PUT body schema (strict, rejects a bad home value).
- `pmis/apps/web/src/api/settingsSidebar.test.ts` — fold/unfold, read marking (most recent first, de-duplicated),
  sanitize, and the home resolution (only when chosen and visible; hidden last section falls back).
