## 2026-12-04: civil PAC form quantities from As-Built
**Addition**
- The PAC form quantities table for civil works now takes the site's approved As-Built quantity for each item linked to an As-Built line, and writes As-Built in the note. An item with no As-Built quantity stays net delivery notes minus return notes as before. The forms.pac_qty_source setting with value net restores the old behaviour in full. No new table and no new permission.
