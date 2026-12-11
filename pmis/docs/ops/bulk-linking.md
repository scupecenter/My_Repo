# Bulk linking (L-A5)

In a register, select records and press "Link to a record" in the bulk bar. Choose one link field (the fields declared in Settings > Register links) and the target record, then apply. Choosing "no record" clears the link on all of them.

- The button shows only in registers that have a declared link, and the list holds only link fields the user may edit.
- Each record is saved through the same edit path as "Set a field": If-Match, locks, field rules and the link's own checks (same site, enforce). A record that cannot take the link is refused and listed by its Site ID; the others are saved.
- If the selected records are on different sites and the link is limited to one site, the dialog says so; records of other sites than the target are refused by the server.
- Nothing is stored apart from the link field value. No migration, no setting of its own: the Register links catalogue decides which fields are links.
