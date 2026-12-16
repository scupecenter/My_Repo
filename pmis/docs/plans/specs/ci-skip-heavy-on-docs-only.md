# Spec: CI skips the heavy steps on docs-only pull requests

Problem: every pull request runs the PostgreSQL API suite and the Playwright browser suite, also when it changes only documents.

Rule as built on main (`.github/workflows/ci.yml`, `changes` job, fail-open on push, error or unknown file): the api job runs unless every changed file is under `pmis/apps/web` or `pmis/docs` (except `pmis/docs/ops`, which a test reads); the web job runs unless every changed file is under `pmis/apps/api/test`, `pmis/db`, `pmis/infra` or `pmis/docs`. A job skipped by its `if:` counts as passed for its required check, so merges are not blocked.

This carrier is documents only (plan, spec, changelog fragment); it changes no workflow, code or permission.
