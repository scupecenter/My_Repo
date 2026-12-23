# CI: cancel closed pull request runs, SonarQube consumes CI lcov artifacts

- Closing a pull request (merged or not) now cancels its still-queued or
  in-progress `pull_request` workflow runs (`cancel-closed-pr.yml`); open
  pull requests and the 8 required checks are unaffected.
- The CI API and web jobs run their suites with lcov coverage on `main`
  (push/dispatch) and upload per-commit `lcov-api-<sha>` / `lcov-web-<sha>`
  artifacts. Pull requests keep the plain test run.
- SonarQube moved from `quality-tools.yml` to `sonar.yml`: it starts after
  CI completes on `main` and consumes those exact-commit lcov artifacts
  instead of re-running both suites. When no artifact exists it falls back
  to the per-commit lcov cache, then to generating lcov in-job, so coverage
  is never dropped. The ratchet gate and baseline are unchanged.
