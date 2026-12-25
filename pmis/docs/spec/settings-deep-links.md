# Deep links to a single setting (C2-1)

Status: built in this PR, rebuilt on current main from the conflicting
#3924 (its branch was not copied). Product: Sham ALM. Non-AI, additive,
web only (no migration, no new endpoint, no setting or permission removed).

## The link scheme

```
/admin/settings/<group>/<section>#setting:<key>
```

The key is the stable identity of the setting, never its label, so the
link survives a rename of the setting or a move between sections. The
group and section in the path are where the setting lives today; the hook
opens the row by key inside that section. A whole section is addressable
with the key `<group>.<section>` (for example `alerts.policy`) and a
section-less tab with its tab key (for example `access`); search results
and the hubs link to those. PMO settings use the same scheme with keys in
the `pmo.*` namespace (for example
`/admin/settings/pmo/reports#setting:pmo.reports.thresholds`).

## Behaviour

- **Copy link.** Every setting row renders a copy-link button
  (`CopySettingLinkButton` in `SettingDeepLink.tsx`) with its own group,
  section and key. The section frame in `Settings.tsx` (`TabFrame`)
  carries the same button for the section link, as do the section-less
  Access and Identity pages. System Values rows (`data/values`) are wired
  end to end: each row carries `data-setting-key` and its own copy button.
- **Open.** `useSettingDeepLink` (mounted in the Settings layout) reads
  `#setting:<key>`, scrolls to the row with that key and highlights it
  once, then clears the highlight. A row may render only after its data
  loads, so the hook retries briefly for the row itself before falling
  back to the section container (`[data-settings-section]`), so the link
  still lands on the right section.
- **One pulse, reduced motion.** The highlight appears once and clears
  after 2.5 s (4 s with reduced motion). With reduced motion there is no
  smooth scroll and no animation, only a static outline that clears. RTL
  needs nothing special: the outline and the scroll are direction-neutral.
- **No access, no leak.** A deep link to a setting of a section (or the
  Security tab) the caller's role may not open shows the no-access notice
  (`SettingNoAccess`) and never the setting or its value, not even the
  key. The API still blocks the data either way. Without a deep-link hash
  the existing blocked notices are unchanged.
- **Search and hubs.** Search results (`SettingsSearch`), the home goals
  and starred sections (`SettingsHome`), the group cards
  (`SettingsGroupPage`), the PMO areas (`SettingsPmoPage`) and the
  all-settings index (`SettingsIndex`) link through these deep links.
  Every existing path is kept exactly; only the `#setting:<key>` hash is
  added, so old links keep working.
- **Mobile.** Opening a deep link fires the `settings:deep-link-open`
  event, which a collapsing sidebar can listen for.

## Files

- `pmis/apps/web/src/pages/settings/settingsDeepLink.ts` — the scheme:
  build, parse, key validation, `pmo.*` detection, section keys, hub-path
  hashing, row selector, test ids.
- `pmis/apps/web/src/pages/settings/SettingDeepLink.tsx` — the copy
  button, the no-access notice, the open hook.
- `pmis/apps/web/src/pages/settings/Settings.tsx` — the hook in the
  layout, the section anchor and copy button in `TabFrame`, the no-access
  gate for hidden sections and the Security tab, index deep links.
- `pmis/apps/web/src/pages/settings/SettingsSearch.tsx`,
  `SettingsHome.tsx`, `SettingsGroupPage.tsx`, `SettingsPmoPage.tsx` —
  search and hub links through the scheme.
- `pmis/apps/web/src/pages/settings/SystemValues.tsx` —
  `data-setting-key` and a copy button on every system-value row.
- `pmis/apps/web/src/i18n/en.json`, `ar.json` — the `settingsDeepLink`
  strings.

## Tests

- `settingsDeepLink.test.ts` — the scheme, parsing, PMO namespace,
  section keys, hub-path hashing, round-trip.
- `SettingDeepLink.test.tsx` — the copy buttons write the absolute link;
  a search result links to the section deep link; a deep link highlights
  its section; a deep link to a hidden section shows no access and no key.

## What this PR does not do

- No new table, no migration, no API change: the stable identifier is the
  key.
- No setting, section, tab or permission is removed or renamed; the
  sidebar navigation and every legacy redirect keep their exact paths.
- Per-row copy buttons on the other settings pages arrive with the shared
  setting row, which renders `CopySettingLinkButton` with the row's key;
  the hook already targets rows by `data-setting-key`, so no change is
  needed here when they land.
