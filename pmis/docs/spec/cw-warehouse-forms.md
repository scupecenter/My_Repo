# CW warehouse forms (DN, RN, PAC, FAC, snag list)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Short spec. The full design is `docs/plans/spec-cw-warehouse-forms.md`; the migration is `0712_cw_warehouse_forms` (mirror `db/sql/711_cw_warehouse_forms.sql`), contract 0.15.712.

- The five forms are Library form templates. The form context gets the CW sections (movement lines, return fields, snags, net quantities, signatories). No parallel generated-forms stack.
- Guards: DN and RN need a delivery or return movement of the site with a printable line. PAC is refused with 422 `open_snags` while a CW snag of the site is open. FAC needs an issued PAC of the site and waits for the DLP expiry (a System Admin may override; the override is in the audit row).
- Numbering takes `{REGION}` from the site's region. The generated copy never marks the document slot uploaded.
- Seeds: five DRAFT templates and the blank-rows and central-store settings. An admin approves each template in Settings > Documents > Form templates. Skipped on an empty database.
- Additive only. No permission or default change.
