# Spec: company score views (K6), stacked on K5 (#651)

Status: built in this PR (views) and in the stacked PR for the PDF. Product: Telecom Site Delivery Workspace. Non-AI, additive, web only (no migration, no endpoint, no contract change). Reads the K5 API as it is.

## What it does
1. **Ranking cards.** Reports > Contractors > Company score gets a Table / Cards switch (kept on this device). A card shows the rank, the company, its type, the total with the "Manual" badge, and the eight factors as small bars (below 75 flagged). The details of a company open under its card, as under its table row.
2. **Per type tab.** Chips above the ranking: All types, then one per company type present (CW contractor, TE vendor, supplier, ...), each with the number of companies and their average. Choosing one ranks only that type (the rank number is within the tab). The type comes from the contractor performance report by company id, so the score API is untouched.
3. **Dashboard scorecard.** The contractor and supplier scorecard card on the dashboard gets a "Company score" block: the average, the three highest and the three lowest totals, and a link to the ranking. Same numbers as the ranking; left out without the contractors view or when no company has a total. No new card code, so no catalogue change.

4. **Company score PDF (A4).** A Print / PDF button under the ranking opens the browser print dialog; the paper shows only a landscape report on the shared A4 layout (`PrintSheet`, #618): header with the product name, "Company score report", the filter line (type tab, score date) and who printed it; one table per company type (count and average in the heading) with rank, company, total, the eight factor values, late tasks / late days and the manual adjustment with its reason; page numbers in the footer. It prints the companies of the chosen tab. The button follows the admin export lock like every other file. No new data or endpoint (`components/CompanyScoreReport.tsx`).

## Reuse
K5 hooks (`useCompanyScoreRanking`), `CompanyScoreBody`, the performance report hook, the type labels of the dashboard delay card (`dash.delay.type.*`). Pure helpers in `lib/companyScoreGroups.ts`.

## Not in this PR
Dashboard card placement is unchanged. A per company one-page PDF on the Companies page (#615) is a later step on the same layout.

## Tests
`pages/companyScoreViews.test.tsx` (grouping and ranking helpers, cards and type tab, dashboard block, print report). EN and AR strings with hover hints.
