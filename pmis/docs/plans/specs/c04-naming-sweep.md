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
