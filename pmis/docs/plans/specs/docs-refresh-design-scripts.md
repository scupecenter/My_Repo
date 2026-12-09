# Docs refresh: design and scripts

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

No code, setting, migration, grant or test changes.

## Scope

- New `design/README.md`: what each path in `design/` is, and how the prototype is built (`src/build.py`).
- New `scripts/README.md`: what `scripts/trigger-inventory.mjs` does.
- `design/forms/README.md`: the template count was stale; `the legacy-prefix CW_SNAG template` exists but `build/make_templates.py` does not write it.

## Checked and left as is

`infra/` (README, RUNBOOK, restore drill, backup scripts), `tests/ops/narrow`, `db/` READMEs: every path they name exists or is an illustrative example. Real place and company names in `design/src` and `db/seed` are sample data of the prototype, not documentation; they stay.

## Done (verified 2026-12-09)

design/README.md; scripts/README.md; design/forms/README.md with the the legacy-prefix CW_SNAG template note
