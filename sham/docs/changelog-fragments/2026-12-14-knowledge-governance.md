# Knowledge governance for AI sources (platform review point 4) — complete

- Stored, guarded settings `knowledge_base.governance` (off by default):
  `GET`/`PUT /settings/knowledge-governance` with reason, If-Match and audit,
  edited in Settings > Screens > Knowledge Base (Arabic and English). Settings
  are never taken from a request body.
- Per-article lifecycle on the article row (migration 2731 expanded, mirror
  identical, no new table): owner, approval bound to the exact published
  version (a content edit stales it), review and expiry dates, explicit
  conflicts, revocation. `PUT /knowledge-base/articles/{id}/governance`
  (editors, reason, If-Match, revision and audit; the approver is not the
  owner; an owner change clears the approval).
- `GET /knowledge-base/governance/citable` is the indexing and citation gate:
  published, readable, governed sources only, each citation naming slug, exact
  version, age and freshness. `GET /knowledge-base/governance/deindex`
  (editors) names every source an indexer must drop, with its reason.
  `POST /knowledge-base/governance/evaluate` returns verdicts from the stored
  settings for the caller's readable pages or an external source list.
- OpenAPI, web types, mocks and tests (rules plus API integration) included.
  Remaining: exact-head CI/audit, merge in waves, operational acceptance.
