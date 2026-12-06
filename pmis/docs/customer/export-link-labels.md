# Exports: linked records show their name next to the id

In an export (Master export, a saved view export, a site pack), a column that points at another record used to show only the record's internal id. Now every such column is followed by a **"(label)"** column with the same text the picker shows in the app: the PO / WO No. of an order, the plate number of a vehicle, the code of a risk, and so on.

- The id column is unchanged, so a sheet can still be uploaded back.
- The label column is read-only information for people; on an upload it is simply ignored.
- You only ever see the labels of records you are allowed to see. Where you may not read the linked record, the label cell is empty.
