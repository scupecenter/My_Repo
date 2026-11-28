# [DRAFT-SPEC] B5 Weekly site status draft

Status: built on this branch (contract 0.15.825). API `GET /sites/{site_id}/weekly-status-draft`; Site page panel `SiteWeeklyDraft`. No migration: the draft is computed, nothing is stored.

## Agreed requirements
A weekly status draft per site, assembled from the current milestone, percent done, open issues and the stopped-at map. It is a draft only: the engineer edits it before it is used or sent; nothing is auto-sent.

## Decisions and source
- Approved by Ahmed (proposal list approved 2026-11-26 23:16, build ordered 2026-11-28), relayed by the parent. Item B5 of the A/B review.
- Rules: reuse existing mechanisms, no AI features, no external BI, additive migrations only, no permission widening, Arabic and English everywhere, one PR per item.
- Migration and contract label numbers are checked against main and open PRs right before the build; none reserved yet.
- PR checklist when built: covered and excluded places with reasons, EN/AR keys, API and web tests, spec doc, HANDOVER, relations-map, openapi, Docs line and Arabic changelog entry in the PR body (no CHANGELOG.md edit).
