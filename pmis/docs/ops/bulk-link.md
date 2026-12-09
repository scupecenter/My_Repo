# Bulk link, and link columns in the data upload (R3-31, LH-16)

Both use the declared links of a register (Settings > Register links): a link that is switched off there is off here too.

## Bulk link and unlink
On a register list, select rows and press "Link to...". Pick the link, then either pick the record to link to (the same picker as the record form) or "Clear the link". The dialog first says how many of the selected records can be changed (edit right, not locked). Applying saves each record through the same edit as the form (version check, field rules, locks and the link's own rule), and the result line lists any record that was refused.

## Link column in the data upload
In an upload, a link column may hold what the link picker shows (for example the PO or PR number), not only the record id. The preview already shows each row's cell errors before anything is written:
- one record has that value: the cell becomes that record's id;
- no record has it, or the value is not one the caller can see or the link accepts: error `link_not_found` on that cell;
- several records have it: error `link_ambiguous`, use the record id.
Case and spaces are ignored. A cell with an id works as before, and the link's entry rules (same site, enforce) still decide at import time.

Where: the bulk link is on every register list that has a declared link. The upload resolution applies to every register with a declared link.
Not covered, on purpose: the Site Master grid and task grid (their cells are not register links); the guard that a link target exists is unchanged.
