# Review of the working rules

The working rules of the project sit in a few places. They are reviewed on a schedule, so a rule that no longer fits is changed or dropped on purpose and not by drift.

## Where the rules are

Paths are under `pmis/`, except `CONTRIBUTING.md` and `.github/`, which sit at the repository root.

| Rule set | File |
|---|---|
| Contribution and review rules | `CONTRIBUTING.md` |
| What every change states | `.github/PULL_REQUEST_TEMPLATE.md` |
| Migration and mirror rules | `docs/ops/deploy-and-migrations.md`, `tools/checks/check-mirrors.sh` |
| Row-trigger cap | `docs/ops/trigger-load.md`, `docs/ops/trigger-budget.json` |
| Row-level security coverage | `tools/check-rls.mjs`, `tools/rls-allowlist.txt` |
| Wording of live docs | `tools/checks/check-neutral-docs.sh` |
| Check batches | `docs/ops/merge-batching.md` |
| Migration numbers | `docs/ops/migration-serialization.md` |

## Cadence

Every 4 weeks, and after any release. The owner (or the final-review step) sets the reminder; the review itself takes one pass over the table above.

## The pass

1. For each file: is every rule still true of how the project works, and is it still checked by a script or a review step? A rule with no check is named as such.
2. Is a rule contradicted by a newer rule or by a decision in `docs/adr/`? The newer one wins; the older text is fixed in the same change.
3. Is a limit (a cap, a budget, a count) still the right number? A limit is lowered when the thing it caps shrank; it is raised only with the reason written next to it.
4. Record the pass in the log below: date, files read, changes made (change numbers) or "no change".

## Log

| Date | Files read | Result |
|---|---|---|
| (first pass pending) | | |
