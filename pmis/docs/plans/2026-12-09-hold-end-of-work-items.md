# HOLD-END-OF-WORK-ITEMS: the end-of-work deferred set

Status: prepped in this PR. Review: with Ahmed at end of work; nothing here executes before that review. Released by Ahmed 2026-12-09. Product: Sham PMIS.

The deferred set of the plan phase. Each item is prepped now so the end-of-work review can run it without further build work.

| # | Item | Lane | Prep in this PR | Status |
|---|---|---|---|---|
| m102 | ZAP offensive scan on the local demo | HOLD-ZAP | `tools/security/zap/zap-local-demo.yaml` + `docs/ops/zap-scan.md` | prepped, runs at end of work |
| m109 | Move the auth ADRs, the db-security tests and `.review` out of the repo | HOLD-AUTH-DOCS-LICENSE-MOVE | `tools/move-auth-docs/move-out-of-repo.sh` (dry run by default) + the inventory below | prepped, runs at end of work |
| m111 | Final docs refresh of README and HANDOVER | (HOLD-FINAL-DOCS) | the checklist below; the edits themselves land only with Ahmed's go at the review | prepped |
| m112 | Repo private later + LICENSE edit | HOLD-PRIVATE-REPO-PLAN | the checklist below | prepped, runs at end of work |

## m109 inventory (what moves)

- Auth ADRs of `docs/adr`: 0002-authentication.md, 0003-authorization.md, 0012-local-sign-in.md, 0014-two-factor-totp.md.
- `tests/db-security/` (whole suite: runner, harness, cases).
- `.review/` (review notes) when present; it is not on main today, the mover handles both cases.

The mover copies them to the target directory (default `../pmis-private`, override with `MOVE_TARGET`), removes them from the repo, and prints a manifest. Dry run unless `MOVE_APPLY=1`. What references the moved paths (suite docs, the SEC-ASVS worksheet) is listed by the mover so the references are updated in the same end-of-work change.

## m111 checklist (final docs refresh)

- README: feature list against the final build, the install and run chapters against the final installer, screenshots refresh.
- HANDOVER: every workstream row closed with its PRs, the held-decisions table final, the ops links (load test, ZAP, data reset) checked.
- Both edits are owner-review edits: prepared at the review, shown to Ahmed, landed on his go.

## m112 checklist (repo private later + LICENSE edit)

Tracked as HOLD-PRIVATE-REPO-PLAN. Two steps, both at end of work, both owner actions this repo only records:

1. Flip the GitHub repository to private (repo settings; done by the owner, not from here).
2. LICENSE edit: the final owner wording of `LICENSE` lands at the review (the file today is the all-rights-reserved placeholder; `docs/ops/licenses.md` and `THIRD_PARTY_NOTICES.md` are re-checked against whatever wording lands so the dependency-license story stays consistent).

No repo-settings change and no LICENSE edit is made from this lane before the review.

## Not in this PR

The runs and the moves themselves; any edit of README.md or HANDOVER.md.
