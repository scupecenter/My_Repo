# Spec: CI skips the heavy steps on docs-only pull requests

Problem: every pull request runs the PostgreSQL API suite and the Playwright browser suite, also when it changes only documents. Most open PRs are spec, plan and HANDOVER changes, so the runners spend the most time on changes that cannot break them.

Rule: a pull request is docs-only when every changed file is one of `pmis/docs/**`, `pmis/HANDOVER.md`, `pmis/CHANGELOG.md`, a root-level `*.md`, or `.github/PULL_REQUEST_TEMPLATE.md`. A new job `changes` computes this from the merge commit (`git diff HEAD^1 HEAD`). Pushes to main are never docs-only. An empty diff is not docs-only.

Effect: in the `api` and `web` jobs every step after checkout carries `if: needs.changes.outputs.docs_only != 'true'`. The jobs still run and report success, so the required checks "API ..." and "Web ..." are never left pending and merges are not blocked. The cheap jobs (contract, rls-coverage with the mirror check, installer with the neutral-docs check) always run. `security.yml` is not changed.

Not covered: a docs-only PR that edits a file a test reads (none of the tests read `pmis/docs`) would not run that test; the next non-docs PR or the push to main runs everything.
Test: open a PR that changes only `pmis/docs/**` and check that api and web finish green in about a minute with their steps skipped; open one that touches `apps/` and check that all steps run.
