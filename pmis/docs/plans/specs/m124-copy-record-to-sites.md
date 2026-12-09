# m124 (B1): copy a record to other sites (draft spec, nothing built)

Status (checked against main 2026-12-09): 0 of 12 points executed, 12 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- API: `POST /registers/:key/records/:id/copy-to-sites` — no such route on main; migrations 1415 and 1416 absent (was open in #1503).
- Field-copy rules (copyable-by-default list; caller may narrow; document slots not copied) — not built.
- Per-site rights check with skipped-site reporting — not built.
- UI action on the record drawer and the table row menu with the site picker, field checklist and result list — not built.
- Partial success, one audit row per copy plus one per request, idempotency per (source, target site) — not built.
- Tests (three sites, one without right, duplicate-number warning, locked target, source unchanged, EN/AR labels) — not built.
- The chosen defaults, connections updates (openapi, relations map, HANDOVER, EN/AR keys, tests, changelog fragment) and the rest of the proposal — open.

Carrier check (2026-12-04, against main and open PR heads): part 3 of 3 (copy to sites on the drawer and row menu; migrations 1415 and 1416) is open in #1503. Not on main.

## What exists today (checked)
- Register records carry `site_id`, `region_id`, `is_global`, `state` (`RegisterRecord`); created one at a time by `POST /registers/:key/records` (`registers.service.ts create`) or in batches (`RegisterBatch.tsx`, `batch_row_id`). Edits make a new version (`supersedes_id`, `is_current`).
- Related, not the same: `sites/site-merge.*` (merge one site into another), `registers/link-fills.service.ts` (copy a field of an approved record into the linked record), `record-templates` (templates for new records), `notifications` (#487 is the personal notification settings PR, it does not copy records).
- No endpoint, UI action or test copies a record to other sites. Searched code and docs for copy/duplicate to sites: only the duplicate-number check and triage "duplicate" exist.

## Proposal (reuse only)
1. API: `POST /registers/:key/records/:id/copy-to-sites` with `{ site_ids: uuid[], fields?: string[], reason }` (a batch cap from Settings, same family as the batch row limit). For each target site it calls the existing record create path, so every validation, number generation, trigger, duplicate warning, lock and audit applies per copy. The new record starts in `entry`, never in the source's state, with a link to the source in its history (`copied_from`, in the record data, not a new table).
2. Which fields copy: those the register marks as copyable by default (everything except numbers, state, approvals, attachments, site fields); the caller may narrow the list. Document slots are not copied.
3. Rights: the caller needs create rights on the register for each target site, checked per site with the existing per-site rule; a site the caller cannot write to is reported as skipped, never copied. The copy never widens anyone's access.
4. UI: an action "Copy to sites" on the record drawer and in the table row menu, opening the existing site picker (multi-select), a field checklist and a result list (copied, skipped with reason). Results link to the new records. EN and AR text.
5. Result: partial success allowed, one audit row per copy plus one for the request; idempotent per (source, target site) within the same request id.
6. Tests: copy to three sites, one without right (skipped), duplicate-number warning kept, locked target site refused, source unchanged, EN/AR labels.

## Not covered
No sync between copies after creation. No copy of approved state. No change to permissions, RLS, locks or workflow. No cross-register copy.

## Open questions and chosen defaults
1. Which registers get the action first, or all that have a site? **Chosen: all registers that have a site**, one rollout.
2. Should a copy keep the source's non-site dates, or clear all dates? **Chosen: keep the source's non-site dates.**
3. Maximum number of sites per request. **Chosen: a cap from Settings, default 25.**

Connections to update when built: openapi, relations map, HANDOVER, EN/AR keys, tests, changelog fragment.

## Done (verified 2026-12-09)

No point verified on main.
