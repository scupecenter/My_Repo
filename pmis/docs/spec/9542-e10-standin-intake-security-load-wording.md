# Batch 5 (PR D): E10 stand-in hints, public intake security tests, Report Center load test, Arabic wording pass

Contract version: 0.15.9542 (stamp only, no new endpoints). No migration: nothing here needs one. Migration number 9542 was held for this PR and is unused.

## What this PR carries

1. **E10 (plan E10): an approver sees their stand-ins before they leave.** Each approval inbox row and the approval detail now name the people who can act in the holder's place: active user delegations to them (full or covering the task's sites) that are not revoked and are valid right now, resolved to `wf_eligible` holders. At most three names are shown. API: `stand_ins` on the approval item (contract 0.15.9542); web: a row hint in the inbox and a block on the detail page.
2. **Public intake security tests.** A dedicated test file covers the anonymous surface: the anonymous form answers with exactly the public fields and nothing more, unknown tokens answer a uniform 404, injected extra fields are dropped and the record lands pending triage, markup in a field is a 422 that writes nothing, the honeypot answers 201 but writes nothing, an expired form and a replaced link are a 404, and the per-IP submit limiter answers 429.
3. **Report Center load test (batch-5 gap review).** A `LOAD_TEST=1` suite runs the master export concurrently from many users plus weekly-pack PDF runs, asserts every start is a 202, and polls until every job reports done with none failed. Knobs: `LOAD_RC_USERS` (10), `LOAD_RC_PDF` (2), `LOAD_RC_TIMEOUT_MS` (900000).
4. **Arabic wording pass.** The export/print labels now read as the plan's decided set: تنزيل (download), طباعة (print), عرض (view), إرسال بالبريد (send by email).

## Carried by existing work (not built here)

- **E5**: the Export Info sheet already stamps the report's as-of date and scope (`master-export.service.ts`), each run is persisted with its scope and file in `document_export_jobs`, and the print sheet stamps printed-by and when.
- **E7**: carried by the existing search `linked` group; sub-tasks search rides on PR #586 (draft, not merged).
