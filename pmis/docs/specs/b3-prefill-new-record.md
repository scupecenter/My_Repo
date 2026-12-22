# B3 Prefill new record from context

Status: built in this PR (migration 0776, mirror `db/sql/776_prefill_from_last.sql`, contract 0.15.731).

## Agreed requirements
Creating a record from a site page prefills the site and the stable fields (contractor, team) from the last record. Prefill only, always editable; nothing auto-saved.

## Decisions and source
- Scope: item B3 of the A/B review (user decision of 26 Nov 2026).
- Rules: reuse existing mechanisms, no AI features, no external BI, additive migrations only, no permission widening, Arabic and English everywhere, one PR per item.
- Migration and contract label numbers are checked against main and open PRs right before the build; none reserved yet.
- PR checklist when built: covered and excluded places with reasons, EN/AR keys, API and web tests, spec doc, HANDOVER, relations-map, openapi, Docs line and Arabic changelog entry in the PR body (no CHANGELOG.md edit).

## What was built (coverage)
- `register_fields.prefill_from_last` (boolean, off by default), seeded ON for the team columns (`external_team`, e.g. Procurement `team_id`, Quality `team_id`); a System Admin or a `fields.edit` delegate flags or unflags any column in Settings > Register columns ("From latest") with a reason, audited as `register_field_prefill`, optional If-Match, via the door `admin_reg_field_prefill_set` (same shape as the column default door of 0254). Setting the flag never changes a record. Later extension (C3-09, migration 9624): the seed also covers the other reference-like columns (`list`, `list_code`, `multi_site`, `warehouse_item`); see `docs/specs/c3-09-prefill-from-last-seeding.md`.
- A NEW record with a chosen site prefills every flagged, still-untouched column from the site's latest record and marks it with the existing "prefilled" chip; the contractor of the record (`external_party_id`) follows the same rule on the registers whose form picks it (Procurement, Grid Power, Optical Fiber, Issues, Quality). Editing drops the mark. The server never fills anything by itself: template imports and API calls stay as sent (asserted by an API test).
- The `site` / `site_code` URL parameters of a new record now work on every register (they were a Procurement-shortage special case); the site page header has a New record menu listing the site-scoped registers the caller may see, each opening `/registers/{key}?record=new&site=<id>&site_code=<code>`.
- Contract 0.15.731: `PUT /registers/{register_key}/fields/{code}/prefill-from-last`; `RegisterField` and `RegisterColumn` gain `prefill_from_last`.

## Places deliberately not touched (with reasons)
- Server-side prefill on create: rejected by design (the value must stay the person's, editable until submit; nothing auto-saved).
- The edit of an existing record: prefill is for NEW records only; edits keep the stored values.
- Template import and the data upload: unchanged; they never apply the flag (the same rule as the column default).
- `HANDOVER.md`: not touched (its status line is stale on main and every open PR would collide on it; `CHANGELOG.md` stays the state record and the Arabic changelog entry is in the PR body, per the standing rule).

## Tests
- API (`test/register-columns.test.ts`): the door sets/clears the flag, 403 for a non-admin, 412 on a stale If-Match, the team-column seed, the audit rows, and a record saved without the column stays without it.
- Web (`src/pages/b3Prefill.test.tsx`): a new record from a site URL prefills the flagged column, marks it prefilled, keeps a non-flagged column empty, and editing drops the mark; no site in the URL, no prefill.

