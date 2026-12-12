# Deep links to a single setting (C2-1)

C2-1, items "Deep links to a single setting (scroll + highlight + copy link)" (needs
expansion) and "Deep links to a single PMO setting (scroll + highlight + copy link)"
(direct). Proposal: `combined-proposal-v2.md`, C2-1.

## The link scheme

```
/admin/settings/<group>/<section>#setting:<key>
```

The key is the stable identity of the setting, from the central registry (S2-5,
m-5). It survives a rename of the setting or a move between sections, because the
link names the key, never the label. The group and section in the path are where the
setting lives today; the hook opens the row by key inside that section. PMO settings
use the same scheme with keys in the `pmo.*` namespace (for example
`/admin/settings/pmo/evm#setting:pmo.evm.thresholds`); the PMO group itself lands
with S2-4 (P2-1), the scheme and the registry entries are here.

## Behaviour

- **Copy link.** Every setting row renders a copy-link button
  (`CopySettingLinkButton` in `SettingDeepLink.tsx`) with its own group, section and
  key. The section header in `Settings.tsx` (`TabFrame`) carries the same button for
  the section link. System Values rows (`data/values`) are the first rows wired end
  to end: each row carries `data-setting-key` and its own copy button.
- **Open.** `useSettingDeepLink` (mounted in the Settings layout) reads
  `#setting:<key>`, scrolls to the row with that key and highlights it once, then
  clears the highlight. When the row is not on the page yet — rows arrive with S2-2
  (the shared setting row) — the section container (`[data-settings-section]`) is
  the target instead, so the link still lands on the right section.
- **One pulse, reduced motion.** The highlight appears once and clears after 2.5 s
  (4 s with reduced motion). With reduced motion there is no smooth scroll and no
  animation, only a static outline that clears. RTL needs nothing special: the
  outline and the scroll are direction-neutral.
- **No access, no leak.** A deep link to a setting of a section the caller's role
  may not open shows the no-access notice (`SettingNoAccess`) and never the setting
  or its value — not even the key. The API still blocks the data either way.
- **Mobile.** Opening a deep link fires the `settings:deep-link-open` event, which
  the settings sidebar (S2-4) listens for to collapse itself. Until the sidebar
  lands the event has no listener and the link still opens the setting.
- **Consumers.** Search results (C2-2) and the weekly PMO summary (C2-6) open
  settings through these links; support pages and guides link to one setting
  directly instead of to its section.

## Files

- `pmis/apps/web/src/pages/settings/settingsDeepLink.ts` — the scheme: build,
  parse, key validation, `pmo.*` detection, row selector, test ids.
- `pmis/apps/web/src/pages/settings/SettingDeepLink.tsx` — the copy button, the
  no-access notice, the open hook.
- `pmis/apps/web/src/pages/settings/Settings.tsx` — the hook in the layout, the
  section anchor and copy button in `TabFrame`, the no-access gate for hidden
  sections.
- `pmis/apps/web/src/pages/settings/SystemValues.tsx` — `data-setting-key` and a
  copy button on every system-value row.
- `pmis/apps/web/src/i18n/en.json`, `ar.json` — the `settingsDeepLink` strings.

## Tests

- `settingsDeepLink.test.ts` — the scheme, parsing, PMO namespace, round-trip.
- `SettingDeepLink.test.tsx` — the copy button writes the absolute link; a deep
  link highlights its section; a deep link to a hidden section shows no access and
  no key.

## What this PR does not do

- No new table, no migration, no API change: the stable identifier is the key.
- No PMO group pages: those land with S2-4. PMO links follow the scheme now and
  resolve fully when the group lands.
- Per-row buttons on the other 170 settings pages arrive with S2-2's shared row,
  which renders `CopySettingLinkButton` with the row's key; the hook already
  targets rows by `data-setting-key`, so no change is needed here when they land.
