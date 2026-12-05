# Plan: CI skips the heavy steps on docs-only pull requests

Spec: `docs/plans/specs/ci-skip-heavy-on-docs-only.md`.

1. Add the `changes` job to `.github/workflows/ci.yml` (docs-only detection).
2. Make `api` and `web` depend on it and gate their steps after checkout on `docs_only != 'true'`.
3. Keep the job names, so the required checks keep reporting.
4. No change to `security.yml`, to the PR template or to any other workflow file.

State: built. Intentional `.github` delta: `ci.yml` only (+51 lines, 1 line changed: the Playwright report upload condition).
