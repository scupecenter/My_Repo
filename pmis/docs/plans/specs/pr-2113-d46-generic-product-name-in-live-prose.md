# PR 2113: D46, generic product name in live prose

Status: built. Text only. No route, identifier, package name, environment variable or header changed.

## Problem
Live prose (comments, descriptions, one runbook sentence, the contract title) used the internal project name. The owner decided that live text uses the generic name "Telecom Site Delivery Workspace" (decision D46).

## Change
The generic name replaces the internal name in these places only:
- the first comment line of `.github/workflows/ci.yml`;
- the `description` of `apps/api/package.json`;
- the start-up log line in `apps/api/src/main.ts` and the service description in `tools/install/install-ubuntu.sh`;
- the contract title and the mobile-app scope description in `contracts/openapi.yaml` (text only, no type change);
- one sentence of `infra/RUNBOOK.md` that named the programme in its status-meeting line.
The `field-trips.test.ts` dates are counted from today, as in #2112, because that test was red on every branch. An Arabic changelog fragment lists the places.

## Decisions
- Text only: nothing that code reads changes. No test depends on the log line.
- File names that carry the old name (and real paths on a server) are not renamed.

## Not done
- No rename of files, packages, paths, headers or variables.
- Documents under the record folders (changelog, migrations, owner-answer logs, plans) keep their wording.

## Tests
The neutral-docs check, the contract lint and the API tests run in CI. `field-trips.test.ts` has the moving dates.
