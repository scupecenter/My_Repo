# ADR 0018: Delivery process

- Status: Accepted, 2026-11-28. It collects the rules already written in `CONTRIBUTING.md`, `SECURITY.md`, `pmis/owner-answers-2026-11-04.md`, `pmis/infra/README.md` and `docs/ops/deploy-and-migrations.md`; it adds no new rule.

## Context
Many people change the same repository, and the result runs on the owner's server. A wrong migration order or a skipped check can break that server.

## Decision
1. **Branches and pull requests.** Work goes on a branch and reaches `main` through a pull request. Keep it small and focused.
2. **Contract first.** An endpoint, a field or an error code is added to `pmis/contracts/openapi.yaml` before the code that uses it, with a line in its Versions list. `npm run gen:api` leaves no change in the generated web types.
3. **All checks pass.** API tests on PostgreSQL 16, web unit tests and Playwright end-to-end, contract lint, installer shell checks and the security workflow (secret scan over the full git history, code scan, dependency scan, infrastructure scan).
4. **Migrations.** Additive, forward only, numbered in order and unique across `main` and every open pull request, mirrored byte for byte in `pmis/db/sql`. A change to a stored SQL function patches its text in place and does not rebuild it from an old body. A new table also gets its data-reset steps and grants.
5. **Permissions** come from the responsibility matrix, never from code. A pull request does not widen a permission.
6. **Whole coverage.** A feature covers every register and screen where it belongs and has its Settings; the pull request lists the places covered and excluded. New text has English and Arabic keys.
7. **Documents travel with the change.** The pull request updates the documents it touches. The CHANGELOG entry (Arabic) is written in the pull request body and collected into `pmis/CHANGELOG.md` by the maintainer.
8. **Dependencies.** A new package needs a license on the allowlist and a refreshed `pmis/THIRD_PARTY_NOTICES.md`.
9. **No deploy** without the owner's permission.

## Consequences
The pull request list plus `CHANGELOG.md` is the record of what was merged and when.
