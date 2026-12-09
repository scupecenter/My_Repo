# C-04: naming sweep and rename (draft scope, nothing renamed)

Status (checked against main 2026-12-09): 0 of 4 points executed, 4 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Candidate 1: neutral wording in code comments, test data and seed strings (apps and db mirrors) — not done on main.
- Candidate 2: neutral wording in design files (`design/forms`, `design/src`) and install/backup scripts — not done on main.
- Candidate 3: the neutral-docs check script and its wiring — `pmis/tools/check-neutral-docs.sh` does not exist on main (the section below that describes it as passing is stale).
- The inventory sweep itself — open.

## Rules
Generic names in the public repo: no country, customer, project or former platform names in live text. Region names and the register key are product data. Real file names and the install path are ignored by the existing check. No history rewrite. Renames in small PRs, each with its tests.

## What the existing guard already covers
`pmis/tools/check-neutral-docs.sh` scans a fixed list of live docs for a word list (country, customer project, former platform, competitor tools). It passes on main today. Its list does not cover code, the database mirrors, design files or the install tooling.

## Where the names still appear (counts from a read-only search, excluding CHANGELOG, migrations and lock files)
| Area | Files naming the country or project |
| --- | --- |
| `pmis/apps/api` | 83 |
| `pmis/apps/web` | 57 |
| `pmis/db/sql` | 38 |
| `pmis/design/forms` | 15 |
| `pmis/infra/backup` | 9 |
| `pmis/docs/reference` | 9 |
| `pmis/tools/install` | 8 |
| `pmis/design/src` | 8 |
| `pmis/docs/spec` | 7 |
| `pmis/tests/db-security` | 6 |
Other counts: a vendor-style register name appears in 409 files and its own migrations and CSV (a register key, product data, not a rename candidate); the time zone `the site time zone` appears in 275 files (a setting value, not a rename). The legacy-prefix name is in the package names, paths and 1076 files; the public product name is already the new one in the docs.

## Candidates
1. Comments, test data and seed strings in code that name the country or project (apps and db mirrors). Replace with neutral words; behaviour unchanged.
2. Design files (`design/forms`, `design/src`) and install/backup scripts: neutral wording.
3. Extend `check-neutral-docs.sh` to scan code comments and these folders, after the replacements, so it stays clean.
4. NOT candidates unless the owner says so: the legacy-prefix package and path name, the register key, the time zone value, migration file names (migrations are the record).

## To confirm with the owner
Whether the legacy-prefix folder and package names are to be renamed (a large change: paths, imports, CI, install paths), and what the new name is. Without that answer only candidates 1 to 3 are in scope.

## Done (verified 2026-12-09)

No point verified on main.
