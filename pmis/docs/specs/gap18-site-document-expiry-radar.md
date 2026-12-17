# Gap 18: site document expiry in the expiry radar

## Recheck of the document types
`document_types.has_expiry` ("expiry tracked") is the per-type switch. The date lives on the slot: `document_slots.valid_to`; the document grid already shows "expired" from it. Company documents (contractor side) have their own alert (migration 744) and are not changed.

## Decision
Add one source to the existing setting `expiry.radar`: `site_documents` (field `valid_to`). It is a disabled entry by default. No table.

## Behaviour
When enabled, the radar notices approved slots of types that track expiry, on active sites, once per slot, date and lead step (lead days, repeat days and overdue days work as for every source). Notice only; nothing is changed.
Recipient: the person who uploaded the current file when still active and in scope of the slot region and the sites module; otherwise the System Admins. No right is created.

## Settings
Settings > Expiry radar lists "Site documents" as a candidate with its hints, reason and audit (existing screen and door).

## Existing data
Nothing is sent until an admin enables the entry. Slots without `valid_to` or of types without expiry are ignored.
