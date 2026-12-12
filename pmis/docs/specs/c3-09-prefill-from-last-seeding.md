# C3-09 Prefill-from-last seeding: which columns are flagged

Status: built in this PR (migration 9624, mirror `db/sql/9624_prefill_from_last_seed.sql`).

## What this seeds

Migration 0776 (B3) added `register_fields.prefill_from_last` (boolean, off by
default) and seeded it on the team columns (`external_team`) only. The mechanism
and the UI are live since then; this PR seeds the flag on the rest of the
reference-like columns. Nothing else changes: no new endpoint, no new setting,
no permission change, no table or function change. The admin door
`admin_reg_field_prefill_set` (0776) is untouched and stays the override — an
admin flags or unflags any column in Settings > Register columns, with a reason,
audited as `register_field_prefill`.

## How the column list was derived

The stored `field_type` values are the closed set of the `register_fields`
CHECK constraint (migration 0057) plus the formats stored in `options`
(`rcol_eff_type` / `rcol_storage`, migration 0095, extended by 0955 for
`auto_number` and 0957 for `scan`, both stored as `text`):

- Stored types: `text`, `number`, `date`, `list`, `list_code`, `yes_no`,
  `user`, `multi_user`, `multi_site`, `external_team`, `file`, `child_list`,
  `warehouse_item` (13).
- API types map onto them: `long_text`, `email`, `phone`, `link`, `datetime`,
  `auto_number`, `scan` are `text` with an `options.format`; `currency`,
  `percentage`, `computed` are `number` with an `options.format`/`formula`;
  `site` is `multi_site` with `options.format = 'single'`; `external_party`
  is `external_team`; `document` is `file`; `multi_list` is `list_code`.

The seed therefore decides per stored type (a `text` decision covers all its
formats, a `number` decision covers all of its). A new record prefills a
flagged column from the latest record of the chosen site and marks it
prefilled; the value stays editable and nothing is auto-saved, so the
decision is about the default, not about forcing a value.

## Decision table

| Stored `field_type` | API type(s) | Seeded | Reason |
|---|---|---|---|
| `external_team` | `external_party` | yes (already, 0776) | The team is stable per site (B3 precedent). |
| `list` | `list` | yes | A catalogue value (category, status, type) is stable per site; the last value is a good default, editable and marked prefilled. |
| `list_code` | `multi_list` | yes | Same as `list`, for a multi-value catalogue. |
| `multi_site` | `site`, `multi_site` | yes | The site context is stable per site; the linked sites of the last record are a good default. |
| `warehouse_item` | `warehouse_item` | yes | A catalogue reference to a stock item; the last item is a good default for repeated receipts at a site. |
| `text` | `text`, `long_text`, `email`, `phone`, `link`, `datetime`, `auto_number`, `scan` | no | Free text varies per record; e-mail and phone are personal contact data; a link and a date-time belong to the record itself. `auto_number` (generated number) and `scan` (scanned barcode / QR / serial code) are unique per record and must never repeat. |
| `number` | `number`, `currency`, `percentage`, `computed` | no | Quantities, amounts and percentages are per-record values; `computed` is derived from the new record's own numbers. |
| `date` | `date` | no | A date reflects the new record's own timing; the last date would go stale. |
| `yes_no` | `yes_no` | no | A yes/no answer must be given per record; carrying the last answer risks a false attestation. |
| `user` | `user` | no | The owner / assignee must be chosen deliberately per record; carrying the last person risks mis-attribution. |
| `multi_user` | `multi_user` | no | Same as `user`. |
| `file` | `document` | no | Each record has its own files; carrying a file reference would attach the wrong document. |
| `child_list` | `child_list` | no | Child rows belong to their parent record and never carry over. |

## Limits

- The seed runs once, at migration time: it flags the rows that exist then. A
  column added later defaults to off until an admin flags it through the door.
- A status-like `list` column (whose last value may not suit a new record) is
  covered by the same rule: the seed flags it, and an admin unflags that one
  column through the door. No per-column exception is hard-coded in the seed.
- The contractor of the record (`external_party_id`) is not a
  `register_fields` row and follows its own rule from 0776; this seed does
  not touch it.

## Places deliberately not touched (with reasons)

- The door `admin_reg_field_prefill_set`: unchanged; it stays the admin
  override for every column, seeded or not.
- The form prefill itself (`RegisterDrawer.tsx`, `registers.service.ts`):
  unchanged; it already applies the flag to any flagged column.
- The server: unchanged; it never applies the flag by itself (template
  imports and API calls stay as sent).
- `HANDOVER.md`: not touched (its status line is stale on main and every open
  PR would collide on it; `CHANGELOG.md` stays the state record and the
  Arabic changelog entry is in the PR body, per the standing rule).

## Tests

- API (`test/register-columns.test.ts`, prefill describe): the seeded set is
  exactly the reference-like types (no other type is flagged anywhere);
  spot checks seeded on (`procurement.team_id`, `contractors.company_type`,
  `contract_boq.package`, `meetings.linked_site_ids`) and seeded off
  (`meetings.minutes_file`, `meetings.action_items_list`,
  `meetings.attendee_users`, `meetings.organiser`); the door still overrides
  a seeded column (an admin switches `contractors.company_type` off and
  back on).
