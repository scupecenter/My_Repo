# DAY1-4: pending changes of a site (endpoint, badge, rejection note)

**Why.** A site change that needs approval waits as a Change Control draft. The site page already listed the drafts, but from the generic register list. This adds a dedicated read-only door, a badge with the count and the L2 return note.

**What.** `GET /sites/{id}/pending-changes` returns `{count, items[]}`: one item per field with an open draft (entry, in_review, in_approval), with old and new value, `returned` and `return_note`. It reads the `change_control` register through the register list, so region and register rules are the same. No write, no migration, no new permission. Cap: it scans at most the 100 most recent Change Control records of the site (the register list page size); older open drafts beyond that are not listed.

**UI.** Site page: a "Pending: N" badge in the header (hover hint) and the list with state chips and the L2 note. Nothing shows when no draft is open.

**Excluded.** A count on the sites list rows (needs a list-wide aggregate; separate item). Map preview of the new coordinates.
