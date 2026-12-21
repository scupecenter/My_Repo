# One-page printable site sheet EN/AR (data-entry item 13)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Label: 0.15.733. Web only: no migration, no contract change. Additive.

## What

A "Print sheet" action on the site page that prints a one-page site sheet: the site's identity, location, status and stage, key dates, the people responsible and the counts of what is still open. Fully translated English and Arabic, right-to-left included, sized to fit one printed page.

## Why

The suggestion list (item 13): "one-page printable site sheet EN/AR". Field visits and coordination meetings still run on paper; today anyone who wants a site on paper copies it by hand.

## Mechanisms reused (nothing isolated)

- The site page's own data hooks and loaders: the sheet reads the same site summary, progress, dates and people the page already shows. No new endpoint, no duplicated query.
- The existing i18n tables for every label, English and Arabic; the sheet follows the document direction so Arabic prints right-to-left with no extra code.
- The browser's print pipeline (`window.print()`) with a print-only stylesheet (`@media print`) that hides the app chrome, the sidebar and the action buttons and lays the sheet out for A4. Nothing is rendered twice on screen.

## The sheet

Sections, top to bottom, compact enough for one page:

1. Identity: site name, code, region, coordinates, classification.
2. Status: current level/stage with its colour, overall progress and the stage summary bar the site page already computes.
3. Key dates: planned and actual start, planned and actual on-air, last update.
4. People: project manager, contractor, region owner, from the existing site people data.
5. Open work: counts of open tasks, open snags and pending approvals for the site, linking back to the site page on screen (links are inert on paper).

A footer carries the workspace name ("Sham EPM"), the print date and the site code.

## Tests

Web tests: the sheet renders the loaded site data in English and in Arabic (direction flips to rtl), the Print action calls the print pipeline, the print stylesheet hides the app chrome, and long content degrades to a second page gracefully (no clipped section). Existing site-page tests keep passing.

Docs: this plan-doc section, one README_AR row and one HANDOVER row ship with the feature PR.
