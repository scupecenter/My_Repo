# SPI and CPI wording and band edges in Settings > Dashboard (part 2)

Part 1 (`dashboard-index-reading.md`) shows every SPI and CPI value with a label and a one-line explanation. This part makes the wording and the two band edges editable.

- Setting `dashboard.index_texts` (migration 3818, mirror `db/sql/3818_dash_index_texts.sql`): `lower` (default 0.95), `upper` (default 1.05), `texts_en`, `texts_ar` (keys `spi.ahead|on|behind|explain`, `cpi.ahead|on|behind|explain`, up to 200 characters). An empty text means the built-in wording.
- `GET /settings/dashboard/index-texts` needs `dashboard.view`. `PUT` needs `admin.settings` edit for all regions, a reason and If-Match; one audit row (`dash_index_texts_update`) with before and after. Contract 0.15.3818.
- Settings > Dashboard card "SPI and CPI wording": two edges, eight texts per language, placeholders show the built-in wording.
- `IndexReading` reads the setting itself, so every place that shows SPI or CPI (Project Status chip, S-curve, the CPI card that follows) uses the same edges and wording.
- Covered: edges, labels, explanations, EN and AR. Excluded: the RAG colours (still from Settings > Dashboard thresholds), stored history. No permission logic changed.
- Rollout: applies to all SPI/CPI readings (Project Status, S-curve). The CPI card and finance hub lines pick it up when they use `IndexReading`.

## Merge order note (2026-12-03)

The copy of migration 3818_dash_index_texts on this branch is older than the one on #1049 (feat/dash-index-wording, updated 2026-12-02). Rebase or merge this branch after #1049 merges, and keep #1049's version of 3818 (the db/sql mirror and the prisma migration dir together).
