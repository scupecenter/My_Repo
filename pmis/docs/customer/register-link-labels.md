# Register links: choose what the picker shows

Settings > Register links (administrators).

Each link between two registers now shows its **label fields**: the values the picker and the Linked records panel show for a linked record (for example "PO / WO No., PR No."). If a register has no "code" or "name" field, its links used to show blank labels; an administrator can now pick the right fields.

For each link, the **Labels** button opens a dialog where you can change:

- **Record type:** limit the link to one record type of the target register (for example only bookings of the Car Dispatcher), or leave "Any record type".
- **Label fields:** one to six fields of the target register, separated by commas. `a|b` uses the first field that is not empty, `field>key` reads a key of the record that field points to, `@party` is the company of the record.

The same two choices are offered when you add a link. Every change needs a reason and is recorded in the audit log. A link itself is still switched off, never removed, and its registers and field never change.
