# Visual review: Site Master wide view (AUD-WIDE-VIEW-VISUAL-REVIEW, 2026-12-04)

Scope: the Site Master wide table (`/sites?layout=wide`, Master menu), desktop 1440, in EN and AR, light and dark; the left edge and the far columns (the table's own horizontal scroll). Run on the demo (mock) stack with `e2e/wide-view-visual.spec.ts`, which repeats the hard checks per look: the table renders and stays LTR, the page mirrors to RTL in Arabic, the dark look paints dark, and the page never scrolls sideways.

## Screenshots
| look | left edge | far columns |
| --- | --- | --- |
| EN light | wide-view-en-light.png | wide-view-en-light-scrolled.png |
| EN dark | wide-view-en-dark.png | wide-view-en-dark-scrolled.png |
| AR light | wide-view-ar-light.png | wide-view-ar-light-scrolled.png |
| AR dark | wide-view-ar-dark.png | wide-view-ar-dark-scrolled.png |

## Findings
1. **Fixed in this PR: Arabic dates scrambled in the wide table.** `fmtDate` formats an Arabic date with RTL marks (U+200F) around the slashes, correct on RTL pages; the wide table is `dir="ltr"` by design, and there the marks reordered the numbers: "10/03/2026" showed as "102026/03/". The adapter now strips the bidi control characters from the cell text (the table is always LTR). Covered by a new test in `siteWideView.test.tsx`. Other LTR grids that format dates for Arabic may need the same strip; noted, not swept here.
2. **Cosmetic, not fixed:** at the scroll boundary a one-character sliver of the scrolled-off group band ("Identification") shows beside the frozen Site ID column (see `wide-view-en-light-scrolled.png`). The band cell behind the frozen column clips late. No data or interaction impact.
3. **Mock artifact, not a defect:** the third synthetic site's CW Delivery Model shows the raw code "outsourced" (its cell is not task-backed in the demo data, so no list label applies).

## Otherwise verified
- Frozen # and Site ID columns hold at every scroll position; band/group/column header rows align; Master order kept; the far columns (Cluster ID, CW DLP Start Date, Dismantle, Progress, Remark) are reachable and readable.
- Empty cells read "Not entered" / "غير مُدخل"; list cells show their localized labels; dates localize.
- RTL: the page chrome mirrors (sidebar inline-start, topbar order), the table itself stays LTR per its rule; no horizontal page scroll in any look.
- Dark: all four table regions (bands, headers, cells, frozen columns) paint dark with readable contrast.

## Limits
Demo (mock) stack: the real-stack walkthrough needs PostgreSQL 16, which this environment does not have. The wide view's data path is the same API shape in both; the visual layer exercised here is identical. Say so if a real-stack repeat is wanted.
