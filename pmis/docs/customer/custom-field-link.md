# Custom field: link to a site, task or record

When a System Admin adds a custom field, the type can now be Link. The field names what it points at: a site, a task, or a record of one register. On the site page the value shows as the name of the target, and a click opens it. If you may not open the target, or it has been removed, the page shows its id instead. A link field only stores the pointer: nothing is changed on the target.

In a register record the field has a box: type a Site ID, a Site ID and task code like SITE-001:TASK-CODE, or a record number (when the admin set the number field), and press Enter. In an import file the cell takes the same text. If nothing, or more than one item, matches, nothing is saved and you are told.
