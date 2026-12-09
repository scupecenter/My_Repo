# Spec: company score views (K6), stacked on K5 (#651)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

## What it does
1. **Ranking cards.** Reports > Contractors > Company score gets a Table / Cards switch (kept on this device). A card shows the rank, the company, its type, the total with the "Manual" badge, and the eight factors as small bars (below 75 flagged). The details of a company open under its card, as under its table row.
2. **Per type tab.** Chips above the ranking: All types, then one per company type present (CW contractor, TE vendor, supplier, ...), each with the number of companies and their average. Choosing one ranks only that type (the rank number is within the tab). The type comes from the contractor performance report by company id, so the score API is untouched.
3. **Dashboard scorecard.** The contractor and supplier scorecard card on the dashboard gets a "Company score" block: the average, the three highest and the three lowest totals, and a link to the ranking. Same numbers as the ranking; left out without the contractors view or when no company has a total. No new card code, so no catalogue change.

## Reuse
K5 hooks (`useCompanyScoreRanking`), `CompanyScoreBody`, the performance report hook, the type labels of the dashboard delay card (`dash.delay.type.*`). Pure helpers in `lib/companyScoreGroups.ts`.

## Not in this PR
The Companies PDF waits for the shared A4 layout (#618, #615). Dashboard card placement is unchanged.

## Tests
`pages/companyScoreViews.test.tsx` (grouping and ranking helpers, cards and type tab, dashboard block). EN and AR strings with hover hints.

## Done (verified 2026-12-09)

- Ranking cards with Table/Cards switch: web pages/CompanyScoreRanking.tsx, components/CompanyScoreCard.tsx
- Per-type tab with counts and averages: web pages/CompanyScoreRanking.tsx
- Dashboard scorecard block (average, top 3, bottom 3, link): web pages/Dashboard.tsx
- Test pages/companyScoreViews.test.tsx: file exists
