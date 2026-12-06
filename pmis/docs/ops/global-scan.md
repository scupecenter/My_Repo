# Global Scan (item 3)

- Off by default. A System Admin turns it on in Settings > Screens > Scan. Every save needs a reason and a step-up, checks the version (If-Match) and is written to the audit log.
- While it is on, the top bar shows a Scan button next to the search. The camera read is resolved on the device through the shared scanTarget helper: a link of this application opens its page (a link of another site is never followed); an exact code match opens the record, so ANT-9 never offers ANT-900; several matches offer a chooser; no match says the code is not in the copy on this device and suggests syncing or typing it.
- The command palette takes a scanned code as its search word. The Warehouse Items and Stock tabs already took a scan into their search; nothing changes there. The Movements and Dispatch tabs have no free-text search today, so there is no box to accept a scan.
- No new table: the switch is an ordinary guarded setting; the resolver is the shared scanTarget helper and runs on the device copy.
- Rollback: switch the setting off. Printed labels keep working as ordinary links.
