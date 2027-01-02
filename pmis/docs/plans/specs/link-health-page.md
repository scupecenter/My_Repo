# Spec: link health page (R3-27 / LH-12)

Stacked on the link health work (L3). Web only.

## Goal
One place where an admin sees which register links are broken or unused, and goes to the record to fix it.

## Design
- Settings > Registers > Link health (`link-health`, admin only), reusing the Settings section structure.
- Data: `useRegisterLinkHealth` (`GET /registers/links/health`) and `useRegisterLinkCatalogue` for the enforce flag. No API change.
- Summary, search, filter, worst-first sort, CSV export of the visible list, add-link entries for records without a value.

## Not in scope
No data change, no new rule, no visibility change. Gates of required links (LH-13) stay as they are.

## Tests
`LinkHealthPanel.test.tsx` covers totals, order, filter, search, the empty-record entry; the i18n key tests cover EN/AR.
