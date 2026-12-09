# Linked records as sub-rows (R3-36)

In a register table each row can show an "N linked" button (N is the number of records linked to it, both directions). One tap opens the linked records as sub-rows under the row; each sub-row shows the direction, the register, the title (a link that opens that record) and the state.

- Off by default. Switch it on in Settings > Screens > Interface > "On this device" > "Linked records under register rows" (`linked_subrows`).
- It reuses the related-records reader the record drawer already uses (`GET /registers/{key}/{id}/related`): same links, same visibility (a group the person may not read is not sent). No new endpoint, no new storage, no right changes.
- The button shows only on rows that have links. With the switch on, the table reads that endpoint once per visible row (cached); that is why it is off by default.
- Register tables only. The Sites tables, Task grid and the shared small tables carry no register links.
