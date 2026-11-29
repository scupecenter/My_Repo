# Duplicate on Warehouse items and Daily Plan rows

Warehouse: a Duplicate button on each item row opens the new-item form filled from that item (names, unit, category, serial tracking, code source and custom values). The code stays blank, so the server still issues or checks it. It uses the same `registerDuplicate` preset idea as the registers.

Daily Plan: a Copy to next working day button on each row adds the site to the next working day's plan and carries the manual values, reason and remark. A row that needs a reason still shows the server's message if the reason is missing.

No setting: both are plain row buttons, shown only where the person can already create or edit. Nothing about who may do it changed; the server checks as before.

Not applicable, with reason: bulk undo (#1027) on Sites bulk edit and Warehouse. It is not on main and its server side (batches, migration 1160) covers register changes only. It follows as its own PR after #1027 merges.
