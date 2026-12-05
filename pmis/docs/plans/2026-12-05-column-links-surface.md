# Column and party links on the link surface (G-B17) — records review 2026-12-05

Migration 4204, mirror `db/sql/4204_column_links_surface.sql`. Stacked on 4147 (it extends `record_related_table_links`).

- `contract_boq.warehouse_item_id` is a declared `register_links` row (target warehouse, labels RN/DN, enforce off): the picker, the orphan report and the Related panel all see it.
- The Related panel shows the company a record names — the record column `external_party_id` or a `supplier_party_id` data field — as a `company` group with a link to the company page (`/companies/{id}`). Read in the definer door; shown only with the Contractors or Procurement view, as the company page itself. The door gains the record's party column as a third parameter (its 2-arg form came from 4147 in the same batch and is replaced).

No table, no permission, role or grant change; door grants re-asserted.
