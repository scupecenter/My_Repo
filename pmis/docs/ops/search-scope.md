# Global search: scope prefix (L-A3)

In the search box (Go to), a prefix limits the search:

- `snags: leak` searches only the Snags group. Any group name works: sites, registers, documents, meetings, people, contractors, tasks, warehouse_items, snags, risks, issues, invoices, linked.
- `in:procurement cable` searches only the records of one register (the `registers` and `linked` groups), by its register key.

A scoped search shows up to 10 hits per group (5 without a scope) and a line "Searching only in ...". Page names are not listed while a scope is set.

API: `GET /search?q=&types=&register=<key>`. `register` is new and optional; a key that is not a valid register key is refused with 400. Rights are unchanged: each group is still checked by module and region, and a register the caller may not read returns nothing.

No migration, no setting. Without a prefix the search is as before.
