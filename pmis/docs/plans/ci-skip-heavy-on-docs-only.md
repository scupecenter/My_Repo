# Plan: CI skips the heavy steps on docs-only pull requests

Spec: `docs/plans/specs/ci-skip-heavy-on-docs-only.md`.

State (wave5 restack): documents only. Main's `.github/workflows/ci.yml` already carries a `changes` job (outputs `api`/`web`, fail-open): the api job is skipped when every changed file is under `pmis/apps/web` or `pmis/docs` (except `pmis/docs/ops`), and the web job is skipped when every changed file is under `pmis/apps/api/test`, `pmis/db`, `pmis/infra` or `pmis/docs`. A skipped job counts as passed for its required check. This carrier changes no workflow file.
