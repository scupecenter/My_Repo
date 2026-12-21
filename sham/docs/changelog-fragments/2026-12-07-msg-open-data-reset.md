## 2026-12-07: Classifying the open-messaging tables in the data-reset plan
**Fix**
- Migration 8058 classifies the four tables from migration 8056 (message attachments, links, copies, and read marks) as "keep", like the parent messaging tables (0011), so the coverage guard in `data_reset_core` does not refuse any reset because of "tables with no decision". No behaviour change: messages and everything following them stay at reset as they were, and the matching rows were added to the contract page `docs/ops/data-reset.md`.
