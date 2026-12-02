# LNK-S3: the chain of a purchase order

Status: built in this PR. No migration, no table, no key. One read-only route.

## Problem
The 3-way match of an order is built, and the Related records panel shows the records one step away. There was no single view of the whole chain of an order (receipts, invoices, advances, issues, and what those link to).

## What it does
`GET /registers/procurement/{entity_id}/chain` walks the related-records reader (`record_related`) from the order: the records linked to it, then those linked to them, up to 3 steps, each record once, with the link (field and direction) between each pair. At most 150 records (`capped`).

The reader runs as the caller, so the view right and region of every register apply inside the database: a record the caller may not read is not a node and is not counted. An order the caller cannot read answers 404.

The register drawer of an approved Procurement order shows a "Chain of this order" section under the receipts: the linked records indented by steps, each a link to the record, with its state; a note when capped.

## Not done on purpose
No graph drawing and no new link kinds: a link declared in `register_links` (or hand coded in `record_related`) shows in the chain with no new code.
