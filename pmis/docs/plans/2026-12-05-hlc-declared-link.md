# G-B14: optical fiber declared link versus auto-derivation (migration 4226)

Gap (registers best practice review, G-B14): the field `hlc.procurement_record_id` is a pickable link, but `reg_hlc_link_pr()` rewrites it on every entry write, so the pick never sticks.

Built, behind the setting `registers.hlc_declared_link` {enabled, version}, seeded OFF, saved only through `admin_save_hlc_declared_link` (reason, If-Match, audit; guarded key):
- ON: a write that CHANGES `procurement_record_id` (compared with the previous version) to an approved HLC request of the same site keeps the pick. PR number and approval date follow that request, and the record's request list (`hlc_pr_links`) becomes that request, so the next write derives the same value. A value the system derived is never taken for a pick. A pick that is not an approved HLC request of the site is ignored and the derivation runs as before.
- OFF: nothing changes.
- No new table and no new row trigger. `reg_hlc_link_pr()` and `hlc_pr_links_copy()` are patched in place (anchors checked, idempotent). The copy trigger gets a wider WHEN (a fresh HLC insert that carries a pick); the GECOL branch of 4224 is kept when present.
- Several requests stay possible through `PUT /registers/hlc/records/:id/purchase-requests`. Picking a single request replaces the list by that one.
- Settings, Registers, "Optical fiber request pick" (EN/AR): one switch with a reason. Contract 0.15.5003, `GET`/`PUT /settings/hlc-declared-link`.
