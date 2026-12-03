# C-04: neutral wording in docs and code comments (as-built)

As-built record of the C-04 pull requests (#1494 part 1/3, #1495 part 2/3, #1496 part 3/3), written from the code at their heads.

## The rule

A live doc or a code comment does not name a country, a project, a platform or a tool; it uses a neutral word (for example "the workspace" instead of a product name). User-facing strings (UI text, mails, the TOTP issuer), the timezone setting value, real file and path names, the generated API types and the template files in design/forms are out of scope. The historical record (CHANGELOG, migrations, owner-answer logs, the reference and plans folders) is not rewritten and is not scanned.

## What each part does

- **Part 1/3 (#1494):** rewrites the full-line comments of the API and web application code to neutral wording (46 files, comment text only; no behaviour change).
- **Part 2/3 (#1495):** the same sweep across design, infra, tools and tests (77 files).
- **Part 3/3 (#1496):** extends `tools/check-neutral-docs.sh` so the check also scans full-line comments of code, scripts and tests (`*.ts *.tsx *.js *.mjs *.css *.prisma *.sh *.py *.csv *.sql` under apps, design, infra, tools, tests and db/seed), with the exclusions above. The check fails the build when a scanned comment names a country, project, platform or tool. It also applies the same neutral wording to the remaining infra and tools comments it touches (79 files).

## Unfinished / notes

- The exclusion lists (user-facing strings, setting values, real file names, generated types, design/forms templates, the historical record) are policy decisions embedded in the check script; widening the sweep later means editing that script.

---

# C-04: naming sweep and rename (draft scope, nothing renamed)

Status: draft for the owner's review. Read-only inventory; this PR changes only this doc.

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
Other counts: a vendor-style register name appears in 409 files and its own migrations and CSV (a register key, product data, not a rename candidate); the time zone `Africa/Tripoli` appears in 275 files (a setting value, not a rename). The product name `pmis` is in the package names, paths and 1076 files; the public product name is already the new one in the docs.

## Candidates
1. Comments, test data and seed strings in code that name the country or project (apps and db mirrors). Replace with neutral words; behaviour unchanged.
2. Design files (`design/forms`, `design/src`) and install/backup scripts: neutral wording.
3. Extend `check-neutral-docs.sh` to scan code comments and these folders, after the replacements, so it stays clean.
4. NOT candidates unless the owner says so: the package and path name `pmis`, the register key, the time zone value, migration file names (migrations are the record).

## To confirm with the owner
Whether the `pmis` folder and package names are to be renamed (a large change: paths, imports, CI, install paths), and what the new name is. Without that answer only candidates 1 to 3 are in scope.
