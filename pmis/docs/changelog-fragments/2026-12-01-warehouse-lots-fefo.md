## 2026-12-01 (addition): warehouse lots with an expiry date per lot and issuing earliest-expiry first (migration 3822)
**Addition**
- A new option in Settings > Registers > "Warehouse lots", off by default, with a hover explanation in Arabic and English. Only the System Admin changes it, with a reason and extra verification, and it is recorded in the audit log.
- When enabled, a receipt line (packing list or opening balance) and a delivery-note line can carry lots, each lot with a number, an optional expiry date and a quantity. The lots total does not exceed the line quantity, and the remainder stays without a lot. A delivery note takes only from lots that came in on a posted receipt, and only as much as the lot contains.
- The Stock tab shows the stock table per lot, earliest expiry first, with an "expired" or "within 30 days" flag. The server suggests covering a quantity from lots earliest-expiry first, without reserving anything.
- The expiry radar alerts on lots with stock remaining, with the same stages, holders and de-duplication used for items.
- A new `wh_movement_lots` table with row protection, written only by creation through the approved function. No new permission, and no execute grant except the two settings doors (read and write).
- The item total and the current stock function did not change. The option off means everything works as before.
- The receipt screen in the Stock tab carries lot fields per line while the option is enabled (lot number, optional expiry date, quantity), and shows no lot field while it is off.
