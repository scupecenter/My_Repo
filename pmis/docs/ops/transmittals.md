# Document Transmittals register (migration 2350)

A formal register of documents sent to or received from a party (contractor, operator, consultant, supplier, authority): number, direction, status, a tracked reply and links to the records the documents belong to.

- Key and module: `transmittals`. Two approval levels (the register's own entry and review/approve levels, with the usual audit), several records per site. Template: `TPL-TRANSMITTALS`.
- **Off by default.** The register is seeded with `enabled = false`. Settings > Registers has the enable switch (hidden when off, nothing deleted, back on restores everything). Turn it on, then give the module `transmittals` out in Roles & Responsibilities and name the holders in the Matrix row (empty in the seed). No grant is seeded.
- Status list `TransmittalStatus`: Sent, Received, Approved, Rejected. Other lists: `TransmittalDirection` (Outgoing, Incoming), `TransmittalParty` (Contractor, Operator, Consultant, Supplier, Authority, plus "other"). All editable in Settings > Dropdown lists.
- Tracked reply: `reply_required`, `reply_due_date`, `reply_date`, `reply_ref`, `reply_summary`. The expiry radar has an entry for `reply_due_date` (lead days 3 and 1), added **off**; an admin turns it on in Settings > Alerts > Expiry radar. It warns on the due date whether or not a reply date is entered.
- Links (declared, enforcement off, switched on in Settings > Register links after the orphan check): contractor or team, issue, deliverable, as-built, all on the same site except the contractor.
- Number: `transmittal_no` is an auto-number column: `TR-<year>-0001`, restarting each year. The system fills it when the record is created; it cannot be typed. An admin changes the prefix, padding, yearly restart and start in Settings > Register columns.
- File attachments: the file-sources link (FR-4) is not in main yet; it is added to this register when it lands.
- Data reset: one part (`transmittals`) in `data_reset_parts()`.
- No new table, function, grant or policy.
