# K2b: company status details, order value and the company-inactive warning (migration 9527)

Batch 5 (companies / Report Center / automation, plan `docs/plans/2026-11-28-companies-report-center-automation.md`): the no-overlap companies points K2b and automation 2 plus the order value field of the gap list. Contract 0.15.9527. Additive: no new table, no grant, no role or permission change.

## Fields (register catalogue)

Six optional fields of a Contractors company record, section Contract right after Status (sort 60), so the reason, the date and the approver of a suspension and of a blacklisting are on the record itself (K2b):

| code | label | type | sort |
|---|---|---|---|
| suspend_reason | Suspension Reason / سبب الإيقاف | text | 61 |
| suspend_date | Suspension Date / تاريخ الإيقاف | date | 62 |
| suspend_by | Suspended By / أوقف بواسطة | user | 63 |
| blacklist_reason | Blacklist Reason / سبب الحظر | text | 64 |
| blacklist_date | Blacklist Date / تاريخ الحظر | date | 65 |
| blacklist_by | Blacklisted By / حظر بواسطة | user | 66 |

Procurement gains the Order Value field (`order_value`, number, section Order, sort 65, shown in the list). It is a plain data field of the record; it is not written through to the typed table.

The catalogue validator (0024, wrapped by 0060) is wrapped once more with the same pattern so the six fields are accepted on a company record (the `not_applicable` errors of their paths are dropped for `contractors` / `company` only).

## Duplicate check (K2b)

The Contractor column (`contractors.contractor_name`) gets `warn_duplicates = true` (the warn-only mechanism of 8005): while a name is typed, the duplicate check names the other company. Nothing is refused; the blocking uniqueness rule of 0024 at submit is unchanged.

## automation 2: the company_inactive save warning

`register_save_warnings` (1626) is patched in place (pg_get_functiondef, anchored, idempotent, loud on a missing anchor) and gains the kind `company_inactive` for a Procurement draft whose company — picked directly (`external_party_id`) or through its team — currently has `company_status` Suspended or Blacklisted on the approved record in force. The warning carries `status` and a message; it is shown while the order is typed and never blocks.

Blocking stays exactly as it is: a suspended or blacklisted company deactivates its party (0025, Q294), so it is not offered for new orders. This PR does not rebuild that.

## Company page: the Status tab

`/companies/:id` gains the Status tab (K2b). The page knows the entity id of the company (the register record and the party share it), so the current approved record and every approved version come from the record list of the entity (`entity_id` + `all_versions`). The tab shows:

- the current status chip (`company_status` of the record in force);
- the suspension / blacklisting details: the six fields that hold a value, with their catalogue labels (EN / AR);
- the status history line: one entry per change of `company_status` across the approved versions, oldest first, with the approval date.

Nothing on the tab is edited; the register record stays the place to change data.

## Tests

- API `test/company-inactive-warning.test.ts`: the warning for a suspended and a blacklisted company, its absence for an active company, a party without a record and no party; the seeded fields and the warn_duplicates flag; the validator wrap accepts the six fields on a company record.
- Web `pages/companyPage.test.tsx`: the Status tab shows the current status, the suspension details and the history line.
