#!/usr/bin/env bash
# Table test for changed-areas.sh: every file kind the repository has must
# land in the job(s) that actually test it; anything unknown runs both.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
fail=0
check() { # name expected-api expected-web files...
  local name="$1" want_api="$2" want_web="$3"; shift 3
  local out api web
  out="$(printf '%s\n' "$@" | bash "$here/changed-areas.sh")"
  api="$(printf '%s\n' "$out" | sed -n 's/^api=//p')"
  web="$(printf '%s\n' "$out" | sed -n 's/^web=//p')"
  if [ "$api" != "$want_api" ] || [ "$web" != "$want_web" ]; then
    echo "FAIL $name: got api=$api web=$web, want api=$want_api web=$want_web"
    fail=1
  else
    echo "ok $name (api=$api web=$web)"
  fi
}
check web-only        false true  sham/apps/web/src/App.tsx
check web-and-docs    false true  sham/apps/web/src/App.tsx sham/docs/guide.md
check docs-only       false false sham/docs/guide.md
check docs-ops        true  false sham/docs/ops/runbook.md
check api-src         true  true  sham/apps/api/src/app.module.ts
check api-test-only   true  false sham/apps/api/test/app.e2e-spec.ts
check db-only         true  false sham/db/sql/0001_init.sql
check infra-only      true  false sham/infra/docker/Dockerfile.api
check contract        true  true  sham/contracts/openapi.yaml
check contracts-pkg   true  true  sham/packages/contracts/src/index.ts
check connectmobile   true  true  sham/apps/connectmobile/src/index.ts
check workflow        true  true  .github/workflows/ci.yml
check root-file       true  true  README.md
check mixed-web-db    true  true  sham/apps/web/src/App.tsx sham/db/sql/0001_init.sql
check unknown         true  true  some/new/area/file.txt
# Empty input (no diff could be read) must fail open to both jobs.
out="$(printf '' | bash "$here/changed-areas.sh")"
if [ "$out" != "api=true
web=true" ]; then echo "FAIL empty: got $out"; fail=1; else echo "ok empty (api=true web=true)"; fi
exit "$fail"
