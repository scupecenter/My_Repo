# CI speed: matrix sharding, exact caches, docs-only gate, main-targeted pull requests

- API tests and web end-to-end tests run as 4 matrix shards on separate
  runners (`fail-fast: false`, one worker per end-to-end shard), behind
  aggregator jobs that keep the exact required check names
  (`API (typecheck, lint, build, tests on PostgreSQL 16)` and
  `Web (typecheck, lint, unit tests, build, Playwright e2e)`). Static
  typecheck/lint/build work runs in its own jobs. Every test still runs
  exactly once across the shards, and any shard failure, cancellation
  or unexpected skip fails the aggregator. On `main` the API suite runs
  as one full run so the coverage artifact stays a single complete
  file and the serial performance/data-reset suites keep their
  arrangement.
- Caching is exact-match only, with no restore-keys: `node_modules` is
  cached under a key covering the lockfile, `package.json`, Node
  version and (for the API) the Prisma schema, so a partial or stale
  tree is never reused and installation runs on anything but an exact
  hit. The generated Prisma client lives outside `node_modules`, so it
  is generated explicitly after install in both API jobs. The browser
  download is cached per browser-test version; system packages are
  still installed on every run.
- Docs-only gate: a `changes` job classifies the diff. A change is
  docs-only only when every changed file is Markdown outside
  source/test/fixture trees or a documentation asset under a `docs/`
  directory; JSON/YAML under `docs/` still runs full CI, and any doubt
  (empty diff, unknown event, missing base) runs full CI. Docs-only
  changes skip the heavy API/Web shards and the aggregators succeed
  without them, while the fast required checks still run. There is no
  `paths-ignore` on the required workflow, so no required check is
  left hanging. Pushes to `main` and manual dispatch always run full
  CI.
- Pull-request CI and the fast required security checks (Secrets,
  SAST, Dependencies) trigger only for pull requests targeting `main`
  (`branches: [main]`). A stacked pull request whose base is another
  carrier branch gets no CI and no fast security scan until it is
  retargeted to `main`; that is the accepted cost of not spending
  runners on every stacked branch. The security workflow has no docs
  `paths-ignore`: secret scanning runs on docs-only pull requests too.
- Heavy scans stay off pull requests: CodeQL and the extended security
  tier (infrastructure-as-code and dependency checks) run on `main`
  and on nightly schedules, staggered so they do not overlap.
  Docs-only paths are ignored for CodeQL (its contexts are not
  required checks; the nightly run still scans the whole tree), and
  the extended tier stays path-filtered to dependency and workflow
  files, so docs-only pushes to `main` do not run it.
- Concurrency is unchanged: runs are grouped per ref with
  `cancel-in-progress: true`, so a superseded run cancels and the
  newest head always runs the full required checks; no failure is
  hidden by a cancellation.
- Four API test files carry shard-isolation fixes that ship with this
  change: each seeds or activates its own records instead of relying
  on another suite in the same shard subset (`ai-ask-memory`,
  `asb-pac-link`, `k6-committee-policy-project-links`), and
  `notification-channels` asserts on the acting user's own rows
  instead of global tick counts in the shared suite database.
