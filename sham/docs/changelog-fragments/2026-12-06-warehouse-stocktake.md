## 2026-12-06: warehouse physical stocktake (GAP2-12)
**Addition**
- A "Physical stocktake" tab on the warehouse screen: the counter enters the actual quantity beside the book quantity for each item, and the difference shows immediately. On posting, one adjustment document (ADJ) is created with signed lines (increase positive, decrease negative) with the reason, and it follows the existing approval chain for warehouse documents, so quantities are posted only after approval.
- Stocktake in one scope at a time: the central warehouse or one site, like the adjustment document itself.
**Security**
- No migration, table, role or new permission key: the existing movements door itself, and the server checks rights and available stock on posting.
