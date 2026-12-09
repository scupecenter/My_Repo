# SPI and CPI always come with a label and an explanation (part 1: SPI, labels)

Ahmed (2026-11-29): an index is never a bare number. Next to the value: a short plain label and a one-line explanation.

- SPI = progress / planned at the date (the existing "progress vs plan index" of Project Status, not an EVM SPI). Label: above 1.05 "Ahead of plan", 0.95 to 1.05 "On plan", below 0.95 "Behind plan". Where: the Project Status counter and the S-curve card.
- CPI uses the same component (labels "Under budget", "On budget", "Over budget") and arrives with the CPI card (stacked on #668/#671).
- No value: "not available" and the reason (no plan, no budget line), never a bare dash.
- Wording: the EN/AR texts in i18n, with an override hook (`lib/indexReading.ts`, keys `spi.ahead`, `spi.explain`, ...). The Settings page that stores the typed wording is the next PR (needs a guarded setting).
- The band edges 0.95 and 1.05 are constants for now (made settings with the wording). Colours still follow the RAG thresholds of Settings > Dashboard.
- Web only, no API, no migration, no permission change.

## Label (owner answer Q177, restored)
The Status card shows the label "Progress vs plan index" (Arabic: مؤشر الإنجاز مقابل الخطة), not "SPI". "SPI" stays as the short form inside the tooltip and the explanation, and the whole reading keeps the tooltip "not an EVM SPI". CPI keeps its name.
