# Warehouse stock count (WH-1)

- Off by default. A System Admin turns it on in Settings > Registers > Stock count. Every save needs a reason and a step-up, checks the version (If-Match) and is written to the audit log.
- While it is on, the Stock tab of the Warehouse page shows a Stock count button. The sheet takes items by scan or by search, shows the system quantity of each (the same on-hand the Stock tab shows) and takes the counted quantity.
- On submit, the lines that differ post one adjustment document (quantity = counted minus system) with a reason, through the existing movement approval chain. The document number, the approval and the stock update are the ordinary ones. Lines with no difference are dropped.
- No new table: the count is the adjustment document, so the history is the ordinary movement history.
- Rollback: switch the setting off. Counts already posted stay as ordinary adjustments.
