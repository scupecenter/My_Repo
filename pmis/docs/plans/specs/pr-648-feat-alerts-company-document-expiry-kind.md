# feat(alerts): company document expiry kind (0771, 0.15.489)

Spec note for PR #648. It states what the PR contains now and adds no scope.

## Covering spec
`docs/plans/2026-11-28-company-doc-expiry-rule.md` covers the rule itself. This note records what remains of #648.

## What the PR changes
- Title: feat(alerts): company document expiry kind (0771, 0.15.489)
- Base branch: `main`
- The kind `company_doc_expiry` is already on main as migration `202701021738_company_doc_expiry_alert` (params `type_code` and `days`, one fire per document and expiry date, a renewed document is skipped). #648 first carried its own engine, migration 6008 (no params, weekly). That engine is removed from this branch (it stays in the branch history, commit 45be8fa0fb), because it would run before 8035 and 8035 would then skip itself. Main's behaviour is kept.
- Contract, schema, API code, mocks and strings: the same as main, no change.
- Tests: `apps/api/test/alert-rules.test.ts` is main's. The company_doc_expiry (8035) case is there.
- Open proposal, not done here: a weekly re-fire while a document stays expired (the 6008 idea) would need a decision and a new param on main's kind.

## Files
Docs only:
- `docs/ops/company-doc-expiry-alert.md` (rewritten to describe 8035)
- `docs/reference/relations-map.md` (company documents rows)
- `docs/changelog-fragments/2026-12-03-company-doc-expiry-alert.md` and `2026-12-04-f31-648-renumber-6008.md` (written for 6008, kept as history; see HANDOVER)
- `HANDOVER.md`
