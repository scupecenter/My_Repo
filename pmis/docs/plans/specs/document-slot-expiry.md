# Site document expiry (TRG-PROP-4)

## Covered
- The gap (triggers review C.4): a site document whose type tracks expiry (the `expiry_tracked` flag of the Library, never wired) had no date and no watcher. Now the date comes with the upload (`expiry_date`, YYYY-MM-DD): required when the type tracks one, refused when it does not (`expiry_not_tracked`). The slot keeps the date of its newest upload in `valid_to` (a column of 0001 that was never written; the slot DTO and the contract already returned it). A withdraw that empties the slot clears the date.
- The expiry radar gains the source `document_slots` (field `valid_to`): a live register-owned slot (uploaded, in_review, approved) of a type that tracks expiry, inside a lead step, notices the recipients of `reminder_recipients_checked` of the slot's register and region (the uploader of the newest file is the responsible), once per slot, date and step; the overdue and repeat options apply. The Settings doors (1450) carry the source like the warehouse one: labels (Site documents / مستندات الموقع), the candidates list, the save validation, the seeded entry OFF. The radar screen renders it unchanged.
- The upload dialog shows the date field when the type tracks expiry; the slot shows its date.

## Excluded
- Task-owned slots are not a radar source (no register row to route by). No new table, endpoint, grant or role; no deployment. No backfill of `valid_to` for existing files (no date was ever captured).

## Connections checked
- The 1450 radar engine (sources, recipients rule, Settings doors, seeded entries all OFF); the 1367 warehouse special source the new branch mirrors; the 055 upload and withdraw doors (`doc_attach_file`, `doc_withdraw_file`); the 037 document spec (`expiry_tracked` from `has_expiry`); the 0555 upload dialog (the date field sits next to the signed and stamped marks).

## Docs
- Changelog fragment `2026-12-04-document-slot-expiry.md`; HANDOVER row; contract bullet 0.15.4117 and the `expiry_date` field on both upload paths.

## Registers adjusted
- None directly. The radar reads the slots of any register.

## Rollout
- Migration 4117 with its byte-identical db/sql mirror, additive and idempotent; the seeded radar entry ships `enabled` false. Not run locally; CI is the first run.
