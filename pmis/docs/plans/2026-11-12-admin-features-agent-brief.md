# Shared brief for the 5 feature agents (Workspace, repo the work tree project in pmis/)

Status (checked against main 2026-12-09): 5 of 5 points executed, 0 open.


Read narrowly: pmis/owner-answers-2026-11-04.md (binding rules), the code you touch. Do not read whole blueprints.

Read narrowly: pmis/docs/spec/owner-answers-2026-11-04.md (binding rules), the code you touch. Do not read whole blueprints.

Owner decisions taken 2026-11-12 (product owner). Record yours in pmis/owner-answers-2026-11-04.md (edit only the lines it changes):
1. Admin "approve all as-is" for uploads: uploaders stay as today; a System Admin gets a final approval that bypasses the L2-holder check, with reason + step-up, audited, flagged "admin override" (flagged/excluded in KPIs like other overrides). Incomplete rows (missing actual dates etc.) are approved with what they have and flagged "incomplete" (gaps stay visible via site_data_gaps).
2. Direct admin edit of site data: a System Admin edits any site field (name, name_ar, coordinates, region/cluster, scenario, custom fields; Site ID immutable) and any task date immediately, reason + step-up, audit before/after, "Admin override" badge, reversible. Non-admins keep the Change Control proposal path. Implement the contract's POST /tasks/{task_id}/overrides (kind edit_date at least) and /overrides/{id}/revert.
3. Permanent delete that frees identifiers: only for an already soft-deleted user, System Admin only, reason + step-up + typed confirmation. Account is purged from lists and cannot sign in; email, employee_id and phone are released so a NEW account can be created with the same data. All past entries, audit rows and task history stay attributed (keep the users row as a tombstone, never DELETE it). Last-admin guard applies. Amends decision B14 ("never a hard delete"): say so in owner-answers-2026-11-04.md.
4. Workflow editor in the system (task definitions, predecessors, stages, milestones, gates, versions).
5. Invite a new user by email with role and properties chosen at invite time.

Rules:
- Contract first: endpoints in pmis/contracts/openapi.yaml before implementing; regenerate web types the way the repo does (see apps/web package.json scripts); keep contract linter lint passing if a script exists.
- DB: new migration pmis/apps/api/prisma/migrations/<YOUR NUMBER>_<name>/migration.sql, follow existing patterns (pmis_definer SECURITY DEFINER functions, app_has_permission, step-up, audit, RLS). Mirror into pmis/db/sql if recent migrations do.
- Use ONLY your assigned migration number and CHANGELOG entry number; 4 sibling PRs are built in parallel.
- Web: EN and AR i18n, RTL-safe, existing patterns (ActDialog, step-up flow). MSW mocks for new endpoints if the repo uses them.
- Tests: API tests (unit test, existing style), web tests where the area has them. Env:
  export TEST_PG_ADMIN_URL=databaseql://database:test value@127.0.0.1:5432/database
  export TEST_PG_APP_PASSWORD=test value
  database 16 runs; node_modules exist in pmis/apps/{api,web}. In your worktree run `package manager ci` (or symlink node_modules) in apps you touch. Run only relevant test files plus typecheck and lint. database is shared with sibling agents: check how test helpers name databases and avoid collisions.
- CHANGELOG: one entry `## 2026-11-12 (<YOUR ENTRY NUMBER>): ...` at the top of pmis/CHANGELOG.md, in Arabic, headings قرارات / إضافة / تعديل / أمان / مفتوح.
- Never use the characters U+2014 or U+2015 anywhere. Use commas, colons, parentheses or a hyphen.
- Synthetic data only, no secrets.
- Git: branch agent/<your-topic>. Before pushing: `git fetch origin main` then rebase on origin/main. Commit message ends with:
  Push: `git push -u origin agent/<your-topic>`.
- PR via REST (GraphQL blocked): `gh api repos/<owner>/<repo>/pulls -f title=... -f head=agent/<topic> -f base=main -f body=...`. Body sections: What changed / Security / How it was tested / Open. Body ends with:

  Then a PR comment (gh api repos/<owner>/<repo>/issues/<n>/comments -f body=...) pointing the reviewer to parts needing careful human review (permissions, migrations, step-up, grants).
- Final report: max 200 words: PR URL, what was built (API/DB/UI), tests and results, anything not done. No code dumps.

Additions (restart, 2026-11-12):
- Mirror file numbers in pmis/db/sql: migration 0087 -> 086_*, 0088 -> 087_*, 0089 -> 088_*, 0090 -> 089_*, 0091 -> 090_*.
- pmis/apps/*/node_modules are symlinks: never `git add` them (use explicit paths or check `git status` before committing).
- A previous run of you may have left uncommitted changes in your worktree: read `git status` / `git diff` first and continue from them instead of starting over.
- Commit and push a WIP commit to your branch early (after the migration + API compile) and again at each milestone, so work survives a session interruption. Open the PR as a draft once the first push is done (`-F draft=true`), then mark it ready via POST /repos/<owner>/<repo>/pulls/<n>/ccr/ready_for_review when complete.

## Commit procedure (security gate, approved by the user on 2026-11-13)
A PreToolUse hook blocks any Bash command whose text contains the words "git" followed by "commit" until a security scan passes. The user approved this configuration for all five worktrees: full scan, pre-commit mode, report high and above, telemetry NOT sent. Before EACH commit:
1. Stage your files (never pmis/apps/*/node_modules).
2. (Owner decision 2026-11-14) No local scan: security scanning runs only on the code host (workflow "Security": scanner, scanner, scanner, scanner). Skip quick.sh; just make sure you commit synthetic data only.
3. No critical/high NEW findings: run `touch a temp file as its own Bash call, then the commit as the NEXT Bash call (each commit consumes the flag). If there ARE critical/high NEW findings, fix them in code first; never commit around them.
Known pre-existing findings (synthetic values in apps/api/test/*.ts and tools/capacity-sizer) are not yours.
Commit in a few larger steps, not many tiny ones. Do not put the words git+commit inside other commands (heredocs, echo), the hook matches the text.

## Checkpoint and resume protocol (the 5-hour usage limit WILL interrupt you; owner instruction 2026-11-13)
- Checkpoint = scan, commit, PUSH. Do it right now, then after every milestone (migration done, API compiles, tests pass, UI done) and before any long step. Unpushed work can be lost.
- After the first push, open a DRAFT PR. Keep a "## Progress" checklist at the top of the PR body (done [x] / remaining [ ]) and update it at each checkpoint with `gh api -X PATCH repos/<owner>/<repo>/pulls/<n> -f body=...`. This checklist is how you or a fresh agent resumes.
- On resume: read your PR body checklist and `git log` first; never redo what is checked.

## Token economy (owner instruction)
- Read narrowly: grep for the symbol, then read only that range. Never read whole large files (openapi.yaml, CHANGELOG, schema.d.ts) end to end.
- Run only your own test files plus typecheck and lint; the full suite runs in CI.
- Copy the patterns of the nearest existing feature instead of exploring broadly.
- Keep your messages and reports short.

## Progress file
The orchestrator keeps pmis/docs/plans/2026-11-12-admin-features.md (done / in progress / planned). Do not edit it. Your final report must state clearly what is done and what remains.

## Owner decision 2026-11-15: run on the code host whatever can run there (save tokens)
- Do NOT run the full API or web test suites locally. Locally run only: typecheck, lint, and the specific test files you changed or added.
- Push, then let the code host CI (API, Web with browser test, Security) run the full suites. Read results with `gh api repos/<owner>/<repo>/commits/<sha>/check-runs` and failing lines with `gh api repos/<owner>/<repo>/actions/jobs/<id>/logs | grep -E " FAIL |error TS|  error "`.
- Known failures on main that are not yours: calc-owner-answers Q84, user-invitations accept, assignments-fleet Q512, site-creation P1 (fixed in the date-tests PR).
- Keep outputs short: pipe long commands through tail/grep.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Owner decision 1: admin approve-all as-is (bypasses L2 check, reason + step-up, audited, flagged admin override, incomplete flagged) | migration 0087_admin_approve_uploads; apps/api/test/admin-approve-uploads.test.ts; web batch-approve-all (RegisterBatch.tsx, registers.test.tsx) |
| 2 | Owner decision 2: admin direct edit of site fields and task dates, reason + step-up, revertible; POST /tasks/{task_id}/overrides and /overrides/{override_id}/revert | migration 0088_admin_direct_edit; openapi lines 5765 and 5794; POST /sites/{site_id}/admin-edits in openapi; web siteCreation/admin-edit tests |
| 3 | Owner decision 3: permanent delete of a soft-deleted user frees email, employee_id, phone; row kept as tombstone; typed confirmation; last-admin guard | migration 0089_user_permanent_delete (placeholder email, identifiers NULL, check users_purged_has_no_identifiers); POST /users/{user_id}/purge; apps/api/test/user-purge.test.ts |
| 4 | Owner decision 4: workflow editor in the system (tasks, predecessors, stages, milestones, gates, versions) | migrations 0090, 0094; /workflow/versions* paths in openapi; apps/api/test/workflow-editor.test.ts, workflow-gaps.test.ts; settings/wf/* |
| 5 | Owner decision 5: invite a new user by email with role and properties at invite time | migration 0091_user_invitations; /users/invitations*, /invitations/{token}*; apps/api/test/user-invitations.test.ts; InviteAccept.tsx |
