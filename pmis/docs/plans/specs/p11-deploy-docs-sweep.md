# P-11: deploy-readiness docs sweep

Status: spec only (draft). The build runs after the last merge of the deploy-readiness program.

Common rules: additive migrations; hide, never delete; no permission widening; nothing public; EN and AR; Settings for every feature; links and relations to existing registers stated; connections checked (registers, Settings, hub D55, gear and quick access, rights, templates) and listed in the PR body; one push per PR; contract history bullet after the 0.15.204 line, no edit of the version line; Arabic changelog entry in the PR body, not in CHANGELOG.md.

## Agreed text
From the deploy-readiness plan of 29 Nov, addendum item 6 (و): after the last merge, one PR updates the docs - the counters, the version, the timers list, CHANGELOG ("بعد آخر دمج: PR واحد لتحديث الوثائق (العدّادات، الإصدار، قائمة الـ timers، CHANGELOG)"). The plan of 29 Nov (items 1-9 plus additions أ-و) was confirmed in full the same day, and the sequencing note of 29 Nov puts the docs sweep last in the program.

## Scope (one PR, built after the last program merge)
1. Counters: re-run and update every numeric fact the docs repeat - migrations count and highest number, db/sql mirrors, Prisma models/enums, API paths/operations, modules, tests. Main table: `pmis/ARCHITECTURE.md` section 8 ("Numbers and how to recount them"); the same numbers anywhere else in the docs are updated or pointed at that table.
2. Version: version references in docs (app READMEs, RUNBOOK, install README) updated to the true values or replaced by a pointer to the source of truth. The openapi `version:` line keeps its own process and is not touched.
3. Timers list: the full list of systemd timers the installer sets up, written into `pmis/infra/RUNBOOK.md` and `pmis/tools/install/README.md` (29 Nov review finding: only the db-check and files-backup timers are named there today).
4. CHANGELOG: `pmis/CHANGELOG.md` consolidated from `pmis/docs/changelog-fragments/`. This PR is the one designated place CHANGELOG.md is edited; every other PR keeps using fragment files only.

## Excluded
- No code, migrations, contract, tests or CI changes.
- Env-var documentation (`.env.example`, the RUNBOOK env table) belongs to program item P-04, not to this sweep.
- Wording and naming cleanup (country/company naming, neutral wording) stays in the separate cleanup track (C-04, #1411).
- Point doc fixes that land before the sweep (#1331 ARCHITECTURE counters, #1334 app READMEs, #1335 README approval levels, #1336 PR template checkbox, #1340 erd.md, #1343 screens.md count, #1345 wrong-method 404) stand as they are; the sweep re-verifies their facts at the end instead of duplicating them.

## When it runs
After the last merge of the deploy-readiness program (P-01 to P-10) and the in-flight queue, per the 29 Nov sequencing. This spec PR opens now so the master-list row has its PR; the build commit comes later on this same branch.

## Applies / does-not-apply
- Applies: docs under `pmis/` that repeat numbers, versions or the timer list, and `pmis/CHANGELOG.md`.
- Does not apply: code, Prisma migrations, db/sql mirrors (their own CI check), the openapi `version:` line, `.env.example` (P-04).
