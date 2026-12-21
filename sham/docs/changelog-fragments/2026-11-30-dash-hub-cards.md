## 2026-11-30 (DB-D1): Hub cards on the dashboard

**Added**
- A new `hub_cards` card in the dashboard card catalogue: a card for each hub (open work, inventory, non-conformance, test pass rate, safety, contractors, finance) from the figures that already exist.
- It appears only after a system admin adds it to a tab from Settings, Screens, Dashboard. Each card appears only for whoever holds that part's permission, and each card is a link opening its hub with a tooltip.
- No new tables or routes (migration 1235 adds the card to the catalogue only).
