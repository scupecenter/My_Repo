# Global search: scope prefix (L-A3)

In the search box (Go to), a prefix limits the search:

- `snags: leak` searches only the Snags group. Any group name works: sites, registers, documents, meetings, people, contractors, tasks, warehouse_items, snags, risks, issues, invoices, linked.
- `in:procurement cable` searches only the records of one register (the `registers` and `linked` groups), by its register key.

A scoped search shows up to 10 hits per group (5 without a scope) and a line "Searching only in ...". Page names are not listed while a scope is set.

API: `GET /search?q=&types=&register=<key>`. `register` is new and optional; a key that is not a valid register key is refused with 400. Rights are unchanged: each group is still checked by module and region, and a register the caller may not read returns nothing.

No migration, no setting. Without a prefix the search is as before.

## Open directly, comments (L-A3 extension)
- A text that is exactly one Site ID, or exactly one invoice, PO/WO, PR or document number of a register record you may read, shows an "Open directly" line first in the box, and Enter opens it. If the text matches more than one record, or none exactly, nothing is picked for you. API: `GET /search` returns `direct: {title, href} | null` (null for a scoped search).
- Invoice hits now show the invoice number as the title when the record has no title or name.
- New group `comments` (`comments: text` as a scope): the words of task comments and register comments. A task comment needs the Site Register right in the task's region; a register comment needs the register's right and region. The hit opens the task or record.
- There is no wiki module in the application, so there is no wiki group; one more group in `SEARCH_TYPES` adds it when a wiki exists.
