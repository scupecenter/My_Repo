# B2 Duplicate PR/PO number warning

Status: built in this PR (no migration, contract 0.15.783).

## Agreed requirements
Warn when pr_no or po_wo_no already exists on another record. Warn only, never block.

## Decisions and source
- Source: item B2 of the A/B review.
- Rules: reuse existing mechanisms, no AI features, no external BI, additive migrations only, no permission widening, Arabic and English everywhere, one PR per item.
- Migration and contract label numbers are checked against main and open PRs right before the build; none reserved yet.
- PR checklist when built: covered and excluded places with reasons, EN/AR keys, API and web tests, spec doc, HANDOVER, relations-map, openapi, Docs line and Arabic changelog entry in the PR body (no CHANGELOG.md edit).

## What was built
- Warn only. Nothing is refused by the check or by the save; no rule, permission, role or default changes.
- Fields: Procurement PR No. and PO / WO No., Grid power PR No. Optical fiber reads its PR No. from Procurement, so it is not checked again. A number is compared trimmed and without case; an empty value is never compared.
- A record warning `duplicate_number` (with the count) is added on read to every such record whose number is also held by another current, non-voided record of the same register that the caller may see (region scope). One set-based query per page, so the lists and the record view show it with the existing warnings box.
- While typing, `GET /registers/{key}/duplicate-check?field=&value=&entity_id=` answers `{field, count, sites}` and the record form shows a soft note under the field (EN/AR).
- Covered: Procurement and Grid power record form and warnings box. Left out: Contractors, Invoices and other registers that only read PR / PO numbers, and bulk template upload (a warning shows on the saved record afterwards).
- Note: one purchase request can legitimately cover several sites, so a repeat is a prompt to check, not an error.

## Later change (C3-19, migration 8005)
The fixed list of columns is replaced by the flag `register_fields.warn_duplicates`, set per text column in Settings > Register columns; the three columns above stay on and more number columns are seeded on. See `docs/specs/c3-19-duplicate-number-warning-setting.md`.
