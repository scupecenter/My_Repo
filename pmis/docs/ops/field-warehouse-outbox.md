# Field mode: warehouse notes without a connection (ENG-6)

- Off by default. A System Admin turns on "Warehouse notes in Field mode" in Settings > Screens > Field mode (it needs Field mode itself to be on). Every save needs a reason and is audited, as for the rest of that page.
- While it is on, Field mode has a Stock tab: choose the type (TE or CW delivery note, TE or CW return note), the site, then type or scan the item codes and the quantities. The note waits in the same queue as snag photos and fixes, on the device, and is sent when the connection returns.
- Sending uses the ordinary `POST /warehouse/movements` with the action id as Idempotency-Key, so the server checks the rights again and a lost answer does not make a second document. The document then waits for the normal approval; nothing is approved offline.
- Items and sites come from the copy kept on the device (open the Field page once with a connection). Sites are the ones in the person's task list.
- If the server refuses a note (rights changed, item gone, rule broken) it shows "Needs attention" with the server's words and is never retried by itself.
- Limit: the server remembers an Idempotency-Key for 24 hours in memory; after a restart a replayed note can create a second document, and the Warehouse can cancel the extra one.
- Rollback: switch the setting off. Notes already waiting stay in the queue and can still be sent from the Queue tab.
