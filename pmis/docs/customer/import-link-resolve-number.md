# Uploads: type the number of a linked record

When an upload sheet has a column that points at another record (an order, a vehicle, an issue), you no longer need the record's internal id. Type the number you know:

- the **PO / WO No.** or **PR No.** of an order,
- the **plate number** of a vehicle,
- the **issue number** of an issue,

and so on for every linked column. The upload resolves the number to the record exactly where the picker on the record form would offer it: same register, same record type and state, your regions, and the same site when the link asks for it.

- **Exactly one record** has the number: the cell is linked to it.
- **No record** has the number: the row's error report says so on that column, and the cell is left empty.
- **More than one record** has the number: the report asks you to use the record id instead.

Typing the id still works exactly as before.
