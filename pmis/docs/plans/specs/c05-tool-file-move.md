# C-05: tool-file move (built)

Status: built. Item 1: the workbook generator moved to `pmis/tools/workbook-generator/` (d357e031). Item 2: the project-data reset scripts moved to `pmis/tools/data-reset/` (d381db00). Item 3: the single check scripts grouped into `pmis/tools/checks/` (e9e4b2d8); callers (CI, security workflow, PR template, CONTRIBUTING, the db and infra READMEs) updated in the same change. The inventory below is the draft scope the moves were built from.

## Where tool files are today
- `pmis/tools/` (41 files): `install` (10), `walkthrough` (4), `master-import` (4), `capacity-sizer` (3), `precommit-scan` (2), `staff-registry` (1), and single scripts: `dev-setup.sh`, `check-neutral-docs.sh`, `check-mirrors.sh`, `check-licenses.sh`, `assemble-changelog.mjs`.
- `pmis/infra/scripts/` (3 files): the project-data reset scripts (`reset-project-data.sh`, `reset-project-data-quarantine.sh`, `reset-project-data.sql`).
- Top-level `build/` (11 Python files): the generator of the first Site Master workbook (`main.py`, `master.py`, `registers.py`, and helpers). Only the changelog and one reference doc mention it.

## Candidates
1. Move `build/` under `pmis/tools/` (for example `pmis/tools/workbook-generator/`), so the repo root holds only top-level docs and `pmis/`. Update the two doc mentions. No code imports it from outside the folder; the Python files import each other by name, so the folder moves as a unit.
2. Keep `infra/scripts` where it is (they are deployment scripts, called by name from the install tooling and docs); moving them changes the installed paths.
3. Group the single check scripts (`check-*.sh`) into `pmis/tools/checks/` and update the callers (CI workflows, the pre-commit scan, docs). This needs a search of every caller first.

## Risks
CI workflows and the install scripts call tools by path. Each move PR lists the callers it found and updates them in the same PR, and runs the full CI. Open PRs that touch `tools/` or `.github/` collide; check before starting.

## To confirm with the owner
Which of 1 to 3 he wants, and the target folder names.
