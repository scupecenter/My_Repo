# Company Related panel: declared links (G-B15) — records review 2026-12-05

`EntityRelatedService.read()` for `kind = company` matched register rows only through `external_team` fields and `supplier_party_id`, so Company → deliverables / tools_equipment / daily_plan / risks / rf_design / acquisition / contract_boq / warranty_dlp was empty (all those links are declared `register_links` rows over text fields). The anchor now also matches:

1. register records whose record column `external_party_id` is the company (procurement and other contractor-linked registers and invoices name their contractor that way), and
2. register records linked through any active declared `register_links` row whose target record belongs to the company (`cr.external_party_id`).

No re-typing of fields, no permission change: the same module/region gating in `buildGroups` applies to every returned row, and hidden rows keep their counts only.
